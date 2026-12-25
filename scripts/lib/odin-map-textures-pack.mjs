// G8L-211 場景貼圖包的寫檔（讀的那一半與格式說明在 ops/ro-stack/dashboard/odin-map-textures.mjs）。只排版、不壓縮貼圖：每一層的每個縮小版要先壓好 ASTC。
import { gzipSync } from 'node:zlib';
import { TEX, levelBytes } from '../../ops/ro-stack/dashboard/odin-map-textures.mjs';

// sheets：[{ w, h, levels, layers: [{ name, solid, data: [最大那個縮小版的位元組, 次大, …] }] }]；地面：一疊，names＝地面貼圖名單、layers 只有一層（name 不看）
export function writePack(block, sheets) {
  const head = Buffer.from(JSON.stringify({ v: TEX.v, block, sheets: sheets.map(s => ({ w: s.w, h: s.h, levels: s.levels, names: s.names ?? s.layers.map(l => l.name), solid: s.layers.map(l => Number(l.solid)) })) })), size = Buffer.alloc(4); size.writeUInt32LE(head.length);
  const parts = [size, head, Buffer.alloc((16 - (4 + head.length) % 16) % 16)];
  for (const s of sheets) for (let l = 0; l < s.levels; l++) for (const layer of s.layers) { if (layer.data[l]?.length !== levelBytes(s.w, s.h, l, block)) throw new Error(`${layer.name ?? 'ground'} 縮小版 ${l}：${layer.data[l]?.length} bytes`); parts.push(layer.data[l]); }
  return gzipSync(Buffer.concat(parts), { level: 9 });
}
// solid：true／1＝完全沒洞、2＝真的半透明（玻璃、水、光）、其他＝鏤空
// 模型貼圖分疊：一樣大的放一起，一疊最多 most 層；裝最多張的先（舞台只收前 STACK.most 疊，其他各自一張）
export function sheetsOf(items, most = 255) { // items：[{ w, h, … }]
  const kinds = new Map(), out = []; for (const i of items) { const k = `${i.w}x${i.h}`; (kinds.get(k) ?? kinds.set(k, []).get(k)).push(i); }
  for (const layers of kinds.values()) for (let i = 0; i < layers.length; i += most) out.push({ w: layers[0].w, h: layers[0].h, layers: layers.slice(i, i + most) });
  return out.sort((a, b) => b.layers.length - a.layers.length);
}
