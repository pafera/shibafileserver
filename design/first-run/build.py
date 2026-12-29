#!/usr/bin/env python3
"""Draws the four first-run settings mockups and the page that compares them.

Run from anywhere: python3 design/first-run/build.py
"""
import sys
from pathlib import Path

HERE = Path(__file__).parent
sys.dont_write_bytecode = True
sys.path.insert(0, str(HERE.parent))
from kit import *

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
write(HERE, 'First-run setup designs',
 'Four SVG mockups for the first-run setup and settings screen of a file server: a guided wizard, a settings console, a full access page and a side checklist. Pick any of 16 color themes to recolor every mockup, enlarge each one, and compare what it suits and costs. A design comparison or UI options page.',
 'Four designs for first-run setup',
 'Each replaces the settings window a new install opens with. All colors come from ShibaFileServer’s own themes: pick one below to recolor every design. File names and paths are samples.', DESIGNS)
