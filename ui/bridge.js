// Replaces preload.js. Exposes the same `window.hub` API on top of Tauri, so app.js keeps working.
// Commands are Rust functions in src-tauri/src; events come from app.emit(). Loaded before app.js.
(() => {
  const T = window.__TAURI__;
  const call = (cmd, args) => T.core.invoke(cmd, args);
  const on = name => cb => { T.event.listen(name, e => cb(...(Array.isArray(e.payload) ? e.payload : [e.payload]))); };
  const bytes = b64 => Uint8Array.from(atob(b64), c => c.charCodeAt(0));
  const none = () => {};

  window.hub = {
    info: () => call('app_info'),
    load: () => call('store_load'),
    webActualUrl: id => call('web_url', { id }),
    siteLogin: (action, origin, scope, username, password) => call('site_login', { action, origin, scope, username, password }),
    save: data => call('store_save', { data }),
    exportData: data => call('store_export', { data }),
    connectionExport: (data, format, pretty, master) => call('connection_export', { data, format, pretty, master: master || null }),
    importData: () => call('store_import'),
    backupDirs: () => call('backup_dirs'),
    backupSave: (name, dataB64, dir) => call('backup_save', { name, dataB64, dir: dir || null }),
    backupOpen: () => call('backup_open'),
    backupReveal: path => call('backup_reveal', { path }),
    pickFile: () => call('pick_file'),
    pickFolder: start => call('pick_folder', { start: start || null }),
    pickProgram: () => call('pick_program'),
    openExternal: url => call('shell_open', { url }),
    pathFor: () => '', // files dropped on the window arrive as the 'hub-drop' DOM event instead (see below)

    termOpen: c => call('term_open', { c }),
    write: (id, d) => { call('sess_write', { id, data: d }).catch(none); },
    resize: (id, cols, rows) => { call('sess_resize', { id, cols, rows }).catch(none); },
    close: id => { call('sess_close', { id }).catch(none); },
    onData: cb => on('sess:data')((id, b64) => cb(id, bytes(b64))),
    onExit: on('sess:exit'),
    onPrompt: on('ssh:prompt'),
    promptReply: (id, answers) => { call('ssh_prompt_reply', { id, answers }).catch(none); },

    sessLog: (id, enable, o = {}) => call('sess_log', { id, enable, o }),
    logsOpen: dir => call('logs_open', { dir: dir || null }),
    logsShow: file => call('logs_show', { file }),

    importPutty: () => call('import_putty'),
    importMremote: (file, master) => call('import_mremote', { file: file || null, master: master || null }),
    importMoba: file => call('import_moba', { file: file || null }),

    netProbe: targets => call('net_probe', { targets }),
    portscan: (host, spec, timeout) => call('tool_portscan', { host, spec, timeout: timeout || 800 }),
    keygen: o => call('tool_keygen', { o }),

    historySave: (key, rec) => call('history_save', { key, rec }),
    historyLoad: key => call('history_load', { key }),
    historyClear: key => call('history_clear', { key: key || null }),
    // The window may close right after this; Rust waits a moment before it does (see on_window_event).
    historySaveSync: items => { call('history_save_sync', { items }).catch(none); return true; },

    serialList: () => call('serial_list'),
    wslList: () => call('wsl_list'),
    extOpen: c => call('ext_open', { c }),
    vncOpen: c => call('vnc_open', { c }),
    vncClose: id => call('vnc_close', { id }),

    // Phase 2: tunnels, SFTP/FTP/S3, edit-remote, SSH cwd, web-via-SSH.
    sshCwd: id => call('ssh_cwd', { id }),
    webTunnel: (id, host, port) => call('ssh_web_tunnel', { id, host, port }),
    tunnelStart: c => call('tunnel_start', { c }),
    tunnelStop: id => call('tunnel_stop', { id }),
    tunnelRunning: () => call('tunnel_running'),
    onTunnelStopped: on('tunnel:stopped'),
    filesOpen: c => call('files_open', { c }),
    filesList: (id, dir) => call('files_list', { id, dir: dir || null }),
    filesGet: (id, remote, name) => call('files_get', { id, remote, name }),
    filesPick: () => call('files_pick'),
    filesPut: (id, dir, paths, onProgress) => {
      const channel = new T.core.Channel();
      channel.onmessage = onProgress;
      return call('files_put', { id, dir, paths, onProgress: channel });
    },
    filesMkdir: (id, dir, name) => call('files_mkdir', { id, dir, name }),
    filesRm: (id, path, isDir) => call('files_rm', { id, path, isDir: !!isDir }),
    filesMv: (id, path, newName) => call('files_mv', { id, path, newName }),
    filesEdit: (id, remote, name, editor) => call('files_edit', { id, remote, name, editor: editor || null }),
    onFilesEdited: on('files:edited'),

    // Web tabs are native child webviews (see webview() below). HTTP sign-in and certificate prompts
    // are handled by the system webview itself; page keyboard shortcuts only work from the address bar.
    // Embedded RDP: frames arrive on a channel as raw bytes (see src-tauri/src/rdp.rs).
    rdpOpen: (c, onFrame, width, height) => { const ch = new T.core.Channel(); ch.onmessage = onFrame; return call('rdp_open', { c, onFrame: ch, width, height }); },
    rdpInput: (id, events) => { call('rdp_input', { id, events }).catch(none); },
    rdpClose: id => { call('rdp_close', { id }).catch(none); },
    onWebOpen: on('web:open'), onWebKey: none, onWebLogin: none, loginReply: none,
    onWebViaClosed: on('web:viaClosed'),
    webViaSession: (sid, partition) => call('web_via_session', { sid, partition }),
    webViaConnection: (run, partition) => call('web_via_connection', { run, partition }),
    webViaRelease: partition => { call('web_via_release', { partition }).catch(none); }
  };

  // ---------- web tabs ----------
  // hub.webview() returns a placeholder <div> that behaves like Electron's <webview> (same methods and
  // events) so app.js is unchanged. A native child webview is laid over the placeholder's box; one
  // timer keeps position, size and visibility in sync. Native webviews paint above HTML, so they are
  // hidden while a menu or dialog is open, or when the tab's pane is hidden.
  
  // ---------- downloads ----------
  // A button in the top bar (shown once something has been downloaded) opens a list with progress and
  // the save location. Rust (downloads.rs) does the work and sends "web:download" events.
  const dls = new Map();
  const dlFmt = n => n < 1024 ? `${n} B` : n < 1048576 ? `${(n / 1024).toFixed(0)} KB` : n < 1073741824 ? `${(n / 1048576).toFixed(1)} MB` : `${(n / 1073741824).toFixed(2)} GB`;
  let dlBtn = null, dlPanel = null, dlList = null, dlToastEl = null, dlToastTimer = 0;
  const dlEl = (tag, props = {}, ...kids) => {
    const e = document.createElement(tag);
    for (const [k, v] of Object.entries(props)) {
      if (k === 'class') e.className = v;
      else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
      else if (v !== false && v != null) e.setAttribute(k, v === true ? '' : v);
    }
    e.append(...kids.filter(k => k != null));
    return e;
  };
  const dlStyle = document.createElement('style');
  dlStyle.textContent = `
#dlbtn{display:none;align-items:center;gap:6px;height:32px;padding:0 10px;border-radius:8px;border:1px solid var(--line,#2a3350);background:var(--panel,#10172a);color:var(--text,#dfe6f5);cursor:pointer;font:inherit;font-size:12px;flex:none;white-space:nowrap}
#dlbtn.show{display:inline-flex} #dlbtn.busy{border-color:var(--accent,#22d3ee);color:var(--accent,#22d3ee)}
#dlpanel{position:fixed;top:56px;right:12px;width:390px;max-height:72vh;overflow:auto;z-index:60;display:none;background:var(--panel,#10172a);border:1px solid var(--line,#2a3350);border-radius:10px;box-shadow:0 12px 32px rgba(0,0,0,.5);padding:10px;color:var(--text,#dfe6f5);font-size:12px}
#dlpanel.open{display:block}
#dlpanel .dlhead{display:flex;align-items:center;gap:8px;margin-bottom:8px} #dlpanel .dlhead b{flex:1;font-size:13px}
#dlpanel .dlset{display:flex;flex-direction:column;gap:6px;padding:8px;border:1px solid var(--line,#2a3350);border-radius:8px;margin-bottom:8px}
#dlpanel .dlrow{display:flex;gap:6px} #dlpanel select,#dlpanel input{flex:1;min-width:0;background:var(--bg,#0b1020);color:inherit;border:1px solid var(--line,#2a3350);border-radius:6px;padding:5px 6px;font:inherit}
#dlpanel .dlitem{padding:8px;border-radius:8px;background:color-mix(in srgb,var(--text,#fff) 6%,transparent);margin-bottom:6px}
#dlpanel .n{font-weight:600;word-break:break-all} #dlpanel .s{color:var(--mute,#8b95ad);margin-top:2px;word-break:break-all}
#dlpanel .dlbar{height:4px;border-radius:2px;background:color-mix(in srgb,var(--text,#fff) 14%,transparent);overflow:hidden;margin-top:6px}
#dlpanel .dlbar i{display:block;height:100%;width:35%;background:var(--accent,#22d3ee);border-radius:2px;animation:dlslide 1.1s ease-in-out infinite}
@keyframes dlslide{0%{margin-left:-35%}100%{margin-left:100%}}
#dlpanel .dlact{display:flex;gap:6px;margin-top:6px}
#dlpanel .dlb{border:1px solid var(--line,#2a3350);background:transparent;color:inherit;border-radius:6px;padding:4px 9px;cursor:pointer;font:inherit}
#dlpanel .dlb:hover{border-color:var(--accent,#22d3ee)}
#dltoast{position:fixed;top:58px;right:12px;z-index:61;max-width:340px;padding:8px 12px;border-radius:8px;background:var(--panel,#10172a);border:1px solid var(--accent,#22d3ee);color:var(--text,#dfe6f5);font-size:12px;display:none}
#dltoast.show{display:block}`;
  document.head.append(dlStyle);

  const dlToast = text => {
    if (!dlToastEl) return;
    dlToastEl.textContent = text; dlToastEl.classList.add('show');
    clearTimeout(dlToastTimer); dlToastTimer = setTimeout(() => dlToastEl.classList.remove('show'), 4000);
  };
  const dlItem = d => {
    const line = d.state === 'busy' ? `${dlFmt(d.bytes || 0)}${d.speed ? ` · ${dlFmt(d.speed)}/s` : ''}`
      : d.state === 'choose' ? 'Choose where to save it…'
      : d.state === 'done' ? `Saved · ${dlFmt(d.bytes || 0)} · ${d.path}`
      : d.state === 'canceled' ? 'Canceled, not saved' : `Failed${d.error ? ': ' + d.error : ''}`;
    return dlEl('div', { class: 'dlitem' },
      dlEl('div', { class: 'n' }, d.name || 'download'),
      dlEl('div', { class: 's' }, line),
      d.state === 'busy' ? dlEl('div', { class: 'dlbar' }, dlEl('i')) : null,
      d.state === 'done' ? dlEl('div', { class: 'dlact' },
        dlEl('button', { class: 'dlb', onclick: () => call('dl_open', { path: d.path, reveal: false }).catch(none) }, 'Open'),
        dlEl('button', { class: 'dlb', onclick: () => call('dl_open', { path: d.path, reveal: true }).catch(none) }, 'Show in folder')) : null);
  };
  const dlRender = () => {
    if (!dlBtn) return;
    const list = [...dls.values()].reverse();
    const busy = list.filter(d => d.state === 'busy' || d.state === 'choose').length;
    dlBtn.classList.toggle('show', list.length > 0);
    dlBtn.classList.toggle('busy', busy > 0);
    dlBtn.textContent = busy ? `⬇ ${busy} downloading` : `⬇ Downloads (${list.length})`;
    if (dlList && dlPanel.classList.contains('open')) {
      dlList.replaceChildren(...(list.length ? list.map(dlItem) : [dlEl('div', { class: 's' }, 'No downloads yet.')]));
    }
  };
  const dlClose = () => dlPanel?.classList.remove('open');
  const dlOpen = async () => {
    const cfg = await call('dl_get').catch(() => ({ mode: 'default', dir: '', defaultDir: '' }));
    const sel = dlEl('select', {}, dlEl('option', { value: 'default' }, 'Downloads folder'), dlEl('option', { value: 'folder' }, 'A folder I choose'), dlEl('option', { value: 'ask' }, 'Ask where to save each time'));
    sel.value = cfg.mode;
    const where = dlEl('input', { type: 'text', readonly: true });
    const show = () => { where.value = sel.value === 'folder' ? cfg.dir || '' : sel.value === 'ask' ? 'A save dialog opens when each download finishes' : cfg.defaultDir || ''; };
    const save = () => call('dl_set', { mode: sel.value, dir: cfg.dir || '' }).catch(none);
    const pick = async () => {
      const p = await window.hub.pickFolder(cfg.dir || cfg.defaultDir || '');
      if (p) { cfg.dir = p; sel.value = 'folder'; show(); save(); }
      else if (sel.value === 'folder' && !cfg.dir) { sel.value = 'default'; show(); }
    };
    sel.onchange = () => { if (sel.value === 'folder' && !cfg.dir) pick(); else { show(); save(); } };
    show();
    dlList = dlEl('div');
    dlPanel.replaceChildren(
      dlEl('div', { class: 'dlhead' }, dlEl('b', {}, 'Downloads'),
        dlEl('button', { class: 'dlb', onclick: () => { for (const [id, d] of dls) if (d.state !== 'busy' && d.state !== 'choose') dls.delete(id); dlRender(); } }, 'Clear finished')),
      dlEl('div', { class: 'dlset' }, dlEl('div', {}, 'Save downloads to'),
        dlEl('div', { class: 'dlrow' }, sel, dlEl('button', { class: 'dlb', onclick: pick }, 'Choose folder…')), where),
      dlList);
    dlPanel.classList.add('open');
    dlRender();
  };
  const dlEnsure = () => {
    if (dlBtn) return;
    dlBtn = dlEl('button', { id: 'dlbtn', title: 'Downloads', onclick: e => { e.stopPropagation(); dlPanel.classList.contains('open') ? dlClose() : dlOpen(); } });
    const q = document.getElementById('quick');
    if (q) q.after(dlBtn); else document.body.append(dlBtn);
    dlPanel = dlEl('div', { id: 'dlpanel' }); dlToastEl = dlEl('div', { id: 'dltoast' });
    document.body.append(dlPanel, dlToastEl);
    document.addEventListener('mousedown', e => { if (dlPanel.classList.contains('open') && !dlPanel.contains(e.target) && !dlBtn.contains(e.target)) dlClose(); });
    window.addEventListener('keydown', e => { if (e.key === 'Escape') dlClose(); });
  };
  T.event.listen('web:download', e => {
    const p = e.payload; dlEnsure();
    let d = dls.get(p.id);
    if (p.kind === 'start') { d = { id: p.id, name: p.name, url: p.url, state: 'busy', bytes: 0, speed: 0 }; dls.set(p.id, d); dlToast(`Downloading ${p.name}…`); }
    if (!d) return;
    if (p.kind === 'progress') { d.bytes = p.bytes; d.speed = p.speed; }
    else if (p.kind === 'choose') { d.state = 'choose'; d.name = p.name || d.name; dlToast(`${d.name} is ready. Choose where to save it.`); }
    else if (p.kind === 'done') { d.state = 'done'; d.path = p.path; d.bytes = p.bytes; dlToast(`Saved ${d.name}`); }
    else if (p.kind === 'failed') { d.state = 'failed'; d.error = p.error; dlToast(`Download failed: ${d.name}`); }
    else if (p.kind === 'canceled') d.state = 'canceled';
    dlRender();
  });
  window.__WEB_TABS__ = true;
  window.__RDP_EMBED__ = true;
  const webs = new Map();
  let wseq = 0;
  T.event.listen('web:event', e => webs.get(e.payload.id)?._ev(e.payload));
  const overlay = () => {
    const m = document.getElementById('menu');
    const side = document.getElementById('panel');
    const peeking = document.body.classList.contains('side-mini') && side && (side.classList.contains('peek') || side.matches(':hover'));
    return !!document.querySelector('dialog[open], #palette') || document.body.classList.contains('resizing-sidebar') || !!(m && !m.hidden) || !!peeking || !!document.querySelector('#dlpanel.open');
  };
  setInterval(() => { for (const w of webs.values()) w._sync(); }, 100);

  hub.webview = ({ src, partition }) => {
    const el = document.createElement('div');
    el.className = 'wvhost';
    const id = 'w' + (++wseq) + Date.now().toString(36);
    let url = src || 'about:blank', created = false, creating = false, domReady = false, key = '';
    // What the tab is meant to show. A page that can't be loaded leaves the system webview on a blank or
    // error page, so the real address is kept here for the address bar, Reload and the error screen.
    const bad = u => !u || /^(about:|edge:|chrome-error:|data:text\/html,chromewebdata)/i.test(u);
    let target = bad(url) ? '' : url, failed = false, timer = 0;
    const fire = (type, props) => el.dispatchEvent(Object.assign(new Event(type), props));
    const nav = (act, arg) => created ? call('web_nav', { id, act, arg: arg ?? null }).catch(none) : Promise.resolve();
    const clearTimer = () => { clearTimeout(timer); timer = 0; };
    const fail = (code, desc) => { clearTimer(); failed = true; fire('did-fail-load', { isMainFrame: true, errorCode: code, validatedURL: target, errorDescription: desc }); fire('did-stop-loading'); };
    // Show progress the moment a load is requested (the native events can come late or not at all) and give up
    // if nothing answers, so the spinner and the Stop button never get stuck.
    const begin = () => { failed = false; clearTimer(); fire('did-start-loading'); timer = setTimeout(() => fail(-118, 'ERR_TIMED_OUT'), 45000); };

    el._ev = p => {
      if (p.kind === 'started') {
        if (!bad(p.url)) target = p.url;
        failed = false; clearTimer(); fire('did-start-loading');
        timer = setTimeout(() => fail(-118, 'ERR_TIMED_OUT'), 45000);
        fire('did-start-navigation', { isMainFrame: true, isInPlace: false, url: p.url });
      }
      else if (p.kind === 'finished') {
        clearTimer();
        if (!domReady) { domReady = true; fire('dom-ready'); }
        // Finished on a blank/error page while a real address was requested: the page was not found.
        if (bad(p.url) && target && !bad(target)) { url = target; fail(-2, 'The page could not be loaded'); return; }
        url = p.url; target = p.url; failed = false;
        fire('did-navigate', { url: p.url }); fire('did-stop-loading');
      }
      else if (p.kind === 'nav') { if (!bad(p.url)) { url = p.url; target = p.url; } }
      else if (p.kind === 'title') fire('page-title-updated', { title: p.title });
    };
    /* loading bar wrapper */
    // The loading bar starts with any navigation and ends when the page finishes, or after a timeout
    // (in-page navigations and downloads never report "finished").
    let loadingNow = false, loadTimer = 0;
    const stopLoad = () => { clearTimeout(loadTimer); if (loadingNow) { loadingNow = false; fire('did-stop-loading'); } };
    const startLoad = ms => { if (!loadingNow) { loadingNow = true; fire('did-start-loading'); } clearTimeout(loadTimer); loadTimer = setTimeout(stopLoad, ms || 20000); };
    const baseEv = el._ev;
    el._ev = p => {
      baseEv(p);
      if (p.kind === 'started') { loadingNow = true; clearTimeout(loadTimer); loadTimer = setTimeout(stopLoad, 20000); }
      else if (p.kind === 'finished') { clearTimeout(loadTimer); loadingNow = false; }
      else if (p.kind === 'nav') startLoad(15000);
    };
    el._sync = async () => {
      if (!el.isConnected) { // the tab was closed
        webs.delete(id); if (created || creating) call('web_close', { id }).catch(none); return;
      }
      const r = el.getBoundingClientRect();
      const shown = r.width > 4 && r.height > 4 && !overlay() && !el.parentElement?.querySelector('.werr:not([hidden])');
      if (!created) {
        if (creating || r.width <= 4 || r.height <= 4) return;
        creating = true;
        const res = await call('web_create', { id, url, partition: partition || null, x: r.x, y: r.y, w: r.width, h: r.height }).catch(e => ({ error: String(e) }));
        creating = false;
        if (res.error) { webs.delete(id); fire('did-fail-load', { isMainFrame: true, errorCode: -2, validatedURL: url, errorDescription: res.error }); return; }
        created = true; key = ''; if (target) begin(); return;
      }
      const k = [r.x, r.y, r.width, r.height, shown].join();
      if (k === key) return;
      key = k;
      call('web_bounds', { id, x: r.x, y: r.y, w: r.width, h: r.height, visible: shown }).catch(none);
    };
    Object.assign(el, {
      loadURL: u => { url = u; if (!bad(u)) target = u; if (created) { begin(); nav('load', u); } return Promise.resolve(); },
      goBack: () => { startLoad(2500); return nav('back'); }, goForward: () => { startLoad(2500); return nav('forward'); },
      canGoBack: () => true, canGoForward: () => true, // the system webview doesn't report history
      // after a failed load, Reload goes back to the requested address instead of reloading the blank page
      reload: () => { const again = (failed || bad(url)) && target; begin(); return again ? nav('load', target) : nav('reload'); },
      reloadIgnoringCache: () => el.reload(),
      stop: () => { clearTimer(); fire('did-stop-loading'); return nav('stop'); },
      getURL: () => target || url, focus: () => nav('focus'),
      findInPage: (q, o = {}) => nav('find', q + '\u0001' + (o.forward === false ? 'back' : 'fwd')),
      stopFindInPage: () => nav('findclear'),
      setZoomLevel: z => nav('zoom', String(Math.pow(1.2, z))),
      getWebContentsId: () => id, isDevToolsOpened: () => false, openDevTools: none, closeDevTools: none
    });
    Object.defineProperty(el, 'src', { get: () => url, set: u => el.loadURL(u) });
    // toolbar and address-bar navigation start the bar at once
    for (const name of ['loadURL', 'reload', 'reloadIgnoringCache']) { const f = el[name]; if (f) el[name] = (...a) => { startLoad(); return f(...a); }; }
    { const f = el.stop; if (f) el.stop = (...a) => { stopLoad(); return f(...a); }; }
    webs.set(id, el);
    return el;
  };

  // Rust asks the page to save terminal history right before the window closes.
  T.event.listen('app:closing', () => window.dispatchEvent(new Event('beforeunload')));

  // Files dropped on the window carry real paths in Tauri (HTML5 File objects don't). Hand them to the
  // UI as a DOM event with the drop position; the SFTP panel uses it for uploads.
  T.event.listen('tauri://drag-drop', e => {
    const { paths, position } = e.payload || {};
    const r = window.devicePixelRatio || 1;
    const x = (position?.x || 0) / r, y = (position?.y || 0) / r;
    // Upload to the file panel under the pointer.
    const fb = document.elementFromPoint(x, y)?.closest('.fb');
    if (fb && fb.upload) fb.upload(paths || []);
    window.dispatchEvent(new CustomEvent('hub-drop', { detail: { paths: paths || [], x, y } }));
  });
})();
