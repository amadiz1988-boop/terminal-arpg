import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const app = readFileSync(new URL('../ops/ro-stack/dashboard/app.js', import.meta.url), 'utf8');
const statLib = readFileSync(new URL('../ops/ro-stack/dashboard/stat-allocation.js', import.meta.url), 'utf8');
function extract(name) {
  const match = app.match(new RegExp(`^(?:async )?function ${name}\\([^]*?^}`, 'm'));
  assert.ok(match, name);
  return match[0];
}

// Cap: rAthena player.conf max_parameter=99 for jobs 0..25; unknown jobs fall back to the 130 ceiling; Native decides.
const capContext = vm.createContext({});
vm.runInContext(statLib, capContext);
const cap = (job) => vm.runInContext(`statCapForJob(${JSON.stringify(job)})`, capContext);
assert.equal(cap(0), 99);
assert.equal(cap(7), 99);
assert.equal(cap(25), 99);
assert.equal(cap(4054), 130);
assert.equal(cap(null), 130);
assert.equal(cap(undefined), 130);
assert.equal(cap(''), 130);
console.log('PASS stat cap 99 for non-trans jobs, 130 ceiling for unknown');

// Button disabled at the cap.
const nodes = new Map();
const node = () => ({ dataset: {}, setAttribute() {}, append(...c) { this.children = c; },
  replaceChildren(...c) { this.children = c; } });
const client = vm.createContext({
  $: (id) => { if (!nodes.has(id)) nodes.set(id, node()); return nodes.get(id); },
  document: { createElement: node }, currentCharacterName: '', setCharacterHeader() {},
  reportInvalidCharacterStatPayload: () => true, renderSkillTree() {}, renderJobChange() {},
  finiteNumber: (v) => v !== null && v !== undefined && Number.isFinite(Number(v)),
  statCost: () => 2,
});
vm.runInContext(`${statLib}\n${extract('setCharacter')}`, client);
client.stats = { jobId: 7, str: 98, agi: 99, vit: 100, int: 98, dex: 98, luk: 98, statusPoint: 10 };
vm.runInContext('setCharacter(stats, stats)', client);
const rows = nodes.get('#stats').children;
assert.equal(rows[0].children.at(-1).disabled, false);
assert.equal(rows[1].children.at(-1).disabled, true);
assert.equal(rows[2].children.at(-1).disabled, true);
client.stats = { jobId: 4054, str: 99, agi: 98, vit: 98, int: 98, dex: 98, luk: 98, statusPoint: 10 };
vm.runInContext('setCharacter(stats, stats)', client);
assert.equal(nodes.get('#stats').children[0].children.at(-1).disabled, false, 'unknown job is not capped at 99');
console.log('PASS 99 cap disables increase button only for capped jobs');

// Rapid clicks with stale_revision: every click is eventually applied, none surfaces.
async function queueCase({ staleTimes = 0, staleForever = false, postStale = false, reject = null } = {}) {
  const posts = [], outcomes = [], notices = [];
  let sequence = 0, pendingStale = staleTimes;
  const authority = { jobId: 7, str: 10, agi: 10, vit: 10, int: 10, dex: 10, luk: 10,
    statusPoint: 100, domainRevisions: { stat: 10 } };
  const noop = () => {};
  const context = vm.createContext({
    crypto: { randomUUID: () => `intent-${++sequence}` },
    $: () => ({ set textContent(v) { notices.push(v); } }), statCost: () => 2,
    setCharacter: noop, stopStatHold: noop, beginExperienceTrace: () => ({}),
    markExperienceRequest: noop, markExperienceResponse: noop, markExperienceAuthoritative: noop,
    settleExperienceTrace: noop, setTimeout: (fn) => setImmediate(fn),
    refresh: async () => {},
    api: async (url, options) => {
      if (url === '/api/status-point') {
        const payload = JSON.parse(options.body);
        posts.push(payload);
        if (postStale && (staleForever || pendingStale-- > 0)) {
          const error = new Error('stale_revision');
          error.status = 409;
          throw error;
        }
        return { accepted: true, command: { charId: 1, commandId: payload.commandId, status: 'QUEUED' } };
      }
      const commandId = url.split('/').at(-1);
      const post = posts.find((p) => p.commandId === commandId);
      if (reject) return { command: { status: 'REJECTED', reasonCode: reject } };
      if (!postStale && (staleForever || pendingStale-- > 0))
        return { command: { status: 'REJECTED', reasonCode: 'stale_revision' } };
      authority[post.stat]++;
      authority.statusPoint -= 2;
      authority.domainRevisions.stat++;
      return { command: { status: 'CONFIRMED', resultingRevision: authority.domainRevisions.stat } };
    },
    waitForLive: async (predicate) => (predicate(authority) ? structuredClone(authority) : null),
  });
  context.lastState = { character: { charId: 1 }, derived: structuredClone(authority) };
  vm.runInContext(`${statLib}
let statAuthoritativeState = null, statQueueActive = false;
const statCommandQueue = [], statCommandQueueLimit = 30;
${['currentStatDomainState', 'normalizeStatDomainState', 'renderStatQueueProjection', 'sendStatIntent',
    'processStatCommandQueue', 'addStatusPoint'].map(extract).join(String.fromCharCode(10))}`, context);
  const results = await Promise.all(['str', 'agi', 'str']
    .map((stat) => vm.runInContext(`addStatusPoint('${stat}')`, context)));
  outcomes.push(...results);
  return { posts, results, authority, notices };
}

let run = await queueCase();
assert.ok(run.results.every((r) => r.accepted));
assert.equal(run.posts.length, 3);
assert.equal(run.authority.str, 12);
assert.equal(run.authority.agi, 11);

run = await queueCase({ staleTimes: 2 });
assert.ok(run.results.every((r) => r.accepted), 'receipt stale_revision is retried');
assert.equal(run.posts.length, 5, '3 clicks + 2 resends');
assert.equal(new Set(run.posts.map((p) => p.commandId)).size, 5, 'resend uses a fresh commandId');
assert.equal(run.authority.str, 12, 'no click lost');
assert.ok(run.notices.every((t) => !/stale/i.test(String(t))), 'stale_revision never shown');

run = await queueCase({ staleTimes: 2, postStale: true });
assert.ok(run.results.every((r) => r.accepted), 'POST 409 stale_revision is retried');
assert.equal(run.authority.str, 12);

run = await queueCase({ staleForever: true });
assert.equal(run.results[0].accepted, false, 'bounded retry then surfaces a failure');
assert.equal(run.posts.length, 27, '3 intents x (first attempt + retry limit 8)');
assert.ok(run.results.every((r) => r.accepted === false), 'failures are reported, never silent');

run = await queueCase({ reject: 'insufficient_points' });
assert.equal(run.results[0].accepted, false);
assert.equal(run.results[0].reason, 'insufficient_points');
assert.equal(run.posts.length, 3, 'one POST per click, Native rejection is not retried');
console.log('PASS rapid clicks: stale_revision resent invisibly, no click lost, bounded retry');
