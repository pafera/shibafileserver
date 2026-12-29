#!/usr/bin/env python3
"""Draws the four menu mockups and the page that compares them.

Run from anywhere: python3 design/menus/build.py
"""
import sys
from pathlib import Path

HERE = Path(__file__).parent
sys.dont_write_bytecode = True
sys.path.insert(0, str(HERE.parent))
from kit import *

ICONS.update({
 'plus': 'M12 5v14M5 12h14', 'more': 'M6 12h.01M12 12h.01M18 12h.01',
 'trash': 'M5 7h14M9 7V4h6v3M7 7l1 13h8l1-13M10.500 11v5M13.500 11v5',
 'copy': 'M9 9h11v11H9zM5 15H4V4h11v1', 'move': 'M4 12h14M13 7l5 5l-5 5M20 5v14',
 'download': 'M12 4v11M7.500 11l4.500 4.500l4.500-4.500M4 20h16', 'upload': 'M12 16V5M7.500 9L12 4.500L16.500 9M4 20h16',
 'link': 'M10 14l4-4M9 10l-3 3a3.500 3.500 0 0 0 5 5l3-3M15 14l3-3a3.500 3.500 0 0 0-5-5l-3 3',
 'star': 'M12 4l2.500 5.200l5.500.8l-4 4l1 5.500l-5-2.700l-5 2.700l1-5.500l-4-4l5.500-.8z',
 'clock': 'M12 4a8 8 0 1 0 0 16a8 8 0 0 0 0-16M12 8v4l3 2', 'grid': 'M4 4h6.500v6.500H4zM13.500 4H20v6.500h-6.500zM4 13.500h6.500V20H4zM13.500 13.500H20V20h-6.500z',
 'sort': 'M7 5v14M4 16l3 3l3-3M13 6h7M13 12h5M13 18h3', 'columns': 'M4 5h16v14H4zM12 5v14',
 'chart': 'M4 20h16M7 16v-5M12 16V6M17 16v-8', 'tasks': 'M4 7l1.500 1.500L8 6M4 16l1.500 1.500L8 15M11 7.500h9M11 16.500h9',
 'logout': 'M10 5H5v14h5M14 8l4 4l-4 4M18 12H9', 'power': 'M12 4v8M7.500 6.500a7.500 7.500 0 1 0 9 0',
 'globe': 'M12 4a8 8 0 1 0 0 16a8 8 0 0 0 0-16M4 12h16M12 4c-5 5-5 11 0 16c5-5 5-11 0-16',
 'keyboard': 'M3 6h18v12H3zM7 10h.01M11 10h.01M15 10h.01M8 14h8', 'undo': 'M8 5L4 9l4 4M4 9h10a5 5 0 0 1 0 10h-4',
 'play': 'M4 5h16v14H4zM10 9l5 3l-5 3z', 'tag': 'M4 4h8l8 8l-8 8l-8-8zM8 8h.01', 'archive': 'M4 5h16v4H4zM5.500 9v10h13V9M10 13h4',
 'send': 'M4 12l16-7l-6 15l-3-6z', 'log': 'M6 3h12v18H6zM9 8h6M9 12h6M9 16h4', 'gear': 'M12 9a3 3 0 1 0 0 6a3 3 0 0 0 0-6M12 4v2.500M12 17.500V20M4 12h2.500M17.500 12H20M6.300 6.300l1.800 1.800M15.900 15.900l1.800 1.800M17.700 6.300l-1.800 1.800M8.100 15.900l-1.800 1.800',
 'swatch': 'M4 4h7v16H4zM11 9l5-4l4 5l-9 8M7.500 16.500h.01', 'cursor': 'M6 4l12 7l-5.500 1.500L10 18z',
})

def panel(x, y, w, h):
    return R(x+1, y+7, w-2, h, 13, '#000000', o=.2) + R(x, y, w, h, 11, 'surface-elev', 'border-strong')

def item(x, y, w, ic, s, hint='', on=False, sub=False, tone='text', h=38):
    """One menu row: icon, name, then a hotkey or an arrow at the right."""
    c = 'accent-fg' if on else tone
    o = R(x+6, y, w-12, h, 7, 'accent') if on else ''
    o += I(ic, x+18, y+h/2-10, 20, c if on or tone != 'text' else 'text-muted') + T(x+50, y+h/2+5, s, 15, c, 600 if on else 400)
    if sub: o += I('right', x+w-34, y+h/2-10, 20, c if on else 'text-muted')
    elif hint: o += T(x+w-20, y+h/2+5, hint, 13.5, c if on else 'text-muted', a='end')
    return o

def rows(x, y, w, items, h=38):
    """Rows in order; None is a divider. Returns the drawing and the end."""
    o = ''
    for it in items:
        if it is None:
            o += L(x+14, y+6, x+w-14, y+6); y += 13
        else:
            o += item(x, y, w, *it[:2], h=h, **(it[2] if len(it) > 2 else {})); y += h
    return o, y

def menu(x, y, w, items, head=0, h=38):
    body, end = rows(x, y+8+head, w, items, h)
    return panel(x, y, w, end-y+8) + body

def switch(x, y, on):
    return R(x, y, 38, 22, 11, 'accent' if on else 'surface-2', None if on else 'border-strong') + C(x+(27 if on else 11), y+11, 7.5, 'accent-fg' if on else 'text-muted')

def folder(x0, y0, w, cols, beside=False, picked='garden.jpg', step=138):
    """The file list, with one file selected. Also says where that file is."""
    o, at, gap = '', (0, 0), 14
    cw = (w-gap*(cols-1))/cols
    files = list(FILES)
    if beside:  # The selected file sits in the fourth column, left of its menu.
        files[7], files[9] = files[9], files[7]
    for i, (n, d) in enumerate(files):
        x, y = round(x0+(i % cols)*(cw+gap), 1), y0+(i//cols)*step
        if y > H: break
        on = n == picked
        if on: at = (x, y)
        f, c = ('directory-bg', 'directory-fg') if d else ('surface', 'text')
        o += R(x, y, round(cw, 1), step-14, 9, 'accent-soft' if on else f, 'accent' if on else None if d else 'border', 2 if on else 1)
        ic = 'folder' if d else 'image' if n[-3:] in ('jpg', 'png') else 'file'
        o += I(ic, round(x+cw/2-21, 1), y+22, 42, c if d else 'text-muted', 1.6) + T(round(x+cw/2, 1), y+step-36, n, 14, c, 600 if d or on else 400, 'middle')
        if on: o += I('more', x+cw-32, y+6, 22, 'text', 2.6)
    return o, at

def bar(open_menu=True):
    o = R(0, 0, W, 56, 0, 'surface') + L(0, 56, W, 56)
    if open_menu: o += R(14, 9, 38, 38, 8, 'accent-soft', 'accent')
    return o + I('all', 22, 17, 22) + T(68, 34, 'Home', 16, 'text', 700)

FLAG = lambda **k: k
def flyouts():
    f, _ = folder(20, 76, W-40, 6, True)
    o = R(0, 0, W, H, 0, 'bg') + f + bar()
    o += button(W-298, 9, 128, 'Upload', True, 38) + button(W-158, 9, 138, 'New folder', h=38)
    o += R(150, 9, 330, 38, 8, 'bg', 'border-strong') + I('search', 162, 18, 20, 'text-muted') + T(192, 33, 'Search this folder', 15, 'text-muted')
    S = FLAG(sub=True)
    o += menu(14, 64, 250, [('plus', 'New', S), ('search', 'Find', S), ('folder', 'Go to', S), ('eye', 'View', FLAG(sub=True, on=True)), ('chart', 'Tools', S),
                            ('sliders', 'Preferences', S), ('server', 'Server', S), None, ('logout', 'Log out', FLAG(hint='w'))])
    x, y, w = 270, 178, 320
    o += panel(x, y, w, 356)
    o += T(x+20, y+31, 'Layout', 13.5, 'text-muted', 600)
    for i, (ic, s) in enumerate([('all', 'List'), ('grid', 'Grid'), ('image', 'Photos')]):
        on = i == 1
        o += R(x+16+i*98, y+42, 92, 60, 8, 'accent' if on else 'surface-2') + I(ic, x+52+i*98, y+50, 20, 'accent-fg' if on else 'text')
        o += T(x+62+i*98, y+91, s, 13.5, 'accent-fg' if on else 'text', 600, 'middle')
    o += item(x, y+108, w, 'grid', 'All view styles', 'v') + item(x, y+146, w, 'sort', 'Sort by name', 's')
    o += I('search', x+18, y+193, 20, 'text-muted') + T(x+50, y+208, 'Zoom', 15)
    o += R(x+w-136, y+188, 118, 30, 7, 'surface-2') + T(x+w-118, y+209, '−', 18, 'text', 600, 'middle') + T(x+w-77, y+208, '100%', 14, a='middle') + T(x+w-36, y+209, '+', 18, 'text', 600, 'middle')
    o += L(x+14, y+226, x+w-14, y+226)
    for i, (ic, s, v_) in enumerate([('columns', 'Dual pane', 0), ('eye', 'Show hidden files', 1)]):
        o += item(x, y+232+i*38, w, ic, s) + switch(x+w-56, y+240+i*38, v_)
    o += item(x, y+308, w, 'play', 'Slide show', sub=True)
    x, y, w = 806, 206, 328
    o += panel(x, y, w, 474)
    o += I('image', x+18, y+16, 20, 'text-muted') + T(x+50, y+31, 'garden.jpg', 15, 'text', 700) + T(x+w-20, y+31, '2.4 MB', 13.5, 'text-muted', a='end')
    for i, (ic, s) in enumerate([('eye', 'Open'), ('download', 'Download'), ('link', 'Share'), ('trash', 'Delete')]):
        c = 'text'
        o += R(x+14+i*76, y+46, 72, 58, 8, 'surface-2') + I(ic, x+40+i*76, y+54, 20, c) + T(x+50+i*76, y+94, s, 13, c, 600, 'middle')
    g, _ = rows(x, y+112, w, [('pencil', 'Rename', FLAG(hint='r')), ('copy', 'Copy', FLAG(hint='c')), ('move', 'Move', FLAG(hint='m')), ('copy', 'Duplicate', FLAG(hint='D')),
                              ('send', 'Send to a device', FLAG(hint='g')), ('archive', 'Compress', FLAG(hint='j')), None, ('cursor', 'Select', S), ('tag', 'Tags and versions', S), ('more', 'More', S)])
    return o + g

def commands():
    f, _ = folder(20, 76, W-40, 6)
    o = R(0, 0, W, H, 0, 'bg') + f + bar() + R(0, 0, W, H, 0, '#000000', o=.5)
    x, y, w, h = 30, 46, 730, 658
    o += panel(x, y, w, h) + I('search', x+22, y+22, 24, 'accent-2') + R(x+60, y+22, 1.5, 24, 0, 'accent') + T(x+68, y+40, 'Type what you want to do', 18, 'text-muted')
    o += tag(x+w-62, y+23, 'Esc', 42) + L(x, y+68, x+w, y+68)
    o += R(x+1, y+69, 198, h-69-49, 0, 'bg') + L(x+199, y+68, x+199, y+h-48)
    for i, (ic, s, n) in enumerate([('clock', 'Recent', 5), ('plus', 'New', 4), ('search', 'Find', 4), ('folder', 'Go to', 4), ('eye', 'View', 8), ('chart', 'Tools', 7), ('sliders', 'Preferences', 5), ('server', 'Server', 4)]):
        on, yy = i == 5, y+80+i*44
        if on: o += R(x+10, yy, 180, 40, 8, 'accent')
        c = 'accent-fg' if on else 'text'
        o += I(ic, x+20, yy+10, 20, c) + T(x+50, yy+25, s, 15, c, 600 if on else 400) + T(x+180, yy+25, str(n), 13.5, c if on else 'text-muted', a='end')
    lx, lw = x+212, w-224
    o += T(lx+14, y+99, 'Tools', 15, 'text', 700)
    for i, (ic, a, b, k) in enumerate([('chart', 'Disk usage', 'See which folders take the most space', ''), ('copy', 'Find duplicates', 'Find files with the same contents', ''),
            ('tasks', 'Tasks', 'Copies, moves and automatic syncs', ''), ('clock', 'Background jobs', 'Long work that runs on the server', ''),
            ('log', 'Activity log', 'Who changed what, and when', ''), ('grid', 'QR code', 'Open this server on a phone', ''), ('undo', 'Undo', 'Take back a recent change', '')]):
        yy, on = y+112+i*68, i == 0
        if on: o += R(lx, yy, lw, 62, 9, 'accent-soft', 'accent')
        o += R(lx+12, yy+12, 38, 38, 8, 'surface-2') + I(ic, lx+21, yy+21, 20, 'accent-2') + T(lx+64, yy+27, a, 15.5, 'text', 600) + T(lx+64, yy+48, b, 14, 'text' if on else 'text-muted')
        if on: o += T(lx+lw-16, yy+37, 'Enter', 13.5, 'text', 600, 'end')
    o += L(x, y+h-48, x+w, y+h-48) + T(x+22, y+h-18, 'Up and down to move, Enter to run', 13.5, 'text-muted') + T(x+w-22, y+h-18, '36 actions', 13.5, 'text-muted', a='end')
    x, w = 780, 390
    o += panel(x, y, w, h) + I('search', x+20, y+22, 24, 'accent-2') + T(x+56, y+40, 'co', 18) + R(x+77, y+22, 1.5, 24, 0, 'accent') + tag(x+w-120, y+23, 'garden.jpg', 100, 'accent-soft', 'text') + L(x, y+68, x+w, y+68)
    yy = y+98
    for head, its in [('Best matches', [('copy', 'Copy', 'c'), ('archive', 'Compress', 'j'), ('image', 'Convert', 'b')]),
                      ('Links', [('link', 'Copy path', ''), ('link', 'Copy download link', '')]),
                      ('More', [('archive', 'Decompress', 'q'), ('lock', 'Record checksums', ''), ('keyboard', 'Run command', 'y')])]:
        o += T(x+20, yy, head, 13.5, 'text-muted', 600)
        for ic, s, k in its:
            o += item(x+4, yy+10, w-8, ic, s, k, on=s == 'Copy', h=42); yy += 44
        yy += 44
    return o + L(x, y+h-48, x+w, y+h-48) + T(x+20, y+h-18, 'File actions', 13.5, 'text-muted') + T(x+w-20, y+h-18, '8 of 29', 13.5, 'text-muted', a='end')

def menubar():
    f, _ = folder(20, 116, W-40, 6, True)
    o = R(0, 0, W, H, 0, 'bg') + f + R(0, 0, W, 56, 0, 'surface') + logo(18, 12, 32) + T(64, 34, 'Home', 16, 'text', 700)
    o += R(W-420, 9, 270, 38, 8, 'bg', 'border-strong') + I('search', W-408, 18, 20, 'text-muted') + T(W-378, 33, 'Search this folder', 15, 'text-muted') + button(W-138, 9, 118, 'Upload', True, 38)
    o += R(0, 56, W, 42, 0, 'surface-2') + L(0, 98, W, 98)
    x = 14
    for s, w in [('File', 52), ('Find', 56), ('View', 58), ('Go', 48), ('Tools', 62), ('Preferences', 112), ('Server', 70)]:
        on = s == 'View'
        if on: o += R(x, 61, w, 32, 6, 'accent'); vx = x
        o += T(x+w/2, 82, s, 15, 'accent-fg' if on else 'text', 600 if on else 500, 'middle'); x += w+6
    o += T(W-20, 82, 'Signed in', 14, 'text-muted', a='end')
    o += menu(vx, 100, 300, [('grid', 'View style', FLAG(hint='v')), ('sort', 'Sort', FLAG(hint='s', on=True)), None, ('plus', 'Zoom in', FLAG(hint='.')), ('search', 'Zoom out', FLAG(hint=',')), None,
                             ('columns', 'Dual pane', FLAG(hint='\\')), ('check', 'Show hidden files', FLAG(hint='i')), None, ('play', 'Slide show', FLAG(hint='z')), ('play', 'Slide show with subfolders', FLAG(hint='x'))])
    S = FLAG(sub=True)
    o += menu(806, 152, 300, [('eye', 'Open', FLAG(hint='o')), ('download', 'Download', FLAG(hint='l')), ('link', 'Share', S), None,
                              ('pencil', 'Rename', FLAG(hint='r')), ('copy', 'Copy', FLAG(hint='c')), ('move', 'Move', FLAG(hint='m')), ('copy', 'Duplicate', FLAG(hint='D')), ('archive', 'Compress', FLAG(hint='j')), None,
                              ('cursor', 'Select', S), ('tag', 'Tags and versions', S), ('more', 'More', S), None, ('trash', 'Delete', FLAG(hint='d'))], h=36)
    return o

def sidebar():
    sw, px = 224, 880
    f, _ = folder(sw+20, 76, px-sw-40, 4)
    o = R(0, 0, W, H, 0, 'bg') + f + R(sw, 0, W-sw, 56, 0, 'surface') + L(sw, 56, W, 56) + T(sw+22, 34, 'Home', 16, 'text', 700)
    o += R(sw+90, 9, 280, 38, 8, 'bg', 'border-strong') + I('search', sw+102, 18, 20, 'text-muted') + T(sw+132, 33, 'Search', 15, 'text-muted') + T(sw+336, 33, 'This folder', 14, 'text-muted', a='end') + I('down', sw+342, 18, 20, 'text-muted')
    for i, (ic, s, w) in enumerate([('sort', 'Name', 104), ('grid', 'View', 98)]):
        xx = sw+390+i*114
        o += R(xx, 9, w, 38, 8, 'surface-elev', 'border-strong') + I(ic, xx+10, 18, 20) + T(xx+37, 33, s, 15, 'text', 600)
        o += I('down', xx+w-24, 19, 18, 'text-muted')
    o += R(0, 0, sw, H, 0, 'surface') + L(sw, 0, sw, H) + logo(18, 13, 30) + T(58, 34, 'ShibaFileServer', 15.5, 'text', 700)
    o += R(14, 66, sw-28, 44, 8, 'accent') + I('plus', 28, 78, 20, 'accent-fg', 2) + T(58, 93, 'New', 15.5, 'accent-fg', 600) + I('down', sw-44, 78, 20, 'accent-fg')
    g, y = rows(8, 122, sw-16, [('folder', 'Home'), ('star', 'Favorites'), ('clock', 'Recent'), ('globe', 'Nearby servers'), ('trash', 'Recycle bin', FLAG(hint='3'))])
    o += R(14, 122, sw-28, 38, 7, 'accent-soft') + g
    o += L(14, y+10, sw-14, y+10) + T(26, y+36, 'Tools', 13.5, 'text-muted', 600)
    g, y = rows(8, y+44, sw-16, [('chart', 'Disk usage'), ('copy', 'Find duplicates'), ('tasks', 'Tasks and jobs'), ('log', 'Activity log'), ('more', 'More tools', FLAG(sub=True))])
    o += g + L(14, H-138, sw-14, H-138)
    o += rows(8, H-130, sw-16, [('sliders', 'Preferences', FLAG(sub=True)), ('gear', 'Settings'), ('user', 'Signed in', FLAG(sub=True))])[0]
    w = W-px
    o += R(px, 57, w, H-57, 0, 'surface-elev') + L(px, 56, px, H, 'border-strong')
    o += T(px+20, 90, 'garden.jpg', 18, 'text', 700) + I('x', W-42, 72, 22, 'text-muted')
    o += R(px+20, 106, w-40, 132, 9, 'accent-soft') + I('image', px+w/2-26, 146, 52, 'accent-2', 1.6)
    o += T(px+20, 262, '2.4 MB, changed yesterday', 14, 'text-muted')
    for i, (s, p) in enumerate([('Open', 1), ('Download', 0), ('Share', 0)]):
        o += button(px+20+[0, 84, 192][i], 278, [76, 100, 88][i], s, bool(p), 38)
    g, y = rows(px+2, 328, w-4, [('pencil', 'Rename', FLAG(hint='r')), ('copy', 'Copy', FLAG(hint='c')), ('move', 'Move', FLAG(hint='m')), ('copy', 'Duplicate', FLAG(hint='D')), ('archive', 'Compress', FLAG(hint='j')), ('send', 'Send to a device', FLAG(hint='g')), None,
                                ('tag', 'Tags and versions', FLAG(sub=True)), ('more', 'More actions', FLAG(sub=True)), None, ('trash', 'Delete', FLAG(hint='d'))], h=37)
    return o + g

DESIGNS = [
 ('flyouts', 'Short menu with side menus', flyouts, 'The ☰ button stays, but opens 8 rows instead of 36. Each row opens a small side menu, and View puts layout, zoom and switches in one place.',
  'A quick improvement that keeps the button people know. On a phone, each side menu slides over the first.',
  'Most actions take one more click than they do now.'),
 ('commands', 'Command window', commands, 'One searchable window for everything. Type a few letters, or browse the groups, where each action has a line that explains it.',
  'People who use the keyboard, and anyone who knows what they want but not where it is.',
  'It covers the files while open, and new users must read more than in a short menu.'),
 ('menubar', 'Menu bar', menubar, 'Seven named menus across the top, like a desktop program. The longest has 8 entries, and every hotkey is shown.',
  'Computers with a mouse. Every group is visible before you click.',
  'It uses a row of screen height, and phones still need a ☰ button that holds the same seven menus.'),
 ('sidebar', 'Sidebar and file panel', sidebar, 'No main menu on a computer. Places and tools stay at the left, and the selected file’s actions stay at the right.',
  'Everyday use on a wide screen, where the most common places and actions are one click away.',
  'The biggest build. It takes width from the file list, and becomes a slide-in drawer on phones.'),
]
GROUPS = [
 ('New', 'New folder, New file, Upload, Download from URL'),
 ('Find', 'Search, Deep search, Content search, Select by pattern'),
 ('Go to', 'Favorites, Recent, Recycle bin, Nearby servers'),
 ('View', 'View style, Sort, Zoom in, Zoom out, Dual pane, Show hidden files, Slide show, Deep slide show'),
 ('Tools', 'Disk usage, Find duplicates, Tasks, Background jobs, Activity log, QR code, Undo'),
 ('Preferences', 'Theme, Language, Hotkeys, One click open, One click download'),
 ('Server', 'Settings, Accounts & shares, Log out, Shut down server'),
]
assert sum(len(b.split(', ')) for _, b in GROUPS) == 36
extra = ('<section id="groups"><h2>Where the 36 entries go</h2><p>Every entry in today’s ☰ menu keeps a place. The designs share these groups, with small differences: the menu bar puts New and Undo under File, '
         'and the short menu lifts Log out to the top level. Search by meaning joins Find, and Passkeys joins Server, when they are turned on.</p><dl>'
         + ''.join(f'<div><dt>{a}</dt><dd>{escape(b)}</dd></div>' for a, b in GROUPS) + '</dl></section>')
write(HERE, 'Menu designs',
 'Four SVG mockups that redesign the menus of a file server: a short menu with side menus, a searchable command window, a desktop-style menu bar, and a sidebar with a file panel. Pick any of 16 color themes to recolor every mockup, enlarge each one, and compare what it suits and costs. A design comparison or UI options page.',
 'Four designs for the menus',
 'Each design replaces the ☰ menu, which shows 36 entries in one long list to someone with full access, and the file menu, which has 27 or more. Both are drawn open together so you can compare them; in the app, only one opens at a time. All colors come from ShibaFileServer’s own themes. File names are samples.',
 DESIGNS, extra)
