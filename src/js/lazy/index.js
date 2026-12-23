// ====================================================================
// The entry point of lazy.js (scripts/build-js.mjs), loaded on demand by
// LoadLazyBundle (00c_lazy.js). Publishing the exports on `pf` replaces
// the core's facade functions with the real ones, which is what
// CallLazy looks up.
import { pf } from '../pf.js';
import * as m11_peers from './11_peers.js';
import * as m12a_convert from './12a_convert.js';
import * as m12b_archive from './12b_archive.js';
import * as m12g_peers_ui from './12g_peers_ui.js';
import * as m12h_diskusage from './12h_diskusage.js';
import * as m12i_settings from './12i_settings.js';
import * as m12k_recyclebin from './12k_recyclebin.js';
import * as m12l_duplicates from './12l_duplicates.js';
import * as m12n_batchrename from './12n_batchrename.js';
import * as m12o_phototags from './12o_phototags.js';
import * as m12p_checksums from './12p_checksums.js';
import * as m12r_auditlog from './12r_auditlog.js';
import * as m12t_passkeys from './12t_passkeys.js';
import * as m12t_versions from './12t_versions.js';
import * as m12u_accounts from './12u_accounts.js';
import * as m12v_archivebrowse from './12v_archivebrowse.js';
import * as m16b_viewmodes_render from './16b_viewmodes_render.js';

Object.assign(pf,
  m11_peers,
  m12a_convert,
  m12b_archive,
  m12g_peers_ui,
  m12h_diskusage,
  m12i_settings,
  m12k_recyclebin,
  m12l_duplicates,
  m12n_batchrename,
  m12o_phototags,
  m12p_checksums,
  m12r_auditlog,
  m12t_passkeys,
  m12t_versions,
  m12u_accounts,
  m12v_archivebrowse,
  m16b_viewmodes_render,
);
