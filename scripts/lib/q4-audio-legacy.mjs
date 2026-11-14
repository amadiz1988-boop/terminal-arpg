// G8L-211 Q4 test oracle (M71): the REAL roBrowserLegacy audio code, run from the read-only snapshot (ODIN_LEGACY_ROOT, default below,
// as the other Legacy differentials). Whole modules: Audio/SoundManager.js, Audio/BGM.js, Preferences/Audio.js, Utils/gl-matrix.js.
// DB/DBManager.js and Renderer/MapRenderer.js pull in the whole client, so their statements are cut from the file text and run as
// they are (as damage-legacy-oracle.mjs does for toPowerOfTwo):
//   DBManager.js loadTable (:4719-4749), its call for data/mp3nametable.txt (:558-567), getMap (:3137-3141)
//   MapRenderer.js onMapComplete (:596-607): currentMap -> worldResource -> DB.getMap -> BGM.play((mapInfo && mapInfo.mp3) || '01.mp3')
// Stubs are leaves only: the file loader, fetch, the AudioContext, the <audio> element, the stored preferences (Core/Preferences.get
// answers the defaults it is given, which is what a first visit gets), the text decoder (latin1: the table's names are ASCII).
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { pathToFileURL } from 'node:url';
import { compileFunction } from 'node:vm';

const src = `${(process.env.ODIN_LEGACY_ROOT || 'E:/codex-task-data/upstream/roBrowserLegacy').replaceAll('\\', '/')}/src`;
export const legacyAudioMissing = existsSync(`${src}/Audio/SoundManager.js`) ? false
  : `Legacy differential not run: ${src} is not on this machine (set ODIN_LEGACY_ROOT)`;

const STUBS = {
  'Core/Client.js': 'export default globalThis.__q4Legacy.Client;',
  'Core/MemoryManager.js': 'export default globalThis.__q4Legacy.Memory;',
  'Engine/SessionStorage.js': 'export default globalThis.__q4Legacy.Session;',
  'Core/Preferences.js': 'export default globalThis.__q4Legacy.Preferences;',
};
const REAL = /^(?:Audio|Preferences|Utils|Vendors)\//;

let loaded = null;
export const loadLegacyAudio = () => loaded ??= importLegacyAudio();
async function importLegacyAudio() {
  const world = { started: [], bgmLoads: [], bgmAudio: null, context: null };
  class FakeAudioContext {
    state = 'running'; destination = {};
    constructor() { world.context = this; }
    resume() { return Promise.resolve(); }
    decodeAudioData(data, ok) { ok({ duration: .05 }); }
    createGain() { return { gain: { value: 0 }, connect() {}, disconnect() {} }; }
    createBufferSource() {
      const source = { buffer: null, onended: null, gainNode: null, connect(node) { source.gainNode = node; }, stop() {},
        start() { world.started.push({ gain: source.gainNode.gain.value, source }); } };
      return source;
    }
  }
  const audio = { loop: false, src: '', volume: 0, currentTime: 0, paused: true, canPlayType: () => 'probably', addEventListener() {},
    play() { audio.paused = false; return Promise.resolve(); }, pause() { audio.paused = true; } };
  world.bgmAudio = audio;
  globalThis.window = Object.assign(globalThis.window ?? {}, { AudioContext: FakeAudioContext, addEventListener() {} });
  globalThis.document = Object.assign(globalThis.document ?? {}, { createElement: () => audio });
  globalThis.fetch = async () => ({ arrayBuffer: async () => new ArrayBuffer(4) });
  globalThis.__q4Legacy = {
    Client: { loadFile(path, onload) { if (path.startsWith('BGM/')) world.bgmLoads.push(path); onload(`blob:${path}`); } },
    Memory: { search: () => [], remove() {} },
    Session: { Entity: { position: [0, 0, 0] } },
    Preferences: { get: (name, defaults) => Object.assign(structuredClone(defaults), { save() {} }), save() {} }, // the real one hands back an object with save()
  };
  registerHooks({
    resolve(specifier, context, next) {
      if (Object.hasOwn(STUBS, specifier)) return { url: 'data:text/javascript,' + encodeURIComponent(STUBS[specifier]), shortCircuit: true };
      if (REAL.test(specifier)) return { url: pathToFileURL(`${src}/${specifier}`).href, shortCircuit: true };
      return next(specifier, context);
    },
  });
  const [{ default: Sound }, { default: BGM }, { default: Preferences }] = await Promise.all([
    import(pathToFileURL(`${src}/Audio/SoundManager.js`).href), import(pathToFileURL(`${src}/Audio/BGM.js`).href),
    import(pathToFileURL(`${src}/Preferences/Audio.js`).href)]);
  BGM.init(); // BGM.setAvailableExtensions -> init (:38-48): the element loops

  let serial = 0;
  const settle = async () => { for (let i = 0; i < 8; i++) await new Promise(resolve => setImmediate(resolve)); };
  // One sound through the real SoundManager; its gain, or null when nothing started. Every probe is its own file, so the same-file
  // 100 ms rule (:155) never joins two probes. method: 'playPosition' | 'play'; args: what follows the file name.
  async function gainOf(method, listener, ...args) {
    globalThis.__q4Legacy.Session.Entity.position = listener;
    const before = world.started.length;
    Sound[method](`q4-probe-${++serial}.wav`, ...args);
    await settle();
    return world.started.length > before ? world.started.at(-1).gain : null;
  }

  // ---- data/mp3nametable.txt -> MapTable -> the BGM a map plays ------------------------------------------------------------
  const legacyText = file => readFileSync(`${src}/${file}`, 'utf8').replaceAll('\r\n', '\n');
  const db = legacyText('DB/DBManager.js'), renderer = legacyText('Renderer/MapRenderer.js');
  const cut = (text, pattern, what) => { const found = pattern.exec(text); assert.ok(found, `Legacy text not found: ${what}`); return found[0]; };
  const loadTableText = cut(db, /function loadTable\(filename, separator, size, callback, onEnd, useCharPage = false\) \{[\s\S]*?\n\}\n/, 'loadTable');
  const callText = cut(db, /loadTable\(\s*'data\/mp3nametable\.txt',[\s\S]*?onLoad\(\)\s*\);/, 'the mp3nametable call');
  const getMapText = cut(db, /static getMap\(mapname\) \{[\s\S]*?\n\t\}/, 'getMap').replace('static getMap', 'function getMap');
  const mapLines = [/const worldResource = this\.currentMap\.replace\(\/\\\.gat\$\/i, '\.rsw'\);/, /const mapInfo = DB\.getMap\(worldResource\);/,
    /BGM\.play\(\(mapInfo && mapInfo\.mp3\) \|\| '01\.mp3'\);/].map((pattern, index) => cut(renderer, pattern, `onMapComplete line ${index}`));
  // The table a client file makes: MapTable as DB.init fills it from this one file.
  function mapTable(bytes) {
    const MapTable = {};
    const Client = { loadFile: (filename, onload) => onload(bytes) };
    const TextEncoding = { decode: data => Buffer.from(data).toString('latin1') };
    compileFunction(`${loadTableText}\n${callText}`, ['MapTable', 'Client', 'TextEncoding', 'userCharpage', 'onLoad', 'console'])(
      MapTable, Client, TextEncoding, null, () => () => {}, { log() {} });
    return MapTable;
  }
  const onMapComplete = compileFunction(mapLines.join('\n'), ['DB', 'BGM']);
  // A fresh player for one sequence of maps (`name.gat`, as MapRenderer.currentMap is): what BGM.play loaded, in order. The
  // element is "playing" after each load, as it is in a page.
  function bgmOf(table, maps) {
    const DB = { getMap: compileFunction(`${getMapText}\nreturn getMap;`, ['MapTable'])(table) };
    BGM.filename = null; BGM.cache = { filename: null, currentTime: 0 }; audio.paused = true; audio.src = '';
    const out = [];
    for (const map of maps) {
      const before = world.bgmLoads.length;
      onMapComplete.call({ currentMap: `${map}.gat` }, DB, BGM);
      out.push(world.bgmLoads.length > before ? world.bgmLoads.at(-1) : null);
    }
    return out;
  }
  return { Sound, BGM, Preferences, world, gainOf, mapTable, bgmOf, settle };
}
