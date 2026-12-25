// G8L-211 場景貼圖包的第二段（中控 12/26）：進圖照舊載原本的圖（一樣快、一樣清楚），站穩後才在背景抓清晰版，悄悄換上；下次再來這張圖，包已經在瀏覽器的快取裡，進場就直接用（odin-map-textures.mjs packedTextures）。
// 只有清單 tex.v 是 2 的地圖走這裡（v 1 的進場就載包）。離圖、換圖：停止下載、還沒換上的貼圖還掉。瀏覽器開省流量、顯示卡不收 ASTC、進場已經用包：什麼都不做。
// 一種一種來（地面 → 房子樹木 → 會動的模型）：抓一包 → 每格只傳一小塊到顯示卡 → 傳完等鏡頭動的那一格整種換上 → 舊的馬上還掉，才抓下一包。兩份並存的只有正在換的那一種。
// 清單說 hold 的地圖（舊的還沒還、新的已經傳好時，記憶體超過原本的 1.2 倍）：只抓進快取，這次不換。
// 原廠對照：roBrowserLegacy 沒有換貼圖的路（Map/Ground.js、Models.js 載一次用到離圖）；換上的那一步接在它們裡面（gen-odin-rbl-bundle.mjs 的 g8lSwap），貼圖座標、頂點、著色器都不動。
import { STACK } from './odin-map-stacks.mjs';
import { TEX, levelBytes, readySheet } from './odin-map-textures.mjs';

export const LATE = Object.freeze({ wait: 5000, bytes: 1048576, still: 20000, kinds: Object.freeze(['ground', 'models', 'anim']) }); // wait：進圖站穩多久才開始抓；bytes：一格最多傳多少；still：傳好後鏡頭一直不動，最多等多久就換

// 一包 → 貼圖，分很多格傳：每傳滿 LATE.bytes 停一次。each：不疊，一層一張。回傳 [第幾疊][0 或第幾層]。中途不要了（return）：建好的全還
export function* uploadPack(gl, pack, each, most = LATE.bytes) {
  const out = [], format = TEX.formats[pack.block], b = pack.block; let sent = 0, done = false;
  try {
    for (const [k, s] of pack.sheets.entries()) {
      const own = each || k >= STACK.most, target = own ? gl.TEXTURE_2D : gl.TEXTURE_2D_ARRAY, bound = own ? gl.TEXTURE_BINDING_2D : gl.TEXTURE_BINDING_2D_ARRAY; out.push([]);
      for (let from = 0; from < s.n; from += own ? 1 : s.n) {
        let was = gl.getParameter(bound); const t = readySheet(gl, target, format, s, own ? 0 : s.n); out[k].push(t);
        for (let l = 0, at = s.at; l < s.levels; at += levelBytes(s.w, s.h, l, b) * s.n, l++) {
          const w = Math.max(1, s.w >> l), h = Math.max(1, s.h >> l), one = levelBytes(s.w, s.h, l, b), row = Math.ceil(w / b) * 16, rows = Math.max(1, Math.floor(most / row));
          for (let n = from; n < (own ? from + 1 : s.n); n++) for (let y = 0; y < h; y += rows * b) {
            const tall = Math.min(rows * b, h - y), a = at + one * n + (y / b) * row, part = pack.bytes.subarray(a, a + Math.ceil(tall / b) * row);
            if (sent && sent + part.length > most) { gl.bindTexture(target, was); yield; sent = 0; was = gl.getParameter(bound); gl.bindTexture(target, t); }
            if (own) gl.compressedTexSubImage2D(target, l, 0, y, w, tall, format, part); else gl.compressedTexSubImage3D(target, l, 0, y, n, w, tall, 1, format, part);
            sent += part.length;
          }
        }
        gl.bindTexture(target, was);
      }
    }
    done = true; return out;
  } finally { if (!done) for (const t of out.flat()) gl.deleteTexture(t); }
}

// send(要什麼)：請背景執行緒抓一種（null＝停）；它的回話交給 got。map()：現在哪張圖；view()：鏡頭的矩陣；quiet()：現在能不能換（斷界、負片、開場過場時不換）；swap[種類](gl, pack, 貼圖, names) 回 false＝不能換
export function createLate({ gl, send, map, view, quiet, swap, clear, saves = () => globalThis.navigator?.connection?.saveData === true, now = () => performance.now() }) {
  let away = false, name = '', since = -1, step = -1, job = null, made = null, got = null, ready = 0; const last = new Float64Array(16), note = { state: '', longest: 0, from: 0, done: 0 };
  const drop = () => { job?.return(); job = null; for (const t of made?.flat() ?? []) gl.deleteTexture(t); made = got = null; };
  const ask = () => { step++; if (step < LATE.kinds.length) send({ map: name, kind: LATE.kinds[step] }); else { step = -2; note.state = '換好'; note.done = now(); } };
  globalThis.document?.addEventListener?.('visibilitychange', () => { if (globalThis.document.hidden && step >= 0 && !got) { send(null); away = true; } }); // 切到背景：正在抓的停下；回來時（frame）這一包重抓
  return {
    note, // 量測用：做到哪、一格最久花幾毫秒、開始與做完的時間
    reset() { if (step >= 0) send(null); drop(); since = step = -1; away = false; name = ''; note.state = ''; note.longest = 0; }, // 換圖、離圖
    got(data) { if (step < 0 || data?.map !== name || data.kind !== LATE.kinds[step]) return; away = false; if (data.hold) { step = -2; note.state = '下次才用'; note.done = now(); } else if (data.pack) { got = data; job = uploadPack(gl, data.pack, data.kind !== 'models'); } else ask(); }, // 這一種沒有、壞了：照舊用原本的圖
    frame() { // 每格叫一次，場景畫完之後
      const at = now(); let moved = 0; const v = view(); for (let i = 0; i < 16; i++) { moved = Math.max(moved, Math.abs(v[i] - last[i])); last[i] = v[i]; }
      if (step === -2) return; if (away) { away = false; send({ map: name, kind: LATE.kinds[step] }); } if (since < 0) { since = at; return; }
      if (step === -1) { if (at - since < LATE.wait) return; if (clear() || saves()) { step = -2; return; } name = map(); note.from = at; note.state = '抓'; ask(); return; }
      if (job) { const r = job.next(); if (r.done) { job = null; made = r.value; got.pack.bytes = null; ready = at; } }
      else if (made && quiet() && (moved > 0.02 || at - ready > LATE.still)) { if (swap[got.kind](gl, got.pack, made, got.names) !== false) made = null; drop(); ask(); }
      else return;
      note.longest = Math.max(note.longest, now() - at);
    },
  };
}
