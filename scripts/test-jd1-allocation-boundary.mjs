// J-D1 / prompt.txt: allocation admission uses session authority, not the world projection.
// Execute real route, admission, queue and writer; only the DB transport is in memory.
import test from 'node:test';
import assert from 'node:assert/strict';
import ts from 'typescript';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { createHash, randomUUID } from 'node:crypto';
import { createSessionCapabilityCache } from '../ops/ro-stack/session-capability-cache.mjs';
import { allocationPayload, createCommandAdmission } from '../ops/ro-stack/command-admission.mjs';
import { createServerAgentStatQueue } from '../ops/ro-stack/persistent-agent/stat-command-queue.mjs';
import { COMMAND_TABLE } from '../ops/ro-stack/command-table.mjs';
import { createCommandGate, commandWriteGrant } from '../ops/ro-stack/command-gate.mjs';
import { enqueueCommand } from '../ops/ro-stack/command-queue-writer.mjs';
import { buildCommandView, createCommandResultPush } from '../ops/ro-stack/command-result-push.mjs';
import { activeRequestIntent } from '../ops/ro-stack/command-request-intent.mjs';
import { databaseQueueFull } from '../ops/ro-stack/dashboard-query-monitor.mjs';
import { VOICE_ACTION } from '../ops/ro-stack/dashboard/voice-message-contract.mjs';

const dashboardUrl = new URL('../ops/ro-stack/dashboard.mjs', import.meta.url);
const mutant = process.env.JD1_ALLOCATION_MUTANT;
const hooks = registerHooks({ load(url, context, nextLoad) {
  if (url !== `${dashboardUrl.href}?jd1-allocation-source`) return nextLoad(url, context);
  let source = readFileSync(dashboardUrl, 'utf8');
  const replace = (before, after) => {
    assert.equal(source.split(before).length, 2, 'mutation must match exactly one product site');
    source = source.replace(before, after);
  };
  if (mutant === 'revision-gate') {
    replace('const stateRevision = !allocation && body.expectedRevision === STATE_REVISION;',
      'const stateRevision = body.expectedRevision === STATE_REVISION;');
    replace('const expectedRevision = allocation ? 0 : stateRevision ? Number(mirror?.f?.rev) : Number(body.expectedRevision);',
      'const expectedRevision = stateRevision ? Number(mirror?.f?.rev) : Number(body.expectedRevision);');
  } else if (mutant === 'capability-removed') {
    const start = source.indexOf('  if (allocation) {\n    const capability = sessionCapabilities.read(account);');
    assert.notEqual(start, -1, 'allocation capability site exists');
    const end = source.indexOf('\n  // Native allocation uses domain admission;', start);
    assert.notEqual(end, -1, 'allocation capability site ends');
    replace(source.slice(start, end), '');
  } else assert.equal(mutant, undefined, 'known mutation required');
  return { shortCircuit: true, format: 'module', source: `export default ${JSON.stringify(source)};` };
} });
const { default: text } = await import(`${dashboardUrl.href}?jd1-allocation-source`);
test.after(() => hooks.deregister());
const ast = ts.createSourceFile('dashboard.mjs', text, ts.ScriptTarget.Latest, true, ts.ScriptKind.JS);
const declaration = name => ast.statements.find(node => ts.isFunctionDeclaration(node) && node.name?.text === name)?.getText(ast)
  ?? ast.statements.find(node => ts.isVariableStatement(node) && node.declarationList.declarations.some(d => d.name.getText(ast) === name))?.getText(ast)
  ?? assert.fail(`missing declaration: ${name}`);
function route(path) {
  let found;
  function visit(node) {
    if (ts.isIfStatement(node) && node.expression.getText(ast).includes(`url.pathname === '${path}'`)) found = node.getText(ast);
    if (!found) ts.forEachChild(node, visit);
  }
  visit(ast);
  return found ?? assert.fail(`missing route: ${path}`);
}
const account = { accountId: 3, characterId: 7 };
export async function fixture({ mirror = null, healthy = true, revokeAtQueue = false } = {}) {
  const statements = [], rows = [], caps = createSessionCapabilityCache({ load: async a => ({
    controlOwner: a.accountId === account.accountId ? 'SERVER_AGENT' : null,
    ownershipState: a.accountId === account.accountId ? 'SERVER_AGENT' : null,
    resident: false, rolloutAllowed: false,
  }) });
  await caps.connect(account);
  class HttpError extends Error {
    constructor(statusCode, message, _retry, publicCode, admission) { super(message); Object.assign(this, { statusCode, publicCode, admission }); }
  }
  const broker = { relay: { healthy }, live: { mirror: () => mirror }, settings: {},
    expectWake() {}, clearWake() {}, publish() {} };
  const sql = async statement => {
    statements.push(statement);
    assert.match(statement, /^INSERT IGNORE INTO persistent_agent_command /, 'no world or result read in admission');
    const values = /VALUES \('([^']+)',(\d+),'([^']+)','((?:[^']|'')*)','[0-9a-f]+',(\d+),'QUEUED'/.exec(statement);
    assert.ok(values, 'real command INSERT required');
    rows.push({ commandId: values[1], charId: Number(values[2]), action: values[3], payload: JSON.parse(values[4].replaceAll("''", "'")), revision: Number(values[5]) });
    return `1\t${rows.length}`;
  };
  const push = createCommandResultPush({ sql, broker });
  const context = vm.createContext({ HttpError, createHash, randomUUID, allocationPayload, createCommandAdmission,
    createServerAgentStatQueue, sessionCapabilities: caps, stateSseBroker: broker, COMMAND_TABLE,
    commandWriteGrant, enqueueCommand, activeRequestIntent, buildCommandView, databaseQueueFull,
    commandResultPush: push, farmOperations: { assertCurrent() {
      if (revokeAtQueue) caps.accept({ type: 'delta', cid: account.characterId,
        f: { owner: 'SERVER_AGENT', own: 'TRANSITION' } });
    } }, SERVER_AGENT_OWNER: 'SERVER_AGENT',
    ownershipActions: new Set(['allocate_stat_point', 'allocate_skill_point']), rolloutGatedActions: new Set(),
    runtimeMode: 'production', worldTree: { ownsAction: () => false }, AUCTION_ACTIONS: {},
    CHAT_ACTIONS: new Set(), EMOTION_ACTIONS: new Set(), VOICE_ACTION, isKafraAction: () => false, isGachaAction: () => false,
    commandIdPattern: /^[0-9a-f-]{36}$/, baseStats: new Set(['str','agi','vit','int','dex','luk']),
    escapeSql: value => String(value).replaceAll("'", "''"), sql, notifyPersistentAgentCommand() {},
    playerWorldMapProjection: {},
  });
  vm.runInContext(['STATE_REVISION', 'queueOwnershipCommand', 'buildAgentCommandInsertSql', 'ownershipCommandReadback',
    'commandControllerStatus', 'queueServerAgentSkillPoint', 'queueServerAgentStatPoint', 'commandAdmission', 'commandRow']
    .map(declaration).join('\n'), context);
  const gate = createCommandGate({ mode: 'enforce' });
  const dispatch = vm.runInContext(`(async (account, request, response, url, requestBody, json) => {
    ${route('/api/status-point')}\n${route('/api/skill-point')}
  })`, context);
  return { rows, statements, caps, async send(path, body, a = account) {
    try {
      return await gate.dispatch({ method: 'POST', path, body }, () => dispatch(a, { method: 'POST' }, {},
        { pathname: path }, async () => body, (_response, status, data) => ({ status, data })));
    } catch (error) { return { status: error.statusCode, data: { error: error.message } }; }
  } };
}

for (const [path, intent] of [['/api/status-point', { stat: 'str' }], ['/api/skill-point', { skillId: 28 }]]) {
  test(`J-D1 ${path}: absent/stale projection cannot veto a session-owned Native allocation`, async () => {
    for (const projection of [null, { epoch: 'old', f: { owner: 'SERVER_AGENT' } }, { epoch: 'old', f: { owner: 'SERVER_AGENT', rev: 1 } }]) {
      const h = await fixture({ mirror: projection, healthy: false });
      const reply = await h.send(path, { ...intent, commandId: randomUUID(), expectedRevision: 999 });
      assert.equal(reply.status, 202, JSON.stringify(reply));
      assert.equal(h.rows.length, 1);
      assert.equal(h.statements.length, 1);
      assert.equal(h.rows[0].revision, 0, 'uncompared audit revision, not a projection fence');
    }
  });
  test(`J-D1 ${path}: healthy mirror cannot authorize another account`, async () => {
    const h = await fixture({ mirror: { epoch: 'current', f: { owner: 'SERVER_AGENT', rev: 999 } }, healthy: true });
    const reply = await h.send(path, { ...intent, commandId: randomUUID(), expectedRevision: 999 }, { accountId: 4, characterId: 7 });
    assert.equal(reply.status, 503);
    assert.equal(h.rows.length, 0);
    assert.equal(h.statements.length, 0);
  });
  test(`J-D1 ${path}: revoked session controller is refused at queue before INSERT`, async () => {
    const h = await fixture({ mirror: { epoch: 'current', f: { owner: 'SERVER_AGENT', rev: 999 } }, healthy: true, revokeAtQueue: true });
    const reply = await h.send(path, { ...intent, commandId: randomUUID(), expectedRevision: 999 });
    assert.equal(reply.status, 409);
    assert.equal(reply.data.error, 'SERVER_AGENT_REQUIRED');
    assert.equal(h.rows.length, 0);
    assert.equal(h.statements.length, 0);
  });
  test(`J-D1 ${path}: another account has no session capability and cannot write`, async () => {
    const h = await fixture({ healthy: false });
    const reply = await h.send(path, { ...intent, commandId: randomUUID() }, { accountId: 4, characterId: 7 });
    assert.ok(reply.status >= 400 && reply.status < 600, JSON.stringify(reply));
    assert.equal(h.rows.length, 0);
    assert.equal(h.statements.length, 0);
  });
}
