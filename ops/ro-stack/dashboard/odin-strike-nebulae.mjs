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
// 抓節奏的等級字：英文、水墨中文各四張（g211-strike-timing demo/art.py、grades.py；水墨字和招式名稱同一支筆）。每次集滿抽一套，只載那四張
export const GRADE_FILES = Object.freeze({
  word: Object.freeze({
    perfect: Object.freeze({ w: 618, h: 171, bytes: 26342, sha256: '0892e8406e31e828aececea190818712b392c7027b432267b4926b344a83a9dc' }),
    great: Object.freeze({ w: 486, h: 157, bytes: 20014, sha256: 'abb94860d6bda71a7815536a6457ca1df48933a3cf5c9541bf3f74f8c798e465' }),
    good: Object.freeze({ w: 394, h: 134, bytes: 17212, sha256: '4369ea129223829490fb9bc59f411c1ef9bbbdee2aa2b147bc92b1e3f1025417' }),
    miss: Object.freeze({ w: 318, h: 135, bytes: 16650, sha256: '4aaa137eac1d04d160a18b811e57ab5030fe0e70dde5f968b2b852daed71d968' }),
  }),
  ink: Object.freeze({
    perfect: Object.freeze({ w: 618, h: 397, bytes: 64874, sha256: '58d1abc482403bf679aff5b7eef292661d8fa2fd73a3de9dae7759eda037cd15' }),
    great: Object.freeze({ w: 486, h: 320, bytes: 50998, sha256: '52e621a50a5954fe98b4141c7ea4cbf2ac4e63b09c803ac8664d6eb75596f3e1' }),
    good: Object.freeze({ w: 394, h: 253, bytes: 34266, sha256: 'f39243a959deb73591072f873c82d1e1af762f2a95213c42b8e3a92a393d6887' }),
    miss: Object.freeze({ w: 318, h: 197, bytes: 23864, sha256: '8a97cdcc64553205eff1348b2c8d6bad749aaf14773f18fa8781351639c6e6fc' }),
  }),
});
// 檔案和照片天空、洞穴星雲放在一起：不進 Git，部署時放 public/ro/client/sky/，網址帶 sha256 前 12 碼（同 odin-sky.mjs skyPhotoUrl）。署名＝系統設定頁最下方 #skyCredits 那一行（13 張都出自那行列的七張 NASA 原圖）
const url = (name, { sha256 }) => `/ro/client/sky/strike-${name}.webp?v=${sha256.slice(0, 12)}`;
export const STRIKE_ART = Object.freeze({ nebulae: Object.freeze(NEBULAE.map(n => Object.freeze({ ...n, url: url(n.name, n), aura: url(`${n.name}-a`, n.aura) }))), words: url('name', INK_FILES.name), digits: url('digits', INK_FILES.digits),
  grades: Object.freeze(Object.fromEntries(Object.entries(GRADE_FILES).map(([set, files]) => [set, Object.freeze(Object.fromEntries(Object.entries(files).map(([grade, f]) => [grade, Object.freeze({ url: url(`grade-${set}-${grade}`, f), ratio: f.h / f.w })])))]))) });

// 洗牌輪流：全部出過一輪才重複；同一張原圖的原色與調色不連續出現（跨輪也算）。回傳 next()
export function nebulaBag(list, rnd) {
  let bag = [], last = null; const kin = (a, b) => a !== null && (a.name === b.name || (a.from ?? a.name) === (b.from ?? b.name));
  const deal = () => { for (let tries = 0; tries < 60; tries++) { const rest = [...list], out = []; let prev = last; while (rest.length) { const ok = rest.filter(n => !kin(prev, n)); if (!ok.length) break; prev = ok[Math.floor(rnd() * ok.length)]; out.push(prev); rest.splice(rest.indexOf(prev), 1); } if (!rest.length) return out; } return [...list]; }; // 排不出來（只給一、兩張時）就照原順序
  return () => { if (!bag.length) bag = deal(); last = bag.shift() ?? null; return last; };
}
