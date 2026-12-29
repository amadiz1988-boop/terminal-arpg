// G8L-211 真的落葉與櫻花：一張圖集 36 格（24 種葉、10 種花瓣與花萼、2 種整朵花），全部是真實照片去背；平常的落葉櫻花（odin-gfx-weather.mjs）和氣象事件的（odin-gfx-drift.mjs）共用同一份，遊戲裡沒有第二種畫法。
// 每一片用自己的編號挑一格，大小、明暗小幅變化。圖集是私有素材（作者與授權見交付資料夾），裝法照水的貼圖包（odin-water-pack.mjs：手機 ASTC、桌機 -pc 同一份內容）。用到才抓；還沒到或抓不到＝那幾片先不畫。
import { fetchWater, putWater, takesAstc } from './odin-water-pack.mjs';

export const LEAF_PACK = Object.freeze({ file: 'leaf-petal', sha: Object.freeze(['8ba7e8f1c09af6f5d5dc10bc5e6384b30aac2f057c79b97f7c32b23fbab1998c', '2202b77ce02c3a1c7143057b1abbd768c9ba85467c6a822ec21e5d0c8520e4db']), bytes: Object.freeze([137176, 596889]) });
export const CELLS = 36, SHEET = Object.freeze([1024, 512]), INSET = 1 / 32; // 每格四邊往內縮一點：縮小版才不會沾到隔壁那格
const NL = JSON.parse('"\\n"'); // a line break the stage bundler does not fold into a literal one (odin-dof.mjs)
// 頂點、片段兩邊共用。uCell：（左, 上, 寬, 真實半寬幾格）；leafPick 用 0～1 的亂數挑一格：葉 0～23；空中的花瓣 24～32，地上的多了花萼 33、偶爾整朵 34～35
export const FOLIAGE_GLSL = [
  `uniform vec4 uCell[${CELLS}];`,
  // 照格子表的建議用途：空中只用平整、鮮豔的；捲的、破的、乾的留在地上。近黑的楓、枯黃的花瓣 3%，花萼、整朵花 5%
  'const int LEAF_AIR[13] = int[13](0, 1, 2, 3, 5, 9, 13, 14, 17, 18, 19, 20, 23);',
  'int leafPick(float r, bool leaf, bool low) { if (leaf) { if (!low) return LEAF_AIR[int(r * 12.99)]; int i = r < 0.03 ? 4 : int((r - 0.03) * 23.7); return r < 0.03 || i < 4 ? i : i + 1; }',
  '  if (!low) return r > 0.98 ? 35 : 24 + int(r * 7.14); return r < 0.03 ? 32 : r < 0.08 ? 33 : r < 0.105 ? 34 : r < 0.13 ? 35 : 24 + int((r - 0.13) * 9.19); }',
  'float leafHalf(int i, float r) { return i < 24 ? uCell[i].w * 1.5 * (0.85 + 0.3 * r) : (0.077 + 0.032 * r) * (i > 33 ? 2.0 : 1.0); } // 葉子：照片量到的真實大小 ×1.5；花瓣：使用者 12/10 定的大小不變（舊的畫法只占七成寬）',
  'vec3 leafTone(float r) { return vec3(0.9 + 0.16 * r, 0.88 + 0.16 * r, 0.84 + 0.18 * r); }',
].join(NL);
// 片段：z 是這一片自己的 -1～1，px 是一個像素跨過多少 z。最小兩級的格邊有很淡的殘留：透明度 0.2 以下壓掉，遠處才不會有淡框
export const FOLIAGE_FS = 'uniform sampler2D uLeaf; vec4 leafAt(vec4 cell, vec2 z, float px) { if (max(abs(z.x), abs(z.y)) > 1.0) return vec4(0.0); vec4 c = textureLod(uLeaf, cell.xy + (z * 0.5 + 0.5) * vec2(cell.z, cell.z * 2.0), log2(max(px * 0.5 * cell.z * 1024.0, 1.0)) - 0.4); c.a = clamp((c.a - 0.2) * 1.25, 0.0, 1.0); return c; }';
export function cellTable(cells, out = new Float32Array(CELLS * 4)) { // 檔裡的 [x, y, 邊長, 真實半寬] → uCell
  cells.forEach(([x, y, size, half], i) => { const cut = size * INSET; out.set([(x + cut) / SHEET[0], (y + cut) / SHEET[1], (size - 2 * cut) / SHEET[0], half * (1 - 2 * INSET)], i * 4); }); return out;
}
export function createFoliage({ gl, glState, load = fetchWater }) {
  const table = new Float32Array(CELLS * 4), UNIT = 11; let asked = null, tex = null;
  return {
    want() { // 要畫花葉的那一格才叫；第一次開始抓，到了才回貼圖
      if (!asked) { const mine = asked = {}; load(LEAF_PACK, takesAstc(gl)).then(pack => { if (asked !== mine) return; const was = glState.tex2d?.get(gl.TEXTURE0 + UNIT) ?? null, unit = glState.unit ?? gl.TEXTURE0; const got = putWater(gl, pack, 'leaf-petal', UNIT); cellTable(pack.data.cells, table); gl.activeTexture(gl.TEXTURE0 + UNIT); gl.bindTexture(gl.TEXTURE_2D, was); gl.activeTexture(unit); tex = got; }).catch(error => console.warn('[odin] leaf atlas:', error)); }
      return tex;
    },
    bind(at) { gl.activeTexture(gl.TEXTURE0 + UNIT); gl.bindTexture(gl.TEXTURE_2D, tex); gl.uniform1i(at('uLeaf'), UNIT); gl.uniform4fv(at('uCell'), table); },
    free() { if (tex) gl.deleteTexture(tex); asked = tex = null; }, lost() { asked = tex = null; }, ready: () => tex !== null,
  };
}
