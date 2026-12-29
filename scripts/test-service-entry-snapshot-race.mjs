// G8L-211: CONFIRMED receipt + pushed live decide entry; an opening-time list cannot undo it.
// Sources: snapshot-race PLAN B1-B8; rAthena storage.cpp:148-151 sends the list after opening;
// agents-connection.md rules 8/11 forbid stale readbacks from replacing a confirmed result.
import test from 'node:test';
import assert from 'node:assert/strict';
import {registerHooks} from 'node:module';
import {spawnSync} from 'node:child_process';
import {ensureFreeMemory} from './lib/resource-wait.mjs';
import {fileURLToPath} from 'node:url';
import {loadDashboardCore} from './lib/load-dashboard-core.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const mutant = process.env.SVC_RACE_MUTANT;
const mutations = {
  'fresh-readback': ['service-entry-session.mjs', "if ((!settled || serviceKind === 'AUCTION') && serviceKind !== 'JOB_CHANGE') {", "if (false && (!settled || serviceKind === 'AUCTION') && serviceKind !== 'JOB_CHANGE') {"],
  'list-consistency': ['service-entry-contract.mjs', '!snapshot?.available', '!snapshot?.consistent || !snapshot.available'],
  'entry-map': ['service-entry-contract.mjs', ' || snapshot.map !== r.targetMap) return false;', ') return false;'],
  'ui-retry': ['service-entry.mjs', "view.retry.hidden = !['ERROR','CHECKING'].includes(state)", "view.retry.hidden = !['ERROR'].includes(state)"],
  'ui-back': ['service-entry.mjs', "view.back.hidden = !['ERROR','CHECKING'].includes(state)", "view.back.hidden = !['ERROR'].includes(state)"],
  'ui-original-id': ['service-entry.mjs', "Boolean(identityFailure) || view.restoring || view.panel.dataset.serviceState==='CHECKING'", 'Boolean(identityFailure)'],
  'ui-error-reopen': ['service-entry.mjs', 'view.restoring=restoring;', 'view.restoring=false;'],
  'ready-entry-handoff': ['service-entry.mjs', 'entry={charId:view.charId,receipt:detail.receipt}', 'entry={charId:view.charId}'],
  'opening-retry-intent': ['service-entry.mjs', ' || view.openingFailed)', ')'],
};
if (mutant) {
  const [file, from, to] = mutations[mutant];
  const target = new URL(`../ops/ro-stack/dashboard/${file}`, import.meta.url).href;
  registerHooks({load(url, context, next) {
    const loaded = next(url, context);
    if (url !== target) return loaded;
    const source = String(loaded.source);
    if (source.split(from).length !== 2) throw Error(`mutation anchor drift: ${mutant}`);
    return {...loaded, source: source.replace(from, to)};
  }});
}
const {ServiceEntrySession} = await import('../ops/ro-stack/dashboard/service-entry-session.mjs');
const stateDelta = {setTimeout, clearTimeout};
loadDashboardCore({files: ['state-delta'], autoRequires: false, context: stateDelta});
const commandId = '123e4567-e89b-42d3-a456-426614174000';
const kinds = ['MERCHANT', 'REFINE', 'KAFRA', 'CARD_SYNTHESIS', 'JOB_CHANGE', 'AUCTION'];
const store = () => {
  const entries = new Map();
  return {getItem: k => entries.get(k) ?? null, setItem: (k, v) => entries.set(k, v), removeItem: k => entries.delete(k)};
};
const deferred = () => { let resolve; const promise = new Promise(r => { resolve = r; }); return {promise, resolve}; };
const servicePath = path => /^\/api\/(?:merchant\?view=state|refine|kafra|card_synthesis|job_change|auction)$/.test(path);
const npcOf = kind => kind === 'AUCTION' ? 'G8L_HubAuction' : kind === 'JOB_CHANGE' ? 'G8L_HubJobChange' : 'FixtureService';
const controller = {charId: 7, available: true, controller: 'SERVER_AGENT', ownershipState: 'SERVER_AGENT', agentEnabled: true,
  revision: 21, liveStatus: {fresh: true, resident: true, revision: 21, map: 'g8l_hub'}};
const liveHere = {map: 'g8l_hub', mode: 'PERSISTENT_IDLE', rev: 21, owner: 'SERVER_AGENT', own: 'SERVER_AGENT', resident: true};
function commandOf(kind, crossMap = false) {
  return {charId: 7, commandId, action: 'service_enter', status: 'CONFIRMED', resultingRevision: 21,
    receipt: {operation: 'SERVICE_ENTER', status: 'CONFIRMED', commandId, serviceKind: kind, npcName: npcOf(kind),
      targetMap: 'g8l_hub', originMap: crossMap ? 'prontera' : 'g8l_hub', entryMode: crossMap ? 'CROSS_MAP' : 'SAME_MAP',
      x: 126, y: 76, travelMode: crossMap ? 'TELEPORT' : 'ALREADY_NEAR', ready: true, resultingRevision: 21,
      ...(kind === 'JOB_CHANGE' ? {jobChange: {policyVersion: 'TEST', available: true, currentJob: 6, baseLevel: 40,
        jobLevel: 40, skillPoint: 0, options: [{nextJob: 12, displayNameZh: '刺客'}], missing: [], reason: 'OK'}} : {})}};
}
function snapshotOf(kind) {
  return {charId: 7, revision: 21, consistent: false, available: true, map: 'g8l_hub',
    shops: [{npcName: npcOf(kind), targetMap: 'g8l_hub'}], services: [{npcName: npcOf(kind), targetMap: 'g8l_hub'}],
    service: {npc: npcOf(kind), map: 'g8l_hub'}};
}
function fixture({kind = 'KAFRA', snapshot = snapshotOf(kind), live = liveHere, restoring = false,
  readError = false, crossMap = false, status = 'CONFIRMED', holdResult = false} = {}) {
  const storage = store(), events = [], requests = [];
  const bus = stateDelta.StateDelta.createCommandBus();
  globalThis.StateDelta = {commands: bus};
  const command = {...commandOf(kind, crossMap), status: status === 'UNKNOWN_CLOSED' ? 'CANCELLED' : status,
    ...(status === 'UNKNOWN_CLOSED' ? {reasonCode: 'AGENT_QUARANTINED_RESULT_UNKNOWN'} : {})};
  const intent = {charId: 7, action: 'service_enter', commandId, expectedRevision: 20, serviceKind: kind, presentation: 'LOCAL'};
  if (restoring) storage.setItem('service-entry-ready-7', JSON.stringify(intent));
  const admitted = deferred(), checking = deferred();
  const deliver = row => { bus.observe(7, 'full', live); bus.deliver({command: row ?? command}); };
  const request = async (path, options) => {
    requests.push({path, options});
    if (path.endsWith('/ownership')) return {ownership: {charId: 7, owner: 'SERVER_AGENT', ownershipState: 'SERVER_AGENT',
      agentEnabled: true, revision: 20, ...(kind === 'JOB_CHANGE' ? {accountId: 3} : {})}};
    if (options?.method === 'POST') {
      if (!holdResult) deliver();
      admitted.resolve();
      return {command: {...command, status: 'QUEUED', receipt: null}};
    }
    if (restoring && path.includes('/commands/')) { deliver(); return {command}; }
    if (servicePath(path)) { if (readError) throw Error('offline'); return snapshot; }
    throw Error(`unexpected read ${path}`);
  };
  const session = new ServiceEntrySession({request, storage, jobStorage: store(), newId: () => commandId,
    update: (state, detail) => { events.push({state, detail}); if (state === 'CHECKING') checking.resolve(); }});
  const enter = (play = async () => 'ended') => session.enter(kind, 7, play, {restore: restoring, controllerHint: controller});
  return {session, enter, events, requests, storage, bus, deliver, admitted, checking,
    reads: () => requests.filter(r => servicePath(r.path)), posts: () => requests.filter(r => r.options?.method === 'POST')};
}

for (const kind of kinds) {
  test(`新進場 ${kind}: CONFIRMED 不被晚到舊快照否決且閘門零 GET`, {timeout: 10000}, async () => {
    const f = fixture({kind, snapshot: {...snapshotOf(kind), map: 'prontera', revision: 20}});
    assert.equal(await f.enter(), true);
    assert.equal(f.session.state, 'READY');
    assert.equal(f.events.some(e => e.state === 'ERROR'), false);
    assert.equal(f.reads().length, 0);
    assert.equal(f.posts().length, 1);
    assert.equal(f.storage.getItem('service-entry-pending-7'), null);
    if (kind === 'JOB_CHANGE') {
      assert.equal(f.storage.getItem('service-entry-ready-7'), null);
      assert.equal(f.events.at(-1).detail.snapshot.options[0].nextJob, 12, 'F090 menu remains in this receipt');
    } else {
      assert.equal(JSON.parse(f.storage.getItem('service-entry-ready-7')).commandId, commandId);
      assert.equal(f.events.at(-1).detail.snapshot, undefined);
    }
  });
}
for (const kind of kinds.filter(k => k !== 'JOB_CHANGE')) {
  test(`重開 ${kind}: 清單晚到不否決已結算入口`, {timeout: 10000}, async () => {
    let films = 0;
    const f = fixture({kind, restoring: true});
    assert.equal(await f.enter(async () => { films++; return 'ended'; }), true);
    assert.equal(f.session.state, 'READY');
    // PK-W2: GET /api/auction is retired; a settled auction reopens from its receipt and its page reads /api/auction/snapshot once.
    assert.equal(f.reads().length, kind === 'AUCTION' ? 0 : 1);
    assert.equal(f.posts().length, 0);
    assert.equal(films, 0);
    assert.equal(JSON.parse(f.storage.getItem('service-entry-ready-7')).commandId, commandId);
  });
}
const reopenCases = [
  ['map', {map: 'prontera'}],
  ['revision', {revision: 20}],
  ['character', {charId: 8}],
  ['available', {available: false}],
  ['NPC', {service: {npc: 'OtherNpc', map: 'g8l_hub'}}],
  ['NPC map', {service: {npc: npcOf('KAFRA'), map: 'prontera'}}],
  ['missing list', {service: null}],
  ['missing snapshot', null],
];
for (const [name, fields] of reopenCases) {
  test(`重開 ${name}: 舊資料只留在結果確認中，不清 ready key 或重送`, {timeout: 10000}, async () => {
    const f = fixture({restoring: true, snapshot: fields === null ? null : {...snapshotOf('KAFRA'), ...fields}});
    assert.equal(await f.enter(), false);
    assert.equal(f.session.state, 'CHECKING');
    assert.equal(f.events.some(e => e.state === 'ERROR' || e.state === 'READY'), false);
    assert.equal(f.posts().length, 0);
    assert.equal(f.reads().length, 1);
    assert.equal(JSON.parse(f.storage.getItem('service-entry-ready-7')).commandId, commandId);
  });
}
test('重開 HTTP 失敗: 留在結果確認中並保留 ready key', {timeout: 10000}, async () => {
  const f = fixture({restoring: true, readError: true});
  assert.equal(await f.enter(), false);
  assert.equal(f.session.state, 'CHECKING');
  assert.equal(f.events.some(e => e.state === 'ERROR'), false);
  assert.equal(f.reads().length, 1);
  assert.equal(f.posts().length, 0);
  assert.equal(JSON.parse(f.storage.getItem('service-entry-ready-7')).commandId, commandId);
});
test('推送 live 已離開: 舊快照不得放行', {timeout: 10000}, async () => {
  const f = fixture({live: {...liveHere, map: 'prontera', mode: 'AUTO_FARM', rev: 22}});
  assert.equal(await f.enter(), false);
  assert.equal(f.session.state, 'ERROR');
  assert.equal(f.events.at(-1).detail, 'SERVICE_CHARACTER_UNAVAILABLE');
  assert.equal(f.reads().length, 0);
});
test('影片期間 live 已離開: 開窗前仍以最新推送守門', {timeout: 10000}, async () => {
  const playing = deferred(), film = deferred();
  const f = fixture({crossMap: true});
  const entered = f.enter(() => { playing.resolve(); return film.promise; });
  await playing.promise;
  f.bus.observe(7, 'full', {...liveHere, map: 'prontera', mode: 'AUTO_FARM', rev: 22});
  film.resolve('ended');
  assert.equal(await entered, false);
  assert.equal(f.events.at(-1).detail, 'SERVICE_CHARACTER_UNAVAILABLE');
  assert.equal(f.reads().length, 0);
  assert.equal(f.storage.getItem('service-entry-ready-7'), null);
});
test('同批推送: rejoin READY 後立即離開，不得用 join 保存的舊 live 開窗', {timeout: 10000}, async () => {
  const playing = deferred(), film = deferred(), rejoining = deferred();
  const f = fixture({crossMap: true});
  const waitJoin = f.bus.waitJoin.bind(f.bus);
  f.bus.waitJoin = (...args) => {
    const result = waitJoin(...args); // observe registration, but keep the real command bus and predicate
    if (f.bus.live(7)?.gone) rejoining.resolve();
    return result;
  };
  const entered = f.enter(() => { playing.resolve(); return film.promise; });
  await playing.promise;
  f.bus.observe(7, 'gone');
  film.resolve('ended');
  await rejoining.promise;
  f.bus.observe(7, 'full', liveHere);
  f.bus.observe(7, 'delta', {map: 'prontera', mode: 'AUTO_FARM', rev: 22});
  assert.equal(await entered, false);
  assert.equal(f.events.at(-1).detail, 'SERVICE_CHARACTER_UNAVAILABLE');
  assert.equal(f.reads().length, 0);
  assert.equal(f.storage.getItem('service-entry-ready-7'), null);
});
for (const status of ['REJECTED', 'UNKNOWN_CLOSED']) {
  test(`${status}: 不開窗且不讀服務`, {timeout: 10000}, async () => {
    const f = fixture({status});
    assert.equal(await f.enter(), false);
    assert.equal(f.session.state, 'ERROR');
    assert.equal(f.reads().length, 0);
    assert.equal(f.storage.getItem('service-entry-pending-7'), null);
  });
}
test('UNCERTAIN: 保留原指令，晚到 CONFIRMED 只完成一次不讀服務', {timeout: 10000}, async () => {
  const f = fixture({holdResult: true});
  const entered = f.enter();
  await f.admitted.promise;
  f.deliver({...commandOf('KAFRA'), status: 'ACCEPTED', reasonCode: 'SERVICE_ENTRY_RESULT_UNKNOWN', receipt: null});
  await f.checking.promise;
  assert.equal(f.session.state, 'CHECKING');
  assert.equal(JSON.parse(f.storage.getItem('service-entry-pending-7')).commandId, commandId);
  assert.equal(f.reads().length, 0);
  f.deliver();
  assert.equal(await entered, true);
  assert.equal(f.posts().length, 1);
  assert.equal(f.reads().length, 0);
});

// Real UI module + session + command bus + HTTP decoder + teleport lock; only the DOM/transport are fixtures.
// This is deterministic UI integration, not canonical-runtime or browser acceptance.
class EntryElement extends EventTarget {
  constructor(tag) { super(); Object.assign(this, {tag, children: [], dataset: {}, className: '', hidden: false, readyState: 3, style: {setProperty() {}}}); }
  get lastChild() { return this.children.at(-1) ?? null; }
  get classList() { return {contains: c => this.className.split(' ').includes(c),
    add: c => { if (!this.classList.contains(c)) this.className += ` ${c}`; },
    toggle: (c, on) => (on ? this.classList.add(c) : this.classList.remove(c)),
    remove: c => { this.className = this.className.split(' ').filter(x => x !== c).join(' '); }}; }
  matches(selector) {
    if (selector.includes(',')) return selector.split(',').some(s => this.matches(s));
    if (selector.startsWith('#')) return this.id === selector.slice(1);
    if (selector.startsWith('.')) return this.classList.contains(selector.slice(1));
    const tab = /^\[data-(tab|view)="(.*)"\]$/.exec(selector);
    return tab ? this.dataset[tab[1]] === tab[2] : this.tag === selector;
  }
  querySelectorAll(selector) { return this.children.flatMap(c => [...(c.matches(selector) ? [c] : []), ...c.querySelectorAll(selector)]); }
  querySelector(selector) { return this.querySelectorAll(selector)[0] ?? null; }
  append(...nodes) { for (const node of nodes) { node.remove(); node.parent = this; this.children.push(node); } }
  remove() { if (this.parent) { this.parent.children = this.parent.children.filter(c => c !== this); this.parent = null; } }
  replaceWith(node) { const parent = this.parent, index = parent.children.indexOf(this); node.remove(); parent.children[index] = node; node.parent = parent; this.parent = null; }
  replaceChildren(...nodes) { for (const child of [...this.children]) child.remove(); this.append(...nodes); }
  setAttribute(name, value) { this[name] = value; }
  removeAttribute(name) { delete this[name]; }
  click() { if (!this.disabled) this.dispatchEvent(new Event('click')); }
  pause() {} load() {} play() { return Promise.resolve(); }
}
const uiTurn = () => new Promise(resolve => setImmediate(resolve));
test('UI CHECKING: 重試沿用 ready key 單次重開，返回恢復原頁而非卡住', {timeout: 15000}, async () => {
  const savedGlobals = Object.fromEntries(['document', 'window', 'sessionStorage', 'localStorage', 'fetch', 'StateDelta']
    .map(k => [k, Object.getOwnPropertyDescriptor(globalThis, k)]));
  const document = new EntryElement('document'), window = new EventTarget(), storage = store(), requests = [];
  document.body = document; document.createElement = tag => new EntryElement(tag);
  document.createComment = () => new EntryElement('comment');
  const panels = {}, tabs = {};
  for (const name of ['hunt', 'quests', 'kafra']) {
    const panel = new EntryElement('section'), tab = new EntryElement('button');
    panel.id = name; panel.className = 'panel'; tab.dataset.tab = name;
    document.append(tab, panel); panels[name] = panel; tabs[name] = tab;
    tab.addEventListener('click', () => {
      if (window.ServiceEntryContext.navigate(name) === false) return;
      for (const p of Object.values(panels)) p.classList.remove('active');
      panel.classList.add('active');
    });
  }
  const intent = {charId: 7, action: 'service_enter', commandId, expectedRevision: 20, serviceKind: 'KAFRA', presentation: 'LOCAL'};
  const ready = JSON.stringify(intent);
  storage.setItem('service-entry-ready-7', ready);
  storage.setItem('service-entry-view-7', JSON.stringify({kind: 'KAFRA', sourceTab: 'quests'}));
  window.getServiceEntryIdentity = () => 7;
  const bus = stateDelta.StateDelta.createCommandBus();
  bus.observe(7, 'full', liveHere); bus.deliver({command: commandOf('KAFRA')});
  let stale = true, offline = false, commandOffline = false, mounts = 0;
  Object.assign(globalThis, {document, window, sessionStorage: storage, localStorage: store(), StateDelta: {commands: bus},
    fetch: async (path, options) => {
      requests.push({path, method: options?.method ?? 'GET'});
      if (path.includes('/commands/') && commandOffline) throw Error('offline command lookup');
      if (path === '/api/kafra' && offline) throw Error('offline');
      const data = path.endsWith(`/commands/${commandId}`) ? {command: commandOf('KAFRA')} :
        path === '/api/kafra' ? {...snapshotOf('KAFRA'), ...(stale ? {map: 'prontera', revision: 20} : {})} : null;
      assert.ok(data, `unexpected UI request ${path}`);
      return new Response(JSON.stringify(data), {status: 200, headers: {'Content-Type': 'application/json'}});
    }});
  const reads = () => requests.filter(r => r.path === '/api/kafra').length;
  const button = cls => document.querySelector(`.service-entry-${cls}`);
  const checkWaiting = () => {
    assert.equal(panels.kafra.dataset.serviceState, 'CHECKING');
    assert.equal(button('status').textContent, '結果確認中');
    assert.equal(button('retry').hidden, false, 'CHECKING retry must be reachable');
    assert.equal(button('back').hidden, false, 'CHECKING back must be reachable');
    assert.equal(storage.getItem('service-entry-ready-7'), ready);
    assert.equal(mounts, 0);
  };
  try {
    const {registerServiceEntry} = await import('../ops/ro-stack/dashboard/service-entry.mjs');
    registerServiceEntry('KAFRA', {mount: ({snapshot, isCurrent}) => {
      assert.equal(isCurrent(), true); assert.equal(snapshot.map, 'g8l_hub'); mounts++;
    }});
    await uiTurn(); checkWaiting(); assert.equal(reads(), 1);
    const before = requests.length;
    bus.observe(7, 'delta', {rev: 22}); document.dispatchEvent(new Event('visibilitychange'));
    window.ServiceEntryContext.restore(7); await uiTurn();
    assert.equal(requests.length, before, 'push/focus/restore must not automatically read again');
    commandOffline = true; button('retry').click(); await uiTurn();
    assert.equal(panels.kafra.dataset.serviceState, 'ERROR');
    assert.equal(storage.getItem('service-entry-ready-7'), ready);
    assert.equal(reads(), 1, 'failed command lookup never starts a service read');
    commandOffline = false;
    offline = true; button('retry').click(); await uiTurn();
    checkWaiting(); assert.equal(reads(), 2, 'one service read per explicit press, including failure');
    offline = false; stale = false; button('retry').click(); button('retry').click(); await uiTurn();
    assert.equal(reads(), 3, 'rapid clicks share the active reopen');
    assert.equal(mounts, 1); assert.equal(panels.kafra.dataset.serviceState, 'READY');
    assert.equal(storage.getItem('service-entry-ready-7'), ready);
    assert.equal(button('retry').hidden, true); assert.equal(button('back').hidden, true);
    assert.equal(document.classList.contains('service-entry-film-active'), false);
    // Restore the same settled view, then explicitly leave its stale read instead of retrying.
    window.dispatchEvent(new Event('pagehide')); stale = true; mounts = 0;
    const show = new Event('pageshow'); show.persisted = true; window.dispatchEvent(show);
    await uiTurn(); checkWaiting(); assert.equal(reads(), 4);
    const beforeBack = requests.length;
    button('back').click(); await uiTurn();
    assert.equal(panels.quests.classList.contains('active'), true, 'return to the World Tree');
    assert.equal(document.querySelector('#hunt'), panels.hunt, 'restore the retained Farm DOM');
    assert.equal(storage.getItem('service-entry-view-7'), null, 'explicit return must not auto-restore the view');
    assert.equal(requests.length, beforeBack, 'back does not read or send a command');
    assert.equal(tabs.kafra.disabled, false, 'return releases the service teleport lock');
    assert.ok(requests.every(r => r.method === 'GET'), 'settled retry must never POST a replacement entry');
    assert.ok(requests.filter(r => r.path.includes('/commands/')).every(r => r.path.endsWith(commandId)));
  } finally {
    window.dispatchEvent(new Event('pagehide'));
    for (const [key, descriptor] of Object.entries(savedGlobals)) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor); else delete globalThis[key];
    }
  }
});

// Reviewer ui-consumer-probe: load the real auction registration, not a stub mount.
// A child gives each navigation a fresh browser-module lifetime (no shared UI singletons).
function consumerCase(name, run) {
  test(`UI consumer ${name}`, {timeout: 20000}, async () => {
    if (process.env.SVC_RACE_UI === name) return run();
    const env = {...process.env, SVC_RACE_UI: name}; delete env.NODE_TEST_CONTEXT;
    const child = spawnSync(process.execPath, ['--max-old-space-size=512', '--test', '--test-timeout=15000',
      `--test-name-pattern=^UI consumer ${name}$`, fileURLToPath(import.meta.url)],
    {cwd: root, env, encoding: 'utf8', timeout: 18000, maxBuffer: 2 * 1024 * 1024, windowsHide: true});
    assert.equal(child.error, undefined); assert.equal(child.signal, null);
    assert.equal(child.status, 0, (child.stdout ?? '') + (child.stderr ?? ''));
    console.log(child.stdout);
  });
}
// Browser presentation APIs only; no service registration, session or controller is replaced.
class ConsumerElement extends EntryElement {
  constructor(tag) { super(tag); this.style = {setProperty(name, value) { this[name] = value; }}; }
  get classList() {
    const list = super.classList;
    return {...list, toggle: (name, force = !list.contains(name)) => { if (force) list.add(name); else list.remove(name); return force; }};
  }
  toggleAttribute(name, on) { if (on) this.setAttribute(name, ''); else this.removeAttribute(name); return on; }
  get isConnected() { return this.tag === 'document' || this.parent?.isConnected === true; }
  get parentElement() { return this.parent; }
  prepend(...nodes) { for (const node of [...nodes].reverse()) { node.remove(); node.parent = this; this.children.unshift(node); } }
  closest(selector) { return this.matches(selector) ? this : this.parent?.closest(selector) ?? null; }
  contains(node) { return node === this || this.children.some(child => child.contains(node)); }
  getAttribute(name) { return this[name] ?? null; }
  getBoundingClientRect() { return {left: 0, top: 0, right: 800, bottom: 600, width: 800, height: 600}; }
  getContext() { return null; } // No decoded art or animation frames in this entry-only fixture.
  scrollIntoView() {} focus() {}
}
// The auction's own program needs a real page; a stand-in reports each mount. The entry that decides whether to mount it is the real one.
registerHooks({load: (url, context, next) => /\/poc\/auction-v1\/live-bootstrap\.mjs/.test(url)
  ? {format: 'module', shortCircuit: true, source: 'export const mountAuction = (host, options) => { auctionMounts.push(options.query); return {dispose() {}}; };'} : next(url, context)});
function consumerFixture(kind = 'AUCTION', {crossMap = false, status = 'CONFIRMED'} = {}) {
  const document = new ConsumerElement('document'), window = new EventTarget(), storage = store(), requests = [], navigations = [];
  document.body = document; document.hidden = true; document.head = {append: link => link.onload()};
  const append = document.append; // service-shell loadStyle: a service's own stylesheet goes after the page's, in body, and is awaited
  document.append = (...nodes) => { append.apply(document, nodes); for (const node of nodes) if (node.rel === 'stylesheet') node.onload(); };
  globalThis.auctionMounts = navigations;
  document.createElement = tag => new ConsumerElement(tag); document.createComment = () => new ConsumerElement('comment');
  window.matchMedia = () => ({matches: false, addEventListener() {}, removeEventListener() {}});
  Object.assign(globalThis, {requestAnimationFrame: () => 1, cancelAnimationFrame() {},
    ResizeObserver: class { observe() {} disconnect() {} },
    MutationObserver: class { observe() {} disconnect() {} },
    Audio: class extends ConsumerElement { constructor(src) { super('audio'); this.src = src; } }});
  const tabName = kind.toLowerCase(), panels = {}, tabs = {};
  for (const name of ['hunt', 'quests', tabName]) {
    const panel = new ConsumerElement('section'), tab = new ConsumerElement('button');
    panel.id = name; panel.className = 'panel'; tab.dataset.tab = name;
    document.append(tab, panel); panels[name] = panel; tabs[name] = tab;
    tab.addEventListener('click', () => {
      if (window.ServiceEntryContext.navigate(name) === false) return;
      for (const p of Object.values(panels)) p.classList.remove('active');
      panel.classList.add('active');
    });
  }
  window.getServiceEntryIdentity = () => 7;
  const bus = stateDelta.StateDelta.createCommandBus(); bus.observe(7, 'full', liveHere);
  let latest;
  Object.assign(globalThis, {document, window, sessionStorage: storage, localStorage: store(), StateDelta: {commands: bus},
    location: {assign: url => navigations.push(url)}, fetch: async (path, options) => {
      if (path.endsWith('.mp4')) return new Response('film'); // the film is read with fetch too (heimdall-media.mjs wholeFilm); requests counts what the entry asks
      const body = options?.body ? JSON.parse(options.body) : null;
      requests.push({path, method: options?.method ?? 'GET', body});
      let data;
      if (path.endsWith('/ownership')) data = {ownership: {charId: 7, owner: 'SERVER_AGENT', ownershipState: 'SERVER_AGENT',
        agentEnabled: true, revision: 20, accountId: 3}};
      else if (options?.method === 'POST') {
        latest = commandOf(kind, crossMap); latest.commandId = body.commandId; latest.receipt.commandId = body.commandId;
        latest.status = status === 'UNKNOWN_CLOSED' ? 'CANCELLED' : status;
        if (status === 'UNKNOWN_CLOSED') latest.reasonCode = 'AGENT_QUARANTINED_RESULT_UNKNOWN';
        bus.deliver({command: latest}); data = {command: {...latest, status: 'QUEUED', receipt: null}};
      } else if (path.includes('/commands/')) data = {command: latest};
      else if (path === '/kafra-themes-manifest.json') data = {themes: []};
      else if (path === `/api/${tabName}` || kind === 'MERCHANT' && path === '/api/merchant?view=state')
        data = {...snapshotOf(kind), consistent: true, shops: [], inventory: [], storage: [], categories: [], equipment: [], cards: [], usedSlots: 0, capacity: 100};
      else throw Error(`unexpected consumer request ${path}`);
      return new Response(JSON.stringify(data), {status: 200, headers: {'Content-Type': 'application/json'}});
    }});
  // 12/24: a closed service is the World Tree page, with nothing of the service left.
  const atHome = why => { assert.equal(panels.quests.classList.contains('active'), true, why); assert.equal(panels[tabName].dataset.serviceState, undefined, why); };
  // The service's own page; the frame that waits and says why it cannot open has the same look (使用者 12/29) but is not it.
  const mounted = () => panels[tabName].querySelector('.service-entry-host')?.querySelector('.svc') ?? null;
  return {document, window, storage, requests, navigations, bus, atHome, mounted, panel: panels[tabName], tab: tabs[tabName],
    posts: () => requests.filter(r => r.method === 'POST'),
    settle: async () => { await uiTurn(); await uiTurn(); }, close: () => window.dispatchEvent(new Event('pagehide'))};
}
consumerCase('KAFRA mount failure retry', async () => {
  const f = consumerFixture('KAFRA');
  const fetchEntry = globalThis.fetch;
  globalThis.fetch = (path, options) => path === '/kafra-themes-manifest.json'
    ? Promise.resolve(new Response(JSON.stringify({error: 'metadata offline'}), {status: 503})) : fetchEntry(path, options);
  try {
    const {mountKafra} = await import('../ops/ro-stack/dashboard/kafra-surface.mjs'); mountKafra();
    f.tab.click(); await f.settle();
    assert.equal(f.panel.dataset.serviceState, 'ERROR', 'real mount failed after READY, not an entry refusal');
    assert.equal(f.panel.dataset.serviceError, '卡普拉素材清單讀取失敗');
    const firstId = f.posts()[0].body.commandId, ready = f.storage.getItem('service-entry-ready-7');
    assert.equal(JSON.parse(ready).commandId, firstId);
    const before = f.requests.length;
    f.bus.observe(7, 'delta', {rev: 22}); await f.settle();
    assert.equal(f.requests.length, before, 'mount error cannot trigger automatic reads or a new entry');
    f.document.querySelector('.service-entry-retry').click(); await f.settle();
    assert.equal(f.posts().length, 1, 'mount retry must not POST a replacement entry');
    assert.equal(f.storage.getItem('service-entry-ready-7'), ready, 'keep the original confirmed ID');
    assert.equal(f.requests.filter(r => r.path.endsWith(`/commands/${firstId}`)).length, 1);
    assert.equal(f.requests.filter(r => r.path === '/api/kafra').length, 1, 'one explicit reopen read');
    assert.equal(f.panel.dataset.serviceState, 'ERROR', 'metadata is still offline, not a rejected entry');
  } finally { f.close(); }
});
consumerCase('AUCTION healthy navigation', async () => {
  const f = consumerFixture();
  try {
    await import('../ops/ro-stack/dashboard/auction-shell.mjs');
    f.tab.click(); await f.settle();
    assert.deepEqual(f.navigations, ['tab=market'], 'healthy CONFIRMED auction must navigate once');
    assert.equal(f.posts().length, 1);
    assert.equal(f.requests.filter(r => r.path === '/api/auction').length, 0, 'entry metadata already arrived in the receipt');
  } finally { f.close(); }
});

const consumerModules = {
  MERCHANT: ['merchant-frozen-ui.mjs', 'mountMerchant'], REFINE: ['refine-frozen-ui.mjs', 'mountRefine'],
  KAFRA: ['kafra-surface.mjs', 'mountKafra'], CARD_SYNTHESIS: ['card-synthesis-ui.mjs'], JOB_CHANGE: ['job-change-ui.mjs']
};
for (const [kind, [module, mount]] of Object.entries(consumerModules)) {
  consumerCase(`${kind} healthy navigation`, async () => {
    const f = consumerFixture(kind);
    try {
      const loaded = await import(`../ops/ro-stack/dashboard/${module}`); if (mount) loaded[mount]();
      f.tab.click(); await f.settle();
      assert.equal(f.panel.classList.contains('active'), true, 'navigate to the real service panel');
      assert.equal(f.panel.dataset.serviceState, 'READY', f.panel.dataset.serviceError);
      assert.ok(f.panel.querySelector('.svc'), 'real mount must append its surface');
      assert.equal(f.panel.querySelector('.service-entry-host').inert, false, 'confirmed surface is interactive');
      assert.equal(f.posts().length, 1);
      const reads = f.requests.filter(r => servicePath(r.path));
      assert.equal(reads.length, kind === 'JOB_CHANGE' ? 0 : 1, 'only the consumer owns its opening list read');
      if (kind === 'JOB_CHANGE') assert.ok(f.panel.querySelectorAll('button').some(b => b.textContent?.includes('刺客')), 'F090 receipt catalog reaches the real choices');
    } finally { f.close(); }
  });
}
consumerCase('AUCTION cross-map navigation', async () => {
  const f = consumerFixture('AUCTION', {crossMap: true});
  try {
    await import('../ops/ro-stack/dashboard/auction-shell.mjs'); f.tab.click(); await f.settle();
    assert.deepEqual(f.navigations, [], 'navigation waits for the actual media ended event');
    f.document.querySelector('.service-entry-film').dispatchEvent(new Event('ended')); await f.settle();
    assert.deepEqual(f.navigations, ['tab=market']);
    assert.equal(f.posts().length, 1); assert.equal(f.requests.filter(r => servicePath(r.path)).length, 0);
  } finally { f.close(); }
});

consumerCase('KAFRA opening retry lookup error', async () => {
  const f = consumerFixture('KAFRA'), transport = globalThis.fetch;
  let offline = false;
  globalThis.fetch = (path, options) => {
    if (path === '/kafra-themes-manifest.json') return Promise.resolve(new Response('{}', {status: 503}));
    if (offline && path.includes('/commands/')) return Promise.resolve(new Response('{}', {status: 503}));
    return transport(path, options);
  };
  try {
    const {mountKafra} = await import('../ops/ro-stack/dashboard/kafra-surface.mjs'); mountKafra();
    f.tab.click(); await f.settle();
    const ready = f.storage.getItem('service-entry-ready-7');
    offline = true; f.document.querySelector('.service-entry-retry').click(); await f.settle();
    assert.equal(f.panel.dataset.serviceState, 'ERROR'); assert.equal(f.posts().length, 1);
    assert.equal(f.storage.getItem('service-entry-ready-7'), ready);
    offline = false; f.document.querySelector('.service-entry-retry').click(); await f.settle();
    assert.equal(f.posts().length, 1, 'a lookup ERROR must not lose the confirmed-opening classification');
    assert.equal(f.storage.getItem('service-entry-ready-7'), ready);
    assert.equal(f.requests.filter(r => r.path.includes('/commands/')).length, 1);
  } finally { f.close(); }
});
for (const status of ['REJECTED', 'UNKNOWN_CLOSED']) {
  consumerCase(`KAFRA ${status} new intent`, async () => {
    const f = consumerFixture('KAFRA', {status});
    try {
      const {mountKafra} = await import('../ops/ro-stack/dashboard/kafra-surface.mjs'); mountKafra();
      f.tab.click(); await f.settle();
      assert.equal(f.panel.dataset.serviceState, 'ERROR');
      assert.equal(f.storage.getItem('service-entry-ready-7'), null);
      f.document.querySelector('.service-entry-retry').click(); await f.settle();
      assert.equal(f.posts().length, 2, 'a definitive refusal is not an opening failure');
      assert.notEqual(f.posts()[0].body.commandId, f.posts()[1].body.commandId);
      assert.equal(f.requests.filter(r => r.path.includes('/commands/')).length, 0);
      // On the World Tree the page opened with the press: refused, it stays locked behind the reason and read nothing.
      assert.equal(f.panel.querySelector('.service-entry-host').inert, true); assert.equal(f.requests.filter(r => r.path === '/api/kafra').length, 0);
    } finally { f.close(); }
  });
}
consumerCase('KAFRA CLOSED new intent', async () => {
  const f = consumerFixture('KAFRA');
  try {
    const {mountKafra} = await import('../ops/ro-stack/dashboard/kafra-surface.mjs'); mountKafra();
    f.tab.click(); await f.settle(); assert.equal(f.panel.dataset.serviceState, 'READY');
    f.window.ServiceEntryContext.close(); f.atHome();
    assert.equal(f.storage.getItem('service-entry-ready-7'), null);
    f.tab.click(); await f.settle();
    assert.equal(f.posts().length, 2); assert.notEqual(f.posts()[0].body.commandId, f.posts()[1].body.commandId);
    assert.equal(f.panel.dataset.serviceState, 'READY'); assert.ok(f.panel.querySelector('.svc'));
  } finally { f.close(); }
});
consumerCase('JOB_CHANGE failed opening same ID then reload CLOSED', async () => {
  const f = consumerFixture('JOB_CHANGE');
  const setAttribute = ConsumerElement.prototype.setAttribute;
  let failed = false;
  ConsumerElement.prototype.setAttribute = function (name, value) { if (!failed && value === 'radiogroup') { failed = true; throw Error('presentation unavailable'); } setAttribute.call(this, name, value); };
  try {
    await import('../ops/ro-stack/dashboard/job-change-ui.mjs');
    f.tab.click(); await f.settle(); assert.equal(f.panel.dataset.serviceState, 'ERROR');
    assert.equal(f.panel.dataset.serviceError, 'presentation unavailable');
    const firstId = f.posts()[0].body.commandId;
    assert.equal(f.storage.getItem('service-entry-ready-7'), null, 'F090 catalog is not persisted history');
    f.document.querySelector('.service-entry-retry').click(); await f.settle();
    assert.equal(f.posts().length, 1, 'same-view failed-opening retry uses the original F090 command');
    assert.equal(f.requests.filter(r => r.path.endsWith(`/commands/${firstId}`)).length, 1);
    assert.equal(f.requests.filter(r => servicePath(r.path)).length, 0);
    assert.equal(f.panel.dataset.serviceState, 'READY');
    assert.ok(f.panel.querySelectorAll('button').some(b => b.textContent?.includes('刺客')));
    f.close(); const show = new Event('pageshow'); show.persisted = true; f.window.dispatchEvent(show); await f.settle();
    f.atHome('reload cannot resurrect the settled job catalog: it goes back to the World Tree');
    assert.equal(f.posts().length, 1); assert.equal(f.panel.querySelector('.svc'), null);
    f.tab.click(); await f.settle();
    assert.equal(f.posts().length, 2); assert.notEqual(f.posts()[1].body.commandId, firstId);
    assert.equal(f.panel.dataset.serviceState, 'READY');
  } finally { ConsumerElement.prototype.setAttribute = setAttribute; f.close(); }
});

for (const change of ['identity', 'live', 'pagehide']) {
  consumerCase(`AUCTION cross-map ${change} cannot navigate`, async () => {
    const f = consumerFixture('AUCTION', {crossMap: true});
    try {
      await import('../ops/ro-stack/dashboard/auction-shell.mjs'); f.tab.click(); await f.settle();
      if (change === 'identity') f.window.getServiceEntryIdentity = () => 8;
      if (change === 'live') f.bus.observe(7, 'delta', {rev: 22, map: 'prontera', mode: 'AUTO_FARM'});
      if (change === 'pagehide') f.close();
      f.document.querySelector('.service-entry-film').dispatchEvent(new Event('ended')); await f.settle();
      assert.deepEqual(f.navigations, [], 'a stale identity/live/view cannot navigate');
      assert.equal(f.posts().length, 1); assert.equal(f.requests.filter(r => servicePath(r.path)).length, 0);
    } finally { f.close(); }
  });
}
for (const change of ['CLOSED', 'identity', 'live']) consumerCase(`KAFRA ${change} invalidates delayed mount`, async () => {
  const f = consumerFixture('KAFRA'), transport = globalThis.fetch, metadata = deferred();
  globalThis.fetch = (path, options) => path === '/kafra-themes-manifest.json' ? metadata.promise : transport(path, options);
  try {
    const {mountKafra} = await import('../ops/ro-stack/dashboard/kafra-surface.mjs'); mountKafra();
    f.tab.click(); await f.settle(); assert.equal(f.panel.dataset.serviceState, 'READY');
    if (change === 'CLOSED') { f.window.ServiceEntryContext.close(); f.atHome(); }
    if (change === 'identity') f.window.getServiceEntryIdentity = () => 8;
    if (change === 'live') f.bus.observe(7, 'delta', {rev: 22, map: 'prontera', mode: 'AUTO_FARM'});
    metadata.resolve(new Response(JSON.stringify({themes: []}))); await f.settle();
    assert.equal(Boolean(f.mounted()), false, 'stale context must invalidate the pending real mount');
    if (change === 'CLOSED') f.atHome();
    assert.equal(f.posts().length, 1);
    assert.equal(f.requests.filter(r => r.path === '/api/kafra').length, 0, 'late mount cannot read the stale list');
  } finally { f.close(); }
});

for (const outcome of ['reject', 'reopen']) consumerCase(`KAFRA late metadata ${outcome} preserves generation`, async () => {
  const f = consumerFixture('KAFRA'), transport = globalThis.fetch, metadata = deferred();
  globalThis.fetch = (path, options) => path === '/kafra-themes-manifest.json' ? metadata.promise.then(r => r.clone()) : transport(path, options);
  try {
    const {mountKafra} = await import('../ops/ro-stack/dashboard/kafra-surface.mjs'); mountKafra();
    f.tab.click(); await f.settle(); assert.equal(f.panel.dataset.serviceState, 'READY');
    f.window.ServiceEntryContext.close();
    if (outcome === 'reopen') { f.tab.click(); await f.settle(); }
    metadata.resolve(new Response(JSON.stringify({themes: []}), {status: outcome === 'reject' ? 503 : 200})); await f.settle();
    if (outcome === 'reject') f.atHome('old completion cannot bring the closed service back');
    else assert.equal(f.panel.dataset.serviceState, 'READY', 'old completion cannot overwrite the current generation');
    assert.equal(f.posts().length, outcome === 'reject' ? 1 : 2);
    assert.equal(f.requests.filter(r => r.path === '/api/kafra').length, outcome === 'reject' ? 0 : 1, 'only the current mount may read');
    assert.equal(Boolean(f.panel.querySelector('.svc')), outcome === 'reopen');
  } finally { f.close(); }
});

consumerCase('KAFRA failed opening retry budget unchanged', async () => {
  const f = consumerFixture('KAFRA'), transport = globalThis.fetch;
  globalThis.fetch = (path, options) => path === '/kafra-themes-manifest.json' ? Promise.resolve(new Response('{}', {status: 503})) : transport(path, options);
  try {
    const {mountKafra} = await import('../ops/ro-stack/dashboard/kafra-surface.mjs'); mountKafra();
    f.tab.click(); await f.settle();
    const ready = f.storage.getItem('service-entry-ready-7'), retry = f.document.querySelector('.service-entry-retry');
    for (let attempt = 1; attempt <= 3; attempt++) {
      assert.equal(f.panel.dataset.serviceState, 'ERROR'); assert.equal(retry.hidden, attempt === 3);
      assert.equal(f.posts().length, 1, 'all failed openings belong to the confirmed entry');
      assert.equal(f.storage.getItem('service-entry-ready-7'), ready);
      retry.click(); await f.settle();
    }
    assert.equal(f.requests.filter(r => r.path.includes('/commands/')).length, 2, 'the cap blocks a fourth read too');
    f.document.querySelector('.service-entry-back').click(); f.tab.click(); await f.settle();
    assert.equal(f.posts().length, 1, 'navigation cannot reset the existing failure budget');
    assert.equal(f.document.querySelector('.service-entry-retry').hidden, true);
  } finally { f.close(); }
});

// R2-F1 / RETRO-r6 A: real read failures share the original three-attempt budget.
for (const failures of [['service', 'service'], ['lookup', 'service'], ['service', 'lookup']]) {
  consumerCase(`KAFRA mixed failure budget ${failures.join('-')}`, async () => {
    const f = consumerFixture('KAFRA'), transport = globalThis.fetch;
    let failure;
    globalThis.fetch = (path, options) => {
      if (path === '/kafra-themes-manifest.json' || failure === 'service' && path === '/api/kafra' ||
          failure === 'lookup' && path.includes('/commands/')) {
        f.requests.push({path, method: options?.method ?? 'GET', status: 503});
        return Promise.resolve(new Response(JSON.stringify({error: 'fixture offline'}), {status: 503}));
      }
      return transport(path, options);
    };
    try {
      const {mountKafra} = await import('../ops/ro-stack/dashboard/kafra-surface.mjs'); mountKafra();
      f.tab.click(); await f.settle();
      assert.equal(f.panel.dataset.serviceState, 'ERROR');
      assert.equal(f.panel.dataset.serviceError, '卡普拉素材清單讀取失敗');
      const ready = f.storage.getItem('service-entry-ready-7'), firstId = f.posts()[0].body.commandId;
      const retry = f.document.querySelector('.service-entry-retry');
      assert.equal(JSON.parse(ready).commandId, firstId);
      assert.equal(retry.hidden, false, 'the first mount failure counts once, not twice');
      const retryVisibility = [];
      for (const [index, next] of failures.entries()) {
        failure = next;
        retry.click(); await f.settle();
        retryVisibility.push(retry.hidden);
        assert.equal(f.posts().length, 1);
        assert.equal(f.storage.getItem('service-entry-ready-7'), ready);
        assert.equal(f.requests.filter(r => r.path.endsWith(`/commands/${firstId}`)).length, index + 1);
        assert.equal(f.requests.filter(r => r.path.includes('/commands/')).length, index + 1);
      }
      const before = f.requests.length;
      assert.equal(before, failures.includes('lookup') ? 6 : 7);
      assert.equal(f.requests.some(r => r.path.endsWith('/ownership')), false, 'the pushed ownership is sent directly, not read first');
      assert.equal(f.requests.filter(r => r.path === '/api/kafra').length, failures.filter(v => v === 'service').length);
      retry.click(); await f.settle();
      console.log(`R2-F1 ${failures.join('-')}: ${before}->${f.requests.length}, POST=${f.posts().length}`);
      assert.equal(f.requests.length, before, 'third failure blocks fourth lookup/service GET/mount');
      assert.deepEqual(retryVisibility, [false, true], 'each run consumes exactly one failure, not zero or two');
      assert.equal(f.mounted(), null);
      assert.equal(f.storage.getItem('service-entry-ready-7'), ready);
      f.document.querySelector('.service-entry-back').click(); f.tab.click(); await f.settle();
      assert.equal(f.requests.length, before, 'navigation cannot wash away the failure budget');
      assert.equal(f.document.querySelector('.service-entry-retry').hidden, true);
    } finally { f.close(); }
  });
}
consumerCase('KAFRA waiting push CHECKING does not consume failure budget', async () => {
  const f = consumerFixture('KAFRA'), transport = globalThis.fetch;
  let confirmed, pending, offline = false;
  globalThis.fetch = (path, options) => {
    if (options?.method === 'POST') {
      const body = JSON.parse(options.body);
      f.requests.push({path, method: 'POST', body});
      confirmed = commandOf('KAFRA'); confirmed.commandId = body.commandId; confirmed.receipt.commandId = body.commandId;
      pending = {...confirmed, status: 'ACCEPTED', reasonCode: 'SERVICE_ENTRY_RESULT_UNKNOWN', receipt: null};
      f.bus.deliver({command: pending});
      return Promise.resolve(new Response(JSON.stringify({command: {...pending, status: 'QUEUED'}})));
    }
    if (path.includes('/commands/')) {
      f.requests.push({path, method: 'GET'});
      return Promise.resolve(new Response(JSON.stringify({command: pending})));
    }
    if (path === '/kafra-themes-manifest.json' || offline && path === '/api/kafra') {
      f.requests.push({path, method: 'GET', status: 503});
      return Promise.resolve(new Response(JSON.stringify({error: 'fixture offline'}), {status: 503}));
    }
    return transport(path, options);
  };
  try {
    const {mountKafra} = await import('../ops/ro-stack/dashboard/kafra-surface.mjs'); mountKafra();
    f.tab.click(); await f.settle();
    const original = f.storage.getItem('service-entry-pending-7');
    for (let waiting = 0; waiting < 4; waiting++) {
      assert.equal(f.panel.dataset.serviceState, 'CHECKING', 'uncertain admission waits for Native, before the deadline');
      assert.equal(f.storage.getItem('service-entry-pending-7'), original);
      assert.equal(f.posts().length, 1);
      assert.equal(f.requests.filter(r => r.path === '/api/kafra').length, 0);
      f.close();
      const show = new Event('pageshow'); show.persisted = true; f.window.dispatchEvent(show); await f.settle();
    }
    assert.equal(f.panel.dataset.serviceState, 'CHECKING', 'four waiting runs must leave the budget untouched');
    f.bus.deliver({command: confirmed}); await f.settle();
    const ready = f.storage.getItem('service-entry-ready-7'), retry = f.document.querySelector('.service-entry-retry');
    assert.equal(JSON.parse(ready).commandId, f.posts()[0].body.commandId);
    offline = true;
    for (let failure = 1; failure <= 3; failure++) {
      assert.equal(f.panel.dataset.serviceState, failure === 1 ? 'ERROR' : 'CHECKING');
      assert.equal(retry.hidden, failure === 3, 'waiting did not consume any of the three real failures');
      assert.equal(f.posts().length, 1); assert.equal(f.storage.getItem('service-entry-ready-7'), ready);
      retry.click(); await f.settle();
    }
    assert.equal(f.requests.filter(r => r.path === '/api/kafra').length, 2);
    const before = f.requests.length; retry.click(); await f.settle(); assert.equal(f.requests.length, before);
  } finally { f.close(); }
});

// Rerun unchanged public-behavior assertions under each in-memory mutation.
// Loader errors, crashes and timeouts do not count as a kill (same rule as test-g211-w2b-mutations).
for (const name of Object.keys(mutations)) {
  test(`變異 ${name}: 相同的行為斷言必須紅`, {timeout: 60000}, () => {
    ensureFreeMemory(4 * 2 ** 30);
    const env = {...process.env, SVC_RACE_MUTANT: name};
    delete env.NODE_TEST_CONTEXT; // a new test runner, not a recursive node:test worker
    const selected = name === 'ready-entry-handoff' ? '^UI consumer AUCTION healthy navigation$' :
      name === 'opening-retry-intent' ? '^UI consumer KAFRA mount failure retry$' : '^(新進場|重開|UI CHECKING)';
    const child = spawnSync(process.execPath, ['--max-old-space-size=512', '--test', '--test-concurrency=1',
      '--test-timeout=15000', `--test-name-pattern=${selected}`, fileURLToPath(import.meta.url)],
    {cwd: root, env, encoding: 'utf8', timeout: 45000,
      maxBuffer: 2 * 1024 * 1024, windowsHide: true});
    const output = (child.stdout ?? '') + (child.stderr ?? '');
    assert.equal(child.error, undefined, output);
    assert.equal(child.signal, null, output);
    assert.doesNotMatch(output, /SyntaxError|ReferenceError|mutation anchor drift|timed out|testTimeoutFailure|ERR_TEST_TIMEOUT/);
    assert.notEqual(child.status, 0, `SURVIVED ${name}\n${output}`);
    assert.match(output, /AssertionError/, output);
    console.log(`KILLED ${name}: unchanged behavior assertions failed (exit ${child.status})`);
  });
}
