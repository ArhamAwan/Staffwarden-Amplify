'use strict';
// Private-window blackout. Before a screenshot leaves the device, any private window (messaging apps,
// password managers, private browser windows, banking, social media, and whatever else the owner adds)
// is painted solid black. The rest of the screenshot stays as it is.
// This runs on the employee's computer, so the original pixels are never saved or uploaded.
//
// Pure logic (matching, geometry, painting, parsing) lives here and is unit-tested.
// listWindows() asks the OS for the on-screen windows and is the only platform-specific part.
const { execFile } = require('node:child_process');

// What counts as private. Every kind is hidden unless the owner switches it off (for the company or one
// team); password managers are always hidden, since passwords would be readable. The owner can also add
// any other app or site by name. A window matches when its app name or its
// title contains one of the words, or equals one of the exact names (for generic names like "Messages").
const CATEGORIES = {
  messaging: { always: false, label: 'Messaging apps',
    words: ['whatsapp', 'telegram', 'messenger', 'viber', 'wechat', 'snapchat', 'imo messenger', 'botim', 'skype'],
    exact: ['signal', 'messages', 'facetime', 'imo'] },
  passwords: { always: true, label: 'Password managers',
    words: ['1password', 'bitwarden', 'lastpass', 'dashlane', 'keepass', 'keeper', 'nordpass', 'proton pass', 'keychain access', 'enpass'],
    exact: ['passwords'] },
  private_browsing: { always: false, label: 'Private and incognito browser windows',
    words: ['incognito', 'inprivate', 'private browsing', '(private)', 'private window'], exact: [] },
  banking: { always: false, label: 'Banking and payments',
    words: ['bank', 'jazzcash', 'easypaisa', 'sadapay', 'nayapay', 'paypal', 'payoneer', 'raast', 'western union', 'remitly',
      'wells fargo', 'capital one', 'citibank', 'citi online', 'citi.com', 'american express', 'venmo', 'zelle', 'cash app',
      'coinbase', 'binance', 'kraken', 'robinhood', 'charles schwab', 'fidelity investments', 'vanguard', 'revolut', 'wise.com',
      'mercury.com', 'ramp.com', 'xoom', 'moneygram', 'skrill'],
    exact: [],
    // short names that are also ordinary words: only as a whole word, or at the start of a window title
    re: [/\bchase\b(?! the)/, /\bamex\b/, /\bbrex\b/, /(^|\n)citi\b/, /(^|\n)mercury\b/, /(^|\n)wise\b/, /\bdiscover (card|bank)\b/, /\bsofi\b/, /\bally (bank|invest)\b/, /\bnavy federal\b/, /\bus bank\b/, /\btruist\b/, /\bpnc\b/, /\bhsbc\b/, /\bbarclays\b/, /\bmonzo\b/, /\bstarling\b/] },
  // a pop-up from WhatsApp or any other app can show a message even while the app itself is hidden, and the
  // pop-up doesn't say which app it came from, so every notification on screen is hidden
  notifications: { always: false, label: 'Notification pop-ups (they can show messages)',
    words: [], exact: ['notificationcenter', 'notification center', 'notification centre', 'usernotificationcenter', 'new notification', 'notification'] },
  social: { always: false, label: 'Social media',
    words: ['facebook', 'instagram', 'tiktok', 'twitter', 'reddit', 'pinterest', 'threads'], exact: ['x'] },
};
const ALWAYS = Object.keys(CATEGORIES).filter((k) => CATEGORIES[k].always);
const PAD = 12;          // screen points added around every hidden window (shadows, borders, title bars)
const COVER_FULL = 0.6;  // kept for older callers; no longer used to hide whole screens

// Builds the matcher from the company settings. Returns (window) => category name, or null.
function buildMatcher({ categories = {}, extra = [] } = {}) {
  const on = Object.keys(CATEGORIES).filter((k) => CATEGORIES[k].always || (k in categories ? categories[k] !== false : true));
  const words = [], exact = new Set(), res = [];
  for (const k of on) { for (const w of CATEGORIES[k].words) words.push([w, k]); for (const e of CATEGORIES[k].exact) exact.add(e + '\u0000' + k); for (const r of CATEGORIES[k].re || []) res.push([r, k]); }
  for (const t of Array.isArray(extra) ? extra : []) { const v = String(t).trim().toLowerCase(); if (v) words.push([v, 'custom']); }
  const exactMap = new Map([...exact].map((x) => x.split('\u0000')));
  const match = (win) => {
    // Windows Chrome does not put "Incognito" in GetWindowText; the OS scan sets priv via accessibility.
    if (win && win.priv) return on.includes('private_browsing') ? 'private_browsing' : null;
    const app = String(win.app || '').trim().toLowerCase(), title = String(win.title || '').trim().toLowerCase();
    if (exactMap.has(app)) return exactMap.get(app);
    if (exactMap.has(title)) return exactMap.get(title);
    const hay = app + '\n' + title;
    for (const [w, k] of words) if (hay.includes(w)) return k;
    for (const [r, k] of res) if (r.test(hay)) return k;
    return null;
  };
  match.categories = on;
  return match;
}

// Kept for older callers: WhatsApp plus extra words.
function normalizeTerms(extra) {
  const out = new Set(['whatsapp']);
  for (const t of Array.isArray(extra) ? extra : []) { const v = String(t).trim().toLowerCase(); if (v) out.add(v); }
  return [...out];
}
function isBlocked(win, termsOrMatcher) {
  if (typeof termsOrMatcher === 'function') return !!termsOrMatcher(win);
  const hay = `${win.app || ''}\n${win.title || ''}`.toLowerCase();
  return termsOrMatcher.some((t) => hay.includes(t));
}

// Rectangles (screen coordinates) to hide, padded. Over-masking is deliberate: a window in front of a private one is covered too.
function blockedRects(wins, termsOrMatcher, pad = 0) {
  return wins
    .filter((w) => w && w.w > 0 && w.h > 0 && isBlocked(w, termsOrMatcher))
    .map((w) => ({ x: w.x - pad, y: w.y - pad, w: w.w + 2 * pad, h: w.h + 2 * pad }));
}

// Rectangle a minus rectangle b: the parts of a that b does not cover (0 to 4 rectangles).
function subtract(a, b) {
  const ax2 = a.x + a.w, ay2 = a.y + a.h, bx2 = b.x + b.w, by2 = b.y + b.h;
  if (b.x >= ax2 || bx2 <= a.x || b.y >= ay2 || by2 <= a.y) return [a];
  const out = [];
  if (b.y > a.y) out.push({ x: a.x, y: a.y, w: a.w, h: b.y - a.y });                         // above
  if (by2 < ay2) out.push({ x: a.x, y: by2, w: a.w, h: ay2 - by2 });                         // below
  const top = Math.max(a.y, b.y), bot = Math.min(ay2, by2);
  if (b.x > a.x) out.push({ x: a.x, y: top, w: b.x - a.x, h: bot - top });                   // left
  if (bx2 < ax2) out.push({ x: bx2, y: top, w: ax2 - bx2, h: bot - top });                   // right
  return out.filter((r) => r.w > 0 && r.h > 0);
}
// Can this window hide what is behind it? Only ordinary, solid app windows. Anything the system could be
// drawing see-through (overlays, tool windows, hidden "cloaked" windows on Windows, faded windows on a Mac)
// is never trusted to cover a private window, so a private window is never left visible by mistake.
function solid(w) {
  if (!w || !(w.w >= 40 && w.h >= 40)) return false;
  if (w.occ === false) return false;
  if (w.alpha != null && w.alpha < 0.98) return false;
  if (String(w.title) === 'Program Manager') return false;
  return w.occ === true || w.alpha != null;   // only lists that say so (older scans: nothing counts as covering)
}
// The parts of a private window that can actually be seen. The lists come front to back, so everything
// before a window is in front of it. A private window hidden behind other apps leaves only its visible
// edges (if any) to paint, instead of a black box the size of the whole window.
const INSET = 10;
function visibleParts(wins, i, pad) {
  const w = wins[i];
  const padded = (r) => ({ x: r.x - pad, y: r.y - pad, w: r.w + 2 * pad, h: r.h + 2 * pad });
  let parts = [{ x: w.x, y: w.y, w: w.w, h: w.h }];
  for (let k = 0; k < i && parts.length; k++) {
    const o = wins[k];
    if (!solid(o) || o.private) continue;
    // a window's outer box includes see-through resize borders (Windows) and rounded corners: trust only its inside
    parts = parts.flatMap((p) => subtract(p, { x: o.x + INSET, y: o.y + INSET, w: o.w - 2 * INSET, h: o.h - 2 * INSET }));
    if (parts.length > 400) return [padded(w)];   // too complex: hide it all
  }
  // each visible part is widened a little, to cover the window's border and shadow; a thin sliver left along
  // the edge of a window in front (its see-through border) is painted as it is, without widening
  return parts.map((p) => (p.w > 2 * INSET && p.h > 2 * INSET ? padded(p) : p));
}

// The strict decision for one capture, from one or more window scans (taken before and after the capture,
// so a window that moved or opened in between is still covered):
//   full    - only when asked for with fullWhenFront (off by default): a private window is in front
//   rects   - padded rectangles to paint black
//   matched - which categories were found (for the record)
function decide(scans, matcher, { fullWhenFront = false } = {}) {
  const rects = [], matched = new Set();
  let full = false;
  for (const wins of scans) {
    const list = wins.filter((w) => w && w.w > 0 && w.h > 0);
    // a cloaked window (Windows keeps hidden ones, like an empty notification pop-up) isn't on screen
    for (const w of list) w.private = !w.cloak && !!matcher(w);
    list.forEach((w, i) => {
      if (!w.private) return;
      matched.add(matcher(w));
      rects.push(...visibleParts(list, i, PAD));
      if (fullWhenFront && w.front) full = true;
    });
  }
  return { full, rects, matched: [...matched] };
}

// How much of a display the rectangles cover (0..1), counting overlaps once (coarse grid, good enough to decide).
function coverage(rects, bounds) {
  if (!rects.length || !bounds) return 0;
  const N = 40; let hit = 0;
  for (let i = 0; i < N; i++) for (let j = 0; j < N; j++) {
    const x = bounds.x + ((i + 0.5) * bounds.width) / N, y = bounds.y + ((j + 0.5) * bounds.height) / N;
    if (rects.some((r) => x >= r.x && x < r.x + r.w && y >= r.y && y < r.y + r.h)) hit++;
  }
  return hit / (N * N);
}

// Screen rect -> pixel rect inside one display's image, clipped to the image. Rects that miss the display are dropped.
function toImageRects(rects, bounds, imgW, imgH) {
  if (!bounds || !(bounds.width > 0) || !(bounds.height > 0)) return [];
  const sx = imgW / bounds.width, sy = imgH / bounds.height;
  const out = [];
  for (const r of rects) {
    const x0 = Math.max(0, Math.floor((r.x - bounds.x) * sx));
    const y0 = Math.max(0, Math.floor((r.y - bounds.y) * sy));
    const x1 = Math.min(imgW, Math.ceil((r.x + r.w - bounds.x) * sx));
    const y1 = Math.min(imgH, Math.ceil((r.y + r.h - bounds.y) * sy));
    if (x1 > x0 && y1 > y0) out.push({ x: x0, y: y0, w: x1 - x0, h: y1 - y0 });
  }
  return out;
}

// Windows lists windows in physical pixels, while screens are described in points (DIPs). Electron converts
// with screen.screenToDipRect, which takes {x, y, width, height} in whole numbers; our rects are {x, y, w, h}.
// If the conversion fails, the rect is kept as it is (slightly off on a scaled screen, but still covered).
function toDipRect(r, screenToDipRect) {
  try {
    const d = screenToDipRect(null, { x: Math.round(r.x), y: Math.round(r.y), width: Math.max(1, Math.round(r.w)), height: Math.max(1, Math.round(r.h)) });
    if (d && [d.x, d.y, d.width, d.height].every(Number.isFinite)) return { x: d.x, y: d.y, w: d.width, h: d.height };
  } catch { /* fall through */ }
  return r;
}

// Paints rectangles opaque black in a 4-bytes-per-pixel bitmap (BGRA or RGBA: black is the same in both).
function fillBlack(bitmap, width, height, rects) {
  for (const r of rects) {
    for (let y = r.y; y < r.y + r.h && y < height; y++) {
      const start = (y * width + r.x) * 4;
      const end = (y * width + Math.min(width, r.x + r.w)) * 4;
      for (let i = start; i < end; i += 4) { bitmap[i] = 0; bitmap[i + 1] = 0; bitmap[i + 2] = 0; bitmap[i + 3] = 255; }
    }
  }
  return bitmap;
}

// Pixelates rectangles of an RGBA bitmap in coarse blocks, so text in them can't be read but the picture
// still looks like the screen. Used for the Windows notification corner, which is hidden every time
// because a pop-up there can't be detected (see windowsToastZone); a solid black box there looked broken.
function pixelate(bitmap, width, height, rects, block = 12) {
  for (const r of rects) {
    const x1 = Math.min(width, r.x + r.w), y1 = Math.min(height, r.y + r.h);
    for (let by = Math.max(0, r.y); by < y1; by += block) {
      for (let bx = Math.max(0, r.x); bx < x1; bx += block) {
        const ex = Math.min(x1, bx + block), ey = Math.min(y1, by + block);
        let c0 = 0, c1 = 0, c2 = 0, n = 0;
        for (let y = by; y < ey; y++) for (let x = bx; x < ex; x++) { const i = (y * width + x) * 4; c0 += bitmap[i]; c1 += bitmap[i + 1]; c2 += bitmap[i + 2]; n++; }
        c0 = Math.round(c0 / n); c1 = Math.round(c1 / n); c2 = Math.round(c2 / n);
        for (let y = by; y < ey; y++) for (let x = bx; x < ex; x++) { const i = (y * width + x) * 4; bitmap[i] = c0; bitmap[i + 1] = c1; bitmap[i + 2] = c2; bitmap[i + 3] = 255; }
      }
    }
  }
  return bitmap;
}

// ---------- parsing what the OS tells us ----------
// Marks the frontmost real window (the lists come front-to-back on macOS and Windows).
const NOT_APP = new Set(['window server', 'dock', 'control center', 'controlcenter', 'notification center', 'notificationcenter', 'notification centre', 'usernotificationcenter', 'systemuiserver', 'textinputhost', 'shellexperiencehost', 'searchhost', 'startmenuexperiencehost', 'electron']);
function markFront(wins, selfNames = []) {
  const skip = new Set([...NOT_APP, ...selfNames.map((n) => n.toLowerCase())]);
  const f = wins.find((w) => w.w >= 120 && w.h >= 120 && !skip.has(String(w.app).toLowerCase()) && !(String(w.title) === 'Program Manager'));
  if (f) f.front = true;
  return wins;
}
function parseJsonWindows(text) {
  const s = String(text || '').trim();
  if (!s) throw new Error('the window list came back empty');
  let v;
  try { v = JSON.parse(s); } catch { throw new Error('the window list was unreadable'); }
  const arr = Array.isArray(v) ? v : [v];
  return arr.filter((w) => w && typeof w === 'object').map((w) => ({
    app: String(w.app || ''), title: String(w.title || ''), x: +w.x || 0, y: +w.y || 0, w: +w.w || 0, h: +w.h || 0,
    ...(typeof w.occ === 'boolean' ? { occ: w.occ } : {}), ...(w.alpha != null && Number.isFinite(+w.alpha) ? { alpha: +w.alpha } : {}),
    ...(w.priv ? { priv: true } : {}), ...(w.cloak ? { cloak: true } : {}),
  }));
}

const FRAME = 6, TITLEBAR = 40;
// `wmctrl -lGx` lines: id desktop x y w h class host title...
function parseWmctrl(text, currentDesktop) {
  const out = [];
  for (const line of String(text || '').split('\n')) {
    const m = /^(\S+)\s+(-?\d+)\s+(-?\d+)\s+(-?\d+)\s+(\d+)\s+(\d+)\s+(\S+)\s+(\S+)\s?(.*)$/.exec(line);
    if (!m) continue;
    const desktop = Number(m[2]);
    if (desktop !== -1 && currentDesktop != null && desktop !== currentDesktop) continue; // on another workspace
    const id = parseInt(m[1], 16);
    // wmctrl reports the window without its title bar and border, so widen the box to cover those too
    out.push({ id, app: m[7], title: m[9], x: +m[3] - FRAME, y: +m[4] - TITLEBAR, w: +m[5] + 2 * FRAME, h: +m[6] + TITLEBAR + FRAME });
  }
  return out;
}
// `xprop -root _NET_ACTIVE_WINDOW` -> "_NET_ACTIVE_WINDOW(WINDOW): window id # 0x4200007"
function activeWindowFrom(text) {
  const m = /#\s*(0x[0-9a-f]+)/i.exec(String(text || ''));
  return m ? parseInt(m[1], 16) : null;
}
function currentDesktopFrom(text) {
  for (const line of String(text || '').split('\n')) {
    const m = /^(\d+)\s+\*/.exec(line);
    if (m) return Number(m[1]);
  }
  return null;
}

// ---------- asking the OS ----------
// Errors say what went wrong in words (timed out, or what the tool printed), never the whole script.
const run = (cmd, args, timeout = 8000) => new Promise((resolve, reject) => {
  execFile(cmd, args, { timeout, maxBuffer: 8 * 1024 * 1024, windowsHide: true }, (err, stdout, stderr) => {
    if (err) {
      if (err.code === 'ENOENT') return reject(new Error(`${cmd} is not installed`));
      if (err.killed || err.signal) return reject(new Error(`${cmd} took longer than ${Math.round(timeout / 1000)} seconds`));
      const said = String(stderr || '').replace(/\s+/g, ' ').trim().slice(0, 300);
      return reject(new Error(`${cmd} stopped with code ${err.code}${said ? `: ${said}` : ''}`));
    }
    resolve({ stdout: String(stdout), stderr: String(stderr) });
  });
});

// Windows: one PowerShell helper kept running (WIN_HELPER), so each scan is a quick question instead of
// starting PowerShell and compiling C# again. One scan at a time. A helper that fails, hangs or quits is
// replaced on the next scan. `spawnImpl` and `cmd` are swappable for tests.
class WinScanner {
  constructor({ cmd = 'powershell.exe', script = () => WIN_HELPER, spawnImpl = require('node:child_process').spawn, startMs = 45000, scanMs = 20000 } = {}) {
    Object.assign(this, { cmd, script, spawnImpl, startMs, scanMs });
    this.p = null; this.chain = Promise.resolve();
  }
  start() {
    const os = require('node:os'), fs = require('node:fs'), path = require('node:path');
    const file = path.join(os.tmpdir(), `sw-winscan-${process.pid}.ps1`);
    fs.writeFileSync(file, '\ufeff' + this.script());   // a BOM: PowerShell then reads the file as UTF-8
    const p = this.spawnImpl(this.cmd, ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', file], { windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
    const st = { p, buf: '', err: '', waiting: null, dead: null };
    const settle = (fn) => { const w = st.waiting; st.waiting = null; if (w) fn(w); };
    p.stdout.setEncoding('utf8'); p.stderr.setEncoding('utf8');
    p.stdout.on('data', (d) => {
      st.buf += d;
      for (;;) {
        const m = /<<SW-(READY|END)>>\r?\n?/.exec(st.buf);
        if (!m) break;
        const out = st.buf.slice(0, m.index); st.buf = st.buf.slice(m.index + m[0].length);
        settle((w) => w.resolve(out));
      }
    });
    p.stderr.on('data', (d) => { st.err = (st.err + d).slice(-2000); });
    const gone = (why) => { st.dead = why; if (this.p === st) this.p = null; settle((w) => w.reject(new Error(why))); };
    p.on('error', (e) => gone(e.code === 'ENOENT' ? `${this.cmd} is not installed` : e.message));
    p.on('exit', (code) => gone(`${this.cmd} stopped with code ${code}${st.err.trim() ? `: ${st.err.replace(/\s+/g, ' ').trim().slice(0, 300)}` : ''}`));
    st.ready = this.wait(st, this.startMs, 'starting');
    this.p = st;
    return st;
  }
  wait(st, ms, what) {
    return new Promise((resolve, reject) => {
      if (st.dead) { reject(new Error(st.dead)); return; }
      const t = setTimeout(() => { if (st.waiting) { st.waiting = null; this.kill(st); reject(new Error(`${this.cmd} took longer than ${Math.round(ms / 1000)} seconds ${what}`)); } }, ms);
      st.waiting = { resolve: (v) => { clearTimeout(t); resolve(v); }, reject: (e) => { clearTimeout(t); reject(e); } };
    });
  }
  kill(st) { if (this.p === st) this.p = null; try { st.p.kill(); } catch { /* gone */ } }
  scan() {
    const job = this.chain.then(async () => {
      const st = this.p || this.start();
      await st.ready;
      const out = this.wait(st, this.scanMs, 'listing windows');
      st.p.stdin.write('scan\n');
      const text = (await out).trim();
      let parsed = null; try { parsed = JSON.parse(text); } catch { /* not an error object */ }
      if (parsed && !Array.isArray(parsed) && parsed.error) throw new Error(`could not list the windows: ${String(parsed.error).slice(0, 300)}`);
      return text;
    });
    this.chain = job.catch(() => {});
    return job;
  }
  stop() { const st = this.p; if (!st) return; try { st.p.stdin.write('quit\n'); } catch { /* gone */ } this.kill(st); }
}
let winScanner = null;

// macOS: every on-screen app window with its bounds, in points. Window titles are readable because the app already has Screen Recording access.
const MAC_SCRIPT = `
ObjC.import('CoreGraphics');
var opts = $.kCGWindowListOptionOnScreenOnly | $.kCGWindowListExcludeDesktopElements;
var arr = ObjC.deepUnwrap(ObjC.castRefToObject($.CGWindowListCopyWindowInfo(opts, $.kCGNullWindowID)));
// ordinary windows, plus notification pop-ups (drawn above everything by Notification Center)
var NC = /^(notification ?cent(er|re)|usernotificationcenter)$/i;
// (macOS 27 draws every pop-up inside one Notification Center window the size of the screen, on layer 23;
// the desktop widgets belong to Notification Center too, but sit below everything and show no messages)
JSON.stringify(arr.filter(function (w) { return w.kCGWindowBounds && (w.kCGWindowLayer === 0 || (NC.test(w.kCGWindowOwnerName || '') && w.kCGWindowLayer > 0 && (w.kCGWindowAlpha == null || w.kCGWindowAlpha > 0.02) && w.kCGWindowBounds.Width > 40)); }).map(function (w) {
  var b = w.kCGWindowBounds;
  return { app: w.kCGWindowOwnerName || '', title: w.kCGWindowName || '', x: b.X, y: b.Y, w: b.Width, h: b.Height, alpha: w.kCGWindowAlpha == null ? 0 : w.kCGWindowAlpha, layer: w.kCGWindowLayer };
}));`;

// macOS 27 and later: notification pop-ups are drawn inside one Notification Center window that covers the
// whole screen, so its bounds don't say where the pop-up is. Pop-ups always stack from the top-right corner,
// so that corner is what gets hidden (wide enough for a pop-up and its shadow, tall enough for a stack),
// not the whole screen. A Notification Center window the size of a pop-up (older macOS) is hidden as it is.
// a macOS pop-up is 344 points wide and 8 from the edge; a collapsed stack of them is about 160 tall
const NOTE_W = 372, NOTE_H = 240;
// Windows 11 (build 26100 and later) draws notification pop-ups without any window of their own: nothing in
// the window list changes when one slides in, so it cannot be found. Pop-ups always appear in the corner
// above the clock on the main screen, so that corner (room for a stack of two or three) is always hidden.
// a Windows 11 pop-up is 364 wide and 12 from the edge; one or two of them are about 230 tall
const TOAST_W = 384, TOAST_H = 260;
function windowsToastZone(workArea) {
  if (!workArea || !(workArea.width > 0) || !(workArea.height > 0)) return null;
  const w = Math.min(TOAST_W, workArea.width), h = Math.min(TOAST_H, workArea.height);
  return { x: workArea.x + workArea.width - w, y: workArea.y + workArea.height - h, w, h };
}
// Is a Windows notification pop-up on screen right now? Pop-ups have no window to find (above), but Windows
// writes every notification to the user's own notification database (wpndatabase.db, in their profile) with
// the moment it arrived. Only that time is read, never what the notification says. The corner is hidden when a
// pop-up arrived recently enough to still be showing, or when one that stays until dismissed (a reminder, an
// alarm, a call) arrived in the last few minutes. If the database can't be read, the corner is always hidden.
const FT_EPOCH = 11644473600000;                 // FILETIME (100 ns since 1601) to Unix ms
const TOAST_LONG_S = 25;                         // a "long" pop-up stays about 25 seconds
const TOAST_MARGIN_S = 10;                       // queueing, a slow pop-up animation, clocks
const STICKY_MIN = 10;                           // a pop-up that stays until dismissed: assume it's up for 10 minutes
// the pop-ups that stay until dismissed, matched as bytes (the payload may be stored as UTF-8 or UTF-16)
const STICKY_SQL = ['reminder', 'alarm', 'incomingCall'].flatMap((k) => {
  const t = `scenario="${k}"`;
  return [`instr(Payload, X'${Buffer.from(t, 'utf8').toString('hex')}') > 0`, `instr(Payload, X'${Buffer.from(t, 'utf16le').toString('hex')}') > 0`];
}).join(' OR ');
const toastSince = (now) => Math.round((now - STICKY_MIN * 60000 + FT_EPOCH) * 10000);
function parseToastInfo(stdout) {
  try {
    const o = JSON.parse(String(stdout || '').trim());
    if (!o || o.ok !== true) return null;
    return { last: Number(o.last) ? Number(o.last) / 10000 - FT_EPOCH : 0, sticky: Number(o.sticky) || 0, rows: Number(o.rows) || 0, toasts: Number(o.toasts) || 0, dur: Number(o.dur) || 5 };
  } catch { return null; }
}
// true: hide the corner. Unknown (null), or anything that doesn't add up, hides it.
function toastMayShow(info, now = Date.now()) {
  if (!info) return true;
  if (info.rows > 0 && info.toasts === 0) return true;          // notifications, but none recognised as pop-ups: the format changed
  if (info.sticky > 0) return true;
  if (!info.last) return false;
  if (info.last > now + 60000) return true;                     // the clock is off: can't tell
  const window = (Math.max(TOAST_LONG_S, Math.min(info.dur, 600)) + TOAST_MARGIN_S) * 1000;
  return now - info.last < window;
}
const TOAST_SCRIPT = (since) => `
$ErrorActionPreference = 'Stop'
try {
Add-Type -TypeDefinition @"
using System; using System.Text; using System.Runtime.InteropServices;
public static class Wpn {
  [DllImport("winsqlite3.dll", CallingConvention = CallingConvention.Winapi)] static extern int sqlite3_open_v2(byte[] f, out IntPtr db, int flags, IntPtr vfs);
  [DllImport("winsqlite3.dll", CallingConvention = CallingConvention.Winapi)] static extern int sqlite3_busy_timeout(IntPtr db, int ms);
  [DllImport("winsqlite3.dll", CallingConvention = CallingConvention.Winapi)] static extern int sqlite3_prepare_v2(IntPtr db, byte[] sql, int n, out IntPtr st, IntPtr tail);
  [DllImport("winsqlite3.dll", CallingConvention = CallingConvention.Winapi)] static extern int sqlite3_step(IntPtr st);
  [DllImport("winsqlite3.dll", CallingConvention = CallingConvention.Winapi)] static extern long sqlite3_column_int64(IntPtr st, int i);
  [DllImport("winsqlite3.dll", CallingConvention = CallingConvention.Winapi)] static extern int sqlite3_finalize(IntPtr st);
  [DllImport("winsqlite3.dll", CallingConvention = CallingConvention.Winapi)] static extern int sqlite3_close(IntPtr db);
  static byte[] U(string s) { return Encoding.UTF8.GetBytes(s + "\\0"); }
  public static long[] Read(string path, long since) {
    IntPtr db;
    if (sqlite3_open_v2(U(path), out db, 1, IntPtr.Zero) != 0) { sqlite3_close(db); throw new Exception("open"); }
    try {
      sqlite3_busy_timeout(db, 1500);
      string sticky = "(${STICKY_SQL})";
      string q = "SELECT IFNULL((SELECT MAX(ArrivalTime) FROM Notification WHERE LOWER(Type) = 'toast'), 0), (SELECT COUNT(*) FROM Notification WHERE LOWER(Type) = 'toast' AND ArrivalTime > " + since + " AND " + sticky + "), (SELECT COUNT(*) FROM Notification), (SELECT COUNT(*) FROM Notification WHERE LOWER(Type) = 'toast')";
      IntPtr st;
      if (sqlite3_prepare_v2(db, U(q), -1, out st, IntPtr.Zero) != 0) throw new Exception("prepare");
      try {
        int rc = sqlite3_step(st);
        if (rc != 100) throw new Exception("step " + rc);
        return new long[] { sqlite3_column_int64(st, 0), sqlite3_column_int64(st, 1), sqlite3_column_int64(st, 2), sqlite3_column_int64(st, 3) };
      } finally { sqlite3_finalize(st); }
    } finally { sqlite3_close(db); }
  }
}
"@
  $r = [Wpn]::Read((Join-Path $env:LOCALAPPDATA 'Microsoft\\Windows\\Notifications\\wpndatabase.db'), ${Number(since)})
  $dur = 5
  try { $v = (Get-ItemProperty 'HKCU:\\Control Panel\\Accessibility' -Name MessageDuration -ErrorAction Stop).MessageDuration; if ($v) { $dur = [int]$v } } catch { }
  '{"ok":true,"last":' + $r[0] + ',"sticky":' + $r[1] + ',"rows":' + $r[2] + ',"toasts":' + $r[3] + ',"dur":' + $dur + '}'
} catch { '{"ok":false,"error":' + (ConvertTo-Json ([string]$_.Exception.Message)) + '}' }
`;
async function windowsToastInfo(now = Date.now()) {
  try {
    const r = await run('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', TOAST_SCRIPT(toastSince(now))], 10000);
    return parseToastInfo(r.stdout);
  } catch { return null; }
}

function notificationZones(wins) {
  return wins.map((w) => {
    if (!/^(notification ?cent(er|re)|usernotificationcenter)$/i.test(String(w.app || '')) || !(w.w > 900)) return w;
    return { ...w, x: w.x + w.w - NOTE_W, w: NOTE_W, h: Math.min(w.h, NOTE_H), zone: true };
  });
}

// Windows: visible, not minimised windows with the owning process name, in physical pixels.
// Chrome does not put "Incognito" in GetWindowText (only a toolbar chip). The accessible window
// name from UI Automation does include it, so we enrich browser windows after the enum.
// Windows: the window list, through PowerShell and a little C# (user32). Split in parts so the same scan runs
// either once (WIN_SCRIPT) or inside a helper that stays running (WIN_HELPER): compiling the C# and starting
// PowerShell takes seconds on a slow or heavily scanned laptop, too long to do twice for every screenshot.
const WIN_TYPES = `
Add-Type -TypeDefinition @"
using System; using System.Text; using System.Collections.Generic; using System.Runtime.InteropServices; using System.Diagnostics;
public class WinInfo { public string app { get; set; } public string title { get; set; } public int x { get; set; } public int y { get; set; } public int w { get; set; } public int h { get; set; } public bool occ { get; set; } public bool priv { get; set; } public bool cloak { get; set; } public long hwnd { get; set; } public int pid { get; set; } }
public static class WinList {
  public delegate bool EnumProc(IntPtr h, IntPtr l);
  [DllImport("user32.dll")] static extern bool EnumWindows(EnumProc p, IntPtr l);
  [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll")] static extern bool IsIconic(IntPtr h);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetWindowText(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll")] static extern bool GetWindowRect(IntPtr h, out RECT r);
  [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  [DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
  [DllImport("user32.dll")] static extern int GetWindowLong(IntPtr h, int i);
  [DllImport("dwmapi.dll")] static extern int DwmGetWindowAttribute(IntPtr h, int a, out int v, int s);
  struct RECT { public int L, T, R, B; }
  public static List<WinInfo> All() {
    var list = new List<WinInfo>();
    EnumWindows(delegate (IntPtr h, IntPtr l) {
      if (!IsWindowVisible(h) || IsIconic(h)) return true;
      RECT r; if (!GetWindowRect(h, out r)) return true;
      var sb = new StringBuilder(512); GetWindowText(h, sb, 512);
      uint pid; GetWindowThreadProcessId(h, out pid);
      string app = ""; try { app = Process.GetProcessById((int)pid).ProcessName; } catch { }
      int cloaked = 0; try { DwmGetWindowAttribute(h, 14, out cloaked, 4); } catch { cloaked = 1; }
      int ex = GetWindowLong(h, -20);
      bool tool = (ex & 0x80) != 0, clickThrough = (ex & 0x20) != 0, noActivate = (ex & 0x08000000) != 0;
      bool occ = cloaked == 0 && !tool && !clickThrough && !noActivate && sb.Length > 0;
      list.Add(new WinInfo { app = app, title = sb.ToString(), x = r.L, y = r.T, w = r.R - r.L, h = r.B - r.T, occ = occ, priv = false, cloak = cloaked != 0, hwnd = h.ToInt64(), pid = (int)pid });
      return true;
    }, IntPtr.Zero);
    return list;
  }
}
"@
`;
const WIN_BODY = `
$wins = [WinList]::All()
$ua = $false
try { Add-Type -AssemblyName UIAutomationClient,UIAutomationTypes -ErrorAction Stop; $ua = $true } catch { $ua = $false }
$browsers = @('chrome','msedge','brave','chromium','firefox','opera','vivaldi','microsoftedge','arc','browser','waterfox','librewolf','floorp')
$cmds = @{}
try {
  Get-CimInstance Win32_Process -Filter "Name LIKE 'chrome%' OR Name LIKE 'msedge%' OR Name LIKE 'brave%' OR Name LIKE 'firefox%' OR Name LIKE 'opera%' OR Name LIKE 'vivaldi%' OR Name LIKE 'chromium%' OR Name LIKE 'waterfox%' OR Name LIKE 'librewolf%' OR Name LIKE 'floorp%'" -Property ProcessId,Name,CommandLine -ErrorAction SilentlyContinue | ForEach-Object {
    $n = ([string]$_.Name).ToLowerInvariant()
    if ($n -match 'chrome|msedge|brave|firefox|opera|vivaldi|chromium|waterfox|librewolf|floorp') {
      $cmds[[int]$_.ProcessId] = [string]$_.CommandLine
    }
  }
} catch { }
foreach ($w in $wins) {
  $app = ([string]$w.app).ToLowerInvariant()
  $isBrowser = $false
  foreach ($b in $browsers) { if ($app -eq $b -or $app.StartsWith($b + '.') -or $app.StartsWith($b + '-')) { $isBrowser = $true; break } }
  if (-not $isBrowser) { continue }
  if ($ua) {
    try {
      $el = [System.Windows.Automation.AutomationElement]::FromHandle([IntPtr]$w.hwnd)
      if ($null -ne $el) {
        $n = [string]$el.Current.Name
        if ($n -match '(?i)incognito|inprivate|private\\s*browsing|private\\s*window') { $w.priv = $true }
        if ($n -and $n.Length -gt 0) {
          $t = [string]$w.title
          if ($t -notmatch [regex]::Escape(($n.Substring(0, [Math]::Min(24, $n.Length))))) { $w.title = ($t + ' | ' + $n).Trim() }
        }
      }
    } catch { }
  }
  if (-not $w.priv -and $cmds.ContainsKey([int]$w.pid)) {
    $c = $cmds[[int]$w.pid]
    if ($c -match '(?i)--incognito|--inprivate|-private-window|(?:^|\\s)--private(?:\\s|$)') { $w.priv = $true }
  }
}
`;
const WIN_SCRIPT = `
$ErrorActionPreference = 'Stop'
${WIN_TYPES}
[void][WinList]::SetProcessDPIAware()
${WIN_BODY}
@($wins) | ConvertTo-Json -Compress -Depth 4`;
// The helper: sets up once, says READY, then answers each "scan" line with one JSON line and END.
const WIN_HELPER = `
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
${WIN_TYPES}
[void][WinList]::SetProcessDPIAware()
try { Add-Type -AssemblyName UIAutomationClient,UIAutomationTypes -ErrorAction Stop } catch { }
[Console]::Out.WriteLine('<<SW-READY>>'); [Console]::Out.Flush()
while ($true) {
  $line = [Console]::In.ReadLine()
  if ($null -eq $line -or $line -eq 'quit') { break }
  try {
${WIN_BODY}
    [Console]::Out.WriteLine((@($wins) | ConvertTo-Json -Compress -Depth 4))
  } catch {
    [Console]::Out.WriteLine((@{ error = [string]$_ } | ConvertTo-Json -Compress))
  }
  [Console]::Out.WriteLine('<<SW-END>>'); [Console]::Out.Flush()
}`;

async function listWindows(platform = process.platform, { selfNames = ['Workhelm'] } = {}) {
  if (platform === 'darwin') {
    const r = await run('osascript', ['-l', 'JavaScript', '-e', MAC_SCRIPT]);
    return markFront(notificationZones(parseJsonWindows(r.stdout.trim() ? r.stdout : r.stderr)), selfNames); // osascript may print a JXA result on either stream
  }
  if (platform === 'win32') {
    // the helper first; if it can't run (or failed just now) the one-off script, with plenty of time
    winScanner = winScanner || new WinScanner();
    let out;
    try { out = await winScanner.scan(); } catch (e) {
      try { out = (await run('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', WIN_SCRIPT], 40000)).stdout; } catch (e2) { throw new Error(`${e2.message} (helper: ${e.message})`); }
    }
    return markFront(parseJsonWindows(out), selfNames);
  }
  const [list, desk, act] = await Promise.all([
    run('wmctrl', ['-lGx']), run('wmctrl', ['-d']).catch(() => ({ stdout: '' })), run('xprop', ['-root', '_NET_ACTIVE_WINDOW']).catch(() => ({ stdout: '' })),
  ]);
  const wins = parseWmctrl(list.stdout, currentDesktopFrom(desk.stdout));
  const active = activeWindowFrom(act.stdout);
  const f = active != null ? wins.find((w) => w.id === active) : null;
  if (f) f.front = true;
  return wins;
}

module.exports = {
  CATEGORIES, ALWAYS, PAD, COVER_FULL, buildMatcher, decide, coverage, normalizeTerms, isBlocked, blockedRects, toImageRects, fillBlack, pixelate, toDipRect, subtract, visibleParts, solid,
  markFront, notificationZones, windowsToastZone, windowsToastInfo, toastMayShow, parseToastInfo, toastSince, TOAST_SCRIPT, STICKY_SQL, WIN_SCRIPT, WIN_HELPER, WinScanner, parseJsonWindows, parseWmctrl, activeWindowFrom, currentDesktopFrom, listWindows,
};
