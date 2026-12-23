import { T } from './00b_i18n.js';
import { Toast } from './07_search.js';
import { EditorTransformLines } from './15b_editorcm.js';

// ====================================================================
// One command table, four surfaces.
// ====================================================================
//
// The toolbar, the menu bar, the ⌘K palette and the phone bottom sheet
// all render from the list below. That is the point: the previous
// editor had two controls because every control was bespoke DOM with
// its own handler, and the cost of a third was three more places to
// wire. Here a command is one row, and adding it to a surface is one
// id in one array.
//
// `key` is a CodeMirror binding string (Mod = Cmd on macOS, Ctrl
// elsewhere), and `shown` is what the cheat-sheet and the menu print.
// They are separate because a binding string is not a label — `Mod-]`
// reads as `Ctrl+]` to a Windows user and `⌘]` to a Mac one, and only
// the browser knows which.
//
// `run(ctx)` is the whole implementation. `ctx` is built by
// 15_editfile.js and is the only thing a command knows about the
// editor: a view, a buffer list, and a handful of verbs. That keeps
// this file free of DOM and testable with a stub ctx.

// ====================================================================
// Whether the async clipboard API is usable here. It needs a secure
// context, and `readText` needs a permission Firefox and Safari treat
// differently — so the Paste button is DISABLED where it cannot work
// rather than present and inert, which is the one outcome a user
// cannot diagnose.
export function EditorClipboardAvailable()
{
  return !!(window.isSecureContext && navigator.clipboard && navigator.clipboard.writeText);
}

// ====================================================================
export function EditorClipboardPasteAvailable()
{
  return EditorClipboardAvailable() && !!navigator.clipboard.readText;
}

// ====================================================================
// Replaces the selection (or the whole buffer when there is none) with
// the result of a line transform.
//
// Acting on the selection when there is one is what makes "sort lines"
// mean "sort the lines I selected" — the alternative, always sorting
// the file, is a command nobody can use on a file with two lists in it.
export function EditorApplyTransform(view, kind)
{
  if (!view) { return; }

  let sel = view.state.selection.main;
  let doc = view.state.doc.toString();

  let from = sel.empty ? 0 : sel.from;
  let to   = sel.empty ? doc.length : sel.to;
  let part = doc.slice(from, to);
  let next = EditorTransformLines(part, kind);

  if (next === part)
  {
    Toast(T('No change'), 1500, 'info');
    return;
  }

  view.dispatch({
    changes: { from: from, to: to, insert: next },
    selection: { anchor: from, head: from + next.length },
  });
  view.focus();
}

// ====================================================================
// Inserts literal text at the cursor, replacing any selection. This is
// what the phone key row calls — a soft keyboard cannot produce `{`,
// and a code editor without one is not an editor.
export function EditorInsertText(view, text)
{
  if (!view) { return; }

  let sel = view.state.selection.main;

  view.dispatch({
    changes: { from: sel.from, to: sel.to, insert: text },
    selection: { anchor: sel.from + text.length },
  });
  view.focus();
}

// ====================================================================
async function EditorCopy(view, cut)
{
  if (!view) { return; }

  let sel  = view.state.selection.main;
  let text = view.state.sliceDoc(sel.from, sel.to);

  if (!text)
  {
    Toast(T('Nothing selected'), 2000, 'error');
    return;
  }

  try
  {
    await navigator.clipboard.writeText(text);
  }
  catch (err)
  {
    Toast(T('Could not use the clipboard') + ': ' + err.message, 5000, 'error');
    return;
  }

  if (cut)
  {
    view.dispatch({ changes: { from: sel.from, to: sel.to, insert: '' } });
  }

  view.focus();
}

// ====================================================================
async function EditorPaste(view)
{
  if (!view) { return; }

  let text;

  try
  {
    text = await navigator.clipboard.readText();
  }
  catch (err)
  {
    // A refusal here is the browser declining a permission the user may
    // not have been asked for. Say so, because the alternative is a
    // button that appears to do nothing.
    Toast(T('Could not read the clipboard') + ': ' + err.message, 5000, 'error');
    return;
  }

  if (text)
  {
    EditorInsertText(view, text);
  }
}

// ====================================================================
// Every command. Order matters only for the palette's initial listing,
// which follows this array.
export function EditorCommands(ctx)
{
  let V = () => ctx.view();
  let canEdit = () => !ctx.isReadOnly();

  // Every `enabled` below runs at overlay-build time, BEFORE the view
  // exists — the toolbar is rendered from this table and the table is
  // what decides whether each button starts greyed out. So each one has
  // to tolerate a null view rather than assuming the editor is up.
  function hasSelection()
  {
    let v = V();
    return !!(v && !v.state.selection.main.empty);
  }

  // A command that cannot run is disabled rather than hidden: a menu
  // whose rows appear and vanish is one the user has to re-read every
  // time, and "why is Redo greyed out" is answerable at a glance.
  function histDepth()
  {
    let v = V();
    return v ? { undo: PFCodeMirror.undoDepth(v.state), redo: PFCodeMirror.redoDepth(v.state) } : { undo: 0, redo: 0 };
  }

  return [
    // --- file -------------------------------------------------------
    { id: 'save', label: 'Save', key: 'Mod-s', shown: 'Ctrl+S', menus: ['file'], run: () => ctx.save(false) },
    { id: 'saveclose', label: 'Save and close', key: 'Mod-Shift-s', shown: 'Ctrl+Shift+S', menus: ['file'], run: () => ctx.save(true) },
    { id: 'revert', label: 'Revert to saved', menus: ['file'], enabled: () => ctx.isDirty(), run: () => ctx.revert() },
    { id: 'download', label: 'Download a copy', menus: ['file'], run: () => ctx.download() },
    { id: 'checkdisk', label: 'Check disk', menus: ['file'], run: () => ctx.checkDisk(true) },
    { id: 'close', label: 'Close', key: 'Escape', shown: 'Esc', menus: ['file'], run: () => ctx.close() },

    // --- edit -------------------------------------------------------
    { id: 'undo', label: 'Undo', key: 'Mod-z', shown: 'Ctrl+Z', menus: ['edit'], enabled: () => histDepth().undo > 0, run: () => PFCodeMirror.undo(V()) },
    { id: 'redo', label: 'Redo', key: 'Mod-y', shown: 'Ctrl+Y', menus: ['edit'], enabled: () => histDepth().redo > 0, run: () => PFCodeMirror.redo(V()) },
    { id: 'cut', label: 'Cut', key: 'Mod-x', shown: 'Ctrl+X', menus: ['edit'], enabled: () => canEdit() && hasSelection(), run: () => EditorCopy(V(), true) },
    { id: 'copy', label: 'Copy', key: 'Mod-c', shown: 'Ctrl+C', menus: ['edit'], enabled: hasSelection, run: () => EditorCopy(V(), false) },
    { id: 'paste', label: 'Paste', key: 'Mod-v', shown: 'Ctrl+V', menus: ['edit'], enabled: () => canEdit() && EditorClipboardPasteAvailable(), run: () => EditorPaste(V()) },
    { id: 'selectall', label: 'Select all', key: 'Mod-a', shown: 'Ctrl+A', menus: ['edit'], run: () => PFCodeMirror.selectAll(V()) },

    { id: 'duplicate', label: 'Duplicate line', key: 'Shift-Mod-d', shown: 'Ctrl+Shift+D', menus: ['edit'], enabled: canEdit, run: () => PFCodeMirror.copyLineDown(V()) },
    { id: 'deleteline', label: 'Delete line', key: 'Mod-Shift-k', shown: 'Ctrl+Shift+K', menus: ['edit'], enabled: canEdit, run: () => PFCodeMirror.deleteLine(V()) },
    { id: 'moveup', label: 'Move line up', key: 'Alt-ArrowUp', shown: 'Alt+↑', menus: ['edit'], enabled: canEdit, run: () => PFCodeMirror.moveLineUp(V()) },
    { id: 'movedown', label: 'Move line down', key: 'Alt-ArrowDown', shown: 'Alt+↓', menus: ['edit'], enabled: canEdit, run: () => PFCodeMirror.moveLineDown(V()) },

    { id: 'comment', label: 'Comment / uncomment', key: 'Mod-/', shown: 'Ctrl+/', menus: ['edit'], enabled: canEdit, run: () => PFCodeMirror.toggleComment(V()) },
    { id: 'indent', label: 'Indent', key: 'Mod-]', shown: 'Ctrl+]', menus: ['edit'], enabled: canEdit, run: () => PFCodeMirror.indentMore(V()) },
    { id: 'outdent', label: 'Outdent', key: 'Mod-[', shown: 'Ctrl+[', menus: ['edit'], enabled: canEdit, run: () => PFCodeMirror.indentLess(V()) },

    { id: 'trim', label: 'Trim trailing whitespace', menus: ['edit'], enabled: canEdit, run: () => { PFCodeMirror.deleteTrailingWhitespace(V()); Toast(T('Trailing whitespace trimmed'), 2000, 'success'); } },
    { id: 'eol', label: 'Line endings: LF', menus: ['edit'], enabled: canEdit, run: () => ctx.setLineEndings('lf') },
    { id: 'eolcrlf', label: 'Line endings: CRLF', menus: ['edit'], enabled: canEdit, run: () => ctx.setLineEndings('crlf') },

    { id: 'sort', label: 'Sort lines', menus: ['edit'], enabled: canEdit, run: () => EditorApplyTransform(V(), 'sort') },
    { id: 'sortdesc', label: 'Sort lines descending', menus: ['edit'], enabled: canEdit, run: () => EditorApplyTransform(V(), 'sortdesc') },
    { id: 'reverse', label: 'Reverse lines', menus: ['edit'], enabled: canEdit, run: () => EditorApplyTransform(V(), 'reverse') },
    { id: 'dedupe', label: 'Remove duplicate lines', menus: ['edit'], enabled: canEdit, run: () => EditorApplyTransform(V(), 'dedupe') },
    { id: 'join', label: 'Join lines', menus: ['edit'], enabled: canEdit, run: () => EditorApplyTransform(V(), 'join') },
    { id: 'upper', label: 'Uppercase', menus: ['edit'], enabled: canEdit, run: () => EditorApplyTransform(V(), 'upper') },
    { id: 'lower', label: 'Lowercase', menus: ['edit'], enabled: canEdit, run: () => EditorApplyTransform(V(), 'lower') },
    { id: 'tabs2spaces', label: 'Tabs to spaces', menus: ['edit'], enabled: canEdit, run: () => EditorApplyTransform(V(), 'tabs2spaces') },
    { id: 'spaces2tabs', label: 'Spaces to tabs', menus: ['edit'], enabled: canEdit, run: () => EditorApplyTransform(V(), 'spaces2tabs') },

    // --- view -------------------------------------------------------
    { id: 'wrap', label: 'Wrap long lines', key: 'Alt-z', shown: 'Alt+Z', menus: ['view'], checked: () => ctx.prefs().wrap, run: () => ctx.setWrap(!ctx.prefs().wrap) },
    { id: 'fontinc', label: 'Larger text', key: 'Mod-=', shown: 'Ctrl++', menus: ['view'], run: () => ctx.setFontSize(ctx.prefs().fontsize + 1) },
    { id: 'fontdec', label: 'Smaller text', key: 'Mod--', shown: 'Ctrl+-', menus: ['view'], run: () => ctx.setFontSize(ctx.prefs().fontsize - 1) },
    { id: 'fontreset', label: 'Reset text size', menus: ['view'], run: () => ctx.setFontSize(14) },
    { id: 'fontmono', label: 'Monospace font', menus: ['view'], checked: () => ctx.prefs().fontfamily === 'mono', run: () => ctx.setFontFamily('mono') },
    { id: 'fontsans', label: 'Sans-serif font', menus: ['view'], checked: () => ctx.prefs().fontfamily === 'sans', run: () => ctx.setFontFamily('sans') },
    { id: 'fontserif', label: 'Serif font', menus: ['view'], checked: () => ctx.prefs().fontfamily === 'serif', run: () => ctx.setFontFamily('serif') },
    { id: 'panel', label: 'Inspector panel', key: 'Mod-i', shown: 'Ctrl+I', menus: ['view'], checked: () => ctx.prefs().panel, run: () => ctx.setPanel(!ctx.prefs().panel) },
    { id: 'readonly', label: 'Read-only', menus: ['view'], checked: () => ctx.prefs().readonly, run: () => ctx.setReadOnly(!ctx.prefs().readonly) },
    { id: 'zen', label: 'Distraction-free', menus: ['view'], run: () => ctx.toggleZen() },

    // --- find -------------------------------------------------------
    { id: 'find', label: 'Find', key: 'Mod-f', shown: 'Ctrl+F', menus: ['find'], run: () => PFCodeMirror.openSearchPanel(V()) },
    { id: 'findnext', label: 'Find next', key: 'Mod-g', shown: 'Ctrl+G', menus: ['find'], run: () => PFCodeMirror.findNext(V()) },
    { id: 'findprev', label: 'Find previous', key: 'Shift-Mod-g', shown: 'Ctrl+Shift+G', menus: ['find'], run: () => PFCodeMirror.findPrevious(V()) },
    { id: 'replaceall', label: 'Replace all', key: 'Mod-Alt-Enter', shown: 'Ctrl+Alt+Enter', menus: ['find'], run: () => PFCodeMirror.replaceAll(V()) },
    { id: 'gotoline', label: 'Go to line…', key: 'Mod-l', shown: 'Ctrl+L', menus: ['find'], run: () => ctx.goToLine() },
    { id: 'foldall', label: 'Fold all', menus: ['view'], run: () => PFCodeMirror.foldAll(V()) },
    { id: 'unfoldall', label: 'Unfold all', menus: ['view'], run: () => PFCodeMirror.unfoldAll(V()) },

    // --- help -------------------------------------------------------
    { id: 'shortcuts', label: 'Keyboard shortcuts', key: 'Shift-/', shown: '?', menus: ['help'], run: () => ctx.showCheatSheet() },
    { id: 'openviewer', label: 'Open in the read-only viewer', menus: ['help'], run: () => ctx.openViewer() },
  ];
}

// ====================================================================
export function EditorCommandById(ctx, id)
{
  for (let c of EditorCommands(ctx))
  {
    if (c.id === id) { return c; }
  }

  return null;
}

// ====================================================================
// Commands bound at the DOCUMENT level rather than on the view.
//
// Two reasons, and neither is cosmetic. Save must work while focus is
// anywhere in the overlay — including a panel button — and Escape is
// already owned by 99_main.js's overlay handler, which routes it
// through the dirty check. Binding either on the view would give one
// keystroke two handlers, and the second one would run after the first
// had already torn the overlay down.
var EDITOR_DOC_KEYS = { save: 1, saveclose: 1, close: 1 };

// ====================================================================
// Toolbar icons. Text where a glyph would be ambiguous, a glyph where
// the word is longer than the button.
var EDITOR_ICONS = {
  undo: '↶', redo: '↷', cut: '✂', copy: '⧉', paste: '📋',
  duplicate: '⧉⁺', deleteline: '⌫', find: '🔍', gotoline: '↦',
  comment: '//', indent: '⇥', outdent: '⇤', trim: '⌦',
  fontdec: 'A−', fontinc: 'A+', wrap: '↩', panel: '▤',
};

// ====================================================================
export function EditorCommandIcon(id)
{
  return EDITOR_ICONS[id] || '';
}

// ====================================================================
// The toolbar, as rendered rows. `disabled` is resolved here so the
// markup builder stays a pure string function.
export function EditorToolbarItems(ctx)
{
  let out = [];

  for (let id of EditorToolbarLayout())
  {
    if (id === '|')
    {
      if (out.length && !out[out.length - 1].sep) { out.push({ sep: 1 }); }
      continue;
    }

    let cmd = EditorCommandById(ctx, id);

    if (!cmd) { continue; }

    out.push({
      id:       cmd.id,
      label:    cmd.label,
      icon:     EditorCommandIcon(cmd.id),
      disabled: cmd.enabled ? !cmd.enabled() : false,
    });
  }

  while (out.length && out[out.length - 1].sep) { out.pop(); }

  return out;
}

// ====================================================================
// The phone sheet, same expansion.
export function EditorSheetItems(ctx)
{
  let out = [];

  for (let id of EditorSheetLayout())
  {
    if (id === '|') { continue; }

    let cmd = EditorCommandById(ctx, id);

    if (!cmd) { continue; }

    out.push({ id: cmd.id, label: cmd.label, key: cmd.shown || '' });
  }

  return out;
}

// ====================================================================
// The palette's rows: every command, including the ones no menu holds.
export function EditorPaletteItems(ctx, query)
{
  let all = EditorCommands(ctx);
  let out = [];

  for (let c of EditorFilterCommands(all, query))
  {
    out.push({
      id:       c.id,
      label:    c.label,
      key:      c.shown || '',
      disabled: c.enabled ? !c.enabled() : false,
    });
  }

  return out;
}

// ====================================================================
export function EditorCommandKeymap(ctx)
{
  let bindings = [];

  for (let c of EditorCommands(ctx))
  {
    if (!c.key || EDITOR_DOC_KEYS[c.id]) { continue; }

    let id = c.id;

    bindings.push({
      key: c.key,
      run: () =>
      {
        let cmd = EditorCommandById(ctx, id);
        if (!cmd || (cmd.enabled && !cmd.enabled())) { return false; }
        cmd.run();
        return true;
      },
    });
  }

  return PFCodeMirror.Prec.high(PFCodeMirror.keymap.of(bindings));
}

// ====================================================================
// The four surfaces, as data. Each entry is a command id or a separator.

export function EditorToolbarLayout()
{
  return [
    'undo', 'redo', '|',
    'cut', 'copy', 'paste', '|',
    'duplicate', 'deleteline', '|',
    'find', 'gotoline', '|',
    'comment', 'indent', 'outdent', '|',
    'trim', '|',
    'fontdec', 'fontinc', 'wrap', '|',
    'panel',
  ];
}

// ====================================================================
// Design D's sheet — the same commands, minus the ones that need a
// keyboard to be worth having, plus the ones a phone needs most.
export function EditorSheetLayout()
{
  return [
    'save', 'saveclose', '|',
    'undo', 'redo', '|',
    'cut', 'copy', 'paste', '|',
    'find', 'gotoline', '|',
    'wrap', 'fontdec', 'fontinc', '|',
    'panel', 'readonly', '|',
    'shortcuts',
  ];
}

// ====================================================================
export function EditorMenuLayout()
{
  return {
    file: ['save', 'saveclose', '|', 'revert', 'checkdisk', '|', 'download', '|', 'close'],
    edit: ['undo', 'redo', '|', 'cut', 'copy', 'paste', 'selectall', '|',
           'duplicate', 'deleteline', 'moveup', 'movedown', '|',
           'comment', 'indent', 'outdent', '|',
           'trim', 'eol', 'eolcrlf', '|',
           'sort', 'sortdesc', 'reverse', 'dedupe', 'join', 'upper', 'lower', 'tabs2spaces', 'spaces2tabs'],
    view: ['wrap', 'zen', '|', 'fontinc', 'fontdec', 'fontreset', '|',
           'fontmono', 'fontsans', 'fontserif', '|',
           'panel', 'readonly', '|', 'foldall', 'unfoldall'],
    find: ['find', 'findnext', 'findprev', 'replaceall', 'gotoline'],
    help: ['shortcuts', 'openviewer'],
  };
}

// ====================================================================
// Expands an id list into menu rows, dropping commands this editor
// instance cannot offer and resolving checked/enabled at open time.
export function EditorMenuItems(ctx, menuId)
{
  let layout = EditorMenuLayout()[menuId] || [];
  let out    = [];

  for (let id of layout)
  {
    if (id === '|')
    {
      if (out.length && !out[out.length - 1].sep) { out.push({ sep: 1 }); }
      continue;
    }

    let cmd = EditorCommandById(ctx, id);

    if (!cmd) { continue; }

    out.push({
      id:       cmd.id,
      label:    cmd.label,
      key:      cmd.shown || '',
      checked:  cmd.checked ? !!cmd.checked() : false,
      disabled: cmd.enabled ? !cmd.enabled() : false,
    });
  }

  while (out.length && out[out.length - 1].sep) { out.pop(); }

  return out;
}

// ====================================================================
// The cheat-sheet: every command that has a binding, which is the only
// honest answer to "what can this thing do".
export function EditorCheatSheetRows()
{
  let stub = { view: () => null, isReadOnly: () => false, prefs: () => ({}) };
  let out  = [];

  for (let c of EditorCommands(stub))
  {
    if (c.key && c.shown) { out.push({ key: c.shown, label: c.label }); }
  }

  return out;
}

// ====================================================================
// Fuzzy-ish filtering for the palette: a subsequence match, so "sav"
// finds "Save and close" and "gl" finds "Go to line".
export function EditorFilterCommands(commands, query)
{
  let q = (query || '').trim().toLowerCase();

  if (!q) { return commands.slice(0, 40); }

  let out = [];

  for (let c of commands)
  {
    if (EditorSubsequence(q, c.label.toLowerCase())) { out.push(c); }
  }

  return out.slice(0, 40);
}

// ====================================================================
export function EditorSubsequence(needle, hay)
{
  let i = 0;

  for (let j = 0; j < hay.length && i < needle.length; j++)
  {
    if (hay[j] === needle[i]) { i++; }
  }

  return i === needle.length;
}
