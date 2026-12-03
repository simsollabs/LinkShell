export const $ = s => document.querySelector(s);
export const h = (tag, props = {}, ...kids) => {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (k === 'class') e.className = v;
    else if (k === 'style') e.style.cssText = v;
    else if (k === 'value') e.value = v ?? '';
    else if (k === 'checked' || k === 'disabled' || k === 'selected' || k === 'hidden') e[k] = !!v;
    else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
    else if (v !== undefined && v !== false && v !== null) e.setAttribute(k, v === true ? '' : v);
  }
  kids.flat().forEach(k => { if (k != null && k !== false) e.append(k); });
  return e;
};
export const uid = () => Math.random().toString(36).slice(2, 10);

const ICONS = {
  session: '<rect x="3" y="4" width="18" height="12" rx="2"/><path d="M8 20h8M12 16v4M12 7v6M9 10h6"/>',
  split: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M12 4v16"/>',
  multi: '<circle cx="12" cy="12" r="2"/><path d="M16.2 7.8a6 6 0 0 1 0 8.4M7.8 16.2a6 6 0 0 1 0-8.4M19 5a10 10 0 0 1 0 14M5 19A10 10 0 0 1 5 5"/>',
  tunnel: '<path d="M3 12h18M7 8l-4 4 4 4M17 8l4 4-4 4"/>',
  bolt: '<path d="M13 2 4 14h7l-1 8 9-12h-7z"/>',
  tools: '<path d="M14.7 6.3a4 4 0 0 0-5.4 5.4L3 18l3 3 6.3-6.3a4 4 0 0 0 5.4-5.4l-2.5 2.5-2.4-.6-.6-2.4z"/>',
  sliders: '<path d="M4 6h8M16 6h4M4 12h2M10 12h10M4 18h12M20 18h0"/><circle cx="14" cy="6" r="2"/><circle cx="8" cy="12" r="2"/><circle cx="18" cy="18" r="2"/>',
  list: '<path d="M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01"/>',
  folder: '<path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/>',
  file: '<path d="M6 3h8l4 4v14H6zM14 3v4h4"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  x: '<path d="M6 6l12 12M18 6 6 18"/>',
  minimize: '<path d="M5 12h14"/>',
  maximize: '<rect x="5" y="5" width="14" height="14" rx="1"/>',
  restore: '<path d="M9 9V5h10v10h-4"/><rect x="5" y="9" width="10" height="10" rx="1"/>',
  up: '<path d="M12 19V5M5 12l7-7 7 7"/>',
  refresh: '<path d="M21 12a9 9 0 1 1-3-6.7M21 4v5h-5"/>',
  newfolder: '<path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2zM12 11v4M10 13h4"/>',
  upload: '<path d="M12 16V4M6 10l6-6 6 6M4 20h16"/>',
  download: '<path d="M12 4v12M6 10l6 6 6-6M4 20h16"/>',
  trash: '<path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13"/>',
  globe: '<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3a14 14 0 0 1 0 18M12 3a14 14 0 0 0 0 18"/>',
  search: '<circle cx="11" cy="11" r="7"/><path d="m20 20-4-4"/>',
  chevron: '<path d="m9 6 6 6-6 6"/>',
  back: '<path d="m15 6-6 6 6 6"/>',
  play: '<path d="M7 5v14l12-7z"/>',
  stop: '<rect x="6" y="6" width="12" height="12" rx="2"/>',
  pencil: '<path d="M4 20h4L19 9l-4-4L4 16zM13.5 6.5l4 4"/>',
  terminal: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="m7 9 3 3-3 3M13 15h4"/>',
  snippet: '<path d="M9 8 5 12l4 4M15 8l4 4-4 4M13 6l-2 12"/>',
  key: '<circle cx="8" cy="15" r="4"/><path d="m11 12 9-9M16 7l3 3M14 9l2 2"/>',
  radar: '<circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="4.5"/><path d="M12 12 18 6"/>',
  copy: '<rect x="9" y="9" width="11" height="11" rx="2"/><path d="M5 15V6a2 2 0 0 1 2-2h9"/>',
  home: '<path d="M4 11 12 4l8 7v9h-5v-6H9v6H4z"/>',
  external: '<path d="M14 4h6v6M20 4l-9 9M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5"/>',
  moon: '<path d="M20 14.5A8 8 0 0 1 9.5 4 8 8 0 1 0 20 14.5z"/>',
  sun: '<circle cx="12" cy="12" r="4"/><path d="M12 3v2M12 19v2M3 12h2M19 12h2M5.6 5.6 7 7M17 17l1.4 1.4M5.6 18.4 7 17M17 7l1.4-1.4"/>',
  eye: '<path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>',
  eyeoff: '<path d="M10.6 5.1A10 10 0 0 1 12 5c6.4 0 10 7 10 7a17 17 0 0 1-3.2 4.1M6.6 6.6A17 17 0 0 0 2 12s3.6 7 10 7a9.7 9.7 0 0 0 5.4-1.6M9.9 9.9a3 3 0 0 0 4.2 4.2M3 3l18 18"/>',
  chevdown: '<path d="m6 9 6 6 6-6"/>',
  warn: '<path d="M12 3 2 20h20zM12 10v4M12 17h.01"/>',
  lock: '<rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/>',
  link: '<path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1"/>'
};
export const ico = (n, size = 20) => {
  const s = h('span', { class: 'ico' });
  s.innerHTML = `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${ICONS[n] || ''}</svg>`;
  return s;
};

let toastTimer;
export const toast = (m, err = false) => {
  const t = $('#toast');
  // Dialogs live in the top layer, so a toast has to be moved inside the open one to be seen.
  ([...document.querySelectorAll('dialog[open]')].pop() || document.body).append(t);
  t.textContent = m; t.className = err ? 'err' : ''; t.hidden = false;
  clearTimeout(toastTimer); toastTimer = setTimeout(() => t.hidden = true, err ? 6000 : 3800);
};

export function ctx(e, items, anchor) {
  e.preventDefault(); e.stopPropagation();
  const m = $('#menu');
  m.replaceChildren(...items.map(i => i === '-' ? h('div', { class: 'mi sep' }) : i.head ? h('div', { class: 'mi head' }, i.head) :
    h('div', { class: 'mi', onclick: () => { m.hidden = true; i.fn(); } },
      i.color ? h('i', { style: `background:${i.color}` }) : i.icon ? ico(i.icon, 15) : null,
      h('span', {}, i.label), i.hint ? h('small', {}, i.hint) : null)));
  m.hidden = false;
  const r = m.getBoundingClientRect(), a = anchor?.getBoundingClientRect();
  // Below the anchor, or above it when there's no room (e.g. status bar buttons).
  const x = a ? a.left : e.clientX, y = a ? (a.bottom + 4 + r.height > innerHeight ? a.top - r.height - 4 : a.bottom + 4) : e.clientY;
  m.style.left = Math.max(4, Math.min(x, innerWidth - r.width - 6)) + 'px';
  m.style.top = Math.max(4, Math.min(y, innerHeight - r.height - 6)) + 'px';
}
document.addEventListener('click', () => { $('#menu').hidden = true; });
document.addEventListener('scroll', () => { $('#menu').hidden = true; }, true);

// Password input with a show/hide button and a Caps Lock warning. Returns the wrapper;
// the <input> itself is on `.input` (it keeps the `name`, so form code can still find it).
export function pwField(props = {}) {
  const input = h('input', { autocomplete: 'off', spellcheck: 'false', ...props, type: 'password' });
  const eye = h('button', { type: 'button', class: 'ib eye', title: 'Show password', 'aria-label': 'Show password', 'aria-pressed': 'false' }, ico('eye', 16));
  const caps = h('span', { class: 'caps', hidden: true }, ico('warn', 13), 'Caps Lock is on');
  const show = on => {
    input.type = on ? 'text' : 'password';
    eye.replaceChildren(ico(on ? 'eyeoff' : 'eye', 16));
    eye.title = on ? 'Hide password' : 'Show password';
    eye.setAttribute('aria-label', eye.title); eye.setAttribute('aria-pressed', String(on));
  };
  eye.addEventListener('mousedown', e => e.preventDefault()); // keep focus and the caret in the field
  eye.addEventListener('click', () => {
    const a = input.selectionStart, b = input.selectionEnd;
    show(input.type === 'password'); input.focus();
    try { input.setSelectionRange(a, b); } catch {}
  });
  const capsCheck = e => { if (e.getModifierState) caps.hidden = !e.getModifierState('CapsLock'); };
  input.addEventListener('keydown', capsCheck); input.addEventListener('keyup', capsCheck);
  input.addEventListener('blur', () => { caps.hidden = true; });
  const el = h('span', { class: 'pwf' }, h('span', { class: 'pw' }, input, eye), caps);
  el.input = input; el.show = show;
  return el;
}

// Small prompt dialog on its own <dialog> so it can sit on top of other dialogs.
// With `save` (a checkbox label) it resolves to { value, save } instead of a string.
export function ask(title, label, { secret = false, value = '', ok = 'OK', note = '', save = null } = {}) {
  return new Promise(resolve => {
    const d = $('#dlg2'); d.className = 'narrow';
    const pf = secret ? pwField({ value }) : null;
    const input = pf ? pf.input : h('input', { type: 'text', value, autocomplete: 'off', spellcheck: 'false' });
    const keep = save ? h('input', { type: 'checkbox' }) : null;
    let result = null;
    d.replaceChildren(h('form', { class: 'dlg', onsubmit: e => { e.preventDefault(); result = save ? { value: input.value, save: keep.checked } : input.value; d.close(); } },
      h('h2', {}, title),
      h('div', { class: 'body' },
        h('label', { class: 'fld' }, label, pf || input),
        note ? h('small', { class: 'note' }, note) : null,
        keep ? h('label', { class: 'fld check' }, keep, save) : null),
      h('div', { class: 'foot' }, h('button', { type: 'button', onclick: () => d.close() }, 'Cancel'), h('button', { class: 'primary' }, ok))));
    d.onclose = () => resolve(result);
    d.showModal(); input.focus(); input.select();
  });
}
export function confirmBox(title, text, ok = 'Delete') {
  return new Promise(resolve => {
    const d = $('#dlg2'); d.className = 'narrow';
    let result = false;
    d.replaceChildren(h('form', { class: 'dlg', onsubmit: e => { e.preventDefault(); result = true; d.close(); } },
      h('h2', {}, title), h('div', { class: 'body' }, h('div', {}, text)),
      h('div', { class: 'foot' }, h('button', { type: 'button', onclick: () => d.close() }, 'Cancel'), h('button', { class: 'primary danger' }, ok))));
    d.onclose = () => resolve(result);
    d.showModal();
  });
}