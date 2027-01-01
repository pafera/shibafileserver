// ====================================================================
// The line icons of the sidebar, the toolbar, the menu search and the
// file panel. One 24x24 path each, drawn in the text colour, so every
// theme gets them for free.
const ICON_PATHS = {
  archive:     'M4 5h16v4H4zM5.5 9v10h13V9M10 13h4',
  check:       'M5 12.5l4.5 4.5L19 7.5',
  chart:       'M4 20h16M7 16v-5M12 16V6M17 16v-8',
  clock:       'M12 4a8 8 0 1 0 0 16a8 8 0 0 0 0-16M12 8v4l3 2',
  columns:     'M4 5h16v14H4zM12 5v14',
  copy:        'M9 9h11v11H9zM5 15H4V4h11v1',
  cursor:      'M6 4l12 7l-5.5 1.5L10 18z',
  download:    'M12 4v11M7.5 11l4.5 4.5l4.5-4.5M4 20h16',
  down:        'M7 10l5 5l5-5',
  eye:         'M2.5 12C5 7.5 8 6 12 6s7 1.5 9.5 6C19 16.5 16 18 12 18s-7-1.5-9.5-6M12 9.5a2.5 2.5 0 1 0 0 5a2.5 2.5 0 0 0 0-5',
  file:        'M6 3h8l4 4v14H6zM14 3v4h4M9 12h6M9 16h6',
  folder:      'M3 6h6l2 2.5h10V19H3z',
  folderplus:  'M3 6h6l2 2.5h10V19H3zM12 11v5M9.5 13.5h5',
  gear:        'M12 9a3 3 0 1 0 0 6a3 3 0 0 0 0-6M12 4v2.5M12 17.5V20M4 12h2.5M17.5 12H20M6.3 6.3l1.8 1.8M15.9 15.9l1.8 1.8M17.7 6.3l-1.8 1.8M8.1 15.9l-1.8 1.8',
  globe:       'M12 4a8 8 0 1 0 0 16a8 8 0 0 0 0-16M4 12h16M12 4c-5 5-5 11 0 16c5-5 5-11 0-16',
  grid:        'M4 4h6.5v6.5H4zM13.5 4H20v6.5h-6.5zM4 13.5h6.5V20H4zM13.5 13.5H20V20h-6.5z',
  image:       'M4 5h16v14H4zM4 16l5-5l4 4l3-3l4 4M15.5 9h.01',
  info:        'M12 4a8 8 0 1 0 0 16a8 8 0 0 0 0-16M12 11v5M12 8h.01',
  key:         'M8 11a4 4 0 1 0 0 8a4 4 0 0 0 0-8M11 12.5L19 4.5M16 7.5l3 3',
  keyboard:    'M3 6h18v12H3zM7 10h.01M11 10h.01M15 10h.01M8 14h8',
  link:        'M10 14l4-4M9 10l-3 3a3.5 3.5 0 0 0 5 5l3-3M15 14l3-3a3.5 3.5 0 0 0-5-5l-3 3',
  lock:        'M6 11h12v9H6zM8.5 11V8a3.5 3.5 0 0 1 7 0v3',
  log:         'M6 3h12v18H6zM9 8h6M9 12h6M9 16h4',
  logout:      'M10 5H5v14h5M14 8l4 4l-4 4M18 12H9',
  minus:       'M5 12h14',
  more:        'M6 12h.01M12 12h.01M18 12h.01',
  move:        'M4 12h14M13 7l5 5l-5 5M20 5v14',
  palette:     'M12 4a8 8 0 1 0 0 16c2 0 1.5-2 1-3s.5-2 2-2h2.5c1.5 0 2.5-1.3 2.5-3a8 8 0 0 0-8-8M8 12h.01M10 8.5h.01M14.5 8.5h.01',
  pencil:      'M5 19l1-4L16 5l3 3L9 18zM14 7l3 3',
  play:        'M4 5h16v14H4zM10 9l5 3l-5 3z',
  plus:        'M12 5v14M5 12h14',
  power:       'M12 4v8M7.5 6.5a7.5 7.5 0 1 0 9 0',
  qr:          'M4 4h6v6H4zM14 4h6v6h-6zM4 14h6v6H4zM14 14h2v2h-2zM18 18h2v2h-2zM18 14h2M14 18v2',
  right:       'M10 7l5 5l-5 5',
  search:      'M11 5a6 6 0 1 0 0 12a6 6 0 0 0 0-12M15.5 15.5L20 20',
  send:        'M4 12l16-7l-6 15l-3-6z',
  server:      'M4 5h16v6H4zM4 13h16v6H4zM7.5 8h.01M7.5 16h.01',
  sliders:     'M4 7h9M17 7h3M4 17h3M11 17h9M15 5v4M9 15v4',
  sort:        'M7 5v14M4 16l3 3l3-3M13 6h7M13 12h5M13 18h3',
  star:        'M12 4l2.5 5.2l5.5.8l-4 4l1 5.5l-5-2.7l-5 2.7l1-5.5l-4-4l5.5-.8z',
  tag:         'M4 4h8l8 8l-8 8l-8-8zM8 8h.01',
  tasks:       'M4 7l1.5 1.5L8 6M4 16l1.5 1.5L8 15M11 7.5h9M11 16.5h9',
  toolbar:     'M4 5h16v14H4zM4 10.5h16M7 7.8h.01M10 7.8h.01M13 7.8h.01',
  trash:       'M5 7h14M9 7V4h6v3M7 7l1 13h8l1-13M10.5 11v5M13.5 11v5',
  undo:        'M8 5L4 9l4 4M4 9h10a5 5 0 0 1 0 10h-4',
  upload:      'M12 16V5M7.5 9L12 4.5L16.5 9M4 20h16',
  user:        'M12 4.5a3.5 3.5 0 1 0 0 7a3.5 3.5 0 0 0 0-7M5 20c.5-4 3-6 7-6s6.5 2 7 6',
  users:       'M9 5a3 3 0 1 0 0 6a3 3 0 0 0 0-6M3 19c.4-3.5 2.6-5 6-5s5.6 1.5 6 5M16 5.5a3 3 0 0 1 0 5.5M17.5 14.5c2 .6 3.2 2 3.5 4.5',
  x:           'M6 6l12 12M18 6L6 18',
  sidebar:     'M4 5h16v14H4zM9.5 5v14M16 9.5L13.5 12l2.5 2.5',
  all:         'M4 6h16M4 12h16M4 18h16',
  home:        'M4 11.5L12 5l8 6.5M6 10v9h12v-9M10 19v-5h4v5',
};

// ====================================================================
export function Icon(name)
{
  return '<svg class="Icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false">'
    + `<path d="${ICON_PATHS[name] || ICON_PATHS.file}"/></svg>`;
}
