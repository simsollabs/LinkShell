use crate::state::*;
use crate::term::{git_bash_path, on_path, pwsh_path};
use futures_util::{stream, SinkExt, StreamExt};
use serde_json::{json, Value};
use std::{
    path::PathBuf,
    process::{Command, Stdio},
    time::{Duration, Instant},
};
use tauri::{AppHandle, Manager, State};
use tauri_plugin_dialog::DialogExt;
use tokio::{io::{AsyncReadExt, AsyncWriteExt}, net::{TcpListener, TcpStream}};

fn es<E: std::fmt::Display>(e: E) -> String { e.to_string() }

/// A command that doesn't flash a console window on Windows.
pub(crate) fn command(program: &str) -> Command {
    let mut c = Command::new(program);
    #[cfg(windows)]
    { use std::os::windows::process::CommandExt; c.creation_flags(0x0800_0000); }
    c
}
fn detach(bin: &str, args: &[String]) -> Result<(), String> {
    command(bin).args(args).stdin(Stdio::null()).stdout(Stdio::null()).stderr(Stdio::null())
        .spawn().map(|_| ()).map_err(|e| format!("Could not start {bin}: {e}"))
}

// ---------- app info ----------
fn win_build() -> u64 {
    if !cfg!(windows) { return 0; }
    let out = command("cmd").args(["/C", "ver"]).output().ok().map(|o| String::from_utf8_lossy(&o.stdout).to_string()).unwrap_or_default();
    regex::Regex::new(r"\d+\.\d+\.(\d+)").unwrap().captures(&out).and_then(|c| c[1].parse().ok()).unwrap_or(0)
}

#[tauri::command]
pub fn app_info(app: AppHandle) -> Value {
    let win = cfg!(windows);
    let mut shells = vec![];
    if win {
        if pwsh_path().is_some() { shells.push(json!(["pwsh", "PowerShell 7"])); }
        shells.push(json!(["powershell", "Windows PowerShell"]));
        shells.push(json!(["cmd", "Command Prompt"]));
        if git_bash_path().is_some() { shells.push(json!(["gitbash", "Git Bash"])); }
    }
    json!({
        "name": "linkshell",
        "platform": if win { "win32" } else if cfg!(target_os = "macos") { "darwin" } else { "linux" },
        "version": env!("CARGO_PKG_VERSION"),
        "home": dirs::home_dir().unwrap_or_default(),
        "winBuild": win_build(),
        "logDir": default_log_dir(&app),
        "shells": shells
    })
}

// ---------- dialogs and shell integration ----------
async fn blocking<T: Send + 'static>(f: impl FnOnce() -> T + Send + 'static) -> Result<T, String> {
    tauri::async_runtime::spawn_blocking(f).await.map_err(es)
}

#[tauri::command]
pub async fn pick_file(app: AppHandle) -> Result<Option<String>, String> {
    let dir = dirs::home_dir().unwrap_or_default().join(".ssh");
    let p = blocking(move || app.dialog().file().set_directory(dir).blocking_pick_file()).await?;
    Ok(p.and_then(|p| p.into_path().ok()).map(|p| p.to_string_lossy().into_owned()))
}
#[tauri::command]
pub async fn pick_folder(app: AppHandle, start: Option<String>) -> Result<Option<String>, String> {
    let dir = start.map(PathBuf::from).or_else(|| app.path().document_dir().ok()).unwrap_or_default();
    let p = blocking(move || app.dialog().file().set_directory(dir).blocking_pick_folder()).await?;
    Ok(p.and_then(|p| p.into_path().ok()).map(|p| p.to_string_lossy().into_owned()))
}
#[tauri::command]
pub async fn pick_program(app: AppHandle) -> Result<Option<String>, String> {
    let p = blocking(move || {
        let mut d = app.dialog().file();
        if cfg!(windows) { d = d.add_filter("Programs", &["exe", "cmd", "bat"]).set_directory(std::env::var("ProgramFiles").unwrap_or_default()); }
        else { d = d.set_directory("/usr/bin"); }
        d.blocking_pick_file()
    }).await?;
    Ok(p.and_then(|p| p.into_path().ok()).map(|p| p.to_string_lossy().into_owned()))
}

#[tauri::command]
pub fn shell_open(url: String) {
    if url.starts_with("http://") || url.starts_with("https://") { let _ = open::that(url); }
}
#[tauri::command]
pub fn logs_open(app: AppHandle, dir: Option<String>) -> Result<(), String> {
    let d = dir.filter(|d| !d.is_empty()).map(PathBuf::from).unwrap_or_else(|| default_log_dir(&app));
    let _ = std::fs::create_dir_all(&d);
    open::that(d).map_err(es)
}
#[tauri::command]
pub fn logs_show(file: String) {
    let p = PathBuf::from(&file);
    if !p.exists() { return; }
    if cfg!(windows) { let _ = command("explorer").arg(format!("/select,{file}")).spawn(); }
    else if cfg!(target_os = "macos") { let _ = Command::new("open").args(["-R", &file]).spawn(); }
    else if let Some(parent) = p.parent() { let _ = open::that(parent); }
}

// ---------- device lists ----------
#[tauri::command]
pub fn serial_list() -> Vec<Value> {
    serialport::available_ports().unwrap_or_default().into_iter().map(|p| {
        let info = match p.port_type {
            serialport::SerialPortType::UsbPort(u) => [u.manufacturer, u.product].into_iter().flatten().collect::<Vec<_>>().join(" "),
            _ => String::new(),
        };
        json!({ "path": p.port_name, "info": info })
    }).collect()
}
#[tauri::command]
pub fn wsl_list() -> Vec<String> {
    if !cfg!(windows) { return vec![]; }
    let Ok(out) = command("wsl.exe").args(["-l", "-q"]).output() else { return vec![] };
    if !out.status.success() { return vec![]; }
    let units: Vec<u16> = out.stdout.chunks_exact(2).map(|b| u16::from_le_bytes([b[0], b[1]])).collect();
    String::from_utf16_lossy(&units).lines().map(|l| l.replace('\0', "").trim().to_string()).filter(|l| !l.is_empty()).collect()
}

// ---------- reachability lights and the port scanner ----------
fn why(e: &std::io::Error) -> String {
    use std::io::ErrorKind::*;
    let m = e.to_string().to_lowercase();
    match e.kind() {
        ConnectionRefused => "connection refused".into(),
        ConnectionReset => "connection reset".into(),
        HostUnreachable => "host unreachable".into(),
        NetworkUnreachable => "network unreachable".into(),
        _ if m.contains("lookup") || m.contains("no such host") || m.contains("not known") || m.contains("name or service") => "host name not found".into(),
        _ => e.to_string(),
    }
}
async fn probe(host: &str, port: u16) -> Value {
    let t0 = Instant::now();
    match tokio::time::timeout(Duration::from_millis(2500), TcpStream::connect((host, port))).await {
        Err(_) => json!({ "ok": false, "why": "no answer (timed out)" }),
        Ok(Ok(_)) => json!({ "ok": true, "ms": t0.elapsed().as_millis() as u64 }),
        Ok(Err(e)) => json!({ "ok": false, "why": why(&e) }),
    }
}

#[tauri::command]
pub async fn net_probe(targets: Vec<Value>) -> Value {
    let list: Vec<Value> = targets.into_iter().filter(|t| !s(t, "host").is_empty() && num(t, "port", 0) > 0).take(500).collect();
    let results: Vec<(String, Value)> = stream::iter(list)
        .map(|t| async move { (s(&t, "key"), probe(&s(&t, "host"), num(&t, "port", 0) as u16).await) })
        .buffer_unordered(16).collect().await;
    Value::Object(results.into_iter().collect())
}

#[tauri::command]
pub async fn tool_portscan(host: String, spec: String, timeout: u64) -> Vec<u16> {
    let mut ports: Vec<u16> = vec![];
    for part in spec.split(',') {
        let mut it = part.trim().split('-').map(|x| x.trim().parse::<u32>().unwrap_or(0));
        let (a, b) = (it.next().unwrap_or(0), it.next().unwrap_or(0));
        if a == 0 { continue; }
        for p in a..=b.max(a) { if p <= 65535 && ports.len() < 5000 { ports.push(p as u16); } }
    }
    let wait = Duration::from_millis(timeout.max(100));
    let mut open: Vec<u16> = stream::iter(ports)
        .map(|p| { let host = host.clone(); async move {
            matches!(tokio::time::timeout(wait, TcpStream::connect((host.as_str(), p))).await, Ok(Ok(_))).then_some(p)
        } })
        .buffer_unordered(150).filter_map(|x| async move { x }).collect().await;
    open.sort_unstable();
    open
}

// ---------- external launchers: RDP and XDMCP (until the embedded RDP client lands) ----------
#[tauri::command]
pub async fn ext_open(c: Value) -> Value {
    match blocking(move || ext_open_sync(&c)).await {
        Ok(Ok(())) => json!({}),
        Ok(Err(e)) | Err(e) => json!({ "error": e }),
    }
}
fn ext_open_sync(c: &Value) -> Result<(), String> {
    let (host, kind) = (s(c, "host"), s(c, "type"));
    let port = num(c, "port", 3389);
    if kind == "rdp" {
        let target = if port != 3389 { format!("{host}:{port}") } else { host.clone() };
        if cfg!(windows) {
            let (user, pass) = (s(c, "username"), s(c, "password"));
            if !user.is_empty() && !pass.is_empty() {
                let _ = command("cmdkey").args([format!("/generic:TERMSRV/{host}"), format!("/user:{user}"), format!("/pass:{pass}")]).status();
            }
            let mut a = vec![format!("/v:{target}")];
            if flag(c, "fullscreen") { a.push("/f".into()); }
            if flag(c, "admin") { a.push("/admin".into()); }
            if flag(c, "multimon") { a.push("/multimon".into()); }
            return detach("mstsc.exe", &a);
        }
        for bin in ["xfreerdp3", "xfreerdp", "wlfreerdp"] {
            if on_path(bin).is_none() { continue; }
            let mut a = vec![format!("/v:{target}"), "/cert:ignore".into(), "+clipboard".into(), "/dynamic-resolution".into()];
            if let Some(u) = opt(c, "username") { a.push(format!("/u:{u}")); }
            if let Some(p) = opt(c, "password") { a.push(format!("/p:{p}")); }
            if flag(c, "fullscreen") { a.push("/f".into()); }
            if flag(c, "admin") { a.push("/admin".into()); }
            if flag(c, "multimon") { a.push("/multimon".into()); }
            return detach(bin, &a);
        }
        if on_path("remmina").is_some() {
            let user = opt(c, "username").map(|u| format!("{u}@")).unwrap_or_default();
            return detach("remmina", &["-c".into(), format!("rdp://{user}{target}")]);
        }
        return Err("Install FreeRDP (xfreerdp) or Remmina to open RDP sessions on Linux.".into());
    }
    if kind == "xdmcp" {
        let disp = format!(":{}", 10 + rand::random::<u8>() % 40);
        let size = opt(c, "resolution").unwrap_or_else(|| "1280x800".into());
        if cfg!(windows) {
            if on_path("vcxsrv.exe").is_none() { return Err("Install VcXsrv to use XDMCP on Windows.".into()); }
            return detach("vcxsrv", &[disp, "-query".into(), host]);
        }
        if on_path("Xephyr").is_none() { return Err("Install Xephyr (package xserver-xephyr) to use XDMCP.".into()); }
        return detach("Xephyr", &[disp, "-query".into(), host, "-screen".into(), size, "-resizeable".into()]);
    }
    Err("Unsupported session type".into())
}

// ---------- VNC: WebSocket bridge for the embedded noVNC viewer ----------
#[tauri::command]
pub async fn vnc_open(st: State<'_, AppState>, c: Value) -> Result<Value, String> {
    let (host, port) = (s(&c, "host"), num(&c, "port", 5900) as u16);
    let mut raw = [0u8; 12];
    rand::RngCore::fill_bytes(&mut rand::thread_rng(), &mut raw);
    let token: String = raw.iter().map(|b| format!("{b:02x}")).collect();
    let listener = match TcpListener::bind("127.0.0.1:0").await { Ok(l) => l, Err(e) => return Ok(json!({ "error": e.to_string() })) };
    let local = listener.local_addr().map_err(es)?.port();
    let tok = token.clone();
    let task = tokio::spawn(async move {
        while let Ok((sock, _)) = listener.accept().await {
            let (tok, host) = (tok.clone(), host.clone());
            tokio::spawn(async move { let _ = bridge(sock, tok, host, port).await; });
        }
    });
    let id = st.next("v");
    st.bridges.lock().unwrap().insert(id.clone(), task.abort_handle());
    Ok(json!({ "id": id, "url": format!("ws://127.0.0.1:{local}/{token}") }))
}

async fn bridge(sock: TcpStream, token: String, host: String, port: u16) -> Result<(), Box<dyn std::error::Error + Send + Sync>> {
    use tokio_tungstenite::tungstenite::{handshake::server::{ErrorResponse, Request, Response}, http, Message};
    let want = format!("/{token}");
    let ws = tokio_tungstenite::accept_hdr_async(sock, move |req: &Request, resp: Response| -> Result<Response, ErrorResponse> {
        if req.uri().path() == want { Ok(resp) } else { Err(http::Response::builder().status(403).body(None).unwrap()) }
    }).await?;
    let tcp = TcpStream::connect((host.as_str(), port)).await?;
    let (mut tr, mut tw) = tcp.into_split();
    let (mut ws_tx, mut ws_rx) = ws.split();
    let to_ws = async {
        let mut buf = vec![0u8; 16384];
        loop {
            let n = tr.read(&mut buf).await?;
            if n == 0 { break; }
            ws_tx.send(Message::Binary(buf[..n].to_vec())).await?;
        }
        Ok::<(), Box<dyn std::error::Error + Send + Sync>>(())
    };
    let to_tcp = async {
        while let Some(m) = ws_rx.next().await {
            match m? { Message::Binary(d) => tw.write_all(&d).await?, Message::Close(_) => break, _ => {} }
        }
        Ok::<(), Box<dyn std::error::Error + Send + Sync>>(())
    };
    tokio::select! { r = to_ws => r, r = to_tcp => r }
}

#[tauri::command]
pub fn vnc_close(st: State<'_, AppState>, id: String) -> bool {
    if let Some(t) = st.bridges.lock().unwrap().remove(&id) { t.abort(); }
    true
}
