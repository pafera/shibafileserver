import { RegisterAction } from './00a_actions.js';
import { SortMenuRows } from './03_utils.js';
import { EncodeEntities } from './04_dom.js';
import { pf } from './pf.js';

// Loads after 00a_actions.js and before every module that builds a
// string table at load time: T() has to exist before anything calls it.
//
// ====================================================================
// UI strings, and how they get translated.
//
// The audience for this server is explicitly international — CJK
// filenames are a documented concern, the primary target is
// Android/Termux, and "share files with the person standing next to
// you" is not an English-speaking activity. Every visible string was
// nonetheless an English literal in JavaScript.
//
// ---------------------------------------------------------------
// Keyed by the English string, not by an abstract key
//
// `T('Deep Search')`, not `T('menu.deepsearch')`. Three consequences,
// all of them the reason:
//
//   * Wrapping a literal is the WHOLE change. There is no second table
//     of keys to invent, agree on, and then keep in step with the
//     markup — which is the maintenance cost that makes a key-based
//     table drift, and drift silently.
//   * An untranslated string passes through unchanged. Coverage can
//     therefore be partial without being broken: a module nobody has
//     got to yet renders in English, exactly as it does today, rather
//     than rendering `menu.deepsearch`.
//   * A translator can read the source table and know what they are
//     translating, because the key IS the sentence.
//
// The cost is that changing the English text orphans its translations.
// That is the gettext trade and it is the right one here: the strings
// are short, the orphan degrades to English rather than to nothing, and
// nothing about it can break a build.
//
// ---------------------------------------------------------------
// What is deliberately not here
//
// No gender, no message formatting, no locale-aware number or date
// formatting. Dates already go through `toLocaleString()`, which the
// platform gets right; numbers here are byte counts and counts of
// files. A framework for the rest would be larger than the thing it
// serves, and this bundle is shipped to a phone over a hotspot.
//
// Plural IS handled, narrowly: `PluralWord()` below uses
// `Intl.PluralRules` to pick a CATEGORY ('one'/'other' — English and
// Spanish have two, Chinese has only 'other'), and the existing T()
// table supplies the WORD for that category. "1 file(s)" was wrong in
// every locale that distinguishes plural at all, and fixing it needed
// no new table shape — just a singular and a plural entry instead of
// one hedge-string entry.

// The locales this build ships, in the order the picker offers them.
// `en` is not a table — it is the keys themselves.
export var UI_LANGUAGES = [
  { code: 'en',    name: 'English' },
  { code: 'zh-CN', name: '简体中文' },
  { code: 'es',    name: 'Español' },
  { code: 'fr',    name: 'Français' },
  { code: 'de',    name: 'Deutsch' },
];

// Where a chosen language is remembered. Per browser, like every other
// UI preference here: the session cookie is retransmitted on every
// request and is not the place for a display setting.
var UI_LANGUAGE_KEY = 'shiba.ui.lang';

// ====================================================================
// The tables.
//
// Every entry is a complete visible string. Where one carries an emoji
// the emoji stays OUT of the table — it is not language — so the call
// site reads `'🍳 ' + T('Deep Search')`.
export var TRANSLATIONS = {
  'zh-CN': {
    // -- the page menu --------------------------------------------
    'Activity Log':         '操作记录',
    'Background Jobs':      '后台任务',
    'Content Search':       '内容搜索',
    'Deep Search':          '深度搜索',
    'Deep Slide Show':      '深度幻灯片',
    'Disk Usage':           '磁盘占用',
    'Download from URL':    '从网址下载',
    'Paste the address (http or https) of the file to download into this folder.':
      '粘贴要下载到此文件夹的文件地址（http 或 https）。',
    'Dual Pane':            '双窗格',
    'Favorites':            '收藏夹',
    'Find Duplicates':      '查找重复文件',
    'Hotkeys':              '快捷键',
    'Language':             '语言',
    'Login':                '登录',
    'Logout':               '退出',
    'Nearby Servers':       '附近的服务器',
    'New File':             '新建文件',
    'New Folder':           '新建文件夹',
    'One Click Download':   '单击下载',
    'One Click Open':       '单击打开',
    'QR Code':              '二维码',
    'Recent':               '最近',
    'Recycle Bin':          '回收站',
    'Search':               '搜索',
    'Settings':             '设置',
    'Show Hidden Files':    '显示隐藏文件',
    'Shutdown Server':      '关闭服务器',
    'Slide Show':           '幻灯片',
    'Sort':                 '排序',
    'Tasks':                '任务',
    'Theme':                '主题',
    'Undo':                 '撤销',
    'Upload':               '上传',
    'View Style':           '视图样式',
    'Zoom In':              '放大',
    'Zoom Out':             '缩小',

    // -- the toolbar ----------------------------------------------
    // -- the sidebar, the menu search and the file panel --
    'New': '新建',
    'Go to': '前往',
    'Find': '查找',
    'Server': '服务器',
    'Preferences': '偏好设置',
    'More tools': '更多工具',
    'Customize': '自定义',
    'Customize toolbar': '自定义工具栏',
    'Style': '样式',
    'Icons and text': '图标和文字',
    'Icons only': '仅图标',
    'Text only': '仅文字',
    'Buttons': '按钮',
    'Filter buttons': '筛选按钮',
    'No matching buttons': '没有匹配的按钮',
    'Signed in': '已登录',
    'On': '已开启',
    'Accounts & Shares': '账户与共享',
    'Search the menus': '搜索菜单',
    'Menus': '菜单',
    'Menu entries': '菜单项',
    'Find files here named': '在此文件夹中查找文件',
    'Find files in subfolders named': '在子文件夹中查找文件',
    'Details': '详情',
    'Show or hide the file panel': '显示或隐藏文件面板',
    'Scanning': '正在扫描',
    'Counting': '正在统计',
    'Copying': '正在复制',
    'Moving': '正在移动',
    'Deleting': '正在删除',
    'Reading contents': '正在读取内容',
    'Compressing': '正在压缩',
    'Packing': '正在打包',
    'Extracting': '正在解压',
    'Items': '项目',
    'Folders': '文件夹',
    'Files': '文件',
    'Folders scanned': '已扫描文件夹',
    'Files scanned': '已扫描文件',
    'Folders left': '剩余文件夹',
    'Sidebar': '侧边栏',
    'Hide the sidebar': '隐藏侧边栏',
    'Share': '共享',
    'Open with an app': '用应用打开',
    'Folder': '文件夹',
    'Tick ☐ on a file or folder to see what you can do with it.': '勾选文件或文件夹上的 ☐，即可查看可用操作。',

    'Home':                 '主页',
    'Deep search':          '深度搜索',
    'Dual pane':            '双窗格',
    'Nearby':               '附近',
    'New folder':           '新建文件夹',
    'View':                 '视图',
    'Help':                 '帮助',
    'Page menu':            '页面菜单',

    // -- the row menu ---------------------------------------------
    'Copy':                 '复制',
    'Compress':             '压缩',
    'Convert':              '转换',
    'Combine':              '合并',
    'Decompress':           '解压',
    'Delete':               '删除',
    'Download':             '下载',
    'Download ZIP':         '下载 ZIP',
    'Duplicate':            '创建副本',
    'Edit':                 '编辑',
    'Move':                 '移动',
    'Open':                 '打开',
    'Permanent Delete':     '永久删除',
    'Preview':              '预览',
    'Rename':               '重命名',
    'Run command':          '运行命令',
    'Share link':           '共享链接',
    // "View file" rather than "View": the toolbar's ▦ View means
    // "choose a layout" and the row menu's 👁 means "read this file".
    // Source-keyed translation has one entry per English string, so two
    // meanings sharing a spelling silently collapse into whichever came
    // last — the row menu's label was changed to say what it does
    // instead.
    'View file':            '查看文件',

    // -- common controls and messages -----------------------------
    'Back':                 '返回',
    'Cancel':               '取消',
    'Close':                '关闭',
    'Done':                 '完成',
    'Drag to move is not available on touch — use the row menu’s Move instead': '触摸屏不支持拖动移动 — 请改用行菜单中的“移动”',
    'Finished':             '完成',
    'Got it':               '知道了',
    'Password':             '密码',
    'Save':                 '保存',
    'Login successful!':    '登录成功！',
    'Wrong password':       '密码错误',
    'No file chosen!':      '未选择文件！',
    'All uploads complete': '全部上传完成',
    'Finish this one first': '优先完成此项',
    'Resuming…':            '正在续传…',
    'Waiting…':             '等待中…',
    'That upload has already finished.': '该上传已完成。',
    'Network error':        '网络错误',
    'No file selected':     '未选中文件',
    'Error':                '错误',

    // -- the home screen (upload form + folder status line) -------
    'Upload Files Here':    '在此处上传文件',
    'Upload folder':        '上传文件夹',
    'Show keyboard shortcuts (h)': '显示键盘快捷键（h）',
    'Choose a colour theme': '选择配色主题',
    'Press `h` for keyboard shortcuts': '按 `h` 查看键盘快捷键',
    'Favorite folders':     '收藏夹',
    'Moved ':               '已移动 ',
    'Copied ':              '已复制 ',
    'Open with':            '打开方式',
    'Show on a map':        '在地图上显示',
    'folder':               '个文件夹',
    'folders':              '个文件夹',
    'file':                 '个文件',
    'files':                '个文件',
    'free':                 '可用',
    'used':                 '已用',

    // -- share links / paste-to-upload -----------------------------
    'One-time link — expires after the first download': '一次性链接 — 首次下载后失效',
    'one-time link':        '一次性链接',
    'Uploading pasted file…':  '正在上传粘贴的文件…',
    'Uploading pasted files…': '正在上传粘贴的文件…',

    // -- the file list ----------------------------------------------
    'Name':                 '名称',
    'Size':                 '大小',
    'Modified':             '修改时间',
    'Date':                 '日期',
    'Time Difference':      '时间差',
    'Random':               '随机',
    'Live updates disconnected — ': '实时更新已断开 — ',
    'This folder changed — ': '此文件夹已更改 — ',
    'refresh':               '刷新',
    'Delete failed':         '删除失败',
    "Please type a couple of letters that you want to search for, and I'll show you all of the files in this folder that contain those letters.":
      '请输入几个想搜索的字母，我会显示这个文件夹中包含这些字母的所有文件。',
    "Please type a couple of letters that you want to search for, and I'll show you all of the files in this folder and any folders inside this one that contain those letters.":
      '请输入几个想搜索的字母，我会显示这个文件夹及其所有子文件夹中包含这些字母的文件。',
    "Please type what you want to find. I'll look inside the text files in this folder and any folders inside this one, as well as at their names. This is slower than an ordinary search, because every file has to be read.":
      '请输入想要查找的内容。我会在这个文件夹及其子文件夹中的文本文件内容和文件名中查找。这比普通搜索慢，因为需要读取每个文件。',

    // -- upload replace toast ----------------------------------------
    'file replaced':        '个文件被替换',
    'files replaced':       '个文件被替换',
    'recoverable from trash': '可从回收站恢复',

    // -- toolbar overflow --------------------------------------------
    'More actions':          '更多操作',

    // -- network-error messages --------------------------------------
    'Server unreachable — retry': '无法连接服务器 — 请重试',
    'Could not read':        '无法读取',
    'Could not read file':   '无法读取文件',
    'Could not open the file': '无法打开文件',
    'Could not read the file': '无法读取文件',
    'Could not read this file': '无法读取此文件',

    // -- deep-search filters ---------------------------------------
    'Filters':              '筛选',
    'Min size':             '最小大小',
    'Max size':             '最大大小',
    'Modified after':       '修改时间晚于',
    'Modified before':      '修改时间早于',
    'Type':                 '类型',
    'Any':                  '任意',
    'Images':               '图片',
    'Videos':               '视频',
    'Audio':                '音频',
    'Documents':            '文档',
    'Archives':             '压缩包',
    'Extensions':           '扩展名',
    'Name matches regex':   '名称匹配正则表达式',
    'Searching with filters…': '正在按筛选条件搜索…',

    // -- saved searches --------------------------------------------
    'Saved searches':       '已保存的搜索',
    'Save search':          '保存搜索',
    'Saved search':         '已保存搜索',
    'Name for this search': '此搜索的名称',
    'Give this search a name first': '请先为此搜索命名',
    'Type a search or set a filter first': '请先输入搜索内容或设置筛选条件',
    'No saved searches yet': '尚无已保存的搜索',
    'Delete saved search':  '删除已保存的搜索',
    // -- slideshow photo edits ---------------------------------------
    'Save rotation':        '保存旋转',
    'Crop':                 '裁剪',
    'Rotate the photo first, then save the rotation.': '请先旋转照片，再保存旋转。',
    'Save edited photo':    '保存编辑后的照片',
    'Save as a new file':   '另存为新文件',
    'Replace the original': '替换原文件',
    'A replaced original goes to the trash, where it can be restored.': '被替换的原文件会移到回收站，可以恢复。',
    'Saving the photo':     '保存照片',
    'Saved over the original': '已覆盖原文件',
    'Saved as':             '已另存为',
    'Drag over the photo to choose the area to keep': '在照片上拖动，选择要保留的区域',
    'The selected area is too small': '所选区域太小',

    // -- book reader -------------------------------------------------
    'Read':                 '阅读',
    'Opening the book':     '打开书籍',
    'Previous chapter':     '上一章',
    'Next chapter':         '下一章',
    'Could not read this chapter': '无法读取本章',

    // -- recycle bin (lazy/12k_recyclebin.js) -------------------------
    'Close (Esc)':          '关闭（Esc）',
    'Scanning for deleted files…': '正在扫描已删除的文件…',
    'Deleted by':           '删除者',
    'Anyone':               '任何人',
    'When':                 '时间',
    'Any time':             '任何时间',
    'Last hour':            '最近一小时',
    'Last 24 hours':        '最近24小时',
    'Last 7 days':          '最近7天',
    'Last 30 days':         '最近30天',
    'No recently deleted files': '暂无最近删除的文件',
    'No deleted files match this filter': '没有已删除文件符合此筛选条件',
    'Original location':    '原始位置',
    'Deleted':               '删除时间',
    'By':                   '操作者',
    'Restore':              '恢复',
    'These':                '这些',
    'All':                  '全部',
    'Delete These':         '删除这些',
    'Empty Trash':          '清空回收站',
    'name inferred':        '名称为推测',
    'item(s)':              '项',
    'of':                   '/',
    'so far…':              '（进行中）',
    'Restoring 1 file…':    '正在恢复1个文件…',
    'Restored successfully': '恢复成功',
    'Restoring':            '正在恢复',
    'file(s)':              '个文件',
    'All items restored':   '所有项目均已恢复',
    'name(s) already taken…': '个名称已被占用…',
    'Cancelled':            '已取消',
    'Finished with errors': '完成但有错误',

    // -- menu groups, write gating, setup --------------
    'File': '文件',
    'Tools': '工具',
    'Admin': '管理',
    'Needs write password': '需要写入密码',
    'Passkeys': '通行密钥',
    'Copy path': '复制路径',
    'Copy download link': '复制下载链接',
    'Batch rename…': '批量重命名…',
    'Tags & rating…': '标签和评分…',
    'Filter by tag…': '按标签筛选…',
    'Verify checksums': '校验校验和',
    'Record checksums': '记录校验和',
    'Versions…': '版本…',
    'Select': '选择',
    'Select All': '全选',
    'Select None': '全不选',
    'Select by Pattern': '按通配符选择',
    'Select files whose names match a pattern. Wildcards: * any text, ? one character.':
      '选择名称匹配模式的文件。通配符：* 任意文本，? 单个字符。',
    'Use a regular expression instead': '改用正则表达式',
    'That is not a valid regular expression': '这不是有效的正则表达式',
    'No files match that pattern': '没有文件匹配该模式',
    'Select to Here': '选择到此处',
    'Send': '发送',
    'Undelete': '恢复删除',
    'Recently uploaded files': '最近上传的文件',
    'Upload files': '上传文件',
    'Read-only': '只读',
    'Log in with the write password': '使用写入密码登录',
    'Search this folder': '搜索此文件夹',
    'Search recursively': '递归搜索',
    'Find nearby Shiba servers': '查找附近的 Shiba 服务器',
    'Background & auto-sync tasks': '后台和自动同步任务',
    'selected': '已选择',
    'Compress to archive': '压缩为归档',
    'Decompress archive': '解压归档',
    'Extract': '解压',
    'Convert media': '转换媒体',
    'Combine the selected files into one': '将所选文件合并为一个',
    'Download selection as a ZIP': '将所选内容下载为 ZIP',
    'Send to peer device': '发送到其他设备',
    'Open with external app': '用外部应用打开',
    'Clear selection': '清除选择',
    'Clear': '清除',
    'This action needs the write password.': '此操作需要写入密码。',
    'Please type your password to continue.': '请输入密码以继续。',
    'OK': '确定',
    'Sign in with a passkey': '使用通行密钥登录',
    'The write password needs at least 8 characters.': '写入密码至少需要 8 个字符。',
    'Setup did not complete. Check the values above and try again.': '设置未完成。请检查上面的值后重试。',
    'Restart the server to apply the new folder and to enable HTTPS.': '请重启服务器以应用新文件夹并启用 HTTPS。',
    'No files match your search.': '没有文件与搜索匹配。',
    'Choose files': '选择文件',
    'or drop files anywhere on this page': '或将文件拖放到本页面任意位置',
    'This link works without logging in for 3 hours': '此链接 3 小时内无需登录即可使用',
    'Download link': '下载链接',
  },

  'es': {
    // -- the page menu --------------------------------------------
    'Activity Log':         'Registro de actividad',
    'Show keyboard shortcuts (h)': 'Mostrar los atajos de teclado (h)',
    'Choose a colour theme': 'Elegir un tema de color',
    'Press `h` for keyboard shortcuts': 'Pulsa `h` para ver los atajos de teclado',
    'Favorite folders':     'Carpetas favoritas',
    'Moved ':               'Movido ',
    'Copied ':              'Copiado ',
    'Open with':            'Abrir con',
    'Show on a map':        'Ver en un mapa',
    'Upload Files Here':    'Sube archivos aquí',
    'Upload folder':        'Subir carpeta',
    'Background Jobs':      'Tareas en segundo plano',
    'Content Search':       'Buscar en el contenido',
    'Deep Search':          'Búsqueda profunda',
    'Deep Slide Show':      'Presentación profunda',
    'Disk Usage':           'Uso del disco',
    'Download from URL':    'Descargar desde URL',
    'Paste the address (http or https) of the file to download into this folder.':
      'Pega la dirección (http o https) del archivo que quieres descargar en esta carpeta.',
    'Dual Pane':            'Panel doble',
    'Favorites':            'Favoritos',
    'Find Duplicates':      'Buscar duplicados',
    'Hotkeys':              'Atajos de teclado',
    'Language':             'Idioma',
    'Login':                'Iniciar sesión',
    'Logout':               'Cerrar sesión',
    'Nearby Servers':       'Servidores cercanos',
    'New File':             'Nuevo archivo',
    'New Folder':           'Nueva carpeta',
    'One Click Download':   'Descarga con un clic',
    'One Click Open':       'Abrir con un clic',
    'QR Code':              'Código QR',
    'Recent':               'Recientes',
    'Recycle Bin':          'Papelera',
    'Search':               'Buscar',
    'Settings':             'Ajustes',
    'Show Hidden Files':    'Mostrar archivos ocultos',
    'Shutdown Server':      'Apagar el servidor',
    'Slide Show':           'Presentación',
    'Sort':                 'Ordenar',
    'Tasks':                'Tareas',
    'Theme':                'Tema',
    'Undo':                 'Deshacer',
    'Upload':               'Subir',
    'View Style':           'Estilo de vista',
    'Zoom In':              'Acercar',
    'Zoom Out':             'Alejar',

    // -- the toolbar ----------------------------------------------
    // -- the sidebar, the menu search and the file panel --
    'New': 'Nuevo',
    'Go to': 'Ir a',
    'Find': 'Buscar',
    'Server': 'Servidor',
    'Preferences': 'Preferencias',
    'More tools': 'Más herramientas',
    'Customize': 'Personalizar',
    'Customize toolbar': 'Personalizar la barra de herramientas',
    'Style': 'Estilo',
    'Icons and text': 'Iconos y texto',
    'Icons only': 'Solo iconos',
    'Text only': 'Solo texto',
    'Buttons': 'Botones',
    'Filter buttons': 'Filtrar botones',
    'No matching buttons': 'Ningún botón coincide',
    'Signed in': 'Sesión iniciada',
    'On': 'Activado',
    'Accounts & Shares': 'Cuentas y recursos compartidos',
    'Search the menus': 'Buscar en los menús',
    'Menus': 'Menús',
    'Menu entries': 'Entradas de menú',
    'Find files here named': 'Buscar archivos aquí llamados',
    'Find files in subfolders named': 'Buscar en subcarpetas archivos llamados',
    'Files': 'Archivos',
    'Details': 'Detalles',
    'Show or hide the file panel': 'Mostrar u ocultar el panel de archivos',
    'Scanning': 'Analizando',
    'Counting': 'Contando',
    'Copying': 'Copiando',
    'Moving': 'Moviendo',
    'Deleting': 'Eliminando',
    'Reading contents': 'Leyendo el contenido',
    'Compressing': 'Comprimiendo',
    'Packing': 'Empaquetando',
    'Extracting': 'Extrayendo',
    'Items': 'Elementos',
    'Folders': 'Carpetas',
    'Folders scanned': 'Carpetas analizadas',
    'Files scanned': 'Archivos analizados',
    'Folders left': 'Carpetas restantes',
    'Sidebar': 'Barra lateral',
    'Hide the sidebar': 'Ocultar la barra lateral',
    'Share': 'Compartir',
    'Open with an app': 'Abrir con una aplicación',
    'Folder': 'Carpeta',
    'Tick ☐ on a file or folder to see what you can do with it.': 'Marca ☐ en un archivo o carpeta para ver qué puedes hacer con él.',

    'Home':                 'Inicio',
    'Deep search':          'Búsqueda profunda',
    'Dual pane':            'Panel doble',
    'Nearby':               'Cercanos',
    'New folder':           'Nueva carpeta',
    'View':                 'Vista',
    'Help':                 'Ayuda',
    'Page menu':            'Menú de la página',

    // -- the row menu ---------------------------------------------
    'Copy':                 'Copiar',
    'Compress':             'Comprimir',
    'Convert':              'Convertir',
    'Combine':              'Combinar',
    'Decompress':           'Descomprimir',
    'Delete':               'Eliminar',
    'Download':             'Descargar',
    'Download ZIP':         'Descargar ZIP',
    'Duplicate':            'Duplicar',
    'Edit':                 'Editar',
    'Move':                 'Mover',
    'Open':                 'Abrir',
    'Permanent Delete':     'Eliminar definitivamente',
    'Preview':              'Vista previa',
    'Rename':               'Renombrar',
    'Run command':          'Ejecutar comando',
    'Share link':           'Enlace para compartir',
    'View file':            'Ver archivo',

    // -- common controls and messages -----------------------------
    'Back':                 'Atrás',
    'Cancel':               'Cancelar',
    'Close':                'Cerrar',
    'Done':                 'Listo',
    'Drag to move is not available on touch — use the row menu’s Move instead': 'Arrastrar para mover no está disponible en pantallas táctiles — usa Mover en el menú de la fila',
    'Finished':             'Listo',
    'Got it':               'Entendido',
    'Password':             'Contraseña',
    'Save':                 'Guardar',
    'Login successful!':    '¡Sesión iniciada!',
    'Wrong password':       'Contraseña incorrecta',
    'No file chosen!':      'No se eligió ningún archivo',
    'All uploads complete': 'Todas las subidas han terminado',
    'Finish this one first': 'Terminar este primero',
    'Resuming…':            'Reanudando…',
    'Waiting…':             'Esperando…',
    'That upload has already finished.': 'Esa subida ya ha terminado.',
    'Network error':        'Error de red',
    'No file selected':     'Ningún archivo seleccionado',

    // -- share links / paste-to-upload -----------------------------
    'One-time link — expires after the first download': 'Enlace de un solo uso — caduca tras la primera descarga',
    'one-time link':        'enlace de un solo uso',
    'Uploading pasted file…':  'Subiendo archivo pegado…',
    'Uploading pasted files…': 'Subiendo archivos pegados…',

    // -- the file list ----------------------------------------------
    'Name':                 'Nombre',
    'Size':                 'Tamaño',
    'Modified':             'Modificado',
    'Date':                 'Fecha',
    'Time Difference':      'Diferencia de tiempo',
    'Random':               'Aleatorio',
    'Live updates disconnected — ': 'Actualizaciones en vivo desconectadas — ',
    'This folder changed — ': 'Esta carpeta ha cambiado — ',
    'refresh':               'actualizar',
    'Delete failed':         'Error al eliminar',
    "Please type a couple of letters that you want to search for, and I'll show you all of the files in this folder that contain those letters.":
      'Escribe algunas letras que quieras buscar y te mostraré todos los archivos de esta carpeta que las contengan.',
    "Please type a couple of letters that you want to search for, and I'll show you all of the files in this folder and any folders inside this one that contain those letters.":
      'Escribe algunas letras que quieras buscar y te mostraré todos los archivos de esta carpeta y sus subcarpetas que las contengan.',
    "Please type what you want to find. I'll look inside the text files in this folder and any folders inside this one, as well as at their names. This is slower than an ordinary search, because every file has to be read.":
      'Escribe lo que quieras encontrar. Buscaré dentro de los archivos de texto de esta carpeta y sus subcarpetas, además de en sus nombres. Esto es más lento que una búsqueda normal, porque hay que leer cada archivo.',

    // -- upload replace toast ----------------------------------------
    'file replaced':        'archivo reemplazado',
    'files replaced':       'archivos reemplazados',
    'recoverable from trash': 'recuperable desde la papelera',

    // -- toolbar overflow --------------------------------------------
    'More actions':          'Más acciones',

    // -- network-error messages --------------------------------------
    'Server unreachable — retry': 'Servidor no disponible — reinténtalo',
    'Could not read':        'No se pudo leer',
    'Could not read file':   'No se pudo leer el archivo',
    'Could not open the file': 'No se pudo abrir el archivo',
    'Could not read the file': 'No se pudo leer el archivo',
    'Could not read this file': 'No se pudo leer este archivo',

    // -- deep-search filters ---------------------------------------
    'Filters':              'Filtros',
    'Min size':             'Tamaño mínimo',
    'Max size':             'Tamaño máximo',
    'Modified after':       'Modificado después de',
    'Modified before':      'Modificado antes de',
    'Type':                 'Tipo',
    'Any':                  'Cualquiera',
    'Images':               'Imágenes',
    'Videos':               'Vídeos',
    'Audio':                'Audio',
    'Documents':            'Documentos',
    'Archives':             'Archivos comprimidos',
    'Extensions':           'Extensiones',
    'Name matches regex':   'El nombre coincide con la expresión regular',
    'Searching with filters…': 'Buscando con filtros…',

    // -- saved searches --------------------------------------------
    'Saved searches':       'Búsquedas guardadas',
    'Save search':          'Guardar búsqueda',
    'Saved search':         'Búsqueda guardada',
    'Name for this search': 'Nombre de esta búsqueda',
    'Give this search a name first': 'Primero dale un nombre a esta búsqueda',
    'Type a search or set a filter first': 'Primero escribe una búsqueda o define un filtro',
    'No saved searches yet': 'Aún no hay búsquedas guardadas',
    'Delete saved search':  'Eliminar búsqueda guardada',
    // -- slideshow photo edits ---------------------------------------
    'Save rotation':        'Guardar rotación',
    'Crop':                 'Recortar',
    'Rotate the photo first, then save the rotation.': 'Primero gira la foto y luego guarda la rotación.',
    'Save edited photo':    'Guardar la foto editada',
    'Save as a new file':   'Guardar como archivo nuevo',
    'Replace the original': 'Reemplazar el original',
    'A replaced original goes to the trash, where it can be restored.': 'El original reemplazado va a la papelera, donde se puede restaurar.',
    'Saving the photo':     'Guardando la foto',
    'Saved over the original': 'Guardado sobre el original',
    'Saved as':             'Guardado como',
    'Drag over the photo to choose the area to keep': 'Arrastra sobre la foto para elegir la zona que se conserva',
    'The selected area is too small': 'La zona seleccionada es demasiado pequeña',

    // -- book reader -------------------------------------------------
    'Read':                 'Leer',
    'Opening the book':     'Abriendo el libro',
    'Previous chapter':     'Capítulo anterior',
    'Next chapter':         'Capítulo siguiente',
    'Could not read this chapter': 'No se pudo leer este capítulo',

    // -- recycle bin (lazy/12k_recyclebin.js) -------------------------
    'Close (Esc)':          'Cerrar (Esc)',
    'Scanning for deleted files…': 'Buscando archivos eliminados…',
    'Deleted by':           'Eliminado por',
    'Anyone':               'Cualquiera',
    'When':                 'Cuándo',
    'Any time':             'Cualquier momento',
    'Last hour':            'Última hora',
    'Last 24 hours':        'Últimas 24 horas',
    'Last 7 days':          'Últimos 7 días',
    'Last 30 days':         'Últimos 30 días',
    'No recently deleted files': 'No hay archivos eliminados recientemente',
    'No deleted files match this filter': 'Ningún archivo eliminado coincide con este filtro',
    'Original location':    'Ubicación original',
    'Deleted':               'Eliminado',
    'By':                   'Por',
    'Restore':              'Restaurar',
    'These':                'Estos',
    'All':                  'Todo',
    'Delete These':         'Eliminar estos',
    'Empty Trash':          'Vaciar papelera',
    'name inferred':        'nombre deducido',
    'item(s)':              'elemento(s)',
    'of':                   'de',
    'so far…':              'hasta ahora…',
    'Restoring 1 file…':    'Restaurando 1 archivo…',
    'Restored successfully': 'Restaurado correctamente',
    'Restoring':            'Restaurando',
    'file(s)':              'archivo(s)',
    'All items restored':   'Todos los elementos restaurados',
    'name(s) already taken…': 'nombre(s) ya en uso…',
    'Cancelled':            'Cancelado',
    'Finished with errors': 'Finalizado con errores',

    // -- menu groups, write gating, setup --------------
    'File': 'Archivo',
    'Tools': 'Herramientas',
    'Admin': 'Administración',
    'Needs write password': 'Requiere la contraseña de escritura',
    'Passkeys': 'Claves de acceso',
    'Copy path': 'Copiar ruta',
    'Copy download link': 'Copiar enlace de descarga',
    'Batch rename…': 'Renombrar en lote…',
    'Tags & rating…': 'Etiquetas y valoración…',
    'Filter by tag…': 'Filtrar por etiqueta…',
    'Verify checksums': 'Verificar sumas de comprobación',
    'Record checksums': 'Registrar sumas de comprobación',
    'Versions…': 'Versiones…',
    'Select': 'Seleccionar',
    'Select All': 'Seleccionar todo',
    'Select None': 'Deseleccionar todo',
    'Select by Pattern': 'Seleccionar por patrón',
    'Select files whose names match a pattern. Wildcards: * any text, ? one character.':
      'Selecciona los archivos cuyos nombres coincidan con un patrón. Comodines: * cualquier texto, ? un solo carácter.',
    'Use a regular expression instead': 'Usar una expresión regular en su lugar',
    'That is not a valid regular expression': 'Esa no es una expresión regular válida',
    'No files match that pattern': 'Ningún archivo coincide con ese patrón',
    'Select to Here': 'Seleccionar hasta aquí',
    'Send': 'Enviar',
    'Undelete': 'Restaurar',
    'Recently uploaded files': 'Archivos subidos recientemente',
    'Upload files': 'Subir archivos',
    'Read-only': 'Solo lectura',
    'Log in with the write password': 'Iniciar sesión con la contraseña de escritura',
    'Search this folder': 'Buscar en esta carpeta',
    'Search recursively': 'Buscar en subcarpetas',
    'Find nearby Shiba servers': 'Buscar servidores Shiba cercanos',
    'Background & auto-sync tasks': 'Tareas en segundo plano y de sincronización automática',
    'selected': 'seleccionados',
    'Compress to archive': 'Comprimir en un archivo',
    'Decompress archive': 'Descomprimir archivo',
    'Extract': 'Extraer',
    'Convert media': 'Convertir medios',
    'Combine the selected files into one': 'Combinar los archivos seleccionados en uno',
    'Download selection as a ZIP': 'Descargar la selección como ZIP',
    'Send to peer device': 'Enviar a otro dispositivo',
    'Open with external app': 'Abrir con una aplicación externa',
    'Clear selection': 'Borrar selección',
    'Clear': 'Borrar',
    'This action needs the write password.': 'Esta acción requiere la contraseña de escritura.',
    'Please type your password to continue.': 'Escribe tu contraseña para continuar.',
    'OK': 'Aceptar',
    'Sign in with a passkey': 'Iniciar sesión con una clave de acceso',
    'The write password needs at least 8 characters.': 'La contraseña de escritura necesita al menos 8 caracteres.',
    'Setup did not complete. Check the values above and try again.': 'La configuración no se completó. Revisa los valores e inténtalo de nuevo.',
    'Restart the server to apply the new folder and to enable HTTPS.': 'Reinicia el servidor para aplicar la nueva carpeta y activar HTTPS.',
    'Error': 'Error',
    'free': 'libre',
    'No files match your search.': 'Ningún archivo coincide con tu búsqueda.',
    'Choose files': 'Elegir archivos',
    'or drop files anywhere on this page': 'o suelta archivos en cualquier parte de esta página',
    'This link works without logging in for 3 hours': 'Este enlace funciona sin iniciar sesión durante 3 horas',
    'Download link': 'Enlace de descarga',
  },

  'fr': {
    'Activity Log':
      'Journal d’activité',
    'Show keyboard shortcuts (h)':
      'Afficher les raccourcis clavier (h)',
    'Choose a colour theme':
      'Choisir un thème de couleurs',
    'Press `h` for keyboard shortcuts':
      'Appuyez sur `h` pour les raccourcis clavier',
    'Favorite folders':
      'Dossiers favoris',
    'Moved ':
      'Déplacé ',
    'Copied ':
      'Copié ',
    'Open with':
      'Ouvrir avec',
    'Show on a map':
      'Afficher sur une carte',
    'Upload Files Here':
      'Envoyer des fichiers ici',
    'Upload folder':
      'Envoyer un dossier',
    'Background Jobs':
      'Tâches en arrière-plan',
    'Content Search':
      'Recherche dans le contenu',
    'Deep Search':
      'Recherche approfondie',
    'Deep Slide Show':
      'Diaporama approfondi',
    'Disk Usage':
      'Utilisation du disque',
    'Download from URL':
      'Télécharger depuis une URL',
    'Paste the address (http or https) of the file to download into this folder.':
      'Collez l’adresse (http ou https) du fichier à télécharger dans ce dossier.',
    'Dual Pane':
      'Double panneau',
    'Favorites':
      'Favoris',
    'Find Duplicates':
      'Rechercher les doublons',
    'Hotkeys':
      'Raccourcis',
    'Language':
      'Langue',
    'Login':
      'Connexion',
    'Logout':
      'Déconnexion',
    'Nearby Servers':
      'Serveurs proches',
    'New File':
      'Nouveau fichier',
    'New Folder':
      'Nouveau dossier',
    'One Click Download':
      'Téléchargement en un clic',
    'One Click Open':
      'Ouverture en un clic',
    'QR Code':
      'Code QR',
    'Recent':
      'Récents',
    'Recycle Bin':
      'Corbeille',
    'Search':
      'Rechercher',
    'Settings':
      'Paramètres',
    'Show Hidden Files':
      'Afficher les fichiers cachés',
    'Shutdown Server':
      'Arrêter le serveur',
    'Slide Show':
      'Diaporama',
    'Sort':
      'Trier',
    'Tasks':
      'Tâches',
    'Theme':
      'Thème',
    'Undo':
      'Annuler',
    'Upload':
      'Envoyer',
    'View Style':
      'Style d’affichage',
    'Zoom In':
      'Zoom avant',
    'Zoom Out':
      'Zoom arrière',
    // -- the sidebar, the menu search and the file panel --
    'New': 'Nouveau',
    'Go to': 'Aller à',
    'Find': 'Rechercher',
    'Server': 'Serveur',
    'Preferences': 'Préférences',
    'More tools': 'Plus d’outils',
    'Customize': 'Personnaliser',
    'Customize toolbar': 'Personnaliser la barre d’outils',
    'Style': 'Style',
    'Icons and text': 'Icônes et texte',
    'Icons only': 'Icônes seules',
    'Text only': 'Texte seul',
    'Buttons': 'Boutons',
    'Filter buttons': 'Filtrer les boutons',
    'No matching buttons': 'Aucun bouton correspondant',
    'Signed in': 'Connecté',
    'On': 'Activé',
    'Accounts & Shares': 'Comptes et partages',
    'Search the menus': 'Rechercher dans les menus',
    'Menus': 'Menus',
    'Menu entries': 'Entrées de menu',
    'Find files here named': 'Trouver ici les fichiers nommés',
    'Find files in subfolders named': 'Trouver dans les sous-dossiers les fichiers nommés',
    'Files': 'Fichiers',
    'Details': 'Détails',
    'Show or hide the file panel': 'Afficher ou masquer le panneau des fichiers',
    'Scanning': 'Analyse',
    'Counting': 'Comptage',
    'Copying': 'Copie',
    'Moving': 'Déplacement',
    'Deleting': 'Suppression',
    'Reading contents': 'Lecture du contenu',
    'Compressing': 'Compression',
    'Packing': 'Finalisation de l’archive',
    'Extracting': 'Extraction',
    'Items': 'Éléments',
    'Folders': 'Dossiers',
    'Folders scanned': 'Dossiers analysés',
    'Files scanned': 'Fichiers analysés',
    'Folders left': 'Dossiers restants',
    'Sidebar': 'Barre latérale',
    'Hide the sidebar': 'Masquer la barre latérale',
    'Share': 'Partager',
    'Open with an app': 'Ouvrir avec une application',
    'Folder': 'Dossier',
    'Tick ☐ on a file or folder to see what you can do with it.': 'Cochez ☐ sur un fichier ou un dossier pour voir les actions possibles.',

    'Home':
      'Accueil',
    'Deep search':
      'Recherche approfondie',
    'Dual pane':
      'Double panneau',
    'Nearby':
      'À proximité',
    'New folder':
      'Nouveau dossier',
    'View':
      'Affichage',
    'Help':
      'Aide',
    'Page menu':
      'Menu de la page',
    'Copy':
      'Copier',
    'Compress':
      'Compresser',
    'Convert':
      'Convertir',
    'Combine':
      'Combiner',
    'Decompress':
      'Décompresser',
    'Delete':
      'Supprimer',
    'Download':
      'Télécharger',
    'Download ZIP':
      'Télécharger en ZIP',
    'Duplicate':
      'Dupliquer',
    'Edit':
      'Modifier',
    'Move':
      'Déplacer',
    'Open':
      'Ouvrir',
    'Permanent Delete':
      'Suppression définitive',
    'Preview':
      'Aperçu',
    'Rename':
      'Renommer',
    'Run command':
      'Exécuter une commande',
    'Share link':
      'Lien de partage',
    'View file':
      'Afficher le fichier',
    'Back':
      'Retour',
    'Cancel':
      'Annuler',
    'Close':
      'Fermer',
    'Done':
      'Terminé',
    'Drag to move is not available on touch — use the row menu’s Move instead':
      'Le glisser-déposer n’est pas disponible au toucher — utilisez plutôt « Déplacer » dans le menu de la ligne',
    'Finished':
      'Terminé',
    'Got it':
      'Compris',
    'Password':
      'Mot de passe',
    'Save':
      'Enregistrer',
    'Login successful!':
      'Connexion réussie !',
    'Wrong password':
      'Mot de passe incorrect',
    'No file chosen!':
      'Aucun fichier choisi !',
    'All uploads complete':
      'Tous les envois sont terminés',
    'Finish this one first':
      'Terminez d’abord celui-ci',
    'Resuming…':
      'Reprise…',
    'Waiting…':
      'En attente…',
    'That upload has already finished.':
      'Cet envoi est déjà terminé.',
    'Network error':
      'Erreur réseau',
    'No file selected':
      'Aucun fichier sélectionné',
    'One-time link — expires after the first download':
      'Lien à usage unique — expire après le premier téléchargement',
    'one-time link':
      'lien à usage unique',
    'Uploading pasted file…':
      'Envoi du fichier collé…',
    'Uploading pasted files…':
      'Envoi des fichiers collés…',
    'Name':
      'Nom',
    'Size':
      'Taille',
    'Modified':
      'Modifié',
    'Date':
      'Date',
    'Time Difference':
      'Écart de temps',
    'Random':
      'Aléatoire',
    'Live updates disconnected — ':
      'Mises à jour en direct interrompues — ',
    'This folder changed — ':
      'Ce dossier a changé — ',
    'refresh':
      'actualiser',
    'Delete failed':
      'Échec de la suppression',
    'Please type a couple of letters that you want to search for, and I\'ll show you all of the files in this folder that contain those letters.':
      'Saisissez quelques lettres à rechercher et je vous montrerai tous les fichiers de ce dossier qui les contiennent.',
    'Please type a couple of letters that you want to search for, and I\'ll show you all of the files in this folder and any folders inside this one that contain those letters.':
      'Saisissez quelques lettres à rechercher et je vous montrerai tous les fichiers de ce dossier et de ses sous-dossiers qui les contiennent.',
    'Please type what you want to find. I\'ll look inside the text files in this folder and any folders inside this one, as well as at their names. This is slower than an ordinary search, because every file has to be read.':
      'Saisissez ce que vous cherchez. Je regarderai dans les fichiers texte de ce dossier et de ses sous-dossiers, ainsi que dans leurs noms. C’est plus lent qu’une recherche ordinaire, car chaque fichier doit être lu.',
    'file replaced':
      'fichier remplacé',
    'files replaced':
      'fichiers remplacés',
    'recoverable from trash':
      'récupérable depuis la corbeille',
    'More actions':
      'Plus d’actions',
    'Server unreachable — retry':
      'Serveur injoignable — réessayer',
    'Could not read':
      'Lecture impossible',
    'Could not read file':
      'Impossible de lire le fichier',
    'Could not open the file':
      'Impossible d’ouvrir le fichier',
    'Could not read the file':
      'Impossible de lire le fichier',
    'Could not read this file':
      'Impossible de lire ce fichier',
    'Filters':
      'Filtres',
    'Min size':
      'Taille min.',
    'Max size':
      'Taille max.',
    'Modified after':
      'Modifié après',
    'Modified before':
      'Modifié avant',
    'Type':
      'Type',
    'Any':
      'Tous',
    'Images':
      'Images',
    'Videos':
      'Vidéos',
    'Audio':
      'Audio',
    'Documents':
      'Documents',
    'Archives':
      'Archives',
    'Extensions':
      'Extensions',
    'Name matches regex':
      'Nom correspondant à l’expression régulière',
    'Searching with filters…':
      'Recherche avec filtres…',
    'Saved searches':
      'Recherches enregistrées',
    'Save search':
      'Enregistrer la recherche',
    'Saved search':
      'Recherche enregistrée',
    'Name for this search':
      'Nom de cette recherche',
    'Give this search a name first':
      'Donnez d’abord un nom à cette recherche',
    'Type a search or set a filter first':
      'Saisissez d’abord une recherche ou un filtre',
    'No saved searches yet':
      'Aucune recherche enregistrée',
    'Delete saved search':
      'Supprimer la recherche enregistrée',
    'Save rotation':
      'Enregistrer la rotation',
    'Crop':
      'Recadrer',
    'Rotate the photo first, then save the rotation.':
      'Faites d’abord pivoter la photo, puis enregistrez la rotation.',
    'Save edited photo':
      'Enregistrer la photo modifiée',
    'Save as a new file':
      'Enregistrer comme nouveau fichier',
    'Replace the original':
      'Remplacer l’original',
    'A replaced original goes to the trash, where it can be restored.':
      'Un original remplacé va à la corbeille, d’où il peut être restauré.',
    'Saving the photo':
      'Enregistrement de la photo',
    'Saved over the original':
      'Enregistré par-dessus l’original',
    'Saved as':
      'Enregistré sous',
    'Drag over the photo to choose the area to keep':
      'Faites glisser sur la photo pour choisir la zone à conserver',
    'The selected area is too small':
      'La zone sélectionnée est trop petite',
    'Read':
      'Lire',
    'Opening the book':
      'Ouverture du livre',
    'Previous chapter':
      'Chapitre précédent',
    'Next chapter':
      'Chapitre suivant',
    'Could not read this chapter':
      'Impossible de lire ce chapitre',
    'Close (Esc)':
      'Fermer (Échap)',
    'Scanning for deleted files…':
      'Recherche des fichiers supprimés…',
    'Deleted by':
      'Supprimé par',
    'Anyone':
      'Tout le monde',
    'When':
      'Quand',
    'Any time':
      'À tout moment',
    'Last hour':
      'Dernière heure',
    'Last 24 hours':
      'Dernières 24 heures',
    'Last 7 days':
      '7 derniers jours',
    'Last 30 days':
      '30 derniers jours',
    'No recently deleted files':
      'Aucun fichier supprimé récemment',
    'No deleted files match this filter':
      'Aucun fichier supprimé ne correspond à ce filtre',
    'Original location':
      'Emplacement d’origine',
    'Deleted':
      'Supprimé',
    'By':
      'Par',
    'Restore':
      'Restaurer',
    'These':
      'Ceux-ci',
    'All':
      'Tout',
    'Delete These':
      'Supprimer ceux-ci',
    'Empty Trash':
      'Vider la corbeille',
    'name inferred':
      'nom déduit',
    'item(s)':
      'élément(s)',
    'of':
      'sur',
    'so far…':
      'jusqu’ici…',
    'Restoring 1 file…':
      'Restauration d’1 fichier…',
    'Restored successfully':
      'Restauré avec succès',
    'Restoring':
      'Restauration',
    'file(s)':
      'fichier(s)',
    'All items restored':
      'Tous les éléments restaurés',
    'name(s) already taken…':
      'nom(s) déjà pris…',
    'Cancelled':
      'Annulé',
    'Finished with errors':
      'Terminé avec des erreurs',
    'folder':
      'dossier',
    'folders':
      'dossiers',
    'file':
      'fichier',
    'files':
      'fichiers',
    'used':
      'utilisé',
    'File':
      'Fichier',
    'Tools':
      'Outils',
    'Admin':
      'Administration',
    'Needs write password':
      'Mot de passe d’écriture requis',
    'Passkeys':
      'Clés d’accès',
    'Copy path':
      'Copier le chemin',
    'Copy download link':
      'Copier le lien de téléchargement',
    'Batch rename…':
      'Renommer en lot…',
    'Tags & rating…':
      'Étiquettes et notes…',
    'Filter by tag…':
      'Filtrer par étiquette…',
    'Verify checksums':
      'Vérifier les sommes de contrôle',
    'Record checksums':
      'Enregistrer les sommes de contrôle',
    'Versions…':
      'Versions…',
    'Select':
      'Sélectionner',
    'Select All':
      'Tout sélectionner',
    'Select None':
      'Tout désélectionner',
    'Select by Pattern':
      'Sélectionner par motif',
    'Select files whose names match a pattern. Wildcards: * any text, ? one character.':
      'Sélectionner les fichiers dont le nom correspond à un motif. Jokers : * n’importe quel texte, ? un seul caractère.',
    'Use a regular expression instead':
      'Utiliser plutôt une expression régulière',
    'That is not a valid regular expression':
      'Cette expression régulière n’est pas valide',
    'No files match that pattern':
      'Aucun fichier ne correspond à ce motif',
    'Select to Here':
      'Sélectionner jusqu’ici',
    'Send':
      'Envoyer',
    'Undelete':
      'Restaurer',
    'Recently uploaded files':
      'Fichiers envoyés récemment',
    'Upload files':
      'Envoyer des fichiers',
    'Read-only':
      'Lecture seule',
    'Log in with the write password':
      'Se connecter avec le mot de passe d’écriture',
    'Search this folder':
      'Rechercher dans ce dossier',
    'Search recursively':
      'Rechercher dans les sous-dossiers',
    'Find nearby Shiba servers':
      'Trouver des serveurs Shiba proches',
    'Background & auto-sync tasks':
      'Tâches d’arrière-plan et de synchronisation automatique',
    'selected':
      'sélectionnés',
    'Compress to archive':
      'Compresser en archive',
    'Decompress archive':
      'Décompresser l’archive',
    'Extract':
      'Extraire',
    'Convert media':
      'Convertir les médias',
    'Combine the selected files into one':
      'Combiner les fichiers sélectionnés en un seul',
    'Download selection as a ZIP':
      'Télécharger la sélection en ZIP',
    'Send to peer device':
      'Envoyer à un autre appareil',
    'Open with external app':
      'Ouvrir avec une application externe',
    'Clear selection':
      'Effacer la sélection',
    'Clear':
      'Effacer',
    'This action needs the write password.':
      'Cette action nécessite le mot de passe d’écriture.',
    'Please type your password to continue.':
      'Saisissez votre mot de passe pour continuer.',
    'OK':
      'OK',
    'Sign in with a passkey':
      'Se connecter avec une clé d’accès',
    'The write password needs at least 8 characters.':
      'Le mot de passe d’écriture doit comporter au moins 8 caractères.',
    'Setup did not complete. Check the values above and try again.':
      'La configuration n’a pas abouti. Vérifiez les valeurs ci-dessus et réessayez.',
    'Restart the server to apply the new folder and to enable HTTPS.':
      'Redémarrez le serveur pour appliquer le nouveau dossier et activer HTTPS.',
    'Error':
      'Erreur',
    'free':
      'libre',
    'No files match your search.':
      'Aucun fichier ne correspond à votre recherche.',
    'Choose files':
      'Choisir des fichiers',
    'or drop files anywhere on this page':
      'ou déposez des fichiers n’importe où sur cette page',
    'This link works without logging in for 3 hours':
      'Ce lien fonctionne sans connexion pendant 3 heures',
    'Download link':
      'Lien de téléchargement',
  },

  'de': {
    'Activity Log':
      'Aktivitätsprotokoll',
    'Show keyboard shortcuts (h)':
      'Tastenkürzel anzeigen (h)',
    'Choose a colour theme':
      'Farbschema wählen',
    'Press `h` for keyboard shortcuts':
      'Drücke `h` für Tastenkürzel',
    'Favorite folders':
      'Favoritenordner',
    'Moved ':
      'Verschoben ',
    'Copied ':
      'Kopiert ',
    'Open with':
      'Öffnen mit',
    'Show on a map':
      'Auf Karte zeigen',
    'Upload Files Here':
      'Dateien hier hochladen',
    'Upload folder':
      'Ordner hochladen',
    'Background Jobs':
      'Hintergrundaufgaben',
    'Content Search':
      'Inhaltssuche',
    'Deep Search':
      'Tiefensuche',
    'Deep Slide Show':
      'Tiefen-Diashow',
    'Disk Usage':
      'Speicherbelegung',
    'Download from URL':
      'Von URL herunterladen',
    'Paste the address (http or https) of the file to download into this folder.':
      'Füge die Adresse (http oder https) der Datei ein, die in diesen Ordner geladen werden soll.',
    'Dual Pane':
      'Zwei Bereiche',
    'Favorites':
      'Favoriten',
    'Find Duplicates':
      'Duplikate finden',
    'Hotkeys':
      'Tastenkürzel',
    'Language':
      'Sprache',
    'Login':
      'Anmelden',
    'Logout':
      'Abmelden',
    'Nearby Servers':
      'Server in der Nähe',
    'New File':
      'Neue Datei',
    'New Folder':
      'Neuer Ordner',
    'One Click Download':
      'Download mit einem Klick',
    'One Click Open':
      'Öffnen mit einem Klick',
    'QR Code':
      'QR-Code',
    'Recent':
      'Zuletzt',
    'Recycle Bin':
      'Papierkorb',
    'Search':
      'Suchen',
    'Settings':
      'Einstellungen',
    'Show Hidden Files':
      'Versteckte Dateien anzeigen',
    'Shutdown Server':
      'Server herunterfahren',
    'Slide Show':
      'Diashow',
    'Sort':
      'Sortieren',
    'Tasks':
      'Aufgaben',
    'Theme':
      'Design',
    'Undo':
      'Rückgängig',
    'Upload':
      'Hochladen',
    'View Style':
      'Ansichtsstil',
    'Zoom In':
      'Vergrößern',
    'Zoom Out':
      'Verkleinern',
    // -- the sidebar, the menu search and the file panel --
    'New': 'Neu',
    'Go to': 'Gehe zu',
    'Find': 'Suchen',
    'Server': 'Server',
    'Preferences': 'Anzeige und Bedienung',
    'More tools': 'Weitere Werkzeuge',
    'Customize': 'Anpassen',
    'Customize toolbar': 'Symbolleiste anpassen',
    'Style': 'Stil',
    'Icons and text': 'Symbole und Text',
    'Icons only': 'Nur Symbole',
    'Text only': 'Nur Text',
    'Buttons': 'Schaltflächen',
    'Filter buttons': 'Schaltflächen filtern',
    'No matching buttons': 'Keine passenden Schaltflächen',
    'Signed in': 'Angemeldet',
    'On': 'Ein',
    'Accounts & Shares': 'Konten und Freigaben',
    'Search the menus': 'Menüs durchsuchen',
    'Menus': 'Menüs',
    'Menu entries': 'Menüeinträge',
    'Find files here named': 'Dateien hier suchen:',
    'Find files in subfolders named': 'Dateien in Unterordnern suchen:',
    'Files': 'Dateien',
    'Details': 'Details',
    'Show or hide the file panel': 'Dateibereich ein- oder ausblenden',
    'Scanning': 'Durchsuchen',
    'Counting': 'Zählen',
    'Copying': 'Kopieren',
    'Moving': 'Verschieben',
    'Deleting': 'Löschen',
    'Reading contents': 'Inhalte lesen',
    'Compressing': 'Komprimieren',
    'Packing': 'Archiv abschließen',
    'Extracting': 'Entpacken',
    'Items': 'Elemente',
    'Folders': 'Ordner',
    'Folders scanned': 'Ordner durchsucht',
    'Files scanned': 'Dateien durchsucht',
    'Folders left': 'Ordner übrig',
    'Sidebar': 'Seitenleiste',
    'Hide the sidebar': 'Seitenleiste ausblenden',
    'Share': 'Teilen',
    'Open with an app': 'Mit einer App öffnen',
    'Folder': 'Ordner',
    'Tick ☐ on a file or folder to see what you can do with it.': 'Wählen Sie ☐ bei einer Datei oder einem Ordner, um die möglichen Aktionen zu sehen.',

    'Home':
      'Start',
    'Deep search':
      'Tiefensuche',
    'Dual pane':
      'Zwei Bereiche',
    'Nearby':
      'In der Nähe',
    'New folder':
      'Neuer Ordner',
    'View':
      'Ansicht',
    'Help':
      'Hilfe',
    'Page menu':
      'Seitenmenü',
    'Copy':
      'Kopieren',
    'Compress':
      'Komprimieren',
    'Convert':
      'Konvertieren',
    'Combine':
      'Zusammenfügen',
    'Decompress':
      'Entpacken',
    'Delete':
      'Löschen',
    'Download':
      'Herunterladen',
    'Download ZIP':
      'ZIP herunterladen',
    'Duplicate':
      'Duplizieren',
    'Edit':
      'Bearbeiten',
    'Move':
      'Verschieben',
    'Open':
      'Öffnen',
    'Permanent Delete':
      'Endgültig löschen',
    'Preview':
      'Vorschau',
    'Rename':
      'Umbenennen',
    'Run command':
      'Befehl ausführen',
    'Share link':
      'Freigabelink',
    'View file':
      'Datei anzeigen',
    'Back':
      'Zurück',
    'Cancel':
      'Abbrechen',
    'Close':
      'Schließen',
    'Done':
      'Fertig',
    'Drag to move is not available on touch — use the row menu’s Move instead':
      'Ziehen zum Verschieben ist per Touch nicht verfügbar — nutze stattdessen „Verschieben“ im Zeilenmenü',
    'Finished':
      'Fertig',
    'Got it':
      'Verstanden',
    'Password':
      'Passwort',
    'Save':
      'Speichern',
    'Login successful!':
      'Anmeldung erfolgreich!',
    'Wrong password':
      'Falsches Passwort',
    'No file chosen!':
      'Keine Datei gewählt!',
    'All uploads complete':
      'Alle Uploads abgeschlossen',
    'Finish this one first':
      'Beende zuerst diesen',
    'Resuming…':
      'Wird fortgesetzt…',
    'Waiting…':
      'Warten…',
    'That upload has already finished.':
      'Dieser Upload ist bereits abgeschlossen.',
    'Network error':
      'Netzwerkfehler',
    'No file selected':
      'Keine Datei ausgewählt',
    'One-time link — expires after the first download':
      'Einmal-Link — läuft nach dem ersten Download ab',
    'one-time link':
      'Einmal-Link',
    'Uploading pasted file…':
      'Eingefügte Datei wird hochgeladen…',
    'Uploading pasted files…':
      'Eingefügte Dateien werden hochgeladen…',
    'Name':
      'Name',
    'Size':
      'Größe',
    'Modified':
      'Geändert',
    'Date':
      'Datum',
    'Time Difference':
      'Zeitunterschied',
    'Random':
      'Zufällig',
    'Live updates disconnected — ':
      'Live-Updates getrennt — ',
    'This folder changed — ':
      'Dieser Ordner hat sich geändert — ',
    'refresh':
      'aktualisieren',
    'Delete failed':
      'Löschen fehlgeschlagen',
    'Please type a couple of letters that you want to search for, and I\'ll show you all of the files in this folder that contain those letters.':
      'Gib ein paar Buchstaben ein, nach denen du suchen möchtest, und ich zeige dir alle Dateien in diesem Ordner, die sie enthalten.',
    'Please type a couple of letters that you want to search for, and I\'ll show you all of the files in this folder and any folders inside this one that contain those letters.':
      'Gib ein paar Buchstaben ein, nach denen du suchen möchtest, und ich zeige dir alle Dateien in diesem Ordner und seinen Unterordnern, die sie enthalten.',
    'Please type what you want to find. I\'ll look inside the text files in this folder and any folders inside this one, as well as at their names. This is slower than an ordinary search, because every file has to be read.':
      'Gib ein, wonach du suchst. Ich durchsuche die Textdateien in diesem Ordner und seinen Unterordnern sowie deren Namen. Das ist langsamer als eine normale Suche, weil jede Datei gelesen werden muss.',
    'file replaced':
      'Datei ersetzt',
    'files replaced':
      'Dateien ersetzt',
    'recoverable from trash':
      'aus dem Papierkorb wiederherstellbar',
    'More actions':
      'Weitere Aktionen',
    'Server unreachable — retry':
      'Server nicht erreichbar — erneut versuchen',
    'Could not read':
      'Lesen nicht möglich',
    'Could not read file':
      'Datei konnte nicht gelesen werden',
    'Could not open the file':
      'Datei konnte nicht geöffnet werden',
    'Could not read the file':
      'Datei konnte nicht gelesen werden',
    'Could not read this file':
      'Diese Datei konnte nicht gelesen werden',
    'Filters':
      'Filter',
    'Min size':
      'Mindestgröße',
    'Max size':
      'Höchstgröße',
    'Modified after':
      'Geändert nach',
    'Modified before':
      'Geändert vor',
    'Type':
      'Typ',
    'Any':
      'Beliebig',
    'Images':
      'Bilder',
    'Videos':
      'Videos',
    'Audio':
      'Audio',
    'Documents':
      'Dokumente',
    'Archives':
      'Archive',
    'Extensions':
      'Erweiterungen',
    'Name matches regex':
      'Name passt auf regulären Ausdruck',
    'Searching with filters…':
      'Suche mit Filtern…',
    'Saved searches':
      'Gespeicherte Suchen',
    'Save search':
      'Suche speichern',
    'Saved search':
      'Gespeicherte Suche',
    'Name for this search':
      'Name für diese Suche',
    'Give this search a name first':
      'Gib dieser Suche zuerst einen Namen',
    'Type a search or set a filter first':
      'Gib zuerst eine Suche ein oder setze einen Filter',
    'No saved searches yet':
      'Noch keine gespeicherten Suchen',
    'Delete saved search':
      'Gespeicherte Suche löschen',
    'Save rotation':
      'Drehung speichern',
    'Crop':
      'Zuschneiden',
    'Rotate the photo first, then save the rotation.':
      'Drehe zuerst das Foto und speichere dann die Drehung.',
    'Save edited photo':
      'Bearbeitetes Foto speichern',
    'Save as a new file':
      'Als neue Datei speichern',
    'Replace the original':
      'Original ersetzen',
    'A replaced original goes to the trash, where it can be restored.':
      'Ein ersetztes Original landet im Papierkorb und kann dort wiederhergestellt werden.',
    'Saving the photo':
      'Foto wird gespeichert',
    'Saved over the original':
      'Über das Original gespeichert',
    'Saved as':
      'Gespeichert als',
    'Drag over the photo to choose the area to keep':
      'Ziehe über das Foto, um den zu behaltenden Bereich zu wählen',
    'The selected area is too small':
      'Der gewählte Bereich ist zu klein',
    'Read':
      'Lesen',
    'Opening the book':
      'Buch wird geöffnet',
    'Previous chapter':
      'Vorheriges Kapitel',
    'Next chapter':
      'Nächstes Kapitel',
    'Could not read this chapter':
      'Dieses Kapitel konnte nicht gelesen werden',
    'Close (Esc)':
      'Schließen (Esc)',
    'Scanning for deleted files…':
      'Suche nach gelöschten Dateien…',
    'Deleted by':
      'Gelöscht von',
    'Anyone':
      'Jeder',
    'When':
      'Wann',
    'Any time':
      'Jederzeit',
    'Last hour':
      'Letzte Stunde',
    'Last 24 hours':
      'Letzte 24 Stunden',
    'Last 7 days':
      'Letzte 7 Tage',
    'Last 30 days':
      'Letzte 30 Tage',
    'No recently deleted files':
      'Keine kürzlich gelöschten Dateien',
    'No deleted files match this filter':
      'Keine gelöschten Dateien entsprechen diesem Filter',
    'Original location':
      'Ursprünglicher Ort',
    'Deleted':
      'Gelöscht',
    'By':
      'Von',
    'Restore':
      'Wiederherstellen',
    'These':
      'Diese',
    'All':
      'Alle',
    'Delete These':
      'Diese löschen',
    'Empty Trash':
      'Papierkorb leeren',
    'name inferred':
      'Name abgeleitet',
    'item(s)':
      'Element(e)',
    'of':
      'von',
    'so far…':
      'bisher…',
    'Restoring 1 file…':
      '1 Datei wird wiederhergestellt…',
    'Restored successfully':
      'Erfolgreich wiederhergestellt',
    'Restoring':
      'Wiederherstellung',
    'file(s)':
      'Datei(en)',
    'All items restored':
      'Alle Elemente wiederhergestellt',
    'name(s) already taken…':
      'Name(n) bereits vergeben…',
    'Cancelled':
      'Abgebrochen',
    'Finished with errors':
      'Mit Fehlern beendet',
    'folder':
      'Ordner',
    'folders':
      'Ordner',
    'file':
      'Datei',
    'files':
      'Dateien',
    'used':
      'belegt',
    'File':
      'Datei',
    'Tools':
      'Werkzeuge',
    'Admin':
      'Verwaltung',
    'Needs write password':
      'Schreibpasswort erforderlich',
    'Passkeys':
      'Passkeys',
    'Copy path':
      'Pfad kopieren',
    'Copy download link':
      'Download-Link kopieren',
    'Batch rename…':
      'Stapelumbenennung…',
    'Tags & rating…':
      'Tags und Bewertung…',
    'Filter by tag…':
      'Nach Tag filtern…',
    'Verify checksums':
      'Prüfsummen prüfen',
    'Record checksums':
      'Prüfsummen speichern',
    'Versions…':
      'Versionen…',
    'Select':
      'Auswählen',
    'Select All':
      'Alles auswählen',
    'Select None':
      'Auswahl aufheben',
    'Select by Pattern':
      'Nach Muster auswählen',
    'Select files whose names match a pattern. Wildcards: * any text, ? one character.':
      'Dateien auswählen, deren Namen einem Muster entsprechen. Platzhalter: * beliebiger Text, ? ein einzelnes Zeichen.',
    'Use a regular expression instead':
      'Stattdessen einen regulären Ausdruck verwenden',
    'That is not a valid regular expression':
      'Das ist kein gültiger regulärer Ausdruck',
    'No files match that pattern':
      'Keine Datei entspricht diesem Muster',
    'Select to Here':
      'Bis hierher auswählen',
    'Send':
      'Senden',
    'Undelete':
      'Wiederherstellen',
    'Recently uploaded files':
      'Kürzlich hochgeladene Dateien',
    'Upload files':
      'Dateien hochladen',
    'Read-only':
      'Nur Lesen',
    'Log in with the write password':
      'Mit dem Schreibpasswort anmelden',
    'Search this folder':
      'Diesen Ordner durchsuchen',
    'Search recursively':
      'Rekursiv suchen',
    'Find nearby Shiba servers':
      'Shiba-Server in der Nähe finden',
    'Background & auto-sync tasks':
      'Hintergrund- und Auto-Sync-Aufgaben',
    'selected':
      'ausgewählt',
    'Compress to archive':
      'In Archiv komprimieren',
    'Decompress archive':
      'Archiv entpacken',
    'Extract':
      'Entpacken',
    'Convert media':
      'Medien konvertieren',
    'Combine the selected files into one':
      'Ausgewählte Dateien zu einer zusammenfassen',
    'Download selection as a ZIP':
      'Auswahl als ZIP herunterladen',
    'Send to peer device':
      'An anderes Gerät senden',
    'Open with external app':
      'Mit externer App öffnen',
    'Clear selection':
      'Auswahl aufheben',
    'Clear':
      'Leeren',
    'This action needs the write password.':
      'Diese Aktion erfordert das Schreibpasswort.',
    'Please type your password to continue.':
      'Bitte Passwort eingeben, um fortzufahren.',
    'OK':
      'OK',
    'Sign in with a passkey':
      'Mit Passkey anmelden',
    'The write password needs at least 8 characters.':
      'Das Schreibpasswort muss mindestens 8 Zeichen lang sein.',
    'Setup did not complete. Check the values above and try again.':
      'Die Einrichtung wurde nicht abgeschlossen. Prüfe die Werte und versuche es erneut.',
    'Restart the server to apply the new folder and to enable HTTPS.':
      'Starte den Server neu, um den neuen Ordner zu übernehmen und HTTPS zu aktivieren.',
    'Error':
      'Fehler',
    'free':
      'frei',
    'No files match your search.':
      'Keine Dateien entsprechen deiner Suche.',
    'Choose files':
      'Dateien auswählen',
    'or drop files anywhere on this page':
      'oder Dateien irgendwo auf dieser Seite ablegen',
    'This link works without logging in for 3 hours':
      'Dieser Link funktioniert 3 Stunden lang ohne Anmeldung',
    'Download link':
      'Download-Link',
  },
};

// ====================================================================
// The active locale, and the table it selects.
//
// Resolved once at load and again whenever the user picks one. A
// getter that re-read localStorage per string would be a synchronous
// storage read inside every menu render.
var gUILanguage = 'en';
var gUIStrings  = null;

// The best table for a requested locale.
//
// `zh-CN` matches exactly; `zh-TW` and a bare `zh` fall back to the
// closest shipped table by primary subtag, because a reader of one is
// not helped by English and IS helped by the other. An unknown language
// resolves to English, which is the keys themselves.
function ResolveUILanguage(requested)
{
  let wanted = String(requested || '').trim();

  if (!wanted) { return 'en'; }

  if (TRANSLATIONS[wanted]) { return wanted; }

  let primary = wanted.split('-')[0].toLowerCase();

  for (let entry of UI_LANGUAGES)
  {
    if (entry.code.split('-')[0].toLowerCase() === primary)
    {
      return entry.code;
    }
  }

  return 'en';
}

// Applies a locale: selects the table, remembers the choice, and stamps
// `<html lang>` so the platform hyphenates, spell-checks and reads the
// page as the right language.
export function ApplyUILanguage(code)
{
  gUILanguage = ResolveUILanguage(code);
  gUIStrings  = TRANSLATIONS[gUILanguage] || null;

  if (document.documentElement)
  {
    document.documentElement.setAttribute('lang', gUILanguage);
  }
}

// The stored preference, the browser's language, then English.
//
// Wrapped because a private-browsing mode throws on localStorage — and
// failing to read a display preference must not stop the page loading.
function InitUILanguage()
{
  let stored = '';

  try
  {
    stored = localStorage.getItem(UI_LANGUAGE_KEY) || '';
  }
  catch (e)
  {
    stored = '';
  }

  ApplyUILanguage(stored || (navigator && navigator.language) || 'en');
}

// Picks a language and repaints everything that carries a label.
//
// A reload would be simpler and is the wrong answer: it would throw
// away the selection, the scroll position and any in-flight upload, to
// change some words.
function SetUILanguage(code)
{
  ApplyUILanguage(code);

  try
  {
    localStorage.setItem(UI_LANGUAGE_KEY, gUILanguage);
  }
  catch (e)
  {
    // Nothing to do — the choice applies to this page view only.
  }

  // Through `pf`, not imports: this is a foundation module (main.js).
  if (typeof pf.RenderActionToolbar === 'function')      { pf.RenderActionToolbar(); }
  if (typeof pf.RenderSelectionBottomBar === 'function') { pf.RenderSelectionBottomBar(); }
  if (typeof pf.RenderUploadForm === 'function')         { pf.RenderUploadForm(); }
}

// ====================================================================
// Translates one string.
//
// Returns its argument unchanged when there is no entry, which is what
// makes partial coverage safe: a module nobody has translated yet
// renders in English rather than rendering a key.
export function T(text)
{
  if (!gUIStrings) { return text; }

  let hit = gUIStrings[text];

  return (hit === undefined) ? text : hit;
}

// ====================================================================
// The count-appropriate noun for `count`, translated through T(). See
// the note atop this file: `Intl.PluralRules` decides the CATEGORY
// ('one' vs 'other' — Chinese has only 'other'), the table supplies the
// WORD. Falls back to `plural` (or `singular`, if that's all a caller
// has) when the table has no entry for the current locale/category, so
// coverage can stay partial the same way T() already allows.
export function PluralWord(count, singular, plural)
{
  let category = new Intl.PluralRules(gUILanguage || 'en').select(count);

  return T(category === 'one' ? singular : (plural || singular));
}

// ====================================================================
// The language picker.
RegisterAction('menu.language', function(e, el)
{
  pf.CloseThisPopup(el);

  // Sorted by each language's own name, in the reader's collation — a
  // German user looks for 'Deutsch' under D, not wherever the table
  // above happens to list it.
  let rows = SortMenuRows(UI_LANGUAGES.map(function(entry)
  {
    let active = (entry.code === gUILanguage) ? ' ✅' : '';

    return '<a data-action="language.pick" data-lang="' + EncodeEntities(entry.code) + '">'
      + EncodeEntities(entry.name) + active + '</a>';
  }));

  pf.Popup(
    '<div class="ContextMenu">' + rows.join('') + '</div>',
    { closeonmouseout: 0, width: 'auto' }
  );
});

RegisterAction('language.pick', function(e, el)
{
  SetUILanguage(el.getAttribute('data-lang'));

  pf.CloseThisPopup(el);
});

// Applied at load, before any module renders a label.
InitUILanguage();
