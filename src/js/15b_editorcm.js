import { StrCmp } from './03_utils.js';
import { LoadUIState, SaveUIState } from './01_state.js';

// ====================================================================
// The CodeMirror half of the text editor, kept apart from the chrome.
//
// Two jobs, and they share nothing but a caller:
//
//   * build and reconfigure the EditorView, and
//   * the pure text logic the editor's panels and transforms need —
//     outline, line diff, line endings, line transforms, per-file view
//     state.
//
// Everything below the compartments is a pure function over strings, so
// it is testable under `node --test` with no DOM at all. That is
// deliberate: an outline extractor or a line diff is exactly the kind
// of code that looks right and is wrong at the edges (CRLF, a trailing
// newline, a one-line file), and it is the half of this feature a
// browser test cannot pin precisely.

// ====================================================================
// Above this, opening the whole file into an EditorView freezes the
// tab: CodeMirror parses and lays out the entire document. The viewer
// established the alternative (read the tail, read-only), so the
// editor offers it rather than pretending.
export var EDITOR_LARGE_BYTES = 5 * 1024 * 1024;

// ====================================================================
export function EditorIsLargeFile(bytes)
{
  return bytes > EDITOR_LARGE_BYTES;
}

// ====================================================================
// Syntax colours, read from CSS custom properties rather than baked in
// here.
//
// This is the fix for the editor being a black rectangle on every light
// theme: the view's colours have to come from the same 39 token sets
// the rest of the app uses. They cannot come from index.css directly —
// CodeMirror's highlighter emits generated class names, so the mapping
// from a syntax tag to a colour has to be built in JavaScript. Reading
// the tokens at view-creation time is what keeps the two in step.
export function EditorSyntaxColors()
{
  // Absent under `node --test`, where these functions are exercised
  // without a DOM — the fallbacks are the default theme's colours.
  let cs = window.getComputedStyle ? window.getComputedStyle(document.documentElement) : null;

  function get(name, fallback)
  {
    let v = cs ? cs.getPropertyValue(name) : '';
    return (v && v.trim()) || fallback;
  }

  return {
    keyword:  get('--cm-keyword',  '#c792ea'),
    string:   get('--cm-string',   '#a5e075'),
    number:   get('--cm-number',   '#f78c6c'),
    operator: get('--cm-operator', '#89ddff'),
    comment:  get('--cm-comment',  '#5b7299'),
    name:     get('--cm-name',     '#e6efff'),
    type:     get('--cm-type',     '#ffcb6b'),
    property: get('--cm-property', '#80cbc4'),
    meta:     get('--cm-meta',     '#8aa3cc'),
  };
}

// ====================================================================
// The style the highlighter actually uses. Every tag the parsers can
// emit is named, so nothing falls through to an unstyled (and therefore
// unreadable-on-a-light-theme) default.
//
// Registered as the MAIN highlighter, NOT as a fallback, and that is
// load-bearing rather than a detail.
//
// `syntaxHighlighting(style, { fallback: true })` puts the style in
// CodeMirror's `fallbackHighlighter` facet, whose combine rule is
// `values.length ? [values[0]] : null` — the FIRST fallback wins and
// the rest are discarded. `PFCodeMirror.extensions` already registers
// `defaultHighlightStyle` as a fallback, and it comes first in the
// extension list, so a fallback-registered style of our own was never
// consulted at all: the editor kept `defaultHighlightStyle`'s hardcoded
// colours, which is the theme blindness this whole change exists to fix.
// It looked correct in the source and did nothing on screen.
//
// As the main highlighter it wins outright, and `defaultHighlightStyle`
// stays in the bundle for any view that does not supply one.
export function EditorHighlightStyle()
{
  let c = EditorSyntaxColors();
  let T = PFCodeMirror.tags;

  return PFCodeMirror.HighlightStyle.define([
    { tag: T.keyword, color: c.keyword },
    { tag: [T.string, T.special(T.string)], color: c.string },
    { tag: [T.number, T.bool, T.null], color: c.number },
    { tag: [T.operator, T.punctuation, T.separator, T.bracket], color: c.operator },
    { tag: [T.comment, T.lineComment, T.blockComment], color: c.comment, fontStyle: 'italic' },
    { tag: [T.typeName, T.className, T.namespace, T.tagName], color: c.type },
    { tag: [T.propertyName, T.attributeName, T.attributeValue], color: c.property },
    { tag: [T.function(T.variableName), T.function(T.propertyName), T.labelName], color: c.type },
    { tag: [T.definition(T.variableName), T.definition(T.propertyName)], color: c.name },
    { tag: [T.meta, T.processingInstruction, T.annotation], color: c.meta },
    { tag: [T.heading, T.strong], color: c.keyword, fontWeight: 'bold' },
    { tag: [T.link, T.url], color: c.operator, textDecoration: 'underline' },
    { tag: T.emphasis, fontStyle: 'italic' },
    { tag: T.strikethrough, textDecoration: 'line-through' },
    { tag: T.invalid, color: '#dc2626' },
  ]);
}

// ====================================================================
// The two settings that cannot be expressed as CSS.
//
// Font size and family are NOT here: they are custom properties on the
// editor shell, so changing them is a style write and CodeMirror
// re-measures on its own. Wrap and read-only are extensions, so they
// need a compartment — and reconfiguring in place rather than rebuilding
// the view is what keeps the undo history and the cursor across a
// toggle. The viewer still rebuilds; that is the bug this avoids.
var gCompartments = null;

function Compartments()
{
  if (!gCompartments)
  {
    gCompartments = {
      wrap:      new PFCodeMirror.Compartment(),
      readonly:  new PFCodeMirror.Compartment(),
      highlight: new PFCodeMirror.Compartment(),
    };
  }

  return gCompartments;
}

// ====================================================================
// The extension set every view and every tab state is built from.
//
// `cfg.extra` is how the editor shell adds its own update listener and
// keymap without this file having to know about either.
function EditorExtensions(cfg)
{
  let c = Compartments();

  return [
    ...PFCodeMirror.extensions,
    PFCodeMirror.LanguageFor(cfg.ext || ''),
    c.wrap.of(cfg.wrap ? PFCodeMirror.EditorView.lineWrapping : []),
    c.readonly.of(cfg.readonly ? PFCodeMirror.EditorView.editable.of(false) : []),
    c.highlight.of(PFCodeMirror.syntaxHighlighting(EditorHighlightStyle())),
    ...(cfg.extra || []),
  ];
}

// ====================================================================
// A new state for another file, carrying the same compartments. One
// EditorView swaps between these (`view.setState`), which is what makes
// tabs cheap and keeps each file's undo history its own.
export function EditorMakeState(cfg)
{
  return PFCodeMirror.EditorState.create({
    doc: cfg.doc,
    extensions: EditorExtensions(cfg),
  });
}

// ====================================================================
export function EditorSetWrap(view, on)
{
  if (!view) { return; }

  view.dispatch({
    effects: Compartments().wrap.reconfigure(
      on ? PFCodeMirror.EditorView.lineWrapping : []
    )
  });
}

// ====================================================================
export function EditorSetReadOnly(view, on)
{
  if (!view) { return; }

  view.dispatch({
    effects: Compartments().readonly.reconfigure(
      on ? PFCodeMirror.EditorView.editable.of(false) : []
    )
  });
}

// ====================================================================
// Re-applies the syntax colours, for when the theme changed under an
// open editor. The style is built from the tokens, so a new theme means
// a new style — and only the compartment has to change.
export function EditorApplyTheme(view)
{
  if (!view) { return; }

  view.dispatch({
    effects: Compartments().highlight.reconfigure(
      PFCodeMirror.syntaxHighlighting(EditorHighlightStyle())
    )
  });
}

// ====================================================================
// Line endings. A file server sees CRLF constantly (anything that
// touched Windows), and an editor that silently rewrites them on save
// is one that produces a whole-file diff for a one-character edit.
export function DetectLineEndings(text)
{
  let crlf = 0;
  let lf   = 0;

  for (let i = 0; i < text.length; i++)
  {
    if (text.charCodeAt(i) === 10)
    {
      if (i > 0 && text.charCodeAt(i - 1) === 13) { crlf++; } else { lf++; }
    }
  }

  if (!crlf && !lf) { return 'none'; }
  if (crlf && lf)   { return 'mixed'; }

  return crlf ? 'crlf' : 'lf';
}

// ====================================================================
export function NormalizeLineEndings(text, eol)
{
  let lf = text.replace(/\r\n/g, '\n');

  return eol === 'crlf' ? lf.replace(/\n/g, '\r\n') : lf;
}

// ====================================================================
// The line transforms the toolbar and the selection bar offer.
//
// Pure: text in, text out. The caller decides whether that text is the
// whole document or the current selection, which is the only part that
// needs a view.
export function EditorTransformLines(text, kind)
{
  let lines = text.split('\n');

  switch (kind)
  {
    case 'sort':        return lines.slice().sort((a, b) => StrCmp(a, b, 1)).join('\n');
    case 'sortdesc':    return lines.slice().sort((a, b) => StrCmp(b, a, 1)).join('\n');
    case 'reverse':     return lines.slice().reverse().join('\n');
    case 'trim':        return lines.map(l => l.replace(/[ \t]+$/, '')).join('\n');
    case 'upper':       return text.toUpperCase();
    case 'lower':       return text.toLowerCase();
    case 'tabs2spaces': return lines.map(l => l.replace(/\t/g, '    ')).join('\n');

    // Whole groups of four, with the remainder left as spaces.
    //
    // It used to be `'\t'.repeat(floor(m.length / 4))`, which turned a
    // two-space indent into NO indent — the conversion silently ate
    // indentation it could not express as a whole tab, which is worse
    // than not converting at all.
    case 'spaces2tabs': return lines.map(l => l.replace(/^ +/, m =>
      '\t'.repeat(Math.floor(m.length / 4)) + ' '.repeat(m.length % 4))).join('\n');

    // Adjacent non-blank lines become one, which is what "join" means
    // when a paragraph was hard-wrapped: blank lines still separate.
    case 'join':        return text.replace(/([^\n])\n(?!\n)/g, '$1 ');

    // Consecutive duplicates collapse; the FIRST is kept, so a sorted
    // list stays sorted.
    case 'dedupe':      return lines.filter((l, i) => i === 0 || l !== lines[i - 1]).join('\n');

    default:            return text;
  }
}

// ====================================================================
// A line-level diff, for the changes panel and the revert preview.
//
// Prefix/suffix trimming, then PATIENCE ANCHORING inside what is left:
// lines occurring exactly once in both versions are matched, the longest
// in-order run of them is kept, and the gaps between those anchors are
// diffed the same way. Positional pairing is the fallback for a region
// with no unique line to anchor on.
//
// Why not the two obvious approaches. A full LCS is O(n·m) and stalls
// the tab on exactly the file where a change list is most useful.
// Prefix/suffix trimming alone is cheap but cannot resync: one edit at
// the top and one at the bottom of a 20 000-line file leave the whole
// file in the middle, so the panel reports 20 000 changes for a two-line
// edit. The anchoring pass costs O(n log n) and turns that back into the
// two entries it actually is.
//
export function LineDiff(oldText, newText)
{
  let a   = DiffSplit(oldText);
  let b   = DiffSplit(newText);
  let out = [];

  DiffRegion(a, 0, a.length, b, 0, b.length, out);

  return out;
}

// ====================================================================
// An empty document is ZERO lines, not one empty one.
//
// `''.split('\n')` is `['']`, which makes emptying a file read as "line 1
// was modified, lines 2–3 deleted" rather than "all three lines were
// deleted". The distinction is only about how the change list reads, and
// the second is what a reader expects.
function DiffSplit(text)
{
  return text === '' ? [] : text.split('\n');
}

// ====================================================================
// Below this many lines on either side, positional pairing is exact
// enough and cheaper than hunting for anchors. It also bounds the
// recursion: every anchor search is on a region at least this big.
var DIFF_ANCHOR_MIN = 16;

// ====================================================================
function DiffRegion(a, a0, a1, b, b0, b1, out)
{
  // The common prefix and suffix are identical by definition, so they
  // are never reported.
  while (a0 < a1 && b0 < b1 && a[a0] === b[b0]) { a0++; b0++; }
  while (a1 > a0 && b1 > b0 && a[a1 - 1] === b[b1 - 1]) { a1--; b1--; }

  if (a0 === a1 && b0 === b1) { return; }

  if (a1 - a0 >= DIFF_ANCHOR_MIN && b1 - b0 >= DIFF_ANCHOR_MIN)
  {
    let anchors = PatienceAnchors(a, a0, a1, b, b0, b1);

    if (anchors.length)
    {
      let pa = a0;
      let pb = b0;

      for (let an of anchors)
      {
        DiffRegion(a, pa, an.ai, b, pb, an.bi, out);
        pa = an.ai + 1;
        pb = an.bi + 1;
      }

      DiffRegion(a, pa, a1, b, pb, b1, out);
      return;
    }
  }

  DiffPositional(a, a0, a1, b, b0, b1, out);
}

// ====================================================================
// Positional pairing over one region: what is left after the prefix and
// suffix are trimmed, taken pairwise, with any remainder reported as
// pure deletions or pure additions.
function DiffPositional(a, a0, a1, b, b0, b1, out)
{
  let removed = a1 - a0;
  let added   = b1 - b0;
  let paired  = Math.min(removed, added);

  for (let i = 0; i < paired; i++)
  {
    out.push({ kind: '~', line: b0 + i + 1, text: b[b0 + i] });
  }

  // Removals carry the OLD line number and additions the new one: they
  // are the numbers the reader can find the line at, respectively in
  // the saved file and in the buffer in front of them.
  for (let i = paired; i < removed; i++)
  {
    out.push({ kind: '-', line: a0 + i + 1, text: a[a0 + i] });
  }

  for (let i = paired; i < added; i++)
  {
    out.push({ kind: '+', line: b0 + i + 1, text: b[b0 + i] });
  }
}

// ====================================================================
// Lines that occur exactly once on each side, in the order they occur.
//
// "Exactly once" is the whole trick: a line appearing twice is not
// evidence of anything, because anchoring on the wrong copy invents a
// large change between two small ones.
function PatienceAnchors(a, a0, a1, b, b0, b1)
{
  let countA = new Map();

  for (let i = a0; i < a1; i++)
  {
    countA.set(a[i], (countA.get(a[i]) || 0) + 1);
  }

  let countB = new Map();

  for (let j = b0; j < b1; j++)
  {
    countB.set(b[j], (countB.get(b[j]) || 0) + 1);
  }

  let indexB = new Map();

  for (let j = b0; j < b1; j++)
  {
    if (countB.get(b[j]) === 1) { indexB.set(b[j], j); }
  }

  let pairs = [];

  for (let i = a0; i < a1; i++)
  {
    let line = a[i];

    if (countA.get(line) !== 1) { continue; }

    let j = indexB.get(line);

    if (j !== undefined) { pairs.push({ ai: i, bi: j }); }
  }

  return LongestIncreasing(pairs);
}

// ====================================================================
// The longest run of `pairs` whose `bi` values increase, by patience
// sorting: O(n log n), and it is what keeps the anchors in document
// order so the recursion walks the file forwards.
function LongestIncreasing(pairs)
{
  let tails = [];
  let prev  = new Array(pairs.length).fill(-1);

  for (let i = 0; i < pairs.length; i++)
  {
    let lo = 0;
    let hi = tails.length;

    while (lo < hi)
    {
      let mid = (lo + hi) >> 1;

      if (pairs[tails[mid]].bi < pairs[i].bi) { lo = mid + 1; } else { hi = mid; }
    }

    prev[i]  = lo > 0 ? tails[lo - 1] : -1;
    tails[lo] = i;
  }

  let out = [];
  let k   = tails.length ? tails[tails.length - 1] : -1;

  while (k >= 0)
  {
    out.push(pairs[k]);
    k = prev[k];
  }

  return out.reverse();
}

// ====================================================================
// An outline, by regex rather than by walking the syntax tree.
//
// The tree is more correct and is available (PFCodeMirror.syntaxTree),
// but the node names that mean "a thing worth listing" differ per
// language — `FunctionDeclaration` in JavaScript, `FunctionItem` in
// Rust, `FunctionDefinition` in Python — so a tree walk needs a table
// per language that drifts silently as languages are added. A regex
// over the declaration keywords is wrong in interesting ways (a match
// inside a string or a comment) and right about the thing that matters:
// it never shows an entry that is not in the file.
export function EditorOutline(text, ext)
{
  let lines = text.split('\n');
  let e     = (ext || '').toLowerCase();
  let mode  = 'code';
  let out   = [];

  if (e === 'md' || e === 'markdown') { mode = 'md'; }
  else if (e === 'json')              { mode = 'json'; }
  else if (['ini', 'toml', 'cfg', 'conf', 'properties', 'env'].indexOf(e) >= 0) { mode = 'ini'; }

  for (let i = 0; i < lines.length && out.length < 400; i++)
  {
    let line = lines[i];
    let m    = null;

    if (mode === 'md')
    {
      m = /^(#{1,6})\s+(.+?)\s*#*\s*$/.exec(line);
      if (m) { out.push({ level: m[1].length, text: m[2], line: i + 1 }); }
    }
    else if (mode === 'json')
    {
      m = /^\s{0,2}"([^"]{1,120})"\s*:/.exec(line);
      if (m) { out.push({ level: 1, text: m[1], line: i + 1 }); }
    }
    else if (mode === 'ini')
    {
      m = /^\s*\[([^\]]{1,120})\]\s*$/.exec(line) || /^\s*([A-Za-z_][\w.-]{0,60})\s*=/.exec(line);
      if (m) { out.push({ level: 1, text: m[1], line: i + 1 }); }
    }
    else
    {
      m = /^\s*(?:export\s+)?(?:default\s+)?(?:pub(?:\([^)]*\))?\s+)?(?:async\s+)?(?:function|class|interface|struct|impl|enum|trait|def|fn|func|sub|type|namespace|module)\s+([A-Za-z_$][\w$]*)/.exec(line);
      if (m) { out.push({ level: 1, text: m[1], line: i + 1 }); }
    }
  }

  return out;
}

// ====================================================================
// Per-file view state — cursor line, scroll, wrap — remembered by path
// in localStorage under the app's existing `shiba.ui.*` convention.
//
// One record per path, capped, oldest evicted first: a file server can
// serve a hundred thousand paths and a localStorage quota is a real
// limit, not a theoretical one.
var EDITOR_FILE_STATE_MAX = 40;

export function EditorLoadFileStates()
{
  let all = LoadUIState('editor.files', {});

  return (all && typeof all === 'object') ? all : {};
}

// ====================================================================
export function EditorSaveFileState(path, rec)
{
  let all = EditorLoadFileStates();

  all[path] = rec;

  let paths = Object.keys(all);

  if (paths.length > EDITOR_FILE_STATE_MAX)
  {
    paths.sort((x, y) => ((all[x] && all[x].at) || 0) - ((all[y] && all[y].at) || 0));

    for (let i = 0; i < paths.length - EDITOR_FILE_STATE_MAX; i++)
    {
      delete all[paths[i]];
    }
  }

  SaveUIState('editor.files', all);
}

// ====================================================================
// The preferences that are the user's rather than the file's.
export function EditorLoadPrefs()
{
  let p = LoadUIState('editor.prefs', null);

  return {
    fontsize:   (p && p.fontsize)   || 14,
    fontfamily: (p && p.fontfamily) || 'mono',
    wrap:       (p && p.wrap) ? 1 : 0,
    panel:      (p && p.panel) ? 1 : 0,
    readonly:   (p && p.readonly) ? 1 : 0,
  };
}

// ====================================================================
export function EditorSavePrefs(prefs)
{
  SaveUIState('editor.prefs', prefs);
}
