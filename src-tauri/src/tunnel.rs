// Tunnels over an SSH connection: local (-L), remote (-R) and SOCKS5 (-D), the standalone
// "Tunnels" panel, and the local port the file/web features use to reach a host through a session.
use crate::{ssh::Conn, state::*};
use serde_json::{json, Value};
use std::{future::Future, sync::Arc, time::Duration};
use tauri::{AppHandle, Emitter, Manager, State};
use tokio::{
    io::{AsyncReadExt, AsyncWriteExt},
    net::{TcpListener, TcpStream},
};

fn es<E: std::fmt::Display>(e: E) -> String { e.to_string() }

async fn open_direct(conn: &Conn, host: &str, port: u16) -> Result<russh::Channel<russh::client::Msg>, russh::Error> {
    conn.h.read().await.channel_open_direct_tcpip(host.to_string(), port as u32, "127.0.0.1", 0).await
}

/// Listens on 127.0.0.1 and runs `handler` for every connection. The listener stops when the
/// SSH connection is closed (its abort handle is kept on the Conn).
async fn listen<F, Fut>(conn: &Arc<Conn>, port: u16, handler: F) -> Result<u16, String>
where
    F: Fn(Arc<Conn>, TcpStream) -> Fut + Send + Sync + 'static,
    Fut: Future<Output = ()> + Send + 'static,
{
    let l = TcpListener::bind(("127.0.0.1", port)).await.map_err(es)?;
    let actual = l.local_addr().map_err(es)?.port();
    let c = conn.clone();
    let task = tokio::spawn(async move {
        loop {
            let Ok((sock, _)) = l.accept().await else { break };
            let _ = sock.set_nodelay(true);
            tokio::spawn(handler(c.clone(), sock));
        }
    });
    conn.servers.lock().unwrap().push(task.abort_handle());
    Ok(actual)
}

pub async fn local_forward(conn: &Arc<Conn>, lp: u16, host: String, port: u16) -> Result<u16, String> {
    listen(conn, lp, move |c, mut sock| {
        let host = host.clone();
        async move {
            if let Ok(ch) = open_direct(&c, &host, port).await {
                let mut s = ch.into_stream();
                let _ = tokio::io::copy_bidirectional(&mut sock, &mut s).await;
            }
        }
    })
    .await
}

// SOCKS5 server whose connections are opened by the SSH server (like ssh -D). Host names are
// passed through unresolved, so the server's DNS answers them.
fn socks_reply(code: u8) -> [u8; 10] { [5, code, 0, 1, 0, 0, 0, 0, 0, 0] }

async fn socks_session(c: Arc<Conn>, mut sock: TcpStream) -> Option<()> {
    let mut h = [0u8; 2];
    sock.read_exact(&mut h).await.ok()?;
    if h[0] != 5 { return None; }
    let mut methods = vec![0u8; h[1] as usize];
    sock.read_exact(&mut methods).await.ok()?;
    sock.write_all(&[5, 0]).await.ok()?; // no authentication: it only listens on 127.0.0.1
    let mut r = [0u8; 4];
    sock.read_exact(&mut r).await.ok()?;
    let host = match r[3] {
        1 => { let mut a = [0u8; 4]; sock.read_exact(&mut a).await.ok()?; std::net::Ipv4Addr::from(a).to_string() }
        3 => {
            let mut n = [0u8; 1]; sock.read_exact(&mut n).await.ok()?;
            let mut name = vec![0u8; n[0] as usize]; sock.read_exact(&mut name).await.ok()?;
            String::from_utf8_lossy(&name).into_owned()
        }
        4 => { let mut a = [0u8; 16]; sock.read_exact(&mut a).await.ok()?; std::net::Ipv6Addr::from(a).to_string() }
        _ => { let _ = sock.write_all(&socks_reply(8)).await; return None; }
    };
    let mut p = [0u8; 2];
    sock.read_exact(&mut p).await.ok()?;
    let port = u16::from_be_bytes(p);
    if r[1] != 1 { let _ = sock.write_all(&socks_reply(7)).await; return None; } // only CONNECT
    match open_direct(&c, &host, port).await {
        Ok(ch) => {
            sock.write_all(&socks_reply(0)).await.ok()?;
            let mut s = ch.into_stream();
            let _ = tokio::io::copy_bidirectional(&mut sock, &mut s).await;
        }
        Err(e) => {
            let code = if e.to_string().to_lowercase().contains("refused") { 5 } else { 4 };
            let _ = sock.write_all(&socks_reply(code)).await;
        }
    }
    Some(())
}

pub async fn socks_proxy(conn: &Arc<Conn>, lp: u16) -> Result<u16, String> {
    listen(conn, lp, |c, sock| async move { let _ = socks_session(c, sock).await; }).await
}

/// Opens the tunnels listed in a connection (`tunnels: [{type, listenPort, destHost, destPort, jump?}]`).
/// A tunnel with a `jump` (a resolved jump host chain) gets its own SSH connection to the same server,
/// reached through that jump host instead of the connection's own route.
pub async fn open_tunnels(app: &AppHandle, conn: &Arc<Conn>, parent: &Value, log: &(dyn Fn(String) + Send + Sync)) {
    let Some(list) = parent.get("tunnels").and_then(Value::as_array) else { return };
    for t in list {
        let lp = num(t, "listenPort", 0) as u16;
        let dp = num(t, "destPort", 0) as u16;
        let dh = opt(t, "destHost").unwrap_or_else(|| "127.0.0.1".into());
        let kind = s(t, "type");
        let target: Arc<Conn> = match t.get("jump").filter(|j| j.is_object()) {
            Some(j) if matches!(kind.as_str(), "L" | "D" | "R") => {
                let mut pc = parent.clone();
                if let Some(o) = pc.as_object_mut() { o.insert("gateway".into(), j.clone()); o.remove("tunnels"); }
                match crate::ssh::dial(app, &pc).await {
                    Ok(x) => { conn.extra.lock().unwrap().push(x.clone()); x }
                    Err(e) => { log(format!("tunnel {kind} {lp} failed through its jump host: {e}")); continue; }
                }
            }
            _ => conn.clone(),
        };
        let conn = &target;
        let r: Result<String, String> = match kind.as_str() {
            "L" => local_forward(conn, lp, dh.clone(), dp).await.map(|_| format!("tunnel: local {lp} -> {dh}:{dp}")),
            "D" => socks_proxy(conn, lp).await.map(|_| format!("tunnel: SOCKS5 proxy on 127.0.0.1:{lp}")),
            "R" => {
                conn.remote.lock().unwrap().insert(lp as u32, (dh.clone(), dp));
                let res = conn.h.read().await.tcpip_forward("0.0.0.0", lp as u32).await;
                res.map(|_| format!("tunnel: remote {lp} -> {dh}:{dp}")).map_err(es)
            }
            _ => continue,
        };
        match r { Ok(m) => log(m), Err(e) => log(format!("tunnel {kind} {lp} failed: {e}")) }
    }
}

// ---------- the Tunnels panel: a connection of its own that only forwards ----------
#[tauri::command]
pub async fn tunnel_start(app: AppHandle, st: State<'_, AppState>, c: Value) -> Result<Value, String> {
    let id = s(&c, "id");
    if st.tunnels.lock().unwrap().contains_key(&id) { return Ok(json!({ "error": "Already running" })); }
    let conn = match crate::ssh::dial(&app, &c).await { Ok(x) => x, Err(e) => return Ok(json!({ "error": e })) };
    let lines = std::sync::Mutex::new(Vec::<String>::new());
    open_tunnels(&app, &conn, &c, &|m| lines.lock().unwrap().push(m)).await;
    st.tunnels.lock().unwrap().insert(id.clone(), conn.clone());
    // Tell the UI if the connection drops by itself.
    let (app2, id2) = (app.clone(), id.clone());
    tokio::spawn(async move {
        loop {
            tokio::time::sleep(Duration::from_secs(2)).await;
            let alive = app2.state::<AppState>().tunnels.lock().unwrap().contains_key(&id2);
            if !alive { break; }
            if conn.h.read().await.is_closed() {
                if app2.state::<AppState>().tunnels.lock().unwrap().remove(&id2).is_some() {
                    conn.close().await;
                    let _ = app2.emit("tunnel:stopped", &id2);
                }
                break;
            }
        }
    });
    let logs = lines.lock().unwrap().clone();
    Ok(json!({ "logs": logs }))
}

#[tauri::command]
pub async fn tunnel_stop(st: State<'_, AppState>, id: String) -> Result<bool, String> {
    let c = st.tunnels.lock().unwrap().remove(&id);
    if let Some(c) = c { c.close().await; }
    Ok(true)
}

#[tauri::command]
pub fn tunnel_running(st: State<'_, AppState>) -> Vec<String> {
    st.tunnels.lock().unwrap().keys().cloned().collect()
}

/// A local port that forwards to host:port through an open SSH tab (used by the web features).
#[tauri::command]
pub async fn ssh_web_tunnel(st: State<'_, AppState>, id: String, host: Option<String>, port: Value) -> Result<Value, String> {
    let conn = st.sessions.lock().unwrap().get(&id).and_then(|x| x.ssh.clone());
    let Some(conn) = conn else { return Ok(json!({ "error": "No active SSH session" })) };
    let port = match &port { Value::Number(n) => n.as_u64(), Value::String(x) => x.trim().parse().ok(), _ => None };
    let Some(port) = port.filter(|p| *p > 0 && *p < 65536) else { return Ok(json!({ "error": "Invalid port" })) };
    let host = host.filter(|h| !h.is_empty()).unwrap_or_else(|| "127.0.0.1".into());
    Ok(match local_forward(&conn, 0, host, port as u16).await {
        Ok(p) => json!({ "port": p }),
        Err(e) => json!({ "error": e }),
    })
}
