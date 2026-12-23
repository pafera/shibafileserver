// ====================================================================
// `pf`: every export of every core module, by name, plus `state`.
// main.js fills it and publishes it as `window.pf`, the one global this
// frontend defines on purpose. Two things read it:
//
// - lazy.js. scripts/build-js.mjs compiles a lazy module's import of a
//   core module into a read of `window.pf`, so the core is not bundled
//   twice, and lazy/index.js adds the lazy exports back onto it, which
//   is how a facade function (00c_lazy.js) finds the real one.
// - The e2e suite and a developer console: `pf.LoadActivePane('/')`,
//   `pf.state.currentpath`.
//
// Top-level names are unique across modules (the build fails on a
// clash), so one flat object is unambiguous.
export const pf = {};
