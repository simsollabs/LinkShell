// File browser backends (SFTP, FTP/FTPS, S3, local) behind one interface, and "edit remote file
// with a local program". The UI talks to this through files_* commands.
use crate::{ssh::Conn, state::*};
use russh_sftp::client::{Config as SftpConfig, SftpSession};
use serde_json::{json, Value};
use std::{collections::VecDeque, path::{Path, PathBuf}, process::{Command, Stdio}, sync::{Arc, atomic::{AtomicU64, Ordering}}, time::{Duration, Instant, SystemTime}};
use suppaftp::AsyncNativeTlsFtpStream as Ftp;
use tokio_util::compat::{FuturesAsyncReadCompatExt, FuturesAsyncWriteCompatExt};
use tauri::{AppHandle, Emitter, Manager, State};
use tauri_plugin_dialog::DialogExt;
use tokio::io::{AsyncRead, AsyncReadExt, AsyncWrite, AsyncWriteExt};

fn es<E: std::fmt::Display>(e: E) -> String { e.to_string() }
fn out(r: Result<Value, String>) -> Value { r.unwrap_or_else(|e| json!({ "error": e })) }

fn sftp_config() -> SftpConfig {
    // Keep the pipe full while previous writes await acknowledgment. The server's
    // negotiated packet limit still applies to each individual write.
    SftpConfig { max_concurrent_writes: 32, ..Default::default() }
}

fn bytes_per_second(bytes: u64, elapsed: Duration) -> u64 {
    if elapsed.is_zero() { 0 } else { (bytes as f64 / elapsed.as_secs_f64()).round() as u64 }
}

const UPLOAD_BUFFER: usize = 1024 * 1024;
const SFTP_WRITE_SIZE: usize = 128 * 1024;

async fn copy_upload(
    reader: &mut (impl AsyncRead + Unpin),
    writer: &mut (impl AsyncWrite + Unpin),
    sent: &AtomicU64,
    write_size: usize,
) -> Result<(), String> {
    let mut buffer = vec![0; UPLOAD_BUFFER];
    loop {
        let n = reader.read(&mut buffer).await.map_err(es)?;
        if n == 0 { return Ok(()); }
        let mut chunk = &buffer[..n];
        while !chunk.is_empty() {
            let written = writer.write(&chunk[..chunk.len().min(write_size)]).await.map_err(es)?;
            if written == 0 { return Err("Upload stream stopped accepting data".into()); }
            sent.fetch_add(written as u64, Ordering::Relaxed);
            chunk = &chunk[written..];
        }
    }
}

pub enum Be {
    Sftp(SftpSession),
    Ftp(tokio::sync::Mutex<Ftp>), // one transfer at a time, so operations take turns
    #[cfg(feature = "s3")]
    S3(crate::s3::S3),
    Local,
}

pub struct FileOps {
    be: Be,
    conn: Option<Arc<Conn>>,
    /// True when this file session made its own SSH connection (closed with it); false when it
    /// borrows the connection of a terminal tab.
    owns: bool,
}

#[derive(Default)]
pub struct Edit {
    pub sid: String,
    pub remote: String,
    pub task: Option<tokio::task::AbortHandle>,
}

// ---------- path helpers ----------
fn posix_join(a: &str, b: &str) -> String {
    if a.ends_with('/') { format!("{a}{b}") } else { format!("{a}/{b}") }
}
pub fn posix_parent(p: &str) -> String {
    let t = p.trim_end_matches('/');
    match t.rfind('/') { Some(0) | None => "/".into(), Some(i) => t[..i].to_string() }
}
fn item(name: &str, dir: bool, link: bool, size: u64, mtime_ms: u64, path: String) -> Value {
    json!({ "name": name, "dir": dir, "link": link, "size": size, "mtime": mtime_ms, "path": path })
}
fn listing(dir: String, parent: String, items: Vec<Value>) -> Value {
    json!({ "dir": dir, "parent": parent, "items": items })
}

impl FileOps {
    pub async fn sftp(conn: Arc<Conn>, owns: bool) -> Result<Self, String> {
        let ch = conn.h.read().await.channel_open_session().await.map_err(es)?;
        ch.request_subsystem(true, "sftp").await.map_err(es)?;
        let sf = SftpSession::new_with_config(ch.into_stream(), sftp_config()).await.map_err(es)?;
        Ok(Self { be: Be::Sftp(sf), conn: Some(conn), owns })
    }

    async fn ftp(c: &Value) -> Result<Self, String> {
        let host = s(c, "host");
        let port = num(c, "port", 21);
        let user = opt(c, "username").unwrap_or_else(|| "anonymous".into());
        let pass = opt(c, "password").unwrap_or_else(|| "anonymous@".into());
        let run = async {
            let mut f = Ftp::connect(format!("{host}:{port}")).await.map_err(es)?;
            if flag(c, "ftps") {
                // Explicit FTPS. Like the Electron build, certificates are not verified (NAS boxes, routers).
                let tls = suppaftp::async_native_tls::TlsConnector::new().danger_accept_invalid_certs(true);
                f = f.into_secure(suppaftp::AsyncNativeTlsConnector::from(tls), &host).await.map_err(es)?;
            }
            f.login(user.as_str(), pass.as_str()).await.map_err(es)?;
            f.transfer_type(suppaftp::types::FileType::Binary).await.map_err(es)?;
            Ok::<_, String>(f)
        };
        let f = tokio::time::timeout(Duration::from_secs(20), run).await.map_err(|_| format!("Timed out while connecting to {host}"))??;
        Ok(Self { be: Be::Ftp(tokio::sync::Mutex::new(f)), conn: None, owns: false })
    }

    pub fn join(&self, a: &str, b: &str) -> String {
        match self.be {
            Be::Local => Path::new(a).join(b).to_string_lossy().into_owned(),
            _ => posix_join(a, b),
        }
    }
    fn parent(&self, p: &str) -> String {
        match self.be {
            Be::Local => Path::new(p).parent().map(|x| x.to_string_lossy().into_owned()).unwrap_or_else(|| p.to_string()),
            _ => posix_parent(p),
        }
    }

    pub async fn home(&self) -> Result<String, String> {
        match &self.be {
            Be::Sftp(sf) => sf.canonicalize(".").await.map_err(es),
            Be::Ftp(f) => f.lock().await.pwd().await.map_err(es),
            #[cfg(feature = "s3")]
            Be::S3(_) => Ok("/".into()),
            Be::Local => Ok(dirs::home_dir().unwrap_or_default().to_string_lossy().into_owned()),
        }
    }

    pub async fn list(&self, dir: Option<String>) -> Result<Value, String> {
        match &self.be {
            Be::Sftp(sf) => {
                let real = sf.canonicalize(dir.unwrap_or_else(|| ".".into())).await.map_err(es)?;
                let rd = sf.read_dir(real.clone()).await.map_err(es)?;
                let mut items = vec![];
                for e in rd {
                    let name = e.file_name();
                    if name == "." || name == ".." { continue; }
                    let m = e.metadata();
                    items.push(item(&name, m.is_dir(), m.is_symlink(), m.size.unwrap_or(0), m.mtime.unwrap_or(0) as u64 * 1000, posix_join(&real, &name)));
                }
                Ok(listing(real.clone(), posix_parent(&real), items))
            }
            Be::Ftp(f) => {
                let mut f = f.lock().await;
                if let Some(d) = dir.filter(|d| !d.is_empty()) { f.cwd(d).await.map_err(es)?; }
                let real = f.pwd().await.map_err(es)?;
                let lines = f.list(None).await.map_err(es)?;
                let mut items = vec![];
                for l in lines {
                    let Ok(e) = l.parse::<suppaftp::list::File>() else { continue };
                    let ms = e.modified().duration_since(SystemTime::UNIX_EPOCH).map(|d| d.as_millis() as u64).unwrap_or(0);
                    items.push(item(e.name(), e.is_directory(), e.is_symlink(), e.size() as u64, ms, posix_join(&real, e.name())));
                }
                Ok(listing(real.clone(), posix_parent(&real), items))
            }
            #[cfg(feature = "s3")]
            Be::S3(x) => x.list(dir).await,
            Be::Local => {
                let real = dir.filter(|d| !d.is_empty()).map(PathBuf::from).unwrap_or_else(|| dirs::home_dir().unwrap_or_default());
                let real = tokio::fs::canonicalize(&real).await.unwrap_or(real);
                let mut rd = tokio::fs::read_dir(&real).await.map_err(es)?;
                let mut items = vec![];
                while let Some(e) = rd.next_entry().await.map_err(es)? {
                    let Ok(md) = tokio::fs::metadata(e.path()).await else { continue };
                    let ms = md.modified().ok().and_then(|t| t.duration_since(SystemTime::UNIX_EPOCH).ok()).map(|d| d.as_millis() as u64).unwrap_or(0);
                    items.push(item(&e.file_name().to_string_lossy(), md.is_dir(), false, md.len(), ms, e.path().to_string_lossy().into_owned()));
                }
                let parent = real.parent().map(|p| p.to_string_lossy().into_owned()).unwrap_or_else(|| real.to_string_lossy().into_owned());
                Ok(listing(real.to_string_lossy().into_owned(), parent, items))
            }
        }
    }

    pub async fn get(&self, remote: &str, local: &str) -> Result<(), String> {
        match &self.be {
            Be::Sftp(sf) => {
                let mut r = sf.open(remote).await.map_err(es)?;
                let mut o = tokio::fs::File::create(local).await.map_err(es)?;
                tokio::io::copy(&mut r, &mut o).await.map_err(es)?;
                o.flush().await.map_err(es)
            }
            Be::Ftp(f) => {
                let mut f = f.lock().await;
                let mut r = f.retr_as_stream(remote).await.map_err(es)?.compat();
                let mut o = tokio::fs::File::create(local).await.map_err(es)?;
                tokio::io::copy(&mut r, &mut o).await.map_err(es)?;
                o.flush().await.map_err(es)?;
                f.finalize_retr_stream(r.into_inner()).await.map_err(es)
            }
            #[cfg(feature = "s3")]
            Be::S3(x) => x.get(remote, local).await,
            Be::Local => tokio::fs::copy(remote, local).await.map(|_| ()).map_err(es),
        }
    }

    async fn put(&self, local: &str, remote: &str, sent: Arc<AtomicU64>) -> Result<(), String> {
        let mut input = tokio::fs::File::open(local).await.map_err(es)?;
        match &self.be {
            Be::Sftp(sf) => {
                let mut w = sf.create(remote).await.map_err(es)?;
                copy_upload(&mut input, &mut w, &sent, SFTP_WRITE_SIZE).await?;
                w.shutdown().await.map_err(es)
            }
            Be::Ftp(f) => {
                let mut ftp = f.lock().await;
                let mut w = ftp.put_with_stream(remote).await.map_err(es)?.compat_write();
                let copied = copy_upload(&mut input, &mut w, &sent, UPLOAD_BUFFER).await;
                let finished = ftp.finalize_put_stream(w.into_inner()).await.map_err(es);
                copied.and(finished)
            }
            #[cfg(feature = "s3")]
            Be::S3(x) => x.put(local, remote, input.metadata().await.map_err(es)?.len(), sent).await,
            Be::Local => {
                // Stage beside the destination so a failed copy cannot truncate an existing file.
                let dir = Path::new(remote).parent().ok_or("Missing destination folder")?.to_owned();
                let temp = blocking(move || tempfile::NamedTempFile::new_in(dir)).await?.map_err(es)?;
                let (file, path) = temp.into_parts();
                let mut w = tokio::fs::File::from_std(file);
                copy_upload(&mut input, &mut w, &sent, UPLOAD_BUFFER).await?;
                w.flush().await.map_err(es)?;
                w.set_permissions(input.metadata().await.map_err(es)?.permissions()).await.map_err(es)?;
                drop(w);
                let dest = remote.to_owned();
                blocking(move || path.persist(dest)).await?.map_err(es)
            }
        }
    }

    pub async fn mkdir(&self, d: &str) -> Result<(), String> {
        match &self.be {
            Be::Sftp(sf) => sf.create_dir(d).await.map_err(es),
            Be::Ftp(f) => f.lock().await.mkdir(d).await.map_err(es),
            #[cfg(feature = "s3")]
            Be::S3(x) => x.mkdir(d).await,
            Be::Local => tokio::fs::create_dir(d).await.map_err(es),
        }
    }

    pub async fn rm(&self, p: &str, is_dir: bool) -> Result<(), String> {
        match &self.be {
            Be::Sftp(sf) => if is_dir { sf.remove_dir(p).await.map_err(es) } else { sf.remove_file(p).await.map_err(es) },
            Be::Ftp(f) => { let mut f = f.lock().await; if is_dir { f.rmdir(p).await.map_err(es) } else { f.rm(p).await.map_err(es) } }
            #[cfg(feature = "s3")]
            Be::S3(x) => x.rm(p, is_dir).await,
            Be::Local => tokio::fs::remove_dir_all(p).await.or_else(|_| std::fs::remove_file(p)).map_err(es),
        }
    }

    pub async fn mv(&self, a: &str, b: &str) -> Result<(), String> {
        match &self.be {
            Be::Sftp(sf) => sf.rename(a, b).await.map_err(es),
            Be::Ftp(f) => f.lock().await.rename(a, b).await.map_err(es),
            #[cfg(feature = "s3")]
            Be::S3(x) => x.mv(a, b).await,
            Be::Local => tokio::fs::rename(a, b).await.map_err(es),
        }
    }

    async fn shutdown(&self) {
        match &self.be {
            Be::Ftp(f) => { let _ = f.lock().await.quit().await; }
            _ => {}
        }
        if self.owns { if let Some(c) = &self.conn { c.close().await; } }
    }
}

// ---------- sessions: file panels opened on their own, or on top of an SSH tab ----------
pub async fn get_ops(st: &AppState, id: &str) -> Result<Arc<FileOps>, String> {
    let found = st.files.lock().unwrap().get(id).cloned();
    if let Some(o) = found { return Ok(o); }
    let conn = st.sessions.lock().unwrap().get(id).and_then(|s| s.ssh.clone());
    let conn = conn.ok_or_else(|| "Session is closed".to_string())?;
    let ops = Arc::new(FileOps::sftp(conn, false).await?);
    st.files.lock().unwrap().insert(id.to_string(), ops.clone());
    Ok(ops)
}

/// Called whenever a session id goes away: drops its file panel and stops its edit watchers.
pub fn on_close(st: &AppState, id: &str) {
    let ops = st.files.lock().unwrap().remove(id);
    if let Some(o) = ops { tauri::async_runtime::spawn(async move { o.shutdown().await }); }
    st.edits.lock().unwrap().retain(|_, e| {
        if e.sid == id { if let Some(t) = &e.task { t.abort(); } false } else { true }
    });
}

#[tauri::command]
pub async fn files_open(app: AppHandle, st: State<'_, AppState>, c: Value) -> Result<Value, String> {
    let id = st.next("f");
    let made: Result<FileOps, String> = async {
        match s(&c, "type").as_str() {
            "sftp" => {
                let conn = crate::ssh::dial(&app, &c).await?;
                match FileOps::sftp(conn.clone(), true).await { Ok(o) => Ok(o), Err(e) => { conn.close().await; Err(e) } }
            }
            "ftp" => FileOps::ftp(&c).await,
            #[cfg(feature = "s3")]
            "s3" => Ok(FileOps { be: Be::S3(crate::s3::S3::new(&c)?), conn: None, owns: false }),
            #[cfg(not(feature = "s3"))]
            "s3" => Err("S3 support was left out of this build (cargo feature \"s3\").".to_string()),
            _ => Ok(FileOps { be: Be::Local, conn: None, owns: false }),
        }
    }.await;
    let ops = match made { Ok(o) => Arc::new(o), Err(e) => return Ok(json!({ "error": e })) };
    let home = match ops.home().await { Ok(h) => h, Err(e) => { ops.shutdown().await; return Ok(json!({ "error": e })); } };
    st.files.lock().unwrap().insert(id.clone(), ops.clone());
    // An SFTP panel with its own connection tells the UI when that connection drops.
    if ops.owns {
        if let Some(conn) = ops.conn.clone() {
            let (app2, id2) = (app.clone(), id.clone());
            tokio::spawn(async move {
                loop {
                    tokio::time::sleep(Duration::from_secs(3)).await;
                    if !app2.state::<AppState>().files.lock().unwrap().contains_key(&id2) { break; }
                    if conn.h.read().await.is_closed() {
                        if app2.state::<AppState>().files.lock().unwrap().remove(&id2).is_some() { let _ = app2.emit("sess:exit", &id2); }
                        break;
                    }
                }
            });
        }
    }
    Ok(json!({ "id": id, "home": home }))
}

#[tauri::command]
pub async fn files_list(st: State<'_, AppState>, id: String, dir: Option<String>) -> Result<Value, String> {
    Ok(out(async { get_ops(&st, &id).await?.list(dir).await }.await))
}

async fn blocking<T: Send + 'static>(f: impl FnOnce() -> T + Send + 'static) -> Result<T, String> {
    tauri::async_runtime::spawn_blocking(f).await.map_err(es)
}

#[tauri::command]
pub async fn files_get(app: AppHandle, st: State<'_, AppState>, id: String, remote: String, name: String) -> Result<Value, String> {
    Ok(out(async {
        let ops = get_ops(&st, &id).await?;
        let dir = app.path().download_dir().unwrap_or_default();
        let app2 = app.clone();
        let picked = blocking(move || app2.dialog().file().set_directory(dir).set_file_name(name).blocking_save_file()).await?;
        let Some(path) = picked.and_then(|p| p.into_path().ok()) else { return Ok(json!({ "canceled": true })) };
        let local = path.to_string_lossy().into_owned();
        ops.get(&remote, &local).await?;
        Ok(json!({ "saved": local }))
    }.await))
}

#[tauri::command]
pub async fn files_pick(window: tauri::Window) -> Result<Vec<String>, String> {
    let (tx, rx) = tokio::sync::oneshot::channel();
    window.dialog().file().set_parent(&window).pick_files(move |paths| { let _ = tx.send(paths); });
    rx.await.map_err(es)?.unwrap_or_default().into_iter()
        .map(|p| p.into_path().map(|p| p.to_string_lossy().into_owned()).map_err(es)).collect()
}

#[tauri::command]
pub async fn files_put(st: State<'_, AppState>, id: String, dir: String, paths: Vec<String>, on_progress: tauri::ipc::Channel<Value>) -> Result<Value, String> {
    Ok(out(async {
        let ops = get_ops(&st, &id).await?;
        let mut files = Vec::new();
        for path in paths {
            let md = tokio::fs::metadata(&path).await.map_err(|e| format!("{path}: {e}"))?;
            if md.is_file() { files.push((path, md.len())); }
        }
        let count = files.len();
        if count == 0 { return Err("Select one or more files to upload.".into()); }
        let started = Instant::now();
        let mut total_bytes = 0;
        for (index, (path, size)) in files.into_iter().enumerate() {
            let name = Path::new(&path).file_name().ok_or("Missing file name")?.to_string_lossy();
            let remote = ops.join(&dir, &name);
            let sent = Arc::new(AtomicU64::new(0));
            let report = |bytes, rate| {
                let _ = on_progress.send(json!({ "name": name, "number": index + 1, "count": count, "bytes": bytes, "size": size, "bytesPerSecond": rate }));
            };
            report(0, 0);
            let transfer = ops.put(&path, &remote, sent.clone());
            tokio::pin!(transfer);
            let mut samples = VecDeque::from([(Instant::now(), 0)]);
            loop {
                tokio::select! {
                    result = &mut transfer => {
                        result.map_err(|e| format!("{name}: {e}"))?;
                        total_bytes += sent.load(Ordering::Relaxed);
                        break;
                    }
                    _ = tokio::time::sleep(Duration::from_millis(250)) => {
                        let now = Instant::now();
                        let bytes = sent.load(Ordering::Relaxed);
                        let (then, previous) = samples[0];
                        report(bytes, bytes_per_second(bytes - previous, now.duration_since(then)));
                        if samples.len() == 4 { samples.pop_front(); }
                        samples.push_back((now, bytes));
                    }
                }
            }
        }
        Ok(json!({ "count": count, "bytesPerSecond": bytes_per_second(total_bytes, started.elapsed()) }))
    }.await))
}

#[tauri::command]
pub async fn files_mkdir(st: State<'_, AppState>, id: String, dir: String, name: String) -> Result<Value, String> {
    Ok(out(async { let o = get_ops(&st, &id).await?; o.mkdir(&o.join(&dir, &name)).await?; Ok(json!({})) }.await))
}
#[tauri::command]
pub async fn files_rm(st: State<'_, AppState>, id: String, path: String, is_dir: bool) -> Result<Value, String> {
    Ok(out(async { get_ops(&st, &id).await?.rm(&path, is_dir).await?; Ok(json!({})) }.await))
}
#[tauri::command]
pub async fn files_mv(st: State<'_, AppState>, id: String, path: String, new_name: String) -> Result<Value, String> {
    Ok(out(async { let o = get_ops(&st, &id).await?; o.mv(&path, &o.join(&o.parent(&path), &new_name)).await?; Ok(json!({})) }.await))
}

// ---------- edit a remote file with a local program ----------
// Downloads to a temp folder, opens it, and uploads again every time it is saved, until the
// session closes. The file is polled instead of watched: many editors save by writing a new file
// and renaming it, which polling the modification time handles without extra dependencies.
async fn mtime(p: &Path) -> Option<SystemTime> { tokio::fs::metadata(p).await.ok().and_then(|m| m.modified().ok()) }

fn open_with(app: &AppHandle, editor: &Option<String>, file: &Path) {
    match editor.as_deref().filter(|e| !e.is_empty()) {
        None => {
            if open::that(file).is_err() && cfg!(windows) { let _ = Command::new("notepad.exe").arg(file).spawn(); }
        }
        Some(ed) => {
            let low = ed.to_lowercase();
            let mut cmd = if cfg!(windows) && (low.ends_with(".cmd") || low.ends_with(".bat")) {
                let mut c = Command::new("cmd"); c.arg("/C").arg(ed); c
            } else { Command::new(ed) };
            cmd.arg(file).stdin(Stdio::null()).stdout(Stdio::null()).stderr(Stdio::null());
            if let Err(e) = cmd.spawn() {
                let base = Path::new(ed).file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_else(|| ed.to_string());
                let _ = app.emit("files:edited", json!({ "error": format!("Could not start {base}: {e}") }));
            }
        }
    }
}

#[tauri::command]
pub async fn files_edit(app: AppHandle, st: State<'_, AppState>, id: String, remote: String, name: String, editor: Option<String>) -> Result<Value, String> {
    Ok(out(async {
        let ops = get_ops(&st, &id).await?;
        let existing = st.edits.lock().unwrap().iter().find(|(_, e)| e.sid == id && e.remote == remote).map(|(k, _)| k.clone());
        if let Some(local) = existing { open_with(&app, &editor, Path::new(&local)); return Ok(json!({ "local": local })); }

        let mut tag = [0u8; 6];
        rand::RngCore::fill_bytes(&mut rand::thread_rng(), &mut tag);
        let dir = std::env::temp_dir().join(format!("linkshell-edit-{}", tag.iter().map(|b| format!("{b:02x}")).collect::<String>()));
        tokio::fs::create_dir_all(&dir).await.map_err(es)?;
        let safe: String = name.chars().map(|c| if "<>:\"/\\|?*".contains(c) || c.is_control() { '_' } else { c }).collect();
        let local = dir.join(if safe.is_empty() { "file".to_string() } else { safe });
        let local_s = local.to_string_lossy().into_owned();
        ops.get(&remote, &local_s).await?;

        let (app2, sid, remote2, name2, local2) = (app.clone(), id.clone(), remote.clone(), name.clone(), local.clone());
        let task = tokio::spawn(async move {
            let mut last = mtime(&local2).await;
            loop {
                tokio::time::sleep(Duration::from_millis(600)).await;
                let m = mtime(&local2).await;
                if m.is_none() || m == last { continue; }
                tokio::time::sleep(Duration::from_millis(400)).await; // let the editor finish writing
                if mtime(&local2).await != m { continue; }
                last = m;
                let state = app2.state::<AppState>();
                let res = match get_ops(&state, &sid).await {
                    Ok(o) => o.put(&local2.to_string_lossy(), &remote2, Arc::default()).await,
                    Err(e) => Err(e),
                };
                let mut payload = json!({ "id": sid, "name": name2, "remote": remote2 });
                if let Err(e) = res { payload["error"] = Value::String(e); }
                let _ = app2.emit("files:edited", payload);
            }
        });
        st.edits.lock().unwrap().insert(local_s.clone(), Edit { sid: id.clone(), remote, task: Some(task.abort_handle()) });
        open_with(&app, &editor, &local);
        Ok(json!({ "local": local_s }))
    }.await))
}

#[cfg(test)]
mod tests {
    use super::*;
    use tokio::io::AsyncSeekExt;
    #[cfg(unix)]
    use std::os::fd::OwnedFd as Pipe;
    #[cfg(windows)]
    use std::os::windows::io::OwnedHandle as Pipe;

    #[tokio::test]
    #[ignore = "set SFTP_SERVER to OpenSSH's sftp-server executable and allow 9 GiB of temporary disk space"]
    async fn large_sftp_upload() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("source");
        let boundary = 1u64 << 32;
        let mut input = tokio::fs::File::create(&path).await.unwrap();
        input.write_all(b"start").await.unwrap();
        input.seek(std::io::SeekFrom::Start(boundary - 2)).await.unwrap();
        input.write_all(b"end!").await.unwrap();
        input.flush().await.unwrap();
        drop(input);

        let mut server = Command::new(std::env::var_os("SFTP_SERVER").unwrap())
            .current_dir(dir.path())
            .stdin(Stdio::piped()).stdout(Stdio::piped()).spawn().unwrap();
        let reader = std::fs::File::from(Pipe::from(server.stdout.take().unwrap()));
        let writer = std::fs::File::from(Pipe::from(server.stdin.take().unwrap()));
        let stream = tokio::io::join(tokio::fs::File::from_std(reader), tokio::fs::File::from_std(writer));
        let sf = SftpSession::new_with_config(stream, sftp_config()).await.unwrap();
        let ops = FileOps { be: Be::Sftp(sf), conn: None, owns: false };
        let sent = Arc::new(AtomicU64::new(0));
        let transfer = ops.put(path.to_str().unwrap(), "uploaded", sent.clone());
        tokio::pin!(transfer);
        let mut saw_progress = false;
        loop {
            tokio::select! {
                result = &mut transfer => { result.unwrap(); break; }
                _ = tokio::time::sleep(Duration::from_millis(150)) => {
                    saw_progress |= (1..boundary).contains(&sent.load(Ordering::Relaxed));
                }
            }
        }
        assert!(saw_progress);
        assert_eq!(sent.load(Ordering::Relaxed), boundary + 2);
        let mut dest = tokio::fs::File::open(dir.path().join("uploaded")).await.unwrap();
        assert_eq!(dest.metadata().await.unwrap().len(), boundary + 2);
        let mut head = [0; 5];
        dest.read_exact(&mut head).await.unwrap();
        assert_eq!(&head, b"start");
        dest.seek(std::io::SeekFrom::Start(boundary - 2)).await.unwrap();
        let mut tail = [0; 4];
        dest.read_exact(&mut tail).await.unwrap();
        assert_eq!(&tail, b"end!");
        server.kill().unwrap();
        server.wait().unwrap();
    }
}
