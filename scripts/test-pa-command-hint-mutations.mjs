// S3 memory-only mutants: an assertion kill is required; instrumentation errors never count.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { freemem } from 'node:os';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const mutants = [
  // G8L-211 PK-N1 (D31-WEB.md): the old 'CMD enters OWNER pending' / 'affected reversed' mutants guarded the drop-on-blocked
  // and fresh-row-only rules this package reverses; these guard the new rules.
  ['blocked CMD dropped again', 'pa-notify-relay.mjs',
    "    if (this.connected && this.socket) return this.send(line);",
    "    if (this.connected && this.socket) { if (this.blocked) { this.metrics.hintsDropped += 1; return false; } return this.send(line); }"],
  ['no-viewer hint not held (back to: Native polls)', 'pa-notify-relay.mjs',
    "    if (this.stopped) return false; // Native's startup sweep reads the row", '    return false;'],
  ['hint-only connection never sends the held lines', 'pa-notify-relay.mjs',
    '    for (const line of this.hintLines.values()) this.send(line);\n', ''],
  ['last viewer leaving loses a backpressured CMD', 'pa-notify-relay.mjs',
    "      if (verb === 'CMD' && (this.hintLines.has", "      if (false && (this.hintLines.has"],
  ['overflow drops rows without a fresh accept', 'pa-notify-relay.mjs',
    '      this.destroySocket(); this.open();', '      this.hintOverflow = false;'],
  ['CMD shares the OWNER pending key', 'pa-notify-relay.mjs',
    "(verb === 'SNAP' || verb === 'CMD' ? verb + ':' : 'OWNER:')", "(verb === 'SNAP' ? 'SNAP:' : 'OWNER:')"],
  ['commandId not validated', 'pa-notify-relay.mjs',
    "typeof commandId === 'string' && HUB_TOKEN.test(commandId) ?", 'commandId ?'],
  ['CMD sent before the INSERT settled', 'dashboard.mjs',
    '  let writeResult;\n  try { writeResult',
    '  let writeResult;\n  notifyPersistentAgentCommand(charId, commandId);\n  try { writeResult'],
  ['resend (affected 0) not hinted', 'dashboard.mjs',
    "  if (affected !== '1') notifyPersistentAgentCommand(charId, commandId);\n  if (!command)", '  if (!command)'],
  ['failed admission read not hinted', 'dashboard.mjs',
    "    if (affected !== '1') notifyPersistentAgentCommand(charId, commandId); // G8L-211 PK-N1: a stored copy may be QUEUED", ''],
  ['409 resend hinted', 'dashboard.mjs',
    '    if (error?.statusCode === 409) {\n      if (!wasWatching)',
    '    notifyPersistentAgentCommand(charId, commandId);\n    if (error?.statusCode === 409) {\n      if (!wasWatching)'],
  ['maybe-stored failure not hinted', 'dashboard.mjs',
    '    notifyPersistentAgentCommand(charId, commandId); // G8L-211 PK-N1: the INSERT settled', '    // G8L-211 PK-N1: the INSERT settled'],
  ['queue-full failure hinted', 'dashboard.mjs',
    '    if (databaseQueueFull(error)) throw error;\n    notifyPersistentAgentCommand(charId, commandId);',
    '    notifyPersistentAgentCommand(charId, commandId);\n    if (databaseQueueFull(error)) throw error;'],
  ['cid omitted', 'dashboard.mjs',
    "expectWake(charId, commandId);\n    notifyPersistentAgentCommand(charId, commandId);",
    "expectWake(charId, commandId);\n    notifyPersistentAgentCommand(undefined, commandId);"],
  ['commandId omitted', 'dashboard.mjs',
    "expectWake(charId, commandId);\n    notifyPersistentAgentCommand(charId, commandId);",
    "expectWake(charId, commandId);\n    notifyPersistentAgentCommand(charId);"],
];
const hook = (file, from, to) => `import fs from 'node:fs';
import {registerHooks,syncBuiltinESMExports} from 'node:module';
const own = path => String(path).replaceAll('\\\\','/').endsWith('/${file}');
const mutate = source => {
  const text = String(source).replaceAll('\\r\\n','\\n'), from = ${JSON.stringify(from)};
  if (text.split(from).length !== 2) throw Error('mutation anchor drift');
  return text.replace(from, () => ${JSON.stringify(to)});
};
const read = fs.readFileSync;
fs.readFileSync = function(path,...args) {
  const value = read.call(this,path,...args);
  if (!own(path)) return value;
  const changed = mutate(value);
  return Buffer.isBuffer(value) ? Buffer.from(changed) : changed;
};
syncBuiltinESMExports();
registerHooks({load(url,context,next) { const result = next(url,context);
  return own(url) ? {...result,source:mutate(result.source)} : result;
}});`;
function run(preload) {
  assert.ok(freemem() >= 4 * 2 ** 30, 'at least 4 GiB free before mutation child');
  const env = { ...process.env };
  delete env.NODE_TEST_CONTEXT;
  return spawnSync(process.execPath, ['--max-old-space-size=1024',
    ...(preload ? ['--import', 'data:text/javascript;base64,' + Buffer.from(preload).toString('base64')] : []),
    '--test', '--test-timeout=30000', 'scripts/test-pa-command-hint.mjs'],
  { cwd: root, env, encoding: 'utf8', timeout: 60000, maxBuffer: 2 * 1024 * 1024, windowsHide: true });
}
test('unmutated S3 behaviors pass', { timeout: 60000 }, () => {
  const result = run();
  assert.ifError(result.error);
  assert.equal(result.status, 0, result.stdout + result.stderr);
});
for (const [name, file, from, to] of mutants) {
  test(`S3 mutant killed: ${name}`, { timeout: 60000 }, () => {
    const result = run(hook(file, from, to)), output = result.stdout + result.stderr;
    assert.ifError(result.error);
    assert.equal(result.signal, null);
    assert.doesNotMatch(output, /SyntaxError|ReferenceError|TypeError|RangeError|mutation anchor|timed out|cancelled [1-9]|out of memory/);
    assert.notEqual(result.status, 0, 'mutant survived: ' + name);
    assert.match(output, /ERR_ASSERTION/);
  });
}
