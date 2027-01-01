// ====================================================================
// The entry point of index.js (scripts/build-js.mjs).
//
// Every core module is imported here, in file-name order, and published
// on `pf` (pf.js). Adding a module is adding its line; the build checks
// the list.
//
// Evaluation order is the import graph's, not this list's: a module's
// imports evaluate before it. What load-time code needs is that the
// FOUNDATION evaluates first — pf, state, generated/, 00_globals,
// 00a_actions (RegisterAction), 00b_i18n (T), 00c_lazy, 03_utils and
// 04_dom — and the build fails if a foundation module imports anything
// outside it. A foundation module that must call up the stack at run
// time does so through `pf`. Top-level code anywhere else may only
// rely on the foundation; anything more belongs inside a function.
import { pf } from './pf.js';
import { state } from './state.js';
import * as gen_errorcodes from './generated/errorcodes.js';
import * as gen_formats from './generated/formats.js';
import * as m00_globals from './00_globals.js';
import * as m00a_actions from './00a_actions.js';
import * as m00b_i18n from './00b_i18n.js';
import * as m00c_lazy from './00c_lazy.js';
import * as m01_state from './01_state.js';
import * as m02_theme from './02_theme.js';
import * as m03_utils from './03_utils.js';
import * as m04_dom from './04_dom.js';
import * as m05_api from './05_api.js';
import * as m06_popup from './06_popup.js';
import * as m07_search from './07_search.js';
import * as m08_sort_view from './08_sort_view.js';
import * as m09_slideshow from './09_slideshow.js';
import * as m09a_imageedit from './09a_imageedit.js';
import * as m09b_bookreader from './09b_bookreader.js';
import * as m10_fileops from './10_fileops.js';
import * as m11_streamtask from './11_streamtask.js';
import * as m11a_progress from './11a_progress.js';
import * as m12c_fileops_ui from './12c_fileops_ui.js';
import * as m12d_favorites from './12d_favorites.js';
import * as m12e_openwith from './12e_openwith.js';
import * as m12f_newitems from './12f_newitems.js';
import * as m12j_sharing from './12j_sharing.js';
import * as m12m_jobs from './12m_jobs.js';
import * as m12q_pwa from './12q_pwa.js';
import * as m12s_combine from './12s_combine.js';
import * as m12t_passkeys from './12t_passkeys.js';
import * as m13_hotkeys_upload from './13_hotkeys_upload.js';
import * as m14_drag_menus from './14_drag_menus.js';
import * as m14a_icons from './14a_icons.js';
import * as m14b_sidebar from './14b_sidebar.js';
import * as m14c_menusearch from './14c_menusearch.js';
import * as m14d_filepanel from './14d_filepanel.js';
import * as m14e_toolbar from './14e_toolbar.js';
import * as m15_editfile from './15_editfile.js';
import * as m15_render from './15_render.js';
import * as m15a_codeviewer from './15a_codeviewer.js';
import * as m15b_editorcm from './15b_editorcm.js';
import * as m15c_editorui from './15c_editorui.js';
import * as m15d_editorcmds from './15d_editorcmds.js';
import * as m16_panes from './16_panes.js';
import * as m16a_viewmodes from './16a_viewmodes.js';
import * as m16c_quota from './16c_quota.js';
import * as m17_undo from './17_undo.js';
import * as m17a_livewatch from './17a_livewatch.js';
import * as m18_conflicts from './18_conflicts.js';
import * as m99_main from './99_main.js';

Object.assign(pf, { state },
  gen_errorcodes,
  gen_formats,
  m00_globals,
  m00a_actions,
  m00b_i18n,
  m00c_lazy,
  m01_state,
  m02_theme,
  m03_utils,
  m04_dom,
  m05_api,
  m06_popup,
  m07_search,
  m08_sort_view,
  m09_slideshow,
  m09a_imageedit,
  m09b_bookreader,
  m10_fileops,
  m11_streamtask,
  m11a_progress,
  m12c_fileops_ui,
  m12d_favorites,
  m12e_openwith,
  m12f_newitems,
  m12j_sharing,
  m12m_jobs,
  m12q_pwa,
  m12s_combine,
  m12t_passkeys,
  m13_hotkeys_upload,
  m14_drag_menus,
  m14a_icons,
  m14b_sidebar,
  m14c_menusearch,
  m14d_filepanel,
  m14e_toolbar,
  m15_editfile,
  m15_render,
  m15a_codeviewer,
  m15b_editorcm,
  m15c_editorui,
  m15d_editorcmds,
  m16_panes,
  m16a_viewmodes,
  m16c_quota,
  m17_undo,
  m17a_livewatch,
  m18_conflicts,
  m99_main,
);

window.pf = pf;
