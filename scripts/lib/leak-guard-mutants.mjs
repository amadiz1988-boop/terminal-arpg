// 已知壞樣本（g211-leak-guard-mutants.mjs 逐個帶 LEAK_GUARD_MUTANT=<名> 跑 test-g211-leak-guard.mjs，必須紅）：[檔, 原句, 換成, 哪一段測試會紅]。
// 測試在記憶體裡換送出的原始碼，不寫產品檔。
export const MUTANTS = {
  '#893 清單漏 ThreeDEffect': ['odin-rbl-effect-free.mjs', 'for (const Effect of [ThreeDEffect, TwoDEffect,', 'for (const Effect of [TwoDEffect,', 'A'],
  '#893 清單漏 GroundAura': ['odin-rbl-effect-free.mjs', 'TwoDEffect, GroundAura, Level99Bubble', 'TwoDEffect, Level99Bubble', 'A'],
  '#893 清單漏 SwirlingAura': ['odin-rbl-effect-free.mjs', 'PropertyGround, SwirlingAura]', 'PropertyGround]', 'A'],
  '#893 不刪貼圖': ['odin-rbl-effect-free.mjs', 'for (const t of own) if (t) gl.deleteTexture(t);\n    for (const key of buffers)', 'for (const key of buffers)', 'A'],
  '#893 不刪 Cylinder 緩衝': ['odin-rbl-effect-free.mjs', "freeOwnTextures(Cylinder, { buffers: ['buffer'] });", 'freeOwnTextures(Cylinder);', 'A'],
  '#893 不刪 shader': ['odin-rbl-effect-free.mjs', 'for (const shader of (program && gl.getAttachedShaders(program)) || []) gl.deleteShader(shader);', '', 'A'],
  '#893 載入中被 free 不刪': ['odin-rbl-effect-free.mjs', 'set: t => { if (t) gl.deleteTexture(t); } });', 'set: () => {} });', 'A'],
  '#895 每播一次重解碼': ['odin-rbl-textures.mjs', 'WebGL.texture = function textureOnce(', 'WebGL.__unused = function textureOnce(', 'A'],
  '天氣：換圖不補 free': ['odin-rbl-effect-free.mjs', 'for (const W of [CloudWeatherEffect, RainWeather]) freeDroppedWeather(W);', '', 'A'],
  '天氣：雲霧不刪貼圖': ['odin-rbl-effect-free.mjs', '  freeCloudTextures(CloudWeatherEffect);\n', '', 'A'],
  '後製：不刪通道 program': ['odin-rbl-effect-free.mjs', '  freePassPrograms(PostProcess, WebGL);\n', '', 'A'],
  '光場：不刪 quad 緩衝': ['odin-gfx.mjs', 'g.deleteBuffer(quad); quad = null;', '', 'A'],
  '玻璃擦痕：換圖不刪擦痕貼圖': ['odin-glass.mjs', 'const dropWipe = () => { if (wipeTex) gl.deleteTexture(wipeTex); wipeTex = mask = beads = null;', 'const dropWipe = () => { wipeTex = mask = beads = null;', 'A'],
  '天翼傷害：lastMiss 回到 Map': ['odin-tw-damage.mjs', 'let lastMiss = new WeakMap();', 'let lastMiss = new Map();', 'C'],
};
