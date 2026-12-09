import { $, h, uid, toast, ctx, ico, ask, confirmBox, pwField } from './util.js';
// Reloading the page would drop every open session, so the browser's reload keys and its own
// right-click menu (Back, Refresh, Save as...) are turned off. Menus of the app itself still work.
window.addEventListener('keydown', e => { const k = (e.key || '').toLowerCase(); if (e.key === 'F5' || (e.ctrlKey && k === 'r')) e.preventDefault(); });
document.addEventListener('contextmenu', e => { if (!e.defaultPrevented && !e.target.closest?.('input, textarea')) e.preventDefault(); });
window.addEventListener('beforeunload', e => { if (document.querySelector('.tab')) { e.preventDefault(); e.returnValue = ''; } });


// ---------- constants ----------
const PRESETS = [['#e5484d', 'Red'], ['#f5a524', 'Orange'], ['#30a46c', 'Green'], ['#3e9bff', 'Blue'],
  ['#8e6bf0', 'Purple'], ['#12a594', 'Teal'], ['#e93d82', 'Pink'], ['#8b8d98', 'Gray']];
const TYPES = {
  ssh: { label: 'SSH', badge: 'SSH', port: 22 }, telnet: { label: 'Telnet', badge: 'TEL', port: 23 },
  serial: { label: 'Serial', badge: 'COM' }, rdp: { label: 'RDP', badge: 'RDP', port: 3389 },
  vnc: { label: 'VNC', badge: 'VNC', port: 5900 }, xdmcp: { label: 'XDMCP', badge: 'XDM' },
  mosh: { label: 'Mosh', badge: 'MSH', port: 22 }, rsh: { label: 'RSH', badge: 'RSH' },
  wsl: { label: 'WSL', badge: 'WSL' }, shell: { label: 'Local shell', badge: 'CLI' }, web: { label: 'Web page', badge: 'WEB' },
  sftp: { label: 'SFTP', badge: 'SFTP', port: 22 }, ftp: { label: 'FTP', badge: 'FTP', port: 21 }, s3: { label: 'S3 storage', short: 'S3', badge: 'S3' }
};
const TERM_TYPES = ['ssh', 'telnet', 'serial', 'mosh', 'rsh', 'wsl', 'shell'];
const FILE_TYPES = ['sftp', 'ftp', 's3'];
const GRAY = '#5b6478';
const mk = (bg, fg, cur, [k, r, g, y, b, m, c, w], sel = '#ffffff33', extra = {}) => ({
  background: bg, foreground: fg, cursor: cur, selectionBackground: sel,
  black: k, red: r, green: g, yellow: y, blue: b, magenta: m, cyan: c, white: w,
  brightBlack: '#6b7280', brightRed: r, brightGreen: g, brightYellow: y, brightBlue: b, brightMagenta: m, brightCyan: c, brightWhite: '#ffffff', ...extra
});
const SCHEMES = {
  'Graphite': mk('#1b1e26', '#d8dee9', '#8c9cff', ['#3b4252', '#e06c75', '#a3be8c', '#ebcb8b', '#81a1c1', '#b48ead', '#88c0d0', '#e5e9f0'], '#8c9cff40'),
  'Midnight': mk('#070b15', '#c9d6ea', '#22d3ee', ['#1e2a47', '#f87171', '#34d399', '#fbbf24', '#60a5fa', '#c084fc', '#22d3ee', '#e6edf7'], '#22d3ee38'),
  'Paper': mk('#fffdf8', '#383a42', '#c2553a', ['#383a42', '#c43a2b', '#3f8a3c', '#a86f00', '#3a67c8', '#9a3aa0', '#0b7e93', '#8b8576'], '#c2553a2e',
    { brightBlack: '#8b8576', brightWhite: '#4a4740' }),
  'High contrast': mk('#000000', '#ffffff', '#ffd400', ['#000000', '#ff6b6b', '#3dff7a', '#ffd400', '#5cc8ff', '#ff8cff', '#5cffff', '#ffffff'], '#ffd40066',
    { brightBlack: '#b0b0b0', cursorAccent: '#000000' }),
  'Nord': mk('#2e3440', '#d8dee9', '#d8dee9', ['#3b4252', '#bf616a', '#a3be8c', '#ebcb8b', '#81a1c1', '#b48ead', '#88c0d0', '#e5e9f0']),
  'Dracula': mk('#282a36', '#f8f8f2', '#f8f8f2', ['#21222c', '#ff5555', '#50fa7b', '#f1fa8c', '#bd93f9', '#ff79c6', '#8be9fd', '#f8f8f2']),
  'Solarized Dark': mk('#002b36', '#93a1a1', '#93a1a1', ['#073642', '#dc322f', '#859900', '#b58900', '#268bd2', '#d33682', '#2aa198', '#eee8d5']),
  'Gruvbox': mk('#282828', '#ebdbb2', '#ebdbb2', ['#3c3836', '#fb4934', '#b8bb26', '#fabd2f', '#83a598', '#d3869b', '#8ec07c', '#ebdbb2']),
  'Monokai': mk('#272822', '#f8f8f2', '#f8f8f0', ['#3e3d32', '#f92672', '#a6e22e', '#e6db74', '#66d9ef', '#ae81ff', '#a1efe4', '#f8f8f2']),
  'Tomorrow Night': mk('#1d1f21', '#c5c8c6', '#c5c8c6', ['#282a2e', '#cc6666', '#b5bd68', '#f0c674', '#81a2be', '#b294bb', '#8abeb7', '#c5c8c6']),
  'One Light': mk('#fafafa', '#383a42', '#526fff', ['#383a42', '#e45649', '#50a14f', '#c18401', '#4078f2', '#a626a4', '#0184bc', '#a0a1a7'], '#00000022')
};
// App themes (palettes live in style.css under body[data-theme]). Each one comes with a
// matching terminal scheme; pv = preview colors: bg, panel, accent, terminal, green, text.
const THEMES = {
  graphite: { label: 'Graphite', note: 'Neutral dark, the default', scheme: 'Graphite', pv: ['#121317', '#181a1f', '#8c9cff', '#1b1e26', '#a3be8c', '#d8dee9'] },
  midnight: { label: 'Midnight ops', note: 'Deep navy, tighter spacing', scheme: 'Midnight', pv: ['#0a0f1c', '#0f1629', '#22d3ee', '#070b15', '#34d399', '#c9d6ea'] },
  paper: { label: 'Paper', note: 'Warm light, for daytime', scheme: 'Paper', light: true, pv: ['#f4f1ea', '#fbf9f4', '#c2553a', '#fffdf8', '#3f8a3c', '#383a42'] },
  frost: { label: 'Nord frost', note: 'Calm blue-gray', scheme: 'Nord', pv: ['#2e3440', '#3b4252', '#88c0d0', '#2e3440', '#a3be8c', '#d8dee9'] },
  gruvbox: { label: 'Gruvbox', note: 'Retro warm mono, dense list', scheme: 'Gruvbox', pv: ['#282828', '#32302f', '#fabd2f', '#282828', '#b8bb26', '#ebdbb2'] },
  contrast: { label: 'High contrast', note: 'Larger text, bold outlines', scheme: 'High contrast', pv: ['#000000', '#000000', '#ffd400', '#000000', '#3dff7a', '#ffffff'] }
};

// ---------- state ----------
let data = {
  connections: [], folders: {}, snippets: [],
  settings: { scheme: 'Gruvbox', colorCoding: true, tabColors: true, treeColors: true, termTint: true, fontSize: 14, uiTheme: 'gruvbox', sideMini: false,
    logAll: false, logTs: true, logDir: '', editor: '', followFolder: true, keepHistory: true, reachLights: true }
};
let tabs = [], active = null, splitMode = false, panelName = 'sessions', IS_WIN = true, INFO = { shells: [], winBuild: 0 };
let dlgQ = Promise.resolve(); // prompts that arrive from the main process are shown one at a time
const runningT = new Set();
const pending = {};
const persist = () => hub.save(data);
const connColor = c => c.color || data.folders[c.folder]?.color || GRAY;
const badge = c => TYPES[c.type]?.badge || 'SSH';
const tag = c => h('span', { class: 'tile', style: `--tc:${connColor(c)}` }, badge(c));
const where = c => {
  switch (c.type) {
    case 'web': return c.url || '';
    case 'serial': return c.serialPort || 'No port chosen';
    case 'wsl': return c.distro || 'Default distribution';
    case 'shell': return 'This computer';
    case 's3': return (c.bucket ? 's3://' + c.bucket : 'All buckets') + (c.endpoint ? ' · ' + c.endpoint.replace(/^https?:\/\//, '') : '');
    default: return (c.username ? c.username + '@' : '') + (c.host || '') + (c.port && c.port !== TYPES[c.type]?.port ? ':' + c.port : '');
  }
};
const withGw = (c, depth = 0) => {
  if (!c.gatewayId || depth > 3) return c;
  const g = data.connections.find(x => x.id === c.gatewayId);
  return g ? { ...c, gateway: withGw(g, depth + 1) } : c;
};
// Local shells this machine has (PowerShell 7 and Git Bash only when installed).
const shellList = () => IS_WIN ? (INFO.shells?.length ? INFO.shells : [['powershell', 'Windows PowerShell'], ['cmd', 'Command Prompt']]) : [['default', 'Terminal']];
const shellConn = key => { const l = shellList(), [k, label] = l.find(s => s[0] === key) || l[0]; return { type: 'shell', name: label, shell: k }; };
const fmtSize = n => n < 1024 ? `${n} B` : n < 1048576 ? `${(n / 1024).toFixed(1)} KB` : n < 1073741824 ? `${(n / 1048576).toFixed(1)} MB` : `${(n / 1073741824).toFixed(1)} GB`;
const openDlg = (node, cls = '') => { const d = $('#dlg'); d.className = cls; d.replaceChildren(node); d.showModal(); return d; };
const fit = t => { try { if (t.term && t.el.offsetParent) t.fit.fit(); } catch {} };
const fitAll = () => requestAnimationFrame(() => tabs.forEach(fit));

function applySettings() {
  const s = data.settings, b = document.body.classList, ui = THEMES[s.uiTheme] || THEMES.graphite;
  document.body.dataset.theme = THEMES[s.uiTheme] ? s.uiTheme : 'graphite';
  b.toggle('no-color', !s.colorCoding);
  b.toggle('no-tabcolors', !s.tabColors);
  b.toggle('no-treecolors', !s.treeColors);
  b.toggle('no-tint', !s.termTint);
  b.toggle('side-mini', !!s.sideMini);
  document.body.dataset.panel = panelName;
  const sb = $('#sideToggle');
  if (sb) { sb.replaceChildren(ico(s.sideMini ? 'chevron' : 'back', 16)); sb.title = s.sideMini ? 'Keep the connection list open' : 'Collapse the connection list (hover to peek)'; }
  const th = SCHEMES[s.scheme] || SCHEMES.Nord;
  document.documentElement.style.setProperty('--term-bg', th.background);
  tabs.forEach(t => { if (t.term) { t.term.options.theme = th; t.term.options.fontSize = Number(s.fontSize) || 14; fit(t); } });
  $('#stCol').textContent = s.colorCoding ? 'Color coding on' : 'Color coding off';
  $('#stCol').classList.toggle('on', s.colorCoding);
  $('#stTheme').replaceChildren(ico(ui.light ? 'sun' : 'moon', 14), h('span', {}, ui.label));
  $('#stTheme').title = 'Change theme';
}
// Switching app theme also switches to its matching terminal colors (changeable in Settings).
function setTheme(key) {
  const s = data.settings;
  s.uiTheme = key; s.scheme = THEMES[key].scheme;
  applySettings(); persist();
}
// The collapsed list opens over the terminal while the pointer is on it or the search box has focus.
// After clicking the collapse arrow the pointer is still on the list, so peeking stays off until
// the pointer leaves it once.
let peekHover = false, peekHold = false;
function updatePeek() { $('#panel').classList.toggle('peek', (peekHover && !peekHold) || document.activeElement === $('#search')); }
function initPeek() {
  const p = $('#panel');
  p.addEventListener('mouseenter', () => { peekHover = true; updatePeek(); });
  p.addEventListener('mouseleave', () => { peekHover = false; peekHold = false; updatePeek(); });
  $('#search').addEventListener('focus', updatePeek);
  $('#search').addEventListener('blur', updatePeek);
}
function toggleSide() {
  data.settings.sideMini = !data.settings.sideMini;
  document.activeElement?.blur?.();
  peekHold = data.settings.sideMini; updatePeek();
  applySettings(); persist(); fitAll();
}
function themeMenu(e) {
  ctx(e, Object.entries(THEMES).map(([k, t]) => ({ label: t.label, color: t.pv[2], hint: k === data.settings.uiTheme ? 'Current' : '', fn: () => setTheme(k) })), e.currentTarget);
}

// ---------- rail, toolbar, shell ----------
function setupUI() {
  const railBtn = (name, icon, title) => h('button', { class: 'ib', title, 'data-panel': name, onclick: () => switchPanel(name) }, ico(icon, 20));
  $('#rail').replaceChildren(
    railBtn('sessions', 'list', 'Connections'), railBtn('files', 'folder', 'Remote files'),
    railBtn('snip', 'snippet', 'Snippets'), railBtn('tunnels', 'tunnel', 'Tunnels'),
    railBtn('notes', 'file', 'Notepad'),
    h('div', { class: 'grow' }),
    h('button', { class: 'ib', title: 'Tools: key generator, port scanner', onclick: openTools }, ico('tools', 20)),
    h('button', { class: 'ib', title: 'Settings', onclick: () => openSettings() }, ico('sliders', 20))
  );
  const tb = (id, icon, title, fn, text, cls = '', menu = false) => h('button', { class: 'tb ' + cls, id, title, onclick: fn },
    ico(icon, 17), text ? h('span', {}, text) : null, menu ? h('span', { class: 'chev' }, ico('chevdown', 13)) : null);
  $('#toolbar-new').replaceChildren(
    tb('aNew', 'plus', 'New connection', () => editConn(), 'New', 'cta')
  );
  $('#tools').replaceChildren(
    tb('aLocal', 'terminal', 'Open a local terminal or WSL', localMenu, 'Terminal', '', true),
    tb('aWeb', 'globe', 'Open a web page in a tab (Ctrl+T in a web tab)', () => openWeb('', null, 'New tab'), 'Web'),
    h('span', { class: 'tbsep' }),
    tb('aBrowse', 'globe', 'Open a web tab that goes through this SSH connection: its network, VPN and DNS', () => openShellBrowser(), 'Browse via SSH'),
    tb('aReconnect', 'refresh', 'Reconnect this session', reconnectActive, 'Reconnect'),
    tb('aSplit', 'split', 'Show all tabs side by side', toggleSplit, 'Split'),
    tb('aMulti', 'multi', 'Type once, send to many terminals', toggleMulti, 'Multi-exec')
  );
  // Custom title-bar controls are required because the Tauri window uses decorations:false.
  const win = window.__TAURI__?.window?.getCurrentWindow?.();
  const minBtn = $('#winMin'), maxBtn = $('#winMax'), closeBtn = $('#winClose');
  minBtn?.addEventListener('click', () => win?.minimize?.());
  closeBtn?.addEventListener('click', () => win?.close?.());
  const syncMaxButton = async () => {
    if (!win || !maxBtn) return;
    try {
      const maximized = await win.isMaximized();
      maxBtn.textContent = maximized ? '❐' : '□';
      maxBtn.title = maximized ? 'Restore' : 'Maximize';
      maxBtn.setAttribute('aria-label', maxBtn.title);
    } catch (_) {}
  };
  maxBtn?.addEventListener('click', async () => {
    try { await win?.toggleMaximize?.(); } finally { syncMaxButton(); }
  });
  win?.onResized?.(() => syncMaxButton());
  syncMaxButton();
  $('#brand')?.addEventListener('dblclick', () => win?.toggleMaximize?.());
  $('#aBrowse').hidden = $('#aReconnect').hidden = true;
  $('#newTab').replaceChildren(ico('plus', 16));
  $('#newTab').title = 'New tab';
  $('#newTab').onclick = e => launchMenu(e, true);
  $('#newBtn').replaceChildren(ico('plus', 16));
  $('#newBtn').onclick = addMenu;
  $('#sideToggle').onclick = toggleSide;
  initPeek();
  initPanelResize();
  $('#tree').addEventListener('contextmenu', e => {
    if (e.target.closest('.item, .folder, .selbar')) return;
    ctx(e, [{ label: 'New folder…', fn: () => newFolder() }, { label: 'New connection…', icon: 'plus', fn: () => editConn() }]);
  });
  $('#stCol').onclick = () => { data.settings.colorCoding = !data.settings.colorCoding; applySettings(); persist(); };
  $('#stTheme').onclick = themeMenu;
  $('#quick').replaceChildren(ico('search', 14), h('span', { class: 'cmdk-t' }, 'Search or run command…'), h('kbd', {}, 'Ctrl K'));
  $('#quick').title = 'Search connections, run actions, or type user@host (Ctrl+K, or Ctrl+Shift+P inside a terminal)';
  $('#quick').onclick = () => openPalette();
  $('#stTun').onclick = () => switchPanel('tunnels');
  $('#tabList').onclick = openTabList;
  new ResizeObserver(updateTabOverflow).observe($('#tabs'));
  $('#tabs').addEventListener('wheel', e => { if (Math.abs(e.deltaY) > Math.abs(e.deltaX)) { e.currentTarget.scrollLeft += e.deltaY; e.preventDefault(); } }, { passive: false });
  document.addEventListener('keydown', e => {
    const k0 = (e.key || '').toLowerCase(), mod = e.ctrlKey || e.metaKey;
    // Ctrl+K opens the palette, except in a terminal where it belongs to the shell (kill line); Ctrl+Shift+P works everywhere.
    if ((mod && !e.shiftKey && !e.altKey && k0 === 'k' && !e.target.closest?.('.xterm')) || (mod && e.shiftKey && k0 === 'p')) {
      e.preventDefault(); palEl ? closePalette() : openPalette(); return;
    }
    if (e.ctrlKey && e.key === 'Tab' && tabs.length > 1) {
      e.preventDefault(); cycleTab(e.shiftKey ? -1 : 1); return;
    }
    if (e.ctrlKey && e.shiftKey && (e.key === 'PageUp' || e.key === 'PageDown') && active) {
      e.preventDefault(); moveTab(active, tabs.indexOf(active) + (e.key === 'PageUp' ? -1 : 1)); return;
    }
    // Browser shortcuts while a web tab is active and focus is in its toolbar (keys pressed inside
    // the page itself arrive from the main process through onWebKey).
    if (active?.kind !== 'web' || document.querySelector('dialog[open]')) return;
    const k = e.key.length === 1 ? e.key.toLowerCase() : e.key, c = e.ctrlKey || e.metaKey;
    const act = (k === 'F5' && (c || e.shiftKey)) || (c && e.shiftKey && k === 'r') ? 'hardreload'
      : k === 'F5' || (c && k === 'r') ? 'reload' : (c && k === 'l') || k === 'F6' ? 'url' : (c && k === 'f') || k === 'F3' ? 'find'
      : c && k === 'w' ? 'close' : c && k === 't' ? 'newtab' : (e.altKey && k === 'ArrowLeft') ? 'back' : (e.altKey && k === 'ArrowRight') ? 'forward' : null;
    if (act) { e.preventDefault(); active.webAction?.(act); }
  });
  $('#search').oninput = renderTree;
  hub.onWebOpen((url, partition) => openWeb(url, null, url, (partition && viaInfo.get(partition)) || null));
  hub.onWebViaClosed(partition => { const v = viaInfo.get(partition); if (v) toast(`The connection to ${v.label} closed. Its web tabs will stop loading until you open them again.`, true); });
  hub.onWebKey((wcId, act) => {
    const t = tabs.find(x => x.kind === 'web' && x.wcId === wcId);
    if (act === 'nexttab' || act === 'prevtab') return cycleTab(act === 'nexttab' ? 1 : -1);
    if ((act === 'movetableft' || act === 'movetabright') && t) return moveTab(t, tabs.indexOf(t) + (act === 'movetableft' ? -1 : 1));
    if (t) t.webAction(act);
  });
  hub.onWebLogin((id, info) => { dlgQ = dlgQ.then(() => webLogin(id, info)); });
  hub.onPrompt((id, info) => { dlgQ = dlgQ.then(() => sshPrompt(id, info)); });
  hub.onFilesEdited(info => {
    if (info.error) return toast(info.name ? `Couldn't upload ${info.name}: ${info.error}` : info.error, true);
    toast(`Saved ${info.name} to the server`);
    // refresh any file list showing that folder
    const dir = info.remote.slice(0, info.remote.lastIndexOf('/')) || '/';
    tabs.forEach(t => { const b = t.browser || t.sideBrowser; if (b && b.sid === info.id && b.dir === dir) b.load(dir); });
  });
  hub.onTunnelStopped(id => { runningT.delete(id); if (panelName === 'tunnels') renderTunnels(); toast('A tunnel stopped because its connection closed.'); });
}

function parseQuick(v) {
  let m;
  if (/^https?:\/\//i.test(v)) return { type: 'web', name: v, url: v };
  if ((m = v.match(/^(ssh|sftp|ftp|rdp|vnc|telnet|mosh):\/\/(?:([^@/]+)@)?([^:/]+)(?::(\d+))?/i))) {
    const type = m[1].toLowerCase();
    return { type, name: v.replace(/^[a-z]+:\/\//i, ''), username: m[2] || '', host: m[3], port: Number(m[4]) || TYPES[type].port, auth: 'password' };
  }
  const [user, rest] = v.includes('@') ? [v.slice(0, v.lastIndexOf('@')), v.slice(v.lastIndexOf('@') + 1)] : ['', v];
  const [host, port] = rest.split(':');
  return { type: 'ssh', name: v, username: user, host, port: Number(port) || 22, auth: 'password' };
}

function cycleTab(dir) {
  if (tabs.length > 1) activate(tabs[(tabs.indexOf(active) + dir + tabs.length) % tabs.length]);
}
// WSL distributions, fetched once (wsl.exe can be slow while the VM boots).
let distroCache = null;
const wslDistros = () => IS_WIN ? (distroCache ??= hub.wslList().catch(() => [])) : Promise.resolve([]);
async function localItems() {
  const distros = (await wslDistros()).filter(n => !/^docker-desktop/i.test(n));
  return [
    ...shellList().map(([k, label]) => ({ label, icon: 'terminal', fn: () => openConn(shellConn(k)) })),
    ...distros.map(n => ({ label: 'WSL: ' + n, icon: 'terminal', fn: () => openConn({ type: 'wsl', name: n, distro: n }) }))
  ];
}
async function localMenu(e) { const a = e.currentTarget; ctx(e, await localItems(), a); }
async function launchMenu(e) {
  const a = e.currentTarget;
  ctx(e, [...await localItems(), '-',
    { label: 'Web page', icon: 'globe', hint: 'Ctrl+T', fn: () => openWeb('', null, 'New tab') },
    { label: 'New connection…', icon: 'plus', fn: () => editConn() }], a);
}

function switchPanel(name) {
  panelName = name;
  document.body.dataset.panel = name; fitAll();
  $('#rail').querySelectorAll('[data-panel]').forEach(b => b.classList.toggle('on', b.dataset.panel === name));
  for (const [k, id] of Object.entries({ sessions: 'p-sessions', files: 'p-files', snip: 'p-snip', tunnels: 'p-tunnels', notes: 'p-notes' })) $('#' + id).hidden = k !== name;
  if (name === 'files') renderFiles();
  if (name === 'snip') renderSnippets();
  if (name === 'tunnels') renderTunnels();
  if (name === 'notes') renderNotes();
}

// ---------- home ----------
const ago = ts => {
  if (!ts) return '';
  const m = Math.round((Date.now() - ts) / 60000);
  if (m < 1) return 'just now'; if (m < 60) return m + ' min ago';
  const hr = Math.round(m / 60); if (hr < 24) return hr + ' h ago';
  const d = Math.round(hr / 24); return d === 1 ? 'yesterday' : d + ' days ago';
};
function renderHome() {
  const hour = new Date().getHours(), hello = hour < 12 ? 'Good morning' : hour < 18 ? 'Good afternoon' : 'Good evening';
  const probed = data.connections.filter(c => probeTarget(c)), online = probed.filter(c => ledState(c).cls === 'ok').length;
  const sum = [`${tabs.length} session${tabs.length === 1 ? '' : 's'} open`, `${runningT.size} tunnel${runningT.size === 1 ? '' : 's'} running`, probed.length ? `${online} of ${probed.length} hosts online` : ''].filter(Boolean).join('  ·  ');
  const recent = [...data.connections].sort((a, b) => (b.lastUsed || 0) - (a.lastUsed || 0)).slice(0, 6);
  const act = (icon, title, sub, fn) => h('div', { class: 'card act', onclick: fn }, ico(icon, 20), h('div', { class: 'meta' }, h('b', {}, title), h('span', { class: 'sub' }, sub)));
  const row = c => h('div', { class: 'rrow', style: `--c:${connColor(c)}`, onclick: () => openConn(c), oncontextmenu: e => connMenu(e, c) },
    h('i', { class: 'led ' + ledState(c).cls }), h('b', { class: 'nm' }, c.name), h('span', { class: 'sub mono' }, where(c)), h('span', { class: 'rms' }, msText(c)), h('span', { class: 'rago' }, ago(c.lastUsed)));
  const runs = data.connections.filter(c => runningT.has(c.id) && c.tunnels?.length);
  $('#home').replaceChildren(h('div', { class: 'home-in' },
    h('div', { class: 'home-head' }, h('img', { src: 'logo.svg', alt: '' }), h('div', {}, h('h1', {}, hello), h('p', {}, sum))),
    h('div', { class: 'hero', onclick: () => openPalette() }, ico('bolt', 17), h('span', {}, 'Quick connect or search: user@host, rdp://host, https://…'), h('kbd', {}, 'Ctrl K')),
    h('div', { class: 'cards' },
      act('plus', 'New connection', 'SSH, RDP, VNC, serial…', () => editConn()),
      act('terminal', IS_WIN ? shellList()[0][1] : 'Local terminal', 'On this computer', () => openConn(shellConn())),
      act('globe', 'Open a web page', 'In an app tab', () => openWeb('', null, 'New tab')),
      act('tunnel', 'Tunnels', `${runningT.size} running`, () => switchPanel('tunnels')),
      act('download', 'Import', 'mRemoteNG, MobaXterm' + (IS_WIN ? ', PuTTY' : ''), e => ctx(e, [
        { label: 'mRemoteNG…', fn: importMremote }, { label: 'MobaXterm…', fn: importMoba }, ...(IS_WIN ? [{ label: 'PuTTY', fn: importPutty }] : [])], e.currentTarget))),
    h('div', { class: 'home-cols' },
      h('div', { class: 'hc-main' }, h('h2', {}, 'Recent and saved'),
        recent.length ? h('div', { class: 'rlist' }, ...recent.map(row))
          : h('div', { class: 'hint', style: 'padding:0' }, 'Nothing saved yet. Create a connection, then give it (or its folder) a color to tell them apart.')),
      h('div', { class: 'hc-side' }, h('h2', {}, 'Active tunnels'),
        runs.length ? h('div', { class: 'rlist pad' }, ...runs.flatMap(c => c.tunnels.map(t => h('div', { class: 'trow', style: `--c:${connColor(c)}` },
          h('i', { class: 'dot on' }), h('span', { class: 'mono' }, `${t.type === 'D' ? 'SOCKS ' : ''}:${t.listenPort}`), h('span', { class: 'arr' }, '→'), h('span', { class: 'mono' }, c.name),
          t.type === 'D' ? null : [h('span', { class: 'arr' }, '→'), h('span', { class: 'mono' }, `${t.destHost || '127.0.0.1'}:${t.destPort}`)]))))
          : h('div', { class: 'hint', style: 'padding:0' }, 'No tunnels running. Start one from the Tunnels panel.'),
        h('h2', {}, 'Shortcuts'),
        h('div', { class: 'keys tips' },
          h('span', {}, h('kbd', {}, 'Ctrl'), ' + ', h('kbd', {}, 'K'), ' search / commands'),
          h('span', {}, h('kbd', {}, 'Ctrl'), ' + ', h('kbd', {}, 'Tab'), ' switch tabs'),
          h('span', {}, h('kbd', {}, 'Ctrl'), ' + ', h('kbd', {}, 'F'), ' find in terminal'),
          h('span', {}, 'Right-click a terminal to copy or paste'))))));
}

// ---------- reachability lights ----------
// Like mRemoteNG: a light beside each connection shows whether its server answers on the
// connection's port before you connect. Green answered, red didn't, gray not checked yet.
const reach = new Map(); // "host:port" -> { ok, ms, why, at }
const DEFAULT_PORTS = { ssh: 22, sftp: 22, mosh: 22, telnet: 23, rdp: 3389, vnc: 5900, rsh: 514, ftp: 21 };
// What to check for a connection: its own host and port, or the first hop when it goes through
// a jump host (the inner host is only reachable from there).
function probeTarget(c, depth = 0) {
  if (depth > 3) return null;
  if (c.type === 'web') {
    if (c.viaId) { const g = data.connections.find(x => x.id === c.viaId); const t = g && probeTarget(g, depth + 1); return t && { ...t, note: `through ${g.name}` }; }
    try { const u = new URL(toUrl(c.url)); if (!/^https?:$/.test(u.protocol)) return null; return { host: u.hostname.replace(/^[|]$/g, ''), port: Number(u.port) || (u.protocol === 'https:' ? 443 : 80) }; } catch { return null; }
  }
  if (c.type === 's3') {
    try { const u = new URL(c.endpoint || `https://s3.${c.region || 'us-east-1'}.amazonaws.com`); return { host: u.hostname, port: Number(u.port) || (u.protocol === 'http:' ? 80 : 443) }; } catch { return null; }
  }
  const port = DEFAULT_PORTS[c.type] && (Number(c.port) || DEFAULT_PORTS[c.type]);
  if (!port || !c.host) return null; // serial, WSL, local shells, XDMCP (UDP)
  if (c.gatewayId) { const g = data.connections.find(x => x.id === c.gatewayId); const t = g && probeTarget(g, depth + 1); if (t) return { ...t, note: `jump host ${g.name}` }; }
  return { host: c.host.trim(), port };
}
const reachKey = t => `${t.host}:${t.port}`;
function ledState(c) {
  const t = data.settings.reachLights !== false && probeTarget(c);
  if (!t) return { cls: 'off', title: '' };
  const r = reach.get(reachKey(t)), where = `${t.host}:${t.port}${t.note ? ' (' + t.note + ')' : ''}`;
  if (!r) return { cls: 'wait', title: `Checking ${where}…` };
  const ago = Math.round((Date.now() - r.at) / 1000);
  return r.ok ? { cls: 'ok', title: `Reachable: ${where} answered in ${r.ms} ms (checked ${ago}s ago)` }
    : { cls: 'bad', title: `Not reachable: ${where}, ${r.why} (checked ${ago}s ago)` };
}
function msText(c) {
  const p = probeTarget(c), r = p && reach.get(reachKey(p));
  return r ? (r.ok ? r.ms + 'ms' : '—') : '';
}
function latencyOf(c) { const p = c && probeTarget(c), r = p && reach.get(reachKey(p)); return r?.ok ? r.ms : null; }
function paintLeds() {
  document.querySelectorAll('.item[data-id]').forEach(el => {
    const c = data.connections.find(x => x.id === el.dataset.id), led = el.querySelector('.led');
    if (!c || !led) return;
    const st = ledState(c); led.className = 'led ' + st.cls; led.title = st.title;
    const ms = el.querySelector('.ms'); if (ms) ms.textContent = msText(c);
  });
  if (!$('#home').hidden) renderHome();
}
let probing = false;
async function checkReach(only = null) {
  if (data.settings.reachLights === false || probing) return;
  const targets = new Map();
  for (const c of only ? [only] : data.connections) { const t = probeTarget(c); if (t) targets.set(reachKey(t), { key: reachKey(t), host: t.host, port: t.port }); }
  if (!targets.size) return;
  probing = true;
  try {
    const res = await hub.netProbe([...targets.values()]);
    for (const [k, r] of Object.entries(res || {})) reach.set(k, { ...r, at: Date.now() });
  } finally { probing = false; }
  paintLeds();
}
// Re-check every minute while the window is visible, and right away when it comes back.
setInterval(() => { if (document.visibilityState === 'visible') checkReach(); }, 60000);
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') checkReach(); });

// ---------- sidebar tree ----------
// ---------- add / import / export ----------
// The + button in the connection list: new connection, imports from other apps, and exports.
function addMenu(e) {
  ctx(e, [
    { label: 'New connection…', icon: 'plus', fn: () => editConn() },
    { label: 'New folder…', fn: () => newFolder() },
    '-', { head: 'Import' },
    { label: 'From a LinkShell file (.json / .lsconn)…', fn: importJson },
    ...(IS_WIN ? [{ label: 'From PuTTY', fn: importPutty }] : []),
    { label: 'From mRemoteNG…', fn: importMremote },
    { label: 'From MobaXterm…', fn: importMoba },
    '-', { head: 'Export' },
    { label: 'Export all connections…', fn: () => openExportDialog(data.connections) },
    { label: 'Choose connections to export…', fn: () => startSelect() },
    '-', { head: 'Backup (encrypted, for moving to another PC)' },
    { label: 'Back up everything…', fn: openBackup },
    { label: 'Restore from a backup…', fn: openRestore }
  ], e.currentTarget);
}
async function importJson() {
  let i = await hub.importData();
  if (i?.fmt === 'lsbak' && typeof i.data === 'string') {
    const pass = await ask('Unlock encrypted connections', 'Enter the passphrase used when this .lsconn file was exported', { secret: true, ok: 'Unlock' });
    if (!pass) return;
    try { i = await bkDecrypt(i, pass); } catch { return toast('Wrong passphrase or damaged encrypted file.', true); }
    if (i?.kind !== 'linkshell-connections' || !Array.isArray(i.connections)) return toast('That encrypted file is not a LinkShell connection export.', true);
  }
  if (!i?.connections) return toast('Nothing imported.', true);
  i.connections.forEach(c => data.connections.push({ ...c, id: uid() }));
  data.folders = { ...i.folders, ...data.folders }; persist(); renderTree(); toast(`Imported ${i.connections.length} connection(s).`);
}
// Export dialog keeps credential handling explicit for every destination format.
async function openExportDialog(list) {
  const chosen = list.filter(Boolean);
  if (!chosen.length) return toast('There are no connections to export.', true);
  const folders = {};
  chosen.forEach(c => { if (c.folder && data.folders[c.folder]) folders[c.folder] = data.folders[c.folder]; });
  const payload = { connections: chosen, folders };
  const fmt = h('select', {},
    h('option', { value: 'encrypted' }, 'Encrypted LinkShell JSON (.lsconn, passwords included)'),
    h('option', { value: 'json' }, 'Plain LinkShell JSON (no passwords)'),
    h('option', { value: 'csv' }, 'CSV (no passwords)'),
    h('option', { value: 'mremote' }, 'mRemoteNG XML (encrypted passwords)'),
    h('option', { value: 'moba' }, 'MobaXterm sessions (.mxtsessions)'));
  const pretty = h('input', { type: 'checkbox', checked: true });
  const pass = h('input', { type: 'password', autocomplete: 'new-password', placeholder: 'At least 12 characters' });
  const pass2 = h('input', { type: 'password', autocomplete: 'new-password', placeholder: 'Type it again' });
  const companion = h('input', { type: 'checkbox', checked: true });
  const msg = h('div', { class: 'bk-msg', hidden: true });
  const options = h('div', { class: 'body' });
  const update = () => {
    options.replaceChildren();
    if (fmt.value === 'json' || fmt.value === 'encrypted') options.append(h('label', { class: 'fld check' }, pretty, 'Pretty-print JSON (otherwise compact)'));
    if (fmt.value === 'encrypted') options.append(h('p', { class: 'note' }, 'Includes saved passwords and key passphrases, protected with AES-256-GCM and a passphrase. Import the .lsconn file in LinkShell on the other computer.'), h('label', { class: 'fld' }, 'Encryption passphrase', pass), h('label', { class: 'fld' }, 'Confirm passphrase', pass2));
    if (fmt.value === 'mremote') options.append(
      h('p', { class: 'note' }, 'Saved passwords are encrypted using mRemoteNG’s built-in default encryption. No export password is required. Because this uses the default key rather than a private passphrase, treat the exported XML as sensitive.'));
    if (fmt.value === 'moba') options.append(
      h('p', { class: 'note' }, 'MobaXterm .mxtsessions files contain session settings, not saved passwords. MobaXterm keeps passwords in its separate encrypted password manager. LinkShell can additionally save an encrypted credential backup, but MobaXterm cannot import that backup directly.'),
      h('label', { class: 'fld check' }, companion, 'Also create an encrypted LinkShell credential backup'),
      h('label', { class: 'fld' }, 'Backup passphrase', pass),
      h('label', { class: 'fld' }, 'Confirm passphrase', pass2));
    if (fmt.value === 'csv') options.append(h('p', { class: 'note' }, 'CSV contains connection details only. Passwords and key passphrases are automatically excluded.'));
    if (fmt.value === 'json') options.append(h('p', { class: 'note' }, 'Passwords and key passphrases are automatically excluded.'));
    options.append(msg);
  };
  fmt.addEventListener('change', update);
  update();
  const d = openDlg2(h('div', { class: 'dlg' },
    h('h2', {}, `Export ${chosen.length} connection${chosen.length === 1 ? '' : 's'}`),
    h('div', { class: 'body' }, h('label', { class: 'fld' }, 'Export format', fmt), options),
    h('div', { class: 'foot' },
      h('button', { onclick: () => { pass.value = pass2.value = ''; d.close(); } }, 'Cancel'),
      h('button', { class: 'primary', onclick: async e => {
        const b = e.currentTarget; msg.hidden = true; msg.textContent = '';
        const needsPass = fmt.value === 'encrypted' || (fmt.value === 'moba' && companion.checked);
        if (needsPass && (pass.value.length < 12 || bkBits(pass.value) < 60)) { msg.hidden = false; msg.textContent = 'Use a strong passphrase of at least 12 characters.'; return; }
        if (needsPass && pass.value !== pass2.value) { msg.hidden = false; msg.textContent = 'The passphrases do not match.'; return; }
        b.disabled = true; b.textContent = 'Exporting…';
        try {
          let ok;
          if (fmt.value === 'encrypted') {
            const encPayload = { kind: 'linkshell-connections', v: 1, connections: chosen, folders };
            const bytes = await bkEncrypt(encPayload, pass.value, pretty.checked);
            ok = await hub.backupSave(`linkshell-connections-${bkStamp()}.lsconn`, b64e(bytes), null);
          } else {
            ok = await hub.connectionExport(payload, fmt.value, pretty.checked, null);
          }
          if (!ok) { b.disabled = false; b.textContent = 'Export'; return; }
          if (fmt.value === 'encrypted') toast('Encrypted LinkShell connection file saved. Keep the passphrase separate from the file.');
          else if (fmt.value === 'moba' && companion.checked) {
            const backup = { kind: 'linkshell-backup', v: 1, at: Date.now(), connections: chosen, folders, snippets: [], settings: {} };
            const bytes = await bkEncrypt(backup, pass.value);
            const path = await hub.backupSave(`linkshell-credentials-${bkStamp()}.lsbak`, b64e(bytes), null);
            if (path) toast('MobaXterm sessions exported, plus an encrypted LinkShell credential backup. The backup is not directly importable by MobaXterm.');
            else toast('MobaXterm sessions exported. The encrypted credential backup was canceled, so no passwords were included.');
          } else if (fmt.value === 'mremote') toast('mRemoteNG XML exported with encrypted passwords.');
          else toast(`Exported ${chosen.length} connection${chosen.length === 1 ? '' : 's'}. Passwords were excluded.`);
          pass.value = pass2.value = ''; d.close();
        } catch (x) { b.disabled = false; b.textContent = 'Export'; msg.hidden = false; msg.textContent = 'Export failed: ' + (x?.message || x); }
      } }, 'Export'))));
  d.onclose = () => { pass.value = pass2.value = ''; };
}

// Selection mode: tick connections (or whole folders) in the list, then export them in one file.
let selMode = false;
const sel = new Set();
const selected = () => data.connections.filter(c => sel.has(c.id));
function startSelect(first) { selMode = true; sel.clear(); if (first?.id) sel.add(first.id); renderTree(); }
function endSelect() { selMode = false; sel.clear(); renderTree(); }
function toggleSel(c) { sel.has(c.id) ? sel.delete(c.id) : sel.add(c.id); renderTree(); }
async function exportConns(list) { if (list.length) openExportDialog(list); }
function selBar() {
  const q = $('#search').value.trim().toLowerCase();
  const visible = data.connections.filter(c => !q || `${c.name} ${c.host || ''} ${c.url || ''} ${c.folder || ''}`.toLowerCase().includes(q));
  return h('div', { class: 'selbar' },
    h('b', {}, `${sel.size} selected`),
    h('span', { class: 'grow' }),
    h('button', { class: 'sm', onclick: () => { visible.forEach(c => sel.add(c.id)); renderTree(); } }, 'All'),
    h('button', { class: 'sm', onclick: () => { sel.clear(); renderTree(); } }, 'None'),
    h('button', { class: 'sm', disabled: !sel.size, onclick: e => moveMenu(e, selected()) }, 'Move to…'),
    h('button', { class: 'sm', disabled: !sel.size, onclick: e => colorMenu(e, selected()) }, 'Color…'),
    h('button', { class: 'sm primary', disabled: !sel.size, onclick: () => exportConns(selected()) }, 'Export…'),
    h('button', { class: 'sm', disabled: !sel.size, onclick: () => deleteConns(selected()) }, 'Delete'),
    h('button', { class: 'sm', onclick: endSelect }, 'Done'));
}
const selBox = (checked, onchange) => { const cb = h('input', { type: 'checkbox', class: 'selcb', onclick: e => e.stopPropagation(), onchange }); cb.checked = checked; return cb; };

// ---------- move, delete and drag connections ----------
// Colors are hidden while the master switches are off; choosing a color means you want to see it.
function ensureColors(quiet) {
  const s = data.settings;
  if (s.colorCoding && s.treeColors) return;
  s.colorCoding = true; s.treeColors = true; applySettings();
  if (!quiet) toast('Color coding was off; it is on now (Settings > Appearance to change).');
}
// Color one connection, or several, differently from their folder. '' goes back to the folder's color.
function setColor(list, col) { list.forEach(c => { c.color = col; }); if (col) ensureColors(); persist(); renderTree(); }
function colorMenu(e, list) {
  if (!list.length) return;
  setTimeout(() => ctx(e, [
    { head: list.length === 1 ? 'Color for this connection' : `Color for ${list.length} connections` },
    ...PRESETS.map(([col, label]) => ({ label, color: col, fn: () => setColor(list, col) })),
    '-',
    { label: 'Same as its folder', fn: () => setColor(list, '') }
  ]), 0);
}
const folderNames = () => [...new Set(['', ...Object.keys(data.folders), ...data.connections.map(c => c.folder || '')])].sort((a, b) => (a === '') - (b === '') || a.localeCompare(b));
function moveTo(list, folder) {
  list.forEach(c => { c.folder = folder; });
  if (folder && !data.folders[folder]) data.folders[folder] = {};
  persist(); renderTree();
  toast(`Moved ${list.length === 1 ? '“' + list[0].name + '”' : list.length + ' connections'} to ${folder || 'Unfiled'}.`);
}
// Pick a folder from a menu (the menu closes after a click, so the second one opens a moment later).
function moveMenu(e, list) {
  if (!list.length) return;
  const cur = new Set(list.map(c => c.folder || '')), only = cur.size === 1 ? [...cur][0] : null;
  setTimeout(() => ctx(e, [
    { head: 'Move to folder' },
    ...folderNames().map(n => ({ label: n || 'Unfiled', hint: n === only ? 'Current' : '', fn: () => moveTo(list, n) })),
    '-',
    { label: 'New folder…', fn: async () => { const n = (await ask('New folder', 'Folder name'))?.trim(); if (n) moveTo(list, n); } }
  ]), 0);
}
// A folder can be created on its own (it stays in the list while empty). Typing "a / b" makes b inside a.
async function newFolder(parent = '') {
  const raw = (await ask(parent ? `New folder inside “${parent}”` : 'New folder', 'Folder name'))?.trim();
  if (!raw) return null;
  const name = (parent ? parent + ' / ' : '') + raw.split('/').map(s => s.trim()).filter(Boolean).join(' / ');
  if (data.folders[name] || data.connections.some(c => c.folder === name)) { toast(`There is already a folder called “${name}”.`, true); return null; }
  data.folders[name] = {};
  persist(); renderTree();
  return name;
}
async function deleteConns(list) {
  if (!list.length) return;
  const names = list.slice(0, 6).map(c => '“' + c.name + '”').join(', ') + (list.length > 6 ? ` and ${list.length - 6} more` : '');
  if (!await confirmBox(list.length === 1 ? 'Delete connection' : `Delete ${list.length} connections`, `${names} will be removed from your list. This cannot be undone; use Export first if you want a copy.`)) return;
  const gone = new Set(list.map(c => c.id));
  data.connections = data.connections.filter(c => !gone.has(c.id));
  gone.forEach(id => sel.delete(id));
  persist(); renderTree();
}
// Drag a connection (or all ticked ones) onto a folder. This uses the mouse directly instead of HTML5
// drag-and-drop, which the window's file-drop handling would block.
function startConnDrag(e, c) {
  if (e.button !== 0 || e.target.closest('button, input')) return;
  const sx = e.clientX, sy = e.clientY, tree = $('#tree');
  const group = () => (selMode && sel.has(c.id) && sel.size > 1 ? selected() : [c]);
  let ghost = null, hot = null, target;
  const folderRow = name => [...tree.querySelectorAll('.folder, .unfile-zone')].find(f => f.dataset.folder === name);
  const move = ev => {
    if (!ghost) {
      if (Math.hypot(ev.clientX - sx, ev.clientY - sy) < 6) return;
      const n = group().length;
      ghost = h('div', { class: 'dragghost' }, n > 1 ? `${n} connections` : c.name);
      document.body.append(ghost); document.body.classList.add('dragging-conn');
    }
    ghost.style.left = ev.clientX + 12 + 'px'; ghost.style.top = ev.clientY + 12 + 'px';
    const r = tree.getBoundingClientRect();
    if (ev.clientY < r.top + 28) tree.scrollTop -= 10; else if (ev.clientY > r.bottom - 28) tree.scrollTop += 10;
    const el = document.elementFromPoint(ev.clientX, ev.clientY)?.closest('.folder, .unfile-zone, .item');
    target = el && el.dataset.folder !== undefined ? el.dataset.folder : undefined;
    const row = target === undefined ? null : folderRow(target);
    if (row !== hot) { hot?.classList.remove('dropover'); hot = row; hot?.classList.add('dropover'); }
  };
  const up = () => {
    window.removeEventListener('mousemove', move); window.removeEventListener('mouseup', up);
    hot?.classList.remove('dropover');
    if (!ghost) return;
    ghost.remove(); document.body.classList.remove('dragging-conn');
    const swallow = ev => { ev.stopPropagation(); ev.preventDefault(); };   // no click or double-click after a drag
    window.addEventListener('click', swallow, true); window.addEventListener('dblclick', swallow, true);
    setTimeout(() => { window.removeEventListener('click', swallow, true); window.removeEventListener('dblclick', swallow, true); }, 0);
    const list = group().filter(x => (x.folder || '') !== target);
    if (target !== undefined && list.length) moveTo(list, target);
  };
  window.addEventListener('mousemove', move); window.addEventListener('mouseup', up);
}

function connMenu(e, c) {
  ctx(e, [
    { label: 'Connect', fn: () => openConn(c) },
    { label: c.fav ? 'Remove from favorites' : 'Add to favorites', fn: () => { c.fav = !c.fav; persist(); renderTree(); } },
    { label: 'Edit…', fn: () => editConn(c) },
    ...(probeTarget(c) && data.settings.reachLights !== false ? [{ label: 'Check if reachable', icon: 'radar', fn: () => { const t = probeTarget(c); reach.delete(reachKey(t)); paintLeds(); checkReach(c); } }] : []),
    ...(c.password ? [{ label: 'Forget saved password', icon: 'key', fn: () => { delete c.password; persist(); toast(`${c.name} will ask for its password again.`); } }] : []),
    ...(TERM_TYPES.includes(c.type) ? [{ label: 'Show last session', icon: 'terminal', fn: () => showLastSession(c) }] : []),
    { label: 'Duplicate', fn: () => { data.connections.push({ ...structuredClone(c), id: uid(), name: c.name + ' copy' }); persist(); renderTree(); } },
    ...(selMode && sel.has(c.id) && sel.size > 1
      ? [{ label: `Export ${sel.size} selected…`, fn: () => exportConns(selected()) }]
      : [{ label: 'Export…', fn: () => exportConns([c]) }]),
    { label: selMode && sel.has(c.id) && sel.size > 1 ? `Color ${sel.size} selected…` : 'Color…', fn: () => colorMenu(e, selMode && sel.has(c.id) && sel.size > 1 ? selected() : [c]) },
    { label: selMode && sel.has(c.id) && sel.size > 1 ? `Move ${sel.size} selected…` : 'Move to folder…', fn: () => moveMenu(e, selMode && sel.has(c.id) && sel.size > 1 ? selected() : [c]) },
    { label: 'Select multiple…', fn: () => { selMode ? (sel.add(c.id), renderTree()) : startSelect(c); } },
    '-',
    { label: selMode && sel.has(c.id) && sel.size > 1 ? `Delete ${sel.size} selected…` : 'Delete…', fn: () => deleteConns(selMode && sel.has(c.id) && sel.size > 1 ? selected() : [c]) }
  ]);
}
let filt = 'all';
const FILTERS = [['all', 'All'], ['online', 'Online'], ['ssh', 'SSH'], ['rdp', 'RDP'], ['web', 'Web']];
function renderChips() {
  $('#chips').replaceChildren(...FILTERS.map(([k, label]) => h('button', { class: 'chip' + (filt === k ? ' on' : ''), onclick: () => { filt = k; renderTree(); } },
    k === 'online' ? h('i', { class: 'led ok' }) : null, label)));
}
const passFilter = c => filt === 'all' || (filt === 'online' ? ledState(c).cls === 'ok' : c.type === filt);
function renderTree() {
  const q = $('#search').value.trim().toLowerCase(), tree = $('#tree');
  const groups = {};
  renderChips();
  data.connections.forEach(c => {
    if (q && !`${c.name} ${c.host || ''} ${c.url || ''} ${c.folder || ''}`.toLowerCase().includes(q)) return;
    if (!passFilter(c)) return;
    (groups[c.folder || ''] ??= []).push(c);
  });
  const names = [...new Set([...(q || filt !== 'all' ? [] : Object.keys(data.folders)), ...Object.keys(groups)])]
    .sort((a, b) => (a === '') - (b === '') || a.localeCompare(b));
  tree.replaceChildren();
  if (selMode) tree.append(selBar());
  if (!data.connections.length) tree.append(h('div', { class: 'hint' }, 'No connections yet. Save the ones you use often and double-click to connect.', h('br'),
    h('button', { class: 'primary', onclick: () => editConn() }, 'New connection'), h('br'),
    h('div', { class: 'row', style: 'margin-top:8px;flex-wrap:wrap' }, 'Or import from',
      IS_WIN ? h('button', { class: 'sm', onclick: importPutty }, 'PuTTY') : null,
      h('button', { class: 'sm', onclick: importMremote }, 'mRemoteNG'),
      h('button', { class: 'sm', onclick: importMoba }, 'MobaXterm'))));
  else if (q && !names.length) tree.append(h('div', { class: 'hint' }, 'No connections match “' + q + '”.'));
  const itemEl = c => h('div', {
      class: 'item' + (selMode ? ' selmode' : ''), 'data-id': c.id, 'data-folder': c.folder || '', style: `--c:${connColor(c)}`, title: c.notes || '',
      onmousedown: e => startConnDrag(e, c),
      onclick: selMode ? () => toggleSel(c) : undefined,
      ondblclick: selMode ? undefined : () => openConn(c), oncontextmenu: e => connMenu(e, c)
    }, selMode ? selBox(sel.has(c.id), () => toggleSel(c)) : null, tag(c), h('div', { class: 'meta' }, h('span', { class: 'nm' }, c.fav ? h('b', { class: 'star', title: 'Favorite' }, '★') : null, c.name), h('span', { class: 'sub' }, where(c))),
      h('span', { class: 'ms' }, msText(c)),
      (st => h('i', { class: 'led ' + st.cls, title: st.title }))(ledState(c)),
      h('button', { class: 'ib go', title: 'Connect', onclick: e => { e.stopPropagation(); openConn(c); } }, ico('play', 13)));
  const favs = data.connections.filter(c => c.fav);
  if (favs.length && !q && filt === 'all') {
    tree.append(h('div', { class: 'favhead' }, h('b', { class: 'star' }, '★'), 'Favorites', h('small', {}, String(favs.length))));
    favs.forEach(c => tree.append(itemEl(c)));
  }
  for (const name of names) {
    const f = data.folders[name] || {}, items = groups[name] || [];
    if (name === '' && !items.length) continue;
    tree.append(h('div', {
      class: 'folder' + (f.closed && !q ? ' shut' : ''), style: `--c:${f.color || GRAY}`, 'data-folder': name,
      onclick: () => { (data.folders[name] ??= {}).closed = !f.closed; persist(); renderTree(); },
      oncontextmenu: name === '' ? e => ctx(e, [{ label: 'New folder…', fn: () => newFolder() }, { label: 'New connection here', fn: () => editConn() }]) : e => ctx(e, [
        { label: 'New connection here', fn: () => editConn(null, { folder: name }) },
        { label: 'New folder inside…', fn: () => newFolder(name) },
        { label: 'Rename…', fn: async () => {
          const n = (await ask('Rename folder', 'Folder name', { value: name }))?.trim();
          if (!n || n === name) return;
          data.folders[n] = data.folders[name] || {}; delete data.folders[name];
          data.connections.forEach(c => { if (c.folder === name) c.folder = n; });
          persist(); renderTree();
        } },
        '-',
        ...PRESETS.map(([col, label]) => ({ label: 'Color: ' + label, color: col, fn: () => { (data.folders[name] ??= {}).color = col; ensureColors(); persist(); renderTree(); } })),
        { label: 'Color: none', fn: () => { if (data.folders[name]) delete data.folders[name].color; persist(); renderTree(); } },
        '-',
        { label: 'Delete folder (keep connections)', fn: () => { data.connections.forEach(c => { if (c.folder === name) c.folder = ''; }); delete data.folders[name]; persist(); renderTree(); } }
      ])
    }, selMode ? selBox(items.length > 0 && items.every(c => sel.has(c.id)), e => { items.forEach(c => e.target.checked ? sel.add(c.id) : sel.delete(c.id)); renderTree(); }) : null,
      (e => (e.classList.add('chev'), e))(ico('chevron', 14)), (e => (e.classList.add('fico'), e))(ico(name ? 'folder' : 'file', 16)), h('span', { class: 'fname' }, name || 'Unfiled'), h('small', {}, String(items.length))));
    if (f.closed && !q) continue;
    items.forEach(c => tree.append(itemEl(c)));
  }
  if (data.connections.length) tree.append(h('div', { class: 'unfile-zone', 'data-folder': '' }, 'Drop here to take it out of its folder'));
  markLive(); renderHome();
}
function markLive() {
  const ids = new Set(tabs.filter(t => t.state === 'live' && t.conn?.id).map(t => t.conn.id));
  document.querySelectorAll('.item[data-id]').forEach(el => el.classList.toggle('live', ids.has(el.dataset.id)));
}

// ---------- tabs ----------
// Tab order. Panes are never moved in the DOM (a moved <webview> reloads), so split view follows
// the order through CSS `order` instead.
function moveTab(t, to) {
  const from = tabs.indexOf(t);
  to = Math.max(0, Math.min(tabs.length - 1, to));
  if (from < 0 || from === to) return;
  tabs.splice(from, 1); tabs.splice(to, 0, t);
  tabs.forEach((x, i) => { x.el.style.order = i; });
  renderTabs();
}
let dragTab = null;
const clearDrop = () => document.querySelectorAll('.tab.drop-before, .tab.drop-after').forEach(x => x.classList.remove('drop-before', 'drop-after'));
function renderTabs() {
  $('#tabs').replaceChildren(...tabs.map(t => h('div', {
    class: 'tab ' + (t.state || 'live') + (t === active ? ' on' : ''), style: `--c:${t.color}`, draggable: 'true', title: 'Drag to move. Ctrl+Shift+PageUp/PageDown also moves it.',
    onclick: () => activate(t), onauxclick: e => { if (e.button === 1) closeTab(t); }, oncontextmenu: e => tabMenu(e, t),
    ondragstart: e => { dragTab = t; e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', t.title); e.currentTarget.classList.add('dragging'); },
    ondragend: e => { dragTab = null; e.currentTarget.classList.remove('dragging'); clearDrop(); },
    ondragover: e => {
      if (!dragTab || dragTab === t) return;
      e.preventDefault(); e.dataTransfer.dropEffect = 'move';
      const r = e.currentTarget.getBoundingClientRect(), after = e.clientX > r.left + r.width / 2;
      clearDrop(); e.currentTarget.classList.add(after ? 'drop-after' : 'drop-before');
    },
    ondrop: e => {
      if (!dragTab || dragTab === t) return;
      e.preventDefault(); e.stopPropagation();
      const r = e.currentTarget.getBoundingClientRect(), after = e.clientX > r.left + r.width / 2, moving = dragTab;
      let to = tabs.indexOf(t) + (after ? 1 : 0);
      if (tabs.indexOf(moving) < to) to--;
      clearDrop(); moveTab(moving, to);
    }
  }, t.kind === 'web' && t.favicon && !t.loading ? h('img', { class: 'fav', src: t.favicon, alt: '', onerror: e => { t.favicon = null; e.target.replaceWith(h('i')); } })
     : t.kind === 'web' && t.loading ? h('i', { class: 'spin' }) : h('i'),
    t.conn && !(t.kind === 'web' && t.favicon && !t.loading) ? h('b', { class: 'ttile' }, badge(t.conn)) : null,
    h('span', { title: t.title }, t.title),
    t.unread && t !== active ? h('b', { class: 'pulse', title: 'New output' }) : null,
    t.logging ? h('b', { class: 'rec', title: 'Saving this session to ' + (t.logFile || 'a log file') }, 'REC') : null,
    h('button', { class: 'ib x', title: 'Close tab', onclick: e => { e.stopPropagation(); closeTab(t); } }, ico('x', 13)))));
  tabs.forEach(t => { updatePhead(t); updateOverlay(t); });
  requestAnimationFrame(updateTabOverflow);
  markLive(); renderMexec(); updateStatus();
}
// The login typed for this session (at the password prompt, or for a quick-connect session).
const usedLogin = t => {
  const pw = t.run?.password || t.vncPassword || '';
  return t.conn && pw ? { username: t.run?.username ?? t.conn.username ?? '', password: pw } : null;
};
function saveLogin(t) {
  const login = usedLogin(t), c = t.conn;
  if (!login) return;
  if (data.connections.includes(c)) {
    c.password = login.password;
    if (!c.username && login.username) c.username = login.username;
    if (['ssh', 'sftp'].includes(c.type)) c.auth = 'password';
    persist(); renderTree();
    return toast(`Saved the login for ${c.name}. It's encrypted with your Windows account.`);
  }
  // A quick-connect session: save it as a new connection, login included.
  saveAsConnection(c, { ...login, auth: ['ssh', 'sftp'].includes(c.type) ? 'password' : c.auth });
}
// Opens the editor prefilled from a session that isn't saved yet; its tabs then belong to the new connection.
function saveAsConnection(c, extra = {}) {
  const { id, lastUsed, ...rest } = c;
  editConn(null, { ...rest, ...extra }, {
    onSaved: saved => { tabs.forEach(x => { if (x.conn === c) { x.conn = saved; if (x.histKey) x.histKey = histKey(saved); } }); renderTabs(); }
  });
}
function tabMenu(e, t) {
  const items = [];
  if (t.term) {
    items.push({ label: 'Refresh', icon: 'refresh', fn: () => { fit(t); t.term.refresh(0, t.term.rows - 1); } });
    items.push({ label: 'Clear', icon: 'trash', fn: () => { saveHist(t); t.term.clear(); } });
  } else if (t.kind === 'files' && t.browser && t.state === 'live') {
    items.push({ label: 'Refresh', icon: 'refresh', fn: () => t.browser.load(t.browser.dir) });
  } else if (t.kind === 'web') {
    items.push({ label: 'Refresh', icon: 'refresh', fn: () => t.webAction('reload') });
  }
  const login = usedLogin(t), saved = t.conn && data.connections.includes(t.conn);
  if (login && !(saved && t.conn.password === login.password))
    items.push({ label: saved ? `Save login for ${t.conn.name}` : 'Save as a connection, with this login…', icon: 'key', fn: () => saveLogin(t) });
  else if (t.conn && !saved && t.kind !== 'web' && !['shell', 'wsl'].includes(t.conn.type))
    items.push({ label: 'Save as a connection…', icon: 'plus', fn: () => saveAsConnection(t.conn) });
  if (t.kind === 'term' && t.sid) items.push({ label: t.logging ? 'Stop logging' : 'Log this session to a file', icon: 'file', fn: () => toggleLog(t) });
  if (t.logFile) items.push({ label: 'Show log file', icon: 'folder', fn: () => hub.logsShow(t.logFile) });
  if (t.histKey) items.push({ label: 'Clear saved output', icon: 'trash', fn: () => clearHistory(t) });
  if (items.length) items.push('-');
  const i = tabs.indexOf(t);
  if (i > 0) items.push({ label: 'Move left', hint: 'Ctrl+Shift+PgUp', fn: () => moveTab(t, i - 1) });
  if (i < tabs.length - 1) items.push({ label: 'Move right', hint: 'Ctrl+Shift+PgDn', fn: () => moveTab(t, i + 1) });
  if (t.state === 'dead' && t.kind !== 'web') items.push({ label: 'Reconnect', icon: 'refresh', fn: () => { activate(t); reconnectActive(); } });
  if (t.conn && t.kind !== 'web') items.push({ label: 'Duplicate', icon: 'copy', fn: () => openConn(t.conn) });
  items.push({ label: 'Close', hint: 'Middle-click', fn: () => closeTab(t) });
  if (tabs.length > 1) items.push({ label: 'Close other tabs', fn: () => tabs.filter(x => x !== t).forEach(closeTab) });
  ctx(e, items);
}
async function toggleLog(t) {
  const s = data.settings;
  if (t.logging) {
    await hub.sessLog(t.sid, false); t.logging = false;
    toast('Logging stopped');
  } else {
    const r = await hub.sessLog(t.sid, true, { name: t.conn?.name || t.title, dir: s.logDir, ts: s.logTs });
    if (r.error) return toast(r.error, true);
    t.logging = true; t.logFile = r.file;
    toast('Logging to ' + r.file);
  }
  renderTabs();
}
function updateActions() {
  const live = active?.kind === 'term' && active.conn?.type === 'ssh' && active.sid;
  $('#aBrowse').hidden = !live;
  $('#aReconnect').hidden = !(active?.state === 'dead' && ['term', 'vnc', 'files', 'rdp'].includes(active.kind));
}
function updateTunBtn() {
  const b = $('#stTun'); if (!b) return;
  b.hidden = !runningT.size;
  b.replaceChildren(ico('tunnel', 13), h('span', {}, `${runningT.size} tunnel${runningT.size === 1 ? '' : 's'}`));
  b.title = 'Tunnels running in the background. Click to manage them.';
}
function updateStatus() {
  updateTunBtn();
  const t = active;
  const put = (main, tail = '') => { const el = $('#stText'); el.title = main + tail; el.replaceChildren(h('span', { class: 'stu' }, main), tail ? h('span', { class: 'sts' }, tail) : ''); };
  if (t?.kind === 'web') { put(t.url || 'about:blank', `  ·  ${t.loading ? 'loading…' : t.failed ? 'could not load' : t.via ? 'through ' + t.via.label : 'web page'}`); return; }
  const local = t && ['shell', 'wsl'].includes(t.conn?.type);
  const state = t?.state === 'live' ? (local ? 'running' : 'connected') : t?.state === 'wait' ? (local ? 'starting…' : 'connecting…') : local ? 'exited' : 'closed';
  if (!t) return put(tabs.length ? '' : 'No session open');
  put(t.conn ? where(t.conn) || t.title : t.title, `  ·  ${state}${t.term && t.state === 'live' ? `  ·  ${t.term.cols}×${t.term.rows}` : ''}`);
}
function layout() {
  const st = $('#stage');
  st.classList.toggle('split', splitMode);
  st.style.gridTemplateColumns = splitMode ? `repeat(${Math.max(1, Math.ceil(Math.sqrt(tabs.length)))}, minmax(0, 1fr))` : '';
  fitAll();
}
function activate(t) {
  active = t; if (t) t.unread = false;
  tabs.forEach(x => x.el.classList.toggle('on', x === t));
  $('#home').hidden = tabs.length > 0;
  renderTabs(); updateActions(); layout();
  if (t?.term) requestAnimationFrame(() => { fit(t); t.term.focus(); });
  if (panelName === 'files') renderFiles();
}
function addTab(t) {
  t.state ??= 'live';
  t.el.addEventListener('mousedown', () => { if (active !== t) activate(t); }, true);
  tabs.push(t); $('#stage').append(t.el); activate(t);
}
function closeTab(t) {
  t.browser?.disable('Folder closed.');
  closeSideFiles(t);
  if (t.sid) hub.close(t.sid);
  try { t.rfb?.disconnect(); } catch {}
  if (t.vid) hub.vncClose(t.vid);
  if (t.rdpId) hub.rdpClose(t.rdpId);
  saveHist(t);
  t.el.remove(); t.term?.dispose();
  const i = tabs.indexOf(t); tabs = tabs.filter(x => x !== t);
  // A connection opened only for browsing closes with the last tab that uses it.
  if (t.via?.own && !tabs.some(x => x.via?.partition === t.via.partition)) { hub.webViaRelease(t.via.partition); viaInfo.delete(t.via.partition); }
  if (active === t) activate(tabs[Math.min(i, tabs.length - 1)] || null); else { renderTabs(); layout(); }
  renderHome();
}
function reconnectActive() {
  const t = active, c = t?.conn; if (!c) return;
  if (t.kind === 'term' && t.state === 'dead') return restartTerm(t);
  closeTab(t); openConn(c);
}
function markDead(t, note) {
  t.sid = null; t.state = 'dead'; t.logging = false;
  saveHist(t);
  if (t.term && note) t.term.write(`\r\n\x1b[33m[${note}]\x1b[0m\r\n`);
  if (t.kind === 'files') t.browser?.disable('The connection closed. Use Reconnect to open it again.');
  closeSideFiles(t);
  if (t === active && panelName === 'files') renderFiles();
  renderTabs(); updateActions();
}

// ---------- terminal sessions ----------
hub.onData((sid, d) => {
  const t = tabs.find(x => x.sid === sid);
  if (t) { t.term?.write(d); t.histDirty = true; if (t !== active && !t.unread && t.state === 'live') { t.unread = true; renderTabs(); } } else (pending[sid] ??= []).push(d);
});
hub.onExit(sid => {
  const owner = tabs.find(x => x.sideBrowser?.sid === sid);
  if (owner) {
    closeSideFiles(owner);
    owner.sideError = 'The file connection closed.';
    if (active === owner && panelName === 'files') renderFiles();
    return;
  }
  const t = tabs.find(x => x.sid === sid);
  if (t) markDead(t, ['shell', 'wsl'].includes(t.conn?.type) ? 'Process exited. Press Enter to start it again.' : 'Session closed. Press Enter to reconnect.');
});

const isLocalPty = c => ['shell', 'wsl'].includes(c.type);
const pasteInto = async t => { try { const s = await navigator.clipboard.readText(); if (s) t.term.paste(s); } catch {} };
const copyFrom = t => { if (!t.term.hasSelection()) return false; navigator.clipboard.writeText(t.term.getSelection()); t.term.clearSelection(); return true; };
function zoomTerm(d) {
  const s = data.settings;
  s.fontSize = d ? Math.max(8, Math.min(32, (Number(s.fontSize) || 14) + d)) : 14;
  applySettings(); persist(); toast(`Terminal font size ${s.fontSize}`);
}

// ---------- terminal output kept between restarts ----------
// Saved per connection (or per local shell): the last 3000 lines with colors. Opening that
// connection again shows them above the new session, so you can scroll up to what you ran last.
const histKey = c => c.id && data.connections.includes(c) ? 'c-' + c.id
  : c.type === 'shell' ? 'shell-' + (c.shell || 'default')
  : c.type === 'wsl' ? 'wsl-' + (c.distro || 'default')
  : 'q-' + [c.type, c.username, c.host, c.port, c.serialPort].filter(Boolean).join('-');
const histRecord = t => ({ name: t.conn?.name || t.title, endedAt: Date.now(),
  data: t.ser.serialize({ scrollback: 3000, excludeAltBuffer: true, excludeModes: true }) });
function saveHist(t) {
  if (!t?.histKey || !t.term || !t.ser || !t.histDirty) return;
  t.histDirty = false;
  try { hub.historySave(t.histKey, histRecord(t)); } catch {}
}
setInterval(() => tabs.forEach(saveHist), 20000);
// Closing the app: save synchronously, an async message might not make it out in time.
window.addEventListener('beforeunload', () => {
  const items = tabs.filter(t => t.histKey && t.term && t.ser && t.histDirty).map(t => [t.histKey, histRecord(t)]);
  if (items.length) try { hub.historySaveSync(items); } catch {}
});
async function restoreHistory(t) {
  if (!t.histKey) return false;
  const rec = await hub.historyLoad(t.histKey);
  if (!rec?.data || !tabs.includes(t)) return false;
  // Wrap at the real width. A hidden or minimized window paints no frames, so don't wait on one.
  await new Promise(r => { requestAnimationFrame(r); setTimeout(r, 120); });
  fit(t);
  const w = (txt) => new Promise(r => t.term.write(txt, r));
  const when = new Date(rec.endedAt).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
  await w(rec.data + '\x1b[0m');
  await w(`\r\n\x1b[2m──── saved output from ${when} ────\x1b[0m\r\n`);
  // Windows shells clear the screen as they start: move the old output into the scrollback first.
  if (IS_WIN && isLocalPty(t.conn)) await w(`\x1b[${t.term.rows};1H` + '\r\n'.repeat(t.term.buffer.active.cursorY + 1));
  return true;
}
// The saved output of a connection, without connecting. Press Enter to connect.
async function showLastSession(c) {
  const t = makeTermTab(c);
  t.state = 'dead'; renderTabs(); updateActions();
  const had = await restoreHistory(t);
  t.term.write(`\x1b[33m[${had ? 'This is the saved output from your last session.' : 'No saved output for this connection yet.'} Press Enter to connect.]\x1b[0m\r\n`);
}
async function clearHistory(t) {
  await hub.historyClear(t.histKey);
  t.term?.clear(); t.histDirty = false;
  toast('Saved output cleared for ' + (t.conn?.name || t.title));
}

function makeTermTab(c) {
  const t = { id: uid(), kind: 'term', conn: c, title: c.name, color: connColor(c), sid: null, state: 'wait',
    el: h('div', { class: 'pane term', style: `--c:${connColor(c)}` }, h('div', { class: 'phead' }, h('i'), h('b', { class: 'ph-name' }, c.name), h('span', { class: 'ph-info' }), h('span', { class: 'grow' }), h('span', { class: 'ph-act' }))) };
  addTab(t);
  const s = data.settings, tbody = h('div', { class: 'tbody' });
  t.el.append(tbody);
  t.term = new Terminal({ fontFamily: '"Cascadia Mono", "JetBrains Mono", Consolas, "DejaVu Sans Mono", monospace', fontSize: Number(s.fontSize) || 14,
    cursorBlink: true, scrollback: 10000, theme: SCHEMES[s.scheme] || SCHEMES.Nord, allowProposedApi: true,
    // Local Windows shells run under ConPTY, which re-wraps lines itself; tell xterm so resizing
    // does not garble the PowerShell prompt.
    ...(IS_WIN && isLocalPty(c) && INFO.winBuild ? { windowsPty: { backend: 'conpty', buildNumber: INFO.winBuild } } : {}) });
  t.fit = new FitAddon.FitAddon();
  t.ser = new SerializeAddon.SerializeAddon(); t.term.loadAddon(t.ser);
  t.histKey = data.settings.keepHistory !== false && !c.noHistory ? histKey(c) : null;
  t.search = new SearchAddon.SearchAddon();
  t.term.loadAddon(t.fit); t.term.loadAddon(t.search);
  t.term.loadAddon(new WebLinksAddon.WebLinksAddon((e, uri) => hub.openExternal(uri)));
  t.term.open(tbody);

  const q = h('input', { placeholder: 'Find in terminal', spellcheck: 'false' });
  const box = h('div', { class: 'find', hidden: true }, q,
    h('button', { class: 'ib', title: 'Previous (Shift+Enter)', onclick: () => t.search.findPrevious(q.value) }, ico('up', 15)),
    h('button', { class: 'ib', title: 'Next (Enter)', onclick: () => t.search.findNext(q.value) }, ico('download', 15)),
    h('button', { class: 'ib', title: 'Close (Esc)', onclick: () => closeFind() }, ico('x', 15)));
  const closeFind = () => { box.hidden = true; t.search.clearDecorations?.(); t.term.focus(); };
  q.addEventListener('input', () => t.search.findNext(q.value, { incremental: true }));
  q.addEventListener('keydown', e => {
    if (e.key === 'Enter') { e.shiftKey ? t.search.findPrevious(q.value) : t.search.findNext(q.value); }
    if (e.key === 'Escape') closeFind();
  });
  tbody.append(box);
  t.openFind = () => { box.hidden = false; q.focus(); q.select(); };
  buildOverlay(t, tbody);

  t.term.onData(d => {
    if (t.sid) {
      hub.write(t.sid, d);
      if (d.includes('\r') && t.sideBrowser && panelName === 'files' && active === t) followTerm(t);
      return;
    }
    if (t.state === 'dead' && (d === '\r' || d === '\n')) restartTerm(t);
  });
  t.term.onResize(({ cols, rows }) => { if (t.sid) hub.resize(t.sid, cols, rows); if (t === active) updateStatus(); });
  t.term.attachCustomKeyEventHandler(e => {
    if (e.type !== 'keydown') return true;
    const k = e.key.toLowerCase(), c = e.ctrlKey && !e.altKey;
    if (e.ctrlKey && e.key === 'Tab') return false;
    if (e.ctrlKey && e.shiftKey && (e.key === 'PageUp' || e.key === 'PageDown')) return false;
    if (c && e.shiftKey && k === 'p') return false;
    if (c && !e.shiftKey && k === 'f') { e.preventDefault(); box.hidden = false; q.focus(); q.select(); return false; }
    // Copy: Ctrl+C with a selection (otherwise it is an interrupt), or Ctrl+Shift+C.
    if (c && k === 'c' && (e.shiftKey || t.term.hasSelection())) { e.preventDefault(); copyFrom(t); return false; }
    // Paste: Ctrl+V, Ctrl+Shift+V or Shift+Insert, like Windows Terminal.
    if ((c && k === 'v') || (e.shiftKey && e.key === 'Insert')) { e.preventDefault(); pasteInto(t); return false; }
    if (c && !e.shiftKey && (e.key === '=' || e.key === '+')) { e.preventDefault(); zoomTerm(1); return false; }
    if (c && !e.shiftKey && e.key === '-') { e.preventDefault(); zoomTerm(-1); return false; }
    if (c && !e.shiftKey && e.key === '0') { e.preventDefault(); zoomTerm(0); return false; }
    return true;
  });
  // Copy on select, like MobaXterm: highlighting text copies it, and right-click pastes.
  let copyTimer;
  t.term.onSelectionChange(() => {
    clearTimeout(copyTimer);
    if (data.settings.copyOnSelect === false || !t.term.hasSelection()) return;
    copyTimer = setTimeout(() => { const s = t.term.getSelection(); if (s) navigator.clipboard.writeText(s).catch(() => {}); }, 200);
  });
  t.el.addEventListener('contextmenu', e => {
    e.preventDefault();
    if (data.settings.copyOnSelect !== false) pasteInto(t); else if (!copyFrom(t)) pasteInto(t);
  });
  new ResizeObserver(() => fit(t)).observe(t.el);
  requestAnimationFrame(() => { fit(t); t.term.focus(); });
  return t;
}

// Prompts for a password when the connection has none saved. Returns the run config or null.
async function withPassword(c, run, ok = 'Connect') {
  const sshLike = ['ssh', 'sftp'].includes(c.type) && (c.auth || 'password') === 'password';
  const ftpUser = c.type === 'ftp' && c.username && !/^anonymous$/i.test(c.username);
  if ((!sshLike && !ftpUser) || c.password) return run;
  const saved = c.id && data.connections.includes(c);
  const r = await ask('Password', `Password for ${c.username ? c.username + '@' : ''}${c.host}`,
    { secret: true, ok, save: saved ? 'Save password for this connection' : null });
  if (r === null) return null;
  const pw = saved ? r.value : r;
  if (saved && r.save) { c.password = pw; persist(); }
  return { ...run, password: pw };
}

async function openConn(c) {
  if (c.id && data.connections.includes(c)) { c.lastUsed = Date.now(); persist(); renderHome(); }
  if (c.type === 'rdp' && window.__RDP_EMBED__) return openRdp(c);
  if (c.type === 'rdp' || c.type === 'xdmcp') {
    const r = await hub.extOpen(withGw(c));
    return r?.error ? toast(r.error, true) : toast(`Opened ${c.name} in its own window.`);
  }
  if (c.type === 'web') return c.viaId ? openWebVia(c) : openWeb(c.url, c, c.name);
  if (c.type === 'vnc') return openVnc(c);
  if (FILE_TYPES.includes(c.type)) return openFilesTab(c);
  const run = await withPassword(c, withGw(c));
  if (!run) return;
  const t = makeTermTab(c);
  await restoreHistory(t);
  startTerm(t, run);
}

// Starts (or restarts) the session behind a terminal tab, keeping its scrollback.
async function startTerm(t, run) {
  const c = t.conn;
  t.run = run; t.state = 'wait'; t.authFailed = false;
  renderTabs(); updateActions();
  if (!isLocalPty(c)) t.term.write(`Connecting to ${where(c)}…\r\n`);
  const s = data.settings;
  const r = await hub.termOpen({ ...run, cols: t.term.cols, rows: t.term.rows, name: c.name,
    log: !!(s.logAll || t.logging), logDir: s.logDir, logTs: s.logTs });
  if (!tabs.includes(t)) { if (r.id) hub.close(r.id); return; }
  t.logging = !!r.log; if (r.log) t.logFile = r.log;
  if (r.error) {
    t.authFailed = /authentication/i.test(r.error);
    t.term.write(`\r\n\x1b[31m${r.error}\x1b[0m\r\n`);
    markDead(t, 'Press Enter to try again.'); return;
  }
  t.sid = r.id; t.state = 'live';
  // Web tabs that went through this session keep working after a reconnect.
  if (t.webPartition && tabs.some(x => x.via?.partition === t.webPartition)) hub.webViaSession(r.id, t.webPartition);
  (pending[r.id] || []).forEach(d => t.term.write(d)); delete pending[r.id];
  hub.resize(r.id, t.term.cols, t.term.rows);
  renderTabs(); updateActions();
  if (t === active) {
    t.term.focus();
    if (panelName === 'files') renderFiles();
  }
}
async function restartTerm(t) {
  if (t.state !== 'dead' || t.restarting) return;
  t.restarting = true;
  try {
    let run = t.run || await withPassword(t.conn, withGw(t.conn));
    if (!run) return;
    // A wrong password would fail again, so ask for it once more.
    if (t.authFailed && !t.conn.password) { run = await withPassword(t.conn, { ...run, password: undefined }, 'Reconnect'); if (!run) return; }
    t.term.write('\r\n');
    await startTerm(t, run);
  } finally { t.restarting = false; }
}

// ---------- VNC ----------
async function openVnc(c) {
  const r = await hub.vncOpen(c);
  if (r.error) return toast(r.error, true);
  const screen = h('div', { class: 'vscreen' });
  const t = { id: uid(), kind: 'vnc', conn: c, title: c.name, color: connColor(c), vid: r.id, state: 'wait',
    el: h('div', { class: 'pane vnc', style: `--c:${connColor(c)}` }, h('div', { class: 'phead' }, h('i'), h('span', {}, c.name)), screen) };
  addTab(t);
  try {
    const { default: RFB } = await import('/vendor/novnc/core/rfb.js');
    const rfb = t.rfb = new RFB(screen, r.url, { credentials: c.password ? { password: c.password } : undefined });
    rfb.scaleViewport = true; rfb.focusOnClick = true;
    rfb.addEventListener('connect', () => { t.state = 'live'; renderTabs(); updateActions(); rfb.focus(); });
    rfb.addEventListener('disconnect', () => { t.state = 'dead'; t.rfb = null; renderTabs(); updateActions(); screen.replaceChildren(h('div', { class: 'msg' }, 'Disconnected. Use Reconnect to try again.')); });
    rfb.addEventListener('credentialsrequired', async () => {
      const p = await ask('VNC password', `Password for ${c.host}`, { secret: true, ok: 'Connect' });
      if (p === null) rfb.disconnect(); else { t.vncPassword = p; rfb.sendCredentials({ password: p }); }
    });
  } catch (err) {
    hub.vncClose(r.id); t.vid = null; t.state = 'dead'; renderTabs(); updateActions();
    screen.replaceChildren(h('div', { class: 'msg' }, 'Could not load the VNC viewer: ' + err.message));
  }
}

// ---------- embedded RDP ----------
// Browser KeyboardEvent.code -> [extended, scancode] (PC set 1, what the RDP server expects).
const RDP_KEYS = (() => {
  const m = {};
  const row = (codes, start) => codes.forEach((c, i) => { m[c] = [false, start + i]; });
  row(['Digit1','Digit2','Digit3','Digit4','Digit5','Digit6','Digit7','Digit8','Digit9','Digit0','Minus','Equal','Backspace','Tab','KeyQ','KeyW','KeyE','KeyR','KeyT','KeyY','KeyU','KeyI','KeyO','KeyP','BracketLeft','BracketRight','Enter','ControlLeft','KeyA','KeyS','KeyD','KeyF','KeyG','KeyH','KeyJ','KeyK','KeyL','Semicolon','Quote','Backquote','ShiftLeft','Backslash','KeyZ','KeyX','KeyC','KeyV','KeyB','KeyN','KeyM','Comma','Period','Slash','ShiftRight','NumpadMultiply','AltLeft','Space','CapsLock','F1','F2','F3','F4','F5','F6','F7','F8','F9','F10','NumLock','ScrollLock','Numpad7','Numpad8','Numpad9','NumpadSubtract','Numpad4','Numpad5','Numpad6','NumpadAdd','Numpad1','Numpad2','Numpad3','Numpad0','NumpadDecimal'], 0x02);
  m.IntlBackslash = [false, 0x56]; m.F11 = [false, 0x57]; m.F12 = [false, 0x58];
  Object.assign(m, { NumpadEnter: [true, 0x1C], ControlRight: [true, 0x1D], NumpadDivide: [true, 0x35], PrintScreen: [true, 0x37], AltRight: [true, 0x38],
    Home: [true, 0x47], ArrowUp: [true, 0x48], PageUp: [true, 0x49], ArrowLeft: [true, 0x4B], ArrowRight: [true, 0x4D], End: [true, 0x4F],
    ArrowDown: [true, 0x50], PageDown: [true, 0x51], Insert: [true, 0x52], Delete: [true, 0x53], MetaLeft: [true, 0x5B], MetaRight: [true, 0x5C], ContextMenu: [true, 0x5D] });
  return m;
})();

async function openRdp(c) {
  let run = withGw(c);
  if (!run.password) {
    const saved = c.id && data.connections.includes(c);
    const r = await ask('Password', `Password for ${c.username ? c.username + '@' : ''}${c.host}`, { secret: true, ok: 'Connect', save: saved ? 'Save password for this connection' : null });
    if (r === null) return;
    const pw = saved ? r.value : r;
    if (saved && r.save) { c.password = pw; persist(); }
    run = { ...run, password: pw };
  }
  const canvas = h('canvas', { class: 'rdpcv', tabindex: '0' });
  const msg = h('div', { class: 'msg' }, `Connecting to ${c.host}…`);
  const wrap = h('div', { class: 'rdpwrap' }, canvas, msg);
  const t = { id: uid(), kind: 'rdp', conn: c, title: c.name, color: connColor(c), state: 'wait', rdpId: null,
    el: h('div', { class: 'pane rdp', style: `--c:${connColor(c)}` },
      h('div', { class: 'phead' }, h('i'), h('span', {}, c.name), h('span', { class: 'grow' }),
        h('button', { class: 'sm', title: 'Send Ctrl+Alt+Del to the remote computer', onclick: () => { if (t.rdpId) hub.rdpInput(t.rdpId, [{ t: 'cad' }]); canvas.focus(); } }, 'Ctrl+Alt+Del'),
        h('button', { class: 'sm', title: 'Reconnect with the remote desktop sized to this window', onclick: () => { closeTab(t); openConn(c); } }, 'Fit to window')),
      wrap) };
  addTab(t);
  await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))); // let the pane get its size
  const box = wrap.getBoundingClientRect();
  const ctx = canvas.getContext('2d');
  const dead = text => {
    t.state = 'dead'; t.rdpId = null; renderTabs(); updateActions();
    msg.hidden = false; msg.replaceChildren(h('div', {}, text || 'Disconnected.'),
      h('button', { class: 'sm', style: 'margin-top:10px', onclick: async () => { const r = await hub.extOpen(withGw(c)); r?.error ? toast(r.error, true) : toast(`Opened ${c.name} in its own window.`); } }, 'Open in its own window instead'));
  };
  const onFrame = raw => {
    const buf = raw instanceof ArrayBuffer ? raw : new Uint8Array(raw).buffer;
    const dv = new DataView(buf), kind = dv.getUint8(0);
    if (kind === 1) {
      const x = dv.getUint16(1, true), y = dv.getUint16(3, true), w = dv.getUint16(5, true), hh = dv.getUint16(7, true);
      ctx.putImageData(new ImageData(new Uint8ClampedArray(buf, 9, w * hh * 4), w, hh), x, y);
    } else if (kind === 3) {
      playPcm(dv.getUint8(1), dv.getUint32(2, true), new Int16Array(buf, 6, Math.floor((buf.byteLength - 6) / 2)));
    } else if (kind === 2) {
      dead(new TextDecoder().decode(new Uint8Array(buf, 1)));
    }
  };
  // Sound: the server sends 16-bit PCM; it is scheduled back to back with Web Audio.
  let ac = null, nextAt = 0;
  const playPcm = (chs, rate, s16) => {
    try {
      ac = ac || new AudioContext();
      if (ac.state === 'suspended') ac.resume().catch(() => {});
      const n = Math.floor(s16.length / chs); if (!n) return;
      const ab = ac.createBuffer(chs, n, rate);
      for (let k = 0; k < chs; k++) { const d = ab.getChannelData(k); for (let i = 0; i < n; i++) d[i] = s16[i * chs + k] / 32768; }
      const src = ac.createBufferSource(); src.buffer = ab; src.connect(ac.destination);
      const at = Math.max(ac.currentTime + 0.06, nextAt); src.start(at); nextAt = at + ab.duration;
    } catch { /* no audio device */ }
  };
  canvas.addEventListener('pointerdown', () => { ac?.resume?.().catch(() => {}); });
  const r = await hub.rdpOpen(run, onFrame, Math.floor(box.width), Math.floor(box.height));
  if (!tabs.includes(t)) { if (r.id) hub.rdpClose(r.id); return; }
  if (r.error) return dead(r.error);
  t.rdpId = r.id; t.state = 'live';
  canvas.width = r.width; canvas.height = r.height;
  msg.hidden = true; renderTabs(); updateActions(); canvas.focus();

  // ---- input ----
  let q = [], sched = false;
  const down = new Set();
  const send = ev => {
    if (ev.t === 'mm') { const i = q.findIndex(e => e.t === 'mm'); if (i === q.length - 1 && i >= 0) q[i] = ev; else q.push(ev); } else q.push(ev);
    if (!sched) { sched = true; requestAnimationFrame(() => { sched = false; if (q.length && t.rdpId) hub.rdpInput(t.rdpId, q); q = []; }); }
  };
  const pos = e => {
    const rc = canvas.getBoundingClientRect(), s = Math.min(rc.width / canvas.width, rc.height / canvas.height);
    const ox = (rc.width - canvas.width * s) / 2, oy = (rc.height - canvas.height * s) / 2;
    return { x: Math.max(0, Math.min(canvas.width - 1, Math.round((e.clientX - rc.left - ox) / s))), y: Math.max(0, Math.min(canvas.height - 1, Math.round((e.clientY - rc.top - oy) / s))) };
  };
  canvas.addEventListener('mousemove', e => send({ t: 'mm', ...pos(e) }));
  canvas.addEventListener('mousedown', e => { canvas.focus(); e.preventDefault(); send({ t: 'mm', ...pos(e) }); send({ t: 'md', b: e.button }); });
  window.addEventListener('mouseup', e => { if (t.rdpId && document.activeElement === canvas) { send({ t: 'mm', ...pos(e) }); send({ t: 'mu', b: e.button }); } });
  canvas.addEventListener('contextmenu', e => e.preventDefault());
  canvas.addEventListener('wheel', e => {
    e.preventDefault();
    const k = e.deltaMode === 1 ? 40 : 1.2;
    if (e.deltaY) send({ t: 'wh', vert: true, v: Math.round(-e.deltaY * k) });
    if (e.deltaX) send({ t: 'wh', vert: false, v: Math.round(-e.deltaX * k) });
  }, { passive: false });
  canvas.addEventListener('keydown', e => {
    if (e.ctrlKey && (e.code === 'Tab' || (e.shiftKey && (e.code === 'PageUp' || e.code === 'PageDown')))) return; // switch tabs
    const k = RDP_KEYS[e.code]; if (!k) return;
    e.preventDefault(); e.stopPropagation();
    down.add(e.code); send({ t: 'kd', ext: k[0], sc: k[1] });
  });
  canvas.addEventListener('keyup', e => {
    const k = RDP_KEYS[e.code]; if (!k) return;
    e.preventDefault(); e.stopPropagation();
    down.delete(e.code); send({ t: 'ku', ext: k[0], sc: k[1] });
  });
  canvas.addEventListener('blur', () => { // don't leave Ctrl/Alt stuck on the remote side
    down.forEach(code => { const k = RDP_KEYS[code]; send({ t: 'ku', ext: k[0], sc: k[1] }); });
    down.clear();
  });
}

// ---------- web tabs ----------
const SEARCH = 'https://www.google.com/search?q=';
// Turns what was typed into a URL. Text with spaces is searched; IPs, single-word intranet
// names and host:port go over http (internal devices); other domains use https.
function toUrl(v) {
  v = (v || '').trim();
  if (!v) return '';
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(v) || /^(about|data|view-source):/i.test(v)) return v;
  if (/\s/.test(v)) return SEARCH + encodeURIComponent(v);
  const host = v.split(/[/?#]/)[0];
  const local = /^(localhost|\[[0-9a-f:]+\]|\d{1,3}(\.\d{1,3}){3})(:\d+)?$/i.test(host) || !host.includes('.') || /:\d+$/.test(host);
  return (local ? 'http://' : 'https://') + v;
}
const ERRS = {
  '-105': 'The server’s address could not be found. Check the spelling, or that you are on the right network or VPN.',
  '-102': 'The server refused the connection. Is the service running on that port?',
  '-118': 'The server took too long to respond.', '-7': 'The server took too long to respond.',
  '-106': 'You appear to be offline.', '-109': 'The address is unreachable from this computer.',
  '-312': 'Browsers block this port because it belongs to another protocol.',
  '-2': 'The page could not be loaded. Check the address, your connection, or that the server is running.',
  '-100': 'The connection was closed before the page loaded.', '-101': 'The connection was reset.',
  '-107': 'The server does not speak HTTPS on this port. Try http:// instead.'
};
const VIA_ERRS = {
  '-130': 'The SSH connection this tab goes through is closed. Reconnect that session, then try again.',
  '-120': 'The SSH server could not reach that address. Check the name and port, and that the server (or its VPN) can reach it.',
  '-121': 'The SSH server could not reach that address. Check the name and port, and that the server (or its VPN) can reach it.',
  '-105': 'The SSH server could not find that address. The name is looked up on the server, using its DNS and VPN.',
  '-102': 'The service refused the connection. Is it running on that port? “localhost” here means the SSH server itself.'
};
// Web tabs that go through an SSH connection, by browser partition: { label, color, partition, own, term, save }
const viaInfo = new Map();
// via: open the tab through an SSH connection (see openShellBrowser / openWebVia)
function openWeb(url, conn, title, via = null) {
  if (!window.__WEB_TABS__) { // phase 3 replaces this with in-app tabs (child webviews)
    const u = toUrl(url); if (u && /^https?:/i.test(u)) hub.openExternal(u);
    toast(via ? 'Browse via SSH is not available yet in this build.' : 'In-app web tabs are not ported yet; opened in your system browser.', !!via);
    return null;
  }
  const col = via ? via.color : conn ? connColor(conn) : GRAY, first = toUrl(url);
  const wv = hub.webview({ src: first || 'about:blank', partition: via?.partition });
  let ready = false, typed = '', zoom = 0;
  const safe = fn => (...a) => { try { return fn(...a); } catch {} };
  const inp = h('input', { class: 'url', value: first, placeholder: via ? `Address on ${via.label}’s network, e.g. http://localhost:8080` : 'Search or enter an address', spellcheck: 'false', autocomplete: 'off' });
  const viaChip = via ? h('span', { class: 'via', style: `--c:${via.color}`, title: `Everything in this tab goes through ${via.label}: its network, VPN and DNS. “localhost” means that server.` }, ico('link', 13), via.label) : null;
  const back = h('button', { class: 'ib', title: 'Back (Alt+Left)', disabled: true, onclick: safe(() => wv.goBack()) }, ico('back', 17));
  const fwd = h('button', { class: 'ib', title: 'Forward (Alt+Right)', disabled: true, onclick: safe(() => wv.goForward()) }, ico('chevron', 17));
  const reload = h('button', { class: 'ib', title: 'Reload (F5)', onclick: safe(() => t.loading ? wv.stop() : doReload()) }, ico('refresh', 16));
  const zoomLbl = h('button', { class: 'sm zoom', hidden: true, title: 'Reset zoom (Ctrl+0)', onclick: () => setZoom(0) });
  const prog = h('div', { class: 'wprog' });
  const err = h('div', { class: 'werr', hidden: true });
  // find in page
  const fq = h('input', { placeholder: 'Find in page', spellcheck: 'false' }), fcount = h('small', { class: 'fcount' });
  const find = (forward = true) => { if (fq.value) safe(() => wv.findInPage(fq.value, { forward, findNext: true }))(); };
  const closeFind = () => { fbox.hidden = true; fcount.textContent = ''; safe(() => wv.stopFindInPage('clearSelection'))(); safe(() => wv.focus())(); };
  const fbox = h('div', { class: 'find', hidden: true }, fq, fcount,
    h('button', { class: 'ib', title: 'Previous (Shift+Enter)', onclick: () => find(false) }, ico('up', 15)),
    h('button', { class: 'ib', title: 'Next (Enter)', onclick: () => find(true) }, ico('download', 15)),
    h('button', { class: 'ib', title: 'Close (Esc)', onclick: closeFind }, ico('x', 15)));
  fq.addEventListener('input', () => { if (fq.value) safe(() => wv.findInPage(fq.value))(); else { fcount.textContent = ''; safe(() => wv.stopFindInPage('clearSelection'))(); } });
  fq.addEventListener('keydown', e => { if (e.key === 'Enter') find(!e.shiftKey); if (e.key === 'Escape') closeFind(); });
  wv.addEventListener('found-in-page', e => { fcount.textContent = e.result.matches ? `${e.result.activeMatchOrdinal}/${e.result.matches}` : 'No matches'; });

  const phTitle = h('span', {}, title || url || 'New tab');
  const t = { id: uid(), kind: 'web', conn, via, title: title || url || 'New tab', color: col, sid: null, url: first, wv,
    el: h('div', { class: 'pane web', style: `--c:${col}` },
      h('div', { class: 'phead' }, h('i'), phTitle),
      h('div', { class: 'webbar' }, back, fwd, reload, viaChip, inp, zoomLbl,
        h('button', { class: 'ib', title: 'Website logins', onclick: () => openSiteLogins(wv, via, conn) }, ico('key', 16)),
        h('button', { class: 'ib', title: via ? `Open in system browser (not through ${via.label})` : 'Open in system browser', onclick: safe(() => hub.openExternal(wv.getURL())) }, ico('external', 16)), prog),
      h('div', { class: 'wbody' }, wv, err, fbox)) };

  // The address the person last asked for. A page that failed to load leaves the webview blank, so
  // reloading must go back to this address instead of reloading the blank page.
  let goal = first;
  const doReload = (hard = false) => {
    const u = goal || t.url;
    if ((t.failed || !t.url || t.url === 'about:blank') && u && u !== 'about:blank') return go(u);
    hideErr(); hard ? wv.reloadIgnoringCache() : wv.reload();
  };
  const go = v => {
    const u = toUrl(v ?? inp.value); if (!u) return;
    typed = (v ?? inp.value).trim(); goal = u;
    inp.value = u; inp.blur(); hideErr(); setLoading(true);
    if (ready) safe(() => wv.loadURL(u).catch(() => {}))(); else wv.src = u;
    safe(() => wv.focus())();
  };
  const setUrl = u => {
    if ((!u || u === 'about:blank') && t.url && t.url !== 'about:blank') return; // keep the address after a failed load
    if (via?.save && /^https?:/i.test(u) && via.save.webUrl !== u) { via.save.webUrl = u; persist(); }
    t.url = u; if (document.activeElement !== inp) inp.value = u === 'about:blank' ? '' : u; if (t === active) updateStatus(); };
  const setTitle = s => { t.title = s || t.url || 'New tab'; phTitle.textContent = t.title; renderTabs(); };
  const navState = safe(() => { back.disabled = !wv.canGoBack(); fwd.disabled = !wv.canGoForward(); });
  const setLoading = on => {
    t.loading = on; prog.classList.toggle('on', on);
    reload.replaceChildren(ico(on ? 'x' : 'refresh', 16)); reload.title = on ? 'Stop (Esc)' : 'Reload (F5)';
    renderTabs();
  };
  const setZoom = z => { zoom = Math.max(-5, Math.min(5, z)); safe(() => wv.setZoomLevel(zoom))(); zoomLbl.hidden = !zoom; zoomLbl.textContent = Math.round(Math.pow(1.2, zoom) * 100) + '%'; };
  function hideErr() { err.hidden = true; t.failed = false; t.state = 'live'; }
  function showErr(e) {
    t.failed = true; t.state = 'dead';
    const single = typed && !/\s/.test(typed) && !/[.:/]/.test(typed);
    const isCert = e.errorCode <= -200 && e.errorCode > -300;
    err.replaceChildren(h('div', { class: 'werr-in' },
      ico(isCert ? 'lock' : 'warn', 34),
      h('h2', {}, isCert ? 'The connection is not secure' : 'This page can’t be reached'),
      h('p', {}, isCert ? 'The site’s certificate was rejected.' : (via && VIA_ERRS[e.errorCode]) || ERRS[e.errorCode] || 'Something went wrong while loading the page.'),
      h('code', {}, `${e.validatedURL || t.url}\n${e.errorDescription || 'ERR ' + e.errorCode}`),
      h('div', { class: 'row' },
        h('button', { class: 'primary', onclick: () => go(e.validatedURL || t.url) }, 'Try again'),
        single ? h('button', { onclick: () => go(SEARCH + encodeURIComponent(typed)) }, `Search the web for “${typed}”`) : null,
        /^https:/i.test(e.validatedURL || '') && e.errorCode === -107 ? h('button', { onclick: () => go(e.validatedURL.replace(/^https:/i, 'http:')) }, 'Try http://') : null)));
    err.hidden = false;
    setTitle(isCert ? 'Not secure' : 'Can’t reach page');
  }
  t.focusUrl = () => { inp.focus(); inp.select(); };
  t.webAction = act => safe(() => {
    switch (act) {
      case 'reload': doReload(); break;
      case 'hardreload': doReload(true); break;
      case 'back': if (wv.canGoBack()) wv.goBack(); break;
      case 'forward': if (wv.canGoForward()) wv.goForward(); break;
      case 'url': t.focusUrl(); break;
      case 'find': fbox.hidden = false; fq.focus(); fq.select(); break;
      case 'close': closeTab(t); break;
      case 'newtab': openWeb('', null, 'New tab'); break;
      case 'zoomin': setZoom(zoom + 1); break;
      case 'zoomout': setZoom(zoom - 1); break;
      case 'zoomreset': setZoom(0); break;
      case 'devtools': wv.isDevToolsOpened() ? wv.closeDevTools() : wv.openDevTools(); break;
    }
  })();

  inp.addEventListener('focus', () => requestAnimationFrame(() => inp.select()));
  inp.addEventListener('keydown', e => {
    if (e.key === 'Enter') go();
    if (e.key === 'Escape') { inp.value = t.url === 'about:blank' ? '' : t.url || ''; if (t.loading) safe(() => wv.stop())(); else safe(() => wv.focus())(); }
  });
  wv.addEventListener('dom-ready', () => { if (!ready) { ready = true; t.wcId = safe(() => wv.getWebContentsId())(); } navState(); });
  wv.addEventListener('did-start-loading', () => setLoading(true));
  wv.addEventListener('did-stop-loading', () => { setLoading(false); navState(); });
  wv.addEventListener('did-start-navigation', e => { if (e.isMainFrame && !e.isInPlace) hideErr(); });
  wv.addEventListener('did-navigate', e => { setUrl(e.url); navState(); });
  wv.addEventListener('did-navigate-in-page', e => { if (e.isMainFrame) { setUrl(e.url); navState(); } });
  wv.addEventListener('did-fail-load', e => { if (!e.isMainFrame || e.errorCode === -3) return; setUrl(e.validatedURL || t.url); showErr(e); });
  wv.addEventListener('page-title-updated', e => setTitle(e.title));
  wv.addEventListener('page-favicon-updated', e => { t.favicon = e.favicons?.[0] || null; renderTabs(); });
  wv.addEventListener('render-process-gone', () => showErr({ errorCode: 0, errorDescription: 'The page crashed', validatedURL: t.url }));
  addTab(t);
  if (!first) requestAnimationFrame(() => inp.focus());
  return t;
}

// Extra sign-in questions from an SSH server (one-time codes, Duo, password changes).
function sshPrompt(id, info) {
  return new Promise(resolve => {
    const d = $('#dlg2'); d.className = 'narrow';
    const inputs = info.prompts.map(p => p.echo ? h('input', { autocomplete: 'off', spellcheck: 'false' }) : pwField());
    const val = x => (x.input || x).value;
    let sent = false;
    const reply = v => { if (!sent) { sent = true; hub.promptReply(id, v); } };
    d.replaceChildren(h('form', { class: 'dlg', onsubmit: e => { e.preventDefault(); reply(inputs.map(val)); d.close(); } },
      h('h2', {}, info.name || 'Sign in'),
      h('p', { class: 'lead' }, `${info.host} asks for more information to sign in.`),
      info.instructions ? h('p', { class: 'lead', style: 'white-space:pre-wrap' }, info.instructions) : null,
      h('div', { class: 'body' }, ...info.prompts.map((p, i) => h('label', { class: 'fld' }, p.prompt.trim().replace(/:$/, '') || 'Answer', inputs[i]))),
      h('div', { class: 'foot' }, h('button', { type: 'button', onclick: () => d.close() }, 'Cancel'), h('button', { class: 'primary' }, 'Continue'))));
    d.onclose = () => { reply(null); resolve(); };
    d.showModal(); (inputs[0]?.input || inputs[0])?.focus();
  });
}

// HTTP authentication prompt for web tabs (basic/digest auth on routers, Jenkins, proxies…).
function webLogin(id, info) {
  return new Promise(resolve => {
    const d = $('#dlg2'); d.className = 'narrow';
    const user = h('input', { autocomplete: 'off', spellcheck: 'false' }), pf = pwField();
    let sent = false;
    const reply = (u, p) => { if (!sent) { sent = true; hub.loginReply(id, u, p); } };
    d.replaceChildren(h('form', { class: 'dlg', onsubmit: e => { e.preventDefault(); reply(user.value, pf.input.value); d.close(); } },
      h('h2', {}, info.proxy ? 'Proxy sign-in' : 'Sign in'),
      h('p', { class: 'lead' }, `${info.host} asks for a username and password${info.realm ? ` (“${info.realm}”)` : ''}.`),
      h('div', { class: 'body' },
        h('label', { class: 'fld' }, 'Username', user), h('label', { class: 'fld' }, 'Password', pf),
        info.scheme === 'basic' && !info.proxy ? h('small', { class: 'note' }, 'This site uses basic authentication. Over plain http the password is sent unencrypted.') : null),
      h('div', { class: 'foot' }, h('button', { type: 'button', onclick: () => d.close() }, 'Cancel'), h('button', { class: 'primary' }, 'Sign in'))));
    d.onclose = () => { reply(null); resolve(); };
    d.showModal(); user.focus();
  });
}

// A web tab that goes through the active SSH tab's connection, so it sees what the server sees:
// its DNS, its VPN, internal hosts, and its own "localhost".
async function openShellBrowser(t = active, url) {
  if (!(t?.kind === 'term' && t.conn?.type === 'ssh' && t.sid)) return toast('Open an SSH session first.', true);
  const partition = t.webPartition ??= 'ssh-' + t.id;
  const r = await hub.webViaSession(t.sid, partition);
  if (r.error) return toast(r.error, true);
  const saved = data.connections.includes(t.conn) ? t.conn : null;
  const via = { label: t.conn.name, color: connColor(t.conn), partition, term: t, save: saved };
  viaInfo.set(partition, via);
  const start = url ?? saved?.webUrl ?? '';
  return openWeb(start, t.conn, start || 'New tab', via);
}
// A saved web page set to open through an SSH connection. Uses that connection's terminal tab if
// one is open, otherwise opens a connection just for browsing (closed with its last tab).
async function openWebVia(c) {
  const g = data.connections.find(x => x.id === c.viaId);
  if (!g) { toast(`The SSH connection ${c.name} used is gone. Direct browsing blocked.`, true); return; }
  const live = tabs.find(t => t.kind === 'term' && t.conn === g && t.sid);
  if (live) return openShellBrowser(live, c.url).then(t => { if (t) { t.conn = c; t.title = c.name; renderTabs(); } });
  const partition = 'via-' + g.id;
  if (!viaInfo.get(partition)?.own) {
    const run = await withPassword(g, withGw(g));
    if (!run) return;
    toast(`Connecting to ${g.name}…`);
    const r = await hub.webViaConnection(run, partition);
    if (r.error) return toast(r.error, true);
    viaInfo.set(partition, { label: g.name, color: connColor(g), partition, own: true, term: null, save: null });
  }
  openWeb(c.url, c, c.name, viaInfo.get(partition));
}

// ---------- remote files ----------
// One file browser per files session. The side panel shows a compact one for the active SSH tab
// (a separate SFTP connection); SFTP, FTP and S3 connections open a full one in their own tab.
const fmtDate = ms => {
  if (!ms) return '';
  const d = new Date(ms);
  return d.toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' }) + ' ' + d.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });
};
const shq = p => `'${String(p).replace(/'/g, `'\\''`)}'`;
function fileBrowser(sid, { compact = false, term = null } = {}) {
  const b = { sid, dir: '', up: '', sel: null };
  let seq = 0, dead = false;
  const ok = r => { if (r?.error) { toast(r.error, true); return false; } return !!r && !r.canceled; };
  const btn = (icon, title, fn, size = 17) => h('button', { class: 'ib', title, onclick: fn }, ico(icon, size));
  const pathIn = h('input', { class: 'fb-path', spellcheck: 'false', placeholder: 'Path', 'aria-label': 'Folder path', onkeydown: e => { if (e.key === 'Enter') b.load(e.target.value.trim()); } });
  const list = h('div', { class: 'fb-list', tabindex: '0', role: 'listbox', 'aria-label': 'Files' });
  const nav = [btn('up', 'Parent folder (Backspace)', () => b.load(b.up)), btn('home', 'Home folder', () => b.load('')), btn('refresh', 'Refresh (F5)', () => b.load(b.dir), 16)];
  const acts = [btn('newfolder', 'New folder', () => mkdir()), btn('upload', 'Upload files', () => upload(null))];
  const follow = term ? h('button', { class: 'ib' + (data.settings.followFolder ? ' on' : ''), title: 'Follow the terminal’s folder', 'aria-pressed': String(!!data.settings.followFolder),
    onclick: () => {
      const on = data.settings.followFolder = !data.settings.followFolder; persist();
      follow.classList.toggle('on', on); follow.setAttribute('aria-pressed', String(on));
      if (on) followTerm(term, true);
    } }, ico('link', 16)) : null;
  const status = compact ? null : h('div', { class: 'fb-status' });
  const uploads = h('div', { class: 'fb-uploads', 'aria-label': 'Uploads' });
  let uploadQueue = Promise.resolve(), picking = false;
  const el = h('div', { class: 'fb ' + (compact ? 'compact' : 'full') },
    compact ? h('div', { class: 'fb-bar' }, pathIn) : h('div', { class: 'fb-bar' }, ...nav, pathIn, ...acts),
    compact ? h('div', { class: 'fb-tools' }, ...nav, follow, h('span', { class: 'grow' }), ...acts) : null,
    compact ? null : h('div', { class: 'fb-row fb-head' }, h('span', {}, 'Name'), h('span', {}, 'Size'), h('span', {}, 'Modified')),
    list, uploads, status);

  async function upload(paths) {
    if (dead) return;
    const dir = b.dir;
    if (!dir || el.classList.contains('busy')) return toast('Wait for the folder to finish opening.');
    if (!paths) {
      if (picking) return;
      picking = true;
      try { paths = await hub.filesPick(); }
      catch (err) { return toast(String(err), true); }
      finally { picking = false; }
    }
    if (!dead && term && active === term && panelName === 'files') term.term.focus();
    if (dead || !paths?.length) return;
    const filename = paths[0].split(/[\\/]/).pop();
    const label = h('span', { class: 'fb-upload-name' }, filename);
    const detail = h('small', {}, 'Queued');
    const bar = h('progress', { max: 100, 'aria-label': 'Upload progress' });
    const row = h('div', { class: 'fb-upload', title: dir }, label, bar, detail);
    uploads.append(row);
    uploadQueue = uploadQueue.then(async () => {
      if (dead) { row.remove(); return; }
      detail.textContent = 'Preparing upload…';
      try {
        const r = await hub.filesPut(sid, dir, paths, ({ name, number, count, bytes, size, bytesPerSecond }) => {
          label.textContent = count > 1 ? `${number} of ${count} · ${name}` : name;
          bar.setAttribute('aria-label', 'Uploading ' + name);
          const percent = size ? Math.min(100, Math.floor(bytes / size * 100)) : 0;
          bar.value = percent;
          const progress = bytes >= size ? `Finishing · ${fmtSize(bytes)}` : `${percent}% · ${fmtSize(bytes)} / ${fmtSize(size)}`;
          detail.textContent = `${progress} · ${fmtSize(bytesPerSecond)}/s`;
        });
        if (!dead && ok(r)) toast(`Uploaded ${r.count} file${r.count === 1 ? '' : 's'} · ${fmtSize(r.bytesPerSecond)}/s average`);
      } catch (err) {
        if (!dead) toast(String(err), true);
      } finally {
        row.remove();
        if (!dead && b.dir === dir && !el.classList.contains('busy')) b.load(dir);
      }
    });
  }
  async function download(item) {
    toast(`Downloading ${item.name}…`);
    const r = await hub.filesGet(sid, item.path, item.name);
    if (ok(r) && r.saved) toast('Saved to ' + r.saved);
  }
  async function edit(item) {
    if ((item.size || 0) > 20 * 1048576 && !await confirmBox('Open a large file', `${item.name} is ${fmtSize(item.size)}. Download it and open it anyway?`, 'Open')) return;
    toast(`Opening ${item.name}…`);
    const r = await hub.filesEdit(sid, item.path, item.name, data.settings.editor || '');
    if (ok(r)) toast(`Opened ${item.name}. Every time you save it, it uploads to the server.`);
  }
  async function mkdir() {
    const n = (await ask('New folder', 'Folder name'))?.trim(); if (!n) return;
    if (ok(await hub.filesMkdir(sid, b.dir, n))) b.load(b.dir);
  }
  async function rename(item) {
    const n = (await ask('Rename', 'New name', { value: item.name }))?.trim(); if (!n || n === item.name) return;
    if (ok(await hub.filesMv(sid, item.path, n))) b.load(b.dir);
  }
  async function remove(item) {
    if (!await confirmBox('Delete ' + (item.dir ? 'folder' : 'file'), `“${item.name}” will be deleted from the server.`)) return;
    if (ok(await hub.filesRm(sid, item.path, item.dir))) b.load(b.dir);
  }
  const cdHere = p => { if (!term?.sid) return; hub.write(term.sid, `cd ${shq(p)}\r`); activate(term); };
  const open = item => item.dir ? b.load(item.path) : download(item);
  const select = row => {
    list.querySelectorAll('.sel').forEach(x => { x.classList.remove('sel'); x.setAttribute('aria-selected', 'false'); });
    row.classList.add('sel'); row.setAttribute('aria-selected', 'true'); row.scrollIntoView({ block: 'nearest' }); b.sel = row.item;
  };
  const itemMenu = (e, item) => ctx(e, [
    ...(item.dir ? [{ label: 'Open', icon: 'folder', fn: () => b.load(item.path) }]
      : [{ label: 'Edit', icon: 'pencil', hint: 'uploads on save', fn: () => edit(item) }, { label: 'Download…', icon: 'download', fn: () => download(item) }]),
    ...(term && item.dir ? [{ label: 'cd here in the terminal', icon: 'terminal', fn: () => cdHere(item.path) }] : []),
    { label: 'Copy path', icon: 'copy', fn: () => navigator.clipboard.writeText(item.path) },
    '-',
    { label: 'Rename…', hint: 'F2', fn: () => rename(item) },
    { label: 'Delete…', hint: 'Del', fn: () => remove(item) }]);
  list.addEventListener('contextmenu', e => {
    if (e.target.closest('.fb-row') || dead) return;
    ctx(e, [{ label: 'New folder…', icon: 'newfolder', fn: mkdir }, { label: 'Upload files…', icon: 'upload', fn: () => upload(null) },
      { label: 'Refresh', icon: 'refresh', hint: 'F5', fn: () => b.load(b.dir) },
      ...(term ? [{ label: 'cd here in the terminal', icon: 'terminal', fn: () => cdHere(b.dir) }] : [])]);
  });
  list.addEventListener('keydown', e => {
    if (dead) return;
    const rows = [...list.querySelectorAll('.fb-row')], i = rows.findIndex(r => r.item === b.sel), s = b.sel;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { const n = rows[Math.max(0, Math.min(rows.length - 1, i + (e.key === 'ArrowDown' ? 1 : -1)))]; if (n) select(n); }
    else if (e.key === 'Enter' && s) open(s);
    else if (e.key === 'Delete' && s) remove(s);
    else if (e.key === 'F2' && s) rename(s);
    else if (e.key === 'Backspace') b.load(b.up);
    else if (e.key === 'F5') b.load(b.dir);
    else return;
    e.preventDefault();
  });
  el.addEventListener('dragover', e => { if (dead) return; e.preventDefault(); el.classList.add('drop'); });
  el.addEventListener('dragleave', e => { if (!el.contains(e.relatedTarget)) el.classList.remove('drop'); });
  el.addEventListener('drop', e => {
    e.preventDefault(); el.classList.remove('drop');
    const paths = [...e.dataTransfer.files].map(f => hub.pathFor(f)).filter(Boolean);
    if (paths.length && !dead) upload(paths);
  });

  el.upload = paths => { if (paths.length && !dead) upload(paths); }; // called by bridge.js for files dropped on the window

  function render(items) {
    b.sel = null;
    const sorted = [...items].sort((x, y) => (y.dir - x.dir) || x.name.localeCompare(y.name, undefined, { sensitivity: 'base', numeric: true }));
    list.replaceChildren(...(sorted.length ? sorted.map(item => {
      const row = h('div', { class: 'fb-row' + (item.dir ? ' d' : ''), title: item.path, role: 'option', 'aria-selected': 'false',
        onclick: () => select(row), ondblclick: () => open(item), oncontextmenu: e => { select(row); itemMenu(e, item); } },
        h('div', { class: 'n' }, ico(item.dir ? 'folder' : 'file', 16), h('span', {}, item.name)),
        h('small', {}, item.dir ? '' : fmtSize(item.size || 0)),
        compact ? null : h('small', {}, fmtDate(item.mtime)));
      row.item = item;
      return row;
    }) : [h('div', { class: 'hint' }, 'This folder is empty. Drop files here to upload them.')]));
    if (status) {
      const nd = sorted.filter(i => i.dir).length, nf = sorted.length - nd;
      status.textContent = `${nd} folder${nd === 1 ? '' : 's'}, ${nf} file${nf === 1 ? '' : 's'}  ·  Double-click to open or download, right-click to edit`;
    }
  }
  b.load = async d => {
    if (dead) return;
    const my = ++seq; el.classList.add('busy');
    const r = await hub.filesList(sid, d);
    if (my !== seq || dead) return;
    el.classList.remove('busy');
    if (r.error) return toast(r.error, true);
    b.dir = r.dir; b.up = r.parent || r.dir; pathIn.value = r.dir;
    render(r.items);
  };
  b.disable = msg => { dead = true; el.classList.add('dead'); list.replaceChildren(h('div', { class: 'hint' }, msg)); };
  b.el = el;
  return b;
}

// Side panel: the files of the active SSH tab.
function closeSideFiles(t) {
  clearTimeout(t.followTimer);
  if (t.sideBrowser) {
    t.sideBrowser.disable('Folder closed.');
    hub.close(t.sideBrowser.sid);
  }
  t.sideBrowser = null;
  t.sideOpening = null;
  t.sideError = '';
}

async function openSideFiles(t) {
  const shell = t.sid;
  t.sideOpening = shell;
  try {
    const r = await hub.filesOpen({ ...t.run, type: 'sftp' });
    if (t.sideOpening !== shell || !tabs.includes(t)) {
      if (r.id) hub.close(r.id);
      return;
    }
    if (r.error) throw new Error(r.error);
    const b = t.sideBrowser = fileBrowser(r.id, { compact: true, term: t });
    const cwd = data.settings.followFolder ? await hub.sshCwd(shell).catch(() => null) : null;
    if (t.sideBrowser === b) b.load(cwd || r.home);
  } catch (err) {
    if (t.sideOpening === shell) t.sideError = err.message || String(err);
  } finally {
    if (t.sideOpening === shell) {
      t.sideOpening = null;
      if (active === t && panelName === 'files') renderFiles();
    }
  }
}

function renderFiles() {
  const el = $('#p-files'), t = active;
  if (t?.kind === 'files') {
    el.replaceChildren(h('div', { class: 'p-title' }, 'Remote files'),
      h('div', { class: 'hint' }, 'This tab is a file browser already. Right-click a file to edit, download, rename or delete it.'));
    return;
  }
  if (!(t?.kind === 'term' && t.conn?.type === 'ssh' && t.sid)) {
    el.replaceChildren(h('div', { class: 'p-title' }, 'Remote files'),
      h('div', { class: 'hint' }, 'Open an SSH session and its files show up here. Double-click to open a folder or download a file, right-click to edit it, or drop files onto the list to upload.'));
    return;
  }
  if (!t.sideBrowser) {
    if (!t.sideOpening && !t.sideError) openSideFiles(t);
    el.replaceChildren(h('div', { class: 'p-title' }, 'Remote files'),
      h('div', { class: 'hint' }, t.sideError || 'Connecting to files…',
        t.sideError ? h('button', { onclick: () => { t.sideError = ''; renderFiles(); } }, 'Retry') : null));
    return;
  }
  followTerm(t, true);
  if (!el.contains(t.sideBrowser.el)) el.replaceChildren(h('div', { class: 'p-title' }, 'Remote files', h('small', {}, t.title)), t.sideBrowser.el);
}
// Moves the side panel to the shell's current folder (after Enter is pressed in the terminal).
function followTerm(t, now = false) {
  if (!data.settings.followFolder || !t?.sideBrowser || t.conn?.type !== 'ssh') return;
  clearTimeout(t.followTimer);
  t.followTimer = setTimeout(async () => {
    if (!t.sid || !t.sideBrowser) return;
    const p = await hub.sshCwd(t.sid);
    if (p && t.sideBrowser && p !== t.sideBrowser.dir) t.sideBrowser.load(p);
  }, now ? 0 : 700);
}

// A tab with a full file browser, for SFTP, FTP and S3 connections.
async function openFilesTab(c) {
  const run = await withPassword(c, withGw(c));
  if (!run) return;
  const body = h('div', { class: 'fbody' }, h('div', { class: 'msg' }, `Connecting to ${where(c)}…`));
  const t = { id: uid(), kind: 'files', conn: c, run, title: c.name, color: connColor(c), sid: null, state: 'wait',
    el: h('div', { class: 'pane files', style: `--c:${connColor(c)}` }, h('div', { class: 'phead' }, h('i'), h('span', {}, c.name)), body) };
  addTab(t);
  const r = await hub.filesOpen(run);
  if (!tabs.includes(t)) { if (r.id) hub.close(r.id); return; }
  if (r.error) {
    t.state = 'dead';
    body.replaceChildren(h('div', { class: 'msg' }, h('div', {}, r.error),
      h('button', { class: 'primary', style: 'margin-top:12px', onclick: () => { closeTab(t); openConn(c); } }, 'Try again')));
    renderTabs(); updateActions(); return;
  }
  t.sid = r.id; t.state = 'live';
  t.browser = fileBrowser(r.id);
  body.replaceChildren(t.browser.el);
  t.browser.load(r.home);
  renderTabs(); updateActions();
}

// ---------- snippets ----------
function renderSnippets() {
  const el = $('#p-snip');
  const rows = (data.snippets || []).map(s => h('div', {
    class: 'row-item click', title: 'Click to run in the active terminal',
    onclick: () => runSnippet(s, true),
    oncontextmenu: e => ctx(e, [
      { label: 'Run in active terminal', fn: () => runSnippet(s, true) },
      { label: 'Paste without running', fn: () => runSnippet(s, false) },
      { label: 'Edit…', fn: () => snippetDialog(s) },
      '-',
      { label: 'Delete', fn: () => { data.snippets = data.snippets.filter(x => x !== s); persist(); renderSnippets(); } }
    ])
  }, ico('snippet', 17), h('div', { class: 'meta' }, h('span', { class: 'nm' }, s.name), h('span', { class: 'sub mono' }, s.cmd))));
  el.replaceChildren(
    h('div', { class: 'p-head' }, h('div', { class: 'p-title', style: 'padding:0;flex:1' }, 'Snippets'), h('button', { class: 'ib add', title: 'New snippet', onclick: () => snippetDialog() }, ico('plus', 16))),
    h('div', { style: 'flex:1;overflow:auto' }, ...(rows.length ? rows : [h('div', { class: 'hint' }, 'Save commands you type often. Click one to run it in the active terminal. Right-click to paste it without running.')])));
}
function runSnippet(s, enter) {
  const t = active;
  if (!t || t.kind !== 'term' || !t.sid) return toast('Open a terminal tab first.', true);
  hub.write(t.sid, s.cmd + (enter ? '\r' : '')); t.term.focus();
}
function snippetDialog(s) {
  const d = $('#dlg2'); d.className = 'narrow';
  const name = h('input', { value: s?.name || '', placeholder: 'Disk usage' }), cmd = h('textarea', { rows: 3, class: 'mono', placeholder: 'df -h' }, s?.cmd || '');
  d.replaceChildren(h('form', { class: 'dlg', onsubmit: e => {
    e.preventDefault();
    if (!cmd.value.trim()) return;
    const v = { id: s?.id || uid(), name: name.value.trim() || cmd.value.trim().slice(0, 30), cmd: cmd.value.trim() };
    if (s) Object.assign(s, v); else (data.snippets ??= []).push(v);
    persist(); renderSnippets(); d.close();
  } },
    h('h2', {}, s ? 'Edit snippet' : 'New snippet'),
    h('div', { class: 'body' }, h('label', { class: 'fld' }, 'Name', name), h('label', { class: 'fld' }, 'Command', cmd)),
    h('div', { class: 'foot' }, h('button', { type: 'button', onclick: () => d.close() }, 'Cancel'), h('button', { class: 'primary' }, 'Save'))));
  d.onclose = null; d.showModal(); name.focus();
}

// ---------- tunnels ----------
const tunDesc = t => t.type === 'D' ? `SOCKS proxy on :${t.listenPort}` : t.type === 'R' ? `Remote :${t.listenPort} → ${t.destHost || '127.0.0.1'}:${t.destPort}` : `Local :${t.listenPort} → ${t.destHost || '127.0.0.1'}:${t.destPort}`;
// One tunnel drawn as a path: where the traffic enters, the SSH server it crosses, where it leaves.
function tunFlow(c, t, on) {
  const node = (cap, txt) => h('div', { class: 'fnode', title: txt }, h('small', {}, cap), h('span', {}, txt));
  const link = label => h('div', { class: 'flink' + (on ? ' on' : ''), title: label || '' }, label ? h('small', {}, label) : null);
  const dest = `${t.destHost || '127.0.0.1'}:${t.destPort}`;
  const parts = t.type === 'D' ? [node('You', `:${t.listenPort}`), link('socks'), node('Server', c.name), link(), node('Web', 'any host')]
    : t.type === 'R' ? [node('Remote', `:${t.listenPort}`), link('rev'), node('Server', c.name), link(), node('You', dest)]
    : [node('You', `:${t.listenPort}`), link(), node('Server', c.name), link(), node('Target', dest)];
  return h('div', { class: 'flow' }, ...parts);
}
async function renderTunnels() {
  const el = $('#p-tunnels');
  (await hub.tunnelRunning()).forEach(id => runningT.add(id));
  updateTunBtn();
  const list = data.connections.filter(c => c.type === 'ssh' && c.tunnels?.length);
  el.replaceChildren(h('div', { class: 'p-title' }, 'Tunnels', h('small', {}, `${runningT.size} running`)),
    h('div', { class: 'hint' }, 'Run a connection’s tunnels in the background, without opening a terminal. Add tunnels in a connection’s settings.'),
    h('div', { style: 'flex:1;overflow:auto;padding-bottom:10px' }, ...(list.length ? list.map(c => {
      const on = runningT.has(c.id);
      return h('div', { class: 'tuncard' + (on ? ' on' : ''), style: `--c:${connColor(c)}` },
        h('div', { class: 'tunhead' }, tag(c), h('b', { class: 'nm' }, c.name), h('span', { class: 'tunst' }, h('i', { class: 'dot' + (on ? ' on' : '') }), on ? 'running' : 'stopped'),
          h('button', { class: 'sm' + (on ? '' : ' primary'), onclick: async () => {
            if (on) { await hub.tunnelStop(c.id); runningT.delete(c.id); return renderTunnels(); }
            const run = await withPassword(c, withGw(c), 'Start');
            if (!run) return;
            const r = await hub.tunnelStart(run);
            if (r.error) return toast(r.error, true);
            runningT.add(c.id); if (r.logs?.length) toast(r.logs.join('\n'));
            renderTunnels();
          } }, on ? 'Stop' : 'Start')),
        ...c.tunnels.map(t => tunFlow(c, t, on)));
    }) : [h('div', { class: 'hint' }, 'No connection has tunnels yet.')])));
}

// ---------- split & multi-exec ----------
function toggleSplit() {
  splitMode = !splitMode;
  $('#aSplit').classList.toggle('on', splitMode);
  layout();
}
function toggleMulti() {
  const me = $('#mexec');
  me.hidden = !me.hidden;
  $('#aMulti').classList.toggle('on', !me.hidden);
  if (me.hidden) return;
  const send = inp => {
    if (!inp.value) return;
    tabs.filter(t => t.kind === 'term' && t.sid && t.mx !== false).forEach(t => hub.write(t.sid, inp.value + '\r'));
    inp.value = '';
  };
  const inp = h('input', { class: 'cmd', placeholder: 'Command to send to the selected terminals', spellcheck: 'false', onkeydown: e => { if (e.key === 'Enter') send(e.target); } });
  me.replaceChildren(inp, h('div', { id: 'mxChips' }), h('button', { class: 'primary', onclick: () => send(inp) }, 'Send'),
    h('button', { class: 'ib', title: 'Close', onclick: toggleMulti }, ico('x', 16)));
  renderMexec(); inp.focus();
}
function renderMexec() {
  const box = $('#mxChips'); if (!box || $('#mexec').hidden) return;
  const terms = tabs.filter(t => t.kind === 'term' && t.sid);
  box.replaceChildren(...(terms.length ? terms.map(t => h('span', { class: 'chip' + (t.mx === false ? '' : ' on'), style: `--c:${t.color}`,
    onclick: () => { t.mx = t.mx === false; renderMexec(); } }, h('i'), t.title)) : [h('span', { class: 'sub' }, 'No connected terminals')]));
}

// ---------- tools ----------
function openTools() {
  const kt = h('select', {}, h('option', { value: 'ed25519' }, 'Ed25519 (recommended)'), h('option', { value: 'rsa' }, 'RSA 4096'));
  const cm = h('input', { placeholder: 'you@laptop' }), ppf = pwField({ placeholder: 'Optional' }), pp = ppf.input;
  const out = h('textarea', { readonly: true, rows: 3, class: 'mono', hidden: true });
  const host = h('input', { placeholder: 'host or IP' }), spec = h('input', { value: '22,80,443,3389,5900,8000-8100' }), found = h('div', { class: 'found' });
  const gen = h('button', { class: 'primary', type: 'button', onclick: async () => {
    gen.disabled = true; toast('Generating key…');
    const r = await hub.keygen({ type: kt.value, comment: cm.value, passphrase: pp.value }); gen.disabled = false;
    if (r.error) return toast(r.error, true);
    if (r.canceled) return;
    out.value = r.pub; out.hidden = false; toast('Saved to ' + r.path);
  } }, 'Generate and save…');
  const scan = h('button', { type: 'button', class: 'primary', onclick: async () => {
    if (!host.value.trim()) return toast('Enter a host to scan.', true);
    scan.disabled = true; found.replaceChildren(h('span', { style: 'border:0;background:none;color:var(--mute)' }, 'Scanning…'));
    const open = await hub.portscan(host.value.trim(), spec.value, 800); scan.disabled = false;
    found.replaceChildren(...(open.length ? open.map(p => h('span', {}, String(p))) : [h('span', { style: 'border:0;background:none;color:var(--mute)' }, 'No open ports found.')]));
  } }, 'Scan');
  const d = openDlg(h('div', { class: 'dlg' }, h('h2', {}, 'Tools'),
    h('div', { class: 'body' },
      h('div', { class: 'sect' }, 'SSH key generator'),
      h('div', { class: 'grid' }, h('label', { class: 'fld' }, 'Type', kt), h('label', { class: 'fld' }, 'Comment', cm), h('label', { class: 'fld wide' }, 'Passphrase', ppf)),
      h('div', { class: 'row' }, gen), out,
      h('div', { class: 'sect', style: 'margin-top:8px' }, 'Port scanner'),
      h('div', { class: 'grid' }, h('label', { class: 'fld' }, 'Host', host), h('label', { class: 'fld' }, 'Ports', spec)),
      h('div', { class: 'row' }, scan), found),
    h('div', { class: 'foot' }, h('button', { onclick: () => d.close() }, 'Close'))));
}

// ---------- connection editor ----------
async function editConn(c, preset = {}, { onSaved } = {}) {
  const isNew = !c;
  const m = c ? structuredClone(c) : { type: 'ssh', port: 22, auth: 'password', color: '', tunnels: [], folder: '', ...preset };
  let type = m.type, color = m.color || '';
  let tunnels = (m.tunnels || []).map(t => ({ ...t }));
  const distros = await wslDistros();
  const F = [], is = (...ts) => ty => ts.includes(ty);
  const input = (name, props = {}) => h('input', { name, value: m[name] ?? '', autocomplete: 'off', spellcheck: 'false', ...props });
  const select = (name, opts, val) => h('select', { name }, ...opts.map(([v, l]) => h('option', { value: v, selected: String(v) === String(val ?? opts[0][0]) }, l)));
  const fld = (label, control, show, cls = '') => { const el = h('label', { class: 'fld ' + cls }, label, control); F.push({ el, show }); return el; };
  const chk = (label, name, show) => { const el = h('label', { class: 'fld check' }, h('input', { type: 'checkbox', name, checked: !!m[name] }), label); F.push({ el, show }); return el; };

  const portEl = input('port', { type: 'number' });
  const authSel = select('auth', [['password', 'Password'], ['key', 'Private key'], ['agent', 'SSH agent / Pageant']], m.auth || 'password');
  const keyPath = input('keyPath');
  const serialDl = h('datalist', { id: 'serialPorts' });
  hub.serialList().then(l => l.forEach(p => serialDl.append(h('option', { value: p.path }, p.info || p.path))));
  const folderDl = h('datalist', { id: 'folderList' }, ...Object.keys(data.folders).map(n => h('option', { value: n })));
  const others = data.connections.filter(x => x.type === 'ssh' && x !== c);
  const hostTypes = is('ssh', 'telnet', 'rdp', 'vnc', 'xdmcp', 'mosh', 'rsh', 'sftp', 'ftp');
  const sshLike = ty => ty === 'ssh' || ty === 'sftp';

  const tuns = h('div', {});
  const drawTunnels = () => tuns.replaceChildren(...tunnels.map((t, i) => {
    const ty = h('select', { onchange: e => { t.type = e.target.value; drawTunnels(); } },
      ...[['L', 'Local'], ['R', 'Remote'], ['D', 'SOCKS']].map(([v, l]) => h('option', { value: v, selected: v === t.type }, l)));
    return h('div', { class: 'tun' }, ty,
      h('input', { type: 'number', placeholder: t.type === 'R' ? 'Server port' : 'Local port', value: t.listenPort ?? '', oninput: e => t.listenPort = e.target.value }),
      h('input', { placeholder: t.type === 'R' ? 'Local host' : 'Target host', value: t.destHost ?? '', disabled: t.type === 'D', oninput: e => t.destHost = e.target.value }),
      h('input', { type: 'number', placeholder: 'Port', value: t.destPort ?? '', disabled: t.type === 'D', oninput: e => t.destPort = e.target.value }),
      h('button', { type: 'button', class: 'ib', title: 'Remove', onclick: () => { tunnels.splice(i, 1); drawTunnels(); } }, ico('x', 15)));
  }));
  const tunBlock = h('div', { class: 'wide' }, h('div', { class: 'sect', style: 'margin-bottom:8px' }, 'Tunnels'), tuns,
    h('button', { type: 'button', class: 'sm', onclick: () => { tunnels.push({ type: 'L', listenPort: '', destHost: '127.0.0.1', destPort: '' }); drawTunnels(); } }, 'Add tunnel'));
  F.push({ el: tunBlock, show: is('ssh') }); drawTunnels();

  const sws = h('div', { class: 'swatches' });
  const drawSw = () => sws.replaceChildren(
    h('button', { type: 'button', class: 'sw none' + (!color ? ' on' : ''), title: 'Inherit from folder', onclick: () => { color = ''; drawSw(); } }),
    ...PRESETS.map(([col, label]) => h('button', { type: 'button', class: 'sw' + (color === col ? ' on' : ''), style: `--c:${col}`, title: label, onclick: () => { color = col; drawSw(); } })));
  drawSw();

  const typeBar = h('div', { class: 'types', role: 'radiogroup', 'aria-label': 'Connection type' });
  // Two even rows of seven: things that open a terminal, then everything else.
  const TYPE_GROUPS = [['Terminal', ['ssh', 'telnet', 'mosh', 'rsh', 'serial', 'wsl', 'shell']], ['Desktop, files and web', ['rdp', 'vnc', 'xdmcp', 'sftp', 'ftp', 's3', 'web']]];
  const chip = k => h('button', { type: 'button', class: 'ty' + (k === type ? ' on' : ''), role: 'radio', 'aria-checked': String(k === type), title: TYPES[k].label, onclick: () => pickType(k) },
    h('span', { class: 'tile' }, TYPES[k].badge), h('span', { class: 'tl' }, TYPES[k].short || TYPES[k].label));
  const drawTypes = () => typeBar.replaceChildren(...TYPE_GROUPS.flatMap(([label, keys]) =>
    [h('div', { class: 'tygrp' }, label), ...keys.filter(k => IS_WIN || k !== 'wsl').map(chip)]));
  const pickType = k => {
    const old = TYPES[type].port;
    if (!portEl.value || Number(portEl.value) === old) portEl.value = TYPES[k].port ?? '';
    type = k; drawTypes(); sync();
  };

  const always = () => true;
  const sect = (label, show) => { const el = h('div', { class: 'sect wide' }, label); F.push({ el, show }); return el; };
  const pwd = name => pwField({ name, value: m[name] ?? '' });
  const winShells = shellList();
  const grid = h('div', { class: 'grid g4' },
    // where to connect
    fld('Host', input('host', { placeholder: 'Hostname or IP address' }), hostTypes, 's3'),
    fld('Port', portEl, is('ssh', 'telnet', 'rdp', 'vnc', 'mosh', 'sftp', 'ftp'), 's1'),
    fld('Endpoint', input('endpoint', { placeholder: 'Empty for Amazon S3, or https://minio.example.com:9000' }), is('s3'), 'wide'),
    fld('Region', input('region', { placeholder: 'us-east-1' }), is('s3')),
    fld('Bucket', input('bucket', { placeholder: 'Empty to list all your buckets' }), is('s3')),
    fld('Access key ID', input('accessKey'), is('s3')),
    fld('Secret access key', pwd('secretKey'), is('s3')),
    fld('URL', input('url', { placeholder: 'https://example.com or 192.168.1.1:8080' }), is('web'), 'wide'),
    fld('Open through', select('viaId', [['', 'This computer’s network'], ...others.map(x => [x.id, 'SSH: ' + x.name])], m.viaId || ''), is('web'), 'wide'),
    h('small', { class: 'note wide vianote' }, 'Through an SSH connection, the page uses that server’s network: its DNS, VPN and internal hosts. “localhost” then means the server.'),
    fld('Serial port', h('span', { class: 'row' }, input('serialPort', { list: 'serialPorts', placeholder: IS_WIN ? 'COM3' : '/dev/ttyUSB0' }), serialDl), is('serial')),
    fld('Baud rate', input('baud', { type: 'number', placeholder: '115200' }), is('serial')),
    fld('Data bits', select('dataBits', [[8, '8'], [7, '7'], [6, '6'], [5, '5']], m.dataBits || 8), is('serial'), 's1'),
    fld('Stop bits', select('stopBits', [[1, '1'], [2, '2']], m.stopBits || 1), is('serial'), 's1'),
    fld('Parity', select('parity', [['none', 'None'], ['even', 'Even'], ['odd', 'Odd'], ['mark', 'Mark'], ['space', 'Space']], m.parity || 'none'), is('serial'), 's1'),
    fld('Flow control', select('flow', [['none', 'None'], ['rtscts', 'RTS/CTS']], m.flow || 'none'), is('serial'), 's1'),
    fld('Distribution', select('distro', distros.length ? distros.map(n => [n, n]) : [['', 'Default distribution']], m.distro || ''), is('wsl')),
    fld('Shell', IS_WIN ? select('shell', winShells, m.shell && winShells.some(s => s[0] === m.shell) ? m.shell : winShells[0][0]) : input('shell', { placeholder: 'Blank uses your default shell' }), is('shell')),
    fld('Starting folder', input('cwd', { placeholder: 'Your home folder' }), is('shell')),
    fld('Screen size', input('resolution', { placeholder: '1280x800' }), is('xdmcp')),
    // login
    fld('Username', input('username', { placeholder: 'e.g. root' }), is('ssh', 'rdp', 'wsl', 'mosh', 'rsh', 'sftp', 'ftp')),
    fld('Authentication', authSel, sshLike),
    fld('Password', pwd('password'), (ty, au) => ['rdp', 'vnc', 'ftp'].includes(ty) || (sshLike(ty) && au === 'password')),
    fld('Key file', h('span', { class: 'row' }, keyPath, h('button', { type: 'button', onclick: async () => { const p = await hub.pickFile(); if (p) keyPath.value = p; } }, 'Browse…')), (ty, au) => sshLike(ty) && au === 'key'),
    fld('Key passphrase', pwd('passphrase'), (ty, au) => sshLike(ty) && au === 'key'),
    h('small', { class: 'note wide pwnote' }, 'Leave the password empty to be asked each time. Saved passwords are encrypted by your operating system.'),
    // options
    sect('Options', is('ssh', 'wsl', 'shell', 'mosh', 'rsh', 'rdp', 'sftp', 'ftp')),
    fld('Jump host', select('gatewayId', [['', 'None (connect directly)'], ...others.map(x => [x.id, x.name])], m.gatewayId || ''), sshLike),
    chk('Use FTPS (FTP over TLS)', 'ftps', is('ftp')),
    fld('Run on connect', input('startup', { placeholder: 'e.g. cd /var/log' }), is('ssh', 'wsl', 'shell', 'mosh', 'rsh')),
    chk('Do not save or show terminal history for this connection', 'noHistory', is('ssh', 'telnet', 'serial', 'wsl', 'shell', 'mosh', 'rsh')),
    chk('Forward X11, so graphical programs (firefox, xterm…) open on this PC. Needs an X server running here, such as VcXsrv with access control disabled.', 'x11', is('ssh')),
    fld('X server address', input('x11Display', { placeholder: 'localhost:0' }), is('ssh')),
    chk('Full screen', 'fullscreen', is('rdp')), chk('Admin session', 'admin', is('rdp')), chk('Use all monitors', 'multimon', is('rdp')),
    fld('Shared folder', h('span', { class: 'row' }, input('shareFolder', { placeholder: 'Optional: a folder the remote computer can open' }), h('button', { type: 'button', onclick: async () => { const p = await hub.pickFolder(''); if (p) { const el = grid.querySelector('[name=shareFolder]'); if (el) el.value = p; } } }, 'Browse…')), is('rdp'), 'wide'),
    chk('Make the shared folder read-only (Windows only)', 'shareReadOnly', is('rdp')),
    chk('Do not share the clipboard', 'rdpNoClipboard', is('rdp')), chk('Do not play remote sound', 'rdpNoAudio', is('rdp')),
    tunBlock,
    // how it shows up
    sect('Display', always),
    fld('Name', input('name', { placeholder: 'Defaults to the host' }), always),
    fld('Folder', h('span', { class: 'row' }, input('folder', { list: 'folderList', placeholder: 'e.g. Servers' }), folderDl), always),
    h('div', { class: 'fld wide' }, 'Color', sws, h('small', {}, 'Shows on the connection list, its tab and a frame around the session. Folders pass their color down.')),
    fld('Notes', input('notes'), always, 'wide'));
  const pwNote = grid.querySelector('.pwnote');
  F.push({ el: pwNote, show: (ty, au) => (sshLike(ty) && au === 'password') || ty === 'ftp' });
  F.push({ el: grid.querySelector('.vianote'), show: ty => ty === 'web' });
  const sync = () => F.forEach(({ el, show }) => { el.hidden = !show(type, authSel.value); });
  authSel.onchange = sync;
  portEl.value = m.port ?? TYPES[type].port ?? '';
  drawTypes(); sync();

  const d = openDlg(h('form', { class: 'dlg', onsubmit: e => {
    e.preventDefault();
    const o = {};
    for (const { el, show } of F) if (show(type, authSel.value)) el.querySelectorAll('[name]').forEach(x => o[x.name] = x.type === 'checkbox' ? x.checked : x.value);
    if (hostTypes(type) && !o.host?.trim()) return toast('Enter a host.', true);
    if (type === 'serial' && !o.serialPort?.trim()) return toast('Enter a serial port.', true);
    if (type === 'web' && !o.url?.trim()) return toast('Enter a URL.', true);
    if (type === 's3' && (!o.accessKey?.trim() || !o.secretKey)) return toast('Enter the access key ID and secret access key.', true);
    if (o.port !== undefined) o.port = Number(o.port) || TYPES[type].port;
    ['baud', 'dataBits', 'stopBits'].forEach(k => { if (o[k] !== undefined) o[k] = Number(o[k]) || undefined; });
    o.type = type; o.color = color; o.folder = (o.folder || '').trim();
    o.tunnels = type === 'ssh' ? tunnels.filter(t => t.listenPort) : [];
    o.name = (o.name || '').trim() || o.host || o.bucket || o.serialPort || o.url || TYPES[type].label;
    if (o.folder && !data.folders[o.folder]) data.folders[o.folder] = {};
    let target = c;
    if (isNew) { target = { id: uid() }; data.connections.push(target); }
    Object.keys(target).forEach(k => { if (!/^(id|lastUsed|web[A-Z].*)$/.test(k)) delete target[k]; });
    Object.assign(target, o);
    if (isNew || o.color) ensureColors(true); // colors are on from the first connection you create
    persist(); renderTree(); d.close();
    onSaved?.(target);
    checkReach(target);
    if (e.submitter?.value === 'go') openConn(target);
  } },
    h('h2', {}, isNew ? 'New connection' : 'Edit connection'),
    typeBar,
    h('div', { class: 'body' }, grid),
    h('div', { class: 'foot' }, h('button', { type: 'button', onclick: () => d.close() }, 'Cancel'),
      h('button', { value: 'save' }, 'Save'), h('button', { value: 'go', class: 'primary' }, 'Save and connect'))), 'editor');
  [...grid.querySelectorAll('input, select')].find(x => x.offsetParent)?.focus();
}

// ---------- import from other apps ----------
function mergeImport(r, from) {
  const key = c => [c.type, c.host || c.serialPort || c.url, c.port, c.username, c.name].join('|').toLowerCase();
  const have = new Set(data.connections.map(key));
  let added = 0, dup = 0;
  for (const c of r.connections || []) {
    if (have.has(key(c))) { dup++; continue; }
    have.add(key(c));
    data.connections.push({ ...c, id: uid(), color: '' });
    if (c.folder && !data.folders[c.folder]) data.folders[c.folder] = {};
    added++;
  }
  persist(); renderTree(); checkReach();
  const extra = [dup && `${dup} already in your list`, r.skipped && `${r.skipped} of a type LinkShell can't open`].filter(Boolean);
  toast([`Imported ${added} connection${added === 1 ? '' : 's'} from ${from}` + (extra.length ? ` (skipped ${extra.join(', ')})` : '') + '.', ...(r.warnings || [])].join('\n'), !added && !dup);
}
async function importPutty() {
  const r = await hub.importPutty();
  if (r.error) return toast(r.error, true);
  mergeImport(r, 'PuTTY');
}
async function importMremote() {
  let r = await hub.importMremote();
  while (r?.needPassword) {
    if (r.error) toast(r.error, true);
    const pw = await ask('mRemoteNG master password', 'This connections file is protected with a master password', { secret: true, ok: 'Import' });
    if (pw === null) return;
    r = await hub.importMremote(r.file, pw);
  }
  if (!r || r.canceled) return;
  if (r.error) return toast(r.error, true);
  mergeImport(r, 'mRemoteNG');
}
async function importMoba() {
  const r = await hub.importMoba();
  if (!r || r.canceled) return;
  if (r.error) return toast(r.error, true);
  mergeImport(r, 'MobaXterm');
}

// ---------- settings ----------
function openSettings(start = 'Appearance') {
  const s = data.settings;
  const apply = () => { applySettings(); persist(); renderTree(); };
  const chk = (k, label) => h('label', { class: 'fld check' }, h('input', { type: 'checkbox', checked: !!s[k], onchange: e => { s[k] = e.target.checked; apply(); } }), label);
  const sample = h('div', { class: 'sample' });
  const drawSample = () => {
    const th = SCHEMES[s.scheme] || SCHEMES.Nord, sp = (c, t) => h('span', { style: `color:${c}` }, t);
    sample.style.background = th.background; sample.style.color = th.foreground; sample.style.fontSize = Math.min(Number(s.fontSize) || 14, 18) + 'px';
    sample.replaceChildren(sp(th.green, 'admin@web-01'), ':', sp(th.blue, '~/deploy'), '$ ls -la\n', sp(th.blue, 'releases/'), '  ', sp(th.cyan, 'current -> releases/42'), '  ', sp(th.yellow, 'warning: disk 91%'), '  ', sp(th.red, 'error: 1 failed'));
  };
  const sections = {
    'Appearance': () => [
      h('div', { class: 'fld' }, 'App theme', h('div', { class: 'themes', role: 'radiogroup', 'aria-label': 'App theme' },
        ...Object.entries(THEMES).map(([k, t]) => {
          const [bg, panel, accent, term, green, text] = t.pv;
          return h('button', { type: 'button', class: 'thm' + (k === s.uiTheme ? ' on' : ''), role: 'radio', 'aria-checked': String(k === s.uiTheme),
            onclick: () => { setTheme(k); show('Appearance'); } },
            h('span', { class: 'pv', style: `background:${bg}` },
              h('span', { class: 't', style: `background:${panel}` }, h('i', { style: `background:${accent}` })),
              h('span', { class: 's', style: `background:${panel}` }),
              h('span', { class: 'm', style: `background:${term}` }, h('i', { style: `background:${green};width:70%` }), h('i', { style: `background:${text};width:45%;opacity:.7` }))),
            h('b', {}, t.label), h('small', {}, t.note));
        }))),
      h('div', { class: 'grid' },
        h('label', { class: 'fld' }, 'Terminal colors', h('select', { onchange: e => { s.scheme = e.target.value; apply(); drawSample(); } },
          ...Object.keys(SCHEMES).map(n => h('option', { value: n, selected: n === s.scheme }, n)))),
        h('label', { class: 'fld' }, 'Terminal font size', h('input', { type: 'number', min: 8, max: 32, value: s.fontSize, oninput: e => { s.fontSize = Number(e.target.value) || 14; apply(); drawSample(); } }))),
      h('small', { class: 'note' }, 'Picking an app theme also picks its matching terminal colors. You can change them here afterwards. The theme is also one click away in the status bar.'),
      h('label', { class: 'fld check' }, h('input', { type: 'checkbox', checked: s.reachLights !== false, onchange: e => { s.reachLights = e.target.checked; persist(); renderTree(); if (s.reachLights) checkReach(); } }),
        'Status lights in the connection list (each server’s port is checked once a minute)'),
      h('label', { class: 'fld check' }, h('input', { type: 'checkbox', checked: s.copyOnSelect !== false, onchange: e => { s.copyOnSelect = e.target.checked; persist(); } }),
        'Copy text as soon as it is selected in a terminal (right-click then pastes, like MobaXterm)'),
      sample],
    'Color coding': () => [
      h('p', { class: 'lead', style: 'padding:0' }, 'Give each connection or folder a color so they are easy to tell apart.'),
      chk('colorCoding', 'Use colors (master switch)'),
      chk('tabColors', 'Color the tabs'), chk('treeColors', 'Color the connection list'), chk('termTint', 'Draw a colored frame around sessions')],
    'Files and logs': () => {
      const logDir = h('input', { value: s.logDir || '', placeholder: INFO.logDir || 'Documents\\LinkShell logs', spellcheck: 'false', onchange: e => { s.logDir = e.target.value.trim(); persist(); } });
      const editor = h('input', { value: s.editor || '', placeholder: 'The program set for each file type', spellcheck: 'false', onchange: e => { s.editor = e.target.value.trim(); persist(); } });
      return [
        h('div', { class: 'sect' }, 'Terminal history'),
        h('label', { class: 'fld check' }, h('input', { type: 'checkbox', checked: s.keepHistory !== false, onchange: e => { s.keepHistory = e.target.checked; persist(); } }),
          'Remember each terminal’s output after LinkShell or the PC restarts'),
        h('small', { class: 'note' }, 'The last 3000 lines of each connection are stored on this PC, encrypted with your Windows account, and shown above the next session. Right-click a connection and choose Show last session to read them without connecting.'),
        h('div', { class: 'row' }, h('button', { type: 'button', onclick: async () => {
          if (!await confirmBox('Clear saved output', 'The saved terminal output of every connection will be deleted from this PC.', 'Clear')) return;
          await hub.historyClear(); toast('Saved terminal output cleared');
        } }, 'Clear all saved output…')),
        h('div', { class: 'sect', style: 'margin-top:8px' }, 'Session logs'),
        chk('logAll', 'Save every terminal session to a log file'),
        chk('logTs', 'Start each line with the time'),
        h('label', { class: 'fld' }, 'Log folder', h('span', { class: 'row' }, logDir,
          h('button', { type: 'button', onclick: async () => { const p = await hub.pickFolder(s.logDir || INFO.logDir); if (p) { logDir.value = s.logDir = p; persist(); } } }, 'Browse…'),
          h('button', { type: 'button', onclick: () => hub.logsOpen(s.logDir) }, 'Open'))),
        h('small', { class: 'note' }, 'Logs are plain text with colors removed, one file per session. To log a single session, right-click its tab and choose Log this session to a file.'),
        h('div', { class: 'sect', style: 'margin-top:8px' }, 'Remote files'),
        h('label', { class: 'fld' }, 'Open remote files with', h('span', { class: 'row' }, editor,
          h('button', { type: 'button', onclick: async () => { const p = await hub.pickProgram(); if (p) { editor.value = s.editor = p; persist(); } } }, 'Browse…'))),
        h('small', { class: 'note' }, 'Right-click a file in the file browser and choose Edit. It opens on this computer and uploads back to the server every time you save. Leave this empty to use the program set for that file type, for example Notepad++ or VS Code.'),
        chk('followFolder', 'Remote files panel follows the terminal’s current folder (Linux servers)')];
    },
    'Data': () => [
      h('div', { class: 'bk-card' }, ico('lock', 26), h('div', { class: 'meta' }, h('b', {}, 'Backup and restore'),
        h('small', { class: 'note', style: 'display:block' }, 'Moving to another PC? Save everything (connections, folders, snippets, settings and, if you choose, saved passwords) into one file protected by a passphrase you set.')),
        h('span', { class: 'row' }, h('button', { class: 'primary', onclick: openBackup }, 'Back up…'), h('button', { onclick: openRestore }, 'Restore…'))),
      h('div', { class: 'sect', style: 'margin-top:8px' }, 'Plain exports'),
      h('p', { class: 'lead', style: 'padding:0' }, 'Exports never include passwords. Saved passwords are encrypted with your operating system’s secure storage when available.'),
      h('div', { class: 'row' },
        h('button', { onclick: () => openExportDialog(data.connections) }, 'Export connections…'),
        h('button', { onclick: async () => {
          const i = await hub.importData();
          if (!i?.connections) return toast('Nothing imported.', true);
          i.connections.forEach(c => data.connections.push({ ...c, id: uid() }));
          data.folders = { ...i.folders, ...data.folders }; persist(); renderTree(); toast(`Imported ${i.connections.length} connection(s).`);
        } }, 'Import connections…')),
      h('div', { class: 'sect', style: 'margin-top:8px' }, 'Bring connections from other apps'),
      h('div', { class: 'row' },
        IS_WIN ? h('button', { onclick: importPutty }, 'Import from PuTTY') : null,
        h('button', { onclick: importMremote }, 'Import from mRemoteNG…'),
        h('button', { onclick: importMoba }, 'Import from MobaXterm…')),
      h('small', { class: 'note' }, 'PuTTY sessions are read from the registry, including their tunnels. mRemoteNG reads your confCons.xml or an exported .xml file, with folders and saved passwords. MobaXterm reads MobaXterm.ini or a .mxtsessions export, with folders. MobaXterm keeps saved passwords in its separate encrypted password manager; .mxtsessions does not carry them. Connections you already have are skipped.')]
  };
  const pane = h('div', { class: 'scont' }), nav = h('div', { class: 'snav' });
  const show = name => {
    nav.querySelectorAll('button').forEach(b => b.classList.toggle('on', b.textContent === name));
    pane.replaceChildren(...sections[name]()); if (name === 'Appearance') drawSample();
  };
  nav.replaceChildren(...Object.keys(sections).map(n => h('button', { onclick: () => show(n) }, n)));
  const d = openDlg(h('div', { class: 'dlg' }, h('h2', {}, 'Settings'), h('div', { class: 'sgrid' }, nav, pane),
    h('div', { class: 'foot' }, h('button', { class: 'primary', onclick: () => d.close() }, 'Done'))));
  show(start);
}

// ---------- init ----------

// ---------- terminal header strip, reconnect overlay ----------
const fmtUp = ms => { const s = Math.floor(ms / 1000), p = n => String(n).padStart(2, '0'); return `${p(Math.floor(s / 3600))}:${p(Math.floor(s % 3600 / 60))}:${p(s % 60)}`; };
function updatePhead(t) {
  const hd = t.kind === 'term' && t.el?.querySelector('.phead'); if (!hd) return;
  if (t.state === 'live') { t.wasLive = true; t.since ??= Date.now(); } else t.since = null;
  hd.dataset.state = t.state || 'live';
  const c = t.conn, local = isLocalPty(c), ms = local ? null : latencyOf(c);
  hd.querySelector('.ph-info').textContent = [local ? '' : where(c), ms != null ? ms + ' ms' : '', t.since ? 'up ' + fmtUp(Date.now() - t.since) : '', t.term && t.state === 'live' ? `${t.term.cols}×${t.term.rows}` : ''].filter(Boolean).join('  ·  ');
  const sig = `${t.state}|${!!t.logging}|${!!t.sid}|${c.type}|${splitMode}`;
  if (t._psig === sig) return;
  t._psig = sig;
  const b = (icon, label, title, fn, on) => h('button', { class: 'sm ph-b' + (on ? ' on' : ''), title, onclick: e => { e.stopPropagation(); fn(); } }, ico(icon, 13), h('span', {}, label));
  hd.querySelector('.ph-act').replaceChildren(...[
    b('split', 'Split', 'Show all tabs side by side', toggleSplit, splitMode),
    b('search', 'Find', 'Find in terminal (Ctrl+F)', () => { activate(t); t.openFind?.(); }),
    c.type === 'ssh' ? b('folder', 'Files', 'Browse this server’s files', () => { activate(t); switchPanel('files'); }) : null,
    t.sid ? b('file', t.logging ? 'Stop log' : 'Rec', 'Save this session to a log file', () => toggleLog(t), t.logging) : null,
    t.state === 'dead' ? b('refresh', 'Reconnect', 'Reconnect (or press Enter in the terminal)', () => { activate(t); reconnectActive(); }) : null].filter(Boolean));
}
function buildOverlay(t, tbody) {
  const local = isLocalPty(t.conn), go = () => { activate(t); reconnectActive(); };
  t.ov = h('div', { class: 'deadov', hidden: true, tabindex: '0', onkeydown: e => { const k = e.key.toLowerCase(); if (k === 'r' || k === 'enter') { e.preventDefault(); go(); } } },
    h('div', { class: 'deadov-in' }, ico('bolt', 40), h('h2', {}, local ? 'Session ended' : 'Connection lost'),
      h('p', { class: 'mono' }, t.conn.name + (where(t.conn) ? '  ·  ' + where(t.conn) : '')),
      h('div', { class: 'row' },
        h('button', { class: 'primary', onclick: go }, 'Reconnect ', h('kbd', {}, 'R')),
        data.connections.includes(t.conn) ? h('button', { onclick: () => editConn(t.conn) }, 'Edit connection') : null,
        h('button', { onclick: () => { t.ovHidden = true; updateOverlay(t); t.term.focus(); } }, 'Show output'),
        h('button', { onclick: () => closeTab(t) }, 'Close tab')),
      local ? null : h('label', { class: 'fld check' }, h('input', { type: 'checkbox', checked: !!t.auto, onchange: e => { t.auto = e.target.checked; updateOverlay(t); } }), 'Auto-reconnect (retry every 5 s)')));
  tbody.append(t.ov);
}
function updateOverlay(t) {
  if (!t.ov) return;
  if (t.state === 'live') { t.wasLive = true; t.ovHidden = false; }
  const show = t.state === 'dead' && !!t.wasLive && !t.ovHidden;
  t.ov.hidden = !show;
  if (show && !t._ovShown && t === active) t.ov.focus();
  t._ovShown = show;
  if (!show) { clearTimeout(t.autoTimer); t.autoTimer = null; return; }
  if (t.auto && !t.autoTimer && !t.restarting && !t.authFailed)
    t.autoTimer = setTimeout(() => { t.autoTimer = null; if (tabs.includes(t) && t.state === 'dead') restartTerm(t); }, 5000);
}
setInterval(() => { tabs.forEach(t => { if (t.kind === 'term') updatePhead(t); }); updateTunBtn(); }, 1000);

// ---------- command palette (Ctrl+K) ----------
let palEl = null;
function fuzzy(q, s) {
  q = q.toLowerCase(); s = s.toLowerCase();
  if (!q) return 0;
  const i = s.indexOf(q);
  if (i >= 0) return 1000 - i - s.length * 0.01 + (i === 0 ? 200 : 0);
  let p = 0, score = 0, last = -2;
  let first = -1;
  for (const ch of q) { const k = s.indexOf(ch, p); if (k < 0) return -1; if (first < 0) first = k; score += k === last + 1 ? 5 : 1; last = k; p = k + 1; }
  return last - first <= q.length * 2 + 2 ? score : -1;
}
function paletteEntries() {
  const out = [];
  data.connections.forEach(c => out.push({ g: 'Connections', conn: c, label: c.name, sub: where(c), hay: `${c.name} ${where(c)} ${c.folder || ''} ${badge(c)}`, fn: () => openConn(c), rank: c.lastUsed || 0 }));
  const act = (label, icon, fn, hay = '', g = 'Actions') => out.push({ g, label, icon, hay: label + ' ' + hay, fn });
  const live = active?.kind === 'term' ? active : null;
  act('New connection…', 'plus', () => editConn(), 'add create');
  act(IS_WIN ? 'New ' + shellList()[0][1] : 'New local terminal', 'terminal', () => openConn(shellConn()), 'shell local');
  act('Open a web page', 'globe', () => openWeb('', null, 'New tab'), 'browser url');
  if (active?.state === 'dead' && active.kind !== 'web') act('Reconnect this session', 'refresh', reconnectActive, 'retry');
  if (live) act('Find in terminal', 'search', () => live.openFind?.(), 'search');
  if (live?.sid) act(live.logging ? 'Stop logging this session' : 'Log this session to a file', 'file', () => toggleLog(live), 'record rec');
  if (active) act('Close tab', 'x', () => closeTab(active), 'close');
  act(splitMode ? 'Leave split view' : 'Split view: show all tabs side by side', 'split', toggleSplit, 'layout');
  act('Multi-exec: type once, send to many', 'multi', toggleMulti, 'broadcast');
  act((data.settings.colorCoding ? 'Turn off' : 'Turn on') + ' color coding', 'sliders', () => { data.settings.colorCoding = !data.settings.colorCoding; applySettings(); persist(); }, 'colors');
  act(data.settings.sideMini ? 'Expand the connection list' : 'Collapse the connection list', 'list', toggleSide, 'sidebar');
  act('Show connections', 'list', () => switchPanel('sessions'), 'panel sidebar');
  act('Show remote files', 'folder', () => switchPanel('files'), 'panel sftp');
  act('Show snippets', 'snippet', () => switchPanel('snip'), 'panel');
  act('Show tunnels', 'tunnel', () => switchPanel('tunnels'), 'panel ssh -L');
  act('Settings', 'sliders', () => openSettings(), 'preferences options');
  act('Back up connections and settings (encrypted)…', 'lock', openBackup, 'export save dropbox gmail move pc');
  act('Restore from a backup…', 'upload', openRestore, 'import move pc new computer');
  act('Import from mRemoteNG…', 'download', importMremote, 'import');
  act('Import from MobaXterm…', 'download', importMoba, 'import');
  if (IS_WIN) act('Import from PuTTY', 'download', importPutty, 'import');
  Object.entries(THEMES).forEach(([k, t]) => act('Theme: ' + t.label + (k === data.settings.uiTheme ? ' (current)' : ''), t.light ? 'sun' : 'moon', () => setTheme(k), 'appearance colors', 'Themes'));
  if (live?.sid) (data.snippets || []).forEach(s => act('Run: ' + s.name, 'snippet', () => runSnippet(s, true), s.cmd, 'Snippets'));
  return out;
}
function closePalette() { palEl?.remove(); palEl = null; }
function openPalette(initial = '') {
  if (palEl) return palEl.querySelector('input').focus();
  const all = paletteEntries();
  let sel = 0, rows = [];
  const input = h('input', { placeholder: 'Search connections, run actions, or type user@host…', spellcheck: 'false', autocomplete: 'off', value: initial });
  const list = h('div', { class: 'pal-list' });
  const run = r => { closePalette(); r.fn(); setTimeout(() => { if (!document.querySelector('dialog[open]') && active?.term && !active.ov?.hidden === false) active.term.focus(); }, 0); };
  const draw = () => {
    let last = '';
    const els = [];
    rows.forEach((r, i) => {
      if (r.g !== last) { els.push(h('div', { class: 'pal-sec' }, r.g)); last = r.g; }
      els.push(h('div', { class: 'pal-row' + (i === sel ? ' on' : ''), onclick: () => run(r), onmousemove: () => { if (sel !== i) { sel = i; draw(); } } },
        r.conn ? tag(r.conn) : h('span', { class: 'pal-ico' }, ico(r.icon || 'bolt', 15)),
        h('b', {}, r.label), h('span', { class: 'pal-sub' }, r.sub || ''),
        r.conn ? h('i', { class: 'led ' + ledState(r.conn).cls }) : null,
        h('span', { class: 'pal-ms' }, r.conn ? msText(r.conn) : ''),
        i === sel ? h('kbd', {}, '↵') : null));
    });
    if (!rows.length) els.push(h('div', { class: 'hint' }, 'Nothing matches.'));
    list.replaceChildren(...els);
    list.querySelector('.pal-row.on')?.scrollIntoView({ block: 'nearest' });
  };
  const compute = () => {
    const q = input.value.trim(), r = [];
    if (q && /@|:\/\/|^[\w-]+(\.[\w-]+)+(:\d+)?$/.test(q)) { const pc = parseQuick(q); r.push({ g: 'Quick connect', icon: 'bolt', label: `Connect to ${q}`, sub: (TYPES[pc.type]?.label || pc.type), fn: () => openConn(parseQuick(q)) }); }
    const scored = all.map(e => ({ e, s: fuzzy(q, e.hay) })).filter(x => x.s >= 0);
    for (const g of ['Connections', 'Actions', 'Snippets', 'Themes']) {
      let items = scored.filter(x => x.e.g === g);
      if (q) items.sort((a, b) => b.s - a.s); else if (g === 'Connections') items.sort((a, b) => b.e.rank - a.e.rank);
      items = items.slice(0, q ? 8 : g === 'Connections' ? 6 : g === 'Actions' ? 8 : 0);
      r.push(...items.map(x => x.e));
    }
    rows = r; sel = 0; draw();
  };
  input.addEventListener('input', compute);
  input.addEventListener('keydown', e => {
    if (e.key === 'ArrowDown') { e.preventDefault(); sel = (sel + 1) % Math.max(1, rows.length); draw(); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); sel = (sel - 1 + rows.length) % Math.max(1, rows.length); draw(); }
    else if (e.key === 'Enter') { e.preventDefault(); if (rows[sel]) run(rows[sel]); }
    else if (e.key === 'Escape') { e.preventDefault(); closePalette(); if (active?.term) active.term.focus(); }
  });
  palEl = h('div', { id: 'palette', onmousedown: e => { if (e.target === palEl) closePalette(); } },
    h('div', { class: 'pal' }, h('div', { class: 'pal-in' }, input, h('kbd', {}, 'Esc')), list));
  document.body.append(palEl);
  compute(); input.focus();
}


// ---------- tab overflow: when tabs don't fit, a button lists every one of them ----------
let tabListEl = null;
const tabListOutside = e => { if (tabListEl && !tabListEl.contains(e.target) && !e.target.closest('#tabList')) closeTabList(); };
function closeTabList() { tabListEl?.remove(); tabListEl = null; document.removeEventListener('mousedown', tabListOutside, true); }
function updateTabOverflow() {
  const el = $('#tabs'), b = $('#tabList'); if (!el || !b) return;
  const over = el.scrollWidth > el.clientWidth + 2;
  b.hidden = !over;
  if (over) b.replaceChildren(ico('chevdown', 14), h('b', {}, String(tabs.length)));
  else closeTabList();
  el.querySelector('.tab.on')?.scrollIntoView({ inline: 'nearest', block: 'nearest' });
}
function openTabList() {
  if (tabListEl) return closeTabList();
  const r = $('#tabList').getBoundingClientRect();
  const input = h('input', { placeholder: 'Filter open tabs…', spellcheck: 'false', autocomplete: 'off' });
  const list = h('div', { class: 'tl' });
  let sel = 0, rows = [];
  const pick = t => { closeTabList(); activate(t); };
  const draw = () => {
    const q = input.value.trim().toLowerCase();
    rows = tabs.filter(t => !q || `${t.title} ${t.conn ? where(t.conn) : ''}`.toLowerCase().includes(q));
    if (sel >= rows.length) sel = Math.max(0, rows.length - 1);
    list.replaceChildren(...(rows.length ? rows.map((t, i) => h('div', {
      class: 'tl-row' + (t === active ? ' on' : '') + (i === sel ? ' sel' : ''), style: `--c:${t.conn ? connColor(t.conn) : 'var(--line)'}`,
      onclick: () => pick(t), onmouseenter: e => { list.querySelector('.sel')?.classList.remove('sel'); e.currentTarget.classList.add('sel'); sel = i; } },
      h('i', { class: 'tl-dot ' + (t.state || '') }), t.conn ? h('b', { class: 'ttile' }, badge(t.conn)) : null,
      h('span', { class: 't', title: t.title }, t.title), t.unread && t !== active ? h('b', { class: 'pulse', title: 'New output' }) : null,
      h('button', { class: 'ib x', title: 'Close tab', onclick: e => { e.stopPropagation(); closeTab(t); setTimeout(() => { if (tabListEl) { draw(); updateTabOverflow(); } }, 80); } }, ico('x', 14))))
      : [h('div', { class: 'hint' }, 'No tab matches.')]));
    list.querySelector('.sel')?.scrollIntoView({ block: 'nearest' });
  };
  input.addEventListener('input', () => { sel = 0; draw(); });
  input.addEventListener('keydown', e => {
    if (e.key === 'ArrowDown') { e.preventDefault(); sel = (sel + 1) % Math.max(1, rows.length); draw(); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); sel = (sel - 1 + rows.length) % Math.max(1, rows.length); draw(); }
    else if (e.key === 'Enter') { e.preventDefault(); if (rows[sel]) pick(rows[sel]); }
    else if (e.key === 'Escape') { e.preventDefault(); closeTabList(); }
  });
  tabListEl = h('div', { id: 'tabmenu', style: `top:${r.bottom + 6}px; right:${Math.max(8, innerWidth - r.right)}px` }, input, list);
  document.body.append(tabListEl);
  document.addEventListener('mousedown', tabListOutside, true);
  draw(); input.focus();
}

// ---------- encrypted backup and restore ----------
// The file is encrypted here in the page before anything is written: a key is derived from the
// passphrase with PBKDF2-HMAC-SHA512 (1,000,000 rounds, random 16-byte salt) and the data is sealed with
// AES-256-GCM (random 12-byte nonce). The header is authenticated too, so any change to the file,
// including its settings, makes decryption fail. The passphrase is never stored or sent anywhere.
// BK-BEGIN
const BK_ITER = 1000000;
const b64e = u8 => { let s = ''; for (let i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode(...u8.subarray(i, i + 0x8000)); return btoa(s); };
const b64d = s => Uint8Array.from(atob(s), c => c.charCodeAt(0));
async function bkKey(pass, salt, iter) {
  const base = await crypto.subtle.importKey('raw', new TextEncoder().encode(pass.normalize('NFKC')), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey({ name: 'PBKDF2', hash: 'SHA-512', salt, iterations: iter }, base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}
async function bkEncrypt(obj, pass, pretty = false) {
  const salt = crypto.getRandomValues(new Uint8Array(16)), iv = crypto.getRandomValues(new Uint8Array(12));
  const head = { app: 'linkshell', fmt: 'lsbak', v: 1, kdf: 'PBKDF2-SHA512', iter: BK_ITER, salt: b64e(salt), iv: b64e(iv), cipher: 'AES-256-GCM', created: Date.now() };
  const key = await bkKey(pass, salt, BK_ITER);
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: new TextEncoder().encode(JSON.stringify(head)), tagLength: 128 }, key, new TextEncoder().encode(JSON.stringify(obj, null, pretty ? 2 : 0))));
  return new TextEncoder().encode(JSON.stringify({ ...head, data: b64e(ct) }, null, pretty ? 2 : 0));
}
async function bkDecrypt(env, pass) {
  const { data, ...head } = env;
  const iter = Number(head.iter);
  if (head.fmt !== 'lsbak' || head.v !== 1 || head.kdf !== 'PBKDF2-SHA512' || head.cipher !== 'AES-256-GCM' || !Number.isInteger(iter) || iter < 200000 || iter > 20000000 || typeof data !== 'string') throw new Error('unsupported');
  const salt = b64d(head.salt), iv = b64d(head.iv);
  if (salt.length !== 16 || iv.length !== 12) throw new Error('unsupported');
  const key = await bkKey(pass, salt, iter);
  const pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv, additionalData: new TextEncoder().encode(JSON.stringify(head)), tagLength: 128 }, key, b64d(data));
  return JSON.parse(new TextDecoder().decode(pt));
}
const BK_ALPHA = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';   // 32 symbols, no look-alikes: 5 bits each
function bkGenerate() {
  const r = crypto.getRandomValues(new Uint8Array(20));
  return [0, 1, 2, 3, 4].map(g => [...r.slice(g * 4, g * 4 + 4)].map(b => BK_ALPHA[b % 32]).join('')).join('-');   // 100 bits
}
function bkBits(p) {
  if (!p) return 0;
  let pool = 0;
  if (/[a-z]/.test(p)) pool += 26; if (/[A-Z]/.test(p)) pool += 26; if (/\d/.test(p)) pool += 10; if (/[^A-Za-z0-9]/.test(p)) pool += 33;
  const uniq = new Set(p).size;
  let bits = Math.log2(pool || 1) * Math.min(p.length, uniq * 2);
  if (/^(password|passw0rd|qwerty|letmein|12345|abc123|linkshell|admin|welcome)/i.test(p) || /(.)\1{3,}/.test(p)) bits = Math.min(bits, 25);
  return bits;
}
// BK-END
const bkLabel = b => b < 40 ? 'Too weak' : b < 60 ? 'Weak' : b < 80 ? 'Good' : 'Strong';
const openDlg2 = (node, cls = 'narrow') => { const d = $('#dlg2'); d.className = cls; d.replaceChildren(node); d.showModal(); return d; };
const bkStamp = () => new Date().toISOString().slice(0, 10);

async function openBackup() {
  const dirs = await hub.backupDirs().catch(() => []) || [];
  const mk = ph => h('input', { type: 'password', autocomplete: 'new-password', spellcheck: 'false', placeholder: ph });
  const pass = mk('At least 12 characters'), pass2 = mk('Type it again');
  const meterBar = h('i'), meterTxt = h('small', {}, 'Use a long passphrase, or let LinkShell make one.');
  const gen = h('div', { class: 'bk-gen', hidden: true });
  const secrets = h('input', { type: 'checkbox', checked: true });
  const locSel = h('select', {}, h('option', { value: '' }, 'I’ll choose the folder when saving'), ...dirs.map(([l, p]) => h('option', { value: p }, `${l} folder (syncs automatically)`)));
  const msg = h('div', { class: 'bk-msg', hidden: true });
  const show = h('input', { type: 'checkbox', onchange: e => { pass.type = pass2.type = e.target.checked ? 'text' : 'password'; } });
  const meter = () => { const b = bkBits(pass.value); meterBar.style.width = Math.min(100, b) + '%'; meterBar.style.background = b < 40 ? 'var(--danger)' : b < 60 ? '#f5b83d' : 'var(--ok)'; meterTxt.textContent = pass.value ? `${bkLabel(b)}${pass.value.length < 12 ? ' · needs 12+ characters' : ''}` : 'Use a long passphrase, or let LinkShell make one.'; };
  pass.addEventListener('input', meter);
  const err = t => { msg.className = 'bk-msg'; msg.hidden = !t; msg.textContent = t || ''; };
  const wipe = () => { pass.value = pass2.value = ''; gen.textContent = ''; };
  const d = openDlg2(h('div', { class: 'dlg' }, h('h2', {}, 'Back up to a file'),
    h('p', { class: 'lead' }, 'Encrypted with a passphrase only you know. Safe to keep in Dropbox, Google Drive or an email attachment.'),
    h('div', { class: 'body' },
      h('label', { class: 'fld' }, 'Passphrase', pass, h('div', { class: 'bk-meter' }, meterBar), meterTxt),
      h('label', { class: 'fld' }, 'Confirm passphrase', pass2),
      h('div', { class: 'row' },
        h('button', { type: 'button', onclick: () => { const g = bkGenerate(); pass.value = pass2.value = g; gen.hidden = false; gen.textContent = g; meter(); } }, 'Generate a strong one'),
        h('button', { type: 'button', onclick: async () => { try { await navigator.clipboard.writeText(pass.value); toast('Passphrase copied. Clear your clipboard after saving it somewhere safe.'); } catch { toast('Could not copy.', true); } } }, ico('copy', 14), 'Copy'),
        h('label', { class: 'fld check', style: 'margin-left:auto' }, show, 'Show')),
      gen,
      h('label', { class: 'fld check' }, secrets, 'Include saved passwords and key passphrases'),
      h('label', { class: 'fld' }, 'Save to', locSel),
      h('small', { class: 'note' }, 'Write the passphrase down or keep it in a password manager. There is no way to recover a backup without it, not even for us. Don’t email the passphrase together with the file.'),
      msg),
    h('div', { class: 'foot' }, h('button', { onclick: () => { wipe(); d.close(); } }, 'Cancel'),
      h('button', { class: 'primary', onclick: async e => {
        const b = e.currentTarget; err('');
        if (pass.value.length < 12) return err('The passphrase needs at least 12 characters.');
        if (bkBits(pass.value) < 60) return err('That passphrase is too easy to guess. Make it longer or mix in more words and symbols, or use Generate.');
        if (pass.value !== pass2.value) return err('The two passphrases don’t match.');
        b.disabled = true; b.textContent = 'Encrypting…';
        try {
          const s = { ...data.settings }; delete s.logDir; delete s.editor;
          const strip = c => { const o = { ...c }; if (!secrets.checked) for (const k of ['password', 'passphrase', 'secretKey']) delete o[k]; return o; };
          const payload = { kind: 'linkshell-backup', v: 1, at: Date.now(), connections: data.connections.map(strip), folders: data.folders, snippets: data.snippets || [], settings: s };
          const bytes = await bkEncrypt(payload, pass.value);
          const path = await hub.backupSave(`linkshell-backup-${bkStamp()}.lsbak`, b64e(bytes), locSel.value || null);
          b.disabled = false; b.textContent = 'Save backup…';
          if (!path) return;
          wipe();
          openDlg2(h('div', { class: 'dlg' }, h('h2', {}, 'Backup saved'),
            h('div', { class: 'body' },
              h('div', { class: 'bk-msg ok' }, `Saved ${data.connections.length} connection${data.connections.length === 1 ? '' : 's'}, ${Object.keys(data.folders).length} folder${Object.keys(data.folders).length === 1 ? '' : 's'}${secrets.checked ? ', with saved passwords' : ', without saved passwords'}.`),
              h('code', { style: 'word-break:break-all; font-size:12px' }, path),
              h('ul', { class: 'bk-list' },
                h('li', {}, 'Dropbox or Google Drive: if you saved into its folder, it syncs by itself. Otherwise copy the file there.'),
                h('li', {}, 'Gmail: the button below opens a new message. Attach the file yourself. Gmail can’t be filled in with an attachment from here.'),
                h('li', {}, h('b', {}, 'Keep the passphrase separate'), ' from the file (not in the same email or folder).'))),
            h('div', { class: 'foot' },
              h('button', { onclick: () => hub.backupReveal(path) }, 'Show in folder'),
              h('button', { onclick: () => hub.openExternal('https://mail.google.com/mail/?view=cm&fs=1&su=' + encodeURIComponent('LinkShell backup') + '&body=' + encodeURIComponent('Attach linkshell-backup-' + bkStamp() + '.lsbak (encrypted). The passphrase is NOT in this email.')) }, ico('external', 14), 'Compose in Gmail'),
              h('button', { class: 'primary', onclick: () => $('#dlg2').close() }, 'Done'))));
        } catch (x) { b.disabled = false; b.textContent = 'Save backup…'; err('Could not create the backup: ' + (x?.message || x)); }
      } }, 'Save backup…'))));
  d.onclose = wipe;
}

async function openRestore() {
  let file;
  try { file = await hub.backupOpen(); } catch (e) { return toast(String(e?.message || e), true); }
  if (!file) return;
  const [fname, b64] = file;
  let env;
  try { env = JSON.parse(new TextDecoder().decode(b64d(b64))); if (env?.fmt !== 'lsbak' || typeof env.data !== 'string') throw 0; } catch { return toast('That is not a LinkShell backup file.', true); }
  const pass = h('input', { type: 'password', autocomplete: 'off', spellcheck: 'false', placeholder: 'Backup passphrase' });
  const msg = h('div', { class: 'bk-msg', hidden: true });
  const err = t => { msg.hidden = !t; msg.textContent = t || ''; };
  const made = env.created ? new Date(env.created).toLocaleString() : 'unknown date';
  const d = openDlg2(h('div', { class: 'dlg' }, h('h2', {}, 'Restore from a backup'),
    h('p', { class: 'lead' }, `${fname}, made ${made}`),
    h('div', { class: 'body' }, h('label', { class: 'fld' }, 'Passphrase', pass), msg,
      h('small', { class: 'note' }, 'Only restore backups you made yourself. The passphrase is used on this computer only to unlock the file.')),
    h('div', { class: 'foot' }, h('button', { onclick: () => { pass.value = ''; d.close(); } }, 'Cancel'),
      h('button', { class: 'primary', onclick: async e => {
        const b = e.currentTarget; err('');
        if (!pass.value) return err('Enter the passphrase.');
        b.disabled = true; b.textContent = 'Unlocking…';
        let inc;
        try { inc = await bkDecrypt(env, pass.value); if (inc?.kind !== 'linkshell-backup' || !Array.isArray(inc.connections)) throw new Error('bad'); }
        catch (x) { await new Promise(r => setTimeout(r, 900)); b.disabled = false; b.textContent = 'Unlock'; return err(x?.message === 'unsupported' ? 'This backup was made by a version of LinkShell this one can’t read.' : 'Wrong passphrase, or the file has been changed.'); }
        pass.value = '';
        chooseRestore(inc);
      } }, 'Unlock'))));
  pass.focus();
  pass.addEventListener('keydown', e => { if (e.key === 'Enter') d.querySelector('.primary').click(); });
}
function chooseRestore(inc) {
  const conns = inc.connections.filter(c => c && typeof c === 'object' && !Array.isArray(c)).slice(0, 5000);
  const folders = inc.folders && typeof inc.folders === 'object' ? inc.folders : {};
  const snips = Array.isArray(inc.snippets) ? inc.snippets.filter(s => s && typeof s === 'object') : [];
  const withPw = conns.filter(c => c.password || c.passphrase || c.secretKey).length;
  let mode = 'merge';
  const opt = (v, title, sub) => h('label', { class: 'bk-opt' }, h('input', { type: 'radio', name: 'rmode', value: v, checked: v === mode, onchange: () => { mode = v; warn.hidden = v !== 'replace'; } }), h('div', {}, h('b', {}, title), h('small', {}, sub)));
  const warn = h('div', { class: 'bk-msg', hidden: true }, `This removes the ${data.connections.length} connection${data.connections.length === 1 ? '' : 's'} on this computer and uses the backup’s instead.`);
  const useSettings = h('input', { type: 'checkbox', checked: true });
  const d = openDlg2(h('div', { class: 'dlg' }, h('h2', {}, 'Backup unlocked'),
    h('div', { class: 'body' },
      h('ul', { class: 'bk-list' }, h('li', {}, h('b', {}, String(conns.length)), ' connection' + (conns.length === 1 ? '' : 's') + (withPw ? ` (${withPw} with saved passwords)` : '')), h('li', {}, h('b', {}, String(Object.keys(folders).length)), ' folders'), h('li', {}, h('b', {}, String(snips.length)), ' snippets')),
      opt('merge', 'Add to what I have', 'Keeps this computer’s connections and adds the ones from the backup that are missing.'),
      opt('replace', 'Replace everything', 'Makes this computer match the backup exactly.'),
      warn,
      h('label', { class: 'fld check' }, useSettings, 'Also restore appearance and other settings')),
    h('div', { class: 'foot' }, h('button', { onclick: () => d.close() }, 'Cancel'),
      h('button', { class: 'primary', onclick: () => {
        const sig = c => [c.type, c.host || c.url || '', c.username || '', c.port || '', c.name || ''].join('|');
        const clean = c => ({ ...c, id: typeof c.id === 'string' && c.id ? c.id : uid() });
        let added = 0;
        if (mode === 'replace') { data.connections = conns.map(clean); data.folders = { ...folders }; data.snippets = snips.map(s => ({ ...s })); added = conns.length; }
        else {
          const ids = new Set(data.connections.map(c => c.id)), sigs = new Set(data.connections.map(sig));
          conns.map(clean).forEach(c => { if (!ids.has(c.id) && !sigs.has(sig(c))) { data.connections.push(c); added++; } });
          data.folders = { ...folders, ...data.folders };
          const names = new Set((data.snippets || []).map(s => s.name));
          data.snippets = [...(data.snippets || []), ...snips.filter(s => !names.has(s.name))];
        }
        if (useSettings.checked && inc_settings(inc)) data.settings = { ...data.settings, ...inc.settings };
        persist(); applySettings(); renderTree(); renderHome(); d.close();
        toast(mode === 'replace' ? `Restored ${added} connection${added === 1 ? '' : 's'}.` : `Added ${added} connection${added === 1 ? '' : 's'}${conns.length - added ? `, skipped ${conns.length - added} you already have` : ''}.`);
      } }, 'Restore'))));
}
const inc_settings = i => i.settings && typeof i.settings === 'object' && !Array.isArray(i.settings);

(async function init() {
  setupUI();
  try { INFO = await hub.info(); IS_WIN = INFO.platform === 'win32'; } catch {}
  wslDistros();
  const saved = await hub.load();
  if (saved) data = { ...data, ...saved, folders: saved.folders || {}, snippets: saved.snippets || [], settings: { ...data.settings, ...saved.settings } };
  // Older versions only had 'dark' and 'light'.
  if (!THEMES[data.settings.uiTheme]) data.settings.uiTheme = data.settings.uiTheme === 'light' ? 'paper' : 'graphite';
  // Color coding starts on. Settings saved before this existed, or with it off, are switched on once;
  // after that your choice in Settings is kept.
  if (!data.settings.colorInit) { Object.assign(data.settings, { colorCoding: true, treeColors: true, tabColors: true, termTint: true, colorInit: true }); persist(); }
  applySettings();
  switchPanel('sessions');
  renderTree();
  checkReach();
  hub.tunnelRunning().then(ids => { (ids || []).forEach(id => runningT.add(id)); updateTunBtn(); renderHome(); }).catch(() => {});
  renderTabs();
  updateActions();
})();


// Independent, local notepad. Notes are not part of connection exports.
const NOTES_KEY = 'linkshell.notes.v1';
let noteState;
function getNotes() {
  if (!noteState) {
    try { noteState = JSON.parse(localStorage.getItem(NOTES_KEY)); } catch {}
    if (!noteState || !Array.isArray(noteState.sheets)) noteState = { sheets: [], active: null };
  }
  return noteState;
}
function saveNotes() {
  try { localStorage.setItem(NOTES_KEY, JSON.stringify(getNotes())); return true; }
  catch (e) { toast('Could not save notes: ' + e.message, true); return false; }
}
function renderNotes() {
  const n = getNotes(), p = $('#p-notes');
  const sheet = n.sheets.find(x => x.id === n.active) || n.sheets[0];
  const select = x => { n.active = x.id; saveNotes(); renderNotes(); };
  const add = () => { const x = { id: uid(), title: 'Note ' + (n.sheets.length + 1), text: '' }; n.sheets.push(x); select(x); };
  const all = e => ctx(e, n.sheets.length ? n.sheets.map(x => ({ label: x.title, hint: x === sheet ? 'Current' : '', fn: () => select(x) })) : [{ label: 'New sheet', fn: add }], e.currentTarget);
  const tabs = h('div', { class: 'note-tabs' }, n.sheets.map(x => h('button', { class: 'sm' + (x === sheet ? ' on' : ''), title: x.title, onclick: () => select(x) }, x.title)));
  const head = h('div', { class: 'notes-head' }, h('b', {}, 'Notepad'), h('span', { class: 'grow' }), h('button', { class: 'ib', title: 'All sheets', onclick: all }, ico('list', 16)), h('button', { class: 'ib', title: 'New sheet', onclick: add }, ico('plus', 16)));
  if (!sheet) { p.replaceChildren(head, h('div', { class: 'hint' }, 'Create a sheet to start taking notes.'), h('button', { class: 'sm', onclick: add }, 'New sheet')); return; }
  const status = h('small', { class: 'note-status' }, 'Saved locally');
  const changed = () => { status.textContent = saveNotes() ? 'Saved locally' : 'Not saved'; };
  const title = h('input', { value: sheet.title, 'aria-label': 'Sheet name', onchange: e => { sheet.title = e.target.value.trim() || 'Untitled'; changed(); renderNotes(); } });
  const editor = h('textarea', { class: 'note-editor', value: sheet.text, placeholder: 'Type your notes…', 'aria-label': 'Note text', oninput: e => { sheet.text = e.target.value; changed(); } });
  const remove = async () => { if (!await confirmBox('Delete sheet', 'Delete “' + sheet.title + '”?')) return; n.sheets = n.sheets.filter(x => x !== sheet); n.active = n.sheets[0]?.id || null; saveNotes(); renderNotes(); };
  p.replaceChildren(head, tabs, h('div', { class: 'notes-head' }, title, h('button', { class: 'ib', title: 'Delete sheet', onclick: remove }, ico('trash', 16))), editor, status);
}
function initPanelResize() {
  const handle = $('#panel-resize'), panel = $('#panel');
  const clamp = v => Math.max(180, Math.min(v, Math.max(180, Math.min(720, window.innerWidth - 330))));
  const set = v => { const width = clamp(v); document.documentElement.style.setProperty('--sidebar-width', width + 'px'); fitAll(); return width; };
  try { set(Number(localStorage.getItem('linkshell.sidebarWidth')) || 288); } catch { set(288); }
  const save = w => { try { localStorage.setItem('linkshell.sidebarWidth', String(w)); } catch {} };
  handle.addEventListener('pointerdown', e => {
    if (e.button !== 0) return;
    e.preventDefault(); handle.setPointerCapture(e.pointerId); document.body.classList.add('resizing-sidebar');
  });
  handle.addEventListener('pointermove', e => { if (handle.hasPointerCapture(e.pointerId)) set(e.clientX - panel.getBoundingClientRect().left); });
  const end = () => { document.body.classList.remove('resizing-sidebar'); save(panel.getBoundingClientRect().width); fitAll(); };
  handle.addEventListener('lostpointercapture', end);
  handle.addEventListener('keydown', e => { if (!['ArrowLeft','ArrowRight'].includes(e.key)) return; e.preventDefault(); save(set(panel.getBoundingClientRect().width + (e.key === 'ArrowRight' ? 20 : -20))); });
  handle.addEventListener('dblclick', () => save(set(288)));
}

// Explicit, origin-scoped website login storage. No page scripts or form capture.
async function openSiteLogins(wv, via, conn) {
  let origin;
  try { const u = new URL(await hub.webActualUrl(wv.getWebContentsId())); if (!['http:', 'https:'].includes(u.protocol)) throw Error(); origin = u.origin; }
  catch { return toast('Open a website before using its login store.', true); }
  const scope = via ? 'ssh:' + (via.partition.startsWith('via-') ? via.partition.slice(4) : (via.save?.id || via.term?.conn?.id || via.partition)) : 'direct';
  const user = h('input', { placeholder: 'Username', autocomplete: 'off' });
  const pass = h('input', { type: 'password', placeholder: 'Password', autocomplete: 'off' });
  const msg = h('small', { class: 'note' }, 'Manually save or retrieve a login. Nothing is captured from the page.');
  const run = async (action) => {
    try {
      const r = await hub.siteLogin(action, origin, scope, user.value, pass.value);
      if (action === 'load') { user.value = r.username; pass.value = r.password; msg.textContent = 'Login retrieved. Use it only on the intended website.'; }
      else { pass.value = ''; if (action === 'delete') user.value = ''; msg.textContent = action === 'save' ? 'Saved in OS credential store.' : 'Login removed.'; }
    } catch (e) { msg.textContent = String(e); }
  };
  const d = openDlg(h('div', { class: 'site-login' }, h('h3', {}, 'Website login'), h('div', {}, origin), h('small', {}, scope === 'direct' ? 'Direct browser' : 'SSH browser network'), user, pass, msg,
    h('div', { class: 'notes-head' }, h('button', { onclick: () => run('load') }, 'Load'), h('button', { onclick: () => run('save') }, 'Save'), h('button', { onclick: async () => { if (await confirmBox('Remove login', 'Remove this saved website login?')) run('delete'); } }, 'Delete'), h('button', { onclick: () => d.close() }, 'Close'))));
  d.addEventListener('close', () => { pass.value = ''; }, { once: true });
}
