#!/usr/bin/env node
// G8L-211 g211-fps-main（12/24）：頁面程式不准新增「每格跑就讓 iPhone Safari 的引擎退回慢路」的寫法（規則與實測數字：lib/webkit-slow-paths.mjs）。
// 會每格跑的就改寫（改值、用自己的變數、打包時讓原廠那行自己帶備援）；確定只跑一次的才登記在 ONCE，寫明什麼時候跑。不開瀏覽器，約 10 秒。
// 同一張表也管每格做就拖慢手機的另外幾種：等顯示晶片回話、拿畫布上傳、解圖、寫反的 smoothstep（規則：lib/webkit-slow-paths.mjs costSites、docs/PERF_RULES.md）。
//   node scripts/check-webkit-slow-paths.mjs [--unsure]
// 真的跑起來每格幾次：lib/webkit-slow-paths.mjs countSlow 把計數插進送給頁面的程式（g211-perf-gate 接這支，上限 0）。
import { readFileSync, readdirSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { reversedSites } from './lib/glsl-smoothstep.mjs';
import { costSites, slowSites } from './lib/webkit-slow-paths.mjs';

const DASH = join(import.meta.dirname, '../ops/ro-stack/dashboard');
const KEPT = '每格；舞台的 gl 由 odin-gfx.mjs trackGlState 記著直接答（TRACKED_CAPS），不問顯示晶片';
// 檔案 → 這個檔裡可以有的（做什麼：什麼時候跑）。問顯示晶片、拿畫布上傳、解圖那幾種寫 [幾處, 什麼時候跑、為什麼可以]：多一處也要重看。
// 讀程式看不出來的開頭寫「未確認」，不要硬說安全；--unsure 列出來給真機量（docs/PERF_RULES.md）。
export const ONCE = Object.freeze({
  'odin-rbl-ground-free.mjs': { 重新定義gl上的名字: '載入地圖、地面貼圖回來時', 刪掉gl上的名字: '載入地圖、地面貼圖回來時' },
  'odin-rbl-stage.mjs': { 重新定義全域物件上的名字: '舞台開機一次（視窗大小讀成畫布大小）' },
  'service-push.mjs': { 刪掉全域物件上的名字: '服務頁收掉時一次' },
  'card-synthesis-particle-preview.mjs': { '解圖 getImageData': [1, '卡片合成頁：每張卡圖第一次碰到開口時一次，之後沿用'] },
  'glass-motion.js': { '解圖 getImageData': [1, '卡片化成灰的那一下：卡上每張圖一次'] },
  'hat-effect-player.mjs': { '拿畫布上傳貼圖': [1, '目前沒有頁面載這支；用到時每張圖載好一次'] },
  'heimdall-media.mjs': { '解圖 getImageData': [1, '世界地圖過場片，只有寬畫面（電腦、橫放）才跑：播放中每格讀 2×8 點；手機直放不跑'] },
  'liquid-glass.mjs': { '拿畫布上傳貼圖': [1, '未確認：登入頁與服務頁的玻璃，背景在動時每秒最多 30 次；遊戲畫面裡沒有。手機上一次幾毫秒沒量過'] },
  'odin-actor-shadow.mjs': { '問顯示晶片 isEnabled': [3, KEPT] },
  'odin-dof.mjs': { '問顯示晶片 checkFramebufferStatus': [1, '掛深度貼圖時：進出沉浸、改大小'], '問顯示晶片 isTexture': [3, '進出沉浸、重建畫布時'] },
  'odin-eye-post.js': { '解圖 toDataURL': [1, '未確認：開奧丁之眼的震波約 1.6 秒，圖變了的格才轉（整張小圖轉成網址給濾鏡用；波還在畫面裡時每格都在變，手機半開約 96 格轉 76 格）；手機上幾毫秒沒量過'] },
  'odin-eye.js': { '解圖 getImageData': [1, '開奧丁之眼前準備碎片：一次'], '解圖 toDataURL': [1, '開奧丁之眼前準備碎片：一次'] },
  'odin-fx-gl.mjs': { '拿畫布上傳貼圖': [1, '特效圖第一次用到時一張一次；有 rgba 的不走畫布'] },
  'odin-fxprobe.mjs': { '問顯示晶片 isEnabled': [1, '只有網址帶 ?fxprobe=1 的量測頁'], '問顯示晶片 readPixels': [1, '只有網址帶 ?fxprobe=1 的量測頁：就是要等顯示晶片畫完'] },
  'odin-gfx-funnel.mjs': { '問顯示晶片 isEnabled': [3, KEPT], '問顯示晶片 getParameter 的狀態': [1, '只有沒帶 trackGlState 的測試頁會問；遊戲裡直接答'], '問顯示晶片 checkFramebufferStatus': [1, '第一次要用深度圖、改畫面大小時各一次'] },
  'odin-finger-film.mjs': { '拿畫布上傳貼圖': [1, '大招「指滅」演的 20 秒裡，影片有新的一格才傳（一秒 30 次）；手機成本由 phone-lab ?ab=finger 量，沒過就不用這條路'] },
  'odin-gfx-light.mjs': { '問顯示晶片 isEnabled': [8, KEPT] },
  'odin-gfx-look.mjs': { '問顯示晶片 isEnabled': [2, KEPT] },
  'odin-story-paper.mjs': { '拿畫布上傳貼圖': [1, '手札翻一張紙，掀起來那一下各印一張舊頁、新頁；之後每一格都不再傳'] },
  'odin-gfx-prints.mjs': { '問顯示晶片 isEnabled': [4, KEPT], '拿畫布上傳貼圖': [1, '第一次踩出坑時載入一次（解好的圖片）'] },
  'odin-gfx-rain.mjs': { '問顯示晶片 isEnabled': [2, KEPT] },
  'odin-gfx-thunder.mjs': { '問顯示晶片 isEnabled': [2, KEPT], '拿畫布上傳貼圖': [1, '第一次打雷時畫一張，之後沿用'] },
  'odin-gfx-touch.mjs': { '問顯示晶片 isEnabled': [4, KEPT] },
  'odin-gfx-vortex-show.mjs': { '問顯示晶片 checkFramebufferStatus': [1, '主角被捲走那一刻讀一次，不是每格'], '問顯示晶片 readPixels': [1, '主角被捲走那一刻讀一次，不是每格'], '拿畫布上傳貼圖': [1, '主角被捲走那一刻上傳一次怪物圖，不是每格'] },
  'odin-gfx-weather.mjs': { '問顯示晶片 isEnabled': [2, KEPT] },
  'odin-gfx-world.mjs': { '問顯示晶片 isEnabled': [3, KEPT], '拿畫布上傳貼圖': [1, '載入地圖時，一張一張分開傳（解好的圖片）'], '解圖 getImageData': [1, '載入地圖時一次'] },
  'odin-gfx.mjs': { '問顯示晶片 isEnabled': [6, '裝的時候查一次；之後每格問的都由記著的值直接答，沒列在 TRACKED_CAPS 的才真的問'], '問顯示晶片 getParameter 的狀態': [7, '裝的時候、換新繪圖環境、第一次進沉浸時各查一次，之後用記的'], '拿畫布上傳貼圖': [1, '載入地圖時一次（解好的圖片）'], '解圖 getImageData': [1, '載入地圖時一次'] },
  'odin-glass-crack.mjs': { '問顯示晶片 isEnabled': [1, '暖機一次'], '問顯示晶片 getParameter 的狀態': [1, '暖機一次'], '拿畫布上傳貼圖': [1, '大招「指滅」開場準備時一張一次（解好的圖片）'] },
  'odin-glass-splat-gl.mjs': { '問顯示晶片 isEnabled': [1, '暖機一次'], '問顯示晶片 getParameter 的狀態': [1, '暖機一次'] },
  'odin-glass.mjs': { '問顯示晶片 isEnabled': [9, KEPT] },
  'odin-gold-poring.mjs': { '問顯示晶片 isEnabled': [1, KEPT] },
  'odin-ground-seams.mjs': { '問顯示晶片 isEnabled': [1, KEPT] },
  'odin-hero-moves.mjs': { '問顯示晶片 isTexture': [1, '換職業、換動作圖時'], '拿畫布上傳貼圖': [1, '動作圖載好時一次；手機用壓縮圖，不走這行'] },
  'odin-hunt-diary.mjs': { '問顯示晶片 getParameter 的狀態': [2, '上傳貼圖時（估記憶體）：問的都是「現在綁著誰」，瀏覽器自己記得'] },
  'odin-hunt-panes.mjs': { '問顯示晶片 isEnabled': [1, '沒給 track 才問；舞台一定有給（odin-hunt-stage.mjs createPanes、createKeyGlass），只剩測試會走'], '問顯示晶片 getParameter 的狀態': [6, '沒給 track 才問；舞台一定有給（odin-hunt-stage.mjs createPanes、createKeyGlass），只剩測試會走'] },
  'odin-key-glass.mjs': { '問顯示晶片 readPixels': [1, '第一次畫按鍵玻璃時核對一次；換過繪圖環境再一次'], '問顯示晶片 getError': [2, '第一次畫按鍵玻璃時核對一次；換過繪圖環境再一次'] },
  'odin-look-picture.mjs': { '解圖 toDataURL': [1, '未確認：居民第一次要頭像時一個角色一張；走進人多的城鎮會不會擠在同一格沒量過'] },
  'odin-map-chunks.mjs': { '問顯示晶片 getParameter 的狀態': [1, '暖機：地面每套一次、每張地圖一次'] },
  'odin-occluder-ask.mjs': { '問顯示晶片 getQueryParameter': [2, '未確認：有動時約 0.1 秒一次、站著 2 秒一次，問完隔 2～3 格才看答案；那一次在手機上還要等多久沒量過'] },
  'odin-potion-fx.mjs': { '問顯示晶片 isTexture': [1, '畫面裡有人喝一瓶水問一次，不是每格'] },
  'odin-rbl-context.mjs': { '問顯示晶片 getError': [1, '換新繪圖環境時清掉重放留下的錯，最多 64 次'] },
  'odin-rbl-post-lazy.mjs': { '問顯示晶片 isTexture': [1, '放掉備用畫布、改大小時'], '問顯示晶片 isRenderbuffer': [1, '放掉備用畫布、改大小時'], '問顯示晶片 isFramebuffer': [2, '放掉備用畫布、改大小時'] },
  'odin-rbl-textures.mjs': { '解圖 getImageData': [1, '載入模型圖時一張一次'], '拿畫布上傳貼圖': [1, '載入模型圖時一張一次；特效圖用解好的點陣，不走這行'], '問顯示晶片 getParameter 的狀態': [1, '特效圖第一次綁到時一張一次：問的是上傳設定（UNPACK_…），瀏覽器自己記得'] },
  'odin-rbl-uploads.mjs': { '解圖 getImageData': [1, '傷害數字的 0～9 各讀一次，之後沿用'] },
  'odin-view-volcano.mjs': { '拿畫布上傳貼圖': [1, '岩壁貼圖載好時一次'] },
  'odin-ridge.mjs': { '拿畫布上傳貼圖': [1, '遠山圖載好時一次'], '問顯示晶片 getParameter 的狀態': [1, '暖機一次'] },
  'odin-sea-wash.mjs': { '問顯示晶片 isEnabled': [2, `浪打上鏡頭時；${KEPT}`], '問顯示晶片 getParameter 的狀態': [1, '著色器編好時暖機一次'] },
  'odin-ship-draw.mjs': { '拿畫布上傳貼圖': [1, '船、城、陸地的貼圖載好時一張一次，之後沿用；續飛到下一站才換陸地那張。手機用壓縮圖，不走這行'] },
  'odin-sky.mjs': { '問顯示晶片 getParameter 的狀態': [1, '暖機一次'] },
  'odin-strike-notes-paint.mjs': { '拿畫布上傳貼圖': [1, '諸神黃昏的字條圖載好時一張一次'] },
  'odin-story-ink.mjs': { '解圖 getImageData': [3, '手札的圖：人像輪廓一張只算一次；翻到那一頁、圖載好時各算一次，之後只貼現成畫布；離開兩頁就放掉'] },
  'odin-story-marks.mjs': { '解圖 getImageData': [1, '劇情驚嘆號染色：開了劇情、第一次有記號時做一次，之後沿用'] },
  'odin-strike.mjs': { '拿畫布上傳貼圖': [2, '諸神黃昏開場準備：數字、星雲、介面各部位一張一次；大張的切條分開傳'], '解圖 getImageData': [1, '諸神黃昏的星雲圖：載好時一次'], '問顯示晶片 getParameter 的狀態': [1, '暖機：每支著色器一次'] },
  'odin-tw-damage.mjs': { '拿畫布上傳貼圖': [1, '第一次出現這種傷害字時整組一次；換過繪圖環境再一次'] },
  'odin-unseen.mjs': { '問顯示晶片 isEnabled': [2, KEPT] },
  'paperdoll-fit.js': { '解圖 getImageData': [1, '紙娃娃換裝時量圖：一張一次'] },
  'phone-lab.mjs': { '問顯示晶片 readPixels': [1, '只有手機測試頁：就是要等顯示晶片畫完'] },
  'vendor/rbl/Core/Client.js': { '解圖 toDataURL': [1, '未確認：載入 bmp 圖檔時一張一次；走路途中會不會載到沒查出來'] },
  'vendor/rbl/Core/MemoryManager.js': { '問顯示晶片 isTexture': [4, '放掉沒在用的檔案時；舞台先把貼圖清掉（odin-tw-chatter.mjs removeWithoutQuery），走不到這句'] },
  'vendor/rbl/Loaders/Targa.js': { '解圖 toDataURL': [1, '沒有人叫'] },
  'vendor/rbl/Renderer/Effects/Damage.js': { '拿畫布上傳貼圖': [3, '文字圖（MISS、爆擊底）載入地圖時各一次；數字那一處打包時換成不走畫布的（gen-odin-rbl-bundle.mjs damageNumberFill）'] },
  'vendor/rbl/Renderer/Effects/LockOnTarget.js': { '拿畫布上傳貼圖': [1, '圖載好時一次'] },
  'vendor/rbl/Renderer/Effects/PoisonEffect.js': { '問顯示晶片 isTexture': [1, '打包時拿掉這一句，改成記著、換新繪圖環境時才重建（gen-odin-rbl-bundle.mjs poisonKeep）'] },
  'vendor/rbl/Renderer/Effects/PokJukWeatherEffect.js': { '拿畫布上傳貼圖': [1, '煙火第一次出現時一次'] },
  'vendor/rbl/Renderer/Effects/PostProcess.js': { '問顯示晶片 isTexture': [5, '離開地圖、改大小、重建畫布時'], '問顯示晶片 isRenderbuffer': [5, '離開地圖、改大小、重建畫布時'], '問顯示晶片 isFramebuffer': [5, '離開地圖、改大小、重建畫布時'], '問顯示晶片 checkFramebufferStatus': [1, '離開地圖、改大小、重建畫布時'] },
  'vendor/rbl/Renderer/Effects/RainWeather.js': { '問顯示晶片 isTexture': [5, '未確認：伺服器送原廠下雨（EF_RAIN）時每格 5 次；平常的雨是我們自己的，不走這裡。哪些地圖會送沒查出來'], '拿畫布上傳貼圖': [1, '原廠下雨第一次打雷時一次'] },
  'vendor/rbl/Renderer/Effects/Shaders/Bloom.js': { '問顯示晶片 isTexture': [1, '離開地圖、重建後製時'], '問顯示晶片 isRenderbuffer': [1, '離開地圖、重建後製時'], '問顯示晶片 isFramebuffer': [1, '離開地圖、重建後製時'] },
  'vendor/rbl/Renderer/Effects/SpiritSphere.js': { '拿畫布上傳貼圖': [1, '圖載好時一次'] },
  'vendor/rbl/Renderer/Effects/Tiles.js': { '拿畫布上傳貼圖': [1, '圖載好時一次'] },
  'vendor/rbl/Renderer/Effects/WarlockSphere.js': { '拿畫布上傳貼圖': [1, '圖載好時一次'] },
  'vendor/rbl/Renderer/Entity/EntityComposer.js': { '拿畫布上傳貼圖': [1, '未確認：玩家換動作的那一格；打包時換成在陣列裡疊好再傳，只有沒帶調色盤的才走這行，實際多常見沒量過'] },
  'vendor/rbl/Renderer/Entity/EntityDisplay.js': { '解圖 getImageData': [1, '模組載入時一次（量字的陰影）'] },
  'vendor/rbl/Renderer/GR2/GR2ModelRenderer.js': { '解圖 getImageData': [1, '旗子的公會徽章換圖時一次'], '拿畫布上傳貼圖': [1, '旗子的公會徽章換圖時一次（傳的是點陣，不是畫布）'], '問顯示晶片 isEnabled': [2, KEPT] },
  'vendor/rbl/Renderer/Map/GridSelector.js': { '拿畫布上傳貼圖': [1, '圖載好時一次'] },
  'vendor/rbl/Renderer/Map/Ground.js': { '拿畫布上傳貼圖': [2, '載入地圖時：地磚顏色、地面圖各一次'] },
  'vendor/rbl/Renderer/Map/OccluderFade.js': { '問顯示晶片 getQueryParameter': [2, '由 odin-occluder-ask.mjs 決定多久看一次，不是每格'] },
  'vendor/rbl/Utils/Texture.js': { '解圖 getImageData': [1, '載圖去背一張一次；舞台換成 odin-rbl-textures.mjs 那一份'] },
  'vendor/rbl/Utils/WebGL.js': { '拿畫布上傳貼圖': [1, '載圖時一張一次；舞台換成 odin-rbl-textures.mjs 那一份'] },
  'vendor/robrowser-legacy/excerpts.js': { 重新定義原型上的名字: '模組載入一次' },
});
const SKIP = /(^|\/)(odin-rbl-bundle|archive|node_modules|Vendors)(\/|$)/; // 打包檔由這些原始檔產生；vendor/rbl/Vendors 是現成套件（解字碼、Lua），只在讀檔時跑
function* walk(dir) { for (const e of readdirSync(dir, { withFileTypes: true })) { const p = join(dir, e.name), rel = relative(DASH, p).replaceAll('\\', '/'); if (SKIP.test(rel)) continue; if (e.isDirectory()) yield* walk(p); else if (/\.m?js$/.test(e.name)) yield [rel, p]; } }

// 沒登記的（要改寫或登記）與登記了卻已經不在的。上下界寫反的 smoothstep 沒有「可以」的，一律列（lib/glsl-smoothstep.mjs）
export const sites = (code, file) => [...slowSites(code, file), ...costSites(code, file), ...(code.includes('smoothstep') ? reversedSites(code, file) : []).map(s => ({ what: '寫反的 smoothstep', line: s.line, key: s.call }))];
export function audit(files, once = ONCE) {
  const found = [], count = {};
  for (const [file, code] of files) for (const s of sites(code, file)) {
    const n = (count[`${file} ${s.what}`] ??= []); n.push(s.line); const ok = once[file]?.[s.what], most = Array.isArray(ok) ? ok[0] : Infinity;
    if (!ok || n.length > most) found.push(`${file}:${ok ? n.join('、') : s.line} ${s.what}${ok ? `（登記 ${most} 處，現在第 ${n.length} 處）` : ''}：${s.key}`);
  }
  const stale = Object.entries(once).flatMap(([file, list]) => Object.entries(list).flatMap(([what, ok]) => { const n = count[`${file} ${what}`]?.length ?? 0; return n === 0 ? [`${file} ${what}`] : Array.isArray(ok) && n < ok[0] ? [`${file} ${what}（登記 ${ok[0]} 處，只剩 ${n} 處）`] : []; }));
  return { found, stale };
}
export const unsure = (once = ONCE) => Object.entries(once).flatMap(([file, list]) => Object.entries(list).filter(([, ok]) => String(Array.isArray(ok) ? ok[1] : ok).startsWith('未確認')).map(([what, ok]) => `${file} ${what}：${(Array.isArray(ok) ? ok[1] : ok).slice(4)}`));
export const pageFiles = () => [...walk(DASH)].map(([rel, p]) => [rel, readFileSync(p, 'utf8')]).filter(([, code]) => !/from 'node:|require\('node:/.test(code)); // 伺服器端的檔不在手機上跑

if (process.argv[1] && resolve(process.argv[1]) === import.meta.filename) {
  const files = pageFiles(), { found, stale } = audit(files);
  for (const f of found) console.log('新的慢寫法（改寫；確定不是每格跑才登記 ONCE，規則見 docs/PERF_RULES.md）', f); for (const s of stale) console.log('登記了但已經不在', s);
  if (process.argv.includes('--unsure')) for (const u of unsure()) console.log('未確認', u);
  console.log(`check-webkit-slow-paths: ${files.length} 檔，沒登記 ${found.length}，過期 ${stale.length}，未確認 ${unsure().length}`); process.exitCode = found.length || stale.length ? 1 : 0;
}
