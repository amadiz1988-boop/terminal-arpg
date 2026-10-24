import assert from 'node:assert/strict';
import { performance } from 'node:perf_hooks';

// Exercise the actual page entry and its ESM imports, with only browser/HTTP boundaries replaced.
const scenario = process.argv[2] ?? 'tones';
assert.ok(['tones', 'empty-activity'].includes(scenario));
const activity = { at: 1_700_000_000_000, fromMap: 'prontera', toMap: 'prt_fild08', eventType: 'MONSTER_ATTACK', targetName: '波利' };
const base = { accountId: 100, accountName: 'fixture', classId: 0, jobName: '初學者', baseLevel: 1, jobLevel: 1,
  map: 'prontera', controlOwner: 'SERVER_AGENT', resident: true, freshness: 'LIVE', agentMode: 'PERSISTENT_IDLE',
  activitySourceStatus: 'AVAILABLE', lastMovement: activity, lastCombat: activity };
/** @type {Array<[string, string, Record<string, unknown>]>} */
const cases = [
  ['QUARANTINED', 'tone-bad', { ownershipState: 'QUARANTINED' }],
  ['STALE', 'tone-warn', { freshness: 'STALE' }],
  ['SUPPLY', 'tone-busy', { runtimePhase: 'SUPPLY' }],
  ['FARM', 'tone-ok', { agentMode: 'AUTO_FARM' }],
  ['IDLE', 'tone-idle', {}],
  ['OFFLINE', 'tone-offline', { resident: false, agentMode: '' }],
];
const characters = scenario === 'tones'
  ? cases.map(([key, , patch], i) => ({ ...base, ...patch, charId: i + 1, name: key }))
  : ['AVAILABLE', 'UNAVAILABLE'].map((activitySourceStatus, i) => ({ ...base, charId: i + 1,
    name: activitySourceStatus, activitySourceStatus, lastMovement: null, lastCombat: null }));

let complete;
const rendered = new Promise(resolve => { complete = resolve; });
class Element {
  style = {};
  classList = { add() {}, remove() {}, contains() { return false; } };
  html = '';
  set innerHTML(value) {
    this.html = value;
    if (value.includes('aria-label="狀態篩選"')) complete(value);
  }
  get innerHTML() { return this.html; }
  addEventListener() {}
  querySelectorAll() { return []; }
}
const elements = new Map();
Object.defineProperty(globalThis, 'document', { value: {
  getElementById(id) {
    if (!elements.has(id)) elements.set(id, new Element());
    return elements.get(id);
  },
  querySelectorAll() { return []; },
  querySelector() { return null; },
} });
globalThis.window = new EventTarget();
globalThis.location = { hash: '#characters' };
/** @type {string[]} */
const calls = [];
globalThis.fetch = async path => {
  assert.ok(typeof path === 'string', 'admin page requests must use string paths');
  calls.push(path);
  const bodies = {
    '/api/admin/server/status': { overallHealth: 'HEALTHY', connectivity: [] },
    '/api/internal/health': { onlinePlayers: 0 },
    '/api/admin/characters': { characters },
  };
  assert.ok(Object.hasOwn(bodies, path), 'unexpected admin request');
  return new Response(JSON.stringify(bodies[path]), { headers: { 'content-type': 'application/json' } });
};
const start = performance.now();
await import('../../../ops/ro-stack/dashboard/admin/server-ops.js');
const html = await rendered;
const elapsedMs = performance.now() - start;
assert.deepEqual(calls.sort((a, b) => a.localeCompare(b)), ['/api/admin/characters', '/api/admin/server/status', '/api/internal/health']);
if (scenario === 'tones') {
  for (const [key, tone] of cases) {
    assert.match(html, new RegExp(`<button class="chip ${tone}" data-status-chip="${key}"[^>]*>[^<]+<b>1</b>`));
    const row = html.match(new RegExp(`<tr[^>]*data-char-row="${cases.findIndex(([name]) => name === key) + 1}">([\\s\\S]*?)</tr>`))?.[1];
    assert.ok(row, `missing character row: ${key}`);
    assert.match(row, new RegExp(`<span class="badge ${tone}"`));
  }
  assert.match(html, /class="chip tone-bad" data-status-chip="ABNORMAL"[^>]*>需處理<b>2<\/b>/);
  assert.match(html, /class="chip" data-status-chip="ALL"[^>]*>全部<b>6<\/b>/);
} else {
  assert.match(html, /<td title="尚無地圖轉移紀錄">尚無地圖轉移紀錄<\/td>/);
  assert.match(html, /<td title="尚無戰鬥紀錄">尚無戰鬥紀錄<\/td>/);
  assert.equal((html.match(/<td title="資料來源異常">資料來源異常<\/td>/g) ?? []).length, 2);
}
console.log(JSON.stringify({ scenario, characters: characters.length, requests: calls.length, elapsedMs, result: 'PASS' }));
