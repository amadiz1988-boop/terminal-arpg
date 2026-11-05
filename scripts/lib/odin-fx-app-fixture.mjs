// Real app.js wiring for the Odin FX tests. The page fragments (presentCombatCue, the eye mount's onMount/playEffect
// lines, connectCombatCues, combatSoundBuffer, reportCombatSound) are cut out of the product app.js text and run in a VM;
// combat-audio, combat-act-profile and damage-fx-view are the real modules. Only the page host (audio context, asset
// fetch, preferences, document) is faked. The fixture's own timeline->eye subscription is neutered so the eye can be
// reached ONLY through the app's presentCombatCue.
import vm from 'node:vm';
import { readFileSync } from 'node:fs';
import * as combatAudio from '../../ops/ro-stack/dashboard/combat-audio.mjs';
import * as combatProfile from '../../ops/ro-stack/dashboard/combat-act-profile.mjs';
import * as damageFx from '../../ops/ro-stack/dashboard/damage-fx-view.mjs';
import { realData } from './odin-fx-fixture.mjs';

const appPath = new URL('../../ops/ro-stack/dashboard/app.js', import.meta.url);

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

export function attachOdinApp(h, { soundVolume = 80, master = .5 } = {}) {
  const app = readFileSync(appPath, 'utf8'); // read through fs so memory mutants can alter it
  const prefs = { soundEnabled: true, muted: false, soundVolume, damageFloatsEnabled: true, master };
  const urls = [], starts = [], gains = [], reports = [], forwarded = [], records = [];
  const context = { state: 'running', currentTime: 5, destination: {},
    createBufferSource() { return { connect() {}, start(when) { starts.push({ source: this, when, buffer: this.buffer }); } }; },
    createGain() { const node = { gain: { value: 0 }, connect() {}, disconnect() {} }; gains.push(node); return node; },
    decodeAudioData: async () => ({ duration: .25 }) };
  const document = Object.assign(Object.create(h.document), { documentElement: { dataset: {} },
    dispatchEvent(event) { if (event.type === 'ro-combat-sound') reports.push(event.detail); } });
  const sandbox = vm.createContext({ console, URL, Map, Set, Number, Math, Promise,
    document, performance: { now: h.now }, requestAnimationFrame: h.options.requestAnimationFrame,
    $: key => key === '#damageFloatLayer' ? h.log : null, playerWebObservability: { record(...args) { records.push(args); } },
    CustomEvent: class { constructor(type, init) { this.type = type; this.detail = init.detail; } },
    roOdinFxData: realData, __context: context, __prefs: prefs,
    __read: async url => { urls.push(url); return { arrayBuffer: async () => new ArrayBuffer(4) }; } });
  const mountLines = line(app, /^\s*onMount: .*$/m) + '\n' + line(app, /^\s*fx: \{ diagnose.*$/m) + '\n' + line(app, /^\s*playEffect: .*$/m);
  const exported = vm.runInContext(`
    const window = globalThis, officialCombatSoundRoot = '/ro/client/sfx/official';
    window.roAssetResolver = { lookAsset: () => ({ valid: false }) };
    let combatAudioContext = __context, combatCueSinks = null;
    const audioPrefs = __prefs, masterGain = () => __prefs.master, readClassicAsset = __read;
    const gameEntryBootstrap = { character: { accountId: 10 } }, lastState = { character: { look: null } };
    ${app.slice(app.indexOf('let odinDamageView = null;'), app.indexOf('\n', app.indexOf('let odinDamageView = null;')))}
    ${extract(app, 'combatSoundBuffer')}
    ${extract(app, 'reportCombatSound')}
    ${extract(app, 'connectCombatCues')}
    ${extract(app, 'presentCombatCue')}
    const mountOptions = {
      ${mountLines}
    };
    ({ mountOptions, connect: (timeline, audio, profile, damage) => connectCombatCues(timeline, audio, profile, damage) });
  `, sandbox);

  // The fixture's direct timeline->eye line is replaced; the app wrapper is the only caller of the real eye.
  const eye = h.eye, realOnCombatCue = eye.onCombatCue.bind(eye);
  eye.onCombatCue = () => {};
  const view = { isOpen: () => eye.isOpen(), damageLayer: () => eye.damageLayer(), projectDamage: (...a) => eye.projectDamage(...a),
    onCombatCue: cue => { forwarded.push(cue); return realOnCombatCue(cue); } };
  exported.mountOptions.onMount(view);
  h.options.playEffect = exported.mountOptions.playEffect; // eye reads options.playEffect lazily
  h.sink.diagnose = exported.mountOptions.fx.diagnose; // the engine's diagnostics reach the app's real mount option
  exported.connect(h.timeline, combatAudio, combatProfile, damageFx);
  const fxUrl = realData.assets['data/wav/effect/ef_hit2.wav'];
  return { prefs, urls, starts, gains, reports, forwarded, fxUrl, fxRecords: () => records.filter(([, metric]) => metric.startsWith('odin_fx_')),
    fxStarts: () => reports.filter(r => r.started && r.key === fxUrl) };
}
