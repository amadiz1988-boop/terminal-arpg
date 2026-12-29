// G8L-211 真的落葉與櫻花：一張圖集 50 格（24 種葉、21 種花瓣、2 種整朵花；泡水、枯黃、花萼那 3 格不用），全部是真實照片去背；平常的落葉櫻花（odin-gfx-weather.mjs）和氣象事件的（odin-gfx-drift.mjs）共用同一份，遊戲裡沒有第二種畫法。
// 每一片用自己的編號挑一格，大小、明暗小幅變化。圖集是私有素材（作者與授權見交付資料夾），裝法照水的貼圖包（odin-water-pack.mjs：手機 ASTC、桌機 -pc 同一份內容）。用到才抓；還沒到或抓不到＝那幾片先不畫。
import { LIGHT } from './odin-gfx-glsl.mjs';
import { fetchWater, putWater, takesAstc } from './odin-water-pack.mjs';

export const LEAF_PACK = Object.freeze({ file: 'leaf-petal', sha: Object.freeze(['0e5ea308559efe9dcab62ff09744eeaf19dd6cf72a1d23fa9f0b61c6cc3e72fc', '48b40bbb3185973802bbc8a2a8cd5f3ca060e0c841d7acc0d83fabb9f92e1b7a']), bytes: Object.freeze([160881, 699306]) });
export const CELLS = 50, SHEET = Object.freeze([1024, 512]), INSET = 1 / 32; // 每格四邊往內縮一點：縮小版才不會沾到隔壁那格
const NL = JSON.parse('"\\n"'); // a line break the stage bundler does not fold into a literal one (odin-dof.mjs)
// 頂點、片段兩邊共用。uCell：（左, 上, 寬, 真實半寬幾格）；leafPick 用 0～1 的亂數挑一格：葉 0～23；花瓣 24～30、36～49，整朵 34～35；泡水 31、枯黃 32、花萼 33 不挑（使用者那一輪退回：黑紋、暗紅，散在草地上像髒掉）
export const FOLIAGE_GLSL = [
  `uniform vec4 uCell[${CELLS}];`,
  // 照格子表的建議用途：空中只用平整、鮮豔的；捲的、破的、乾的留在地上。近黑的楓 3%；花瓣照圖集的權重（花瓣各 1；整朵 空中各 0.2、貼地各 0.3）
  'const int LEAF_AIR[13] = int[13](0, 1, 2, 3, 5, 9, 13, 14, 17, 18, 19, 20, 23);',
  'int leafPick(float r, bool leaf, bool low) { if (leaf) { if (!low) return LEAF_AIR[int(r * 12.99)]; int i = r < 0.03 ? 4 : int((r - 0.03) * 23.7); return r < 0.03 || i < 4 ? i : i + 1; }',
  '  float v = r * (low ? 21.6 : 21.4); if (v < 21.0) { int i = int(v); return i < 7 ? 24 + i : 29 + i; } return v < (low ? 21.3 : 21.2) ? 34 : 35; }',
  'float leafHalf(int i, float r) { return i < 24 ? uCell[i].w * 1.5 * (0.85 + 0.3 * r) : (0.077 + 0.032 * r) * (i == 34 || i == 35 ? 2.0 : 1.0); } // 葉子：照片量到的真實大小 ×1.5；花瓣：使用者 12/10 定的大小不變（舊的畫法只占七成寬）',
  'vec3 leafTone(float r) { return vec3(0.95 + 0.1 * r); } // 只有明暗差一點，顏色一律照照片、不染',
].join(NL);
// 片段：z 是這一片自己的 -1～1，px 是一個像素跨過多少 z。最小兩級的格邊有很淡的殘留：透明度 0.2 以下壓掉，遠處才不會有淡框
export const FOLIAGE_FS = 'uniform sampler2D uLeaf; vec4 leafAt(vec4 cell, vec2 z, float px) { if (max(abs(z.x), abs(z.y)) > 1.0) return vec4(0.0); vec4 c = textureLod(uLeaf, cell.xy + (z * 0.5 + 0.5) * vec2(cell.z, cell.z * 2.0), log2(max(px * 0.5 * cell.z * 1024.0, 1.0)) - 0.4); c.a = clamp((c.a - 0.2) * 1.25, 0.0, 1.0); return c; }';
// 地面的那一份光（太陽有沒有被樹、房子擋住、天光、雲影，odin-gfx-glsl.mjs LIGHT；同人形影的用法）：曬得到＝1、顏色不變，影子裡只剩天光，所以變暗、偏冷；最暗留三成五。沒有光影檔的地圖只吃雲影，沒接上（測試頁）＝1。
// 頂點：vG211Pos＝拿哪一點去問有沒有被擋住。平面的光影檔問這一片順著陽光落到地上的那一點（uSunWay＝每高一格，影子往旁邊移幾格）；
// 光影包（uG211World，odin-gfx-world-glsl.mjs worldRead）是立體的，直接問這一片自己：往山坡上推的那一點埋在土裡，空中的花瓣會全黑（12/30 天津町）
export const LIT_VS = 'out vec3 vG211Pos; uniform vec2 uSunWay; uniform float uG211World; void litAt(vec3 w, float g) { if (uG211World > 0.5) { vG211Pos = vec3(w.x, -w.y, w.z); return; } vec2 p = w.xz + uSunWay * max(w.y - g, 0.0); vG211Pos = vec3(p.x, -g, p.y); }';
export const LIT_FS = ['precision highp sampler2D; in vec3 vG211Pos;', LIGHT,
  'vec3 leafLit() { if (uG211On < 0.5) return vec3(1.0); float cl = g211Cloud(vG211Pos.xz); if (uG211HasBake < 0.5) return vec3(mix(1.0, cl, 0.6));',
  '  vec3 s = g211Bake(vG211Pos.xz); return clamp((uG211Sun * s.r * cl + uG211Sky * s.g) / max(uG211Sun + uG211Sky, vec3(0.01)), 0.35, 1.0); }',
  // c＝照片的顏色、k＝翻面與明暗。花瓣薄，光會透過去：翻面加上樹影最暗也有正面的六成、偏粉，不會疊乘成黑的；偏藍的灰調回近白
  'vec3 foliageLit(vec3 c, vec3 k, bool leaf) { k *= leafLit(); if (leaf) return c * k; float blue = max(c.b - c.r, 0.0); return min((c + vec3(blue, 0.7 * blue, 0.0)) * 1.1, 1.0) * max(k, vec3(0.64, 0.58, 0.60)); }'].join(NL);
export const sunWay = d => { if (!d) return [0, 0]; const up = Math.max(0.25, Math.abs(d[1])); return [-d[0] / up, -d[2] / up]; }; // d：往太陽的方向（y 往上為負）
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
