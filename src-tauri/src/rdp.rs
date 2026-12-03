// Embedded RDP client (IronRDP). The session runs here; ui/bridge.js draws the pixels on a canvas
// and sends mouse and keyboard events back. Frames travel over a Tauri channel as raw bytes:
//   [1][x u16][y u16][w u16][h u16][RGBA ...]   a changed rectangle
//   [2][utf-8 text]                              the session ended (text is the reason)
use crate::state::*;
use crate::rdp_chan::{shared_folder, ClipShared, WebAudio, WebClipboard};
use ironrdp_cliprdr::{backend::ClipboardMessage, pdu::{ClipboardFormat, ClipboardFormatId}, Cliprdr, CliprdrClient};
use ironrdp_connector::{self as connector, ClientConnector, ConnectionResult, Credentials};
use ironrdp_graphics::image_processing::PixelFormat;
use ironrdp_input::{Database, MouseButton, MousePosition, Operation, Scancode, WheelRotations};
use ironrdp_pdu::geometry::InclusiveRectangle;
use ironrdp_pdu::gcc::KeyboardType;
use ironrdp_pdu::rdp::capability_sets::{client_codecs_capabilities, MajorPlatformType, RailSupportLevel};
use ironrdp_pdu::rdp::client_info::{PerformanceFlags, TimezoneInfo};
use ironrdp_rdpsnd::client::Rdpsnd;
use ironrdp_session::{image::DecodedImage, ActiveStage, ActiveStageBuilder, ActiveStageOutput};
use ironrdp_tokio::reqwest::ReqwestNetworkClient;
use ironrdp_tokio::{FramedWrite as _, MovableTokioFramed};
use serde_json::{json, Value};
use std::{sync::Arc, time::Duration};
use tauri::{ipc::{Channel, InvokeResponseBody}, AppHandle, Manager, State};
use tokio::{net::TcpStream, sync::mpsc};

pub enum Cmd {
    Input(Vec<Operation>),
    Close,
}

/// An error and everything that caused it, on one line.
fn chain(e: &dyn std::error::Error) -> String {
    let mut s = e.to_string();
    let mut cur = e.source();
    while let Some(c) = cur { s.push_str(": "); s.push_str(&c.to_string()); cur = c.source(); }
    s
}

fn build_config(c: &Value, width: u16, height: u16, audio: bool) -> Result<connector::Config, String> {
    let raw_user = opt(c, "username").unwrap_or_default();
    // DOMAIN\user and user@domain both work.
    let (domain, username) = if let Some((d, u)) = raw_user.split_once('\\') {
        (Some(d.to_string()), u.to_string())
    } else { (None, raw_user) };
    let codecs = client_codecs_capabilities(&["remotefx:on"]).map_err(|e| e.to_string())?;
    Ok(connector::Config {
        desktop_size: connector::DesktopSize { width, height },
        monitor_layout: None,
        desktop_scale_factor: 0,
        desktop_physical_size: None,
        desktop_orientation: None,
        device_scale_factor: None,
        monitor_extended_layout: None,
        relative_mouse_input: false,
        enable_tls: true,
        enable_credssp: true,
        enable_standard_rdp_security: false,
        credentials: Credentials::UsernamePassword { username, password: opt(c, "password").unwrap_or_default() },
        domain,
        client_build: 0,
        client_name: "linkshell".to_string(),
        keyboard_type: KeyboardType::IBM_ENHANCED,
        keyboard_subtype: 0,
        keyboard_functional_keys_count: 12,
        keyboard_layout: 0,
        connection_type: ironrdp_pdu::gcc::ConnectionType::Lan,
        ime_file_name: String::new(),
        bitmap: Some(connector::BitmapConfig { lossy_compression: true, color_depth: 32, codecs }),
        dig_product_id: String::new(),
        client_dir: "C:\\Windows\\System32\\mstscax.dll".to_string(),
        alternate_shell: String::new(),
        work_dir: String::new(),
        remote_application_mode: false,
        rail_support_level: RailSupportLevel::empty(),
        platform: if cfg!(windows) { MajorPlatformType::WINDOWS } else if cfg!(target_os = "macos") { MajorPlatformType::MACINTOSH } else { MajorPlatformType::UNIX },
        hardware_id: None,
        request_data: None,
        autologon: false,
        enable_audio_playback: audio,
        enable_audio_capture: false,
        performance_flags: PerformanceFlags::default(),
        license_cache: None,
        timezone_info: TimezoneInfo::default(),
        compression_type: None,
        enable_server_pointer: false, // the local pointer is used
        pointer_software_rendering: false,
        multitransport_flags: None,
        support_dyn_vc_gfx_protocol: false,
    })
}

type Stream = ironrdp_tls::TlsStream<TcpStream>;

async fn connect(cfg: connector::Config, host: &str, port: u16, attach: impl FnOnce(&mut ClientConnector)) -> Result<(ConnectionResult, MovableTokioFramed<Stream>), String> {
    let tcp = tokio::time::timeout(Duration::from_secs(15), TcpStream::connect((host, port)))
        .await.map_err(|_| format!("Timed out connecting to {host}:{port}"))?
        .map_err(|e| format!("Could not connect to {host}:{port}: {e}"))?;
    let _ = tcp.set_nodelay(true);
    let client_addr = tcp.local_addr().map_err(|e| e.to_string())?;

    let mut framed = MovableTokioFramed::<TcpStream>::new(tcp);
    let mut conn = ClientConnector::new(cfg, client_addr);
    attach(&mut conn); // clipboard, sound and shared folder channels
    let should_upgrade = ironrdp_tokio::connect_begin(&mut framed, &mut conn).await.map_err(|e| chain(&e))?;

    // MovableTokioFramed only needs the stream to be Send, which suits both TLS backends.
    // RDP servers use self-signed certificates, so none is verified (the same as mstsc's first-time prompt).
    let (tls, cert) = ironrdp_tls::upgrade(framed.into_inner_no_leftover(), host).await.map_err(|e| format!("TLS failed: {e}"))?;
    let upgraded = ironrdp_tokio::mark_as_upgraded(should_upgrade, &mut conn);
    let key = ironrdp_tls::extract_tls_server_public_key(&cert).ok_or("The server certificate has no public key")?.to_vec();

    let mut framed = MovableTokioFramed::<Stream>::new(tls);
    let mut net = ReqwestNetworkClient::new();
    let outcome = ironrdp_tokio::connect_finalize(upgraded, conn, &mut framed, &mut net, host.to_string().into(), key, None)
        .await.map_err(|e| chain(&e))?;
    let res = outcome.into_connected().map_err(|e| chain(&e))?;
    Ok((res, framed))
}

fn send_rect(image: &DecodedImage, r: &InclusiveRectangle, ch: &Channel<InvokeResponseBody>) {
    let (iw, ih) = (usize::from(image.width()), usize::from(image.height()));
    let (l, t) = (usize::from(r.left), usize::from(r.top));
    if l >= iw || t >= ih { return; }
    let right = usize::from(r.right).min(iw - 1);
    let bottom = usize::from(r.bottom).min(ih - 1);
    if right < l || bottom < t { return; }
    let (w, h) = (right - l + 1, bottom - t + 1);
    let stride = image.stride();
    let data = image.data();
    let mut out = Vec::with_capacity(9 + w * h * 4);
    out.push(1u8);
    for v in [l, t, w, h] { out.extend_from_slice(&(v as u16).to_le_bytes()); }
    for y in t..=bottom {
        let start = y * stride + l * 4;
        let Some(row) = data.get(start..start + w * 4) else { return };
        let at = out.len();
        out.extend_from_slice(row);
        for px in out[at..].chunks_exact_mut(4) { px[3] = 255; } // opaque
    }
    let _ = ch.send(InvokeResponseBody::Raw(out));
}

/// Writes an already encoded frame. (Encoding happens before this, so no `&ActiveStage` is held across the await.)
async fn write_frame(framed: &mut MovableTokioFramed<Stream>, frame: Vec<u8>) -> Result<(), String> {
    if !frame.is_empty() { framed.write_all(&frame).await.map_err(|e| e.to_string())?; }
    Ok(())
}

async fn handle_clip(stage: &mut ActiveStage, framed: &mut MovableTokioFramed<Stream>, m: ClipboardMessage) -> Result<(), String> {
    let Some(c) = stage.get_svc_processor_mut::<CliprdrClient>() else { return Ok(()) };
    let msgs = match m {
        ClipboardMessage::SendInitiateCopy(f) => c.initiate_copy(&f),
        ClipboardMessage::SendFormatData(r) => c.submit_format_data(r),
        ClipboardMessage::SendInitiatePaste(f) => c.initiate_paste(f),
        _ => return Ok(()),
    }.map_err(|e| chain(&e))?;
    let frame = stage.process_svc_processor_messages(msgs).map_err(|e| chain(&e))?;
    write_frame(framed, frame).await
}

/// Announces the OS clipboard text to the server when it changed. Returns the text once announced.
async fn sync_clipboard(stage: &mut ActiveStage, framed: &mut MovableTokioFramed<Stream>, shared: &ClipShared, announced: &mut String) -> Result<(), String> {
    let Some(text) = arboard::Clipboard::new().ok().and_then(|mut c| c.get_text().ok()) else { return Ok(()) };
    if text.is_empty() || text == *announced || text == *shared.from_remote.lock().unwrap() { return Ok(()); }
    let Some(c) = stage.get_svc_processor_mut::<CliprdrClient>() else { return Ok(()) };
    *shared.local.lock().unwrap() = text.clone();
    if let Ok(msgs) = c.initiate_copy(&[ClipboardFormat::new(ClipboardFormatId::CF_UNICODETEXT)]) {
        let frame = stage.process_svc_processor_messages(msgs).map_err(|e| chain(&e))?;
        write_frame(framed, frame).await?;
        *announced = text; // not retried until the text changes (a not-ready channel errors above and is retried)
    }
    Ok(())
}

async fn run_session(
    app: AppHandle, id: String, mut framed: MovableTokioFramed<Stream>, res: ConnectionResult,
    mut rx: mpsc::UnboundedReceiver<Cmd>, ch: Channel<InvokeResponseBody>, gateway: Option<Arc<crate::ssh::Conn>>,
    mut clip_rx: mpsc::UnboundedReceiver<ClipboardMessage>, clip: Option<Arc<ClipShared>>,
) {
    let mut image = DecodedImage::new(PixelFormat::RgbA32, res.desktop_size.width, res.desktop_size.height);
    let mut stage = ActiveStageBuilder {
        static_channels: res.static_channels,
        user_channel_id: res.user_channel_id,
        io_channel_id: res.io_channel_id,
        message_channel_id: res.message_channel_id,
        share_id: res.share_id,
        compression_type: res.compression_type,
        enable_server_pointer: res.enable_server_pointer,
        pointer_software_rendering: res.pointer_software_rendering,
    }.build();
    let mut db = Database::new();
    let mut tick = tokio::time::interval(Duration::from_millis(700));
    let mut announced = String::new();
    let mut clip_open = true;

    let reason: String = 'run: loop {
        let outs = tokio::select! {
            r = framed.read_pdu() => match r {
                Ok((action, payload)) => match stage.process(&mut image, action, &payload, None) {
                    Ok(o) => o,
                    Err(e) => break 'run format!("Session error: {}", chain(&e)),
                },
                Err(e) => break 'run format!("Connection lost: {e}"),
            },
            m = clip_rx.recv(), if clip_open => {
                match m {
                    Some(m) => if let Err(e) = handle_clip(&mut stage, &mut framed, m).await { break 'run format!("Clipboard error: {e}"); },
                    None => clip_open = false, // no clipboard channel: stop polling this receiver
                }
                Vec::new()
            },
            _ = tick.tick() => {
                if let Some(sh) = &clip { if let Err(e) = sync_clipboard(&mut stage, &mut framed, sh, &mut announced).await { break 'run format!("Clipboard error: {e}"); } }
                Vec::new()
            },
            cmd = rx.recv() => match cmd {
                None | Some(Cmd::Close) => {
                    if let Ok(frames) = stage.graceful_shutdown() {
                        for o in frames { if let ActiveStageOutput::ResponseFrame(f) = o { let _ = framed.write_all(&f).await; } }
                    }
                    break 'run "Disconnected.".to_string();
                }
                Some(Cmd::Input(ops)) => {
                    let events = db.apply(ops);
                    match stage.process_fastpath_input(&mut image, &events) {
                        Ok(o) => o,
                        Err(e) => break 'run format!("Input error: {}", chain(&e)),
                    }
                }
            },
        };
        for out in outs {
            match out {
                ActiveStageOutput::ResponseFrame(f) => { if let Err(e) = framed.write_all(&f).await { break 'run format!("Connection lost: {e}"); } }
                ActiveStageOutput::GraphicsUpdate(rect) => send_rect(&image, &rect, &ch),
                ActiveStageOutput::Terminate(r) => break 'run r.description(),
                _ => {}
            }
        }
    };

    app.state::<AppState>().rdp.lock().unwrap().remove(&id);
    let mut msg = vec![2u8];
    msg.extend_from_slice(reason.as_bytes());
    let _ = ch.send(InvokeResponseBody::Raw(msg));
    if let Some(g) = gateway { g.close().await; }
}

#[tauri::command]
pub async fn rdp_open(app: AppHandle, st: State<'_, AppState>, c: Value, on_frame: Channel<InvokeResponseBody>, width: u16, height: u16) -> Result<Value, String> {
    let host = s(&c, "host");
    if host.is_empty() { return Ok(json!({ "error": "No host set for this connection." })); }
    let port = num(&c, "port", 3389) as u16;
    // Sizes the server accepts, in multiples of 4.
    let (w, h) = (width.clamp(640, 4096) & !3, height.clamp(480, 2160) & !3);

    // Through a jump host: a local forward on the SSH connection, then a normal TCP connection to it.
    let mut gateway = None;
    let (conn_host, conn_port) = match c.get("gateway") {
        Some(g) if g.is_object() => {
            let gw = match crate::ssh::dial(&app, g).await { Ok(x) => x, Err(e) => return Ok(json!({ "error": e })) };
            match crate::tunnel::local_forward(&gw, 0, host.clone(), port).await {
                Ok(p) => { gateway = Some(gw); ("127.0.0.1".to_string(), p) }
                Err(e) => { gw.close().await; return Ok(json!({ "error": e })); }
            }
        }
        _ => (host.clone(), port),
    };

    // Optional channels (all on by default, except the shared folder).
    let want_clip = !flag(&c, "rdpNoClipboard");
    let want_audio = !flag(&c, "rdpNoAudio");
    let (clip_tx, clip_rx) = mpsc::unbounded_channel::<ClipboardMessage>();
    let shared = Arc::new(ClipShared::default());
    let rdpdr = match opt(&c, "shareFolder") {
        Some(p) => match shared_folder(&p, flag(&c, "shareReadOnly")) {
            Ok(r) => Some(r),
            Err(e) => { if let Some(g) = gateway { g.close().await; } return Ok(json!({ "error": e })); }
        },
        None => None,
    };
    let attach = {
        let (tx, sh, ch) = (clip_tx.clone(), shared.clone(), on_frame.clone());
        move |conn: &mut ClientConnector| {
            if want_clip { conn.attach_static_channel(Cliprdr::new(Box::new(WebClipboard { tx, shared: sh }))); }
            if want_audio { conn.attach_static_channel(Rdpsnd::new(Box::new(WebAudio::new(ch)))); }
            if let Some(r) = rdpdr { conn.attach_static_channel(r); }
        }
    };

    let cfg = build_config(&c, w, h, want_audio)?;
    let (res, framed) = match connect(cfg, &conn_host, conn_port, attach).await {
        Ok(x) => x,
        Err(e) => { if let Some(g) = gateway { g.close().await; } return Ok(json!({ "error": e })); }
    };
    let (dw, dh) = (res.desktop_size.width, res.desktop_size.height);
    let id = st.next("r");
    let (tx, rx) = mpsc::unbounded_channel();
    st.rdp.lock().unwrap().insert(id.clone(), tx);
    tokio::spawn(run_session(app, id.clone(), framed, res, rx, on_frame, gateway, clip_rx, want_clip.then_some(shared)));
    Ok(json!({ "id": id, "width": dw, "height": dh }))
}

fn button(b: u64) -> Option<MouseButton> { MouseButton::from_web_button(b as u8) }

/// Input events from the page: mm (move), md/mu (button down/up), wh (wheel), kd/ku (key), cad (Ctrl+Alt+Del).
#[tauri::command]
pub fn rdp_input(st: State<'_, AppState>, id: String, events: Vec<Value>) {
    let mut ops: Vec<Operation> = vec![];
    for e in &events {
        let n = |k: &str| e.get(k).and_then(Value::as_i64).unwrap_or(0);
        let key = |down: bool| {
            let sc = Scancode::from_u8(e.get("ext").and_then(Value::as_bool).unwrap_or(false), n("sc") as u8);
            if down { Operation::KeyPressed(sc) } else { Operation::KeyReleased(sc) }
        };
        match e.get("t").and_then(Value::as_str).unwrap_or("") {
            "mm" => ops.push(Operation::MouseMove(MousePosition { x: n("x").clamp(0, 65535) as u16, y: n("y").clamp(0, 65535) as u16 })),
            "md" => if let Some(b) = button(n("b") as u64) { ops.push(Operation::MouseButtonPressed(b)); },
            "mu" => if let Some(b) = button(n("b") as u64) { ops.push(Operation::MouseButtonReleased(b)); },
            "wh" => ops.push(Operation::WheelRotations(WheelRotations {
                is_vertical: e.get("vert").and_then(Value::as_bool).unwrap_or(true),
                rotation_units: n("v").clamp(-32768, 32767) as i16,
            })),
            "kd" => ops.push(key(true)),
            "ku" => ops.push(key(false)),
            "cad" => {
                let (ctrl, alt, del) = (Scancode::from_u8(false, 0x1D), Scancode::from_u8(false, 0x38), Scancode::from_u8(true, 0x53));
                ops.extend([Operation::KeyPressed(ctrl), Operation::KeyPressed(alt), Operation::KeyPressed(del),
                            Operation::KeyReleased(del), Operation::KeyReleased(alt), Operation::KeyReleased(ctrl)]);
            }
            _ => {}
        }
    }
    if ops.is_empty() { return; }
    if let Some(tx) = st.rdp.lock().unwrap().get(&id) { let _ = tx.send(Cmd::Input(ops)); }
}

#[tauri::command]
pub fn rdp_close(st: State<'_, AppState>, id: String) {
    let tx = st.rdp.lock().unwrap().remove(&id);
    if let Some(tx) = tx { let _ = tx.send(Cmd::Close); }
}