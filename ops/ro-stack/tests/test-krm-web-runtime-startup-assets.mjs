// Every file dashboard.mjs reads at startup (runtimeClosure kind "startup-asset") must ship in krm WEB_ONLY:
// webRuntimeReleaseClass(p) !== null, or be listed below as inherited from the Production predecessor.
// Reads the real repo tree; nothing is written. The mutation loads the policy with the new entry removed, in memory.
import test from 'node:test';
import assert from 'node:assert/strict';
import module from 'node:module';
import path from 'node:path';
import {fileURLToPath, pathToFileURL} from 'node:url';
import {runtimeClosure} from '../manifest-runtime-closure.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const POLICY_URL = pathToFileURL(path.join(ROOT, 'ops/ro-stack/web-runtime-source-policy.mjs')).href;
const FIRST_JOB = 'ops/ro-stack/persistent-agent/first-job.json';
const REGISTRATION = `'${FIRST_JOB}'`;

// Not in the krm release set on purpose; each is unchanged data that the earlier complete manifests put on Production
// and krm WEB_ONLY inherits from the predecessor. A new startup read must be registered, not added here for convenience.
const INHERITED = new Map([
  ['ops/ro-stack/persistent-agent/standard-farm-map-release-registry.json',
    'farm-map release registry: generated data, not edited by Web PRs; Production keeps the copy from the complete manifest (deploy-dashboard-manifest.ps1:78)'],
  ['ops/ro-stack/persistent-agent/world-map-teleport-source.json',
    'world-map teleport catalog: generated data; Production keeps the copy added by amend-failed-web-manifest.mjs'],
  ['ops/ro-stack/web-experience/action-registry.json',
    'web-experience action registry: static data unchanged since the complete manifest that first shipped dashboard.mjs'],
]);

function startupAssets() {
  const closure = runtimeClosure({files: [{path: 'ops/ro-stack/dashboard.mjs'}]}, ROOT, ROOT, true);
  return closure.dependencies.filter(d => d.kind === 'startup-asset').map(d => d.target_path).sort();
}

export function uncoveredStartupAssets(assets, releaseClass) {
  return assets.filter(p => releaseClass(p) === null && !INHERITED.has(p));
}

async function policyWithoutFirstJob() {
  const original = pathToFileURL(path.join(ROOT, 'ops/ro-stack/web-runtime-source-policy.mjs')).href;
  const hooks = module.registerHooks({
    load(url, context, nextLoad) {
      const result = nextLoad(url, context);
      if (url.split('?')[0] !== original) return result;
      const text = String(result.source);
      assert.ok(text.includes(REGISTRATION), 'registration under mutation is present');
      return {...result, source: text.replace(REGISTRATION, "'ops/ro-stack/persistent-agent/__removed__.json'")};
    },
  });
  try { return await import(`${POLICY_URL}?mutant-no-first-job`); } finally { hooks.deregister(); }
}

test('every dashboard startup-asset ships in krm WEB_ONLY or is a listed inheritance', async () => {
  const {webRuntimeReleaseClass} = await import(POLICY_URL);
  const assets = startupAssets();
  assert.ok(assets.includes(FIRST_JOB), 'first-job.json is a startup asset of dashboard.mjs');
  assert.deepEqual(uncoveredStartupAssets(assets, webRuntimeReleaseClass), []);
});

test('inheritance list holds only real startup assets that really are outside the release set', async () => {
  const {webRuntimeReleaseClass} = await import(POLICY_URL);
  const assets = new Set(startupAssets());
  for (const [p, why] of INHERITED) {
    assert.ok(why.length > 20, `${p} needs a reason`);
    assert.ok(assets.has(p), `${p} is no longer a startup asset; drop it from INHERITED`);
    assert.equal(webRuntimeReleaseClass(p), null, `${p} is registered now; drop it from INHERITED`);
  }
});

test('mutation: without the first-job.json registration the check goes red', async () => {
  const mutant = await policyWithoutFirstJob();
  assert.equal(mutant.webRuntimeReleaseClass(FIRST_JOB), null, 'mutant really dropped the registration');
  assert.deepEqual(uncoveredStartupAssets(startupAssets(), mutant.webRuntimeReleaseClass), [FIRST_JOB]);
});
