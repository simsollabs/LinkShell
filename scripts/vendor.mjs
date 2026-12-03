// Copies the browser libraries the UI needs out of node_modules into ui/vendor.
// They are only build inputs now: nothing from node_modules ships inside the app.
import { cpSync, rmSync, mkdirSync } from 'node:fs';
const nm = 'node_modules', out = 'ui/vendor';
rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });
cpSync(`${nm}/@xterm/xterm/css/xterm.css`, `${out}/xterm/xterm.css`);
cpSync(`${nm}/@xterm/xterm/lib/xterm.js`, `${out}/xterm/xterm.js`);
for (const a of ['fit', 'search', 'web-links', 'serialize'])
  cpSync(`${nm}/@xterm/addon-${a}/lib/addon-${a}.js`, `${out}/xterm/addon-${a}.js`);
cpSync(`${nm}/@novnc/novnc/core`, `${out}/novnc/core`, { recursive: true });
cpSync(`${nm}/@novnc/novnc/vendor`, `${out}/novnc/vendor`, { recursive: true });
console.log('vendor files copied to ui/vendor');
