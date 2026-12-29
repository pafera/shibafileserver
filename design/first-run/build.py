#!/usr/bin/env python3
"""Draws the four first-run settings mockups and the page that compares them.

Colors are read from assets/index.css, so the mockups use the shipped themes.
Run from anywhere: python3 design/first-run/build.py
"""
import re
from html import escape
from pathlib import Path

HERE = Path(__file__).parent
CSS = (HERE / '../../assets/index.css').read_text()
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

def guided():
    x, y, w, h = 130, 75, 940, 600
    o = browser(6, W) + dialog(x, y, w, h)
    o += f'<path fill="var(--accent)" d="M{x+300} {y}V{y+h}H{x+14}a14 14 0 0 1-14-14V{y+14}a14 14 0 0 1 14-14z"/>'
    o += logo(x+32, y+34, 48, 'accent-fg', 'accent')
    o += T(x+32, y+124, 'Set up your', 27, 'accent-fg', 700) + T(x+32, y+157, 'file server', 27, 'accent-fg', 700)
    sy = y+218
    o += L(x+46, sy, x+46, sy+148, 'accent-fg', 1.5)
    for i, (a, b) in enumerate([('Passwords', 'Who can change files'), ('Shared folder', 'What this server shows'), ('Review', 'Check and save')]):
        yy = sy+i*74
        o += C(x+46, yy, 15, 'accent-fg' if i == 0 else 'accent', 'accent-fg')
        o += T(x+46, yy+5, str(i+1), 14, 'accent' if i == 0 else 'accent-fg', 700, 'middle')
        o += T(x+76, yy-1, a, 16, 'accent-fg', 700 if i == 0 else 500) + T(x+76, yy+19, b, 13.5, 'accent-fg')
    o += I('shield', x+30, y+h-73, 22, 'accent-fg')
    o += T(x+62, y+h-65, 'Setup opens only on this', 13.5, 'accent-fg') + T(x+62, y+h-47, 'computer until you save.', 13.5, 'accent-fg')
    fx, fw = x+344, 552
    o += T(fx, y+58, 'Choose your passwords', 25, 'text', 700)
    o += T(fx, y+86, 'You need a write password to upload, rename or delete files.', 15, 'text-muted')
    o += T(fx, y+130, 'Write password', 15, 'text', 600) + tag(fx+fw-78, y+114, 'Required', 78, 'accent-soft', 'accent-2')
    o += field(fx, y+144, fw, 14, focus=True) + strength(fx, y+200, fw)
    o += T(fx, y+268, 'Shell password', 15, 'text', 600) + T(fx+fw, y+268, 'Recommended', 13.5, 'text-muted', a='end')
    o += field(fx, y+282, fw, ph='Set one to open Settings later')
    o += T(fx, y+344, 'Needed to come back to these settings after setup.', 13.5, 'text-muted')
    o += T(fx, y+388, 'Read password', 15, 'text', 600) + T(fx+fw, y+388, 'Optional', 13.5, 'text-muted', a='end')
    o += field(fx, y+402, fw, ph='Add a view-only password')
    o += T(fx, y+464, 'Share it with people who may see files but not change them.', 13.5, 'text-muted')
    o += L(x+300, y+h-88, x+w, y+h-88)
    o += T(fx, y+h-39, 'Not now', 15, 'accent-2', 600) + button(fx+fw-128, y+h-64, 128, 'Continue', True)
    return o

def console():
    x, y, w, h = 60, 40, 1080, 670
    o = browser(6, W) + dialog(x, y, w, h)
    o += T(x+28, y+43, 'Settings', 21, 'text', 700)
    o += R(x+260, y+16, 420, 40, 8, 'surface', 'border-strong') + I('search', x+272, y+26, 20, 'text-muted') + T(x+302, y+41, 'Search 55 settings', 15, 'text-muted')
    o += I('x', x+w-46, y+24, 24, 'text-muted') + L(x, y+72, x+w, y+72)
    o += R(x+1, y+73, 228, h-73-73, 0, 'bg') + L(x+229, y+72, x+229, y+h-72)
    nav = [('heart','Health','1'),('all','All settings','55'),('server','Server','19'),('lock','Passwords','4'),('sliders','Capabilities','19'),
           ('search','Search','5'),('user','Accounts','0'),('key','Tokens','0'),('file','File only','8')]
    for i, (ic, n, c) in enumerate(nav):
        yy, on = y+88+i*46, n == 'Passwords'
        if on: o += R(x+12, yy, 206, 40, 8, 'accent')
        col = 'accent-fg' if on else 'text'
        o += I(ic, x+24, yy+10, 20, col) + T(x+54, yy+25, n, 15, col, 600 if on else 400)
        if n == 'Health': o += C(x+197, yy+20, 10, WARN) + T(x+197, yy+25, c, 13, '#ffffff', 700, 'middle')
        else: o += T(x+204, yy+25, c, 13.5, 'accent-fg' if on else 'text-muted', a='end')
    mx, mw = x+258, w-258-28
    o += R(mx, y+92, mw, 66, 9, 'accent-soft') + dot(mx+28, y+125, 'warn')
    o += T(mx+52, y+120, 'Finish setting up this server', 15, 'text', 700)
    o += T(mx+52, y+141, 'Save a write password to turn on uploads. Add a shell password to return here.', 14)
    o += T(mx, y+196, 'Passwords', 20, 'text', 700) + T(mx, y+219, 'Each password unlocks a level of access. Saved values are never shown.', 14, 'text-muted')
    rows = [('Write password','Upload, rename and delete files.','Changed',14,''),('Shell password','Open Settings and run shell features.','Not set',0,'Set a password'),
            ('Read password','See files, but not change them.','Not set',0,'Set a password'),('Shell two-factor secret','From an authenticator app. Optional.','Not set',0,'Paste a Base32 secret')]
    for i, (n, d, st, val, ph) in enumerate(rows):
        yy = y+238+i*87
        if i: o += L(mx, yy, mx+mw, yy)
        o += T(mx, yy+38, n, 15.5, 'text', 600) + T(mx, yy+61, d, 14, 'text-muted')
        o += tag(mx+300, yy+32, st, 76, 'accent' if val else 'surface-2', 'accent-fg' if val else 'text-muted')
        o += field(mx+mw-390, yy+22, 390, val, ph, focus=bool(val))
    o += L(x, y+h-72, x+w, y+h-72) + C(x+34, y+h-36, 5, 'accent') + T(x+50, y+h-31, '1 unsaved change', 15, 'text', 600)
    o += T(x+182, y+h-31, 'Review', 15, 'accent-2', 600)
    o += button(x+w-28-134, y+h-56, 134, 'Save changes', True) + button(x+w-28-134-12-100, y+h-56, 100, 'Not now')
    return o

def access():
    o = R(0, 0, W, H, 0, 'bg') + R(0, 0, W, 60, 0, 'surface') + L(0, 60, W, 60)
    o += logo(24, 14, 32) + T(68, 36, 'ShibaFileServer', 16, 'text', 700)
    o += I('left', W-154, 20, 20, 'accent-2') + T(W-130, 36, 'Back to files', 15, 'accent-2', 600)
    for i, (ic, n) in enumerate([('shield','Access'),('server','Server'),('sliders','Capabilities'),('search','Search'),('user','Accounts'),('key','Tokens'),('heart','Health'),('file','File only')]):
        yy = 88+i*46
        if i == 0: o += R(16, yy, 188, 40, 8, 'accent-soft')
        o += I(ic, 28, yy+10, 20, 'accent-2' if i == 0 else 'text-muted') + T(60, yy+25, n, 15, 'text', 700 if i == 0 else 400)
    x0 = 244
    o += T(x0, 116, 'Who can use this server?', 28, 'text', 700)
    o += T(x0, 144, 'Each password opens one level. Right now anyone can browse, and nobody can change files.', 15, 'text-muted')
    cards = [('eye','Browse','Anyone','Read password','Add a password',0,['See folders and files','Download files'],'Optional'),
             ('pencil','Change files','Nobody yet','Write password','',14,['Upload new files','Rename, move and delete'],'Required'),
             ('shield','Manage server','This computer only','Shell password','Set a password',0,['Open these settings','Run shell features'],'Recommended')]
    for i, (ic, n, who, lab, ph, val, can, need) in enumerate(cards):
        x, w, on = x0+i*308, 292, i == 1
        o += R(x, 172, w, 326, 12, 'surface', 'accent' if on else 'border', 2 if on else 1)
        o += R(x+20, 192, 44, 44, 10, 'accent' if on else 'surface-2') + I(ic, x+30, 202, 24, 'accent-fg' if on else 'accent-2')
        o += T(x+78, 210, n, 18, 'text', 700) + T(x+78, 231, 'Now: '+who, 14, 'text-muted')
        for j, c in enumerate(can):
            o += I('check', x+20, 260+j*30, 18, 'accent-2', 2) + T(x+46, 274+j*30, c, 15)
        o += L(x+20, 332, x+w-20, 332)
        o += T(x+20, 366, lab, 15, 'text', 600) + T(x+w-20, 366, need, 13.5, 'text-muted', a='end')
        o += field(x+20, 380, w-40, val, ph, focus=on)
        if on: o += strength(x+20, 440, w-40).replace('Strong. 14 characters, the minimum is 8.', 'Strong, 14 characters')
        else:
            a, b = [('View-only. After setup, everyone', 'needs a password to see files.'), None, ('Without one, Settings closes', 'after your first save.')][i]
            o += T(x+20, 450, a, 14, 'text-muted') + T(x+20, 470, b, 14, 'text-muted')
    o += R(x0, 518, 908, 104, 12, 'surface', 'border')
    for i, (ic, a, b, c) in enumerate([('folder','Shared folder','/Users/sam/Shared','Change'),('server','Address','127.0.0.1:9999','Change')]):
        x = x0+20+i*454
        o += I(ic, x, 558, 24, 'accent-2') + T(x+40, 564, a, 15, 'text', 600) + T(x+40, 586, b, 14, 'text-muted') + T(x+412, 575, c, 15, 'accent-2', 600, 'end')
    o += L(x0+454, 536, x0+454, 604)
    o += R(0, 678, W, 72, 0, 'surface') + L(0, 678, W, 678) + C(x0+5, 714, 5, 'accent') + T(x0+22, 719, '1 unsaved change', 15, 'text', 600)
    return o + button(W-48-134, 694, 134, 'Save changes', True) + button(W-48-134-112, 694, 100, 'Not now')

def sheet():
    x, w = 720, 480
    o = browser(4, x) + R(x, 0, w, H, 0, 'surface-elev') + L(x, 0, x, H, 'border-strong')
    l, r = x+28, W-28
    o += T(l, 46, 'Finish setting up', 22, 'text', 700) + I('x', r-24, 26, 24, 'text-muted')
    o += T(l, 74, 'Your files are already being shared. Two steps left.', 14.5, 'text-muted')
    o += ''.join(R(l+i*143, 92, 137, 6, 3, 'accent' if i == 0 else 'border') for i in range(3))
    o += dot(l+11, 137, 'ok') + T(l+36, 134, 'Server is running', 16, 'text', 600) + T(l+36, 155, '127.0.0.1:9999', 14, 'text-muted') + L(x, 178, W, 178)
    o += R(x+1, 179, w-1, 186, 0, 'accent-soft') + C(l+11, 212, 10, 'surface-elev', 'accent', 2) + C(l+11, 212, 4.500, 'accent')
    o += T(l+36, 217, 'Set a write password', 16, 'text', 700) + T(r, 217, 'Required', 13.5, 'text', a='end')
    o += T(l+36, 241, 'Until you do, nobody can upload, rename or delete.', 14)
    o += field(l+36, 258, r-l-36, 14, focus=True) + strength(l+36, 314, r-l-36).replace('var(--text-muted)', 'var(--text)')
    for i, (a, b, c) in enumerate([('Set a shell password','Keeps these settings open to you after setup.','Recommended'),
                                   ('Add a view-only password','See and download files, but not change them.','Optional'),
                                   ('Choose the shared folder','/Users/sam/Shared','Optional')]):
        yy = 365+i*88
        o += L(x, yy, W, yy) + C(l+11, yy+40, 10, 'none', 'border-strong')
        o += T(l+36, yy+39, a, 16, 'text', 600) + T(l+36, yy+61, b, 14, 'text-muted')
        o += T(r-26, yy+39, c, 13.5, 'text-muted', a='end') + I('down', r-20, yy+24, 20, 'text-muted')
    o += L(x, 629, W, 629) + I('sliders', l, 642, 20, 'accent-2') + T(l+36, 657, 'All 55 settings', 15, 'accent-2', 600) + I('right', r-20, 642, 20, 'accent-2')
    o += L(x, 676, W, 676) + button(l, 693, 100, 'Not now') + button(r-300, 693, 300, 'Save and turn on uploads', True)
    return o

DESIGNS = [
 ('guided', 'Guided setup', guided, 'A three-step window that covers one topic at a time.',
  'People installing for the first time who may never open the full settings.',
  'It covers setup only. The full settings window still needs its own layout repair.'),
 ('console', 'Settings console', console, 'The current window, rebuilt: fixed search, categories down the side, aligned fields, and Save always in view.',
  'Keeping one window for both setup and everyday settings. It is the closest to the code you have.',
  'A new user still sees all nine categories on day one.'),
 ('access', 'Access page', access, 'A full page that shows who can browse, change files and manage the server, side by side.',
  'Making the three passwords easy to understand at a glance.',
  'The biggest build: settings moves from a pop-up to a page, with a stacked version for phones.'),
 ('sheet', 'Side checklist', sheet, 'A panel beside the file list. Files stay visible and usable while setup is finished.',
  'Letting people see their files first and finish setup when they are ready.',
  'It is easier to ignore, and the full settings list needs a wider view behind the last link.'),
]
out = []
for n, (id_, name, draw, what, best, cost) in enumerate(DESIGNS):
    body = draw()
    head = f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {W} {H}" font-family="{FONT}" role="img" aria-label="{name} mockup">'
    style = f'<style>svg{{{decl("light-sapphire")}}}@media(prefers-color-scheme:dark){{svg{{{decl("dark-cobalt")}}}}}</style>'
    (HERE / f'{n+1}-{id_}.svg').write_text(head + style + body + '</svg>\n')
    out.append(f'''<section id="{id_}"><div class="top"><h2>{n+1}. {name}</h2><button type="button" class="zoom" id="zoom-{id_}" aria-pressed="false">View full size</button></div>
<p>{what}</p><div class="shot" tabindex="0" role="region" aria-label="{name} mockup, scrollable at full size">{head}{body}</svg></div>
<dl><div><dt>Best for</dt><dd>{best}</dd></div><div><dt>Trade-off</dt><dd>{cost}</dd></div></dl></section>''')

vars_css = '\n'.join(f'[data-app={k}]{{color-scheme:{k.split("-")[0]};{decl(k)}}}' for k in THEMES)
def picker(g):
    return ''.join(f'<button type="button" class="sw" id="t-{k}" data-t="{k}" aria-pressed="false" aria-label="{k.split("-")[1].title()}, {g}" title="{k.split("-")[1].title()}"'
                   f' style="background:linear-gradient(135deg,{t["bg"]} 50%,{t["accent"]} 50%)"></button>' for k, t in THEMES.items() if k.startswith(g))
page = f'''<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>First-run setup designs</title>
<meta name="claude:search" content="Four SVG mockups for the first-run setup and settings screen of a file server: a guided wizard, a settings console, a full access page and a side checklist. Pick any of 16 color themes to recolor every mockup, enlarge each one, and compare what it suits and costs. A design comparison or UI options page.">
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
<header><h1>Four designs for first-run setup</h1>
<p>Each replaces the settings window a new install opens with. All colors come from ShibaFileServer’s own themes: pick one below to recolor every design. File names and paths are samples.</p></header>
<div class="bar"><div><nav aria-label="Designs">{''.join(f'<a href="#{d[0]}">{d[1]}</a>' for d in DESIGNS)}</nav>
<div class="themes" role="group" aria-label="Theme"><span id="name" aria-live="polite">Sapphire, light</span>{picker('light')}{picker('dark')}</div></div></div>
<main>{''.join(out)}</main>
<script>{{
const root=document.documentElement,sw=[...document.querySelectorAll('.sw')];
const set=t=>{{root.dataset.app=t;for(const b of sw)b.setAttribute('aria-pressed',b.dataset.t===t);document.getElementById('name').textContent=document.getElementById('t-'+t).getAttribute('aria-label')}};
const mq=matchMedia('(prefers-color-scheme: dark)');let picked=false;
const auto=()=>{{if(!picked)set((root.dataset.theme?root.dataset.theme==='dark':mq.matches)?'dark-cobalt':'light-sapphire')}};
auto();mq.addEventListener('change',auto);const mo=new MutationObserver(auto);mo.observe(root,{{attributes:true,attributeFilter:['data-theme']}});
for(const b of sw)b.addEventListener('click',()=>{{picked=true;set(b.dataset.t)}});
for(const b of document.querySelectorAll('.zoom'))b.addEventListener('click',()=>{{const on=b.closest('section').querySelector('.shot').classList.toggle('full');b.setAttribute('aria-pressed',on);b.textContent=on?'Fit to page':'View full size'}});
}}</script></body></html>'''
(HERE / 'index.html').write_text(page)
