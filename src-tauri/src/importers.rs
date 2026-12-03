// Imports from PuTTY (Windows registry), mRemoteNG (confCons.xml) and MobaXterm (.ini/.mxtsessions),
// and the SSH key generator. Results use the same shape the UI already expects:
// { connections, skipped, warnings } or { error } or { canceled }.
use crate::state::*;
use aes_gcm::{
    aead::{consts::U16, generic_array::GenericArray, Aead, KeyInit, Payload},
    aes::{Aes128, Aes256},
    AesGcm,
};
use base64::{engine::general_purpose::STANDARD as B64, Engine};
use regex::Regex;
use serde_json::{json, Map, Value};
use std::{collections::HashMap, path::PathBuf};
use tauri::{AppHandle, Manager};
use tauri_plugin_dialog::DialogExt;

fn es<E: std::fmt::Display>(e: E) -> String { e.to_string() }

async fn pick(app: &AppHandle, title: &'static str, filters: Vec<(&'static str, Vec<&'static str>)>, dir: Option<PathBuf>) -> Option<String> {
    let app = app.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let mut d = app.dialog().file().set_title(title);
        for (n, e) in &filters { d = d.add_filter(*n, e); }
        if let Some(dir) = dir { d = d.set_directory(dir); }
        d.blocking_pick_file()
    })
    .await
    .ok()
    .flatten()
    .and_then(|p| p.into_path().ok())
    .map(|p| p.to_string_lossy().into_owned())
}

fn put(c: &mut Map<String, Value>, k: &str, v: impl Into<Value>) { c.insert(k.to_string(), v.into()); }
fn ppk_warning(n: usize) -> String {
    format!("{n} session{} PuTTY .ppk key. Older RSA .ppk files work; for others, convert with PuTTYgen (Conversions > Export OpenSSH key).",
        if n == 1 { " uses a" } else { "s use" })
}

// ---------- PuTTY ----------
fn parse_forwards(s: &str) -> Vec<Value> {
    let re = Regex::new(r"(?i)^[46]?([LRD])(?:[^=]*:)?(\d+)(?:=(.+):(\d+))?$").unwrap();
    s.split(',').map(str::trim).filter(|x| !x.is_empty()).filter_map(|x| {
        let m = re.captures(x)?;
        Some(json!({
            "type": m[1].to_uppercase(),
            "listenPort": m[2].to_string(),
            "destHost": m.get(3).map(|v| v.as_str()).unwrap_or("127.0.0.1"),
            "destPort": m.get(4).map(|v| v.as_str()).unwrap_or(""),
        }))
    }).collect()
}

fn percent_decode(s: &str) -> String {
    let b = s.as_bytes();
    let (mut out, mut i) = (Vec::with_capacity(b.len()), 0);
    while i < b.len() {
        if b[i] == b'%' && i + 2 < b.len() {
            if let Some(v) = s.get(i + 1..i + 3).and_then(|h| u8::from_str_radix(h, 16).ok()) { out.push(v); i += 3; continue; }
        }
        out.push(b[i]);
        i += 1;
    }
    String::from_utf8(out).unwrap_or_else(|_| s.to_string())
}

#[tauri::command]
pub async fn import_putty() -> Value {
    if !cfg!(windows) { return json!({ "error": "PuTTY saves its sessions in the Windows registry, so this only works on Windows." }); }
    let res = tauri::async_runtime::spawn_blocking(|| {
        crate::misc::command("reg").args(["query", "HKCU\\Software\\SimonTatham\\PuTTY\\Sessions", "/s"]).output()
    }).await;
    let text = match res { Ok(Ok(o)) if o.status.success() => String::from_utf8_lossy(&o.stdout).into_owned(), _ => {
        return json!({ "connections": [], "skipped": 0, "warnings": ["No PuTTY sessions were found."] });
    } };

    let key_re = Regex::new(r"(?i)^HKEY_CURRENT_USER\\Software\\SimonTatham\\PuTTY\\Sessions\\(.+)$").unwrap();
    let val_re = Regex::new(r"^ {4}(\S+) {4}(REG_\w+)(?: {4}(.*))?$").unwrap();
    let mut list: Vec<(String, HashMap<String, String>)> = vec![];
    for line in text.lines() {
        let line = line.trim_end_matches('\r');
        if let Some(k) = key_re.captures(line) { list.push((percent_decode(&k[1]), HashMap::new())); continue; }
        if let (Some(cur), Some(v)) = (list.last_mut(), val_re.captures(line)) {
            let raw = v.get(3).map(|x| x.as_str()).unwrap_or("");
            let val = if &v[2] == "REG_DWORD" { i64::from_str_radix(raw.trim_start_matches("0x"), 16).unwrap_or(0).to_string() } else { raw.to_string() };
            cur.1.insert(v[1].to_string(), val);
        }
    }

    let (mut connections, mut warnings, mut skipped, mut ppk) = (vec![], vec![], 0usize, 0usize);
    for (name, s) in &list {
        let g = |k: &str| s.get(k).cloned().unwrap_or_default();
        let n = |k: &str, d: u64| s.get(k).and_then(|v| v.parse::<u64>().ok()).filter(|v| *v > 0).unwrap_or(d);
        let proto = { let p = g("Protocol").to_lowercase(); if p.is_empty() { "ssh".to_string() } else { p } };
        let raw = g("HostName").trim().to_string();
        if proto != "serial" && raw.is_empty() { continue; } // "Default Settings" and empty entries
        let (host, username) = match raw.rfind('@') { Some(i) => (raw[i + 1..].to_string(), raw[..i].to_string()), None => (raw.clone(), g("UserName")) };
        let mut c = Map::new();
        put(&mut c, "name", name.clone());
        put(&mut c, "folder", "PuTTY");
        match proto.as_str() {
            "ssh" => {
                put(&mut c, "type", "ssh"); put(&mut c, "host", host); put(&mut c, "port", n("PortNumber", 22));
                put(&mut c, "username", username); put(&mut c, "auth", "password"); put(&mut c, "tunnels", parse_forwards(&g("PortForwardings")));
                let kf = g("PublicKeyFile");
                if !kf.is_empty() {
                    if kf.to_lowercase().ends_with(".ppk") { ppk += 1; }
                    put(&mut c, "auth", "key"); put(&mut c, "keyPath", kf);
                }
            }
            "telnet" => { put(&mut c, "type", "telnet"); put(&mut c, "host", host); put(&mut c, "port", n("PortNumber", 23)); }
            "rlogin" => { put(&mut c, "type", "rsh"); put(&mut c, "host", host); put(&mut c, "username", username); }
            "serial" => {
                put(&mut c, "type", "serial"); put(&mut c, "serialPort", g("SerialLine")); put(&mut c, "baud", n("SerialSpeed", 9600));
                put(&mut c, "dataBits", n("SerialDataBits", 8));
                put(&mut c, "stopBits", if n("SerialStopHalfbits", 0) == 4 { 2 } else { 1 });
                let parity = ["none", "odd", "even", "mark", "space"].get(n("SerialParity", 0) as usize).copied().unwrap_or("none");
                put(&mut c, "parity", parity);
                put(&mut c, "flow", if n("SerialFlowControl", 0) == 2 { "rtscts" } else { "none" });
            }
            _ => { skipped += 1; continue; }
        }
        connections.push(Value::Object(c));
    }
    if ppk > 0 { warnings.push(ppk_warning(ppk)); }
    json!({ "connections": connections, "skipped": skipped, "warnings": warnings })
}

// ---------- mRemoteNG ----------
// Passwords are AES-GCM (older files AES-CBC) encrypted with the file's master password,
// which is "mR3m" unless the user set their own.
fn xml_text(v: &str) -> String {
    let re = Regex::new(r"&(#x[0-9a-fA-F]+|#\d+|\w+);").unwrap();
    re.replace_all(v, |c: &regex::Captures| {
        let e = &c[1];
        if let Some(h) = e.strip_prefix("#x").or_else(|| e.strip_prefix("#X")) {
            u32::from_str_radix(h, 16).ok().and_then(char::from_u32).map(String::from).unwrap_or_else(|| c[0].to_string())
        } else if let Some(d) = e.strip_prefix('#') {
            d.parse::<u32>().ok().and_then(char::from_u32).map(String::from).unwrap_or_else(|| c[0].to_string())
        } else {
            match e.to_lowercase().as_str() { "lt" => "<", "gt" => ">", "amp" => "&", "quot" => "\"", "apos" => "'", _ => return c[0].to_string() }.to_string()
        }
    }).into_owned()
}
fn xml_attrs(s: &str) -> HashMap<String, String> {
    let re = Regex::new(r#"([\w:]+)="([^"]*)""#).unwrap();
    re.captures_iter(s).map(|m| (m[1].to_string(), xml_text(&m[2]))).collect()
}

fn mr_decrypt(b64: &str, pw: &str, root: &HashMap<String, String>) -> Result<String, String> {
    if b64.is_empty() { return Ok(String::new()); }
    let buf = B64.decode(b64.trim()).map_err(es)?;
    let gcm = root.get("BlockCipherMode").map(|v| v == "GCM").unwrap_or(false) || root.get("EncryptionEngine").map(|v| v == "AES").unwrap_or(false);
    let plain = if gcm {
        if buf.len() < 48 { return Err("too short".into()); }
        let iter = root.get("KdfIterations").and_then(|v| v.parse::<u32>().ok()).filter(|n| *n > 0).unwrap_or(1000);
        let (salt, rest) = buf.split_at(16);
        let (nonce, ct_tag) = rest.split_at(16);
        let mut key = [0u8; 32];
        pbkdf2::pbkdf2_hmac::<sha1::Sha1>(pw.as_bytes(), salt, iter, &mut key);
        let cipher = AesGcm::<Aes256, U16>::new(GenericArray::from_slice(&key));
        cipher.decrypt(GenericArray::from_slice(nonce), Payload { msg: ct_tag, aad: salt }).map_err(|_| "bad password".to_string())?
    } else {
        use cbc::cipher::{block_padding::Pkcs7, BlockDecryptMut, KeyIvInit};
        use md5::{Digest, Md5};
        if buf.len() < 32 { return Err("too short".into()); }
        let key = Md5::digest(pw.as_bytes());
        cbc::Decryptor::<Aes128>::new(&key, GenericArray::from_slice(&buf[..16]))
            .decrypt_padded_vec_mut::<Pkcs7>(&buf[16..]).map_err(|_| "bad password".to_string())?
    };
    String::from_utf8(plain).map_err(es)
}

#[tauri::command]
pub async fn import_mremote(app: AppHandle, file: Option<String>, master: Option<String>) -> Value {
    let file = match file.filter(|f| !f.is_empty()) {
        Some(f) => f,
        None => {
            let def = app.path().data_dir().ok().map(|d| d.join("mRemoteNG").join("confCons.xml"));
            let dir = def.as_ref().filter(|d| d.exists()).and_then(|d| d.parent().map(PathBuf::from)).or_else(|| app.path().document_dir().ok());
            match pick(&app, "Choose your mRemoteNG connections file", vec![("mRemoteNG connections (confCons.xml or an export)", vec!["xml"])], dir).await {
                Some(f) => f,
                None => return json!({ "canceled": true }),
            }
        }
    };
    match mremote_parse(&file, master.filter(|m| !m.is_empty())) { Ok(v) => v, Err(e) => json!({ "error": format!("Could not read the file: {e}") }) }
}

fn mremote_parse(file: &str, master: Option<String>) -> Result<Value, String> {
    let mut xml = std::fs::read_to_string(file).map_err(es)?;
    let root_re = Regex::new(r"<(?:mrng:)?Connections\b([^>]*)>").unwrap();
    let Some(rm) = root_re.captures(&xml) else { return Ok(json!({ "error": "That file does not look like an mRemoteNG connections file." })) };
    let root = xml_attrs(&rm[1]);
    let pw = master.clone().unwrap_or_else(|| "mR3m".to_string());
    // "Protected" decrypts with the right master password; a custom one has to be asked for.
    if mr_decrypt(root.get("Protected").map(String::as_str).unwrap_or(""), &pw, &root).is_err() {
        return Ok(if master.is_some() { json!({ "error": "That master password is not right.", "file": file, "needPassword": true }) } else { json!({ "file": file, "needPassword": true }) });
    }
    if root.get("FullFileEncryption").map(|v| v == "true").unwrap_or(false) {
        let end = rm.get(0).unwrap().end();
        let tail = Regex::new(r"</(?:mrng:)?Connections>\s*$").unwrap();
        let inner = tail.replace(&xml[end..], "").trim().to_string();
        xml = mr_decrypt(&inner, &pw, &root)?;
    }
    let proto = |p: &str| match p { "RDP" => Some("rdp"), "SSH2" | "SSH1" => Some("ssh"), "Telnet" => Some("telnet"), "Rlogin" => Some("rsh"), "VNC" => Some("vnc"), "HTTP" | "HTTPS" => Some("web"), _ => None };
    let def_port = |t: &str| match t { "rdp" => 3389, "ssh" => 22, "telnet" => 23, "vnc" => 5900, _ => 0 };

    let node_re = Regex::new(r"<(/?)Node\b([^>]*?)(/?)>").unwrap();
    let mut stack: Vec<HashMap<String, String>> = vec![];
    let (mut connections, mut skipped, mut bad_pw) = (vec![], 0usize, 0usize);
    let inherit = |stack: &[HashMap<String, String>], n: &HashMap<String, String>, key: &str| -> String {
        if n.get(&format!("Inherit{key}")).map(|v| v != "true").unwrap_or(true) { return n.get(key).cloned().unwrap_or_default(); }
        stack.iter().rev().find_map(|s| s.get(key).filter(|v| !v.is_empty()).cloned()).unwrap_or_default()
    };
    for m in node_re.captures_iter(&xml) {
        if !m[1].is_empty() { stack.pop(); continue; }
        let n = xml_attrs(&m[2]);
        let self_close = !m[3].is_empty();
        let g = |k: &str| n.get(k).cloned().unwrap_or_default();
        if g("Type") == "Container" { if !self_close { stack.push(n); } continue; }
        let t = proto(&g("Protocol"));
        let (Some(t), false) = (t, g("Hostname").is_empty()) else { skipped += 1; if !self_close { stack.push(n); } continue; };

        let enc = inherit(&stack, &n, "Password");
        let mut password = String::new();
        if !enc.is_empty() { match mr_decrypt(&enc, &pw, &root) { Ok(p) => password = p, Err(_) => bad_pw += 1 } }
        let user = inherit(&stack, &n, "Username");
        let domain = inherit(&stack, &n, "Domain");
        let port = g("Port").parse::<u64>().ok().filter(|p| *p > 0).unwrap_or(def_port(t) as u64);
        let folder = stack.iter().filter_map(|s| s.get("Name").cloned()).filter(|x| !x.is_empty()).collect::<Vec<_>>().join(" / ");

        let mut c = Map::new();
        put(&mut c, "name", if g("Name").is_empty() { g("Hostname") } else { g("Name") });
        put(&mut c, "folder", if folder.is_empty() { "mRemoteNG".to_string() } else { folder });
        put(&mut c, "notes", g("Description"));
        if t == "web" {
            let extra = if !g("Port").is_empty() && port != 80 && port != 443 { format!(":{port}") } else { String::new() };
            put(&mut c, "type", "web");
            put(&mut c, "url", format!("{}://{}{}", g("Protocol").to_lowercase(), g("Hostname"), extra));
        } else {
            put(&mut c, "type", t); put(&mut c, "host", g("Hostname")); put(&mut c, "port", port);
            put(&mut c, "username", if t == "rdp" && !domain.is_empty() && !user.is_empty() { format!("{domain}\\{user}") } else { user });
        }
        if t == "ssh" { put(&mut c, "auth", "password"); }
        if !password.is_empty() && matches!(t, "ssh" | "rdp" | "vnc") { put(&mut c, "password", password); }
        connections.push(Value::Object(c));
        if !self_close { stack.push(n); }
    }
    let warnings: Vec<String> = if bad_pw > 0 { vec![format!("{bad_pw} password{} could not be read and {} left out.", if bad_pw == 1 { "" } else { "s" }, if bad_pw == 1 { "was" } else { "were" })] } else { vec![] };
    Ok(json!({ "connections": connections, "skipped": skipped, "warnings": warnings }))
}

// ---------- MobaXterm ----------
// Every [Bookmarks...] section has SubRep= (the folder, backslash separated) and one line per
// session: Name=#icon#type%host%port%user%...#appearance. Passwords are not in those lines.
fn moba_un(s: &str) -> String { s.replace("__PIPE__", "|").replace("__PERCENT__", "%").replace("__DIEZE__", "#").replace("__PTVIRG__", ";") }

#[tauri::command]
pub async fn import_moba(app: AppHandle, file: Option<String>) -> Value {
    let file = match file.filter(|f| !f.is_empty()) {
        Some(f) => f,
        None => match pick(&app, "Choose a MobaXterm sessions file", vec![("MobaXterm sessions", vec!["mxtsessions", "ini"])], app.path().document_dir().ok()).await {
            Some(f) => f,
            None => return json!({ "canceled": true }),
        },
    };
    let home = dirs::home_dir().unwrap_or_default().to_string_lossy().into_owned();
    let docs = app.path().document_dir().map(|p| p.to_string_lossy().into_owned()).unwrap_or_default();
    match moba_parse(&file, &home, &docs) { Ok(v) => v, Err(e) => json!({ "error": format!("Could not read the file: {e}") }) }
}

fn moba_parse(file: &str, home: &str, docs: &str) -> Result<Value, String> {
    let buf = std::fs::read(file).map_err(es)?;
    let text = if buf.starts_with(&[0xFF, 0xFE]) {
        let u: Vec<u16> = buf[2..].chunks_exact(2).map(|b| u16::from_le_bytes([b[0], b[1]])).collect();
        String::from_utf16_lossy(&u)
    } else { String::from_utf8_lossy(&buf).into_owned() };
    let text = text.trim_start_matches('\u{feff}');

    let sec_re = Regex::new(r"^\[(.+)\]$").unwrap();
    let bm_re = Regex::new(r"(?i)^Bookmarks(_\d+)?$").unwrap();
    let key_re = Regex::new(r"(?i)(\.ppk|\.pem|\.key|id_(rsa|ed25519|ecdsa|dsa))$").unwrap();
    let port_of = |t: &str| match t { "ssh" | "sftp" | "mosh" => 22, "telnet" => 23, "rdp" => 3389, "vnc" => 5900, "ftp" => 21, _ => 0 };

    let (mut connections, mut in_bm, mut saw_bm, mut folder, mut skipped, mut ppk) = (vec![], false, false, String::new(), 0usize, 0usize);
    for raw in text.lines() {
        let line = raw.trim();
        if let Some(sec) = sec_re.captures(line) {
            in_bm = bm_re.is_match(&sec[1]);
            saw_bm |= in_bm;
            folder.clear();
            continue;
        }
        if !in_bm { continue; }
        let Some(eq) = line.find('=').filter(|e| *e >= 1) else { continue };
        let (key, val) = (&line[..eq], &line[eq + 1..]);
        if key == "SubRep" { folder = val.split('\\').filter(|x| !x.is_empty()).map(moba_un).collect::<Vec<_>>().join(" / "); continue; }
        if key == "ImgNum" || !val.starts_with('#') { continue; }
        let f: Vec<String> = val.split('#').nth(2).unwrap_or("").split('%').map(moba_un).collect();
        let field = |i: usize| f.get(i).cloned().unwrap_or_default();
        let t = field(0).trim().parse::<i64>().unwrap_or(-1);
        let host = field(1).trim().to_string();
        let user = field(3);
        let port = field(2).trim().parse::<u64>().ok().filter(|p| *p > 0);

        let mut c = Map::new();
        put(&mut c, "name", moba_un(key));
        put(&mut c, "folder", if folder.is_empty() { "MobaXterm".to_string() } else { folder.clone() });
        let host_type = |c: &mut Map<String, Value>, ty: &str| -> bool {
            if host.is_empty() { return false; }
            put(c, "type", ty); put(c, "host", host.clone()); put(c, "port", port.unwrap_or(port_of(ty))); put(c, "username", user.clone());
            true
        };
        let ok = match t {
            0 => {
                let ok = host_type(&mut c, "ssh");
                if ok {
                    put(&mut c, "auth", "password");
                    if let Some(kf) = f.iter().skip(4).find(|x| key_re.is_match(x)) {
                        put(&mut c, "auth", "key");
                        put(&mut c, "keyPath", kf.replace("_ProfileDir_", home).replace("_MyDocuments_", docs));
                        if kf.to_lowercase().ends_with(".ppk") { ppk += 1; }
                    }
                }
                ok
            }
            1 => host_type(&mut c, "telnet"),
            2 => host_type(&mut c, "rsh"),
            3 => { let ok = !host.is_empty(); if ok { put(&mut c, "type", "xdmcp"); put(&mut c, "host", host.clone()); } ok }
            4 => host_type(&mut c, "rdp"),
            5 => host_type(&mut c, "vnc"),
            6 => host_type(&mut c, "ftp"),
            7 => { let ok = host_type(&mut c, "sftp"); if ok { put(&mut c, "auth", "password"); } ok }
            12 => host_type(&mut c, "mosh"),
            8 => {
                let ok = !field(1).is_empty();
                if ok {
                    put(&mut c, "type", "serial"); put(&mut c, "serialPort", field(1));
                    put(&mut c, "baud", field(2).trim().parse::<u64>().ok().filter(|b| *b > 0).unwrap_or(9600));
                    put(&mut c, "dataBits", 8); put(&mut c, "stopBits", 1); put(&mut c, "parity", "none"); put(&mut c, "flow", "none");
                }
                ok
            }
            11 => {
                let ok = !field(1).is_empty();
                if ok {
                    let u = field(1);
                    put(&mut c, "type", "web");
                    put(&mut c, "url", if Regex::new(r"(?i)^[a-z]+://").unwrap().is_match(&u) { u } else { format!("https://{u}") });
                }
                ok
            }
            14 => { put(&mut c, "type", "wsl"); put(&mut c, "distro", field(1)); true }
            _ => false,
        };
        if ok { connections.push(Value::Object(c)); } else { skipped += 1; }
    }
    if !saw_bm { return Ok(json!({ "error": "That file does not look like a MobaXterm sessions file (no [Bookmarks] section)." })); }
    let mut warnings = vec![];
    if !connections.is_empty() { warnings.push("MobaXterm passwords are not part of the export, so they were not imported.".to_string()); }
    if ppk > 0 { warnings.push(ppk_warning(ppk)); }
    Ok(json!({ "connections": connections, "skipped": skipped, "warnings": warnings }))
}

// ---------- SSH key generator ----------
// Uses the ssh-keygen that ships with Windows 10/11 (OpenSSH client), macOS and Linux.
#[tauri::command]
pub async fn tool_keygen(app: AppHandle, o: Value) -> Value {
    let rsa = s(&o, "type") == "rsa";
    let dir = dirs::home_dir().unwrap_or_default().join(".ssh");
    let name = if rsa { "id_rsa_new" } else { "id_ed25519_new" };
    let app2 = app.clone();
    let picked = tauri::async_runtime::spawn_blocking(move || app2.dialog().file().set_directory(dir).set_file_name(name).blocking_save_file()).await;
    let Some(path) = picked.ok().flatten().and_then(|p| p.into_path().ok()) else { return json!({ "canceled": true }) };

    if let Some(parent) = path.parent() { let _ = std::fs::create_dir_all(parent); }
    let _ = std::fs::remove_file(&path); // the save dialog already asked about overwriting
    let _ = std::fs::remove_file(format!("{}.pub", path.to_string_lossy()));
    let mut args: Vec<String> = vec!["-q".into(), "-t".into(), if rsa { "rsa".into() } else { "ed25519".into() }];
    if rsa { args.extend(["-b".into(), "4096".into()]); }
    args.extend(["-C".into(), s(&o, "comment"), "-N".into(), s(&o, "passphrase"), "-f".into(), path.to_string_lossy().into_owned()]);
    let res = tauri::async_runtime::spawn_blocking(move || crate::misc::command("ssh-keygen").args(args).stdin(std::process::Stdio::null()).output()).await;
    match res {
        Ok(Ok(out)) if out.status.success() => {
            let public = std::fs::read_to_string(format!("{}.pub", path.to_string_lossy())).unwrap_or_default().trim().to_string();
            json!({ "path": path.to_string_lossy(), "pub": public })
        }
        Ok(Ok(out)) => json!({ "error": String::from_utf8_lossy(&out.stderr).trim().to_string() }),
        _ => json!({ "error": "Could not run ssh-keygen. Install the OpenSSH client (Windows: Settings > Optional features) and try again." }),
    }
}
