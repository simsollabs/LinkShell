# LinkShell (Tauri 2)

SSH, tunnels, SFTP, FTP, S3, RDP, VNC, serial, Telnet, WSL and web sessions in one color-coded connection manager for Windows and Linux.

[Release notes](RELEASE_NOTES.md)

## Build

Needs Node 18+, Rust 1.88+, and on Linux the Tauri system packages
(`libwebkit2gtk-4.1-dev libayatana-appindicator3-dev librsvg2-dev libssl-dev build-essential`).
On Windows, WebView2 ships with Windows 10/11.

```
npm install
npm run icons        # once: generates the full icon set from src-tauri/icons/icon.png
npm run dev          # run it
npm run build        # installer in src-tauri/target/release/bundle/
```

`npm run vendor` (run automatically) copies xterm.js and noVNC from `node_modules` into `ui/vendor`.
Nothing from `node_modules` ships in the app.

> **This code has not been compiled yet.** It was written without a Rust toolchain. Run
> `cargo check` in `src-tauri/` first; expect a few small errors (mostly crate API names) and fix
> them before anything else. `russh` is pinned to 0.61 because its handler API changed in 0.63.

## Status

| Area | State |
|---|---|
| Window, themes, connection list, tabs, split view, multi-exec, snippets, settings | UI unchanged |
| Encrypted storage (AES-256-GCM, key in the OS keyring), export/import JSON, known_hosts | done |
| Terminal history across restarts, session logs | done |
| SSH terminal: password, key file, keyboard-interactive (2FA dialog), jump host, host-key prompt, run-on-connect | done |
| Local shells (PowerShell, pwsh, cmd, Git Bash, WSL), Mosh, RSH | done |
| Telnet, Serial | done |
| VNC (noVNC through a local WebSocket bridge) | done |
| Reachability lights, port scanner | done |
| XDMCP | opens FreeRDP/Remmina-style external launcher; RDP is embedded (see below) |
| Follow the shell's folder (`ssh_cwd`) | done |
| Tunnels (-L -R -D, also saved with a connection), SFTP / FTP(S) / S3 browser, edit remote files, drag-and-drop upload | **done (phase 2), uncompiled** |
| Import from PuTTY, mRemoteNG, MobaXterm; SSH key generator (uses `ssh-keygen`); SSH agent login | **done (phase 2), uncompiled** |
| RDP inside a tab (IronRDP on a canvas) with clipboard text, sound and one shared folder | **done (phase 3), untested** |
| Web tabs and Browse via SSH | **done (phase 3), untested**: native child webviews; Browse via SSH uses a local SOCKS5 proxy over the SSH connection |


## Layout

```
ui/                 index.html, app.js, util.js, style.css, bridge.js (replaces preload.js)
scripts/vendor.mjs  copies xterm.js and noVNC into ui/vendor
src-tauri/src/
  main.rs           window, command registry
  state.rs          sessions, output emit, log files
  store.rs          encrypted storage, history, import/export
  ssh.rs            russh: connect, jump host, auth, shell, cwd
  term.rs           local PTY, telnet, serial, session commands
  misc.rs           info, dialogs, probe, port scan, launchers, VNC bridge
  tunnel.rs, files.rs, s3.rs, importers.rs   phase 2 (s3.rs sits behind the `s3` cargo feature: `cargo build --no-default-features` leaves it out)
```

## Notes

- X11 forwarding (SSH connections, "Forward X11"): programs started on the server open their windows on an X server running on this PC (VcXsrv, X410, or WSLg). LinkShell does not include an X server. The server's sshd needs `X11Forwarding yes`, and `xauth` installed on the server. for phase 3

* **RDP**: IronRDP (`ironrdp` crates) in Rust, frames pushed to a `<canvas>` over a Tauri channel,
  input sent back as commands. NLA/CredSSP, clipboard and resize are supported by IronRDP.
* **Web tabs**: Tauri has no `<webview>` tag. Options are child webviews (`unstable` feature,
  positioned over the pane) or a local proxy. Per-tab SOCKS proxy for Browse via SSH uses the
  webview builder's `proxy_url`. Per-tab certificate and HTTP-auth prompts are not available the way
  Electron had them, so those would be reduced.


## Connection export formats

The connection list export menu supports:

- **Encrypted LinkShell JSON (`.lsconn`)**: includes saved passwords and key passphrases, protected with a user passphrase using PBKDF2-HMAC-SHA512 and AES-256-GCM. Import it through **Import > From a LinkShell file** on another LinkShell installation. Keep the passphrase separate from the file.
- **Plain JSON**: excludes passwords and key passphrases. Pretty-printed or compact output can be selected.
- **CSV**: excludes passwords and key passphrases.
- **mRemoteNG XML**: password fields are encrypted using the mRemoteNG AES-GCM password format and a master password chosen during export.
- **MobaXterm sessions (`.mxtsessions`)**: exports session definitions and folders. MobaXterm's session file format does not contain saved passwords; an optional encrypted LinkShell credential backup (`.lsbak`) can be saved alongside it. That companion backup can be restored in LinkShell, but it is not directly importable by MobaXterm.

The MobaXterm credential limitation is intentional: MobaXterm manages passwords in its own separate encrypted password manager, and its documented session export/import format does not expose a supported way for third-party tools to write those encrypted credentials.
