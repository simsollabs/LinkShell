// In-app web tabs: every tab is a native child webview laid over the page's placeholder box
// (ui/bridge.js keeps its position in sync). "Browse via SSH" tabs go through a local SOCKS5 proxy
// that opens connections on the SSH server, so DNS, VPN and "localhost" are the server's.
use crate::{ssh::Conn, state::*};
use serde_json::{json, Value};
use std::{sync::Arc, time::Duration};
use tauri::{
    webview::{NewWindowResponse, PageLoadEvent, WebviewBuilder},
    AppHandle, Emitter, LogicalPosition, LogicalSize, Manager, State, WebviewUrl,
};

fn es<E: std::fmt::Display>(e: E) -> String { e.to_string() }
fn label(id: &str) -> String { format!("web-{id}") }

/// Where a "browse via SSH" partition keeps its browser data.
fn partition_dir(partition: &str) -> std::path::PathBuf {
    let safe: String = partition.chars().map(|c| if c.is_ascii_alphanumeric() || c == '-' || c == '_' { c } else { '_' }).collect();
    std::env::temp_dir().join("linkshell-web").join(safe)
}
/// Browser data left behind by an earlier run (a crash, or a tab group that was never closed).
fn clean_old_data() {
    static ONCE: std::sync::Once = std::sync::Once::new();
    ONCE.call_once(|| { let _ = std::fs::remove_dir_all(std::env::temp_dir().join("linkshell-web")); });
}

/// A proxy for a "browse via SSH" partition. `own` means the SSH connection was opened just for
/// browsing and is closed with the partition.
pub struct Via { port: u16, conn: Arc<Conn>, own: bool }

#[tauri::command]
pub async fn web_via_session(st: State<'_, AppState>, sid: String, partition: String) -> Result<Value, String> {
    clean_old_data();
    if st.via.lock().unwrap().contains_key(&partition) { return Ok(json!({})); }
    let conn = st.sessions.lock().unwrap().get(&sid).and_then(|s| s.ssh.clone());
    let Some(conn) = conn else { return Ok(json!({ "error": "No active SSH session" })) };
    Ok(match crate::tunnel::socks_proxy(&conn, 0).await {
        Ok(port) => { st.via.lock().unwrap().insert(partition, Via { port, conn, own: false }); json!({}) }
        Err(e) => json!({ "error": e }),
    })
}

#[tauri::command]
pub async fn web_via_connection(app: AppHandle, st: State<'_, AppState>, run: Value, partition: String) -> Result<Value, String> {
    clean_old_data();
    if st.via.lock().unwrap().contains_key(&partition) { return Ok(json!({})); }
    let conn = match crate::ssh::dial(&app, &run).await { Ok(c) => c, Err(e) => return Ok(json!({ "error": e })) };
    let port = match crate::tunnel::socks_proxy(&conn, 0).await { Ok(p) => p, Err(e) => { conn.close().await; return Ok(json!({ "error": e })); } };
    st.via.lock().unwrap().insert(partition.clone(), Via { port, conn: conn.clone(), own: true });
    // Tell the UI if the connection drops by itself.
    tokio::spawn(async move {
        loop {
            tokio::time::sleep(Duration::from_secs(2)).await;
            if !app.state::<AppState>().via.lock().unwrap().contains_key(&partition) { break; }
            if conn.h.read().await.is_closed() {
                app.state::<AppState>().via.lock().unwrap().remove(&partition);
                conn.close().await;
                let _ = app.emit("web:viaClosed", &partition);
                break;
            }
        }
    });
    Ok(json!({}))
}

#[tauri::command]
pub async fn web_via_release(st: State<'_, AppState>, partition: String) -> Result<(), String> {
    let v = st.via.lock().unwrap().remove(&partition);
    if let Some(v) = v { if v.own { v.conn.close().await; } }
    // The webviews of this partition are closing; give them a moment to let go of the folder.
    let dir = partition_dir(&partition);
    tokio::spawn(async move { tokio::time::sleep(Duration::from_secs(5)).await; let _ = std::fs::remove_dir_all(dir); });
    Ok(())
}

#[tauri::command]
pub async fn web_create(app: AppHandle, st: State<'_, AppState>, id: String, url: String, partition: Option<String>, x: f64, y: f64, w: f64, h: f64) -> Result<Value, String> {
    let Some(window) = app.get_window("main") else { return Ok(json!({ "error": "No main window" })) };
    let parsed = match url.parse() { Ok(u) => u, Err(e) => return Ok(json!({ "error": format!("Bad address: {e}") })) };
    let port = match &partition {
        Some(p) => match st.via.lock().unwrap().get(p) {
            Some(v) => Some(v.port),
            None => return Ok(json!({ "error": "The SSH connection for this tab is closed." })),
        },
        None => None,
    };

    let (a1, a2, a3, a4) = (app.clone(), app.clone(), app.clone(), app.clone());
    let (i1, i2, i3, i4) = (id.clone(), id.clone(), id.clone(), id.clone());
    let part = partition.clone();
    let mut b = WebviewBuilder::new(label(&id), WebviewUrl::External(parsed))
        .on_download(crate::downloads::hook(app.clone()))
        .on_navigation(move |u| { let _ = a1.emit("web:event", json!({ "id": i1, "kind": "nav", "url": u.as_str() })); true })
        .on_page_load(move |_, p| {
            let kind = if matches!(p.event(), PageLoadEvent::Started) { "started" } else { "finished" };
            let _ = a2.emit("web:event", json!({ "id": i2, "kind": kind, "url": p.url().as_str() }));
        })
        .on_document_title_changed(move |_, t| { let _ = a3.emit("web:event", json!({ "id": i3, "kind": "title", "title": t })); })
        // window.open and target=_blank: the UI opens it as a new tab (on the same connection).
        .on_new_window(move |u, _| {
            let _ = a4.emit("web:open", json!([u.as_str(), part.clone()]));
            let _ = &i4;
            NewWindowResponse::Deny
        });
    if let Some(port) = port {
        // A proxy is a browser argument, and WebView2 requires webviews with different browser arguments
        // to use different data folders (otherwise creating it fails with 0x8007139F). Each partition gets
        // its own folder, which also keeps its cookies and logins apart; it is deleted when the tab group closes.
        b = b.proxy_url(format!("socks5://127.0.0.1:{port}").parse().map_err(es)?).data_directory(partition_dir(partition.as_deref().unwrap_or("via")));
    }
    // Keep the ordinary browser profile separate from the trusted app UI.
    #[cfg(target_os = "windows")]
    if partition.is_none() {
        b = b.data_directory(app.path().app_local_data_dir().map_err(es)?.join("browser-profile"));
    }
    let _wv = window.add_child(b, LogicalPosition::new(x, y), LogicalSize::new(w.max(1.0), h.max(1.0))).map_err(es)?;
    // Use the browser engine's consent prompt and origin-scoped password manager.
    // Never read website password fields or pass their values through app IPC.
    #[cfg(target_os = "windows")]
    {
        use webview2_com::Microsoft::Web::WebView2::Win32::ICoreWebView2Settings4;
        use windows_core::Interface;
        let _ = _wv.with_webview(|platform| unsafe {
            let result = (|| -> windows_core::Result<()> {
                let core = platform.controller().CoreWebView2()?;
                let settings = core.Settings()?.cast::<ICoreWebView2Settings4>()?;
                settings.SetIsPasswordAutosaveEnabled(true)?;
                Ok(())
            })();
            if let Err(err) = result {
                eprintln!("LinkShell: native browser password saving unavailable: {err}");
            }
        });
    }
    Ok(json!({}))
}

#[tauri::command]
pub fn web_bounds(app: AppHandle, id: String, x: f64, y: f64, w: f64, h: f64, visible: bool) {
    let Some(wv) = app.get_webview(&label(&id)) else { return };
    if !visible { let _ = wv.hide(); return; }
    let _ = wv.set_position(LogicalPosition::new(x, y));
    let _ = wv.set_size(LogicalSize::new(w.max(1.0), h.max(1.0)));
    let _ = wv.show();
}

fn js(s: &str) -> String { serde_json::to_string(s).unwrap_or_else(|_| "\"\"".into()) }

/// Browser actions: load, back, forward, reload, stop, find, findclear, zoom, focus.
#[tauri::command]
pub fn web_nav(app: AppHandle, id: String, act: String, arg: Option<String>) -> Value {
    let Some(wv) = app.get_webview(&label(&id)) else { return json!({ "error": "closed" }) };
    let r = match act.as_str() {
        "load" => match arg.as_deref().unwrap_or("").parse() { Ok(u) => wv.navigate(u), Err(_) => return json!({ "error": "bad address" }) },
        "back" => wv.eval("history.back()"),
        "forward" => wv.eval("history.forward()"),
        "reload" => wv.reload(),
        "stop" => wv.eval("window.stop()"),
        "find" => {
            let (q, back) = arg.as_deref().unwrap_or("").split_once('\u{1}').map(|(a, b)| (a.to_string(), b == "back")).unwrap_or_default();
            wv.eval(format!("window.find({}, false, {}, true)", js(&q), back))
        }
        "findclear" => wv.eval("getSelection().removeAllRanges()"),
        "zoom" => wv.set_zoom(arg.and_then(|z| z.parse().ok()).unwrap_or(1.0)),
        "focus" => wv.set_focus(),
        _ => Ok(()),
    };
    match r { Ok(()) => json!({}), Err(e) => json!({ "error": e.to_string() }) }
}

#[tauri::command]
pub fn web_url(app: AppHandle, id: String) -> Option<String> {
    app.get_webview(&label(&id)).and_then(|w| w.url().ok()).map(|u| u.to_string())
}

#[tauri::command]
pub fn web_close(app: AppHandle, id: String) {
    if let Some(wv) = app.get_webview(&label(&id)) { let _ = wv.close(); }
}
