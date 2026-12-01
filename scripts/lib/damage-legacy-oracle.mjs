// G8L-211 odin G1 test oracle (M71): the REAL roBrowserLegacy Renderer/Effects/Damage.js, the whole module (init, add, render), run from the
// read-only snapshot (ODIN_LEGACY_ROOT, default below, as the other Legacy differentials). Each thing it paints is recorded and normalised.
// Chain (Native event -> packet -> Legacy handler -> Damage.add), so the comparison starts at Legacy's own entry and not at a helper of ours.
// Line numbers: Legacy 00018f7 (this snapshot; Damage.js is byte-identical in b6ee6af5, Entity.js is 16 lines longer here), Native 9d3cf713,
// PACKETVER 20211103 (Native src/config/packets.hpp:16).
//   ATTACK_ACT from Native src/map/clif.cpp:5244 clif_damage -> :5276 PACKET_ZC_NOTIFY_ACT, header 0x8c8 (src/map/packets.hpp:1412-1426)
//     -> Legacy Network/PacketStructure.js:10924-10936 NOTIFY_ACT3 (damage :10930, count :10932, action :10933, leftDamage :10934)
//     -> Legacy Network/PacketRegister.js:651 `0x8c8: PACKET.ZC.NOTIFY_ACT3` (:41 0x8a NOTIFY_ACT and :428 0x2e1 NOTIFY_ACT2 are the older headers;
//     all three are hooked to the same handler) -> Engine/MapEngine/Entity.js:3018-3020 hookPacket -> onEntityAction (:590):
//     `case 10: type = Damage.TYPE.CRIT` (:737-738), `Damage.add(pkt.damage, target, Renderer.tick + pkt.attackMT, srcWeapon, type)` (:741),
//     `target = pkt.damage ? dstEntity : srcEntity` (:716), `case 13: type = Damage.TYPE.CRIT` (:754-755),
//     running totals `Damage.TYPE.COMBO` (:773, :782), final totals `Damage.TYPE.COMBO | Damage.TYPE.COMBO_FINAL` (:789, :797).
//   ATTACK_ACT from Native src/map/clif.cpp:6059 clif_skill_damage -> :6063 PACKET_ZC_NOTIFY_SKILL, header 0x1de (src/map/packets_struct.hpp:4657-4671)
//     -> Legacy Network/PacketStructure.js:7130-7142 NOTIFY_SKILL2 (damage :7137, count :7139, action :7140)
//     -> Legacy Network/PacketRegister.js:262 `0x1de: PACKET.ZC.NOTIFY_SKILL2` (:130 0x114 NOTIFY_SKILL is the older header)
//     -> Engine/MapEngine/Entity.js:3035-3037 hookPacket -> onEntityUseSkillToAttack (:1547), `if (pkt.damage && target && ...)` (:1673): blue single hit
//     `Damage.TYPE.COMBO_B | (i + 1 === pkt.count ? Damage.TYPE.COMBO_FINAL : 0)` (:1686-1693), plain `Damage.add(pkt.damage / pkt.count, target, startTick, srcWeapon)` (:1696),
//     totals `(isBlueCombo ? Damage.TYPE.COMBO_B : Damage.TYPE.COMBO) | (i + 1 === pkt.count ? Damage.TYPE.COMBO_FINAL : 0)` (:1707-1708).
// G1 changes only what happens after Damage.add (texture, colour multiplier, digit layout), so cue -> Damage.add arguments are legacyTypeOf()
// below, one row per call site above; the cue classification itself is test-g211-damage-view.mjs "M03 ATTACK_ACT -> view".
// Stubs are leaves only: GL, the .spr/.act decoders (frame sizes are the runtime PNG sizes), sound, EffectManager, preferences.
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';

const src = `${(process.env.ODIN_LEGACY_ROOT || 'E:/codex-task-data/upstream/roBrowserLegacy').replaceAll('\\', '/')}/src`;
export const legacyDamageMissing = existsSync(`${src}/Renderer/Effects/Damage.js`) ? false
  : `Legacy differential not run: ${src} is not on this machine (set ODIN_LEGACY_ROOT)`;

// Runtime PNG sizes = .spr frame sizes (measured for G1; the digits are test-g211-damage-bounds-browser.mjs SIZES).
const DIGIT = [[8, 11], [6, 11], [8, 11], [10, 13], [10, 13], [10, 13], [10, 13], [10, 13], [10, 13], [10, 13]];
const MSG = [[49, 16], [67, 16], [112, 18], [70, 60], [27, 24], [38, 8]];
export const sprFrameSize = (spr, frame) => (/msg\.spr$/.test(spr) ? MSG : DIGIT)[frame];

class FakeCanvas {
  draws = []; #w = 0; #h = 0;
  get width() { return this.#w; } set width(value) { this.#w = value; this.draws = []; } // resizing a canvas clears it
  get height() { return this.#h; } set height(value) { this.#h = value; this.draws = []; }
  getContext() {
    return { drawImage: (source, x, y) => this.draws.push({ tag: source.tag, x, y }), clearRect: () => { this.draws = []; } };
  }
}
export class LegacyEntity { static TYPE_PC = 0; static TYPE_MOB = 5; }

let loaded = null;
export const loadLegacyDamage = () => loaded ??= importLegacyDamage();
async function importLegacyDamage() {
  const world = { clock: 0, drawn: [], spams: [] }, texture = { current: null };
  const gl = { TEXTURE_2D: 1, createTexture: () => ({}), bindTexture: (_, t) => { texture.current = t; }, texParameteri() {}, generateMipmap() {}, deleteTexture() {},
    // the upload freezes what the canvas holds now: Damage.add reuses one canvas for every number (Damage.js:446-469)
    texImage2D: (...args) => { const canvas = args.at(-1); texture.current.canvas = { width: canvas.width, height: canvas.height, draws: canvas.draws.slice() }; } };
  const SpriteRenderer = { position: [0, 0, 0], size: [0, 0], offset: [0, 0], image: {}, color: { value: null, set(c) { this.value = [...c]; } },
    bind3DContext() {}, unbind() {}, runWithDepth: (a, b, c, draw) => draw(),
    render() { world.drawn.push({ texture: this.image.texture, size: [...this.size], position: [...this.position], offset: [...this.offset], color: this.color.value }); } };
  const frameOf = (file, frame) => { // Damage.js:39-41 names its files in EUC-KR bytes
    const spr = new TextDecoder('euc-kr').decode(Buffer.from(file, 'latin1')), [width, height] = sprFrameSize(spr, frame);
    return { width, height, tag: [spr, frame] };
  };
  const leaves = { gl, SpriteRenderer, LegacyEntity,
    // The real toPowerOfTwo, its text cut from Utils/WebGL.js (the module itself pulls in the GL texture loader).
    WebGL: { toPowerOfTwo: new Function(`return ${/function toPowerOfTwo\(num\) \{[^}]+\}/.exec(readFileSync(`${src}/Utils/WebGL.js`, 'utf8'))[0]}`)() },
    Client: { getFiles: (files, done) => done(...files) }, // the decoders below receive the path in place of the bytes
    Sprite: class { constructor(file) { this.file = file; } getCanvasFromFrame(frame) { return frameOf(this.file, frame); } },
    // N23 (gap audit): the layer scale of the number .act is not extracted yet; 1.0 here, declared, not part of G1.
    Action: class { actions = [{ animations: [{ layers: [{ scale: [1, 1] }] }] }]; },
    Configs: { get: () => false }, Renderer: { gl, get tick() { return world.clock; } }, MapPreferences: { miss: true }, GraphicsSettings: {},
    DB: { getJobHitSound: () => null, getWeaponHitSound: () => null }, Sound: { playPosition() {} }, MemoryManager: { remove() {} },
    EffectManager: { spam: effect => world.spams.push(effect) }, PACKETVER: { value: 20211103 } };
  globalThis.__damageLegacy = leaves;
  const stubs = Object.fromEntries(Object.entries({ 'Utils/WebGL.js': 'WebGL', 'Core/Client.js': 'Client', 'Core/Configs.js': 'Configs', 'Loaders/Sprite.js': 'Sprite',
    'Loaders/Action.js': 'Action', 'Renderer/Renderer.js': 'Renderer', 'Renderer/SpriteRenderer.js': 'SpriteRenderer', 'Preferences/Map.js': 'MapPreferences',
    'DB/DBManager.js': 'DB', 'Audio/SoundManager.js': 'Sound', 'Renderer/EffectManager.js': 'EffectManager', 'Core/MemoryManager.js': 'MemoryManager',
    'Renderer/Entity/Entity.js': 'LegacyEntity', 'Preferences/Graphics.js': 'GraphicsSettings', 'Network/PacketVerManager.js': 'PACKETVER',
  }).map(([specifier, key]) => [specifier, `export default globalThis.__damageLegacy.${key};`]));
  const stubUrl = 'damage-legacy-stub:///', realUrl = pathToFileURL(`${src}/Renderer/Effects/Damage.js`).href;
  registerHooks({
    resolve(specifier, context, next) {
      if (context.parentURL !== realUrl) return next(specifier, context);
      assert.ok(Object.hasOwn(stubs, specifier), `Damage.js imports ${specifier}: no stub for it`);
      return { url: `${stubUrl}${specifier}`, shortCircuit: true };
    },
    load(url, context, next) {
      if (url.startsWith(stubUrl)) return { format: 'module', source: stubs[url.slice(stubUrl.length)], shortCircuit: true };
      if (url === realUrl) return { format: 'module', source: readFileSync(fileURLToPath(url), 'utf8'), shortCircuit: true };
      return next(url, context);
    },
  });
  // Damage.js:30-33,196 reads these two browser globals while it loads and builds its msg canvases; they are taken away again afterwards.
  const had = { window: globalThis.window, document: globalThis.document };
  globalThis.window = { devicePixelRatio: 1 };
  globalThis.document = { createElement: () => new FakeCanvas() };
  try {
    const { default: Damage } = await import(realUrl);
    Damage.init(gl); // the real loader: six msg and six bluemsg frames become textures (Damage.js:192-256)
    return { Damage, gl, world };
  } finally {
    for (const [key, value] of Object.entries(had)) { if (value === undefined) delete globalThis[key]; else globalThis[key] = value; }
  }
}

// The type bits each Legacy call site hands to Damage.add for this cue (lines in the header).
export function legacyTypeOf(cue, TYPE) {
  const final = cue.final ? TYPE.COMBO_FINAL : 0;
  if (cue.kind === 'combo') return (cue.blue ? TYPE.COMBO_B : TYPE.COMBO) | final; // Entity.js:773,797,1707-1708
  if (cue.facts.skl > 0) return cue.blue ? TYPE.COMBO_B | final : 0; // Entity.js:1693,1696
  return cue.facts.ty === 10 || cue.facts.ty === 13 ? TYPE.CRIT : 0; // Entity.js:737-741,754-755,806
}

// One Legacy paint, normalised. A texture is a power-of-two canvas with its frames centred in it (Damage.js:199-207,443-463), so the
// multiplier on a frame's own pixels is quad size / canvas size. xs: where each frame starts, from the first one.
export function legacyPaint(draw) {
  const { canvas } = draw.texture, [first] = canvas.draws;
  return { frames: canvas.draws.map(d => d.tag), xs: canvas.draws.map(d => d.x - first.x), scale: draw.size[0] / canvas.width, scaleY: draw.size[1] / canvas.height,
    offset: draw.offset, rgb: draw.color.slice(0, 3), alpha: draw.color[3] };
}
