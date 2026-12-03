use base64::{engine::general_purpose::STANDARD as B64, Engine};
use regex::Regex;
use serde_json::Value;
use std::{
    collections::HashMap,
    io::Write,
    path::PathBuf,
    sync::{atomic::{AtomicU64, Ordering}, Arc, Mutex, OnceLock},
};
use tauri::{AppHandle, Emitter, Manager};
use tokio::sync::{mpsc, oneshot};

/// Messages for the task that owns a session's I/O.
pub enum Ctl {
    Write(Vec<u8>),
    /// Already-encoded bytes (telnet option replies) that must not be escaped again.
    Raw(Vec<u8>),
    Resize(u16, u16),
    Close,
}

pub struct Sess {
    pub tx: mpsc::UnboundedSender<Ctl>,
    /// The SSH connection behind this session, when it has one (used for cwd, SFTP, tunnels).
    pub ssh: Option<Arc<crate::ssh::Conn>>,
}

pub struct LogFile {
    file: std::fs::File,
    ts: bool,
    bol: bool,
}

#[derive(Default)]
pub struct AppState {
    seq: AtomicU64,
    pub sessions: Mutex<HashMap<String, Sess>>,
    pub logs: Mutex<HashMap<String, LogFile>>,
    pub bridges: Mutex<HashMap<String, tokio::task::AbortHandle>>,
    pub prompts: Mutex<HashMap<String, oneshot::Sender<Option<Vec<String>>>>>,
    /// File panels (SFTP/FTP/S3/local), and SFTP opened on top of SSH tabs, by session id.
    pub files: Mutex<HashMap<String, Arc<crate::files::FileOps>>>,
    /// Standalone tunnels from the Tunnels panel, by connection id.
    pub tunnels: Mutex<HashMap<String, Arc<crate::ssh::Conn>>>,
    /// Remote files being edited locally, by temp file path.
    pub edits: Mutex<HashMap<String, crate::files::Edit>>,
    /// SOCKS proxies for "browse via SSH" web tabs, by partition name.
    pub via: Mutex<HashMap<String, crate::web::Via>>,
    /// Embedded RDP sessions: id -> channel into the session task.
    pub rdp: Mutex<HashMap<String, tokio::sync::mpsc::UnboundedSender<crate::rdp::Cmd>>>,
}

impl AppState {
    pub fn next(&self, prefix: &str) -> String {
        format!("{prefix}{}", self.seq.fetch_add(1, Ordering::SeqCst) + 1)
    }
}

// ---------- small JSON helpers: connection configs arrive as loose objects from the UI ----------
pub fn s(c: &Value, k: &str) -> String {
    match c.get(k) {
        Some(Value::String(x)) => x.clone(),
        Some(Value::Number(n)) => n.to_string(),
        _ => String::new(),
    }
}
pub fn opt(c: &Value, k: &str) -> Option<String> {
    let v = s(c, k);
    if v.is_empty() { None } else { Some(v) }
}
pub fn num(c: &Value, k: &str, default: u64) -> u64 {
    let n = match c.get(k) {
        Some(Value::Number(n)) => n.as_u64(),
        Some(Value::String(x)) => x.trim().parse().ok(),
        _ => None,
    };
    n.filter(|n| *n > 0).unwrap_or(default)
}
pub fn flag(c: &Value, k: &str) -> bool {
    matches!(c.get(k), Some(Value::Bool(true)))
}

// ---------- session output and log files ----------
fn strip_ansi(input: &str) -> String {
    static R: OnceLock<Vec<Regex>> = OnceLock::new();
    let r = R.get_or_init(|| {
        [
            r"\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)",             // OSC (titles, shell integration)
            r"\x1b[P^_X][^\x1b]*\x1b\\",                      // DCS, PM, APC, SOS
            r"\x1b\[[0-?]*[ -/]*[@-~]",                       // CSI (colors, cursor moves)
            r"\x1b[()*+][0-9A-Za-z]|\x1b[@-Z\\-_=>78]",       // charset and other two-byte escapes
        ]
        .iter()
        .map(|p| Regex::new(p).expect("valid regex"))
        .collect()
    });
    let mut t = input.to_string();
    for re in r { t = re.replace_all(&t, "").into_owned(); }
    t.replace("\r\n", "\n")
        .replace('\r', "")
        .chars()
        .filter(|c| !matches!(c, '\x00'..='\x08' | '\x0b' | '\x0c' | '\x0e'..='\x1f' | '\x7f'))
        .collect()
}

pub fn default_log_dir(app: &AppHandle) -> PathBuf {
    app.path().document_dir().ok()
        .or_else(dirs::home_dir)
        .unwrap_or_default()
        .join("LinkShell logs")
}

/// Everything a session prints goes through here: to the UI, and to the log file when logging is on.
pub fn emit(app: &AppHandle, id: &str, data: &[u8]) {
    let _ = app.emit("sess:data", (id, B64.encode(data)));
    let st = app.state::<AppState>();
    let mut logs = st.logs.lock().unwrap();
    let Some(l) = logs.get_mut(id) else { return };
    let mut t = strip_ansi(&String::from_utf8_lossy(data));
    if t.is_empty() { return; }
    if l.ts {
        let mut out = String::new();
        let mut parts = t.split('\n').peekable();
        while let Some(part) = parts.next() {
            if !part.is_empty() {
                if l.bol { out.push_str(&format!("[{}] ", chrono::Local::now().format("%H:%M:%S"))); l.bol = false; }
                out.push_str(part);
            }
            if parts.peek().is_some() { out.push('\n'); l.bol = true; }
        }
        t = out;
    }
    let _ = l.file.write_all(t.as_bytes());
}

pub fn note(app: &AppHandle, id: &str, m: &str) {
    emit(app, id, format!("\r\n\x1b[36m[{m}]\x1b[0m\r\n").as_bytes());
}

pub fn start_log(app: &AppHandle, id: &str, name: &str, dir: Option<&str>, ts: bool) -> Result<String, String> {
    let st = app.state::<AppState>();
    if st.logs.lock().unwrap().contains_key(id) { return Ok(String::new()); }
    let dir = dir.filter(|d| !d.is_empty()).map(PathBuf::from).unwrap_or_else(|| default_log_dir(app));
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let safe: String = name.chars()
        .map(|c| if "<>:\"/\\|?*".contains(c) || c.is_control() { '_' } else { c })
        .collect::<String>().trim().chars().take(60).collect();
    let safe = if safe.is_empty() { "session".to_string() } else { safe };
    let now = chrono::Local::now();
    let path = dir.join(format!("{safe}_{}.log", now.format("%Y-%m-%d_%H-%M-%S")));
    let mut file = std::fs::OpenOptions::new().create(true).append(true).open(&path).map_err(|e| e.to_string())?;
    let _ = writeln!(file, "# {name} - log started {}", now.format("%c"));
    st.logs.lock().unwrap().insert(id.to_string(), LogFile { file, ts, bol: true });
    Ok(path.to_string_lossy().into_owned())
}

pub fn stop_log(app: &AppHandle, id: &str) {
    let st = app.state::<AppState>();
    let Some(mut l) = st.logs.lock().unwrap().remove(id) else { return };
    let _ = write!(l.file, "{}# log ended {}\n", if l.bol { "" } else { "\n" }, chrono::Local::now().format("%c"));
}

/// A session finished on its own (remote closed, process exited). Tells the UI once.
pub fn ended(app: &AppHandle, id: &str) {
    stop_log(app, id);
    let st = app.state::<AppState>();
    crate::files::on_close(&st, id);
    let removed = st.sessions.lock().unwrap().remove(id).is_some();
    if removed { let _ = app.emit("sess:exit", id); }
}
