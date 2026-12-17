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
const workerLoads = { name: 'g8l-worker-loads', transform(code, id) {
  if (!id.replaceAll('\\', '/').endsWith('/vendor/rbl/Core/ThreadEventHandler.js')) return null;
  // G8L-211 mem-budget B：怪物與 NPC 圖保留索引（indexedLooks）
  return `import G8lMapLoader from '../Loaders/MapLoader.js';\nimport G8lFileManager from './FileManager.js';\nimport { oneLoadAtATime, indexedLooks } from '../../../odin-rbl-worker-loads.mjs';\noneLoadAtATime(G8lMapLoader);\nindexedLooks(G8lFileManager);\n${code}`;
} };

export async function bundle(outDir) {
  const { build } = await import('vite');
  await build({
    configFile: false, root: DASH, base: './', logLevel: 'warn', publicDir: false,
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
