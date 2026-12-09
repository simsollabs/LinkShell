// No console window on Windows release builds.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod backup;
mod files;
mod importers;
mod misc;
mod rdp;
mod rdp_chan;
#[cfg(feature = "s3")]
mod s3;
mod ssh;
mod state;
mod store;
mod term;
mod tunnel;
mod web;
mod downloads;

use std::{sync::atomic::{AtomicBool, Ordering}, time::Duration};
use tauri::{Emitter, Manager, RunEvent, WindowEvent};

fn main() {
    let app = tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .manage(state::AppState::default())
        .on_window_event(|window, event| {
            // Give the page a moment to save terminal history before the window goes away.
            if let WindowEvent::CloseRequested { api, .. } = event {
                static CLOSING: AtomicBool = AtomicBool::new(false);
                if CLOSING.swap(true, Ordering::SeqCst) { return; }
                api.prevent_close();
                let _ = window.emit("app:closing", ());
                let w = window.clone();
                tauri::async_runtime::spawn(async move {
                    tokio::time::sleep(Duration::from_millis(400)).await;
                    let _ = w.destroy();
                });
            }
        })
        .invoke_handler(tauri::generate_handler![
            // app, dialogs, storage
            misc::app_info, misc::pick_file, misc::pick_folder, misc::pick_program, misc::shell_open,
            misc::logs_open, misc::logs_show,
            store::site_login, store::store_load, store::store_save, store::store_export, store::store_import, store::connection_export,
            store::history_save, store::history_save_sync, store::history_load, store::history_clear,
            backup::backup_dirs, backup::backup_save, backup::backup_open, backup::backup_reveal,
            // sessions
            term::term_open, term::sess_write, term::sess_resize, term::sess_close, term::sess_log,
            ssh::ssh_prompt_reply, ssh::ssh_cwd,
            // devices, network tools, launchers, VNC
            misc::serial_list, misc::wsl_list, misc::net_probe, misc::tool_portscan,
            misc::ext_open, misc::vnc_open, misc::vnc_close,
            // tunnels, remote files, imports, key generator
            tunnel::tunnel_start, tunnel::tunnel_stop, tunnel::tunnel_running, tunnel::ssh_web_tunnel,
            files::files_open, files::files_list, files::files_get, files::files_pick, files::files_put,
            files::files_mkdir, files::files_rm, files::files_mv, files::files_edit,
            web::web_create, downloads::dl_get, downloads::dl_set, downloads::dl_open, web::web_bounds, web::web_nav, web::web_url, web::web_close,
            web::web_via_session, web::web_via_connection, web::web_via_release,
            rdp::rdp_open, rdp::rdp_input, rdp::rdp_close,
            importers::import_putty, importers::import_mremote, importers::import_moba, importers::tool_keygen,
        ])
        .build(tauri::generate_context!())
        .expect("error while building LinkShell");

    app.run(|handle, event| {
        // Best effort: ask every open session to shut down (kills local shells) before exiting.
        if let RunEvent::Exit = event {
            let st = handle.state::<state::AppState>();
            for s in st.sessions.lock().unwrap().values() { let _ = s.tx.send(state::Ctl::Close); }
        }
    });
}
