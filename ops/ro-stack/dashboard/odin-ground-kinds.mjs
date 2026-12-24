// G8L-211 踩到的是什麼地（odin-gfx-touch.mjs、odin-gfx-prints.mjs）：由 scripts/gen-odin-ground-kinds.py 產生，不要手改。1,571 張戶外地面貼圖照貼圖名（看不出來的照平均色）找出沙 133 張、雪 28 張；其他（草地、泥土、石板、水）沒有反應，不列。
// 開圖時背景執行緒（odin-rbl-worker-loads.mjs packGround）查一次，每塊地一個位元組；遊戲中只讀那一格，不看貼圖、不算顏色。
// 種類編號同 odin-gfx-touch-glsl.mjs LOOK：0 沒有反應、1 沙、2 雪。每一列：貼圖名雜湊（FNV-1a 折成 24 位元），3 個位元組一個。
const TABLE = [
  'AKjJAjIkBnwEB9dTCj9UC45pD93zEEu9EdT8Ex97FIhqFMp7FlTmFwf1Ga4NHTvgIHBrJeOPJu4AJynhKB3XKgY0K7vALkOhLm6SL2TCL6qMMzSRM7PkNT15Nba6NhEkOK+zOoueOpMLPt/WPuCePxTfQHeMQXIURBuQRhhJSCZYSK2mSR5hSaXfSkhhTCqvUHg6U34YU99PVD13WKSSWU3qWhRkWtm/W/mWXKD8XZpHXZ12YAoAZdCdZumvZ6gqaPmKanCoasdYazLFbFnBbPwvbjqDbuHVb0mxd+9TerP4fcwmfly/fmt9gD4Mgf3ygrZ9hz40h2i8in9RisAMisgBi98XjEJ2jIWcjdT3j1IJlHMrlcJTmdo3m7gQnN75neH+oHkaoPhMpEGdp7v4tNybtq2Uty9nuIUVuu5nvORKvei0wjY1wvA6zOzbzcdYztDgz+rU0C4K0MUe05O31QH51sGO2IV12lpl4rCY452R5neE58eI6U1N7eiV8TNJ9mmt+QzP+beA+pOU/YJ3', // 沙
  'A92JCGM2JrbfJuSvKFIxOC1/PVriP0J9SKYfUA+ZX4nHc7sBdxDAgTP+h0BMh3d0iQoDi7xUqxulrhNDr2g0wEuS1MWC7yS28c099fqF909D//Wc', // 雪
];
let codes = null;
export function kindOf(name) {
  if (!codes) { codes = new Map(); TABLE.forEach((row, k) => { const b = atob(row); for (let i = 0; i < b.length; i += 3) codes.set(b.charCodeAt(i) << 16 | b.charCodeAt(i + 1) << 8 | b.charCodeAt(i + 2), k + 1); }); }
  let h = 2166136261; for (const c of String(name).trim()) { const v = c === '/' ? 92 : c.charCodeAt(0); h = Math.imul(h ^ (v > 64 && v < 91 ? v + 32 : v), 16777619) >>> 0; } // 只把英文變小寫：韓文是原始位元組
  return codes.get((h ^ (h >>> 24)) & 0xffffff) ?? 0;
}
// 整張圖每塊地（2×2 走路格）是什麼：ground＝Legacy Loaders/Ground.js 讀好的那一份（測試給的假地面沒有 surfaces：回 null）
export function groundKinds({ width, height, textures, tiles, surfaces }) {
  if (!tiles || !surfaces) return null;
  const by = textures.map(kindOf), out = new Uint8Array(width * height);
  for (let i = 0; i < out.length; i++) { const t = tiles[surfaces[i].tile_up]; out[i] = t ? by[t.texture] : 0; }
  return out;
}
