use aes_gcm::{aead::{Aead, KeyInit}, Aes256Gcm, Key, Nonce, aes::{Aes256}, AesGcm};
use aes_gcm::aead::{consts::U16, generic_array::GenericArray, Payload};
use pbkdf2::pbkdf2_hmac;
use sha1::Sha1;
use base64::{engine::general_purpose::STANDARD as B64, Engine};
use rand::RngCore;
use serde_json::Value;
use std::{collections::BTreeMap, path::PathBuf, sync::OnceLock};
use tauri::{AppHandle, Manager};
use tauri_plugin_dialog::DialogExt;

const SECRETS: [&str; 3] = ["password", "passphrase", "secretKey"];

pub fn data_dir(app: &AppHandle) -> PathBuf {
    let d = app.path().app_data_dir().unwrap_or_else(|_| dirs::data_dir().unwrap_or_default().join("linkshell"));
    let _ = std::fs::create_dir_all(&d);
    d
}

// ---------- secrets ----------
// A random 256-bit key lives in the OS credential store (Windows Credential Manager, macOS Keychain,
// Linux Secret Service). Passwords are AES-256-GCM encrypted with it. Without a credential store
// (headless Linux) they are saved as plain text, the same fallback the Electron version had.
fn master_key() -> Option<[u8; 32]> {
    static K: OnceLock<Option<[u8; 32]>> = OnceLock::new();
    *K.get_or_init(|| {
        let e = keyring::Entry::new("linkshell", "master-key").ok()?;
        if let Ok(v) = e.get_password() {
            if let Ok(b) = B64.decode(v) { if let Ok(k) = <[u8; 32]>::try_from(b.as_slice()) { return Some(k); } }
        }
        let mut k = [0u8; 32];
        rand::thread_rng().fill_bytes(&mut k);
        e.set_password(&B64.encode(k)).ok()?;
        Some(k)
    })
}
fn seal(plain: &[u8]) -> Option<Vec<u8>> {
    let k = master_key()?;
    let mut nonce = [0u8; 12];
    rand::thread_rng().fill_bytes(&mut nonce);
    let c = Aes256Gcm::new(Key::<Aes256Gcm>::from_slice(&k));
    let ct = c.encrypt(Nonce::from_slice(&nonce), plain).ok()?;
    Some([nonce.to_vec(), ct].concat())
}
fn open(blob: &[u8]) -> Option<Vec<u8>> {
    if blob.len() < 13 { return None; }
    let k = master_key()?;
    let c = Aes256Gcm::new(Key::<Aes256Gcm>::from_slice(&k));
    c.decrypt(Nonce::from_slice(&blob[..12]), &blob[12..]).ok()
}
fn enc(s: &str) -> Option<String> {
    Some(match seal(s.as_bytes()) { Some(b) => format!("enc2:{}", B64.encode(b)), None => s.to_string() })
}
fn dec(s: &str) -> Option<String> {
    // "enc:" values were written by the Electron version (Windows DPAPI); they can't be read here.
    if s.starts_with("enc:") { return None; }
    match s.strip_prefix("enc2:") {
        Some(rest) => String::from_utf8(open(&B64.decode(rest).ok()?)?).ok(),
        None => Some(s.to_string()),
    }
}
fn map_secrets(mut d: Value, f: &dyn Fn(&str) -> Option<String>) -> Value {
    if let Some(list) = d.get_mut("connections").and_then(Value::as_array_mut) {
        for c in list {
            let Some(o) = c.as_object_mut() else { continue };
            for k in SECRETS {
                match o.get(k).and_then(Value::as_str).filter(|v| !v.is_empty()).map(|v| f(v)) {
                    Some(Some(v)) => { o.insert(k.into(), Value::String(v)); }
                    _ => { o.remove(k); }
                }
            }
        }
    }
    d
}

// ---------- connections and settings ----------
fn data_file(app: &AppHandle) -> PathBuf { data_dir(app).join("linkshell.json") }
/// Where the Electron version kept its data, so an existing setup carries over.
fn legacy_file() -> Option<PathBuf> { Some(dirs::config_dir()?.join("linkshell").join("linkshell.json")) }

#[tauri::command]
pub fn store_load(app: AppHandle) -> Option<Value> {
    let text = std::fs::read_to_string(data_file(&app)).ok()
        .or_else(|| legacy_file().and_then(|p| std::fs::read_to_string(p).ok()))?;
    Some(map_secrets(serde_json::from_str(&text).ok()?, &dec))
}

#[tauri::command]
pub fn store_save(app: AppHandle, data: Value) -> Result<bool, String> {
    let out = serde_json::to_string_pretty(&map_secrets(data, &enc)).map_err(|e| e.to_string())?;
    let f = data_file(&app);
    let tmp = f.with_extension("json.tmp");
    std::fs::write(&tmp, out).map_err(|e| e.to_string())?;
    std::fs::rename(&tmp, &f).map_err(|e| e.to_string())?;
    Ok(true)
}

#[tauri::command]
pub async fn store_export(app: AppHandle, data: Value) -> Result<bool, String> {
    let a = app.clone();
    let picked = tauri::async_runtime::spawn_blocking(move || {
        a.dialog().file().set_file_name("linkshell-sessions.json").add_filter("JSON", &["json"]).blocking_save_file()
    }).await.map_err(|e| e.to_string())?;
    let Some(p) = picked.and_then(|p| p.into_path().ok()) else { return Ok(false) };
    let clean = map_secrets(data, &|_: &str| -> Option<String> { None }); // exports never include passwords
    std::fs::write(p, serde_json::to_string_pretty(&clean).map_err(|e| e.to_string())?).map_err(|e| e.to_string())?;
    Ok(true)
}

#[tauri::command]
pub async fn store_import(app: AppHandle) -> Result<Option<Value>, String> {
    let picked = tauri::async_runtime::spawn_blocking(move || {
        app.dialog().file().add_filter("LinkShell connection files", &["json", "lsconn"]).blocking_pick_file()
    }).await.map_err(|e| e.to_string())?;
    let Some(p) = picked.and_then(|p| p.into_path().ok()) else { return Ok(None) };
    Ok(std::fs::read_to_string(p).ok().and_then(|t| serde_json::from_str(&t).ok()))
}



fn xml_escape(s: &str) -> String {
    s.replace('&', "&amp;").replace('<', "&lt;").replace('>', "&gt;").replace('"', "&quot;").replace('\'', "&apos;")
}

fn mr_encrypt(plain: &str, master: &str) -> Result<String, String> {
    let mut salt = [0u8; 16];
    let mut nonce = [0u8; 16];
    rand::thread_rng().fill_bytes(&mut salt);
    rand::thread_rng().fill_bytes(&mut nonce);
    let mut key = [0u8; 32];
    pbkdf2_hmac::<Sha1>(master.as_bytes(), &salt, 1000, &mut key);
    let cipher = AesGcm::<Aes256, U16>::new(GenericArray::from_slice(&key));
    let encrypted = cipher.encrypt(GenericArray::from_slice(&nonce), Payload { msg: plain.as_bytes(), aad: &salt })
        .map_err(|_| "Could not encrypt an mRemoteNG password".to_string())?;
    Ok(B64.encode([salt.to_vec(), nonce.to_vec(), encrypted].concat()))
}

fn export_protocol(c: &Value) -> Option<(&'static str, &'static str)> {
    match c.get("type")?.as_str()? {
        "ssh" => Some(("SSH2", "22")), "rdp" => Some(("RDP", "3389")),
        "telnet" => Some(("Telnet", "23")), "vnc" => Some(("VNC", "5900")),
        "web" => Some(("HTTPS", "443")), _ => None,
    }
}

fn export_mremote(data: &Value) -> Result<String, String> {
    // mRemoteNG uses this built-in default key when no custom master password is configured.
    // This keeps export friction-free and produces passwords mRemoteNG can decrypt by default.
    const MREMOTE_DEFAULT_MASTER: &str = "mR3m";
    let protected = mr_encrypt("ThisIsProtected", MREMOTE_DEFAULT_MASTER)?;
    let mut out = format!("<?xml version=\"1.0\" encoding=\"utf-8\"?>\n<Connections Name=\"Connexions\" Export=\"False\" EncryptionEngine=\"AES\" BlockCipherMode=\"GCM\" KdfIterations=\"1000\" FullFileEncryption=\"False\" Protected=\"{}\" ConfVersion=\"2.6\">\n", protected);
    let conns = data.get("connections").and_then(Value::as_array).cloned().unwrap_or_default();
    let mut open_folders: Vec<String> = Vec::new();
    for c in conns {
        let Some((protocol, default_port)) = export_protocol(&c) else { continue };
        let name = c.get("name").and_then(Value::as_str).unwrap_or("Connection");
        let host = c.get("host").and_then(Value::as_str).or_else(|| c.get("url").and_then(Value::as_str)).unwrap_or("");
        if host.is_empty() { continue; }
        let folder: Vec<String> = c.get("folder").and_then(Value::as_str).unwrap_or("").split(" / ").filter(|x| !x.is_empty()).map(str::to_string).collect();
        let common = open_folders.iter().zip(folder.iter()).take_while(|(a, b)| a == b).count();
        while open_folders.len() > common { out.push_str("  </Node>\n"); open_folders.pop(); }
        for part in folder.iter().skip(common) {
            out.push_str(&format!("  <Node Name=\"{}\" Type=\"Container\">\n", xml_escape(part)));
            open_folders.push(part.clone());
        }
        let port = c.get("port").map(|v| v.to_string().trim_matches('"').to_string()).filter(|v| !v.is_empty()).unwrap_or_else(|| default_port.into());
        let username = c.get("username").and_then(Value::as_str).unwrap_or("");
        let password = c.get("password").and_then(Value::as_str).unwrap_or("");
        let encrypted = if password.is_empty() { String::new() } else { mr_encrypt(password, MREMOTE_DEFAULT_MASTER)? };
        let notes = c.get("notes").and_then(Value::as_str).unwrap_or("");
        out.push_str(&format!("  <Node Name=\"{}\" Type=\"Connection\" Descr=\"{}\" Hostname=\"{}\" Protocol=\"{}\" Port=\"{}\" Username=\"{}\" Password=\"{}\" InheritUsername=\"false\" InheritPassword=\"false\" />\n",
            xml_escape(name), xml_escape(notes), xml_escape(host), protocol, xml_escape(&port), xml_escape(username), encrypted));
    }
    while !open_folders.is_empty() { out.push_str("  </Node>\n"); open_folders.pop(); }
    out.push_str("</Connections>\n");
    Ok(out)
}

fn moba_escape(s: &str) -> String {
    s.replace('|', "__PIPE__").replace('%', "__PERCENT__").replace('#', "__DIEZE__").replace(';', "__PTVIRG__")
}
fn export_moba(data: &Value) -> String {
    let conns = data.get("connections").and_then(Value::as_array).cloned().unwrap_or_default();
    let mut groups: BTreeMap<String, Vec<Value>> = BTreeMap::new();
    for c in conns {
        let folder = c.get("folder").and_then(Value::as_str).unwrap_or("").to_string();
        groups.entry(folder).or_default().push(c);
    }
    if groups.is_empty() { groups.insert(String::new(), Vec::new()); }
    let mut out = String::new();
    for (idx, (folder, items)) in groups.into_iter().enumerate() {
        if idx == 0 { out.push_str("[Bookmarks]\n"); }
        else { out.push_str(&format!("[Bookmarks_{}]\n", idx)); }
        out.push_str(&format!("SubRep={}\nImgNum=42\n", moba_escape(&folder.replace(" / ", "\\"))));
        for c in items {
            let ty = c.get("type").and_then(Value::as_str).unwrap_or("");
            let (kind, default_port) = match ty { "ssh" => (0, 22), "telnet" => (1, 23), "rsh" => (2, 513), "rdp" => (4, 3389), "vnc" => (5, 5900), "ftp" => (6, 21), "sftp" => (7, 22), "serial" => (8, 0), "web" => (11, 443), "mosh" => (12, 22), _ => continue };
            let name = c.get("name").and_then(Value::as_str).unwrap_or("Connection");
            let host = if ty == "serial" { c.get("serialPort").and_then(Value::as_str).unwrap_or("") } else { c.get("host").and_then(Value::as_str).or_else(|| c.get("url").and_then(Value::as_str)).unwrap_or("") };
            let port = if ty == "serial" { c.get("baud").and_then(Value::as_u64).unwrap_or(9600) } else { c.get("port").and_then(Value::as_u64).unwrap_or(default_port) };
            let user = c.get("username").and_then(Value::as_str).unwrap_or("");
            let key_path = c.get("keyPath").and_then(Value::as_str).unwrap_or("");
            let line = format!("#0#{}%{}%{}%{}%{}#0#0#0#", kind, moba_escape(host), port, moba_escape(user), moba_escape(key_path));
            out.push_str(&format!("{}={}\n", moba_escape(name), line));
        }
        out.push('\n');
    }
    out
}

#[tauri::command]
pub async fn connection_export(app: AppHandle, data: Value, format: String, pretty: bool, master: Option<String>) -> Result<bool, String> {
    let (name, filter, ext, contents) = match format.as_str() {
        "json" => {
            let clean = map_secrets(data, &|_: &str| -> Option<String> { None });
            let text = if pretty { serde_json::to_string_pretty(&clean) } else { serde_json::to_string(&clean) }.map_err(|e| e.to_string())?;
            ("linkshell-connections.json", "JSON", "json", text)
        }
        "csv" => {
            let conns = data.get("connections").and_then(Value::as_array).cloned().unwrap_or_default();
            let mut out = String::from("name,type,host,port,username,folder,notes\r\n");
            for c in conns {
                let vals = ["name", "type", "host", "port", "username", "folder", "notes"].map(|k| c.get(k).map(|v| v.as_str().map(str::to_string).unwrap_or_else(|| v.to_string())).unwrap_or_default());
                let row = vals.iter().map(|v| format!("\"{}\"", v.replace('"', "\"\""))).collect::<Vec<_>>().join(",");
                out.push_str(&row); out.push_str("\r\n");
            }
            ("linkshell-connections.csv", "CSV", "csv", out)
        }
        "mremote" => {
            let text = export_mremote(&data)?;
            ("confCons.xml", "mRemoteNG XML", "xml", text)
        }
        "moba" => {
            let text = export_moba(&data);
            ("linkshell-sessions.mxtsessions", "MobaXterm sessions", "mxtsessions", text)
        }
        _ => return Err("Unknown export format.".into()),
    };
    let picked = tauri::async_runtime::spawn_blocking(move || {
        app.dialog().file().set_file_name(name).add_filter(filter, &[ext]).blocking_save_file()
    }).await.map_err(|e| e.to_string())?;
    let Some(path) = picked.and_then(|p| p.into_path().ok()) else { return Ok(false) };
    std::fs::write(path, contents).map_err(|e| e.to_string())?;
    Ok(true)
}

// ---------- terminal output kept between restarts ----------
// One file per connection with the last few thousand lines, colors included. Encrypted when a
// credential store is available, since output can contain secrets.
fn hist_dir(app: &AppHandle) -> PathBuf { data_dir(app).join("history") }
fn hist_file(app: &AppHandle, key: &str) -> PathBuf {
    let safe: String = key.chars().map(|c| if c.is_alphanumeric() || "_.-".contains(c) { c } else { '_' }).take(120).collect();
    hist_dir(app).join(format!("{safe}.dat"))
}
fn hist_write(app: &AppHandle, key: &str, rec: &Value) -> Result<(), String> {
    std::fs::create_dir_all(hist_dir(app)).map_err(|e| e.to_string())?;
    let json = serde_json::to_vec(rec).map_err(|e| e.to_string())?;
    let blob = match seal(&json) { Some(b) => [b"ENC2".to_vec(), b].concat(), None => [b"TXT1".to_vec(), json].concat() };
    let f = hist_file(app, key);
    let tmp = f.with_extension("tmp");
    std::fs::write(&tmp, blob).map_err(|e| e.to_string())?;
    std::fs::rename(&tmp, &f).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn history_save(app: AppHandle, key: String, rec: Value) -> bool { hist_write(&app, &key, &rec).is_ok() }

#[tauri::command]
pub fn history_save_sync(app: AppHandle, items: Vec<(String, Value)>) -> bool {
    items.iter().all(|(k, r)| hist_write(&app, k, r).is_ok())
}

#[tauri::command]
pub fn history_load(app: AppHandle, key: String) -> Option<Value> {
    let buf = std::fs::read(hist_file(&app, &key)).ok()?;
    if buf.len() < 4 { return None; }
    let body = match &buf[..4] { b"ENC2" => open(&buf[4..])?, b"TXT1" => buf[4..].to_vec(), _ => return None };
    serde_json::from_slice(&body).ok()
}

#[tauri::command]
pub fn history_clear(app: AppHandle, key: Option<String>) -> bool {
    match key {
        Some(k) => std::fs::remove_file(hist_file(&app, &k)).is_ok() || !hist_file(&app, &k).exists(),
        None => { let _ = std::fs::remove_dir_all(hist_dir(&app)); true }
    }
}


/// Explicit website login storage: OS keyring only, never plaintext fallback.
#[tauri::command]
pub fn site_login(webview: tauri::Webview, action: String, origin: String, scope: String, username: String, password: String) -> Result<Value, String> {
    if webview.label() != "main" { return Err("Only the main application can access website logins".into()); }
    let url = tauri::Url::parse(&origin).map_err(|_| "Invalid website origin")?;
    if !matches!(url.scheme(), "http" | "https") || url.origin().ascii_serialization() != origin || scope.len() > 512 {
        return Err("Invalid website origin or network scope".into());
    }
    let account = serde_json::to_string(&(scope, origin)).map_err(|e| e.to_string())?;
    let entry = keyring::Entry::new("linkshell-website-logins", &account).map_err(|e| e.to_string())?;
    match action.as_str() {
        "save" => {
            if username.is_empty() || password.is_empty() { return Err("Enter a username and password".into()); }
            let value = serde_json::to_string(&serde_json::json!({"username": username, "password": password})).map_err(|e| e.to_string())?;
            entry.set_password(&value).map_err(|e| e.to_string())?;
            Ok(serde_json::json!({}))
        }
        "load" => serde_json::from_str(&entry.get_password().map_err(|e| e.to_string())?).map_err(|e| e.to_string()),
        "delete" => { entry.delete_credential().map_err(|e| e.to_string())?; Ok(serde_json::json!({})) }
        _ => Err("Unknown login action".into()),
    }
}
