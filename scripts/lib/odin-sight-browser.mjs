// G8L-211 S11-A: the shipped page in a real browser against a stand-in for Native's push. No Dashboard, DB, or rAthena process.
// Frame fields copy Native's own contract test (tools/pa-command-contract/test-sight-lifecycle.cpp:114) and clif_sight.inc:148-159.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createRequire} from 'node:module';
import {createPlayerWebObservatory} from '../../ops/ro-stack/web-experience/player-web-observatory.mjs';
import {createFixture} from '../world-tree-browser-fixture.mjs';

const dash = new URL('../../ops/ro-stack/dashboard/', import.meta.url);
const COMMANDS = '/api/ro/agents/9/ownership/commands';
export const WAIT_MS = 15000;
const UNTIL_MS = Number(process.env.ODIN_SIGHT_WAIT_MS) || WAIT_MS;
// Counts, not speed: a busy machine may take longer to get there, and a wait that runs out is no verdict on a count.
const COUNT_WAIT_MS = 30000;

export const LOOK = [0,0,0,0,0,0,0,0,0,0,0,0];
export const self = () => ({id:20,kd:'pc',cls:0,x:10,y:10,dir:0,st:0,spd:150,opt:0,lv:1,look:LOOK,src:'sight'});
export const mob = (id, x = 11) => ({e:'in',id,at:Date.now(),kd:'mob',cls:1002,x,y:10,dir:0,st:0,spd:150,opt:0,lv:1,look:LOOK,src:'sight',nm:'Poring'});

let shared = null; // One launch promise: concurrent callers must not start a browser each.
export async function sharedBrowser() {
  if (!shared) {
    const {chromium} = createRequire(import.meta.url)(process.env.PLAYWRIGHT_MODULE || 'playwright');
    shared = chromium.launch({headless:true,channel:process.env.QA_G6B_BROWSER_CHANNEL||'msedge'});
  }
  return shared;
}
export async function closeSharedBrowser() {
  const browser = shared;
  shared = null;
  await (await browser)?.close();
}

// A count of the timeline's own calls (S11-A performance is judged by simulation, DECISIONS 11/06). Only scenarios with countWork get this copy.
const CORE = '/rift-viewer/rift-core.js';
const CORE_COUNTERS = [
  ['ingest(frame, receivedAt) {', "ingest(frame, receivedAt) { globalThis.__sightCount('ingests');"],
  ['if (item.frame) { store.base(item.frame);', "if (item.frame) { globalThis.__sightCount('baseApplies'); store.base(item.frame);"],
  ['view: localTime => open ? { ...timeline.view(localTime), open: true, nativeLost } : CLOSED_VIEW,', "view: localTime => { globalThis.__sightCount('views'); return open ? { ...timeline.view(localTime), open: true, nativeLost } : CLOSED_VIEW; },"],
  ['due: localTime => open ? timeline.due(localTime) : NO_CUES,', "due: localTime => { globalThis.__sightCount('dues'); return open ? timeline.due(localTime) : NO_CUES; },"],
];
function countCore(text) {
  return CORE_COUNTERS.reduce((out, [anchor, counted]) => {
    assert.equal(out.split(anchor).length, 2, `counter anchor moved: ${anchor}`);
    return out.replace(anchor, () => counted);
  }, text);
}

const probe = () => {
  const parse = JSON.parse, raf = globalThis.requestAnimationFrame.bind(globalThis), cancel = globalThis.cancelAnimationFrame.bind(globalThis);
  const live = new Map(), state = {sightParses:0, marker:0, eyeCalls:0, eyeLive:0, otherCalls:0, traces:[], loadFailures:0, frameTicks:0, sceneActive:false};
  // Work done inside one eye frame (scope 'frame') or one sight event (scope 'packet'); anything else on the page is not counted.
  // 'scene' (S11-B) is one draw of the world on the eye's canvas.
  const scoped = () => ({layout:0, draw:0, dom:0, net:0, timer:0, raf:0, parse:0, encode:0, image:0, pixels:0, measure:0, sorts:0});
  const work = state.work = {ticks:0, repeatTicks:0, dues:0, views:0, ingests:0, ingestsInFrame:0, baseApplies:0, sceneDraws:0, frame:scoped(), packet:scoped(), scene:scoped()};
  let scope = null, lastTick = null;
  const bump = kind => { if (scope) work[scope][kind] += 1; };
  const within = (name, fn) => { const outer = scope; scope = name; try { return fn(); } finally { scope = outer; } };
  globalThis.__sightCount = name => { work[name] += 1; if (name === 'ingests' && scope === 'frame') work.ingestsInFrame += 1; };
  globalThis.__sightScope = () => scope;
  const count = (owner, name, kind) => {
    const original = owner?.[name];
    if (typeof original === 'function') owner[name] = function (...args) { bump(kind); return original.apply(this, args); };
  };
  const countGetter = (owner, name, kind) => {
    const descriptor = Object.getOwnPropertyDescriptor(owner, name);
    Object.defineProperty(owner, name, {...descriptor, get() { bump(kind); return descriptor.get.call(this); }});
  };
  for (const name of ['getBoundingClientRect', 'getClientRects']) count(Element.prototype, name, 'layout');
  count(globalThis, 'getComputedStyle', 'layout');
  for (const name of ['offsetWidth', 'offsetHeight', 'offsetTop', 'offsetLeft']) countGetter(HTMLElement.prototype, name, 'layout');
  for (const name of ['clientWidth', 'clientHeight', 'scrollWidth', 'scrollHeight']) countGetter(Element.prototype, name, 'layout');
  for (const name of ['clearRect', 'fillRect', 'drawImage', 'fill', 'stroke', 'fillText']) count(CanvasRenderingContext2D.prototype, name, 'draw');
  count(CanvasRenderingContext2D.prototype, 'drawImage', 'image');
  count(CanvasRenderingContext2D.prototype, 'getImageData', 'pixels');
  count(CanvasRenderingContext2D.prototype, 'measureText', 'measure');
  const sort = Array.prototype.sort;
  // The timeline sorts its own cues; a sort of entities is the scene's.
  Array.prototype.sort = function (...args) { if (this[0]?.identity) bump('sorts'); return sort.apply(this, args); };
  for (const gl of [globalThis.WebGLRenderingContext, globalThis.WebGL2RenderingContext]) for (const name of ['drawArrays', 'drawElements']) count(gl?.prototype, name, 'draw');
  for (const name of ['createElement', 'querySelector', 'querySelectorAll', 'getElementById']) count(Document.prototype, name, 'dom');
  for (const name of ['querySelector', 'querySelectorAll', 'setAttribute']) count(Element.prototype, name, 'dom');
  count(Node.prototype, 'appendChild', 'dom');
  count(globalThis, 'fetch', 'net');
  count(globalThis, 'setTimeout', 'timer');
  count(TextEncoder.prototype, 'encode', 'encode');
  // The page's stream is StateDelta.StateEventSource (state-delta.js:180): every listener of a sight event runs inside its emit.
  let stateDelta, emitWrapped = false;
  Object.defineProperty(globalThis, 'StateDelta', {configurable:true,
    get: () => stateDelta,
    set(value) {
      stateDelta = value;
      const proto = value?.StateEventSource?.prototype;
      if (!proto || emitWrapped) return;
      emitWrapped = true;
      const emit = proto.emit;
      proto.emit = function (type, event) { return type === 'sight' ? within('packet', () => emit.call(this, type, event)) : emit.call(this, type, event); };
    }});
  // playerWebObservability drops records of an ineligible page and is frozen: watch it as it is published.
  let observability;
  Object.defineProperty(globalThis, 'playerWebObservability', {configurable:true,
    get: () => observability,
    set(value) {
      observability = Object.freeze({...value, record(domain, metric, ...rest) {
        if (domain === 'ODIN_SIGHT') {
          state.traces.push([domain, metric, ...rest]);
          if (metric === 'link_load_failed') state.loadFailures += 1;
        }
        return value.record(domain, metric, ...rest);
      }});
    }});
  let sight, scene;
  Object.defineProperty(globalThis, 'roOdinSight', {configurable:true,
    get: () => sight,
    set(value) { sight = Object.freeze({...value, tick(t) {
      state.frameTicks += 1; work.ticks += 1;
      if (state.throwTick) throw Error('lane failure');
      if (t === lastTick) work.repeatTicks += 1;
      lastTick = t;
      return within('frame', () => value.tick(t));
    }}); }});
  Object.defineProperty(globalThis, 'roOdinScene', {configurable:true,
    get: () => scene,
    set(value) { scene = Promise.resolve(value).then(made => made && {...made, setActive(on) { state.sceneActive = on; return made.setActive(on); },
      draw(...args) { work.sceneDraws += 1; if (state.sceneOff) return undefined; const m = args[0]?.getTransform?.(); if (m) work.sceneEntry = {x:m.e, y:m.f, scale:m.d}; return within('scene', () => made.draw(...args)); }}); }});
  JSON.parse = function (text, ...rest) {
    bump('parse');
    if (typeof text === 'string') {
      if (text.includes('"t":"sight"')) state.sightParses += 1;
      const marker = /"marker":(\d+)/.exec(text);
      if (marker) state.marker = Number(marker[1]);
    }
    return parse.call(this, text, ...rest);
  };
  // A loop of the page's own frame scheduling counts as "other"; the ones scheduled from the eye or the lane are what §2.4-1 limits.
  globalThis.requestAnimationFrame = callback => {
    bump('raf');
    const eye = /odin-(eye|sight|combat)|rift-/.test(new Error().stack ?? '');
    let id = 0;
    id = raf(t => {
      live.delete(id);
      if (eye) state.eyeCalls += 1; else state.otherCalls += 1;
      state.eyeLive = [...live.values()].filter(Boolean).length;
      callback(t);
    });
    live.set(id, eye);
    state.eyeLive = [...live.values()].filter(Boolean).length;
    return id;
  };
  globalThis.cancelAnimationFrame = id => {
    live.delete(id);
    state.eyeLive = [...live.values()].filter(Boolean).length;
    cancel(id);
  };
  globalThis.__sightProbe = state;
  localStorage.setItem('ghost-island.game-background.v1', '05');
};

// transformAsset(path, source) rewrites a served file in memory: the mutants never touch the tree.
export async function openSightPage({storedOpen = false, sendFull = true, eyeInFull = {on:false}, refuse = null, transformAsset, countWork = false, clock = false, telemetry = false, viewport = {width:1440,height:900}} = {}) {
  const fixture = createFixture({realPage:{index:readFileSync(new URL('index.html',dash),'utf8'),
    registry:readFileSync(new URL('world-tree/registry.generated.mjs',dash),'utf8')},
    publicRoot:process.env.QA_G6B_PUBLIC_ROOT});
  const serve = fixture.server.listeners('request')[0];
  fixture.server.removeAllListeners('request');
  const viewers = new Set(), posts = [], requests = [], received = [];
  // Not a copy of the receiver's rules: the real observatory behind the page's upload route.
  const observatory = telemetry ? createPlayerWebObservatory({}) : null;
  let seq = 0, streams = 0, epoch = 'sight-e1', marker = 0, autoFull = sendFull, nextEye = eyeInFull, refuseNext = refuse;
  const fields = extra => ({rev:40,map:'prt_fild08',x:170,y:375,owner:'SERVER_AGENT',resident:true,phase:'IDLE',mode:'PERSISTENT_IDLE',job:0,lv:[10,10],hp:[100,100],sp:[50,50],...extra});
  const write = (name, row) => { for (const res of viewers) res.write(`event: ${name}\ndata: ${JSON.stringify(row)}\n\n`); };
  const fullRow = eye => ({cid:9,epoch,seq:++seq,f:fields(eye === undefined ? {} : {eye})});
  const sightRow = row => ({type:'sight',characterId:9,v:1,t:'sight',cid:9,aid:3,epoch:'s-e1',ts:Date.now(),lost:0,...row});
  const json = (res, body, status = 200) => { res.writeHead(status, {'content-type':'application/json'}); res.end(JSON.stringify(body)); };
  fixture.server.on('request', async (req, res) => {
    const p = new URL(req.url, 'http://fixture').pathname;
    requests.push({path:p, method:req.method});
    if (p === '/api/health') return json(res, {ok:true,passwordLoginEnabled:true,googleEnabled:true,discordEnabled:true});
    if (p === '/api/state-stream') {
      res.writeHead(200, {'content-type':'text/event-stream','cache-control':'no-cache'});
      streams += 1;
      viewers.add(res);
      req.on('close', () => viewers.delete(res));
      if (autoFull) res.write(`event: full\ndata: ${JSON.stringify(fullRow(nextEye))}\n\n`);
      else res.write(': waiting\n\n');
      return;
    }
    if (telemetry && p === '/api/web-experience/telemetry' && req.method === 'POST') {
      let body = '';
      for await (const chunk of req) body += chunk;
      const events = JSON.parse(body).events;
      observatory.ingestBatch(events).forEach((result, index) => received.push({domain:events[index].domain, metric:events[index].metric, result}));
      return json(res, {ok:true}, 202);
    }
    if (p === COMMANDS && req.method === 'POST') {
      let body = '';
      for await (const chunk of req) body += chunk;
      const data = JSON.parse(body);
      if (data.action === 'odin_eye') {
        posts.push(data);
        const refusal = refuseNext;
        refuseNext = null;
        if (refusal?.wait) await refusal.wait;
        if (refusal) return json(res, refusal.body, refusal.status);
        return json(res, {command:{commandId:data.commandId,charId:9,seq:posts.length,action:'odin_eye',status:'QUEUED'}}, 202);
      }
    }
    if (p.endsWith('/controller')) return json(res, {charId:9,revision:40,available:true,ownershipState:'SERVER_AGENT',actions:{startFarm:true,stopFarm:false}});
    if ((transformAsset || countWork) && /\.(js|mjs)$/.test(p)) {
      let original = null;
      try { original = readFileSync(new URL('.' + p, dash), 'utf8'); } catch { /* Not a dashboard file: the fixture answers. */ }
      if (original !== null) {
        const counted = countWork && p === CORE ? countCore(original) : original;
        const body = transformAsset ? transformAsset(p, counted) : counted;
        if (body !== original) { res.writeHead(200, {'content-type':'text/javascript'}); return res.end(body); }
      }
    }
    return serve(req, res);
  });
  await new Promise(resolve => fixture.server.listen(0, '127.0.0.1', resolve));
  const origin = `http://127.0.0.1:${fixture.server.address().port}`;
  const browser = await sharedBrowser();
  const context = await browser.newContext({viewport, deviceScaleFactor:1, serviceWorkers:'block'});
  const page = await context.newPage(), errors = [];
  page.setDefaultTimeout(WAIT_MS);
  page.on('pageerror', error => errors.push(error.message));
  await page.route('**/*', route => new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
  await page.addInitScript(probe);
  if (storedOpen) await page.addInitScript(() => localStorage.setItem('ghostIsland.odinEye.open', '1'));
  if (clock) await page.clock.install();
  // Whether this page may upload at all is the server's answer to a login; the upload itself stays real.
  if (telemetry) await page.addInitScript(() => Object.defineProperty(globalThis, '__webExperienceTelemetryConfig', {configurable:true, get:() => ({enabled:true,eligible:true}), set() {}}));

  const close = async () => {
    await context.close();
    fixture.server.closeAllConnections();
    await new Promise(resolve => fixture.server.close(resolve));
  };
  // Conditional wait: bounded, and a timeout fails with the condition's name.
  const until = async (name, fn, timeout = countWork ? COUNT_WAIT_MS : UNTIL_MS) => {
    const deadline = Date.now() + timeout;
    let last;
    for (;;) {
      last = await fn();
      if (last) return last;
      if (Date.now() > deadline) assert.fail(`timed out waiting for ${name}: ${JSON.stringify(last)}`);
      await new Promise(resolve => setTimeout(resolve, 5));
    }
  };
  const evaluate = (...args) => page.evaluate(...args);
  const session = {
    page, posts, requests, errors, close, until, evaluate, origin, fixture,
    streams: () => streams, viewerCount: () => viewers.size, telemetry: received, observatory,
    setEpoch(value) { epoch = value; seq = 0; },
    setAutoFull(on, eye) { autoFull = on; if (arguments.length > 1) nextEye = eye; },
    refuseNext(value) { refuseNext = value; },
    full: eye => write('full', fullRow(eye)),
    delta: fieldsOnly => write('delta', {cid:9,epoch,seq:++seq,f:fieldsOnly}),
    staleDelta: fieldsOnly => write('delta', {cid:9,epoch,seq,f:fieldsOnly}),
    gapDelta: fieldsOnly => write('delta', {cid:9,epoch,seq:seq + 50,f:fieldsOnly}),
    eye: on => session.delta({eye:{on}}),
    receipt(data, status = 'CONFIRMED', reasonCode = null) {
      write('command', {characterId:9,command:{commandId:data.commandId,charId:9,seq:1,action:'odin_eye',status,reasonCode,receipt:{eye:{on:data.on},values:{eye:{on:data.on}}}}});
    },
    combat(row) { write('combat', row); },
    sight(row) { write('sight', sightRow(row)); },
    // UTF-8 length of the frame as the page receives it (Date.now() keeps its 13 digits).
    sightBytes: row => Buffer.byteLength(JSON.stringify(sightRow(row))),
    base(ss = 0, extra = {}) { session.sight({k:'base',ss,why:'OPEN',map:'prt_fild08',self:self(),...extra}); },
    ev(ss, ...ev) { session.sight({k:'ev',ss,ev}); },
    end(ss, why = 'CLOSE') { session.sight({k:'end',ss,why}); },
    raw(name, text) { for (const res of viewers) res.write(`event: ${name}\ndata: ${text}\n\n`); },
    dropStream() { for (const res of viewers) res.destroy(); },
    // Everything pushed before the marker has been handled once the page has parsed it: the stream is delivered in order.
    async settled() {
      const id = ++marker;
      write('combat', {marker:id,cid:-1});
      await until(`marker ${id}`, () => evaluate(n => globalThis.__sightProbe.marker >= n, id));
      // And a round trip, so that a POST the page issued while handling them has reached the stand-in.
      await evaluate(() => fetch('/api/health').then(response => response.text()));
    },
    diag: () => evaluate(() => globalThis.roOdinSight.diagnostics()),
    isOpen: () => evaluate(() => globalThis.roOdinSight.isOpen()),
    view: () => evaluate(() => { const v = globalThis.roOdinSight.view(performance.now() + 60000); return {open:v.open,blocked:v.blocked,map:v.map,selfId:v.selfId,ids:v.entities.map(e => e.id).sort((a, b) => a - b),lost:v.lost,nativeLost:v.nativeLost ?? 0}; }),
    eyeState: () => evaluate(() => odinDamageView.state()),
    probe: () => evaluate(() => globalThis.__sightProbe),
    click: () => page.locator('#odinEyeToggle').click({ force: true }), // R4b：過場中按鈕 disabled，照真人按下（不等可操作），收不收由產品決定
    toggleBehindLock: () => evaluate(() => odinDamageView.toggle()),
    notice: () => evaluate(() => document.querySelector('#automationNotice').textContent),
    sentCount: on => posts.filter(data => data.on === on).length,
    async waitPosts(count) { await until(`${count} odin_eye posts`, () => posts.length >= count); },
    async waitOpen() { await until('session open', session.isOpen); },
    async waitLoaded() { await until('sight link loaded', async () => (await session.diag()) !== null); },
    // Native's whole answer to an on, in its usual order: receipt, eye delta, base.
    async grant(data, entities = []) {
      session.receipt(data);
      session.eye(true);
      session.base(0);
      if (entities.length) session.ev(1, ...entities);
      await session.waitOpen();
      await session.settled();
    },
    async openEye(entities = []) {
      const before = posts.length;
      await session.click();
      await session.waitPosts(before + 1);
      await session.grant(posts.at(-1), entities);
    },
    async waitLinkless() { await until('stream up', () => viewers.size > 0); },
    async enter({gate = true} = {}) {
      await page.goto(origin, {timeout:60000});
      await page.locator('#selectEnter').click();
      // Without a full the page never reaches ready; only the button and the stream are needed then.
      if (gate) await page.waitForFunction(() => document.querySelector('#game')?.dataset.hydrationState === 'background-ready');
      else await until('stream up', () => viewers.size > 0);
      await page.locator('#game .tabs > button[data-tab="hunt"]').click();
      await page.locator('#odinEyeToggle').waitFor({state:'visible'});
      // Entering replaces the login stream, and the gate above can pass before the new one is up: a push before that reaches nobody. A marker carries no state.
      await until('stream live', () => { write('combat', {marker:++marker,cid:-1}); return evaluate(() => globalThis.__sightProbe.marker > 0); });
      // The load reruns (#579): the same conditional waits must hold with the page's CPU slowed down from here on.
      if (process.env.ODIN_SIGHT_CPU) await (await context.newCDPSession(page)).send('Emulation.setCPUThrottlingRate', {rate: Number(process.env.ODIN_SIGHT_CPU)});
    },
  };
  return session;
}
