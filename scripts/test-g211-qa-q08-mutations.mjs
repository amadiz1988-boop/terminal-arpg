// Node loader/read hooks mutate in memory only, including production wiring executed by the AST harness.
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {freemem} from 'node:os';
import {fileURLToPath} from 'node:url';
const root = fileURLToPath(new URL('../', import.meta.url));
const specs = [
  ['remove downstream readiness push', 'ops/ro-stack/dashboard.mjs', 'stateSseBroker.publishChatReadiness(event.cid, pushedChatCapabilities);', 'void 0;'],
  ['drop full trigger', 'ops/ro-stack/dashboard.mjs', "['full', 'gone', 'resync', 'social'].includes(event.type)", "['gone', 'resync', 'social'].includes(event.type)"],
  ['drop resident delta trigger', 'ops/ro-stack/dashboard.mjs', "['rev', 'owner', 'own', 'mode', 'resident'].some", "['rev', 'owner', 'own', 'mode'].some"],
  ['drop SSE capabilities', 'ops/ro-stack/state-sse.mjs', 'capabilities: capabilities(viewer)', 'capabilities: {}'],
  ['bypass resident guard', 'ops/ro-stack/dashboard/public-chat-contract.mjs', 'liveStatus?.fresh !== true || liveStatus.resident !== true', 'false'],
  ['bypass enabled guard', 'ops/ro-stack/dashboard/public-chat-contract.mjs', 'stateRow.agentEnabled !== true', 'false'],
  ['bypass owner guard', 'ops/ro-stack/dashboard/public-chat-contract.mjs', "stateRow.controlOwner !== 'SERVER_AGENT'", 'false'],
  ['bypass ownership guard', 'ops/ro-stack/dashboard/public-chat-contract.mjs', "stateRow.ownershipState !== 'SERVER_AGENT'", 'false'],
  ['ignore Native revocation', 'ops/ro-stack/dashboard-push-read-model.mjs', 'pushed?.outbound === false', 'false'],
  ['overwrite newer push with late HTTP', 'ops/ro-stack/dashboard/chat-channels.js', 'if (globalThis.socialCapabilityPushes !== pushesAtStart) return;', 'void 0;'],
  ['clear pushed send feedback', 'ops/ro-stack/dashboard/chat-channels.js', "  if (preserveFeedback && wasReady && chatReady) $('#chatStatus').textContent = previousStatus;", '  void 0;'],
];
const data = text => 'data:text/javascript;base64,' + Buffer.from(text).toString('base64');
const hook = data(`import {registerHooks, syncBuiltinESMExports} from 'node:module';
import fs from 'node:fs';
import {resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
const [,file,from,to] = JSON.parse(process.env.Q08_MUTATION);
const target = resolve(${JSON.stringify(root)}, file);
function patch(source) {
  const text = String(source).replaceAll('\\r\\n', '\\n');
  if (text.split(from).length !== 2) throw new Error('MUTATION_ANCHOR:' + file);
  return text.replace(from,to);
}
const original = fs.readFileSync;
fs.readFileSync = function(path,...args) {
  const source = original.call(this,path,...args);
  const name = path instanceof URL ? fileURLToPath(path) : String(path);
  if (resolve(name) !== target) return source;
  const edited = patch(source);
  return Buffer.isBuffer(source) ? Buffer.from(edited) : edited;
};
syncBuiltinESMExports();
registerHooks({load(url,context,nextLoad) {
  const loaded = nextLoad(url,context);
  return url.startsWith('file:') && resolve(fileURLToPath(url)) === target
    ? {...loaded, source: patch(loaded.source)} : loaded;
}});`);
function run(spec) {
  assert.ok(freemem() >= 4 * 2 ** 30, 'RESOURCE_SHORTAGE before mutation');
  const env = {...process.env, NODE_OPTIONS: '--max-old-space-size=512'};
  delete env.NODE_TEST_CONTEXT;
  if (spec) env.Q08_MUTATION = JSON.stringify(spec);
  const start = Date.now();
  const result = spawnSync(process.execPath, ['--max-old-space-size=512', ...(spec ? ['--import', hook] : []),
    '--test', '--test-timeout=30000', 'scripts/test-g211-qa-q08.mjs'],
  {cwd: root, env, encoding: 'utf8', windowsHide: true, timeout: 60000, maxBuffer: 2 ** 20});
  const output = result.stdout + result.stderr;
  assert.ok(!result.error && !result.signal, output + result.error);
  assert.ok(freemem() >= 3 * 2 ** 30, 'RESOURCE_SHORTAGE after mutation');
  if (!spec) assert.equal(result.status, 0, output);
  else {
    assert.equal(result.status, 1, output);
    assert.match(output, /ERR_ASSERTION|AssertionError/, output);
    assert.doesNotMatch(output, /ReferenceError|SyntaxError|TypeError|MUTATION_ANCHOR|MODULE_NOT_FOUND/, output);
  }
  console.log(`${spec ? 'KILLED ' + spec[0] : 'CONTROL_GREEN'} | ${Date.now() - start} ms`);
}
run();
for (const spec of specs) run(spec);
console.log(`${specs.length} mutants, 0 survivors`);
