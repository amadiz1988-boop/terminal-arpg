// 石頭檔的讀法（寫法在 tools/rocks.mjs）：解壓縮 → 把「和上一點差多少」加回去 → 每點 16 位元組，直接交給顯示晶片
export const unzip = async response => new Uint8Array(await new Response(response.body.pipeThrough(new DecompressionStream('gzip'))).arrayBuffer());
/** 回傳 { 名字: { v: 點, i: 索引, lo, span } }；位置和岩層＝lo + 0～1 的值 × span */
export async function readStones(response, info, level) {
  const b = await unzip(response), out = {}; let at = 0;
  for (const [name, one] of Object.entries(info)) {
    const { nv, ni, lo, step } = one[level], v = new ArrayBuffer(nv * 16), W = new Uint16Array(v), B = new Uint8Array(v);
    for (let k = 0; k < 4; k++) { for (let i = 0, was = 0; i < nv; i++) { const d = b[at + i] | b[at + nv + i] << 8; was += d >> 1 ^ -(d & 1); W[i * 8 + k] = was; } at += nv * 2; }
    for (const k of [8, 9, 10, 12, 13, 14, 15]) { for (let i = 0, was = 0; i < nv; i++) B[i * 16 + k] = was = was + b[at + i] & 255; at += nv; }
    const ix = new Uint16Array(ni); for (let i = 0, top = 0; i < ni; i++) { const d = b[at + i] | b[at + ni + i] << 8; ix[i] = top - d; if (!d) top++; } at += ni * 2;
    out[name] = { v: B, i: ix, lo, span: step.map(q => q * 65535) };
  }
  return out;
}
