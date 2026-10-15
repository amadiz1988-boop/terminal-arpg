// G8L-112: World Tree auction card auto-return flow (auction-entry-flow.mjs).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
const root = new URL('../ops/ro-stack/dashboard/', import.meta.url);
const read = f => fs.readFileSync(new URL(f, root), 'utf8');
const {createAuctionAutoEntry, auctionEntryMessage, AUCTION_ENTRY_MESSAGES} =
  await import('data:text/javascript;base64,' + Buffer.from(read('auction-entry-flow.mjs')).toString('base64'));
const own = (o = {}) => ({charId:20, owner:'SERVER_AGENT', ownershipState:'SERVER_AGENT', agentEnabled:true, agentMode:'PERSISTENT_IDLE', revision:8, ...o});
const ctl = (live = {}, c = {}) => ({charId:20, available:true, controller:'SERVER_AGENT', ownershipState:'SERVER_AGENT', agentEnabled:true, revision:8,
  ...c, liveStatus:{fresh:true, resident:true, revision:8, map:'g8l_hub', phase:'IDLE', ...live}});
// states: list of [ownership, controller] returned by successive reads (last one repeats)
function harness(states, {hubResult = {status:'ARRIVED'}, stopFails = false, timeout = 5000} = {}) {
  const calls = [], posts = [], progress = []; let i = 0, t = 0, hubRuns = 0;
  const current = () => states[Math.min(i, states.length - 1)];
  const flow = createAuctionAutoEntry({identity:() => 20, now:() => t, wait:async ms => { t += ms; i++; }, idleTimeoutMs:timeout,
    progress:text => progress.push(text),
    hubReturn:{run:async id => { hubRuns++; assert.equal(id, 20); i++; return hubResult; }},
    request:async (url, opts) => {
      calls.push(url);
      if (opts?.method === 'POST') { posts.push([url, JSON.parse(opts.body)]); if (stopFails) throw Object.assign(Error('HTTP 500'), {status:500}); return {ok:true}; }
      const [o, c] = current(); return url.endsWith('/ownership') ? {ownership:o} : c;
    }});
  return {flow, calls, posts, progress, get hubRuns() { return hubRuns; }};
}
test('already idle on the World Tree: no travel, no stop, ready at once', async () => {
  const h = harness([[own(), ctl()]]);
  assert.deepEqual(await h.flow.run(20), {status:'READY', moved:false});
  assert.equal(h.hubRuns, 0); assert.equal(h.posts.length, 0);
});
test('idling on a farm map: uses world-tree-return, then waits for g8l_hub IDLE', async () => {
  const h = harness([[own({agentMode:'FARM'}), ctl({map:'prt_fild08', phase:'HUNT'})], [own(), ctl()]]);
  assert.deepEqual(await h.flow.run(20), {status:'READY', moved:true});
  assert.equal(h.hubRuns, 1); assert.equal(h.posts.length, 0, 'travel owns the stop; no plain map teleport here');
  assert.ok(!h.calls.some(u => u.includes('world-map-teleport')));
  assert.ok(h.progress.includes(AUCTION_ENTRY_MESSAGES.RETURNING));
});
test('on the World Tree but not idle: the player stop command once, then ready', async () => {
  const h = harness([[own({agentMode:'SUPPLY'}), ctl({phase:'SUPPLY'})], [own({agentMode:'SUPPLY'}), ctl({phase:'SUPPLY'})], [own(), ctl()]]);
  assert.deepEqual(await h.flow.run(20), {status:'READY', moved:true});
  assert.equal(h.hubRuns, 0);
  assert.deepEqual(h.posts, [['/api/automation', {action:'stop'}]]);
});
test('travel failure keeps the World Tree return reason', async () => {
  const h = harness([[own({agentMode:'FARM'}), ctl({map:'prt_fild08', phase:'HUNT'})]], {hubResult:{status:'FAILED', reason:'WORLD_MAP_TELEPORT_COOLDOWN'}});
  assert.deepEqual(await h.flow.run(20), {status:'FAILED', reason:'WORLD_MAP_TELEPORT_COOLDOWN'});
});
test('travel busy maps to the shared lock message', async () => {
  const h = harness([[own({agentMode:'FARM'}), ctl({map:'prt_fild08'})]], {hubResult:{status:'BUSY'}});
  assert.equal((await h.flow.run(20)).reason, 'WORLD_TREE_TELEPORT_BUSY');
});
test('never reaches IDLE: clear timeout reason', async () => {
  const h = harness([[own(), ctl({phase:'MOVE'})]], {timeout:2000});
  assert.deepEqual(await h.flow.run(20), {status:'FAILED', reason:'AUCTION_ENTRY_IDLE_TIMEOUT'});
});
test('stop command failure is reported', async () => {
  const h = harness([[own({agentMode:'FARM'}), ctl({phase:'HUNT'})]], {stopFails:true});
  assert.equal((await h.flow.run(20)).reason, 'AUCTION_ENTRY_STOP_FAILED');
});
test('character not owned by the server agent fails without travel', async () => {
  const h = harness([[own({owner:'PLAYER'}), ctl({map:'prt_fild08'})]]);
  assert.equal((await h.flow.run(20)).reason, 'AUCTION_ENTRY_OWNER_UNAVAILABLE'); assert.equal(h.hubRuns, 0);
});
test('status read failure and invalid character', async () => {
  const flow = createAuctionAutoEntry({identity:() => 20, hubReturn:{run:async () => ({})}, request:async () => { throw Error('x'); }});
  assert.equal((await flow.run(20)).reason, 'AUCTION_ENTRY_STATUS_UNAVAILABLE');
  assert.equal((await flow.run(0)).reason, 'SERVICE_CHARACTER_UNAVAILABLE');
});
test('every flow reason has player text', () => {
  for (const code of ['AUCTION_ENTRY_IDLE_TIMEOUT', 'AUCTION_ENTRY_STOP_FAILED', 'AUCTION_ENTRY_OWNER_UNAVAILABLE', 'AUCTION_ENTRY_STATUS_UNAVAILABLE', 'AUCTION_ENTRY_CHARACTER_CHANGED'])
    assert.ok(!/[A-Z_]{6,}/.test(auctionEntryMessage(code)), code);
  assert.equal(auctionEntryMessage('WORLD_MAP_BUSY', c => 'fb:' + c), 'fb:WORLD_MAP_BUSY');
});
test('shell wires the card to world-tree-return and never calls the plain map teleport itself', () => {
  const shell = read('auction-shell.mjs'), flow = read('auction-entry-flow.mjs');
  assert.match(shell, /import \{worldTreeReturn, hubReturnMessage\} from '\.\/world-tree-return\.mjs\?v=g197-v4'/);
  assert.match(shell, /hubReturn:worldTreeReturn/);
  for (const src of [shell, flow]) assert.ok(!src.includes("'/api/world-map-teleport'"));
  const html = read('index.html');
  assert.match(html, /src="\/world-tree-return\.mjs\?v=g197-v4"/, 'same module URL so the travel lock is shared');
});
