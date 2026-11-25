#!/usr/bin/env python3
"""Phase 1 restyle: makes the web app's stylesheets calm and two-mode (dark and light).

Run once from the repo root over the stylesheets index.html loads:
    python3 tools/phase1css.py
For every declaration it:
  - flattens background gradients to one solid colour (fades to transparent, repeating patterns and
    loading shimmers stay); radial and conic "glow" layers are dropped
  - drops glows: box-shadows with a big blur or a coloured glow, text-shadow, drop-shadow filters and
    backdrop blur; focus rings (spread only) and hairline insets stay
  - corners: cards at most 12px, buttons 6-10px (pills on buttons become 8px); circles stay circles
  - font weights above 600 become 600
  - every colour becomes var(--c-N), with a dark value and a light value written to web/css/palette.css
    (dark on :root, light on :root[data-mode="light"]).
Idempotent: a converted file is marked and skipped.
"""
import colorsys, re, os, json

ROOT = os.path.join(os.path.dirname(__file__), '..', 'web')
MARK = '/* phase1: calm, two-mode */'
FILES = re.findall(r'href="/css/([^"]+)"', open(os.path.join(ROOT, 'index.html')).read())
FILES = [f for f in FILES if f not in ('palette.css', 'phase1.css')]
# the pages outside the app (marketing, sign-up, legal, developer console): same colours and type, but a
# marketing headline may stay bigger than an app page title
PUBLIC = ['welcome.css', 'start.css', 'legal.css', 'console.css']
FILES += PUBLIC
CAP = {'default': 32, 'welcome.css': 60, 'start.css': 44, 'legal.css': 44, 'console.css': 32}

HEX = re.compile(r'#([0-9A-Fa-f]{8}|[0-9A-Fa-f]{6}|[0-9A-Fa-f]{3,4})(?![0-9A-Fa-f\w-])')
VRGB = re.compile(r'rgb\(\s*var\(--v-[0-9a-f]{6}\s*,\s*(\d+)\s+(\d+)\s+(\d+)\s*\)\s*(?:/\s*([\d.]+%?)\s*)?\)')
RGB = re.compile(r'rgba?\(\s*(\d{1,3})\s*[,\s]\s*(\d{1,3})\s*[,\s]\s*(\d{1,3})\s*(?:[,/]\s*([\d.]+%?)\s*)?\)')
NAMED = re.compile(r'(?<![\w-])(white|black)(?![\w-])')

palette = {}   # (r,g,b,a) -> index


def alpha(a):
    if a is None or a == '':
        return 1.0
    return float(a[:-1]) / 100 if a.endswith('%') else float(a)


def hexrgb(h):
    if len(h) in (3, 4):
        h = ''.join(c * 2 for c in h)
    a = round(int(h[6:8], 16) / 255, 3) if len(h) == 8 else 1.0
    return int(h[0:2], 16), int(h[2:4], 16), int(h[4:6], 16), a


def ref(r, g, b, a, role='ink'):
    key = (int(r), int(g), int(b), round(float(a), 3), role)
    if key not in palette:
        palette[key] = len(palette) + 1
    return f'var(--c-{palette[key]})'


def recolor(v, role='ink'):
    v = VRGB.sub(lambda m: ref(m.group(1), m.group(2), m.group(3), alpha(m.group(4)), role), v)
    v = RGB.sub(lambda m: ref(m.group(1), m.group(2), m.group(3), alpha(m.group(4)), role), v)
    v = HEX.sub(lambda m: ref(*hexrgb(m.group(1)), role), v)
    v = NAMED.sub(lambda m: ref(255, 255, 255, 1, role) if m.group(1) == 'white' else ref(0, 0, 0, 1, role), v)
    return v


def role_of(p):
    # what a colour is for decides its light-mode value: a fill, a line, or ink
    if p.startswith('--'):
        if re.search(r'card|page|ground|bg|surface|wash|panel|solid|fill|tint|glass|track|hover|sel|night|helm|navy|moon|pane|hsoft|chat-me$|chat-note$', p):
            return 'bg'
        if re.search(r'line|edge|border|ring|shadow', p):
            return 'line'
        return 'ink'
    if p.startswith('background') or p in ('fill',):
        return 'bg'
    if p.startswith('border') or p.startswith('outline') or 'shadow' in p or p in ('stroke', 'column-rule', 'column-rule-color'):
        return 'line'
    return 'ink'


def split_top(s, sep=','):
    out, depth, cur, q = [], 0, '', None
    for ch in s:
        if q:
            cur += ch
            if ch == q:
                q = None
            continue
        if ch in '"\'':
            q = ch
        elif ch == '(':
            depth += 1
        elif ch == ')':
            depth -= 1
        if ch == sep and depth == 0:
            out.append(cur)
            cur = ''
        else:
            cur += ch
    out.append(cur)
    return out


COLOR_TOKEN = re.compile(VRGB.pattern + '|' + RGB.pattern.replace('(\\d{1,3})', '\\d{1,3}').replace('([\\d.]+%?)', '[\\d.]+%?') + '|' + HEX.pattern + '|\\btransparent\\b')


def colors_in(s):
    return [m.group(0) for m in re.finditer(r'rgb\(\s*var\([^)]*\)[^)]*\)|rgba?\([^()]*\)|#[0-9A-Fa-f]{3,8}\b|\btransparent\b', s)]


def is_clear(c):
    if c == 'transparent':
        return True
    m = VRGB.match(c) or RGB.match(c)
    if m:
        return alpha(m.group(4)) < 0.05
    m = HEX.match(c)
    return bool(m) and hexrgb(m.group(1))[3] < 0.05


def flatten_bg(value, rule):
    if 'background-size' in rule or 'mask' in rule:
        return value   # a pattern, a shimmer or a mask: keep its shape
    layers = split_top(value)
    out = []
    for layer in layers:
        L = layer.strip()
        low = L.lower()
        if re.match(r'(repeating-)?(radial|conic)-gradient\(', low):
            continue
        if low.startswith('linear-gradient('):
            cs = colors_in(L)
            if not cs or is_clear(cs[0]):
                out.append(L)   # a fade in from nothing (an edge fade): keep
                continue
            out.append(f'linear-gradient({cs[0]},{cs[0]})')
            continue
        out.append(L)
    if not [o for o in out if o.strip()]:
        return None
    return ', '.join(o.strip() for o in out)


LEN = re.compile(r'-?[\d.]+(?:px|em|rem)?(?![\w%])')


def calm_shadow(value):
    if value.strip() in ('none', 'inherit', 'initial', 'unset') or 'var(' in value and not re.search(r'\d', value):
        return value
    keep = []
    for sh in split_top(value):
        s = sh.strip()
        if not s:
            continue
        inset = 'inset' in s
        cs = colors_in(s)
        bare = s
        for c in cs:
            bare = bare.replace(c, ' ')
        nums = [float(re.sub(r'[a-z]+', '', n)) for n in LEN.findall(bare.replace('inset', ''))]
        blur = nums[2] if len(nums) > 2 else 0
        spread = nums[3] if len(nums) > 3 else 0
        col = cs[0] if cs else ''
        rgb = None
        m = VRGB.match(col) or RGB.match(col)
        if m:
            rgb = (int(m.group(1)), int(m.group(2)), int(m.group(3)), alpha(m.group(4)))
        elif HEX.match(col):
            rgb = hexrgb(HEX.match(col).group(1))
        chroma = rgb and (max(rgb[:3]) - min(rgb[:3])) > 40
        if blur == 0 and (spread or (len(nums) >= 2 and (nums[0] or nums[1]))):
            keep.append(s)          # focus rings and hairlines
        elif inset and blur <= 2:
            keep.append(s)
        elif not inset and not chroma and blur <= 12:
            keep.append(s)          # a small soft shadow under a menu or card
        # else: a glow or a big blurred shadow, dropped
    return ', '.join(keep) if keep else 'none'


BUTTONY = re.compile(r'btn|button|\.tk-pri|\.tk-ok|\.tk-warn|cta|\[type=submit\]')
NOT_BUTTON = re.compile(r'switch|toggle|knob|avatar|dot|badge|count|pill-dot|radio|checkbox')


def calm_radius(value, selector):
    buttony = BUTTONY.search(selector) and not NOT_BUTTON.search(selector)

    def one(m):
        n = float(m.group(1))
        if buttony:
            if n > 10:
                return '8px'
            return m.group(0)
        if 12 < n < 90:
            return '12px'
        return m.group(0)
    return re.sub(r'(?<![\w.])([\d.]+)px', one, value)


SMALL_OK = re.compile(r'avatar|\bcav\b|\.cp\b|\.cp-|kbd|sup\b|\.badge-dot|count|\.n\b|\.ct\b|seat|ini\b')


def min_text(v):
    # nothing smaller than 12px (secondary text is 12-13px); avatars and the payslip miniature excepted
    return re.sub(r'(?<![\w.-])(9|9\.5|10|10\.5|11|11\.5)px', '12px', v)


def process(css):
    out, i = [], 0
    for m in re.finditer(r'([^{}]*)\{([^{}]*)\}', css):
        sel, body = m.group(1), m.group(2)
        decls = split_top(body, ';')
        nd = []
        glow = False
        for d in decls:
            if ':' not in d:
                nd.append(d)
                continue
            prop, val = d.split(':', 1)
            p = prop.strip().lower()
            v = val
            if (p in ('background', 'background-image') or (p.startswith('--') and 'gradient' in v)) and 'gradient' in v:
                f = flatten_bg(v, body)
                v = (' none' if p == 'background-image' else ' transparent') if f is None else ' ' + f
            if p == 'box-shadow' or (p.startswith('--') and 'shadow' in p and re.search(r'\d+px', v)):
                v = ' ' + calm_shadow(v)
            if p == 'color-scheme' and v.strip() == 'dark':
                v = ' inherit'
            if p == 'text-shadow':
                v = ' none'
            if p in ('backdrop-filter', '-webkit-backdrop-filter'):
                v = ' none'
            if p in ('filter', '-webkit-filter') and re.search(r'blur\(\s*([2-9]\d|1\d\d)px', v):
                v = ' none'                        # a big blur is a glow: hide the whole thing
                glow = True
            if p in ('filter', '-webkit-filter') and 'drop-shadow' in v:
                v = re.sub(r'drop-shadow\((?:[^()]|\([^()]*\))*\)', '', v)
                if not v.strip():
                    v = ' none'
            if p in ('font-size', 'font') and not SMALL_OK.search(sel):
                v = min_text(v)
            if 'radius' in p:
                v = calm_radius(v, sel)
            if p == 'font-weight' and re.match(r'\s*(700|800|900|bold)\b', v):
                v = re.sub(r'(700|800|900|bold)', '600', v, count=1)
            if p == 'font' and re.search(r'(^|\s)(700|800|900|bold)\s', v):
                v = re.sub(r'(^|\s)(700|800|900|bold)(\s)', r'\g<1>600\3', v, count=1)
            v = recolor(v, role_of(p))
            nd.append(f'{prop}:{v}')
        out.append(css[i:m.start()])
        if glow:
            nd.append('visibility:hidden !important')
        out.append(f'{sel}{{{";".join(nd)}}}')
        i = m.end()
    out.append(css[i:])
    return ''.join(out)


# ---------- the two palettes ----------
def hls(r, g, b):
    return colorsys.rgb_to_hls(r / 255, g / 255, b / 255)


def rgb_of(h, l, s):
    return tuple(round(x * 255) for x in colorsys.hls_to_rgb(h, max(0, min(1, l)), max(0, min(1, s))))


NEUTRAL_H = 222 / 360
ACCENT_H = 252 / 360


def kind(r, g, b):
    h, l, s = hls(r, g, b)
    deg = h * 360
    if max(r, g, b) - min(r, g, b) <= 6:
        return 'grey'
    if 195 <= deg <= 330:
        return 'violet'
    return 'other'


def dark(c):
    r, g, b, a = c[:4]
    h, l, s = hls(r, g, b)
    if (r, g, b) in ((255, 255, 255), (0, 0, 0)):
        return (r, g, b, a)
    k = kind(r, g, b)
    if k in ('violet', 'grey'):
        role = c[4] if len(c) > 4 else 'ink'
        if role == 'bg' and 0.1 <= l < 0.35 and a < 0.99 and k == 'violet':
            return (25, 29, 39, 1)                # a see-through glass card: a solid #191D27 card
        if l < 0.35:                              # surfaces: neutral blue-grey, same brightness
            return (*rgb_of(NEUTRAL_H, l, min(s, 0.2) if k == 'violet' else 0.16), a)
        if s >= 0.55 and l < 0.85:                # the accent: one purple (near-white lilac is text, not accent)
            return (*rgb_of(ACCENT_H, l, s), a)
        nl = l + 0.04 if 0.5 <= l < 0.82 else l   # ink: neutral grey, secondary text a touch lighter
        return (*rgb_of(NEUTRAL_H, nl, min(s, 0.12)), a)
    return (r, g, b, a)


def light(c):
    role = c[4] if len(c) > 4 else 'ink'
    r, g, b, a = dark(c)
    h, l, s = hls(r, g, b)
    INK = (16, 19, 28)
    if (r, g, b) == (255, 255, 255):
        if a >= 0.99:
            return (255, 255, 255, 1)             # white on purple and status fills stays white
        if role == 'bg':                          # see-through glass: white cards, faint grey tints
            if a <= 0.07:
                return (255, 255, 255, 1)
            return (*INK, round(a * 0.45 if a <= 0.15 else min(0.1, a * 0.3), 3))
        return (*INK, round(min(0.9, a), 3))
    if (r, g, b) == (0, 0, 0):
        if role == 'ink':
            return (*INK, a)
        return (*INK, round(a * (0.6 if a >= 0.4 else 0.3), 3))
    k = kind(r, g, b)
    if k == 'grey' or (k == 'violet' and s < 0.55):
        if l < 0.35:
            if role == 'bg':                      # surfaces: page grey, white cards
                if (r, g, b, a) == (25, 29, 39, 1):
                    return (255, 255, 255, 1)
                nl = 0.965 if l < 0.09 else 1.0 if l < 0.30 else 0.9
            elif role == 'line':
                nl = 0.88
            else:                                 # dark ink on a bright chip: light ink on its now-dark chip
                nl = min(0.97, 1.04 - l)
            return (*rgb_of(NEUTRAL_H, nl, 0.14), a)
        if role == 'bg' and a < 0.99:             # a see-through grey panel: a faint grey on white
            return (*INK, round(min(0.05, a * 0.1), 3))
        return (*rgb_of(NEUTRAL_H, max(0.06, min(0.42, 1.04 - l)), min(s, 0.14)), a)   # ink, and light fills turn dark
    if k == 'violet':                             # the purple accent
        if l < 0.35:                              # deep purple fills: soft lilac
            return (*rgb_of(ACCENT_H, 0.93 - l * 0.4, min(s, 0.9)), a)
        if l >= 0.62:
            if role == 'bg' and a < 0.99:
                return (r, g, b, a)
            return (*rgb_of(ACCENT_H, max(0.38, 1.05 - l), s), a)
        if role == 'bg' and 0.4 <= a < 0.99:      # a strong see-through purple fill: a soft tint on white
            return (r, g, b, round(a * 0.35, 3))
        return (r, g, b, a)
    if role == 'bg' and a < 0.99:                 # status tints stay soft
        return (r, g, b, a)
    if l > 0.5:                                   # status colours on white: deeper
        return (*rgb_of(h, max(0.26, 0.94 - l), min(1, s)), a)
    if l > 0.28:
        return (*rgb_of(h, l * 0.78, min(1, s)), a)
    return (r, g, b, a)


def css_color(c):
    r, g, b, a = c[:4]
    return f'rgb({r} {g} {b})' if a >= 0.999 else f'rgb({r} {g} {b} / {round(a, 3)})'


SERIF = re.compile(r"var\(--serif\)|Instrument Serif|Warden Serif")
LOGO = re.compile(r'wordmark|lk-st-mark|\.brand\b')


def type_pass(css, cap_px=32):
    """Display serif and the old sans become the app font (Inter, via the font variables); headings set in
    the serif become 600 and no bigger than 32px. The logo keeps its own type (phase1.css)."""
    # the old serif becomes var(--serif) (Inter, bolder: below); the old sans becomes var(--sans) and keeps its weight
    def fam(m):
        sel, b = m.group(1), m.group(2)
        if '@font-face' in sel:
            return m.group(0)     # a font's own name stays as it is
        b = re.sub(r"""font-family\s*:\s*(['"]?)(Instrument Serif)\1[^;}]*""", 'font-family:var(--serif)', b)
        b = re.sub(r"""font-family\s*:\s*(['"]?)(Instrument Sans|Instrument|Bricolage)\1[^;}]*""", 'font-family:var(--sans)', b)
        # the same names inside the font shorthand: "600 13px 'Instrument Sans', sans-serif"
        b = re.sub(r"""(font\s*:[^;}]*?)(['"]?)Instrument Serif\2(\s*,[^;}]*)?""", r'\1var(--serif)', b)
        b = re.sub(r"""(font\s*:[^;}]*?)(['"]?)(Instrument Sans|Instrument|Bricolage)\2(\s*,[^;}]*)?""", r'\1var(--sans)', b)
        return sel + '{' + b + '}'
    css = re.sub(r'([^{}]*)\{([^{}]*)\}', fam, css)

    def blk(m):
        sel, b = m.group(1), m.group(2)
        if not re.search(r'font(-family)?\s*:[^;]*(var\(--serif\)|Instrument Serif)', b) or LOGO.search(sel) or '@font-face' in sel:
            return m.group(0)
        b = re.sub(r'(font\s*:\s*)(italic\s+)?400\b', r'\g<1>600', b)
        b = re.sub(r'font-weight\s*:\s*400', 'font-weight:600', b)
        b = re.sub(r'font-style\s*:\s*italic', 'font-style:normal', b)
        if 'font-weight' not in b and not re.search(r'font\s*:', b):
            b = b.rstrip().rstrip(';') + ';font-weight:600'
        cap = lambda mm: f'{cap_px}px' if float(mm.group(1)) > cap_px else mm.group(0)
        def sized(dm):
            t = dm.group(0)
            if re.search(r'clamp\([^)]*\)', t) and max(map(float, re.findall(r'([\d.]+)px', t) or [0])) > cap_px:
                t = re.sub(r'clamp\(([^,]*),([^,]*),[^)]*\)', lambda c: f'clamp({c.group(1)},{c.group(2)},{cap_px}px)' if cap_px > 32 else f'{cap_px}px', t)
            return re.sub(r'([\d.]+)px', cap, t)
        b = re.sub(r'font(-size)?\s*:[^;]+', sized, b)
        return sel + '{' + b + '}'
    return re.sub(r'([^{}]*)\{([^{}]*)\}', blk, css)


KEEP_WHITE = re.compile(r'avatar|\bav\b|-av\b|\bcav\b|\bava?\b|initials|pkey|btn|button|badge|cta|primary|tk-pri|tk-ok|tk-warn|knob|\.dot|count|toast|tooltip|\.tip\b|kbd|swatch|thumb|shot|play')


def lum(c):
    f = lambda v: (v / 255) / 12.92 if v / 255 <= .03928 else ((v / 255 + .055) / 1.055) ** 2.4
    return .2126 * f(c[0]) + .7152 * f(c[1]) + .0722 * f(c[2])


def white_pass(css, by_index, white):
    """Pure white text sitting on see-through glass would vanish in light mode: it becomes --ink-strong
    (white in dark, near-black in light), unless its own fill stays dark enough in light mode, or it is an
    avatar, a button or a badge (those set their own fill)."""
    W = f'var(--c-{white})'

    def blk(m):
        sel, body = m.group(1), m.group(2)
        decls = body.split(';')
        if not any(re.match(r'\s*(color|-webkit-text-fill-color)\s*:', d) and W in d for d in decls):
            return m.group(0)
        idx = [int(i) for d in decls if re.match(r'\s*background(-color)?\s*:', d) for i in re.findall(r'var\(--c-(\d+)\)', d)]
        if idx:
            c = light(by_index[idx[0]])
            bg = [c[i] * c[3] + (245, 246, 248)[i] * (1 - c[3]) for i in range(3)]
            if 1.05 / (lum(bg) + .05) >= 3:
                return m.group(0)
        elif KEEP_WHITE.search(sel):
            return m.group(0)
        out = [re.sub(re.escape(W), 'var(--ink-strong)', d) if re.match(r'\s*(color|-webkit-text-fill-color|caret-color)\s*:', d) else d for d in decls]
        return sel + '{' + ';'.join(out) + '}'
    return re.sub(r'([^{}]*)\{([^{}]*)\}', blk, css)


def main():
    changed = {}
    for f in FILES:
        p = os.path.join(ROOT, 'css', f)
        s = open(p).read()
        if s.startswith(MARK):
            continue
        changed[f] = type_pass(process(s), CAP.get(f, 32))
    pal = os.path.join(ROOT, 'css', 'palette.json')
    if not changed and os.path.exists(pal):    # already converted: rebuild the palette only
        for k, v in json.load(open(pal)).items():
            palette.setdefault(tuple(json.loads(k)), v)
    by_index = {v: k for k, v in palette.items()}
    white = palette.get((255, 255, 255, 1.0, 'ink'))
    for f, s in changed.items():
        if white:
            s = white_pass(s, by_index, white)
        open(os.path.join(ROOT, 'css', f), 'w').write(MARK + '\n' + s)
    json.dump({json.dumps(list(k)): v for k, v in palette.items()}, open(pal, 'w'))
    items = sorted(palette.items(), key=lambda kv: kv[1])
    d = ';'.join(f'--c-{n}:{css_color(dark(k))}' for k, n in items)
    l = ';'.join(f'--c-{n}:{css_color(light(k))}' for k, n in items)
    # the payslip preview is paper: the same in both modes
    co = open(os.path.join(ROOT, 'css', 'company.css')).read()
    paper = sorted({int(i) for m in re.finditer(r'(\.cp[\w-]*[^{}]*)\{([^{}]*)\}', co) for i in re.findall(r'var\(--c-(\d+)\)', m.group(2))})
    pin = ';'.join(f'--c-{i}:{css_color(dark(by_index[i]))}' for i in paper if i in by_index)
    open(os.path.join(ROOT, 'css', 'palette.css'), 'w').write(
        '/* Generated by tools/phase1css.py: every colour in the app, dark (the default) and light. */\n'
        f':root{{{d}}}\n:root[data-mode="light"]{{{l}}}\n:root[data-mode="light"] .cp{{{pin}}}\n'
        ':root{--ink-strong:#FFFFFF}\n:root[data-mode="light"]{--ink-strong:#14171F}\n')
    print('converted', len(changed), 'files,', len(palette), 'colours')


if __name__ == '__main__':
    main()
