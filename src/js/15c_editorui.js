import { T } from './00b_i18n.js';
import { EncodeEntities } from './04_dom.js';

// ====================================================================
// Markup for the text editor, kept apart from both its lifecycle
// (15_editfile.js) and its commands (15d_editorcmds.js).
//
// Every builder here is a pure function from data to a string. That is
// what lets the same command table render as a toolbar, a menu, a
// command palette and a phone bottom sheet without four copies of it —
// and it keeps the DOM knowledge in one file while the command logic
// stays testable on its own.
//
// Two layout rules the markup encodes, because they are the whole
// answer to "desktop vs phone":
//
//   * The full chrome (menu bar, toolbar, tab strip, status bar) is
//     always in the DOM. CSS decides whether it is displayed, so a
//     window resize never has to re-render anything.
//   * The touch affordances (selection toolbar, accessory key row) are
//     also always present and shown only on a coarse pointer. A phone
//     that rotates, or a tablet with a keyboard attached, is then a CSS
//     media-query flip rather than a rebuild.

// ====================================================================
// The bar every design shares: where am I, and is it saved.
export function EditorOverlayHtml()
{
  return `
<div class="FullScreen EditorOverlay" role="dialog" aria-modal="true" aria-label="${T('Text editor')}">
  <div class="EditorMenuBar" data-menubar>${EditorMenuBarHtml()}</div>
  <div class="EditorToolbarSlot" data-toolbarslot></div>
  <div class="EditorTabs" data-tabs role="tablist"></div>
  <div class="EditorBody">
    <div class="EditorMain">
      <div id="EditFileTextarea" class="EditorCm" spellcheck="false"></div>
    </div>
    <div class="EditorPanel" data-panel hidden></div>
  </div>
  <div class="EditorStatus" data-status></div>
  ${EditorSelectionBarHtml()}
  ${EditorKeyRowHtml()}
  <div class="EditorMenuBox" data-menubox hidden></div>
  <div class="EditorSheet" data-sheet hidden></div>
</div>`;
}

// ====================================================================
// Design A's menu bar. The items themselves come from the command
// table; only the five names live here, because they are structure
// rather than commands.
export function EditorMenuBarHtml()
{
  let menus = [
    ['file', 'File'], ['edit', 'Edit'], ['view', 'View'],
    ['find', 'Find'], ['help', 'Help'],
  ];

  let out = '';

  for (let [id, label] of menus)
  {
    out += `<button type="button" class="EditorMenuButton" data-action="editor.menu" data-menu="${id}" aria-haspopup="true" aria-expanded="false">${T(label)}</button>`;
  }

  out += `<span class="EditorGrow"></span>`;
  out += `<span class="EditorMeta" data-meta></span>`;

  return out;
}

// ====================================================================
// Design A's toolbar. Items are {id, label, icon} or {sep: 1}.
export function EditorToolbarHtml(items)
{
  let out = '';

  for (let it of items)
  {
    if (it.sep)
    {
      out += '<span class="EditorSep" aria-hidden="true"></span>';
      continue;
    }

    out += `<button type="button" class="EditorBtn" data-action="editor.cmd" data-cmd="${it.id}" aria-label="${EncodeEntities(T(it.label))}">`
         + `<span class="EditorIcon" aria-hidden="true">${it.icon || ''}</span>`
         + `<span class="EditorBtnText">${T(it.label)}</span></button>`;
  }

  return `<div class="EditorToolbar" role="toolbar" aria-label="${T('Editing tools')}">${out}</div>`;
}

// ====================================================================
// The tab strip. One tab per open buffer, each with its own dirty dot,
// because a dot in the title bar can only describe the visible file.
export function EditorTabsHtml(tabs, active)
{
  if (tabs.length < 2)
  {
    return '';
  }

  let out = '';

  for (let i = 0; i < tabs.length; i++)
  {
    let t     = tabs[i];
    let on    = i === active;
    let dirty = t.dirty ? '<span class="EditorDot" aria-hidden="true"></span>' : '';
    let name  = EncodeEntities(t.name);
    let label = dirty ? name + ' ' + T('(unsaved)') : name;

    out += `<span class="EditorTab${on ? ' Active' : ''}" role="tab" aria-selected="${on ? 'true' : 'false'}" tabindex="${on ? '0' : '-1'}" data-action="editor.tab" data-index="${i}">`
         + `<span class="EditorTabName">${name}</span>${dirty}`
         + `<button type="button" class="EditorTabClose" data-action="editor.tabclose" data-index="${i}" aria-label="${T('Close')} ${name}">✕</button>`
         + `<span class="EditorSrOnly">${label}</span></span>`;
  }

  return out;
}

// ====================================================================
// Design A's status bar. Slots rather than text: this is updated on
// every cursor move, and rebuilding the bar each time would fight the
// user's text selection in it.
export function EditorStatusHtml()
{
  return `
    <span class="EditorStatusSlot" data-slot="pos"></span>
    <span class="EditorSep" aria-hidden="true"></span>
    <span class="EditorStatusSlot" data-slot="counts"></span>
    <span class="EditorSep" aria-hidden="true"></span>
    <span class="EditorStatusSlot" data-slot="indent"></span>
    <span class="EditorSep" aria-hidden="true"></span>
    <span class="EditorStatusSlot" data-slot="eol"></span>
    <span class="EditorStatusSlot" data-slot="dirty"></span>
    <span class="EditorGrow"></span>
    <span class="EditorStatusSlot" data-slot="saved"></span>
    <span class="EditorSep" aria-hidden="true"></span>
    <button type="button" class="EditorBtn EditorBtnPrimary" data-action="editor.cmd" data-cmd="save">💾 ${T('Save')}</button>
    <button type="button" class="EditorBtn" data-action="editor.cmd" data-cmd="close" aria-label="${T('Close editor')}">✕</button>`;
}

// ====================================================================
// The inspector panel borrowed from design C. Three sections, and the
// one that matters most is the change list: it is the only thing in the
// editor that answers "what am I about to overwrite?".
export function EditorPanelHtml(data)
{
  let facts = '';

  for (let f of data.facts)
  {
    facts += `<span class="EditorFactKey">${T(f.k)}</span><span class="EditorFactVal">${EncodeEntities(String(f.v))}</span>`;
  }

  let changes = '';

  if (!data.changes.length)
  {
    changes = `<div class="EditorPanelEmpty">${T('No changes yet')}</div>`;
  }
  else
  {
    let shown = data.changes.slice(0, 200);

    for (let c of shown)
    {
      changes += `<div class="EditorChange ${c.kind === '+' ? 'Add' : (c.kind === '-' ? 'Del' : 'Mod')}">`
               + `<span class="EditorChangeSign">${c.kind}</span>`
               + `<span class="EditorChangeLine">${c.line}</span>`
               + `<span class="EditorChangeText">${EncodeEntities(c.text.slice(0, 120))}</span></div>`;
    }

    if (data.changes.length > shown.length)
    {
      changes += `<div class="EditorPanelEmpty">${T('and')} ${data.changes.length - shown.length} ${T('more')}</div>`;
    }
  }

  let outline = '';

  if (!data.outline.length)
  {
    outline = `<div class="EditorPanelEmpty">${T('No outline for this file type')}</div>`;
  }
  else
  {
    for (let o of data.outline)
    {
      outline += `<div class="EditorOutlineItem" data-action="editor.gotoline" data-line="${o.line}" style="padding-left:${(o.level - 1) * 12}px">`
               + `${EncodeEntities(o.text)}<span class="EditorOutlineLine">${o.line}</span></div>`;
    }
  }

  return `
    <div class="EditorPanelHead">
      <span class="EditorPanelTitle">${T('Inspector')}</span>
      <button type="button" class="EditorBtn" data-action="editor.panel" aria-label="${T('Hide panel')}">✕</button>
    </div>
    <div class="EditorPanelScroll">
      <div class="EditorPanelSection">
        <div class="EditorPanelLabel">${T('File')}</div>
        <div class="EditorFactGrid">${facts}</div>
      </div>
      <div class="EditorPanelSection">
        <div class="EditorPanelLabel">${T('Your changes')} <span class="EditorBadge">${data.changes.length}</span></div>
        <div class="EditorChangeList">${changes}</div>
        <div class="EditorPanelRow">
          <button type="button" class="EditorBtn EditorBtnGhost" data-action="editor.cmd" data-cmd="checkdisk">⟳ ${T('Check disk')}</button>
          <button type="button" class="EditorBtn EditorBtnGhost" data-action="editor.cmd" data-cmd="revert">⟲ ${T('Revert')}</button>
        </div>
        <div class="EditorPanelNote" data-slot="disk">${EncodeEntities(data.disknote || '')}</div>
      </div>
      <div class="EditorPanelSection">
        <div class="EditorPanelLabel">${T('Outline')}</div>
        <div class="EditorOutline">${outline}</div>
      </div>
    </div>`;
}

// ====================================================================
// Design D's selection toolbar. Shown only while a selection exists and
// only on a coarse pointer — on a desktop the same commands are in the
// Edit menu and on their own shortcuts, and a bar that follows the
// cursor is noise.
export function EditorSelectionBarHtml()
{
  let cmds = ['cut', 'copy', 'paste', 'comment', 'indent', 'outdent'];

  let out = '';

  for (let id of cmds)
  {
    out += `<button type="button" class="EditorKey" data-action="editor.cmd" data-cmd="${id}">${T(EditorSelectionLabel(id))}</button>`;
  }

  out += `<button type="button" class="EditorKey" data-action="editor.more">⋯</button>`;

  return `<div class="EditorSelectionBar" data-selbar hidden>${out}</div>`;
}

// ====================================================================
function EditorSelectionLabel(id)
{
  let labels = {
    cut: '✂', copy: '⧉', paste: '📋',
    comment: '//', indent: '⇥', outdent: '⇤',
  };

  return labels[id] || id;
}

// ====================================================================
// Design D's accessory key row: the characters a soft keyboard buries
// two taps deep, and the ones that break JSON when you cannot type
// them.
export function EditorKeyRowHtml()
{
  let keys = ['Tab', '←', '→', '{', '}', '"', "'", ':', '/', '#', '-', '=', '(', ')', '[', ']'];

  let out = `<button type="button" class="EditorKey" data-action="editor.cmd" data-cmd="undo">↶</button>`;

  for (let k of keys)
  {
    out += `<button type="button" class="EditorKey" data-action="editor.insert" data-text="${EncodeEntities(k)}">${EncodeEntities(k)}</button>`;
  }

  out += `<button type="button" class="EditorKey" data-action="editor.cmd" data-cmd="find">🔍</button>`;

  return `<div class="EditorKeyRow" data-keyrow>${out}</div>`;
}

// ====================================================================
// A dropdown menu, and the command palette: the same rows, rendered
// from the same command table.
export function EditorMenuBoxHtml(title, items)
{
  let out = '';

  for (let it of items)
  {
    if (it.sep)
    {
      out += '<div class="EditorMenuSep" role="separator"></div>';
      continue;
    }

    let check = it.checked ? '<span class="EditorMenuCheck">✓</span>' : '<span class="EditorMenuCheck"></span>';
    let key   = it.key ? `<span class="EditorMenuKey">${EncodeEntities(it.key)}</span>` : '';

    out += `<button type="button" class="EditorMenuItem" role="menuitem" data-action="editor.cmd" data-cmd="${it.id}">`
         + `${check}<span class="EditorMenuLabel">${T(it.label)}</span>${key}</button>`;
  }

  return `<div class="EditorMenuTitle">${T(title)}</div>${out}`;
}

// ====================================================================
export function EditorPaletteHtml()
{
  return `
    <div class="EditorPaletteBox" role="dialog" aria-modal="true" aria-label="${T('Commands')}">
      <input type="text" class="EditorPaletteInput" placeholder="${T('Type a command…')}" aria-label="${T('Type a command')}" autocomplete="off">
      <div class="EditorPaletteList" data-palettelist role="listbox"></div>
    </div>`;
}

// ====================================================================
// The phone bottom sheet: the same commands as the menu bar, sized for
// a thumb. A sheet rather than a menu because a dropdown anchored to a
// 44px bar on a 360px-wide screen is a dropdown with nowhere to go.
export function EditorSheetHtml(title, items)
{
  let out = '';

  for (let it of items)
  {
    if (it.sep) { continue; }

    out += `<button type="button" class="EditorSheetItem" data-action="editor.cmd" data-cmd="${it.id}">`
         + `<span class="EditorSheetLabel">${T(it.label)}</span>`
         + (it.key ? `<span class="EditorMenuKey">${EncodeEntities(it.key)}</span>` : '')
         + `</button>`;
  }

  return `
    <div class="EditorSheetInner" role="dialog" aria-modal="true" aria-label="${EncodeEntities(T(title))}">
      <div class="EditorSheetGrip" data-action="editor.sheetclose" aria-hidden="true"></div>
      <div class="EditorSheetTitle">${T(title)}</div>
      <div class="EditorSheetList">${out}</div>
    </div>`;
}

// ====================================================================
// The shortcut cheat-sheet, which is the answer to "discovery" for a
// design whose whole point is that it has no toolbar.
export function EditorCheatSheetHtml(items)
{
  let rows = '';

  for (let it of items)
  {
    if (it.sep) { continue; }

    rows += `<tr><td class="EditorCheatKey">${EncodeEntities(it.key || '')}</td><td>${T(it.label)}</td></tr>`;
  }

  return `
    <div class="EditorCheatBox" role="dialog" aria-modal="true" aria-label="${T('Keyboard shortcuts')}">
      <div class="EditorSheetTitle">${T('Keyboard shortcuts')}</div>
      <table class="EditorCheatTable">${rows}</table>
      <div class="EditorPanelRow">
        <button type="button" class="EditorBtn EditorBtnGhost" data-action="editor.sheetclose">${T('Done')}</button>
      </div>
    </div>`;
}
