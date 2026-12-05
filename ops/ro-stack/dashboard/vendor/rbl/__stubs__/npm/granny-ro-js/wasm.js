// G8L-211 H2 hand shell for the npm package granny-ro-js/wasm, the Granny .gr2 decoder of Legacy's 3D monsters (roBrowserLegacy 00018f7
// package.json:68 "granny-ro-js": "~1.5.0"; imported by Loaders/GR2Loader.js:15 parseAll / ready and Renderer/GR2/GR2ModelRenderer.js:33 poseAt /
// parseAnimated). The package file itself (granny-ro.wasm.esm.js, 1.5.0 as published, scripts/fixtures/granny-ro-js-1.5.0/) sits next to this
// module and is imported the first time Legacy asks for ready(): GR2ModelRenderer acquire() (:419-420) runs only when a 3D monster is attached, so a
// map without one never fetches it. Legacy calls parseAll / parseAnimated / poseAt only after ready() settled (:425 _readyPromise.then; banks and
// poses need type.parsed), so they forward to the loaded module.
// The package's own rule (README "WASM texture decode": "If Granny.ready() is skipped or instantiation fails, decode still runs (pure JS)"): a wasm
// instantiation refused here (the dashboard's CSP has no 'wasm-unsafe-eval') leaves the pure-JS decode. If the file cannot be loaded at all, the
// decode throws, which Legacy's own catch (GR2ModelRenderer.js:446-452) turns into isMissing, and the entity falls back to the Poring sprite
// (Renderer/Entity/EntityView.js:357-384 GR2_FALLBACK_JOB 1002).
// The bundle keeps this import for run time (scripts/gen-odin-rbl-bundle.mjs marks the file external).
let granny = null, loading = null;
export function ready() {
  loading ??= import('./granny-ro.wasm.esm.js').then(module => {
    granny = module;
    return module.ready().catch(error => console.warn('[granny-ro-js] wasm refused, the pure-JS decode is used', error));
  }, error => console.error('[granny-ro-js] the decoder could not be loaded; 3D monsters fall back to the Poring', error));
  return loading;
}
function loaded() {
  if (!granny) throw new Error('granny-ro-js is not loaded');
  return granny;
}
export const parseAll = (...args) => loaded().parseAll(...args);
export const parseAnimated = (...args) => loaded().parseAnimated(...args);
export const poseAt = (...args) => loaded().poseAt(...args);
export default { ready, parseAll, parseAnimated, poseAt };
