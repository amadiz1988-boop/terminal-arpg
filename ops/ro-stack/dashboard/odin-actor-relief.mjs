// G8L-211 角色受光，主執行緒這半（使用者 12/25：「要做，我主角跟怪物都想做」）：光從哪一側來，角色那一側就亮、背光那一側就暗。
// 算法在 odin-relief-bake.mjs（背景檔跑）；光的方向與強度在 odin-gfx-glsl.mjs RELIEF_VS／RELIEF_FS；接線在 odin-gfx.mjs step、gen-odin-rbl-bundle.mjs ACTOR_RELIEF_SWAPS。vendor 檔不動。
// 三件事只做一次：一種怪的方向圖整個檔算一次、全場共用；玩家每個部位的檔算一次，換動作時照原廠疊圖的位置疊在合成圖下面（同一張貼圖、同一次上傳，不多綁貼圖）；站著不動的什麼都不做。
// 省：沒有側光（正午晴天）、收掉的那幾類，頂點著色器給 0，片段著色器走原本那條路，不多取樣。開關關著：著色器不換、不算圖、不上傳，和以前逐點相同。
import { kind } from './odin-actor-same.mjs';
export const RELIEF = Object.freeze({
  fadeMs: 400, // 整類開關、圖剛算好：淡入淡出，不閃
  layers: Object.freeze([2, 2]), // 怪的方向圖最多幾層，對到圖集的同一層：索引圖集一層 1024×1024×2＝2 MB（一張地圖通常 1～2 層）、彩色圖集一層 0.5 MB（少數怪，像波利）。超過的那幾種怪照原樣
  hero: 4 << 20, idleMs: 10000, // 玩家各部位的檔加起來最多 4 MB；滿了先丟 10 秒沒人穿的，沒得丟就先不做那個人；主角要用時誰的都可以丟
  batch: 96 << 10, // 一次請背景檔算多少（原圖位元組）。上一批回來、下一格才請下一批，所以一格最多上傳一批：約 50 KB
  unit: 30, // 30、29 的疊圖那種（2D_ARRAY）：世界光影包在 29、30 綁的是一般貼圖、31 綁的是疊圖（odin-gfx-world.mjs WORLD.units），兩邊不會互相蓋掉。0～28 都有人用，手機最多 32 格
  head: 90, // 頭、帽子背光時只暗六成五（/255＝放寬幾成）
  low: 35, high: 60, // 太陽仰角：35 度以下側光全開，60 度以上沒有側光
});
const FREE = 255; // 刀光、武器特效：自己會發光，不套
let R = null; // 沒裝＝原廠

// 網址加 ?actorlight=1 打開（記在這支裝置上；?actorlight=0 取消）；一鍵實測頁 ?ab=actorlight 要兩種輪流量，也要裝
export function reliefChoice(search = globalThis.location?.search ?? '', store = null) {
  let q = null, ab = null; try { const p = new URLSearchParams(search); q = p.get('actorlight'); ab = p.get('ab'); store ??= globalThis.localStorage; } catch { /* 沒有網址、不給存（無痕） */ }
  try { if (q === '0' || q === '1') store.setItem('g8l-actorlight', q); else q = store.getItem('g8l-actorlight'); } catch { /* 存不了：只照網址 */ }
  return q === '1' || ab === 'actorlight';
}

// 太陽斜多少：0（頭頂，沒有側光）～1。S：指向太陽，上方是 -y
export const sideOf = S => { const t = Math.min(1, Math.max(0, (RELIEF.high - Math.asin(-S[1] / Math.hypot(...S)) * 180 / Math.PI) / (RELIEF.high - RELIEF.low))); return t * t * (3 - 2 * t); };

// ---- 打包時插進原廠檔的幾個呼叫
// 進圖集的那一層要加多少（SpriteRenderer.js RecordCanvas3D）：小數那一段＝備好幾成（0～0.4，原廠取層號是四捨五入，不受影響）
export function reliefOf(spr) {
  if (R === null || spr?.g8lLook !== true) return 0; // 只有怪與 NPC 資料夾的身體圖；表情、特效、掉落物不套
  const r = spr.g8lRelief; if (r !== undefined && r.made === spr._atlasGeneration && r.epoch === R.epoch) return r.lit;
  if (R.want[2] > 0) R.ask(spr, false); return 0;
}
// 疊玩家合成圖的每一層：記是哪個檔、哪個部位（EntityComposer.js capture）
export const tag = (layer, spr, entity) => { layer.spr = spr; layer.kind = kind; layer.who = entity; return layer; };
// 合成圖疊好、還沒上傳：要套的話，在下面接一塊半大的方向圖。entry：EntityComposer 那一筆（g8lLift：方向圖占到第幾列、還缺哪些檔、什麼時候開始淡入）
export function lift(entry, layers, minX, minY, width, height, px, batching) {
  if (R === null || !px || !batching) { entry.g8lLift = null; return null; }
  return R.lift(entry, layers, minX, minY, width, height, px);
}
// 上次那張還能不能用：缺的檔到了、整類重新打開、或這次不走批次（一張一張直接畫會看到下面那塊）就重疊
export function lifted(entry, batching) { const l = entry.g8lLift; return R === null || !l || (batching ? !(l.wait !== null && l.wait.some(R.ready)) && !(l.off && R.want[l.hero ? 0 : 1] > 0) : l.top === 1); }
export const liftAt = entry => { const l = entry.g8lLift; return l && l.top < 1 ? (l.hero ? 1 : 0) + 0.4 * Math.min(1, (R.now() - l.since) / RELIEF.fadeMs) : 0; };

// 把各層的方向圖照原廠疊圖的同一個順序、位置、翻面、旋轉疊成一張半大的，寫進 out（從第 from 列起，一列 stride 點）。of(layer)＝這一層的方向圖或 null
export function stackRelief(out, from, stride, layers, minX, minY, width, height, of) {
  const W = (width + 1) >> 1, H = (height + 1) >> 1;
  for (let y = 0; y < H; y++) for (let x = 0, o = ((from + y) * stride) * 4; x < W; x++, o += 4) { out[o] = out[o + 1] = 128; out[o + 2] = out[o + 3] = 0; }
  for (const l of layers) {
    const r = l.color[3] < 0.5 ? null : of(l); if (!r) continue;
    const f = l.frame, a = l.angle / 180 * Math.PI, c = Math.cos(a), s = Math.sin(a), kx = f.width / l.width, ky = f.height / l.height, sx = Math.sign(l.width) || 1, sy = Math.sign(l.height) || 1, cx = l.x - minX, cy = l.y - minY;
    const bx = l.boundsWidth / 2 + 1, by = l.boundsHeight / 2 + 1, soft = l.kind === 'head' ? RELIEF.head : l.kind === 'weapon_trail' || l.kind === 'weapon_effect' ? FREE : 0, x1 = Math.min(W, Math.ceil((cx + bx) / 2)), y1 = Math.min(H, Math.ceil((cy + by) / 2)), plain = c === 1 && sx === 1 && sy === 1;
    for (let j = Math.max(0, Math.floor((cy - by) / 2)); j < y1; j++) for (let i = Math.max(0, Math.floor((cx - bx) / 2)); i < x1; i++) {
      const dx = i * 2 + 1 - cx, dy = j * 2 + 1 - cy, u = Math.floor(((dx * c + dy * s) * kx + f.width / 2) / 2), v = Math.floor(((dy * c - dx * s) * ky + f.height / 2) / 2); if (u < 0 || v < 0 || u >= r.w || v >= r.h) continue;
      const q = r.at + (v * r.w + u) * 2, vx = r.data[q], o = ((from + j) * stride + i) * 4; if (!vx || (!(vx & 1) && out[o + 3] === 255)) continue; // 圖外面；多鋪的那一圈不蓋別層
      if (plain) { out[o] = vx; out[o + 1] = r.data[q + 1]; } else { const nx = (vx - 128) * sx, ny = (r.data[q + 1] - 128) * sy; out[o] = 128 + nx * c + ny * s; out[o + 1] = 128 + ny * c - nx * s; }
      out[o + 2] = soft; out[o + 3] = vx & 1 ? 255 : 128;
    }
  }
}

// send(type, data, callback)：Core/Thread.js；hero()：主角；atlases()：[索引圖集, 彩色圖集] 一層多大
export function createRelief({ gl, send, hero, atlases, now = () => performance.now() }) {
  const A = RELIEF, k = [0, 0, 0], want = [0, 0, 0], pcs = new Set(), queue = [], uploads = [], fading = new Set(), sun = [0, 0, 0];
  const tex = [null, null], cap = [0, 0]; let busy = false, sent = 0, epoch = 1, bytes = 0, sheet = new Uint8Array(0), stacks = 0;
  const usable = f => f && f.data && f.width > 0 && f.height > 0;
  const make = (s, layers) => { // s：哪一種圖集；0 層＝只放一個點（瀏覽器要求每個取樣器都綁著貼圖）
    const t = gl.createTexture(), size = layers ? atlases()[s] >> 1 : 1; gl.activeTexture(gl.TEXTURE0 + A.unit - s); gl.bindTexture(gl.TEXTURE_2D_ARRAY, t); gl.texStorage3D(gl.TEXTURE_2D_ARRAY, 1, gl.RG8, size, size, Math.max(1, layers));
    for (const [n, v] of [['MIN_FILTER', gl.LINEAR], ['MAG_FILTER', gl.LINEAR], ['WRAP_S', gl.CLAMP_TO_EDGE], ['WRAP_T', gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl[`TEXTURE_${n}`], v);
    if (cap[s]) { // 加一層：原本的搬過來（同 SpriteAtlas.js allocate）
      const fb = gl.createFramebuffer(), was = gl.getParameter(gl.READ_FRAMEBUFFER_BINDING); gl.bindFramebuffer(gl.READ_FRAMEBUFFER, fb);
      for (let i = 0; i < cap[s]; i++) { gl.framebufferTextureLayer(gl.READ_FRAMEBUFFER, gl.COLOR_ATTACHMENT0, tex[s], 0, i); gl.copyTexSubImage3D(gl.TEXTURE_2D_ARRAY, 0, 0, 0, i, 0, 0, size, size); }
      gl.bindFramebuffer(gl.READ_FRAMEBUFFER, was); gl.deleteFramebuffer(fb);
    }
    if (tex[s]) gl.deleteTexture(tex[s]); tex[s] = t; cap[s] = layers; gl.activeTexture(gl.TEXTURE0);
  };
  // 一個檔：怪照圖集的位置排好；玩家照原本的順序。list＝要算的圖，from＝算到第幾張
  function ask(spr, pc, first = false) {
    if (!pc) {
      const size = atlases(), list = []; for (const f of spr.frames) { const q = usable(f) && f._atlas, s = q?.rgba ? 1 : 0; if (q) list.push([f, q.layer * 2 + s, Math.round(q.u0 * size[s]), Math.round(q.v0 * size[s])]); } // 層號 × 2 ＋ 哪一種圖集
      list.sort((a, b) => a[1] - b[1] || a[3] - b[3] || a[2] - b[2]);
      const r = spr.g8lRelief = { spr, pc, made: spr._atlasGeneration, epoch, lit: 0, since: 0, list, from: 0, left: 0, done: false }; if (list.length && list.every(l => l[1] >> 1 < A.layers[l[1] & 1])) queue.push(r); return r;
    }
    if (spr.g8lLook) return null; // 變身成怪的玩家：那種圖疊之前補過空白，對不到方向圖，照原樣
    const old = spr.g8lPart; if (old && !old.gone) { old.used = now(); old.first ||= first; return old; }
    const list = spr.frames.filter(usable).map(f => [f, -1, 0, 0]), size = list.reduce((n, [f]) => n + ((f.width + 1) >> 1) * ((f.height + 1) >> 1) * 2, 0);
    if (bytes + size > A.hero) for (const r of [...pcs].sort((a, b) => a.used - b.used)) { if (bytes + size <= A.hero || (!first && now() - r.used < A.idleMs)) break; if (first && r.first) continue; pcs.delete(r); bytes -= r.size; r.map = null; r.gone = true; }
    if (!list.length || bytes + size > A.hero) return null;
    const r = spr.g8lPart = { pc, used: now(), size, list, from: 0, done: false, gone: false, first, map: new WeakMap() }; pcs.add(r); // 不抓著圖檔：原廠放掉它，這裡只剩方向圖，滿了就丟
    bytes += size; queue.push(r); return r;
  }
  const tight = (a, b) => a[1] === b[1] && a[3] === b[3] && (a[2] + a[0].width + 1) >> 1 > b[2] >> 1; // 同一排緊貼著、縮半後共用一行的兩張：不拆成兩批（原廠圖集每張隔一點，平常都拆得開）
  function pump() {
    while (!busy && queue.length) {
      const i = Math.max(0, queue.findIndex(r => r.first)), r = queue[i]; // 主角身上的先算
      if (r.gone || (!r.pc && (r.epoch !== epoch || r.made !== r.spr._atlasGeneration))) { queue.splice(i, 1); continue; } // 換圖、檔已經放掉
      const from = r.from; let to = from, total = 0;
      while (to < r.list.length && (total < A.batch || (!r.pc && tight(r.list[to - 1], r.list[to])))) total += r.list[to++][0].data.length;
      const pixels = new Uint8Array(total), frames = []; let at = 0;
      for (let q = from; q < to; q++) { const [f, layer, x, y] = r.list[q]; pixels.set(f.data, at); frames.push([f.width, f.height, f.type === 1, at, layer, x, y]); at += f.data.length; }
      r.from = to; if (to >= r.list.length) queue.splice(i, 1); busy = true; sent++;
      const mine = epoch; send('G8L_RELIEF', { frames, pixels }, out => { busy = false; if (mine === epoch || r.pc) arrive(r, out, from, to); });
    }
  }
  function arrive(r, out, from, to) {
    if (r.pc) { if (r.gone) return; for (let q = from; q < to; q++) { const [w, h, at] = out.sizes[q - from]; r.map.set(r.list[q][0], { w, h, at, data: out.data }); } if (to >= r.list.length) { r.done = true; r.list = []; } return; }
    r.left += out.strips.length; const last = to >= r.list.length; for (const s of out.strips) uploads.push([r, s, out.data]); if (last) r.done = true;
  }
  function flush() { // 一格開始、還沒畫東西時上傳：不打斷手機顯示卡正在畫的那一趟
    while (uploads.length) {
      const [r, [code, x, y, w, h, at], data] = uploads.shift(), s = code & 1, layer = code >> 1; r.left--;
      if (r.epoch === epoch && r.made === r.spr._atlasGeneration) {
        if (layer >= cap[s]) make(s, layer + 1);
        gl.activeTexture(gl.TEXTURE0 + A.unit - s); gl.bindTexture(gl.TEXTURE_2D_ARRAY, tex[s]); gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1); gl.texSubImage3D(gl.TEXTURE_2D_ARRAY, 0, x, y, layer, w, h, 1, gl.RG, gl.UNSIGNED_BYTE, data, at); gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4); gl.activeTexture(gl.TEXTURE0);
        if (r.done && !r.left) { r.since = now(); r.list = []; fading.add(r); }
      }
    }
    for (const r of fading) { r.lit = 0.4 * Math.min(1, Math.ceil((now() - r.since) / A.fadeMs * 8) / 8); if (r.lit >= 0.4) fading.delete(r); }
  }
  R = { want, epoch, now, ask, ready: r => r.done && !r.gone,
    lift(entry, layers, minX, minY, width, height, px) {
      const me = layers[0].who === hero(), c = me ? 0 : 1, was = entry.g8lLift ?? null; if (!(want[c] > 0) && !(k[c] > 0)) { entry.g8lLift = { hero: me, off: true, wait: null, since: 0, top: 1 }; return null; }
      let wait = null, body = false; for (const l of layers) { if (!l.spr) continue; const r = ask(l.spr, true, me); if (r?.done) body ||= l.kind === 'body'; else if (r) (wait ??= []).push(r); }
      if (!body) { entry.g8lLift = { hero: me, off: false, wait, since: 0, top: 1 }; return null; }
      const tall = height + 1 + ((height + 1) >> 1), size = width * tall * 4; if (sheet.length < size) sheet = new Uint8Array(size); // 原圖、照抄最後一列（內插不混到下面）、方向圖
      sheet.set(px.subarray(0, width * height * 4)); sheet.copyWithin(width * height * 4, width * (height - 1) * 4, width * height * 4); stackRelief(sheet, height + 1, width, layers, minX, minY, width, height, l => l.spr?.g8lPart?.map?.get(l.frame)); stacks++;
      entry.g8lLift = { hero: me, off: false, wait, since: was === null || was.off ? -Infinity : was.top < 1 ? was.since : now(), top: height / tall }; // 第一次看到就備好了、或整類剛打開（那邊自己會淡入）：直接用；等檔到了才有的：從現在淡入
      return { data: sheet.subarray(0, size), tall };
    } };
  make(0, 0); make(1, 0);
  return {
    on: true, sun, k,
    // 每格開頭（odin-gfx.mjs step）：hero、others 這一刻該不該開；quiet：斷界期間淡回原樣幾成
    step(dt, mine, others) {
      const go = Math.min(1, dt * 1000 / A.fadeMs); want[0] = this.on && mine ? 1 : 0; want[1] = want[2] = this.on && others ? 1 : 0; for (let i = 0; i < 3; i++) k[i] += Math.max(-go, Math.min(go, want[i] - k[i]));
      flush(); pump();
    },
    bind(p, uni) { gl.uniform1i(uni(p, 'uG211Relief'), A.unit); gl.uniform1i(uni(p, 'uG211Relief4'), A.unit - 1); },
    onMap() { epoch = ++R.epoch; uploads.length = 0; fading.clear(); for (let i = queue.length; i--;) if (!queue[i].pc) queue.splice(i, 1); for (const s of [0, 1]) if (cap[s]) { cap[s] = 0; make(s, 0); } }, // 離開地圖：怪的方向圖放掉；還在圖集裡的下次畫到再算
    contextRestored() { for (const s of [0, 1]) { tex[s] = null; cap[s] = 0; make(s, 0); } this.onMap(); },
    diagnostics: () => ({ k: k.map(v => +v.toFixed(2)), layers: [...cap], mb: +cap.reduce((n, c, s) => n + (c && c * (atlases()[s] >> 1) ** 2 * 2 / 1048576), 0).toFixed(1), parts: pcs.size, partsMb: +(bytes / 1048576).toFixed(2), sent, stacks, waiting: queue.length + uploads.length + (busy ? 1 : 0) }),
  };
}
export const dropRelief = () => { R = null; }; // 測試用
