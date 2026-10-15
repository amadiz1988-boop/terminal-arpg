import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {execFileSync} from 'node:child_process';
import {fileURLToPath, pathToFileURL} from 'node:url';

const repo = fileURLToPath(new URL('..', import.meta.url));
const source = fs.readFileSync(path.join(repo, 'ops/ro-stack/dashboard.mjs'), 'utf8');
const gate = source.match(/^const nativeSupplyPolicyCommandEnabled = [^;]+;/m)?.[0];
assert.ok(gate, 'the child exercises the actual Dashboard feature gate');
const policyModule = pathToFileURL(path.join(repo, 'ops/ro-stack/persistent-agent/native-supply-policy.mjs')).href;
const windows = {skip: process.platform !== 'win32'};

function fixture(flag, inherited = '0', exitCode = 0) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'g197-dashboard-launch-'));
  const stack = path.join(root, 'ops/ro-stack');
  fs.mkdirSync(stack, {recursive: true});
  fs.copyFileSync(path.join(repo, 'ops/ro-stack/dashboard-task.ps1'), path.join(stack, 'dashboard-task.ps1'));
  fs.writeFileSync(path.join(stack, 'stack.config.psd1'), `@{ ${flag} }`);
  const output = path.join(root, 'child.json');
  fs.writeFileSync(path.join(stack, 'dashboard.mjs'), `
import fs from 'node:fs';
import {nativeSupplyPolicy} from ${JSON.stringify(policyModule)};
${gate}
const config = {supply: {enabled: true, weightTriggerPercent: 80, inventorySlotTrigger: 95,
 services: {storage: {enabled: true}, sell: {enabled: false}, buy: {enabled: true,
 rules: [{item: '501', minAmount: 10, maxAmount: 100}]}}, itemRules: []}};
const payload = {targetMap: 'gef_fild00', kind: 'farm',
 ...(nativeSupplyPolicyCommandEnabled ? {supplyPolicy: nativeSupplyPolicy(config)} : {})};
fs.writeFileSync(process.env.G197_CHILD_RESULT, JSON.stringify({payload, cwd: process.cwd(),
 flag: process.env.PA_NATIVE_SUPPLY_POLICY_ENABLED, preserved: process.env.G197_PRESERVED}));
process.exit(${exitCode});
`);
  const env = {...process.env, PA_NATIVE_SUPPLY_POLICY_ENABLED: inherited,
    G197_CHILD_RESULT: output, G197_PRESERVED: 'unchanged'};
  return {root, stack, output, env, cleanup() {
    assert.ok(path.resolve(root).startsWith(path.resolve(os.tmpdir()) + path.sep + 'g197-dashboard-launch-'));
    fs.rmSync(root, {recursive: true, force: true});
  }};
}
function launch(f) {
  return execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass',
    '-File', path.join(f.stack, 'dashboard-task.ps1')], {env: f.env, windowsHide: true, timeout: 20000, stdio: 'pipe'});
}

test('direct Node reproduces missing policy; configured task passes the real projected policy', windows, () => {
  const f = fixture('WebNativeSupplyPolicyEnabled = $true');
  try {
    execFileSync(process.execPath, [path.join(f.stack, 'dashboard.mjs')], {env: f.env, windowsHide: true, timeout: 10000});
    assert.equal(JSON.parse(fs.readFileSync(f.output)).payload.supplyPolicy, undefined);
    launch(f);
    const child = JSON.parse(fs.readFileSync(f.output));
    assert.equal(child.flag, '1');
    assert.equal(child.payload.supplyPolicy.enabled, true);
    assert.deepEqual(child.payload.supplyPolicy.buyRules, [{itemId: 501, minAmount: 10, maxAmount: 100}]);
    assert.equal(fs.realpathSync.native(child.cwd).toLowerCase(), fs.realpathSync.native(f.root).toLowerCase());
    assert.equal(child.preserved, 'unchanged');
  } finally { f.cleanup(); }
});
test('explicit false overrides inherited true', windows, () => {
  const f = fixture('WebNativeSupplyPolicyEnabled = $false', '1');
  try { launch(f); assert.equal(JSON.parse(fs.readFileSync(f.output)).flag, '0'); }
  finally { f.cleanup(); }
});
test('missing configuration fails before a child starts', windows, () => {
  const f = fixture('OtherSetting = $true');
  try { assert.throws(() => launch(f), e => e.status !== 0); assert.equal(fs.existsSync(f.output), false); }
  finally { f.cleanup(); }
});
test('the scheduled task receives the child exit status', windows, () => {
  const f = fixture('WebNativeSupplyPolicyEnabled = $true', '0', 23);
  try { assert.throws(() => launch(f), e => e.status === 23); }
  finally { f.cleanup(); }
});
