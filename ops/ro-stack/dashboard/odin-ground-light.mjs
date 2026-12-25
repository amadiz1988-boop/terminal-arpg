// G8L-211 原廠光照圖用不到就還：套了世界光影包（odin-gfx-world.mjs），地面著色器一次都不讀 Legacy 的光照圖（worldGround 換掉那一行），它卻還占著顯示卡（全部地圖合計約 700 MB，一張最多 17 MB）。
// 光影包好了 → 換成 8×8 全亮的一小張；退回舊畫面（平衡器第 4 級、關掉畫面增強）→ 重抓這張圖的 .gnd（進圖時抓過，瀏覽器快取有）再傳一次，不在記憶體裡留一份。
// 原廠對照：Loaders/Ground.js parseLightmaps、Renderer/Map/Ground.js initLightmap。

// 照原廠的排法拼成一張（說明在 odin-rbl-worker-loads.mjs；背景執行緒也用這一支）
export function lightmapImage({ lightmap: { count, data, per_cell: per } }) {
  const cols = Math.round(Math.sqrt(count)), rows = Math.ceil(Math.sqrt(count)), W = cols * 8;
  let plain = true;
  for (let i = 0; plain && i < count; i++) for (let k = i * 4 * per + per, end = k + 192; k < end; k++) if (data[k]) { plain = false; break; }
  const n = plain ? 1 : 4, out = new Uint8Array(W * rows * 8 * n);
  for (let i = 0; i < count; i++) {
    const from = i * 4 * per, to = (i % cols) * 8 + ((i / cols) | 0) * 8 * W;
    for (let k = 0; k < 64; k++) {
      const at = (to + (k & 7) + (k >> 3) * W) * n;
      if (n === 4) { out[at] = data[from + per + k * 3]; out[at + 1] = data[from + per + k * 3 + 1]; out[at + 2] = data[from + per + k * 3 + 2]; }
      out[at + n - 1] = data[from + k];
    }
  }
  return out;
}

// .gnd 的開頭：標記 4＋版本 2＋寬 4＋高 4＋縮放 4｜貼圖幾張、檔名多長、檔名｜光照圖幾塊、每塊寬、高、每點幾個位元組、資料
export function lightmapOf(buffer) {
  const v = new DataView(buffer); if (v.getUint32(0, true) !== 0x4e475247) throw new Error('不是 .gnd'); // GRGN
  const at = 26 + v.getUint32(18, true) * v.getUint32(22, true), count = v.getUint32(at, true), per_cell = v.getUint32(at + 4, true) * v.getUint32(at + 8, true) * v.getUint32(at + 12, true);
  return { count, per_cell, data: new Uint8Array(buffer, at + 16, count * per_cell * 4) };
}
export const gndName = rsw => /([^\0\\/]+\.gnd)/i.exec(new TextDecoder('latin1').decode(new Uint8Array(rsw, 0, Math.min(rsw.byteLength, 200))))?.[1]; // 有些地圖借別張的地面（競技場、大廳）：.rsw 開頭寫著是哪一個

export function createGroundLight({ gl, Ground, root, map, load = async path => { const r = await fetch(path); if (!r.ok) throw new Error(`HTTP ${r.status}`); return r.arrayBuffer(); } }) {
  let gone = false;
  return {
    onMap() { gone = false; }, get gone() { return gone; },
    drop() { if (gone || !Ground.g8lLight) return; gone = true; Ground.g8lLight(gl, new Uint8Array(64).fill(255), 1); },
    async restore() {
      if (!gone) return; gone = false; const name = map();
      try { const gnd = gndName(await load(`${root}data/${name}.rsw`)), lightmap = lightmapOf(await load(`${root}data/${gnd}`)); if (name === map() && !gone) Ground.g8lLight(gl, lightmapImage({ lightmap }), lightmap.count); } catch (error) { if (name === map()) gone = true; globalThis.console?.warn?.('[odin] ground light:', error); }
    },
  };
}
