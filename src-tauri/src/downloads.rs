// Downloads from web tabs (including "browse via SSH" tabs). The system webview does the transfer;
// each file is first written to a private staging folder so its growing size can be reported as
// progress, then moved to its final place: the Downloads folder, a folder you chose, or wherever the
// save dialog says. The page (ui/bridge.js) shows the list. Settings live in downloads.json.
use serde_json::{json, Value};
use std::{
    collections::HashMap,
    path::{Path, PathBuf},
    sync::{
        atomic::{AtomicBool, AtomicU64, Ordering},
        Arc, Mutex,
    },
    time::{Duration, Instant},
};
use tauri::{webview::DownloadEvent, AppHandle, Emitter, Manager};
use tauri_plugin_dialog::DialogExt;

static NEXT: AtomicU64 = AtomicU64::new(1);

fn settings_file(app: &AppHandle) -> PathBuf { crate::store::data_dir(app).join("downloads.json") }

/// ("default" | "folder" | "ask", folder)
fn load(app: &AppHandle) -> (String, String) {
    let v: Value = std::fs::read_to_string(settings_file(app)).ok().and_then(|t| serde_json::from_str(&t).ok()).unwrap_or(Value::Null);
    let g = |k: &str, d: &str| v.get(k).and_then(Value::as_str).unwrap_or(d).to_string();
    (g("mode", "default"), g("dir", ""))
}

#[tauri::command]
pub fn dl_get(app: AppHandle) -> Value {
    let (mode, dir) = load(&app);
    let default_dir = app.path().download_dir().map(|p| p.to_string_lossy().into_owned()).unwrap_or_default();
    json!({ "mode": mode, "dir": dir, "defaultDir": default_dir })
}

#[tauri::command]
pub fn dl_set(app: AppHandle, mode: String, dir: String) -> bool {
    let mode = if ["default", "folder", "ask"].contains(&mode.as_str()) { mode } else { "default".into() };
    std::fs::write(settings_file(&app), json!({ "mode": mode, "dir": dir }).to_string()).is_ok()
}

/// Opens a finished download, or shows it in its folder.
#[tauri::command]
pub fn dl_open(path: String, reveal: bool) -> bool {
    let p = PathBuf::from(&path);
    if reveal {
        #[cfg(windows)]
        { return std::process::Command::new("explorer").arg(format!("/select,{path}")).spawn().is_ok(); }
        #[allow(unreachable_code)]
        { return p.parent().map(|d| open::that(d).is_ok()).unwrap_or(false); }
    }
    open::that(&p).is_ok()
}

fn unique(p: PathBuf) -> PathBuf {
    if !p.exists() { return p; }
    let stem = p.file_stem().map(|s| s.to_string_lossy().into_owned()).unwrap_or_else(|| "download".into());
    let ext = p.extension().map(|e| format!(".{}", e.to_string_lossy())).unwrap_or_default();
    for i in 1..1000 {
        let c = p.with_file_name(format!("{stem} ({i}){ext}"));
        if !c.exists() { return c; }
    }
    p
}

fn move_file(from: &Path, to: &Path) -> std::io::Result<()> {
    if let Some(d) = to.parent() { std::fs::create_dir_all(d)?; }
    std::fs::rename(from, to).or_else(|_| { std::fs::copy(from, to)?; std::fs::remove_file(from) })
}

fn dir_size(dir: &Path) -> u64 {
    std::fs::read_dir(dir).map(|rd| rd.flatten().filter_map(|e| e.metadata().ok()).filter(|m| m.is_file()).map(|m| m.len()).sum()).unwrap_or(0)
}

struct Active {
    id: u64,
    name: String,
    url: String,
    /// Where the file goes when finished; None means "ask when it is done".
    final_dir: Option<PathBuf>,
    staging: PathBuf,
    stop: Arc<AtomicBool>,
}

fn note(app: &AppHandle, v: Value) { let _ = app.emit("web:download", v); }

/// The handler for `WebviewBuilder::on_download`.
pub fn hook(app: AppHandle) -> impl Fn(tauri::Webview, DownloadEvent<'_>) -> bool + Send + Sync + 'static {
    let active: Arc<Mutex<HashMap<PathBuf, Active>>> = Arc::default();
    move |_wv, event| {
        match event {
            DownloadEvent::Requested { url, destination } => {
                let (mode, dir) = load(&app);
                let proposed = destination.clone();
                let name = proposed.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_else(|| "download".into());
                let final_dir = match mode.as_str() {
                    "ask" => None,
                    "folder" if !dir.is_empty() && std::fs::create_dir_all(&dir).is_ok() => Some(PathBuf::from(&dir)),
                    _ => proposed.parent().map(Path::to_path_buf).or_else(|| app.path().download_dir().ok()),
                };
                let id = NEXT.fetch_add(1, Ordering::SeqCst);
                let staging = match &final_dir {
                    Some(d) => d.join(format!(".linkshell-dl-{id}")),
                    None => std::env::temp_dir().join("linkshell-dl").join(id.to_string()),
                };
                if std::fs::create_dir_all(&staging).is_err() { return true; } // fall back to the webview's own choice
                let file = staging.join(&name);
                *destination = file.clone();
                let stop = Arc::new(AtomicBool::new(false));
                active.lock().unwrap().insert(file, Active { id, name: name.clone(), url: url.to_string(), final_dir, staging: staging.clone(), stop: stop.clone() });
                note(&app, json!({ "id": id, "kind": "start", "name": name, "url": url.as_str(), "mode": mode }));

                // Progress: the size of what has been written so far (the total is not reported by the webview).
                let (app2, started) = (app.clone(), Instant::now());
                tauri::async_runtime::spawn(async move {
                    let (mut last, mut last_t) = (0u64, started);
                    while !stop.load(Ordering::SeqCst) {
                        tokio::time::sleep(Duration::from_millis(500)).await;
                        let now = Instant::now();
                        let bytes = dir_size(&staging);
                        let secs = now.duration_since(last_t).as_secs_f64().max(0.001);
                        let speed = (bytes.saturating_sub(last) as f64 / secs) as u64;
                        (last, last_t) = (bytes, now);
                        note(&app2, json!({ "id": id, "kind": "progress", "bytes": bytes, "speed": speed }));
                    }
                });
                true
            }
            DownloadEvent::Finished { url, path, success } => {
                let found = {
                    let mut map = active.lock().unwrap();
                    let key = path.clone().filter(|p| map.contains_key(p)).or_else(|| map.iter().find(|(_, a)| a.url == url.as_str()).map(|(k, _)| k.clone()));
                    key.and_then(|k| map.remove(&k).map(|a| (k, a)))
                };
                let Some((key, a)) = found else { return true };
                a.stop.store(true, Ordering::SeqCst);
                let src = path.filter(|p| p.exists()).unwrap_or(key);
                if !success || !src.exists() {
                    let _ = std::fs::remove_dir_all(&a.staging);
                    note(&app, json!({ "id": a.id, "kind": "failed", "name": a.name }));
                    return true;
                }
                let name = src.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or(a.name.clone());
                let done = {
                    let app = app.clone();
                    move |id: u64, dest: PathBuf, staging: PathBuf, src: PathBuf| {
                        match move_file(&src, &dest) {
                            Ok(()) => {
                                let size = std::fs::metadata(&dest).map(|m| m.len()).unwrap_or(0);
                                note(&app, json!({ "id": id, "kind": "done", "path": dest.to_string_lossy(), "bytes": size }));
                            }
                            Err(e) => note(&app, json!({ "id": id, "kind": "failed", "error": e.to_string() })),
                        }
                        let _ = std::fs::remove_dir_all(&staging);
                    }
                };
                match a.final_dir {
                    Some(dir) => done(a.id, unique(dir.join(&name)), a.staging, src),
                    None => {
                        // "Always ask": the file is complete in the staging folder; now choose where it goes.
                        note(&app, json!({ "id": a.id, "kind": "choose", "name": name }));
                        let app2 = app.clone();
                        tauri::async_runtime::spawn(async move {
                            let start = app2.path().download_dir().ok();
                            let (a2, n2) = (app2.clone(), name.clone());
                            let picked = tauri::async_runtime::spawn_blocking(move || {
                                let mut d = a2.dialog().file().set_file_name(n2);
                                if let Some(s) = start { d = d.set_directory(s); }
                                d.blocking_save_file()
                            }).await.ok().flatten().and_then(|p| p.into_path().ok());
                            match picked {
                                Some(dest) => done(a.id, dest, a.staging, src),
                                None => {
                                    let _ = std::fs::remove_dir_all(&a.staging);
                                    note(&app2, json!({ "id": a.id, "kind": "canceled", "name": name }));
                                }
                            }
                        });
                    }
                }
                true
            }
            _ => true,
        }
    }
}
