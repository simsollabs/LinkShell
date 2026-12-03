// Encrypted backup helpers. The backup is encrypted in the page (AES-256-GCM, key from the
// passphrase), so these commands only ever see ciphertext: they show the save/open dialogs and
// move bytes to and from disk.
use base64::{engine::general_purpose::STANDARD as B64, Engine};
use tauri::AppHandle;
use tauri_plugin_dialog::DialogExt;

/// Sync folders this computer has, so a backup can be saved straight into one.
#[tauri::command]
pub fn backup_dirs() -> Vec<(String, String)> {
    let mut out = Vec::new();
    if let Some(home) = dirs::home_dir() {
        for (label, folder) in [("Dropbox", "Dropbox"), ("Google Drive", "Google Drive"), ("OneDrive", "OneDrive"), ("iCloud Drive", "iCloudDrive")] {
            let p = home.join(folder);
            if p.is_dir() { out.push((label.to_string(), p.to_string_lossy().to_string())); }
        }
    }
    out
}

/// Save dialog, then write the bytes. Returns the path, or None when the dialog was canceled.
#[tauri::command]
pub async fn backup_save(app: AppHandle, name: String, data_b64: String, dir: Option<String>) -> Result<Option<String>, String> {
    let bytes = B64.decode(data_b64).map_err(|e| e.to_string())?;
    if bytes.len() > 64 * 1024 * 1024 { return Err("The backup is too large.".into()); }
    let picked = tauri::async_runtime::spawn_blocking(move || {
        let ext = std::path::Path::new(&name).extension().and_then(|x| x.to_str()).unwrap_or("lsbak").to_string();
        let mut d = app.dialog().file().set_file_name(name).add_filter("LinkShell encrypted file", &[ext.as_str()]);
        if let Some(dir) = dir { d = d.set_directory(dir); }
        d.blocking_save_file()
    }).await.map_err(|e| e.to_string())?;
    let Some(p) = picked.and_then(|p| p.into_path().ok()) else { return Ok(None) };
    let tmp = p.with_extension("tmp");
    std::fs::write(&tmp, bytes).map_err(|e| e.to_string())?;
    std::fs::rename(&tmp, &p).map_err(|e| e.to_string())?;
    Ok(Some(p.to_string_lossy().to_string()))
}

/// Open dialog, then read the file. Returns (file name, base64 bytes), or None when canceled.
#[tauri::command]
pub async fn backup_open(app: AppHandle) -> Result<Option<(String, String)>, String> {
    let picked = tauri::async_runtime::spawn_blocking(move || {
        app.dialog().file().add_filter("LinkShell backup", &["lsbak"]).blocking_pick_file()
    }).await.map_err(|e| e.to_string())?;
    let Some(p) = picked.and_then(|p| p.into_path().ok()) else { return Ok(None) };
    let len = std::fs::metadata(&p).map_err(|e| e.to_string())?.len();
    if len > 64 * 1024 * 1024 { return Err("That file is too large to be a LinkShell backup.".into()); }
    let bytes = std::fs::read(&p).map_err(|e| e.to_string())?;
    let name = p.file_name().map(|n| n.to_string_lossy().to_string()).unwrap_or_default();
    Ok(Some((name, B64.encode(bytes))))
}

/// Open the folder that holds a backup file.
#[tauri::command]
pub fn backup_reveal(path: String) -> bool {
    if !path.to_lowercase().ends_with(".lsbak") { return false; }
    match std::path::Path::new(&path).parent() { Some(d) => open::that(d).is_ok(), None => false }
}
