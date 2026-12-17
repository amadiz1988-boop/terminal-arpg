// Real app.js wiring for the Odin FX tests. The page fragments (presentCombatCue, the eye mount's onMount/playEffect
// lines, connectCombatCues, combatSoundBuffer, reportCombatSound) are cut out of the product app.js text and run in a VM;
// combat-audio, combat-act-profile and damage-fx-view are the real modules. Only the page host (audio context, asset
// fetch, preferences, document) is faked. The fixture's own timeline->eye subscription is neutered so the eye can be
// reached ONLY through the app's presentCombatCue. Telemetry is real at both ends: player-web-observability.js builds and batches the body, and
// that body goes through the server's real observatory ingest. Only the POST itself is skipped.
import vm from 'node:vm';
import { readFileSync } from 'node:fs';
import * as combatAudio from '../../ops/ro-stack/dashboard/combat-audio.mjs';
import * as combatProfile from '../../ops/ro-stack/dashboard/combat-act-profile.mjs';
import * as damageFx from '../../ops/ro-stack/dashboard/damage-fx-view.mjs';
import { createPlayerWebObservatory } from '../../ops/ro-stack/web-experience/player-web-observatory.mjs';
import { realData } from './odin-fx-fixture.mjs';
import { playerPageSource } from './player-page-source.mjs';

const appPath = new URL('../../ops/ro-stack/dashboard/app.js', import.meta.url);
const telemetryPath = new URL('../../ops/ro-stack/dashboard/player-web-observability.js', import.meta.url);

// The real page client in a VM of its own globals; a click flushes it (its only flush while the page stays visible).
function realTelemetry(now) {
  const listeners = new Map(), bodies = [];
  let last = null;
  const sandbox = vm.createContext({ URL, Date, Math, Number, String, Map, Promise, encodeURIComponent,
    JSON: { stringify(value) { return last = JSON.stringify(value); } },
    __webExperienceTelemetryConfig: { enabled: true, eligible: true }, sessionStorage: { getItem: () => 'session_fx', setItem() {} },
    location: { pathname: '/game', hash: '#hunt' }, document: { visibilityState: 'visible' }, performance: { getEntriesByType: () => [] },
    addEventListener: (type, fn) => listeners.set(type, fn), requestAnimationFrame() {}, setInterval() {},
    CommandTracking: { scope: () => ({ signal: {}, abort() {} }), boundedAsset() { bodies.push(last); return Promise.resolve(); } } });
  vm.runInContext(readFileSync(telemetryPath, 'utf8'), sandbox);
  const observatory = createPlayerWebObservatory({ now });
  return { record: sandbox.playerWebObservability.record, observatory,
    deliver() { listeners.get('click')(); return bodies.splice(0).flatMap(body => JSON.parse(body).events.map(event => ({ metric: event.metric, ...observatory.ingest(event) }))); } };
}

function extract(app, name) {
  const start = app.indexOf(`function ${name}(`);
  if (start < 0) throw new Error(`app.js lacks function ${name}`);
  return app.slice(start, app.indexOf('\n}', start) + 2);
}
function line(app, pattern) {
  const found = app.match(pattern);
  if (!found) throw new Error(`app.js lacks ${pattern}`);
  return found[0];
}

// mounted: false is a page whose odin-eye.js never loaded (no onMount); accountId is the bootstrap's, null before it arrives.
// live: the state push's minimap snapshot (app.js minimapLive), null until a state arrives; a closed eye reads its cells (Q4).
// bootstrap: app.js gameEntryBootstrap as a whole (null before the game is entered); the default carries accountId.
export function attachOdinApp(h, { soundVolume = 80, master = .5, soundView, look = null, lookAsset = () => ({ valid: false }), mounted = true, accountId = 10, live = null, bootstrap = { character: { accountId } } } = {}) {
  const app = playerPageSource(); // read through fs so memory mutants can alter it
  const prefs = { soundEnabled: true, muted: false, soundVolume, damageFloatsEnabled: true, master };
  const urls = [], starts = [], gains = [], reports = [], forwarded = [], records = [], telemetry = realTelemetry(h.now);
  const context = { state: 'running', currentTime: 5, destination: {},
    createBufferSource() { return { connect() {}, start(when) { starts.push({ source: this, when, buffer: this.buffer }); } }; },
    createGain() { const node = { gain: { value: 0 }, connect() {}, disconnect() {} }; gains.push(node); return node; },
    decodeAudioData: async () => ({ duration: .25 }) };
  const document = Object.assign(Object.create(h.document), { documentElement: { dataset: {} },
    dispatchEvent(event) { if (event.type === 'ro-combat-sound') reports.push(event.detail); } });
  const sandbox = vm.createContext({ console, URL, Map, Set, Number, Math, Promise,
    document, performance: { now: h.now }, requestAnimationFrame: h.options.requestAnimationFrame,
    $: key => key === '#damageFloatLayer' ? h.log : null, playerWebObservability: { record(...args) { records.push(args); telemetry.record(...args); } },
    CustomEvent: class { constructor(type, init) { this.type = type; this.detail = init.detail; } },
    roOdinFxData: realData, __bootstrap: bootstrap, __live: live, __context: context, __prefs: prefs, __look: look, __lookAsset: lookAsset,
    __read: async url => { urls.push(url); return { arrayBuffer: async () => new ArrayBuffer(4) }; } });
  // R3: the eye's own FX engine (and its mount line fx: { diagnose }) is archived (archive/self-written/odin-fx-engine.mjs).
  const mountLines = [/^\s*onMount: .*$/m, /^\s*playEffect: .*$/m, /^\s*soundCell: .*$/m, /^\s*diagnose: \(metric, count, context\) => .*$/m].map(pattern => line(app, pattern)).join('\n');
  const exported = vm.runInContext(`
    const window = globalThis, officialCombatSoundRoot = '/ro/client/sfx/official';
    window.roAssetResolver = { lookAsset: __lookAsset };
    let combatAudioContext = __context, combatCueSinks = null, minimapLive = __live;
    const audioPrefs = __prefs, masterGain = () => __prefs.master, readClassicAsset = __read;
    const gameEntryBootstrap = __bootstrap, lastState = { character: { look: __look } };
    ${app.slice(app.indexOf('let odinDamageView = null;'), app.indexOf('\n', app.indexOf('let odinDamageView = null;')))}
    ${extract(app, 'combatSoundBuffer')}
    ${extract(app, 'reportCombatSound')}
    ${extract(app, 'connectCombatCues')}
    ${extract(app, 'presentCombatCue')}
    const mountOptions = {
      ${mountLines}
    };
    ({ mountOptions, connect: (timeline, audio, profile, damage, view) => connectCombatCues(timeline, audio, profile, damage, view) });
  `, sandbox);

  // The fixture's direct timeline->eye line is replaced; the app wrapper is the only caller of the real eye.
  const eye = h.eye, realOnCombatCue = eye.onCombatCue.bind(eye);
  eye.onCombatCue = () => {};
  const view = { isOpen: () => eye.isOpen(), damageLayer: () => eye.damageLayer(), projectDamage: (...a) => eye.projectDamage(...a), trackDamage: (...a) => eye.trackDamage(...a),
    onCombatCue: cue => { forwarded.push(cue); return realOnCombatCue(cue); } };
  if (mounted) exported.mountOptions.onMount(view);
  h.options.playEffect = exported.mountOptions.playEffect; // eye reads options.playEffect lazily
  h.options.soundCell = exported.mountOptions.soundCell; // and options.soundCell
  h.sink.diagnose = exported.mountOptions.fx?.diagnose; // the engine's diagnostics reach the app's real mount option
  h.sink.timeline = exported.mountOptions.diagnose; // and the timeline's its createCombatLog option
  exported.connect(h.timeline, combatAudio, combatProfile, damageFx, soundView);
  const fxUrl = realData.assets['data/wav/effect/ef_hit2.wav'];
  return { prefs, urls, starts, gains, reports, forwarded, fxUrl, telemetry, records, fxRecords: () => records.filter(([, metric]) => metric.startsWith('odin_fx_')),
    fxStarts: () => reports.filter(r => r.started && r.key === fxUrl) };
}
