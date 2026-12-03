use crate::state::*;
use russh::keys::{HashAlg, PrivateKeyWithHashAlg, PublicKeyOrCertificate};
use russh::{client, ChannelMsg, Disconnect};
use serde_json::{json, Value};
use std::{future::Future, pin::Pin, sync::Arc, time::Duration};
use tauri::{AppHandle, Emitter, Manager, State};
use tauri_plugin_dialog::{DialogExt, MessageDialogButtons, MessageDialogKind};
use tokio::{
    net::TcpStream,
    sync::{mpsc, oneshot},
};

fn es<E: std::fmt::Display>(e: E) -> String { e.to_string() }

// ---------- host keys ----------
/// Remote (-R) tunnels: server-side port -> where on this computer to connect.
pub type Remote = Arc<std::sync::Mutex<std::collections::HashMap<u32, (String, u16)>>>;

pub struct H {
    app: AppHandle,
    id: String, // "host:port"
    remote: Remote,
    /// Where X11 connections from the server go (host, TCP port), when X11 forwarding is on.
    x11: Option<(String, u16)>,
}

impl client::Handler for H {
    type Error = russh::Error;

    async fn check_server_key(&mut self, key: &PublicKeyOrCertificate) -> Result<bool, Self::Error> {
        let full = match key {
            PublicKeyOrCertificate::PublicKey { key, .. } => key.fingerprint(HashAlg::Sha256).to_string(),
            PublicKeyOrCertificate::Certificate(c) => c.public_key().fingerprint(HashAlg::Sha256).to_string(),
        };
        let fp = full.trim_start_matches("SHA256:").to_string();
        let (app, id) = (self.app.clone(), self.id.clone());
        // The dialog blocks until the user answers, so it runs off the async threads.
        Ok(tauri::async_runtime::spawn_blocking(move || verify_host(&app, &id, &fp)).await.unwrap_or(false))
    }

    // A program on the server opened a window: connect to the X server on this computer and pipe it through.
    async fn server_channel_open_x11(
        &mut self,
        channel: russh::Channel<client::Msg>,
        _originator_address: &str,
        _originator_port: u32,
        reply: client::ChannelOpenHandle,
        _session: &mut client::Session,
    ) -> Result<(), Self::Error> {
        let Some((host, port)) = self.x11.clone() else { return Ok(()) }; // not asked for: the dropped handle declines
        reply.accept().await;
        tokio::spawn(async move {
            if let Ok(mut sock) = TcpStream::connect((host.as_str(), port)).await {
                let mut s = channel.into_stream();
                let _ = tokio::io::copy_bidirectional(&mut sock, &mut s).await;
            }
        });
        Ok(())
    }

    // The server opens a channel for a connection that arrived on a remote-forwarded port.
    async fn server_channel_open_forwarded_tcpip(
        &mut self,
        channel: russh::Channel<client::Msg>,
        _connected_address: &str,
        connected_port: u32,
        _originator_address: &str,
        _originator_port: u32,
        reply: client::ChannelOpenHandle,
        _session: &mut client::Session,
    ) -> Result<(), Self::Error> {
        let target = self.remote.lock().unwrap().get(&connected_port).cloned();
        if let Some((host, port)) = target {
            reply.accept().await; // without a target the handle is dropped, which declines the channel
            tokio::spawn(async move {
                if let Ok(mut sock) = TcpStream::connect((host.as_str(), port)).await {
                    let mut s = channel.into_stream();
                    let _ = tokio::io::copy_bidirectional(&mut sock, &mut s).await;
                }
            });
        }
        Ok(())
    }
}

fn read_known(path: &std::path::Path) -> serde_json::Map<String, Value> {
    std::fs::read_to_string(path).ok().and_then(|t| serde_json::from_str(&t).ok()).unwrap_or_default()
}

/// Trusted keys live in known_hosts.json (host:port -> SHA256 fingerprint without padding),
/// the same file format the Electron version used. First use and changed keys ask the user.
fn verify_host(app: &AppHandle, id: &str, fp: &str) -> bool {
    let file = crate::store::data_dir(app).join("known_hosts.json");
    let mut kh = read_known(&file);
    if kh.is_empty() {
        if let Some(old) = dirs::config_dir().map(|d| d.join("linkshell").join("known_hosts.json")) { kh = read_known(&old); }
    }
    if kh.get(id).and_then(Value::as_str) == Some(fp) { return true; }
    let changed = kh.contains_key(id);
    let head = if changed { format!("The host key for {id} has CHANGED.") } else { format!("First connection to {id}") };
    let warn = if changed { "This can mean the server was reinstalled, or that someone is intercepting the connection.\n\n" } else { "" };
    let ok = app.dialog()
        .message(format!("{head}\n\nSHA256:{fp}\n\n{warn}Trust this key?"))
        .title("Host key")
        .kind(if changed { MessageDialogKind::Warning } else { MessageDialogKind::Info })
        .buttons(MessageDialogButtons::OkCancelCustom("Trust and connect".into(), "Cancel".into()))
        .blocking_show();
    if ok {
        kh.insert(id.to_string(), Value::String(fp.to_string()));
        let _ = std::fs::write(&file, serde_json::to_string_pretty(&kh).unwrap_or_default());
    }
    ok
}

// ---------- questions the server asks during sign-in ----------
// One-time codes, Duo, password changes: shown to the user in a dialog. None means cancelled.
async fn ask_user(app: &AppHandle, info: Value) -> Option<Vec<String>> {
    let st = app.state::<AppState>();
    let id = st.next("q");
    let (tx, rx) = oneshot::channel();
    st.prompts.lock().unwrap().insert(id.clone(), tx);
    let _ = app.emit("ssh:prompt", (id, info));
    rx.await.ok().flatten()
}

#[tauri::command]
pub fn ssh_prompt_reply(st: State<'_, AppState>, id: String, answers: Option<Vec<String>>) {
    if let Some(tx) = st.prompts.lock().unwrap().remove(&id) { let _ = tx.send(answers); }
}

fn is_password_prompt(p: &str) -> bool {
    let low = p.to_lowercase();
    low.contains("password")
        && !regex::Regex::new(r"one.?time|otp|token|verification|2fa|two.?factor|code|new password|again").unwrap().is_match(&low)
}

// ---------- connecting ----------
pub struct Conn {
    pub h: tokio::sync::RwLock<client::Handle<H>>,
    gw: Option<Arc<Conn>>,
    pub remote: Remote,
    /// Local listeners (tunnels, SOCKS) that belong to this connection.
    pub servers: std::sync::Mutex<Vec<tokio::task::AbortHandle>>,
    /// Extra connections opened for single tunnels that have a jump host of their own.
    pub extra: std::sync::Mutex<Vec<Arc<Conn>>>,
}

impl Conn {
    /// Closes this connection, any jump hosts it goes through and the per-tunnel connections.
    pub async fn close(&self) {
        let extra: Vec<Arc<Conn>> = self.extra.lock().unwrap().drain(..).collect();
        for e in extra { e.close_chain().await; }
        self.close_chain().await;
    }

    async fn close_chain(&self) {
        let mut cur: Option<&Conn> = Some(self);
        while let Some(c) = cur {
            for t in c.servers.lock().unwrap().drain(..) { t.abort(); }
            let _ = c.h.read().await.disconnect(Disconnect::ByApplication, "", "en").await;
            cur = c.gw.as_deref();
        }
    }
}

async fn auth_keyboard(app: &AppHandle, h: &mut client::Handle<H>, user: &str, password: Option<&str>, label: &str) -> Result<bool, String> {
    use client::KeyboardInteractiveAuthResponse as R;
    let mut r = h.authenticate_keyboard_interactive_start(user, None::<String>).await.map_err(es)?;
    let mut pw_used = false;
    loop {
        match r {
            R::Success => return Ok(true),
            R::Failure { .. } => return Ok(false),
            R::InfoRequest { name, instructions, prompts } => {
                let answers = if prompts.is_empty() {
                    vec![]
                } else if let (false, Some(pw), 1) = (pw_used, password, prompts.len()) {
                    // A lone password question is answered with the saved password, once.
                    if is_password_prompt(&prompts[0].prompt) {
                        pw_used = true;
                        vec![pw.to_string()]
                    } else {
                        ask_prompts(app, label, &name, &instructions, &prompts).await?
                    }
                } else {
                    ask_prompts(app, label, &name, &instructions, &prompts).await?
                };
                r = h.authenticate_keyboard_interactive_respond(answers).await.map_err(es)?;
            }
        }
    }
}

async fn ask_prompts(app: &AppHandle, label: &str, name: &str, instructions: &str, prompts: &[client::Prompt]) -> Result<Vec<String>, String> {
    let list: Vec<Value> = prompts.iter().map(|p| json!({ "prompt": p.prompt, "echo": p.echo })).collect();
    ask_user(app, json!({ "host": label, "name": name, "instructions": instructions, "prompts": list }))
        .await
        .ok_or_else(|| "Sign-in cancelled".to_string())
}

async fn authenticate(app: &AppHandle, h: &mut client::Handle<H>, c: &Value, label: &str) -> Result<(), String> {
    let user = s(c, "username");
    let password = opt(c, "password");
    let ok = match s(c, "auth").as_str() {
        "key" => {
            let key = russh::keys::load_secret_key(s(c, "keyPath"), opt(c, "passphrase").as_deref())
                .map_err(|e| format!("Could not read the key file: {e}"))?;
            let hash = h.best_supported_rsa_hash().await.map_err(es)?.flatten();
            let r = h.authenticate_publickey(&user, PrivateKeyWithHashAlg::new(Arc::new(key), hash)).await.map_err(es)?;
            matches!(r, client::AuthResult::Success)
        }
        "agent" => {
            let mut agent = agent_client().await?;
            let keys = agent.request_identities().await.map_err(es)?;
            if keys.is_empty() { return Err("The SSH agent has no keys loaded.".into()); }
            let hash = h.best_supported_rsa_hash().await.map_err(es)?.flatten();
            let mut ok = false;
            for k in keys {
                let russh::keys::agent::AgentIdentity::PublicKey { key: k, .. } = k else { continue }; // certificates are not supported
                if let Ok(client::AuthResult::Success) = h.authenticate_publickey_with(&user, k, hash, &mut agent).await { ok = true; break; }
            }
            ok
        }
        _ => {
            let r = h.authenticate_password(&user, password.clone().unwrap_or_default()).await.map_err(es)?;
            matches!(r, client::AuthResult::Success)
        }
    };
    if ok { return Ok(()); }
    // Servers that want a one-time code after the key or password, or only offer keyboard-interactive.
    if auth_keyboard(app, h, &user, password.as_deref(), label).await? { return Ok(()); }
    Err("Authentication failed: the server rejected every sign-in method.".into())
}

/// Connects (optionally through a chain of jump hosts) and signs in.
pub fn dial<'a>(app: &'a AppHandle, c: &'a Value) -> Pin<Box<dyn Future<Output = Result<Arc<Conn>, String>> + Send + 'a>> {
    Box::pin(async move {
        let host = s(c, "host");
        let port = num(c, "port", 22) as u16;
        let user = s(c, "username");
        let label = if user.is_empty() { host.clone() } else { format!("{user}@{host}") };
        let cfg = Arc::new(client::Config {
            keepalive_interval: Some(Duration::from_secs(15)),
            inactivity_timeout: None,
            ..Default::default()
        });
        let remote: Remote = Default::default();
        let x11 = if flag(c, "x11") { Some(x11_target(c)) } else { None };
        let handler = H { app: app.clone(), id: format!("{host}:{port}"), remote: remote.clone(), x11 };

        let (gw, mut handle) = match c.get("gateway").filter(|g| g.is_object()) {
            Some(g) => {
                let gw = dial(app, g).await?;
                let opened = gw.h.read().await.channel_open_direct_tcpip(host.clone(), port as u32, "127.0.0.1", 0).await;
                let ch = match opened { Ok(ch) => ch, Err(e) => { gw.close().await; return Err(format!("Could not reach {label} through the jump host: {e}")); } };
                match client::connect_stream(cfg, ch.into_stream(), handler).await {
                    Ok(h) => (Some(gw), h),
                    Err(e) => { gw.close().await; return Err(format!("{label}: {e}")); }
                }
            }
            None => {
                let sock = tokio::time::timeout(Duration::from_secs(25), TcpStream::connect((host.as_str(), port)))
                    .await
                    .map_err(|_| format!("Timed out while connecting to {label}"))?
                    .map_err(|e| format!("{label}: {e}"))?;
                let _ = sock.set_nodelay(true);
                let h = client::connect_stream(cfg, sock, handler).await.map_err(|e| format!("{label}: {e}"))?;
                (None, h)
            }
        };

        if let Err(e) = authenticate(app, &mut handle, c, &label).await {
            let _ = handle.disconnect(Disconnect::ByApplication, "", "en").await;
            if let Some(g) = &gw { g.close().await; }
            return Err(e);
        }
        Ok(Arc::new(Conn { h: tokio::sync::RwLock::new(handle), gw, remote, servers: Default::default(), extra: Default::default() }))
    })
}

// ---------- the shell session ----------
pub async fn open_shell(app: &AppHandle, id: &str, c: &Value) -> Result<Sess, String> {
    let conn = dial(app, c).await?;
    let (cols, rows) = (num(c, "cols", 100) as u32, num(c, "rows", 30) as u32);
    let setup = async {
        let ch = conn.h.read().await.channel_open_session().await.map_err(es)?;
        ch.request_pty(true, "xterm-256color", cols, rows, 0, 0, &[]).await.map_err(es)?;
        if flag(c, "x11") {
            // The server needs an authentication cookie to hand to programs; the X server on this
            // computer is expected to accept connections without one (VcXsrv: "Disable access control").
            let mut raw = [0u8; 16];
            rand::RngCore::fill_bytes(&mut rand::thread_rng(), &mut raw);
            let cookie: String = raw.iter().map(|b| format!("{b:02x}")).collect();
            let _ = ch.request_x11(false, false, "MIT-MAGIC-COOKIE-1", cookie, 0).await;
        }
        ch.request_shell(true).await.map_err(es)?;
        if let Some(cmd) = opt(c, "startup") { ch.data(format!("{cmd}\n").as_bytes()).await.map_err(es)?; }
        Ok::<_, String>(ch)
    };
    let ch = match setup.await {
        Ok(ch) => ch,
        Err(e) => { conn.close().await; return Err(e); }
    };

    // Tunnels saved with the connection start with the session; progress shows in the terminal.
    {
        let (app3, id3, conn3, c3) = (app.clone(), id.to_string(), conn.clone(), c.clone());
        tokio::spawn(async move {
            crate::tunnel::open_tunnels(&app3, &conn3, &c3, &|m| note(&app3, &id3, &m)).await;
        });
    }
    let (tx, mut rx) = mpsc::unbounded_channel::<Ctl>();
    let (app2, id2, conn2) = (app.clone(), id.to_string(), conn.clone());
    // Input and output run as two tasks. If one task did both, a full SSH send window (pasting a lot of
    // text, say) would stop it reading output, and the server, blocked writing that output, would never
    // free the window: the session would freeze.
    let (mut rd, wr) = ch.split();
    let writer = tokio::spawn(async move {
        while let Some(ctl) = rx.recv().await {
            match ctl {
                Ctl::Write(b) => { if wr.data(&b[..]).await.is_err() { break; } }
                Ctl::Resize(w, r) => { let _ = wr.window_change(w as u32, r as u32, 0, 0).await; }
                Ctl::Raw(_) => {}
                Ctl::Close => break,
            }
        }
        let _ = wr.close().await;
    });
    tokio::spawn(async move {
        // Output goes to the page in batches (up to ~5 ms or 32 KB), so a flood of output can't swamp the UI.
        let mut buf: Vec<u8> = Vec::new();
        loop {
            let m = if buf.is_empty() { rd.wait().await } else {
                match tokio::time::timeout(Duration::from_millis(5), rd.wait()).await {
                    Ok(m) => m,
                    Err(_) => { emit(&app2, &id2, &buf); buf.clear(); continue; }
                }
            };
            match m {
                Some(ChannelMsg::Data { data }) | Some(ChannelMsg::ExtendedData { data, .. }) => {
                    buf.extend_from_slice(&data);
                    if buf.len() >= 32 * 1024 { emit(&app2, &id2, &buf); buf.clear(); }
                }
                Some(ChannelMsg::Eof) | Some(ChannelMsg::Close) | None => break,
                _ => {}
            }
        }
        if !buf.is_empty() { emit(&app2, &id2, &buf); }
        writer.abort();
        conn2.close().await;
        ended(&app2, &id2);
    });
    Ok(Sess { tx, ssh: Some(conn) })
}

// ---------- current folder of the shell, so the file panel can follow it ----------
// Runs on a separate channel of the same connection: the interactive shell is the sibling process
// with a terminal on stdin. Linux only (needs /proc); returns None elsewhere.
const CWD_CMD: &str = r#"exec sh -c 'for c in $(pgrep -P $PPID 2>/dev/null); do case "$(readlink /proc/$c/fd/0 2>/dev/null)" in /dev/pts/*) readlink /proc/$c/cwd 2>/dev/null; exit 0;; esac; done'"#;

#[tauri::command]
pub async fn ssh_cwd(st: State<'_, AppState>, id: String) -> Result<Option<String>, String> {
    let conn = st.sessions.lock().unwrap().get(&id).and_then(|s| s.ssh.clone());
    let Some(conn) = conn else { return Ok(None) };
    let run = async {
        let mut ch = conn.h.read().await.channel_open_session().await.ok()?;
        ch.exec(true, CWD_CMD).await.ok()?;
        let mut out = Vec::new();
        while let Some(m) = ch.wait().await {
            match m {
                ChannelMsg::Data { data } => out.extend_from_slice(&data),
                ChannelMsg::Close => break,
                _ => {}
            }
        }
        let text = String::from_utf8_lossy(&out).to_string();
        let first = text.lines().next().unwrap_or("").trim().to_string();
        first.starts_with('/').then_some(first)
    };
    Ok(tokio::time::timeout(Duration::from_secs(5), run).await.ok().flatten())
}

/// Connects to the running SSH agent: SSH_AUTH_SOCK on Linux/macOS; on Windows the OpenSSH agent
/// pipe first, then Pageant.
async fn agent_client() -> Result<russh::keys::agent::client::AgentClient<Box<dyn russh::keys::agent::client::AgentStream + Send + Unpin>>, String> {
    use russh::keys::agent::client::AgentClient;
    #[cfg(unix)]
    { return AgentClient::connect_env().await.map(|a| a.dynamic()).map_err(|e| format!("Could not reach the SSH agent: {e}")); }
    #[cfg(windows)]
    {
        if let Ok(a) = AgentClient::connect_named_pipe(r"\\.\pipe\openssh-ssh-agent").await { return Ok(a.dynamic()); }
        return AgentClient::connect_pageant().await.map(|a| a.dynamic()).map_err(|e| format!("Could not reach the SSH agent (OpenSSH agent or Pageant): {e}"));
    }
}

/// The X server to forward to, from the connection ("localhost:0", ":0", "10.0.0.5:1.0") or the DISPLAY variable.
fn x11_target(c: &Value) -> (String, u16) {
    let d = opt(c, "x11Display").or_else(|| std::env::var("DISPLAY").ok()).unwrap_or_else(|| "localhost:0".into());
    let (host, rest) = d.rsplit_once(':').unwrap_or(("", "0"));
    let n: u16 = rest.split('.').next().and_then(|x| x.parse().ok()).unwrap_or(0);
    (if host.is_empty() { "127.0.0.1".to_string() } else { host.to_string() }, 6000 + n)
}
