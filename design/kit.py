#!/usr/bin/env python3
"""What the mockup generators in design/ share: themes, shapes, and the page.

Colors are read from assets/index.css, so the mockups use the shipped themes.
"""
import re
from html import escape
from pathlib import Path

ROOT = Path(__file__).parent
CSS = (ROOT / '../assets/index.css').read_text()
KEYS = ('bg surface surface-2 surface-elev text text-muted border border-strong accent accent-2 '
        'accent-fg accent-soft directory-bg directory-fg').split()
THEMES = {}
for m in re.finditer(r'\n\[data-theme="([\w-]+)"\]\s*\{(.*?)\n\}', CSS, re.S):
    got = dict(re.findall(r'--([\w-]+):\s*([^;]+);', m[2]))
    THEMES[m[1]] = {k: got[k].strip() for k in KEYS}
assert len(THEMES) == 16, len(THEMES)

def decl(name):
    return ''.join(f'--{k}:{v};' for k, v in THEMES[name].items())

W, H = 1200, 750
FONT = "-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,'Helvetica Neue',Arial,sans-serif"
OK, WARN, BAD = '#15803d', '#b45309', '#dc2626'
v = lambda k: k if k[0] in '#n' and k != 'n' or k == 'none' else f'var(--{k})'

def R(x, y, w, h, r=0, f='surface', s=None, sw=1, o=None):
    return (f'<rect x="{x}" y="{y}" width="{w}" height="{h}" rx="{r}" fill="{v(f)}"'
            + (f' stroke="{v(s)}" stroke-width="{sw}"' if s else '')
            + (f' opacity="{o}"' if o is not None else '') + '/>')

def T(x, y, s, size=14, f='text', w=400, a='start', o=None):
    return (f'<text x="{x}" y="{y}" font-size="{size}" fill="{v(f)}"'
            + (f' font-weight="{w}"' if w != 400 else '')
            + (f' text-anchor="{a}"' if a != 'start' else '')
            + (f' opacity="{o}"' if o is not None else '') + f'>{escape(s)}</text>')

def L(x1, y1, x2, y2, s='border', sw=1):
    return f'<path d="M{x1} {y1}L{x2} {y2}" stroke="{v(s)}" stroke-width="{sw}"/>'

def C(x, y, r, f, s=None, sw=1.5):
    return f'<circle cx="{x}" cy="{y}" r="{r}" fill="{v(f)}"' + (f' stroke="{v(s)}" stroke-width="{sw}"' if s else '') + '/>'

ICONS = {
 'lock': 'M6 11h12v9H6zM8.5 11V8a3.5 3.5 0 0 1 7 0v3',
 'folder': 'M3 6h6l2 2.5h10V19H3z',
 'search': 'M11 5a6 6 0 1 0 0 12a6 6 0 0 0 0-12M15.5 15.5L20 20',
 'server': 'M4 5h16v6H4zM4 13h16v6H4zM7.5 8h.01M7.5 16h.01',
 'sliders': 'M4 7h9M17 7h3M4 17h3M11 17h9M15 5v4M9 15v4',
 'user': 'M12 4.5a3.5 3.5 0 1 0 0 7a3.5 3.5 0 0 0 0-7M5 20c.5-4 3-6 7-6s6.500 2 7 6',
 'key': 'M8 11a4 4 0 1 0 0 8a4 4 0 0 0 0-8M11 12.500L19 4.500M16 7.500l3 3',
 'file': 'M6 3h8l4 4v14H6zM14 3v4h4M9 12h6M9 16h6',
 'check': 'M5 12.500l4.500 4.500L19 7.500',
 'eye': 'M2.500 12C5 7.500 8 6 12 6s7 1.500 9.500 6C19 16.500 16 18 12 18s-7-1.500-9.500-6M12 9.500a2.500 2.500 0 1 0 0 5a2.500 2.500 0 0 0 0-5',
 'pencil': 'M5 19l1-4L16 5l3 3L9 18zM14 7l3 3',
 'shield': 'M12 3l7 3v5c0 5-3 8-7 10c-4-2-7-5-7-10V6z',
 'x': 'M6 6l12 12M18 6L6 18', 'down': 'M7 10l5 5l5-5', 'right': 'M10 7l5 5l-5 5', 'left': 'M14 7l-5 5l5 5',
 'heart': 'M3 12h4l3-7l4 14l3-7h4', 'all': 'M4 6h16M4 12h16M4 18h16',
 'image': 'M4 5h16v14H4zM4 16l5-5l4 4l3-3l4 4M15.500 9h.01',
}
def I(n, x, y, s=20, c='text', sw=1.7):
    return (f'<g transform="translate({x} {y}) scale({s/24:.4g})"><path d="{ICONS[n]}" fill="none" stroke="{v(c)}" '
            f'stroke-width="{sw*24/s:.3g}" stroke-linecap="round" stroke-linejoin="round"/></g>')

def dot(x, y, kind):
    """A status mark: shape as well as colour."""
    col = {'ok': OK, 'warn': WARN}[kind]
    g = I('check', x-7, y-7, 14, '#ffffff', 2) if kind == 'ok' else T(x, y+5, '!', 14, '#ffffff', 700, 'middle')
    return C(x, y, 10, col) + g

def button(x, y, w, s, primary=False, h=40):
    return (R(x, y, w, h, 7, 'accent' if primary else 'surface-elev', None if primary else 'border-strong')
            + T(x+w/2, y+h/2+5, s, 15, 'accent-fg' if primary else 'text', 600, 'middle'))

def field(x, y, w, value='', ph='', focus=False, h=42, secret=True):
    o = (R(x-3, y-3, w+6, h+6, 10, 'accent-soft') if focus else '')
    o += R(x, y, w, h, 7, 'surface', 'accent' if focus else 'border-strong', 2 if focus else 1)
    if value and secret:
        o += ''.join(C(x+18+i*12, y+h/2, 3.6, 'text') for i in range(value))
        if focus: o += R(x+16+value*12, y+11, 1.5, h-22, 0, 'accent')
    elif value: o += T(x+14, y+h/2+5, value, 15)
    else: o += T(x+14, y+h/2+5, ph, 15, 'text-muted')
    if secret: o += I('eye', x+w-34, y+h/2-10, 20, 'text-muted')
    return o

def tag(x, y, s, w, f='surface-2', c='text-muted'):
    return R(x, y, w, 23, 6, f) + T(x+w/2, y+16, s, 13, c, 600, 'middle')

def strength(x, y, w):
    b = (w-18)/4
    return (''.join(R(x+i*(b+6), y, b, 5, 2.5, OK if i < 3 else 'border') for i in range(4))
            + T(x, y+24, 'Strong. 14 characters, the minimum is 8.', 13, 'text-muted'))

def logo(x, y, s, plate='accent', ink='accent-fg'):
    k = s/512
    return (f'<g transform="translate({x} {y}) scale({k:.4g})"><rect width="512" height="512" rx="110" fill="{v(plate)}"/>'
            f'<path fill="{v(ink)}" d="M128 160h96l32 40h128a24 24 0 0 1 24 24v128a24 24 0 0 1-24 24H128a24 24 0 0 1-24-24V184a24 24 0 0 1 24-24z"/>'
            f'<path stroke="{v(plate)}" stroke-width="22" stroke-linecap="round" d="M162 258h188M162 302h140M162 346h92"/></g>')

FILES = [('Documents',1),('Family photos',1),('Music',1),('Projects',1),('Backups',1),('Videos',1),
         ('budget.xlsx',0),('garden.jpg',0),('itinerary.pdf',0),('notes.txt',0),('manual.pdf',0),('lake.jpg',0),
         ('recipes.docx',0),('floorplan.png',0),('invoice.pdf',0),('readme.md',0),('sunset.jpg',0),('contacts.csv',0)]
def browser(cols, right):
    o = R(0, 0, W, H, 0, 'bg') + R(0, 0, right, 52, 0, 'accent') + logo(18, 11, 30, 'accent-fg', 'accent')
    o += T(60, 33, 'Home', 17, 'accent-fg', 600) + I('search', right-44, 15, 22, 'accent-fg')
    gap, x0 = 14, 20
    cw = (right-2*x0-gap*(cols-1))/cols
    for i, (n, d) in enumerate(FILES):
        x, y = round(x0+(i % cols)*(cw+gap), 1), 72+(i//cols)*142
        if y > H: break
        f, c = ('directory-bg', 'directory-fg') if d else ('surface', 'text')
        o += R(x, y, round(cw, 1), 128, 9, f, None if d else 'border')
        ic = 'folder' if d else 'image' if n[-3:] in ('jpg', 'png') else 'file'
        o += I(ic, round(x+cw/2-22, 1), y+24, 44, c if d else 'text-muted', 1.6) + T(round(x+cw/2, 1), y+104, n, 14, c, 600 if d else 400, 'middle')
    return o

def dialog(x, y, w, h):
    return (R(0, 0, W, H, 0, '#000000', o=.5) + R(x+2, y+10, w-4, h, 16, '#000000', o=.22)
            + R(x, y, w, h, 14, 'surface-elev', 'border'))

def write(here, title, meta, h1, intro, designs, extra=''):
    """Writes one SVG per design and the page that compares them, into `here`."""
    out = []
    for n, (id_, name, draw, what, best, cost) in enumerate(designs):
        body = draw()
        head = f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {W} {H}" font-family="{FONT}" role="img" aria-label="{name} mockup">'
        style = f'<style>svg{{{decl("light-sapphire")}}}@media(prefers-color-scheme:dark){{svg{{{decl("dark-cobalt")}}}}}</style>'
        (here / f'{n+1}-{id_}.svg').write_text(head + style + body + '</svg>\n')
        out.append(f'''<section id="{id_}"><div class="top"><h2>{n+1}. {name}</h2><button type="button" class="zoom" id="zoom-{id_}" aria-pressed="false">View full size</button></div>
<p>{what}</p><div class="shot" tabindex="0" role="region" aria-label="{name} mockup, scrollable at full size">{head}{body}</svg></div>
<dl><div><dt>Best for</dt><dd>{best}</dd></div><div><dt>Trade-off</dt><dd>{cost}</dd></div></dl></section>''')

    vars_css = '\n'.join(f'[data-app={k}]{{color-scheme:{k.split("-")[0]};{decl(k)}}}' for k in THEMES)
    def picker(g):
        return ''.join(f'<button type="button" class="sw" id="t-{k}" data-t="{k}" aria-pressed="false" aria-label="{k.split("-")[1].title()}, {g}" title="{k.split("-")[1].title()}"'
                       f' style="background:linear-gradient(135deg,{t["bg"]} 50%,{t["accent"]} 50%)"></button>' for k, t in THEMES.items() if k.startswith(g))
    page = f'''<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>{title}</title>
<meta name="claude:search" content="{meta}">
<style>
:root{{color-scheme:light;{decl("light-sapphire")}}}
@media(prefers-color-scheme:dark){{:root:not([data-app]){{color-scheme:dark;{decl("dark-cobalt")}}}}}
{vars_css}
*{{box-sizing:border-box;min-width:0}}html{{scroll-padding-top:130px}}
body{{margin:0;background:var(--bg);color:var(--text);font:16px/1.55 {FONT}}}
header,main{{max-width:1240px;margin:auto;padding:0 20px}}header{{padding-top:40px;padding-bottom:20px}}
h1{{font-size:clamp(32px,5vw,44px);line-height:1.05;margin:0 0 12px;letter-spacing:-.02em}}h2{{font-size:26px;line-height:1.2;margin:0}}
p{{margin:0 0 14px;max-width:68ch}}
.bar{{position:sticky;top:0;z-index:2;background:var(--surface);border-block:1px solid var(--border)}}
.bar>div{{max-width:1240px;margin:auto;padding:8px 20px;display:flex;flex-wrap:wrap;gap:4px 24px;align-items:center}}
nav{{display:flex;flex-wrap:wrap;gap:0 18px}}a{{color:var(--accent-2);font-weight:600;padding:8px 0}}
.themes{{display:flex;flex-wrap:wrap;align-items:center;gap:6px}}#name{{min-width:9.5em;font-weight:600}}
.sw{{width:28px;height:28px;border-radius:50%;border:1px solid var(--border-strong);padding:0;cursor:pointer}}
.sw[aria-pressed=true]{{outline:3px solid var(--text);outline-offset:1px}}
:focus-visible{{outline:3px solid var(--accent-2);outline-offset:2px}}
section{{padding:36px 0 28px}}section+section{{border-top:1px solid var(--border)}}
.top{{display:flex;flex-wrap:wrap;justify-content:space-between;align-items:center;gap:8px;margin-bottom:6px}}
.zoom{{font:600 15px {FONT};min-height:44px;padding:0 16px;border-radius:7px;border:1px solid var(--border-strong);background:var(--surface);color:var(--text);cursor:pointer}}
.shot{{overflow-x:auto;border:1px solid var(--border-strong);border-radius:10px;line-height:0}}
.shot svg{{width:100%;height:auto;display:block}}.shot.full svg{{width:1200px;max-width:none}}
dl{{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,280px),1fr));gap:12px 32px;margin:18px 0 0}}dt{{font-weight:700}}dd{{margin:0;max-width:60ch}}
@media(max-width:700px){{.bar{{position:static}}html{{scroll-padding-top:12px}}.sw{{width:34px;height:34px}}}}
</style></head><body>
<header><h1>{h1}</h1>
<p>{intro}</p></header>
<div class="bar"><div><nav aria-label="Designs">{''.join(f'<a href="#{d[0]}">{d[1]}</a>' for d in designs)}</nav>
<div class="themes" role="group" aria-label="Theme"><span id="name" aria-live="polite">Sapphire, light</span>{picker('light')}{picker('dark')}</div></div></div>
<main>{''.join(out)}{extra}</main>
<script>{{
const root=document.documentElement,sw=[...document.querySelectorAll('.sw')];
const set=t=>{{root.dataset.app=t;for(const b of sw)b.setAttribute('aria-pressed',b.dataset.t===t);document.getElementById('name').textContent=document.getElementById('t-'+t).getAttribute('aria-label')}};
const mq=matchMedia('(prefers-color-scheme: dark)');let picked=false;
const auto=()=>{{if(!picked)set((root.dataset.theme?root.dataset.theme==='dark':mq.matches)?'dark-cobalt':'light-sapphire')}};
auto();mq.addEventListener('change',auto);const mo=new MutationObserver(auto);mo.observe(root,{{attributes:true,attributeFilter:['data-theme']}});
for(const b of sw)b.addEventListener('click',()=>{{picked=true;set(b.dataset.t)}});
for(const b of document.querySelectorAll('.zoom'))b.addEventListener('click',()=>{{const on=b.closest('section').querySelector('.shot').classList.toggle('full');b.setAttribute('aria-pressed',on);b.textContent=on?'Fit to page':'View full size'}});
}}</script></body></html>'''
    (here / 'index.html').write_text(page)
