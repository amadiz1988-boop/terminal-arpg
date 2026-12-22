#!/usr/bin/env node
// G8L-211 奧丁之眼 plan B（12/02 中控 C）：Legacy 舞台（odin-rbl-stage.mjs＋vendor/rbl 約 340 個 ES 模組）打成單一 ES 檔，Worker 另一檔，
// 放 ops/ro-stack/dashboard/odin-rbl-bundle/。頁面閒置時先載這兩檔＋建 WebGL（app.js loadOdinRblStage／odinRblWarm），開眼時不再拉 340 個散檔。
// 借鏡原廠：roBrowserLegacy 的發行建置 applications/tools/builder-web.mjs:102-160 compile()：vite build，每個 App 一個 ES 檔（codeSplitting:false），
//   Worker（Core/Thread.js:109 new Worker(new URL('./ThreadEventHandler.js', import.meta.url))）由 vite 另打成同目錄的 ThreadEventHandler.js（:120-125 worker
//   entryFileNames '[name].js'），所以同一行 new URL 在打包後仍指到旁邊那檔。本檔照抄這組設定；專案本來就有 vite（package.json devDependencies）。
// 原始檔不動、只讀；輸出是產生物，--check 逐位元組比對（同 gen-rbl-vendor.mjs 慣例）。
//   node scripts/gen-odin-rbl-bundle.mjs [--check]   打到暫存目錄後和 repo 內的產生物逐位元組比對（預設，唯讀）
//   node scripts/gen-odin-rbl-bundle.mjs --write     重產 ops/ro-stack/dashboard/odin-rbl-bundle/
import { mkdtempSync, readFileSync, readdirSync, rmSync, existsSync, mkdirSync, copyFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { gzipSync } from 'node:zlib';

const repo = resolve(import.meta.dirname, '..');
export const DASH = join(repo, 'ops/ro-stack/dashboard');
export const OUT = join(DASH, 'odin-rbl-bundle');
export const ENTRY = join(DASH, 'odin-rbl-stage.mjs');
// G8L-211 H2: granny-ro.wasm.esm.js, the .gr2 decoder (npm granny-ro-js 1.5.0 as published), is not bundled: its shell imports it at run time from beside
// the bundle (odin-rbl-env/granny-ro-js-wasm.js), the first time a 3D monster is drawn. Legacy's release build has it inside Online.js
// (GR2ModelRenderer.js:51); kept apart here so a map without a 3D monster does not load it.
export const GRANNY_FILE = 'granny-ro.wasm.esm.js';
// G8L-211 城鎮空拍機：odin-hunt-stage.mjs 的 new Worker(new URL('./odin-drone-worker.mjs', import.meta.url)) 同 Legacy Thread.js:109 的寫法，vite 另打成旁邊的 odin-drone-worker.js。
export const FILES = Object.freeze(['ThreadEventHandler.js', GRANNY_FILE, 'odin-drone-worker.js', 'odin-rbl-stage.js']);
const isGranny = id => id.replaceAll('\\', '/').endsWith(`/${GRANNY_FILE}`);

// G8L-211 R41 R2e A：Worker 入口最前面接上 odin-rbl-worker-loads.mjs（新的一次地圖載入關掉上一次的檔案佇列）；vendor 檔不動。
// G8L-211 M09：Ground.js compile 的網格與水面先數再直接填 Float32Array（odin-rbl-worker-loads.mjs groundFloats）；三處錨點，移動就讓打包失敗。
export const GROUND_SWAPS = Object.freeze([
  [/const water = \[\],\s*mesh = \[\];/, 'const { water, mesh } = g8lGroundFloats(this, WATER_LEVEL, WATER_HEIGHT);'],
  [/mesh: new Float32Array\(mesh\),/, 'mesh: mesh.done(),'],
  [/waterMesh: new Float32Array\(water\),/, 'waterMesh: water.done(),'],
]);
export function groundFill(code) {
  for (const [anchor] of GROUND_SWAPS) if (code.match(new RegExp(anchor.source, 'g'))?.length !== 1) throw new Error(`Ground.js: anchor moved ${anchor}`);
  return `import { groundFloats as g8lGroundFloats } from '../../../odin-rbl-worker-loads.mjs';\n${GROUND_SWAPS.reduce((c, [a, b]) => c.replace(a, () => b), code)}`;
}
const workerLoads = { name: 'g8l-worker-loads', transform(code, id) {
  const file = id.replaceAll('\\', '/');
  if (file.endsWith('/vendor/rbl/Loaders/Ground.js')) return groundFill(code);
  if (!file.endsWith('/vendor/rbl/Core/ThreadEventHandler.js')) return null;
  // G8L-211 mem-budget B：怪物與 NPC 圖保留索引（indexedLooks）；M08：地圖資料移轉不複製（transferOwned）；M44：怪物與 NPC 圖裁掉多餘空白（trimLooks）；camera-polish：刀光越暗越透明（softTrails）、記下純黑地磚（markVoid）
  return `import G8lMapLoader from '../Loaders/MapLoader.js';\nimport G8lFileManager from './FileManager.js';\nimport { oneLoadAtATime, indexedLooks, transferOwned, trimLooks, softTrails, markVoid } from '../../../odin-rbl-worker-loads.mjs';\noneLoadAtATime(G8lMapLoader);\nindexedLooks(G8lFileManager);\ntrimLooks(G8lFileManager);\nsoftTrails(G8lFileManager);\nmarkVoid(G8lMapLoader);\ntransferOwned(self);\n${code}`;
} };

// G8L-211 記憶體第三批 5：EntityComposer.end 每個實體各建一張合成畫布（EntityComposer.js:187-191），GL 路徑上傳後只剩貼圖在用
// （命中走 useEntry 的貼圖；renderCanvas 只在 2D 才畫那張畫布，而 GL 才會進 end）。GL 條目共用一張暫存畫布；沒有 gl 時照原廠各建。vendor 檔不動。
export const composerCanvas = { name: 'g8l-composer-canvas', transform(code, id) {
  if (!id.replaceAll('\\', '/').endsWith('/vendor/rbl/Renderer/Entity/EntityComposer.js')) return null;
  const anchor = "canvas: document.createElement('canvas'),";
  if (code.split(anchor).length !== 2) throw new Error('EntityComposer.js: composite canvas anchor moved');
  return `let g8lComposeCanvas = null;\n${code.replace(anchor, "canvas: gl ? (g8lComposeCanvas ??= document.createElement('canvas')) : document.createElement('canvas'),")}`;
} };
// G8L-211 記憶體第三批 6：Damage.init 兩色各六張訊息畫布上傳成貼圖後（Damage.js:195-255），讀者只讀 .canvas.width／height（:383-428）。
// 上傳後只留寬高，畫布放掉；數字幀（skinData.numbers，:437、:460 仍取用）不動。vendor 檔不動。
export const damageMsgCanvas = { name: 'g8l-damage-msg-canvas', transform(code, id) {
  if (!id.replaceAll('\\', '/').endsWith('/vendor/rbl/Renderer/Effects/Damage.js')) return null;
  const anchor = /canvas: canvas\n/g;
  if (code.match(anchor)?.length !== 2) throw new Error('Damage.js: msg canvas anchor moved');
  return code.replace(anchor, 'canvas: { width: canvas.width, height: canvas.height }\n');
} };

// G8L-211 M43：換 WebGL 環境（odin-rbl-context.mjs watchContext）後單畫路徑（傷害數字、雲、2D 技能特效、天氣…）畫不出來：RenderCanvas3D 只在值變了
// 才上傳 uniform（SpriteRenderer.js:64、:83、:105、:119 的 _shadow／_angle／_depth／_usepal），新環境的 program 這些 uniform 都是 0，快取卻以為設好了
// （旋轉矩陣全 0，四邊形縮成一點）。照 SpriteBatch.contextRestored（SpriteBatch.js:308）加一個 contextRestored：清掉快取，下一張照原廠重設。vendor 檔不動。
export const spriteRestore = { name: 'g8l-sprite-restore', transform(code, id) {
  if (!id.replaceAll('\\', '/').endsWith('/vendor/rbl/Renderer/SpriteRenderer.js')) return null;
  const anchor = /\n\tstatic init\(gl\) \{/g;
  if (code.match(anchor)?.length !== 1) throw new Error('SpriteRenderer.js: init anchor moved');
  return code.replace(anchor, '\n\tstatic contextRestored() {\n\t\t_shadow = _angle = _depth = _usepal = null;\n\t}\n\tstatic init(gl) {');
} };

// G8L-211 M44：怪物與 NPC 的幀裁掉補到 2 的次方的空白（odin-rbl-worker-loads.mjs trimFrame）。EntityRender 拿幀尺寸算「不是四邊形本身」的地方改用原本的
// 2 的次方尺寸（g211PotWidth／g211PotHeight），結果和原本相同：施法光暈的放大比例（EntityRender.js:549-550）、bodyHeight（:1112，名牌／表情高度）；
// 合成畫布（玩家，EntityComposer）與 2D 路徑依幀尺寸排版，給它們補回原樣的幀（potView）。vendor 檔不動。
export const ENTITY_POT_SWAPS = Object.freeze([
  [/Math\.abs\(frame\.width \* oldX \* files\.size \|\| 1\)/, 'Math.abs((frame.g211PotWidth ?? frame.width) * oldX * files.size || 1)'],
  [/Math\.abs\(frame\.height \* oldY \* files\.size \|\| 1\)/, 'Math.abs((frame.g211PotHeight ?? frame.height) * oldY * files.size || 1)'],
  [/const frame = spr\.frames\[index\];(\s*)let width = frame\.width;/, 'const frame = g8lPotView(spr.frames[index], EntityComposer.active || SpriteRenderer.is2D);$1let width = frame.width;'],
  [/this\.bodyHeight = height;/, 'this.bodyHeight = frame.g211PotHeight ? frame.g211PotHeight * (layer.scale[1] * size) : height;'],
]);
export function entityPotFill(code) {
  for (const [anchor] of ENTITY_POT_SWAPS) if (code.match(new RegExp(anchor.source, 'g'))?.length !== 1) throw new Error(`EntityRender.js: anchor moved ${anchor}`);
  return `import { potView as g8lPotView } from '../../../../odin-rbl-worker-loads.mjs';\n${ENTITY_POT_SWAPS.reduce((c, [a, b]) => c.replace(a, b), code)}`;
}
export const entityPot = { name: 'g8l-entity-pot', transform(code, id) {
  return id.replaceAll('\\', '/').endsWith('/vendor/rbl/Renderer/Entity/EntityRender.js') ? entityPotFill(code) : null;
} };

export async function bundle(outDir) {
  const { build } = await import('vite');
  await build({
    configFile: false, root: DASH, base: './', logLevel: 'warn', publicDir: false, plugins: [composerCanvas, damageMsgCanvas, spriteRestore, entityPot],
    worker: { format: 'es', plugins: () => [workerLoads], rollupOptions: { output: { entryFileNames: '[name].js' } } },
    build: {
      outDir, emptyOutDir: true, assetsInlineLimit: 0, modulePreload: false, reportCompressedSize: false, copyPublicDir: false, minify: true, chunkSizeWarningLimit: 4096, // one file on purpose (codeSplitting: false)
      // keepNames (G8L-211 R2): Legacy keys its effect lists by constructor.name (Renderer/EffectManager.js:411); the minifier wrote 47 classes as
      // `X=class e{`, so LockOnTarget, SpiritSphere, WarlockSphere and SwirlingAura shared one list (its first class's init/ready gated all four).
      rollupOptions: { input: ENTRY, preserveEntrySignatures: 'exports-only', external: isGranny,
        output: { format: 'es', entryFileNames: 'odin-rbl-stage.js', codeSplitting: false, keepNames: true, paths: id => (isGranny(id) ? `./${GRANNY_FILE}` : id) } },
    },
  });
  copyFileSync(join(DASH, 'vendor/rbl/__stubs__/npm/granny-ro-js', GRANNY_FILE), join(outDir, GRANNY_FILE));
  const made = readdirSync(outDir).sort();
  if (made.join() !== [...FILES].sort().join()) throw new Error(`odin-rbl bundle: expected ${FILES.join(', ')}, got ${made.join(', ')}`);
  return made;
}

const size = file => { const bytes = readFileSync(file); return { bytes: bytes.length, gzip: gzipSync(bytes, { level: 9 }).length }; };

if (process.argv[1] && resolve(process.argv[1]) === resolve(import.meta.filename)) {
  const write = process.argv.includes('--write');
  const tmp = mkdtempSync(join(tmpdir(), 'odin-rbl-bundle-'));
  try {
    await bundle(tmp);
    const sizes = Object.fromEntries(FILES.map(name => [name, size(join(tmp, name))]));
    if (write) {
      rmSync(OUT, { recursive: true, force: true });
      mkdirSync(OUT, { recursive: true });
      for (const name of FILES) copyFileSync(join(tmp, name), join(OUT, name));
      console.log(`odin-rbl bundle written: ${JSON.stringify(sizes)}`);
    } else {
      const stale = FILES.filter(name => !existsSync(join(OUT, name)) || !readFileSync(join(OUT, name)).equals(readFileSync(join(tmp, name))));
      const extra = existsSync(OUT) ? readdirSync(OUT).filter(name => !FILES.includes(name)) : [];
      if (stale.length || extra.length) {
        console.error(`odin-rbl bundle check FAILED: stale=${stale.join(',') || '-'} extra=${extra.join(',') || '-'}; run node scripts/gen-odin-rbl-bundle.mjs --write`);
        process.exitCode = 1;
      } else console.log(`odin-rbl bundle check OK: ${JSON.stringify(sizes)}`);
    }
  } finally { rmSync(tmp, { recursive: true, force: true }); }
}
