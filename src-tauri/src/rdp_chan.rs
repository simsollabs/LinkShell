// Extra RDP channels: clipboard text (shared with the operating system clipboard), sound playback
// (PCM sent to the page, played with Web Audio) and a shared folder (drive redirection).
use ironrdp_cliprdr::{
    backend::{ClipboardMessage, CliprdrBackend},
    pdu::{
        ClipboardFormat, ClipboardFormatId, ClipboardGeneralCapabilityFlags, FileContentsRequest, FileContentsResponse,
        FormatDataRequest, FormatDataResponse, LockDataId,
    },
};
use ironrdp_core::impl_as_any;
use ironrdp_rdpsnd::{
    client::RdpsndClientHandler,
    pdu::{AudioFormat, AudioFormatFlags, PitchPdu, VolumePdu, WaveFormat},
};
use std::{borrow::Cow, fmt, sync::{Arc, Mutex}};
use tauri::ipc::{Channel, InvokeResponseBody};
use tokio::sync::mpsc::UnboundedSender;

// ---------- clipboard ----------
/// Text shared between the session loop (which watches the OS clipboard) and the backend (which answers the server).
#[derive(Default)]
pub struct ClipShared {
    /// The local text the server may ask for.
    pub local: Mutex<String>,
    /// The last text written to the OS clipboard on the server's behalf, so it is not sent straight back.
    pub from_remote: Mutex<String>,
}

pub struct WebClipboard {
    pub tx: UnboundedSender<ClipboardMessage>,
    pub shared: Arc<ClipShared>,
}
impl fmt::Debug for WebClipboard { fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result { f.write_str("WebClipboard") } }
impl_as_any!(WebClipboard);

impl CliprdrBackend for WebClipboard {
    fn temporary_directory(&self) -> &str { "" }
    fn client_capabilities(&self) -> ClipboardGeneralCapabilityFlags { ClipboardGeneralCapabilityFlags::empty() } // text only
    fn on_ready(&mut self) {}
    fn on_request_format_list(&mut self) {
        let has = !self.shared.local.lock().unwrap().is_empty();
        let formats = if has { vec![ClipboardFormat::new(ClipboardFormatId::CF_UNICODETEXT)] } else { vec![] };
        let _ = self.tx.send(ClipboardMessage::SendInitiateCopy(formats));
    }
    fn on_process_negotiated_capabilities(&mut self, _capabilities: ClipboardGeneralCapabilityFlags) {}
    // The server copied something: ask for it if it is text.
    fn on_remote_copy(&mut self, available_formats: &[ClipboardFormat]) {
        if available_formats.iter().any(|f| f.id == ClipboardFormatId::CF_UNICODETEXT) {
            let _ = self.tx.send(ClipboardMessage::SendInitiatePaste(ClipboardFormatId::CF_UNICODETEXT));
        }
    }
    // The server pastes what we copied.
    fn on_format_data_request(&mut self, request: FormatDataRequest) {
        let text = self.shared.local.lock().unwrap().clone();
        let resp = if request.format == ClipboardFormatId::CF_UNICODETEXT && !text.is_empty() {
            FormatDataResponse::new_unicode_string(&text)
        } else { FormatDataResponse::new_error() };
        let _ = self.tx.send(ClipboardMessage::SendFormatData(resp));
    }
    // The text we asked for has arrived: put it on the OS clipboard.
    fn on_format_data_response(&mut self, response: FormatDataResponse<'_>) {
        if response.is_error() { return; }
        let Ok(text) = response.to_unicode_string() else { return };
        let text = text.trim_end_matches('\0').to_string();
        if text.is_empty() { return; }
        *self.shared.from_remote.lock().unwrap() = text.clone();
        if let Ok(mut cb) = arboard::Clipboard::new() { let _ = cb.set_text(text); }
    }
    fn on_file_contents_request(&mut self, _request: FileContentsRequest) {}
    fn on_file_contents_response(&mut self, _response: FileContentsResponse<'_>) {}
    fn on_lock(&mut self, _data_id: LockDataId) {}
    fn on_unlock(&mut self, _data_id: LockDataId) {}
}

// ---------- sound ----------
struct Ch(Channel<InvokeResponseBody>);
impl fmt::Debug for Ch { fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result { f.write_str("Channel") } }

/// Plays what the server sends: PCM goes to the page as [3][channels u8][rate u32 LE][s16le samples ...].
#[derive(Debug)]
pub struct WebAudio { ch: Ch, formats: Vec<AudioFormat> }

impl WebAudio {
    pub fn new(ch: Channel<InvokeResponseBody>) -> Self {
        let pcm = |rate: u32| AudioFormat {
            format: WaveFormat::PCM, n_channels: 2, n_samples_per_sec: rate, n_avg_bytes_per_sec: rate * 4,
            n_block_align: 4, bits_per_sample: 16, data: None,
        };
        Self { ch: Ch(ch), formats: vec![pcm(44100), pcm(48000), pcm(22050)] }
    }
}

impl RdpsndClientHandler for WebAudio {
    fn get_flags(&self) -> AudioFormatFlags { AudioFormatFlags::ALIVE }
    fn get_formats(&self) -> &[AudioFormat] { &self.formats }
    fn wave(&mut self, format: &AudioFormat, _ts: u32, data: Cow<'_, [u8]>) {
        if format.format != WaveFormat::PCM || format.bits_per_sample != 16 || format.n_channels == 0 { return; }
        let mut m = Vec::with_capacity(6 + data.len());
        m.push(3u8);
        m.push(format.n_channels as u8);
        m.extend_from_slice(&format.n_samples_per_sec.to_le_bytes());
        m.extend_from_slice(&data);
        let _ = self.ch.0.send(InvokeResponseBody::Raw(m));
    }
    fn set_volume(&mut self, _volume: VolumePdu) {}
    fn set_pitch(&mut self, _pitch: PitchPdu) {}
    fn close(&mut self) {}
}

// ---------- shared folder ----------
/// One folder shown to the server as a drive named after the folder.
pub fn shared_folder(path: &str, read_only: bool) -> Result<ironrdp_rdpdr::Rdpdr, String> {
    let name = std::path::Path::new(path).file_name().map(|n| n.to_string_lossy().into_owned()).filter(|n| !n.is_empty()).unwrap_or_else(|| "LinkShell".into());
    #[cfg(windows)]
    {
        use ironrdp_rdpdr_native::{RedirectedDrive, WindowsRdpdrBackendFactory};
        let drive = RedirectedDrive::new(1, name, path, read_only).map_err(|e| format!("Cannot share that folder: {e}"))?;
        let factory = WindowsRdpdrBackendFactory::new(drive);
        Ok(ironrdp_rdpdr::Rdpdr::new(Box::new(factory.build()), "linkshell".to_string()).with_drives(Some(factory.initial_drives())))
    }
    #[cfg(unix)]
    {
        let _ = read_only; // the Linux/macOS backend has no read-only switch
        if !std::path::Path::new(path).is_dir() { return Err("Cannot share that folder: it does not exist.".into()); }
        let backend = ironrdp_rdpdr_native::backend::NixRdpdrBackend::new(path.to_string());
        Ok(ironrdp_rdpdr::Rdpdr::new(Box::new(backend), "linkshell".to_string()).with_drives(Some(vec![(1, name)])))
    }
}
