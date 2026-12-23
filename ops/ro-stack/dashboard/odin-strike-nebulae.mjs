// G8L-211 奧丁之擊：13 張星雲（使用者 12/22 R35、R36「都用 不用挑」）：七張 NASA 原圖完全不調色＋六張離線調好主色（極光、血月、深海、黃金、櫻紅、幽紫）。圖與參數由 g211-odin-strike demo/nebulae.py 產生，執行時不調色。只用在斬開之後、裂縫後面的宇宙（與光縫裡面）。
// aura 身上那張小圖（strike-名稱-a.webp，256×256，從大圖裁最亮、紋路最多的一塊，不調色）；from 原圖是哪一張；tone 光縫與邊緣光的顏色（該張的亮部色）
export const NEBULAE = Object.freeze([
  { name: 'cathead', from: 'cathead', tone: [1.0, 0.71, 0.63], bytes: 64480, sha256: '2227d21f7f541db5d212b49766be17dfe011da3e66709a7962ece66379bd2c9a', aura: { bytes: 14558, sha256: 'bafc7007e3574cea1da2b26100c14bb5269d15c9c940146696c694d65432b389' } },
  { name: 'cliffs', from: 'cliffs', tone: [1.0, 0.75, 0.58], bytes: 78938, sha256: '702505d3dfbd6509bcedc84d3b5465de399aa20cc87c7636e2f6569d42b42eb8', aura: { bytes: 16430, sha256: 'af584854edac173c13cca69929a48ca37d1ba5ac3f894e21430bcdf1e6b5876a' } },
  { name: 'tarantula', from: 'tarantula', tone: [1.0, 0.86, 0.81], bytes: 78770, sha256: 'd1d2a60f0d54794f1be08723460e84cd44dffe41a1a17ebf8e149bf6bb9a6fe4', aura: { bytes: 18290, sha256: '31cbb4ea4d718cdda5e8f10ba4fbed95a12a0410a156b52cc6f8fb26cead8ec1' } },
  { name: 'pillars', from: 'pillars', tone: [1.0, 0.82, 0.5], bytes: 113426, sha256: '886b5cd2681772c16f938ba3ec0f35c8a16d49c3e1f6e68e4ad14df79497ecd4', aura: { bytes: 23252, sha256: 'ff610e4ef65f25c9deb0a8a3736f52e2611e3b83b8419bb85806abedfa8870d6' } },
  { name: 'lion', from: 'lion', tone: [1.0, 0.73, 0.89], bytes: 21150, sha256: '98263e98388aacf3fb953669e4ee571d852feaa2edd2beff4dc7b3beb7fa3205', aura: { bytes: 6918, sha256: 'c841dc21efeea23b5c80ac4e6754a56465b820ddaec5db13244e48bb123b636b' } },
  { name: 'trifid', from: 'trifid', tone: [1.0, 0.8, 0.7], bytes: 25942, sha256: 'ef2ce4b33849d7cddde0c600ec83d5eeeffd9ece045fbfe0c867e9623f4f804f', aura: { bytes: 5596, sha256: '2a5c054c77cc9fcbcf581fda5794e4954451e6330cb2e0218ec5687577439cf8' } },
  { name: 'yso', from: 'yso', tone: [0.68, 0.78, 1.0], bytes: 27474, sha256: 'c1bf2f49cb7713fa693c8d166a6a6bf6c60ed5f6b41dbff0661eb22a9cbbe936', aura: { bytes: 5460, sha256: 'd10c7307c351ceb9fad3e2f115809606a41a0c38399da79d0d4a312e234d0d1a' } },
  { name: 'aurora', from: 'trifid', tone: [0.64, 1.0, 0.75], bytes: 23786, sha256: 'd953e384f5fc9cdec46422237b308e15c7ea02cf2b3fd731d05295ff5791df2b', aura: { bytes: 5742, sha256: 'aad706675594d1e48f2f8e359bde09b41a97f670185199ff7a89b339f8af38bc' } },
  { name: 'bloodmoon', from: 'tarantula', tone: [1.0, 0.73, 0.42], bytes: 75460, sha256: '38ae7c29fba9f72753e83d5be7f6e7567ec7f8e9023017a5899d834e6882e949', aura: { bytes: 19246, sha256: '8b4c93203974abc24facdc813975396d6fefb2bf0686e6700ba92cb8c82e4bfa' } },
  { name: 'deepsea', from: 'cathead', tone: [0.7, 0.96, 1.0], bytes: 70788, sha256: 'd70bd950a715d0f82803d63fe3dcdd5853e8ae1d322949813c4007e3a0a19b59', aura: { bytes: 16452, sha256: '4796db2e8a584dc5c1883b6f7396dc0071778a67410c61c988b3bf95c8397ea5' } },
  { name: 'gold', from: 'pillars', tone: [1.0, 0.89, 0.51], bytes: 110258, sha256: '3d2b40c585619621a9c735f3e4e07ec6ad976a1014e5007272dedaf55bc74747', aura: { bytes: 24696, sha256: 'a5b8cd3076556ea437eb9e6f066a2986c2a1e8355c8857ca88007d70ec047019' } },
  { name: 'sakura', from: 'cliffs', tone: [1.0, 0.7, 0.78], bytes: 89052, sha256: '9db5dc49730de0060262b510339ccee8776a37e1dae0f913f2bb49b9102e5e66', aura: { bytes: 19376, sha256: 'ca0fdd9ab258eadc0d6b1c212eb763ca3704483b27820236e87cc545d3d9f615' } },
  { name: 'violet', from: 'yso', tone: [0.81, 0.73, 1.0], bytes: 19174, sha256: '08ac8969a4a621d20993be6ea01587573938097345234c093dbc1655af6d505e', aura: { bytes: 5282, sha256: '12139dda824585d3a6f52de434f1edd5fae7c544d7ef6834048073b3669925b7' } },
].map(Object.freeze));
export const INK_FILES = Object.freeze({ // 兩張字圖：招式名稱六個字、中文大寫數字十四個字（demo/ink_atlas.py）
  name: Object.freeze({ bytes: 44078, sha256: 'dbce55f9ef340ba8b7d31818c4481d447c364bc51bcb657eb2715e64a33de085' }),
  digits: Object.freeze({ bytes: 44620, sha256: '56f0bcf952941161bb77086051b40fa256747fe0f7c64f181e22fe44954feb8f' }),
});
// 抓節奏的等級字：英文、水墨中文各四張（g211-strike-ui work/src/bake_words.py；水墨字和招式名稱同一支筆）。每次集滿抽一套，只載那四張。字跟著外觀走（odin-strike-notes.mjs wordSet）：word、ink 是甲鍛環的英文、中文，ink-*、rift-* 是乙墨斬、丙裂界的
export const GRADE_FILES = Object.freeze({
  word: Object.freeze({
    perfect: Object.freeze({ w: 618, h: 219, bytes: 46482, sha256: '7e697a2f93de756f806f282909d34024e8eb14db5bcb4804ce85f82b4a33a6ea' }),
    great: Object.freeze({ w: 486, h: 224, bytes: 39356, sha256: 'ba2013a441f13da1f16ac80ccb80ad3c87f9ec916b5c8417a1537c1167c07b89' }),
    good: Object.freeze({ w: 394, h: 219, bytes: 31550, sha256: '30702fd4ef949b824feb357039b0d6cbabbdd799cc199dcbfb6857c7f5b38964' }),
    miss: Object.freeze({ w: 318, h: 174, bytes: 24042, sha256: '8465254d20090104974dd851ecceb407a14db37352b43cc5a8141813db309142' }),
  }),
  ink: Object.freeze({
    perfect: Object.freeze({ w: 618, h: 417, bytes: 83122, sha256: '3e08272c6f7ed7e35868d03a5799f2650486127d428a2365da03678592f86f58' }),
    great: Object.freeze({ w: 486, h: 328, bytes: 64546, sha256: '64cfb703e3d29a194735f8196d1d85c7bea963df6639c2a238f67f5e5b3eae94' }),
    good: Object.freeze({ w: 394, h: 267, bytes: 42608, sha256: 'b7e26a4e27073046b77e9757a2e1c744ac830b8f8a69847ccaa5039b12e982c7' }),
    miss: Object.freeze({ w: 318, h: 203, bytes: 28896, sha256: '2b07815726172a3e6a2437e09b08214a993e1816f5c2c38461a395c42e00834b' }),
  }),
  'ink-word': Object.freeze({
    perfect: Object.freeze({ w: 618, h: 210, bytes: 59186, sha256: '116c5d1cbf425bd45c0cfe7b7ebd3370b7c20e06b170c0b87445affdfc4f4507' }),
    great: Object.freeze({ w: 486, h: 212, bytes: 45910, sha256: '88ffbd0c7bb0eae4c4a2f7cde20897356f9d7b6579966acb8294fe4d780020d4' }),
    good: Object.freeze({ w: 394, h: 200, bytes: 33738, sha256: '6f4313db787f974c0d2b9218d3b365a4f7923b754794084cb04cf40d31ee4856' }),
    miss: Object.freeze({ w: 318, h: 175, bytes: 21380, sha256: '6829dbc90edad6ce903eb7327c3bf483200cfaf0b371f9a640023fc6f1807b44' }),
  }),
  'ink-ink': Object.freeze({
    perfect: Object.freeze({ w: 618, h: 410, bytes: 83862, sha256: '6a0af53af9a7e4f19f69316679a12225a2525cafdd98341c0564d0a60cc1a755' }),
    great: Object.freeze({ w: 486, h: 333, bytes: 58880, sha256: '76210480b62b905699b0e9c0f1b8e116198f1937f2db7e0123cf77f2ae9f2d77' }),
    good: Object.freeze({ w: 394, h: 276, bytes: 38172, sha256: 'b7b1010418ad2e91bb3f95034eb080a398951a8b395ef47cd0b180959e22fd30' }),
    miss: Object.freeze({ w: 318, h: 202, bytes: 23910, sha256: '8bf265799a2bfec27824ebbe1b78b2827faa0159f75942da0671e73fcee55a0b' }),
  }),
  'rift-word': Object.freeze({
    perfect: Object.freeze({ w: 618, h: 213, bytes: 48294, sha256: '832f81251c79fb969d5c88ca2e8937acc856af51d4256739bfd4624d4a7af5f4' }),
    great: Object.freeze({ w: 486, h: 207, bytes: 39944, sha256: '7e1e274b239a5099c88c882e5084628e2ea023c1173502b0579cd562878cf7b7' }),
    good: Object.freeze({ w: 394, h: 210, bytes: 32386, sha256: '6ccc41df47d569c76e6d79a8a49c07e5c8d144dbeb4155ec17cba3602c5d633f' }),
    miss: Object.freeze({ w: 318, h: 178, bytes: 24956, sha256: '1edd0f815b538990051cf303b77932143cedbdebdd3b639b8b8438c742c7e314' }),
  }),
  'rift-ink': Object.freeze({
    perfect: Object.freeze({ w: 618, h: 396, bytes: 75622, sha256: '0e1f703d32e4dde0005fb9453c664182bde9d25a053653bf7033f967a966044d' }),
    great: Object.freeze({ w: 486, h: 318, bytes: 62124, sha256: '71db571a3abc5deda655c543a4376ab9207248b3926260b38ae895dac9bde2a5' }),
    good: Object.freeze({ w: 394, h: 239, bytes: 38634, sha256: '02bbbcb11c00df30c8c1922532d8757b4fc43225f85be836d9735d9b7cdd0d7d' }),
    miss: Object.freeze({ w: 318, h: 195, bytes: 25930, sha256: '776448ee097f4b3a0198737815ca8c9167ef0974e2e202f0ac6ccff412e3eacb' }),
  }),
});
// 節奏手勢外觀的圖集（odin-strike-notes-pen.mjs RECT；g211-strike-ui work/src/bake_atlas.py）：存的是高低起伏不是顏色，無損，不能重壓。notes 每一種外觀都要；ink 墨斬的筆觸，抽到才載（NOTE_SKINS 的 extra）
export const NOTE_FILES = Object.freeze({ notes: Object.freeze({ w: 512, h: 640, bytes: 93202, sha256: '8ab64e6bbf2d0cc57ae8165036f0d89291989b9f29e9610f411bb2275048ff5a' }), ink: Object.freeze({ w: 512, h: 512, bytes: 229214, sha256: '4c5252f02962f926cebca58a072edd2442a44999531ef58b6c8a9c6ea4c1f53a' }) });
// 檔案和照片天空、洞穴星雲放在一起：不進 Git，部署時放 public/ro/client/sky/，網址帶 sha256 前 12 碼（同 odin-sky.mjs skyPhotoUrl）。署名＝系統設定頁最下方 #skyCredits 那一行（13 張都出自那行列的七張 NASA 原圖）
const url = (name, { sha256 }) => `/ro/client/sky/strike-${name}.webp?v=${sha256.slice(0, 12)}`;
export const STRIKE_ART = Object.freeze({ nebulae: Object.freeze(NEBULAE.map(n => Object.freeze({ ...n, url: url(n.name, n), aura: url(`${n.name}-a`, n.aura) }))), words: url('name', INK_FILES.name), digits: url('digits', INK_FILES.digits), notes: Object.freeze(Object.fromEntries(Object.entries(NOTE_FILES).map(([name, f]) => [name, url(name === 'notes' ? name : `notes-${name}`, f)]))),
  grades: Object.freeze(Object.fromEntries(Object.entries(GRADE_FILES).map(([set, files]) => [set, Object.freeze(Object.fromEntries(Object.entries(files).map(([grade, f]) => [grade, Object.freeze({ url: url(`grade-${set}-${grade}`, f), ratio: f.h / f.w })])))]))) });

// 洗牌輪流：全部出過一輪才重複；同一張原圖的原色與調色不連續出現（跨輪也算）。回傳 next()
export function nebulaBag(list, rnd) {
  let bag = [], last = null; const kin = (a, b) => a !== null && (a.name === b.name || (a.from ?? a.name) === (b.from ?? b.name));
  const deal = () => { for (let tries = 0; tries < 60; tries++) { const rest = [...list], out = []; let prev = last; while (rest.length) { const ok = rest.filter(n => !kin(prev, n)); if (!ok.length) break; prev = ok[Math.floor(rnd() * ok.length)]; out.push(prev); rest.splice(rest.indexOf(prev), 1); } if (!rest.length) return out; } return [...list]; }; // 排不出來（只給一、兩張時）就照原順序
  return () => { if (!bag.length) bag = deal(); last = bag.shift() ?? null; return last; };
}
