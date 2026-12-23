#!/usr/bin/env node
// Bundles CodeMirror 6 into src/codemirror.min.js — a single
// self-contained IIFE exposing window.PFCodeMirror.
//
// The result is checked in, so `shibac build` needs no Node; run
// `npm run build:codemirror` whenever package.json's CodeMirror
// dependencies or this file change, and `npm run verify:codemirror` to
// prove the checked-in bytes still match what this script produces.
//
// It lives in src/ rather than src/js/ on purpose. That directory is
// the index.js bundle, and this file is not part of it: it is served on demand at /_static/codemirror.js
// the first time a text file is opened.
//
// `--check` compares instead of writing, and exits non-zero on a
// mismatch.
import { build } from 'esbuild';
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const target = join(root, 'src/codemirror.min.js');
const check = process.argv.includes('--check');

const entry = `
import { EditorView, keymap, lineNumbers, highlightActiveLine, highlightActiveLineGutter, drawSelection, rectangularSelection, crosshairCursor, highlightSpecialChars, placeholder, scrollPastEnd } from '@codemirror/view';
import { EditorState, Compartment, Prec, StateEffect, StateField } from '@codemirror/state';
import {
  defaultKeymap, history, historyKeymap, indentWithTab,
  undo, redo, undoDepth, redoDepth, selectAll,
  copyLineDown, copyLineUp, deleteLine, moveLineUp, moveLineDown,
  indentMore, indentLess, toggleComment, cursorDocStart, cursorDocEnd,
  deleteTrailingWhitespace, splitLine, insertNewlineAndIndent, insertTab,
} from '@codemirror/commands';
import {
  bracketMatching, indentOnInput, indentUnit, StreamLanguage,
  foldGutter, foldKeymap, foldCode, unfoldCode, foldAll, unfoldAll,
  syntaxHighlighting, defaultHighlightStyle, HighlightStyle, syntaxTree,
} from '@codemirror/language';
import {
  search, searchKeymap, openSearchPanel, closeSearchPanel,
  findNext, findPrevious, replaceNext, replaceAll, gotoLine,
  highlightSelectionMatches, selectNextOccurrence,
  SearchQuery, setSearchQuery, getSearchQuery, searchPanelOpen,
} from '@codemirror/search';
import { closeBrackets, closeBracketsKeymap } from '@codemirror/autocomplete';
import { tags } from '@lezer/highlight';
import { javascript } from '@codemirror/lang-javascript';
import { cpp } from '@codemirror/lang-cpp';
import { rust } from '@codemirror/lang-rust';
import { python } from '@codemirror/lang-python';
import { yaml } from '@codemirror/lang-yaml';
import { json } from '@codemirror/lang-json';
import { markdown } from '@codemirror/lang-markdown';
import { html } from '@codemirror/lang-html';
import { css } from '@codemirror/lang-css';
import { sql } from '@codemirror/lang-sql';
import { php } from '@codemirror/lang-php';
import { ruby } from '@codemirror/legacy-modes/mode/ruby';
import { toml } from '@codemirror/legacy-modes/mode/toml';
import { properties } from '@codemirror/legacy-modes/mode/properties';
import { dockerFile } from '@codemirror/legacy-modes/mode/dockerfile';
import { cmake } from '@codemirror/legacy-modes/mode/cmake';
import { shell } from '@codemirror/legacy-modes/mode/shell';
import { go } from '@codemirror/legacy-modes/mode/go';
import { lua } from '@codemirror/legacy-modes/mode/lua';
import { swift } from '@codemirror/legacy-modes/mode/swift';

const stream = (mode) => StreamLanguage.define(mode);

const LANGMAP = {
  js: javascript(), mjs: javascript(), cjs: javascript(), jsx: javascript({ jsx: true }), ts: javascript({ typescript: true }), tsx: javascript({ typescript: true, jsx: true }),
  c: cpp(), h: cpp(), cpp: cpp(), hpp: cpp(), cc: cpp(), cs: cpp(), java: cpp(), kotlin: cpp(),
  rs: rust(),
  py: python(),
  yaml: yaml(), yml: yaml(),
  json: json(),
  md: markdown(),
  html: html(), htm: html(),
  css: css(),
  sql: sql(),
  php: php(),
  rb: stream(ruby),
  sh: stream(shell), bash: stream(shell), zsh: stream(shell), ps1: stream(properties),
  lua: stream(lua),
  swift: stream(swift),
  go: stream(go),
  xml: html(),
  toml: stream(toml), ini: stream(properties), properties: stream(properties), conf: stream(properties), cfg: stream(properties),
  dockerfile: stream(dockerFile), cmake: stream(cmake),
};

// Anything not in the map falls through to plain text (empty extension set).

const extensionsFor = (ext) => {
  const lang = LANGMAP[(ext || '').toLowerCase()];
  return lang ? [lang] : [];
};

// search() is in the base set, not added on demand: openSearchPanel
// reads the search state field, so a panel opened without it would be a
// panel with nothing behind it. closeBrackets rides along for the same
// reason — the keymap that deletes a bracket pair needs the extension
// that inserted it to have run.
const extensions = [
  lineNumbers(), highlightActiveLine(), highlightActiveLineGutter(), drawSelection(), rectangularSelection(), crosshairCursor(), highlightSpecialChars(), history(), foldGutter(), bracketMatching(), indentOnInput(), closeBrackets(), search(), syntaxHighlighting(defaultHighlightStyle, { fallback: true }), keymap.of([...closeBracketsKeymap, ...defaultKeymap, ...searchKeymap, ...historyKeymap, ...foldKeymap, indentWithTab]),
];

window.PFCodeMirror = {
  EditorView,
  EditorState,
  Compartment,
  Prec,
  StateEffect,
  StateField,
  keymap,
  lineNumbers,
  highlightActiveLine,
  highlightActiveLineGutter,
  highlightSpecialChars,
  drawSelection,
  rectangularSelection,
  crosshairCursor,
  placeholder,
  scrollPastEnd,

  // Editing commands, surfaced as buttons in the editor chrome. Every
  // one of these was already in the bundle's keymaps and reachable only
  // by knowing the key; the toolbar needs to call them directly.
  undo, redo, undoDepth, redoDepth, selectAll,
  copyLineDown, copyLineUp, deleteLine, moveLineUp, moveLineDown,
  indentMore, indentLess, toggleComment, cursorDocStart, cursorDocEnd,
  deleteTrailingWhitespace, splitLine, insertNewlineAndIndent, insertTab,

  bracketMatching, indentUnit,
  foldGutter, foldCode, unfoldCode, foldAll, unfoldAll,

  // The syntax tree, for the outline panel.
  syntaxTree,

  // Highlighting: the app supplies its own style (see 15b_editorcm.js),
  // with defaultHighlightStyle as the fallback for any tag it does
  // not name.
  syntaxHighlighting, HighlightStyle, defaultHighlightStyle,

  // Find and replace (F-…). This is the half that was missing: the
  // checked-in bundle had no search at all, so no amount of frontend
  // work could produce a find bar.
  search, searchKeymap, openSearchPanel, closeSearchPanel,
  findNext, findPrevious, replaceNext, replaceAll, gotoLine,
  highlightSelectionMatches, selectNextOccurrence,
  SearchQuery, setSearchQuery, getSearchQuery, searchPanelOpen,

  closeBrackets, closeBracketsKeymap,

  // Syntax tag names, so the highlight style is written against the
  // same vocabulary the parsers emit rather than against hex codes.
  tags,

  LanguageFor: extensionsFor,
  extensions,
};
`;

const result = await build({
  stdin: {
    contents: entry,
    resolveDir: root,
    sourcefile: 'codemirror-entry.js',
  },
  bundle: true,
  format: 'iife',
  minify: true,
  write: false,
});

const out = result.outputFiles[0].text;
if (!out.includes('PFCodeMirror')) {
  throw new Error('bundle does not contain the PFCodeMirror global');
}

// The licence and the provenance, emitted rather than hand-maintained.
// The checked-in file had neither, so nothing in the repository said
// which CodeMirror this was, who wrote it, or under what terms — and a
// 928 KB minified blob is exactly the file where that matters most.
const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
const deps = Object.keys(pkg.dependencies).sort();

const header = [
  '// CodeMirror 6 — bundled for ShibaFileServer.',
  '//',
  '// Copyright (C) 2018-2025 by Marijn Haverbeke <marijn@haverbeke.berlin>,',
  '// Adrian Heine <mail@adrianheine.de> and others.',
  '// Released under the MIT licence. https://codemirror.net/LICENSE',
  '//',
  '// GENERATED — do not edit. Regenerate with `npm run build:codemirror`',
  '// (scripts/build-codemirror.mjs), which bundles the packages below into',
  '// one IIFE exposing `window.PFCodeMirror`.',
  '//',
  '// Source packages, at the versions package.json declares:',
  ...deps.map((name) => `//   ${name} ${pkg.dependencies[name]}`),
  '//',
  '// Served on demand at /_static/codemirror.js — it is deliberately NOT in',
  '// src/js/, because that directory is the index.js bundle list.',
  '',
  '',
].join('\n');

const contents = header + out;

if (check) {
  let existing = '';

  try {
    existing = readFileSync(target, 'utf8');
  } catch {
    console.error('src/codemirror.min.js is missing — run `npm run build:codemirror`');
    process.exit(1);
  }

  if (existing !== contents) {
    console.error(
      'src/codemirror.min.js does not match what this script produces.\n'
      + 'Run `npm run build:codemirror` and commit the result.',
    );
    process.exit(1);
  }

  console.log(`PFCodeMirror bundle matches (${contents.length} bytes)`);
} else {
  writeFileSync(target, contents);
  console.log(`PFCodeMirror bundle written: ${contents.length} bytes`);
}
