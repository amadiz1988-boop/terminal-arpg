// roBrowserLegacy 00018f7, the real modules (M71): Loaders/Sprite.js, Loaders/Action.js, Renderer/Effects/TwoDEffect.js,
// Renderer/Entity/EntityAttachments.js and EntityRender.js renderLayer are imported as they are. Only what they draw with is a stand-in:
// SpriteRenderer records each render() call, Client hands out the files the test decoded with the real loaders, Camera/Renderer hold numbers.
// Every other import is an inert stand-in (a callable proxy) that the code paths compared here never read.
import { existsSync, readFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { spawnSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';

export const legacyRoot = (process.env.ODIN_LEGACY_ROOT || 'E:/codex-task-data/upstream/roBrowserLegacy').replaceAll('\\', '/');
const src = `${legacyRoot}/src`;
export function legacyMissing() {
  if (!existsSync(`${src}/Renderer/Effects/TwoDEffect.js`)) return `Legacy differential not run: ${src} is not on this machine`;
  const env = { ...process.env }; delete env.NODE_TEST_CONTEXT;
  const head = spawnSync('git', ['-C', legacyRoot, 'rev-parse', 'HEAD'], { env, encoding: 'utf8', windowsHide: true });
  return head.status === 0 && head.stdout.startsWith('00018f7') ? false : `Legacy differential not run: ${legacyRoot} is not the 00018f7 checkout`;
}

// Real: the loaders, their BinaryReader/Struct, gl-matrix and the three files under test. Stand-ins read globalThis.__k6aLegacy[specifier].
const REAL = new Set(['Loaders/Sprite.js', 'Loaders/Action.js', 'Utils/BinaryReader.js', 'Utils/Struct.js',
  'Renderer/Effects/TwoDEffect.js', 'Renderer/Entity/EntityAttachments.js', 'Renderer/Entity/EntityRender.js']);
const STUB = 'odin-k6a-legacy-stub:///';
let installed = false;
function install() {
  if (installed) return;
  installed = true;
  const srcUrl = pathToFileURL(src).href;
  registerHooks({
    resolve(specifier, context, next) {
      let path = null;
      if (/^[A-Z]\w*\//.test(specifier) && existsSync(`${src}/${specifier}`)) path = specifier;
      else if (specifier.startsWith('./') && context.parentURL?.startsWith(srcUrl)) {
        const parent = fileURLToPath(context.parentURL).replaceAll('\\', '/'), base = parent.slice(src.length + 1, parent.lastIndexOf('/') + 1);
        if (existsSync(`${src}/${base}${specifier.slice(2)}`)) path = base + specifier.slice(2);
      }
      if (!path) return next(specifier, context);
      return { url: REAL.has(path) ? pathToFileURL(`${src}/${path}`).href : `${STUB}${path}`, shortCircuit: true };
    },
    load(url, context, next) {
      if (url.startsWith(STUB)) {
        const specifier = url.slice(STUB.length), text = readFileSync(`${src}/${specifier}`, 'latin1');
        const names = [...new Set([...text.matchAll(/^export\s+(?:async\s+)?(?:const|let|var|function\*?|class)\s+([A-Za-z_$][\w$]*)/gm)].map(m => m[1]))];
        const pick = `const given = globalThis.__k6aLegacy?.[${JSON.stringify(specifier)}];
          const inert = () => new Proxy(function () {}, { get: (_, key) => key === Symbol.toPrimitive ? () => 0 : inert(), apply: () => inert(), construct: () => ({}) });`;
        return { format: 'module', shortCircuit: true, source: `${pick}\nexport default given ?? inert();\n${names.map(name => `export const ${name} = given?.${name} ?? inert();`).join('\n')}` };
      }
      if (url.startsWith(srcUrl)) return { format: 'module', shortCircuit: true, source: readFileSync(fileURLToPath(url), 'latin1') };
      return next(url, context);
    },
  });
}

// What the compared code draws with: one set of stand-ins for the process (the modules bind them once at import); legacyScene() clears their state.
// render() snapshots the fields RBL's SpriteRenderer.js:57-104 sends as uniforms.
const rendered = [], files = new Map();
const SpriteRenderer = { position: new Float32Array(3), offset: new Float32Array(2), size: new Float32Array(2), color: new Float32Array(4), angle: 0,
  xSize: 5, ySize: 5, zIndex: 0, depth: 0, shadow: 1, image: { texture: null, palette: null, size: new Float32Array(2) },
  runWithDepth: (_a, _b, _c, fn) => fn(), flushBatch() {}, bind3DContext() {}, unbind() {},
  render() { rendered.push({ position: Array.from(this.position), offset: Array.from(this.offset), size: Array.from(this.size), color: Array.from(this.color), angle: this.angle, texture: this.image.texture }); } };
const Client = { loadFile: (name, onLoad) => { if (onLoad) onLoad(name); return files.get(name) ?? null; } };
const Renderer = { tick: 0 }, Camera = { angle: [240, 0], direction: 0 };
globalThis.__k6aLegacy = { 'Renderer/SpriteRenderer.js': SpriteRenderer, 'Core/Client.js': Client, 'Renderer/Renderer.js': Renderer, 'Renderer/Camera.js': Camera,
  'Renderer/Entity/EntityComposer.js': { capture: () => false }, 'Renderer/Map/Ground.js': { getShadowFactor: () => 1 },
  'Loaders/wasm/paletteConvert.js': { getPaletteConvertWasm: () => null }, 'Loaders/wasm/spriteCompile.js': { getSpriteCompileWasm: () => null } };
export function legacyScene() {
  rendered.length = 0; files.clear(); Renderer.tick = 0;
  return { rendered, SpriteRenderer, Client, Renderer, Camera, files };
}

let modules;
export async function loadLegacy() {
  install();
  globalThis.self ??= globalThis; // Utils/BinaryReader.js:24 writes SEEK_* on self (a worker) or window.
  const at = path => import(pathToFileURL(`${src}/${path}`).href);
  modules ??= Promise.all(['Loaders/Sprite.js', 'Loaders/Action.js', 'Renderer/Effects/TwoDEffect.js', 'Renderer/Entity/EntityAttachments.js', 'Renderer/Entity/EntityRender.js'].map(at))
    .then(([Sprite, Action, TwoD, Attachments, Render]) => ({ SPR: Sprite.default, ACT: Action.default, TwoDEffect: TwoD.default, twoDAlpha: TwoD.twoDAlpha,
      attachments: Attachments.default, render: Render.default }));
  return modules;
}

// Core/FileManager.js:442-449 (to_rgba) and :468-469, exactly as RBL turns the bytes into what renderAttachment reads.
export function legacyFiles(L, sprBytes, actBytes) {
  const buffer = bytes => bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
  const spr = new L.SPR(buffer(sprBytes));
  spr.switchToRGBA();
  return { spr: spr.compile(), act: new L.ACT(buffer(actBytes)).compile() };
}
