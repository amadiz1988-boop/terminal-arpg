import assert from 'node:assert/strict';
import { readFile,mkdir } from 'node:fs/promises';
import { resolve,join } from 'node:path';
import { executeSpec } from './lib/unified-test/core.mjs';
import { createAdapters } from './lib/unified-test/adapters.mjs';
import { startLocalFixture } from './lib/unified-test/local-fixture.mjs';

const root=resolve('.'),outDir=resolve('.local/unified-test-browser',String(Date.now()));await mkdir(outDir,{recursive:true});
const original=JSON.parse(await readFile('specs/unified-test/tool-browser.test-spec.json','utf8'));
let fixture=await startLocalFixture();
try {
  const environment={kind:'LOCAL_HTTP_FIXTURE',platform:process.platform,browser:'installed Chromium',timezone:'Asia/Taipei'};
  const r=await executeSpec(original,{root,outDir:join(outDir,'positive'),mode:'OBSERVE',environment,createAdapters:base=>createAdapters({root,origin:fixture.origin,environment,identity:base.identity})});
  console.log(JSON.stringify({kind:'TOOL_BROWSER_PROOF',result:r.RESULT,report:r.ARTIFACT,cases:r.CASES.map(c=>({id:c.CASE_ID,result:c.RESULT,first:c.FIRST_BROKEN_TRANSITION,reason:c.FAILURE_CODE}))}));
  assert.equal(r.RESULT,'PASS');assert.equal(r.CASES.length,3);assert.equal(fixture.requests.every(r=>r.method==='GET'),true);
  const generic=JSON.parse(await readFile('specs/unified-test/navigation.test-spec.json','utf8'));
  const navigation=await executeSpec(generic,{root,outDir:join(outDir,'generic-navigation'),mode:'OBSERVE',environment,createAdapters:base=>createAdapters({root,origin:fixture.origin,environment,identity:base.identity})});
  console.log(JSON.stringify({kind:'GENERIC_NAVIGATION_PROOF',result:navigation.RESULT,report:navigation.ARTIFACT,reason:navigation.CASES[0].FAILURE_CODE}));
  assert.equal(navigation.RESULT,'PASS');
}finally{await fixture.close();}
fixture=await startLocalFixture({staleProjection:true});
try {
  const spec=structuredClone(original);spec.PROFILE='SMOKE';spec.TIMEOUTS.actionMs=1500;
  const environment={kind:'LOCAL_HTTP_FIXTURE',injectedDefect:'STALE_PROJECTION'};
  const r=await executeSpec(spec,{root,outDir:join(outDir,'negative'),mode:'OBSERVE',environment,createAdapters:base=>createAdapters({root,origin:fixture.origin,environment,identity:base.identity})});
  console.log(JSON.stringify({kind:'STALE_PROJECTION_DETECTION',result:r.RESULT,first:r.CASES[0].FIRST_BROKEN_TRANSITION,report:r.ARTIFACT}));
  assert.equal(r.RESULT,'FAIL');assert.equal(r.CASES[0].FIRST_BROKEN_TRANSITION,'projection');
}finally{await fixture.close();}
console.log('UNIFIED_BROWSER_SELF_TEST_PASS positive=3 negative=1; gameplay acceptance=NOT_RUN; '+outDir);
