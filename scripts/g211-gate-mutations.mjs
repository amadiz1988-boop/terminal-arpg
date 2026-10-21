// Runtime mutations, attributed to real failing node:test assertions (not grep of stdout).
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync, mkdtempSync, rmSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { mutationResult } from './lib/g211-tt/mutation-results.mjs';

const tempRoot = process.argv[2];
assert.ok(tempRoot, 'usage: node --max-old-space-size=2048 scripts/g211-gate-mutations.mjs <scratch-directory>');
const root = new URL('../', import.meta.url);
const gatePath = new URL('ops/ro-stack/command-gate.mjs', root);
const writerPath = new URL('ops/ro-stack/command-queue-writer.mjs', root);
const gate = readFileSync(gatePath, 'utf8'), writer = readFileSync(writerPath, 'utf8');
const cases = [
  ['route-enforce', 'gate', 'if (enforce) return { status: 404, body: { error } };', 'if (false) return { status: 404, body: { error } };', 'GATE_404:'],
  ['body-action', 'gate', "found.kind === 'command' && !row ? 'command_not_registered'", "false ? 'command_not_registered'", 'GATE_ACTION:'],
  ['grant-identity', 'gate', 'const data = grant && grants.get(grant);', 'const data = grant && (grants.get(grant) ?? { action });', 'GATE_WRITE: no ticket'],
  ['action-binding', 'gate', 'data.action !== action', 'false', 'GATE_WRITE: no ticket'],
  ['request-action-set', 'gate', "if (!scope?.active || !scope.actions.has(action)) return refuse(action, scope?.rowId ?? scope?.sourceId);", 'if (false) return refuse(action, scope?.rowId ?? scope?.sourceId);', 'GATE_WRITE: no ticket'],
  ['census-log', 'gate', "scope.mode !== 'enforce'", 'true', 'GATE_LOG_CENSUS:'],
  ['ticket-lifetime', 'gate', '!data.scope.active', 'false', 'GATE_SCOPE:'],
  ['ticket-context', 'gate', 'context.getStore() !== data.scope', 'false', 'GATE_SCOPE:'],
  ['standalone-context', 'gate', '!data.scope && context.getStore()', 'false', 'GATE_SCOPE_STANDALONE:'],
  ['server-request-source', 'gate', "scope.sourceId !== id", 'false', 'GATE_SCOPE:'],
  ['source-registry', 'gate', "if (!registered?.actions.includes(action)) return refuse(action, id);", '', 'GATE_WRITE: no ticket'],
  ['numeric-id', 'gate', "part === ':id' ? '\\\\d+'", "part === ':id' ? '[^/]+'", 'GATE_BOUNDARY:'],
  ['writer-ticket', 'writer', 'assertCommandGrant(grant, row.action);', '', 'GATE_WRITE: no ticket'],
  ['writer-dialect', 'writer', "if (parameterized) assertCommandGrant(grant, 'auction_mail_prune', 'auction.prune');", '', 'GATE_DIALECT:'],
  ['writer-recovery', 'writer', "if (row.recovery) assertCommandGrant(grant, 'recover_quarantined_to_idle', 'admin.rescue');", '', 'GATE_DIALECT:'],
  ['bounded-log', 'gate', 'if (records.length === 64)', 'if (false)', 'GATE_LOG:'],
  ['job-secondary', 'gate', "'job.first': ['start_navigation', 'dialog_select', 'dialog_next', 'dialog_close']", "'job.first': ['start_navigation', 'dialog_select']", 'GATE_FANOUT: real first-job'],
  ['farm-secondary', 'gate', "'hunt.target': ['stop_farm', 'start_farm', 'configure_supply_policy', 'resume_paid_farm_switch', 'world_map_teleport']", "'hunt.target': ['stop_farm', 'start_farm', 'configure_supply_policy', 'resume_paid_farm_switch']", 'GATE_FANOUT: real farm teleport'],
  ['rescue-secondary', 'gate', "'service_storage_deposit', 'world_map_teleport', 'start_farm'", "'service_storage_deposit', 'world_map_teleport'", 'GATE_FANOUT: real farm arrived'],
];
function mutate(text, before, after) {
  assert.equal(text.split(before).length, 2, `mutation seam must occur exactly once: ${before}`);
  return text.replace(before, after);
}
function imports(text, origin, modifiedGate) {
  return text.replace(/from '(\.\.?\/[^']+)'/g, (_all, relative) =>
    `from '${relative.endsWith('/command-gate.mjs') && modifiedGate ? modifiedGate : new URL(relative, origin).href}'`);
}
const dir = mkdtempSync(join(tempRoot, 'g211-gate-mutants-'));
const env = { ...process.env, NODE_OPTIONS: '--max-old-space-size=2048' };
delete env.NODE_TEST_CONTEXT;
const results = [];
try {
  for (const [id, module, before, after, target] of [['control'], ...cases]) {
    const gateFile = join(dir, id + '-gate.mjs'), writerFile = join(dir, id + '-writer.mjs');
    const gateUrl = pathToFileURL(gateFile).href;
    writeFileSync(gateFile, imports(module === 'gate' ? mutate(gate, before, after) : gate, gatePath));
    writeFileSync(writerFile, imports(module === 'writer' ? mutate(writer, before, after) : writer, writerPath, gateUrl));
    const child = spawnSync(process.execPath, ['--max-old-space-size=2048', '--test', '--test-concurrency=1', '--test-timeout=120000',
      '--test-reporter=' + new URL('./lib/g211-tt/mutation-results.mjs', import.meta.url).href,
      fileURLToPath(new URL('scripts/test-g211-tt-gate.mjs', root))], {
      cwd: fileURLToPath(root), encoding: 'utf8', timeout: 120000, maxBuffer: 8 * 1024 * 1024,
      env: { ...env, G211_GATE_MODULE: gateUrl, G211_WRITER_MODULE: pathToFileURL(writerFile).href },
    });
    const result = mutationResult(child, target);
    if (id === 'control') assert.ok(result.green, JSON.stringify({ result, stderr: child.stderr }));
    else results.push({ id, killed: result.killed, matched: result.matched });
    console.log(JSON.stringify({ id, green: result.green, killed: result.killed, matched: result.matched, stderr: child.stderr }));
  }
  const survived = results.filter(result => !result.killed);
  console.log(JSON.stringify({ total: results.length, killed: results.length - survived.length, survived: survived.length }));
  if (survived.length) process.exitCode = 1;
} finally {
  rmSync(dir, { recursive: true, force: true });
}
