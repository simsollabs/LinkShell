use crate::state::*;
use portable_pty::{native_pty_system, CommandBuilder, PtySize};
use serde_json::{json, Value};
use std::{
    io::{Read, Write},
    path::PathBuf,
    sync::{atomic::{AtomicBool, Ordering}, Arc},
    time::Duration,
};
use tauri::{AppHandle, State};
use tokio::{io::{AsyncReadExt, AsyncWriteExt}, net::TcpStream, sync::mpsc};

fn es<E: std::fmt::Display>(e: E) -> String { e.to_string() }

pub fn on_path(cmd: &str) -> Option<PathBuf> {
    std::env::var_os("PATH").and_then(|p| std::env::split_paths(&p).map(|d| d.join(cmd)).find(|f| f.exists()))
}
fn program_files() -> PathBuf { PathBuf::from(std::env::var("ProgramFiles").unwrap_or_else(|_| "C:\\Program Files".into())) }
pub fn pwsh_path() -> Option<PathBuf> {
    if !cfg!(windows) { return None; }
    on_path("pwsh.exe").or_else(|| Some(program_files().join("PowerShell").join("7").join("pwsh.exe")).filter(|p| p.exists()))
}
pub fn git_bash_path() -> Option<PathBuf> {
    if !cfg!(windows) { return None; }
    let roots = [std::env::var("ProgramFiles").ok(), std::env::var("ProgramFiles(x86)").ok(),
        std::env::var("LOCALAPPDATA").ok().map(|l| format!("{l}\\Programs"))];
    roots.into_iter().flatten().map(|d| PathBuf::from(d).join("Git").join("bin").join("bash.exe")).find(|f| f.exists())
}
fn win_shell(kind: &str) -> (String, Vec<String>) {
    match kind {
        "cmd" => ("cmd.exe".into(), vec![]),
        "pwsh" if pwsh_path().is_some() => (pwsh_path().unwrap().to_string_lossy().into(), vec!["-NoLogo".into()]),
        "gitbash" if git_bash_path().is_some() => (git_bash_path().unwrap().to_string_lossy().into(), vec!["--login".into(), "-i".into()]),
        _ => ("powershell.exe".into(), vec!["-NoLogo".into()]),
    }
}

// ---------- opening a session ----------
#[tauri::command]
pub async fn term_open(app: AppHandle, st: State<'_, AppState>, c: Value) -> Result<Value, String> {
    let id = st.next("s");
    // Logging starts before the session so the banner and first prompt are in the file.
    let log = if flag(&c, "log") { start_log(&app, &id, &s(&c, "name"), opt(&c, "logDir").as_deref(), flag(&c, "logTs")).ok() } else { None };
    let made = match s(&c, "type").as_str() {
        "ssh" => crate::ssh::open_shell(&app, &id, &c).await,
        "telnet" => open_telnet(&app, &id, &c).await,
        "serial" => open_serial(&app, &id, &c),
        _ => open_pty(&app, &id, &c),
    };
    match made {
        Ok(sess) => {
            st.sessions.lock().unwrap().insert(id.clone(), sess);
            Ok(json!({ "id": id, "log": log }))
        }
        Err(e) => {
            stop_log(&app, &id);
            if let Some(p) = &log { let _ = std::fs::remove_file(p); }
            Ok(json!({ "error": e }))
        }
    }
}

#[tauri::command]
pub fn sess_write(st: State<'_, AppState>, id: String, data: String) {
    if let Some(s) = st.sessions.lock().unwrap().get(&id) { let _ = s.tx.send(Ctl::Write(data.into_bytes())); }
}
#[tauri::command]
pub fn sess_resize(st: State<'_, AppState>, id: String, cols: u16, rows: u16) {
    if cols == 0 || rows == 0 { return; }
    if let Some(s) = st.sessions.lock().unwrap().get(&id) { let _ = s.tx.send(Ctl::Resize(cols, rows)); }
}
#[tauri::command]
pub fn sess_close(app: AppHandle, st: State<'_, AppState>, id: String) {
    stop_log(&app, &id);
    crate::files::on_close(&st, &id); // file panels and remote-file edits tied to this id
    let s = st.sessions.lock().unwrap().remove(&id);
    if let Some(s) = s { let _ = s.tx.send(Ctl::Close); }
}
#[tauri::command]
pub fn sess_log(app: AppHandle, st: State<'_, AppState>, id: String, enable: bool, o: Value) -> Value {
    if !enable { stop_log(&app, &id); return json!({}); }
    if !st.sessions.lock().unwrap().contains_key(&id) { return json!({ "error": "The session is closed" }); }
    match start_log(&app, &id, &s(&o, "name"), opt(&o, "dir").as_deref(), flag(&o, "ts")) {
        Ok(f) => json!({ "file": f }),
        Err(e) => json!({ "error": format!("Could not start the log: {e}") }),
    }
}

// ---------- local shells, WSL, mosh, rsh ----------
fn open_pty(app: &AppHandle, id: &str, c: &Value) -> Result<Sess, String> {
    let win = cfg!(windows);
    let (file, args): (String, Vec<String>) = match s(c, "type").as_str() {
        "wsl" => {
            let mut a = vec![];
            if let Some(d) = opt(c, "distro") { a.extend(["-d".into(), d]); }
            if let Some(u) = opt(c, "username") { a.extend(["-u".into(), u]); }
            a.extend(["--cd".into(), "~".into()]);
            ("wsl.exe".into(), a)
        }
        "rsh" => {
            let mut a = vec![];
            if let Some(u) = opt(c, "username") { a.extend(["-l".into(), u]); }
            a.push(s(c, "host"));
            ("rsh".into(), a)
        }
        "mosh" => {
            let mut a = vec![];
            let port = num(c, "port", 22);
            if port != 22 { a.push(format!("--ssh=ssh -p {port}")); }
            let user = s(c, "username");
            a.push(if user.is_empty() { s(c, "host") } else { format!("{user}@{}", s(c, "host")) });
            ("mosh".into(), a)
        }
        _ if win => win_shell(&s(c, "shell")),
        _ => {
            let sh = s(c, "shell");
            let file = if !sh.is_empty() && !["default", "powershell", "pwsh", "cmd", "gitbash"].contains(&sh.as_str()) { sh }
                else { std::env::var("SHELL").unwrap_or_else(|_| "/bin/bash".into()) };
            (file, vec![])
        }
    };
    let home = dirs::home_dir().unwrap_or_default();
    let mut cwd = home.clone();
    if let Some(d) = opt(c, "cwd") {
        let d = if d == "~" { home.to_string_lossy().into_owned() }
            else if let Some(rest) = d.strip_prefix("~/").or_else(|| d.strip_prefix("~\\")) { home.join(rest).to_string_lossy().into_owned() }
            else { d };
        if std::path::Path::new(&d).exists() { cwd = PathBuf::from(d); }
    }
    let size = PtySize { rows: num(c, "rows", 30) as u16, cols: num(c, "cols", 100) as u16, pixel_width: 0, pixel_height: 0 };
    let pair = native_pty_system().openpty(size).map_err(es)?;
    let mut cmd = CommandBuilder::new(&file);
    cmd.args(&args);
    cmd.cwd(&cwd);
    cmd.env("TERM", "xterm-256color");
    cmd.env("COLORTERM", "truecolor");
    cmd.env("TERM_PROGRAM", "linkshell");
    let mut child = pair.slave.spawn_command(cmd).map_err(|e| format!("Could not start {file}: {e}"))?;
    drop(pair.slave);
    let mut reader = pair.master.try_clone_reader().map_err(es)?;
    let mut writer = pair.master.take_writer().map_err(es)?;
    let mut killer = child.clone_killer();
    if let Some(cmdline) = opt(c, "startup") { let _ = writer.write_all(format!("{cmdline}\r").as_bytes()); }

    let (app_r, id_r) = (app.clone(), id.to_string());
    std::thread::spawn(move || {
        let mut buf = [0u8; 8192];
        loop {
            match reader.read(&mut buf) { Ok(0) | Err(_) => break, Ok(n) => emit(&app_r, &id_r, &buf[..n]) }
        }
        if let Ok(status) = child.wait() {
            if status.exit_code() != 0 { note(&app_r, &id_r, &format!("process exited with code {}", status.exit_code())); }
        }
        ended(&app_r, &id_r);
    });

    let (tx, mut rx) = mpsc::unbounded_channel::<Ctl>();
    let master = pair.master;
    tokio::spawn(async move {
        while let Some(m) = rx.recv().await {
            match m {
                Ctl::Write(b) | Ctl::Raw(b) => { let _ = writer.write_all(&b); let _ = writer.flush(); }
                Ctl::Resize(cols, rows) => { let _ = master.resize(PtySize { rows, cols, pixel_width: 0, pixel_height: 0 }); }
                Ctl::Close => break,
            }
        }
        let _ = killer.kill();
    });
    Ok(Sess { tx, ssh: None })
}

// ---------- telnet ----------
async fn open_telnet(app: &AppHandle, id: &str, c: &Value) -> Result<Sess, String> {
    let host = s(c, "host");
    let port = num(c, "port", 23) as u16;
    let sock = tokio::time::timeout(Duration::from_secs(25), TcpStream::connect((host.as_str(), port)))
        .await.map_err(|_| format!("Timed out while connecting to {host}"))?.map_err(es)?;
    let (mut rd, mut wr) = sock.into_split();
    let (tx, mut rx) = mpsc::unbounded_channel::<Ctl>();

    let (app_r, id_r, tx_r) = (app.clone(), id.to_string(), tx.clone());
    tokio::spawn(async move {
        let mut buf = [0u8; 8192];
        loop {
            let n = match rd.read(&mut buf).await { Ok(0) | Err(_) => break, Ok(n) => n };
            let (out, replies) = telnet_filter(&buf[..n]);
            for r in replies { let _ = tx_r.send(Ctl::Raw(r)); }
            if !out.is_empty() { emit(&app_r, &id_r, &out); }
        }
        ended(&app_r, &id_r);
    });
    tokio::spawn(async move {
        while let Some(m) = rx.recv().await {
            let bytes = match m {
                Ctl::Write(b) => { // double 0xFF, and send CR as CR LF
                    let mut o = Vec::with_capacity(b.len());
                    for x in b { if x == 255 { o.extend([255, 255]); } else if x == b'\r' { o.extend([b'\r', b'\n']); } else { o.push(x); } }
                    o
                }
                Ctl::Raw(b) => b,
                Ctl::Resize(..) => continue,
                Ctl::Close => break,
            };
            if wr.write_all(&bytes).await.is_err() { break; }
        }
        let _ = wr.shutdown().await;
    });
    Ok(Sess { tx, ssh: None })
}

/// Strips telnet commands out of the data and answers option negotiations (we refuse everything
/// except echo and suppress-go-ahead). Returns the text and the replies to send.
fn telnet_filter(buf: &[u8]) -> (Vec<u8>, Vec<Vec<u8>>) {
    let (mut out, mut replies, mut i) = (Vec::new(), Vec::new(), 0usize);
    while i < buf.len() {
        if buf[i] != 255 { out.push(buf[i]); i += 1; continue; }
        match buf.get(i + 1).copied() {
            Some(cmd @ 251..=254) => { // WILL WONT DO DONT
                if let Some(&o) = buf.get(i + 2) {
                    if cmd == 251 { replies.push(vec![255, if o == 1 || o == 3 { 253 } else { 254 }, o]); }
                    else if cmd == 253 { replies.push(vec![255, 252, o]); }
                }
                i += 3;
            }
            Some(250) => { // subnegotiation: skip to IAC SE
                let mut j = i + 2;
                while j + 1 < buf.len() && !(buf[j] == 255 && buf[j + 1] == 240) { j += 1; }
                i = j + 2;
            }
            Some(255) => { out.push(255); i += 2; }
            _ => i += 2,
        }
    }
    (out, replies)
}

// ---------- serial ----------
fn open_serial(app: &AppHandle, id: &str, c: &Value) -> Result<Sess, String> {
    use serialport::{DataBits, FlowControl, Parity, StopBits};
    let path = s(c, "serialPort");
    if path.is_empty() { return Err("Choose a serial port first.".into()); }
    let port = serialport::new(&path, num(c, "baud", 115200) as u32)
        .data_bits(match num(c, "dataBits", 8) { 5 => DataBits::Five, 6 => DataBits::Six, 7 => DataBits::Seven, _ => DataBits::Eight })
        .stop_bits(if num(c, "stopBits", 1) == 2 { StopBits::Two } else { StopBits::One })
        .parity(match s(c, "parity").as_str() { "odd" => Parity::Odd, "even" => Parity::Even, _ => Parity::None })
        .flow_control(if s(c, "flow") == "rtscts" { FlowControl::Hardware } else { FlowControl::None })
        .timeout(Duration::from_millis(100))
        .open().map_err(es)?;
    let mut rd = port.try_clone().map_err(es)?;
    let mut wr = port;
    let stop = Arc::new(AtomicBool::new(false));

    let (app_r, id_r, stop_r) = (app.clone(), id.to_string(), stop.clone());
    std::thread::spawn(move || {
        let mut buf = [0u8; 4096];
        while !stop_r.load(Ordering::Relaxed) {
            match rd.read(&mut buf) {
                Ok(0) => {}
                Ok(n) => emit(&app_r, &id_r, &buf[..n]),
                Err(e) if e.kind() == std::io::ErrorKind::TimedOut => {}
                Err(e) => { note(&app_r, &id_r, &e.to_string()); break; }
            }
        }
        ended(&app_r, &id_r);
    });
    let (tx, mut rx) = mpsc::unbounded_channel::<Ctl>();
    tokio::spawn(async move {
        while let Some(m) = rx.recv().await {
            match m { Ctl::Write(b) | Ctl::Raw(b) => { let _ = wr.write_all(&b); } Ctl::Close => break, Ctl::Resize(..) => {} }
        }
        stop.store(true, Ordering::Relaxed);
    });
    Ok(Sess { tx, ssh: None })
}
