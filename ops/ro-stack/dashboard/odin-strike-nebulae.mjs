// G8L-211 奧丁之擊：13 張星雲（使用者 12/22 R35、R36「都用 不用挑」）：七張 NASA 原圖完全不調色＋六張離線調好主色（極光、血月、深海、黃金、櫻紅、幽紫）。圖與參數由 g211-odin-strike demo/nebulae.py 產生，執行時不調色。mist：累積時用的小張（demo/mist.py，原圖中央縮到 256）。
// from 原圖是哪一張；soft 0＝霧直接用原色原紋路、1＝霧柔一點（gain 霧的亮度倍率、tint 霧底的顏色）；tone 光縫與邊緣光的顏色（該張的亮部色）；zoom 霧取中央多大一塊（不露出圓邊）；aim 圖的中心對準角色（獅子星雲的圓環剛好圍住人）
export const NEBULAE = Object.freeze([
  { name: 'cathead', from: 'cathead', soft: 0, gain: 1, tint: [0, 0, 0], tone: [1.0, 0.71, 0.63], zoom: 0.68, bytes: 64480, sha256: '2227d21f7f541db5d212b49766be17dfe011da3e66709a7962ece66379bd2c9a', mist: { bytes: 13104, sha256: '765e6a2b62fafbe5f3763e701f62fbc92670faaca103d157ab018cd831bf337b' } },
  { name: 'cliffs', from: 'cliffs', soft: 0, gain: 1, tint: [0, 0, 0], tone: [1.0, 0.75, 0.58], zoom: 0.68, bytes: 78938, sha256: '702505d3dfbd6509bcedc84d3b5465de399aa20cc87c7636e2f6569d42b42eb8', mist: { bytes: 13978, sha256: '642dc29fcf08eb45985b11bb4fc770bfecf91a680a31b2922a5be98f647955e6' } },
  { name: 'tarantula', from: 'tarantula', soft: 0, gain: 1, tint: [0, 0, 0], tone: [1.0, 0.86, 0.81], zoom: 0.68, bytes: 78770, sha256: 'd1d2a60f0d54794f1be08723460e84cd44dffe41a1a17ebf8e149bf6bb9a6fe4', mist: { bytes: 14070, sha256: '73030c08cce9d644ff86390f070ea545e641ae325376d976317f5c2042a1656b' } },
  { name: 'pillars', from: 'pillars', soft: 0, gain: 1, tint: [0, 0, 0], tone: [1.0, 0.82, 0.5], zoom: 0.66, bytes: 113426, sha256: '886b5cd2681772c16f938ba3ec0f35c8a16d49c3e1f6e68e4ad14df79497ecd4', mist: { bytes: 18662, sha256: 'ed703735604f6cba4d29b70d079e6feaa06ea1b83714ff811beeab77e3265b4c' } },
  { name: 'lion', from: 'lion', soft: 0, gain: 1, tint: [0, 0, 0], tone: [1.0, 0.73, 0.89], zoom: 0.6, aim: true, bytes: 21150, sha256: '98263e98388aacf3fb953669e4ee571d852feaa2edd2beff4dc7b3beb7fa3205', mist: { bytes: 3752, sha256: 'f3c8d43ae34aa22407fe16a0b76762c50301ede1d063e59826b2b76f8291885a' } },
  { name: 'trifid', from: 'trifid', soft: 0, gain: 1, tint: [0, 0, 0], tone: [1.0, 0.8, 0.7], zoom: 0.68, bytes: 25942, sha256: 'ef2ce4b33849d7cddde0c600ec83d5eeeffd9ece045fbfe0c867e9623f4f804f', mist: { bytes: 4520, sha256: 'e63f84ca6cbadd406472e8d3b893c1806a51ca665390763ac997f6e7c1947334' } },
  { name: 'yso', from: 'yso', soft: 0, gain: 1, tint: [0, 0, 0], tone: [0.68, 0.78, 1.0], zoom: 0.66, bytes: 27474, sha256: 'c1bf2f49cb7713fa693c8d166a6a6bf6c60ed5f6b41dbff0661eb22a9cbbe936', mist: { bytes: 4192, sha256: 'eeeda6a85125d05c5f4a5f7ac7e9b156c8e1613d2e5ed5491e37fa6720304503' } },
  { name: 'aurora', from: 'trifid', soft: 1, gain: 1.07, tint: [0.041, 0.108, 0.132], tone: [0.64, 1.0, 0.75], zoom: 0.68, bytes: 23786, sha256: 'd953e384f5fc9cdec46422237b308e15c7ea02cf2b3fd731d05295ff5791df2b', mist: { bytes: 4542, sha256: '1bb39d6bda2059cea8a141429aa07b4dc56bb90532039a54fde4cd5b251100d9' } },
  { name: 'bloodmoon', from: 'tarantula', soft: 1, gain: 0.81, tint: [0.149, 0.031, 0.035], tone: [1.0, 0.73, 0.42], zoom: 0.68, bytes: 75460, sha256: '38ae7c29fba9f72753e83d5be7f6e7567ec7f8e9023017a5899d834e6882e949', mist: { bytes: 14330, sha256: '3181fbc94e6d2b23fc4054e3dca8014da3c7e121635be56bfe7340248d90b2a0' } },
  { name: 'deepsea', from: 'cathead', soft: 1, gain: 1.05, tint: [0.02, 0.087, 0.146], tone: [0.7, 0.96, 1.0], zoom: 0.68, bytes: 70788, sha256: 'd70bd950a715d0f82803d63fe3dcdd5853e8ae1d322949813c4007e3a0a19b59', mist: { bytes: 15194, sha256: '12f3854bb7bd595ad434108da36fc27beaa333b421070c2ca98fe41a75df5fa2' } },
  { name: 'gold', from: 'pillars', soft: 1, gain: 0.88, tint: [0.089, 0.08, 0.06], tone: [1.0, 0.89, 0.51], zoom: 0.66, bytes: 110258, sha256: '3d2b40c585619621a9c735f3e4e07ec6ad976a1014e5007272dedaf55bc74747', mist: { bytes: 20586, sha256: 'f8f42aaccb3bd361a334fb9162ddc0964e40252cee655dc24471d1ba0558dfc8' } },
  { name: 'sakura', from: 'cliffs', soft: 1, gain: 0.77, tint: [0.11, 0.037, 0.122], tone: [1.0, 0.7, 0.78], zoom: 0.68, bytes: 89052, sha256: '9db5dc49730de0060262b510339ccee8776a37e1dae0f913f2bb49b9102e5e66', mist: { bytes: 16774, sha256: '56d15cd07c9005d14dade2bbf56ae309193b6d3e180e7d06a7f3ae27293ba0b6' } },
  { name: 'violet', from: 'yso', soft: 1, gain: 0.73, tint: [0.079, 0.047, 0.168], tone: [0.81, 0.73, 1.0], zoom: 0.66, bytes: 19174, sha256: '08ac8969a4a621d20993be6ea01587573938097345234c093dbc1655af6d505e', mist: { bytes: 3544, sha256: '76fb3120e0b33695a0f6be2fc24725985ba59c3b12825c149c185b32e68822d5' } },
].map(Object.freeze));
export const INK_FILES = Object.freeze({ // 兩張字圖：招式名稱六個字、中文大寫數字十四個字（demo/ink_atlas.py）
  name: Object.freeze({ bytes: 44078, sha256: 'dbce55f9ef340ba8b7d31818c4481d447c364bc51bcb657eb2715e64a33de085' }),
  digits: Object.freeze({ bytes: 44620, sha256: '56f0bcf952941161bb77086051b40fa256747fe0f7c64f181e22fe44954feb8f' }),
});
// 檔案和照片天空、洞穴星雲放在一起：不進 Git，部署時放 public/ro/client/sky/，網址帶 sha256 前 12 碼（同 odin-sky.mjs skyPhotoUrl）。署名＝系統設定頁最下方 #skyCredits 那一行（13 張都出自那行列的七張 NASA 原圖）
const url = (name, { sha256 }) => `/ro/client/sky/strike-${name}.webp?v=${sha256.slice(0, 12)}`;
export const STRIKE_ART = Object.freeze({ nebulae: Object.freeze(NEBULAE.map(n => Object.freeze({ ...n, url: url(n.name, n), small: url(`${n.name}-s`, n.mist) }))), words: url('name', INK_FILES.name), digits: url('digits', INK_FILES.digits) });

// 洗牌輪流：全部出過一輪才重複；同一張原圖的原色與調色不連續出現（跨輪也算）。回傳 next()
export function nebulaBag(list, rnd) {
  let bag = [], last = null; const kin = (a, b) => a !== null && (a.name === b.name || (a.from ?? a.name) === (b.from ?? b.name));
  const deal = () => { for (let tries = 0; tries < 60; tries++) { const rest = [...list], out = []; let prev = last; while (rest.length) { const ok = rest.filter(n => !kin(prev, n)); if (!ok.length) break; prev = ok[Math.floor(rnd() * ok.length)]; out.push(prev); rest.splice(rest.indexOf(prev), 1); } if (!rest.length) return out; } return [...list]; }; // 排不出來（只給一、兩張時）就照原順序
  return () => { if (!bag.length) bag = deal(); last = bag.shift() ?? null; return last; };
}
