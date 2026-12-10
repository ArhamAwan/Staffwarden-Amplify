// Dark or light: each person picks one in Profile › Appearance (or follows their computer). Every colour in
// the stylesheets is a --c-* variable (tools/phase1css.py) with a dark value and a light value in
// css/palette.css; the light set applies when <html data-mode="light">. Status colours mean the same in both.
// The choice is kept in this browser too, so the next visit is the right colour from the first frame
// (js/theme-boot.js sets it before anything is drawn).

export const THEMES = [
  { id: 'dark', name: 'Dark', desc: 'Quiet and easy on the eyes at night', sw: ['#0F1117', '#191D27', '#6B52E0'] },
  { id: 'light', name: 'Light', desc: 'White and light grey, for daytime', sw: ['#F5F6F8', '#FFFFFF', '#6B52E0'] },
  { id: 'system', name: 'Match my computer', desc: 'Dark or light, as your computer is set', sw: ['#0F1117', '#F5F6F8', '#6B52E0'] },
];
export const themeIds = THEMES.map((t) => t.id);
// themes people chose before (Night Glass, Obsidian Gold and the rest) are all dark
const known = (id) => (themeIds.includes(id) ? id : 'dark');

const media = typeof matchMedia === 'function' ? matchMedia('(prefers-color-scheme: light)') : null;
const resolve = (id) => (known(id) === 'system' ? (media && media.matches ? 'light' : 'dark') : known(id));

// the colours of the small preview on each choice (r g b)
const PREVIEW = {
  dark: { bg: '15 17 23', nav: '25 29 39', card: '25 29 39', ink: '232 234 240', muted: '166 172 186', a1: '107 82 224', a2: '139 118 242', atext: '175 162 255', sel: '107 82 224' },
  light: { bg: '245 246 248', nav: '255 255 255', card: '255 255 255', ink: '20 23 31', muted: '74 82 99', a1: '107 82 224', a2: '139 118 242', atext: '91 67 207', sel: '107 82 224' },
};
export const previewStyle = (id) => Object.entries(PREVIEW[resolve(id)]).map(([n, v]) => `--p-${n}:${v}`).join(';');
export const swatches = (id) => (THEMES.find((t) => t.id === known(id)) || THEMES[0]).sw;

let current = 'dark';
// The new look (released company by company): graphite and one purple, dark only. While it is on, the
// light and "match my computer" choices are kept but not applied.
let look = false;
try { look = localStorage.getItem('sw-look') === '2'; } catch { /* private window */ }
export const newLook = () => look;
export function setLook(on) {
  look = !!on;
  const root = document.documentElement;
  if (look) root.dataset.look = '2'; else delete root.dataset.look;
  try { if (look) localStorage.setItem('sw-look', '2'); else localStorage.removeItem('sw-look'); } catch { /* private window */ }
}
// put a mode on the page (and remember it for the next visit)
export function applyTheme(id) {
  current = known(id);
  const mode = look ? 'dark' : resolve(current);
  const root = document.documentElement;
  if (mode === 'light') root.dataset.mode = 'light'; else delete root.dataset.mode;
  root.dataset.theme = current;
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute('content', look ? '#0E0F13' : mode === 'light' ? '#F5F6F8' : '#0F1117');
  try { localStorage.setItem('sw-mode', current); localStorage.removeItem('sw-theme-css'); } catch { /* private window */ }
}
// following the computer: change along with it
if (media && media.addEventListener) media.addEventListener('change', () => { if (current === 'system') applyTheme('system'); });
// a client (or nobody signed in) sees what their computer is set to
export function clearTheme() { applyTheme('system'); }
