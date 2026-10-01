#!/usr/bin/env node
// Read-only policy diagnostic; no deployment, lease, process or network API.
import {webRuntimeSourceClass, WEB_RUNTIME_SOURCE_CLASSES, WEB_RUNTIME_POLICY_VERSION} from './web-runtime-source-policy.mjs';
const expected = new Map([
  ['ops/ro-stack/dashboard-db.mjs', 'DASHBOARD_WEB_RUNTIME_SUPPORT'],
  ['ops/ro-stack/dashboard/app.js', 'DASHBOARD_WEB_SOURCE'],
  ['ops/ro-stack/random.mjs', null],
  ['ops/ro-stack/foo.js', null],
  ['ops/ro-stack/secrets.json', null],
  ['ops/ro-stack/deploy-dashboard-manifest.ps1', null],
  ['ops/ro-stack/krm-release-data.mjs', null],
]);
const checks = [...expected].map(([path, want]) => ({path, expected:want,
  actual:webRuntimeSourceClass(path), pass:webRuntimeSourceClass(path) === want}));
const failed = checks.find(c => !c.pass);
let history=null;
if(process.argv.includes('--history')) {
  const {historyFixture,SUPPORT,AFTER,G93}=await import('./tests/krm-history-runtime-support-fixture.mjs');
  try {
    const chain=historyFixture().run();
    const pass=chain.last.transaction_id===G93&&chain.files.find(r=>r.path===SUPPORT)?.sha256===AFTER;
    history={result:pass?'PASS':'FAIL',first_broken_layer:pass?null:'WEB_OVERLAY_REPLACEMENT_CHAIN',
      product:chain.last.transaction_id,product_fence:chain.last.fence,formatter_sha256:chain.files.find(r=>r.path===SUPPORT)?.sha256,
      evidence_scope:'SYNTHETIC_HASH_BOUND_HISTORY_METADATA'};
  }catch(error){history={result:'FAIL',first_broken_layer:'WEB_OVERLAY_REPLACEMENT_CHAIN',error:error.message};}
}
console.log(JSON.stringify({
  result: failed || history?.result==='FAIL' ? 'FAIL' : 'PASS',
  first_broken_layer: failed ? 'WEB_ONLY_SOURCE_CLASSIFICATION' : history?.first_broken_layer??null,
  policy_version: WEB_RUNTIME_POLICY_VERSION,
  exact_paths: WEB_RUNTIME_SOURCE_CLASSES.DASHBOARD_WEB_RUNTIME_SUPPORT.paths,
  checks,
  production_touched:false,
  lease_acquired:false,
  evidence_scope:'SOURCE_POLICY_ONLY',
  ...(history?{history}:{}),
}));
if (failed || history?.result==='FAIL') process.exitCode = 1;
