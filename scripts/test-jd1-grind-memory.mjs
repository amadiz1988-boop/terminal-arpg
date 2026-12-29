// F102 / prompt.txt: real public routes, session entry, config storage, admission and SQL writer.
// Only external auth/Native observation/DB transport are fixtures; no gameplay result is fabricated.
import test from 'node:test';
import assert from 'node:assert/strict';
import ts from 'typescript';
import vm from 'node:vm';
import * as fs from 'node:fs';
import * as fsp from 'node:fs/promises';
import { registerHooks } from 'node:module';
import { createHash, randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { defaultCanonicalConfig, validateCanonicalConfig, canonicalToOpenKorePreview } from '../ops/ro-stack/dashboard/config-schema.mjs';
import { resolveFarmExecutionProfile } from '../ops/ro-stack/dashboard/farm-execution-profile.mjs';
import { configWriteAdmission, m1ConfigExecutionCapabilities } from '../ops/ro-stack/dashboard/config-capabilities.mjs';
import { nativeSupplyPolicy } from '../ops/ro-stack/persistent-agent/native-supply-policy.mjs';
import { createSessionCapabilityCache } from '../ops/ro-stack/session-capability-cache.mjs';
import { createCommandAdmission, allocationPayload, HUNT_FARM_BASE, withoutMap } from '../ops/ro-stack/command-admission.mjs';
import { COMMAND_TABLE } from '../ops/ro-stack/command-table.mjs';
import { createCommandGate, commandWriteGrant } from '../ops/ro-stack/command-gate.mjs';
import { enqueueCommand } from '../ops/ro-stack/command-queue-writer.mjs';
import { createCommandResultPush, buildCommandView } from '../ops/ro-stack/command-result-push.mjs';
import { activeRequestIntent } from '../ops/ro-stack/command-request-intent.mjs';
import { databaseQueueFull } from '../ops/ro-stack/dashboard-query-monitor.mjs';
const nativeSupplyPolicyCommandEnabled = true; // seeded supported Native deployment, not a fabricated command result
import { VOICE_ACTION } from '../ops/ro-stack/dashboard/voice-message-contract.mjs';
import { buildTerminalRoute } from '../ops/ro-stack/persistent-agent/map-route.mjs';
import { createRolloutGate } from '../ops/ro-stack/persistent-agent/rollout-gate.mjs';

const dashboardUrl = new URL('../ops/ro-stack/dashboard.mjs', import.meta.url);
const counters = { phase: 'setup', reads: 0, writes: 0 };
let heldRead = null;
const count = (name, fn) => (...args) => {
  if (counters.phase !== 'setup') {
    if (/^(?:read|open|stat|lstat|access|readdir)/.test(name)) counters.reads++;
    if (/^(?:write|append|rename|mkdir|unlink)/.test(name)) counters.writes++;
  }
  const result = fn(...args);
  if (name === 'readFile' && heldRead?.path === String(args[0])) {
    const hold = heldRead; heldRead = null;
    return Promise.resolve(result).then(async bytes => { hold.captured(); await hold.release; return bytes; });
  }
  return result;
};
// Inject actual filesystem counters before config-storage is loaded. Count both async and sync I/O.
const seam = Symbol.for('jd1.grind.fs');
globalThis[seam] = Object.fromEntries([['node:fs', fs], ['node:fs/promises', fsp]].map(([id, real]) =>
  [id, Object.fromEntries(Object.entries(real).map(([key, value]) => [key, typeof value === 'function' ? count(key, value) : value]))]));
let mutations = 0;
const hooks = registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === 'node:fs' || specifier === 'node:fs/promises')
      return { url: `jd1-fs:${specifier}`, shortCircuit: true };
    return nextResolve(specifier, context);
  },
  load(url, context, nextLoad) {
  if (url.startsWith('jd1-fs:')) {
    const id = url.slice('jd1-fs:'.length), real = globalThis[seam][id];
    return { format: 'module', shortCircuit: true, source: `const api=globalThis[Symbol.for('jd1.grind.fs')][${JSON.stringify(id)}];\n` +
      Object.keys(real).filter(key => key !== 'default').map(key => `export const ${key}=api[${JSON.stringify(key)}];`).join('\n') + '\nexport default api;' };
  }
  // Dashboard has top-level runtime side effects. Load its real declarations/routes into the existing AST/VM seam.
  if (url === `${dashboardUrl.href}?jd1-source`) {
    let source = fs.readFileSync(dashboardUrl, 'utf8');
    if (process.env.JD1_GRIND_MUTANT === 'admission-read') {
      const anchor = 'const requested = { ...base };';
      assert.equal(source.split(anchor).length, 2, 'mutation must match exactly one product site');
      source = source.replace(anchor, `await loadCanonicalConfig({ instancesRoot, accountId: account.accountId, characterId: account.characterId, persistMigration: false });\n  ${anchor}`);
      mutations++;
    }
    return { format: 'module', shortCircuit: true, source: `export default ${JSON.stringify(source)};` };
  }
  return nextLoad(url, context);
} });
const storage = await import('../ops/ro-stack/dashboard/config-storage.mjs');
const { default: source } = await import(`${dashboardUrl.href}?jd1-source`);
if (process.env.JD1_GRIND_MUTANT) assert.equal(mutations, 1, 'registered product mutation was exercised');
const ast = ts.createSourceFile('dashboard.mjs', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.JS);
function declaration(name, optional = false) {
  const node = ast.statements.find(node => ts.isFunctionDeclaration(node) && node.name?.text === name) ??
    ast.statements.find(node => ts.isVariableStatement(node) && node.declarationList.declarations.some(d => d.name.getText(ast) === name));
  if (!node && !optional) assert.fail(`missing declaration ${name}`);
  return node?.getText(ast) ?? '';
}
function route(path, method) {
  let found;
  function visit(node) {
    if (ts.isIfStatement(node) && node.expression.getText(ast).includes(`url.pathname === '${path}'`) &&
      node.expression.getText(ast).includes(`request.method === '${method}'`)) found = node.getText(ast);
    if (!found) ts.forEachChild(node, visit);
  }
  visit(ast);
  return found ?? assert.fail(`missing route ${method} ${path}`);
}
const ACCOUNT = { accountId: 3, characterId: 7 };
class HttpError extends Error {
  constructor(statusCode, message) { super(message); this.statusCode = statusCode; }
}
async function fixture(t, mode = 'canonical') {
  const root = await fsp.mkdtemp(fileURLToPath(new URL('../../f102-fixture-', import.meta.url)));
  t.after(() => fsp.rm(root, { recursive: true, force: true }));
  const config = defaultCanonicalConfig(0);
  config.combat.attack.distance = 7;
  config.combat.attack.maxDistance = 7;
  if (mode === 'canonical') {
    const path = storage.canonicalConfigPath(root, ACCOUNT.accountId, ACCOUNT.characterId);
    await fsp.mkdir(join(path, '..'), { recursive: true });
    await fsp.writeFile(path, JSON.stringify(config));
  } else if (mode === 'legacy') {
    await fsp.mkdir(join(root, 'player_3', 'control'), { recursive: true });
    await fsp.writeFile(join(root, 'player_3', 'control', 'config.txt'), 'attackDistance 2\nattackMaxDistance 2\n');
  }
  const rolloutGate = createRolloutGate({ now: () => 1_000_000, sql: async statement => {
    assert.notEqual(counters.phase, 'admission', 'the existing rollout gate is prepared at entry, not bypassed');
    return /rollout_policy/.test(statement) ? '1\t1\t0\t3\t2026-10-22' : '1';
  } });
  const caps = createSessionCapabilityCache({ load: async account => {
    const rollout = await rolloutGate.read(account.accountId, account.characterId);
    return { controlOwner: 'SERVER_AGENT', ownershipState: 'SERVER_AGENT', rolloutAllowed: rollout.allowed };
  } });
  const rows = [], statements = [];
  const sql = async statement => {
    statements.push(statement);
    assert.match(statement, /^INSERT IGNORE INTO persistent_agent_command /, 'fresh grind admission cannot read DB');
    const values = /VALUES \('([^']+)',(\d+),'([^']+)','((?:[^']|'')*)','[0-9a-f]+',(\d+),'QUEUED'/.exec(statement);
    assert.ok(values, 'real INSERT is required');
    rows.push({ action: values[3], payload: JSON.parse(values[4].replaceAll("''", "'")), revision: Number(values[5]) });
    return `1\t${rows.length}`;
  };
  const broker = { relay: { healthy: false }, live: { mirror: () => null }, settings: {}, expectWake() {}, clearWake() {}, publish() {} };
  const context = vm.createContext({ ...storage, HttpError, instancesRoot: root,
    webAuthSession: { connectAccount: async () => ACCOUNT, sessionAccount: async () => ACCOUNT },
    connectionChatCache: { connect() {} }, connectionObservationCache: { connect() {} },
    discordAccountAuth: { requiresAccessCheck: false }, sessionCapabilities: caps,
    resolveFarmExecutionProfile, nativeSupplyPolicy, nativeSupplyPolicyCommandEnabled, buildTerminalRoute,
    HUNT_FARM_BASE, withoutMap, createCommandAdmission, allocationPayload, createHash, randomUUID, COMMAND_TABLE,
    stateSseBroker: broker, playerWorldMapProjection: { farmRows: new Map([['pay_fild01', {}]]), townRows: new Map() },
    commandWriteGrant, enqueueCommand, activeRequestIntent, buildCommandView, databaseQueueFull,
    commandResultPush: createCommandResultPush({ sql, broker }), farmOperations: { assertCurrent() {} },
    SERVER_AGENT_OWNER: 'SERVER_AGENT', OPENKORE_OWNER: 'OPENKORE', runtimeMode: 'production',
    ownershipActions: new Set(['world_map_teleport']), rolloutGate,
    worldTree: { ownsAction: () => false }, AUCTION_ACTIONS: {}, CHAT_ACTIONS: new Set(), EMOTION_ACTIONS: new Set(), VOICE_ACTION,
    isKafraAction: () => false, isGachaAction: () => false, commandIdPattern: /^[0-9a-f-]{36}$/,
    escapeSql: value => String(value).replaceAll("'", "''"), sql, notifyPersistentAgentCommand() {},
    validateCanonicalConfig, configWriteAdmission, canonicalToOpenKorePreview,
    assertHandlerNativeWaitAllowed() {}, withLegacyHandlerNativeWaitPermit: (_site, _expr, _callee, run) => run(),
    nativeSupplyConfigExecution: async () => ({ editable: true, applied: false, capabilities: m1ConfigExecutionCapabilities(true, true) }),
    readAgentStateRow: async () => null, console, queueActiveFarmAvoidUpdate: async () => null, // not hunting: nothing to apply
  });
  vm.runInContext(['STATE_REVISION', 'rolloutGatedActions', 'sessionAccount', 'buildCanonicalFarmRules', 'nativeSupplyServicePlan', 'nativeDeathSupplyServicePlan',
    'queueOwnershipCommand', 'buildAgentCommandInsertSql', 'ownershipCommandReadback', 'commandControllerStatus',
    'configureSavedNativeSupplyPolicy', 'savePlayerConfig', 'commandAdmission', 'commandRow'].map(name => declaration(name)).join('\n'), context);
  const dispatch = vm.runInContext(`(async (account, request, response, url, requestBody, json) => {
    ${route('/api/grind-target', 'POST')}\n${route('/api/config', 'PUT')}
  })`, context);
  const connect = vm.runInContext('(request => sessionAccount(request, true))', context);
  const gate = createCommandGate({ mode: 'enforce' });
  return { root, config, rows, statements, async connect() { await connect({}); },
    async send(path, method, body, account = ACCOUNT) {
      try { return await gate.dispatch({ method, path, body }, () => dispatch(account, { method }, {}, { pathname: path },
        async () => body, (_response, status, data) => ({ status, data }))); }
      catch (error) { return { status: error.statusCode, data: { error: error.message } }; }
    },
    async grind(expectedDistance) {
      counters.phase = 'admission'; counters.reads = 0; counters.writes = 0;
      const previous = statements.length;
      let response;
      try { response = await this.send('/api/grind-target', 'POST', { mapId: 'pay_fild01', commandId: randomUUID() }); }
      finally { counters.phase = 'setup'; }
      assert.equal(response.status, 202, JSON.stringify(response));
      assert.equal(response.data.command.status, 'QUEUED', 'HTTP acceptance is not a fabricated Native result');
      assert.equal(statements.length - previous, 1, 'one SQL call, one command row');
      const row = rows.at(-1);
      assert.equal(row.action, 'world_map_teleport');
      assert.equal(row.revision, 0);
      assert.equal(row.payload.targetMap, 'pay_fild01');
      assert.equal(row.payload.farmProfile.attackDistance, expectedDistance, 'the accepted intent uses the prepared player setting');
      assert.equal(row.payload.farmProfile.attackMaxDistance, expectedDistance);
      assert.equal(counters.writes, 0, 'admission must not persist config/migration');
      return counters.reads;
    } };
}

test('F102 public grind-target: cold canonical/default/legacy entry and config PUT publish fresh settings without admission fs', { timeout: 15000 }, async t => {
  const admissionReads = [];
  for (const [mode, distance] of [['canonical', 7], ['legacy', 2], ['default', 1]]) {
    const h = await fixture(t, mode);
    counters.phase = 'prepare'; counters.reads = 0;
    try { await h.connect(); } finally { counters.phase = 'setup'; }
    // actual cold session lifecycle, not a test-side prepare call; also proves the fs hook is live
    const coldReads = counters.reads;
    assert.ok(coldReads > 0, `${mode}: cold entry must really load persisted/default/legacy settings`);
    admissionReads.push(await h.grind(distance));
    const current = await storage.loadCanonicalConfig({ instancesRoot: h.root, ...ACCOUNT, persistMigration: false });
    const next = structuredClone(current.config);
    next.combat.attack.distance = 9; next.combat.attack.maxDistance = 9;
    const saved = await h.send('/api/config', 'PUT', { config: next, expectedRevision: current.config.revision });
    assert.equal(saved.status, 200, JSON.stringify(saved));
    assert.equal(saved.data.config.revision, current.config.revision + 1);
    admissionReads.push(await h.grind(9));
    // A rejected stale save must not replace prepared intent.
    const stale = structuredClone(saved.data.config);
    stale.combat.attack.distance = 11; stale.combat.attack.maxDistance = 11;
    assert.equal((await h.send('/api/config', 'PUT', { config: stale, expectedRevision: current.config.revision })).status, 409);
    admissionReads.push(await h.grind(9));
    t.diagnostic(`${mode}: prepare reads=${coldReads}, cold=${distance}, saved=9, stale save refused; admission reads=${admissionReads.slice(-3).join(',')}`);
  }
  assert.deepEqual(admissionReads, Array(9).fill(0), 'F102 admission reads must be zero after cold entry and configuration changes');
});

test('F102 shared canonical save (admin/fixture): committed intent wins over a delayed earlier file read', { timeout: 15000 }, async t => {
  const h = await fixture(t);
  await h.connect();
  const path = storage.canonicalConfigPath(h.root, ACCOUNT.accountId, ACCOUNT.characterId);
  let captured, release;
  const ready = new Promise(resolve => { captured = resolve; });
  const barrier = new Promise(resolve => { release = resolve; });
  t.after(() => { release(); heldRead = null; });
  heldRead = { path, captured, release: barrier };
  const earlierRead = storage.loadCanonicalConfig({ instancesRoot: h.root, ...ACCOUNT, persistMigration: false });
  await ready; // real disk read has old bytes; hold only its completion, no sleep or polling
  const next = structuredClone(h.config);
  next.combat.attack.distance = 13; next.combat.attack.maxDistance = 13;
  await storage.saveCanonicalConfig({ instancesRoot: h.root, ...ACCOUNT, config: next, expectedRevision: 0 });
  release();
  assert.equal((await earlierRead).config.combat.attack.distance, 7, 'controlled earlier observation really is stale');
  assert.equal(await h.grind(13), 0, 'admin rescue/CR fixture use this same durable save, no admission refresh');
  const snapshot = storage.readPreparedCanonicalConfig({ instancesRoot: h.root, ...ACCOUNT });
  snapshot.config.combat.attack.distance = 29;
  assert.equal(await h.grind(13), 0, 'callers cannot mutate the prepared intent through a returned config object');
});

test('F102 failed cold preparation refuses grind from memory; explicit config correction prepares the next press', { timeout: 15000 }, async t => {
  const h = await fixture(t);
  const path = storage.canonicalConfigPath(h.root, ACCOUNT.accountId, ACCOUNT.characterId);
  await fsp.writeFile(path, '{invalid json');
  await h.connect(); // capability is valid, but preparation must not invent a default over corrupt canonical data
  counters.phase = 'admission'; counters.reads = 0; counters.writes = 0;
  let response;
  try { response = await h.send('/api/grind-target', 'POST', { mapId: 'pay_fild01', commandId: randomUUID() }); }
  finally { counters.phase = 'setup'; }
  assert.equal(response.status, 503);
  assert.equal(response.data.error, 'PLAYER_CONFIG_UNAVAILABLE');
  assert.equal(counters.reads, 0);
  assert.equal(counters.writes, 0);
  assert.equal(h.statements.length, 0);
  await fsp.writeFile(path, JSON.stringify(h.config));
  await h.connect(); // explicit session re-entry, not timer/admission fallback
  assert.equal(await h.grind(7), 0);
});

test.after(() => { hooks.deregister(); delete globalThis[seam]; });
