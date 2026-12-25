#!/usr/bin/env node
// G8L-211 地圖三刀「沒洞的房子先畫」（ops/ro-stack/dashboard/odin-map-chunks.mjs MAP.first）的例外名單：同一平面上疊在一起的兩張貼圖，深度一樣時後畫的贏，先後一換，贏的那張就不同。
// 用真的原廠 MapLoader 把客戶端的地圖一張張組出來，找「差不到 GAP 格、真的疊在一起」的三角形，印出哪些沒洞的貼圖不能提前畫（貼進 odin-map-chunks.mjs TIED）。換了客戶端檔再跑一次。
//   node scripts/odin-map-ties.mjs [地圖 …]      不寫地圖＝全部（約 1,076 張、一個程序約一小時、記憶體約 1 GB）；PART=0/4 只跑第 0 份；AFTER=地圖名 從它後面接著掃（要照原本先後的貼圖邊掃邊印）
// 客戶端檔的位置同 phone-lab-estimate.mjs（RO_CLIENT_FULL_ROOT），只讀。
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const REPO = resolve(import.meta.dirname, '..'), DASH = join(REPO, 'ops/ro-stack/dashboard'), CLIENT = process.env.RO_CLIENT_FULL_ROOT ?? 'E:/codex-task-data/ro-client-full', BACK = String.fromCharCode(92);
export const GAP = 0.002; // 格。24 位元深度、最近 1 格：180 格外兩層才分不開
const base = name => name.split(BACK).pop().toLowerCase();

// 兩個三角形投影到主軸平面後有沒有真的疊到（分離軸，至少疊 0.02 格）
function overlaps(P, a, b, u, v) {
  for (const [s, t] of [[a, b], [b, a]]) for (let k = 0; k < 3; k++) {
    const x = P[s + k * 3 + u], y = P[s + k * 3 + v], n = s + (k + 1) % 3 * 3, nx = P[n + v] - y, ny = x - P[n + u], L = Math.hypot(nx, ny) || 1; let p0 = Infinity, p1 = -Infinity, q0 = Infinity, q1 = -Infinity;
    for (let m = 0; m < 3; m++) { const c = (P[s + m * 3 + u] * nx + P[s + m * 3 + v] * ny) / L, d = (P[t + m * 3 + u] * nx + P[t + m * 3 + v] * ny) / L; p0 = Math.min(p0, c); p1 = Math.max(p1, c); q0 = Math.min(q0, d); q1 = Math.max(q1, d); }
    if (Math.min(p1, q1) - Math.max(p0, q0) < 0.02) return false;
  }
  return true;
}
// buffer：一點 9 個數（位置在前 3 個）；infos：每張貼圖 { vertOffset, vertCount }，照畫的先後。回傳疊在一起的 [先畫的第幾張, 後畫的第幾張]（不重複）
export function tiesOf(buffer, infos) {
  let count = 0; for (const x of infos) count += x.vertCount / 3; const P = new Float64Array(count * 9), N = new Float64Array(count * 4), own = new Int32Array(count), cells = new Map(), out = new Set(); let t = 0;
  infos.forEach((info, b) => { for (let v = info.vertOffset, end = v + info.vertCount; v < end; v += 3) {
    const o = t * 9; for (let k = 0; k < 3; k++) for (let q = 0; q < 3; q++) P[o + k * 3 + q] = buffer[(v + k) * 9 + q];
    const ax = P[o + 3] - P[o], ay = P[o + 4] - P[o + 1], az = P[o + 5] - P[o + 2], bx = P[o + 6] - P[o], by = P[o + 7] - P[o + 1], bz = P[o + 8] - P[o + 2]; let nx = ay * bz - az * by, ny = az * bx - ax * bz, nz = ax * by - ay * bx; const L = Math.hypot(nx, ny, nz); if (!(L > 1e-4)) continue; // 壞掉的座標、細成一條線的
    nx /= L; ny /= L; nz /= L; const m = Math.abs(nx) > Math.abs(ny) && Math.abs(nx) > Math.abs(nz) ? 0 : Math.abs(ny) > Math.abs(nz) ? 1 : 2; if ([nx, ny, nz][m] < 0) { nx = -nx; ny = -ny; nz = -nz; }
    const d = nx * P[o] + ny * P[o + 1] + nz * P[o + 2], u = m === 0 ? 1 : 0, w = m === 2 ? 1 : 2; N.set([nx, ny, nz, d], t * 4); own[t] = b;
    const at = Math.floor(d / GAP), i0 = Math.floor(Math.min(P[o + u], P[o + 3 + u], P[o + 6 + u]) / 4), i1 = Math.floor(Math.max(P[o + u], P[o + 3 + u], P[o + 6 + u]) / 4), j0 = Math.floor(Math.min(P[o + w], P[o + 3 + w], P[o + 6 + w]) / 4), j1 = Math.floor(Math.max(P[o + w], P[o + 3 + w], P[o + 6 + w]) / 4); // 同方向、同高、同一塊（4 格）的放一起找
    for (let i = i0; i <= i1; i++) for (let j = j0; j <= j1; j++) for (let e = at - 1; e <= at + 1; e++) {
      const key = `${m},${Math.round(nx * 24)},${Math.round(ny * 24)},${Math.round(nz * 24)},${i},${j},${e}`, list = cells.get(key); if (list) for (const s of list) {
        if (own[s] === b || out.has(own[s] * 65536 + b)) continue; const n = s * 4; if (N[n] * nx + N[n + 1] * ny + N[n + 2] * nz < 0.99999) continue;
        if ([0, 3, 6].every(k => Math.abs(N[n] * P[o + k] + N[n + 1] * P[o + k + 1] + N[n + 2] * P[o + k + 2] - N[n + 3]) < GAP) && overlaps(P, s * 9, o, u, w)) out.add(own[s] * 65536 + b);
      }
      if (e === at) { if (list) list.push(t); else cells.set(key, [t]); }
    }
    t++;
  } });
  return [...out].map(k => [k >> 16, k & 65535]);
}
// 哪幾張沒洞的要照原本的先後：前面有一張有洞的和它疊在同一平面；連帶的——和「已經要照原本先後的」疊在一起、排在它後面的也是。solid[b]＝第 b 張完全沒洞
export function keepOrder(ties, solid) {
  const late = new Set(); for (const [a, b] of ties) if (solid[b] && !solid[a]) late.add(b);
  for (let more = true; more;) { more = false; for (const [a, b] of ties) if (late.has(a) && solid[b] && !late.has(b)) { late.add(b); more = true; } }
  return late;
}

export async function client() { // 真的原廠 MapLoader，檔案改從客戶端資料夾讀
  globalThis.self ??= globalThis; // 原廠模組當自己在 Worker 裡
  const at = f => pathToFileURL(join(REPO, f)).href, { readClientManifest, clientFile, payloadOf, RECORD_PATH } = await import(at('scripts/lib/odin-rbl-assets.mjs')), { rblKey } = await import(at('ops/ro-stack/dashboard/rbl-client-static.mjs'));
  const manifest = readClientManifest(CLIENT), RBL = pathToFileURL(join(DASH, 'vendor/rbl')).href, read = name => { const row = manifest.rows.get(rblKey(name)); try { return row ? readFileSync(clientFile(CLIENT, row)) : null; } catch { return null; } };
  const [World, Altitude, Model, Ground] = await Promise.all(['World', 'Altitude', 'Model', 'Ground'].map(async n => (await import(`${RBL}/Loaders/${n}.js`)).default)), kinds = { rsm: Model, rsm2: Model, rsw: World, gnd: Ground, gat: Altitude };
  globalThis.__odinMapTies = { filesAlias: JSON.parse(payloadOf(JSON.parse(readFileSync(join(REPO, RECORD_PATH), 'utf8'))).scope).mapAlias, load(name, done) { const Kind = kinds[name.split('.').pop().toLowerCase()]; let r = name; if (Kind) try { const b = read(name); r = b && new Kind(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength)); } catch { r = null; } queueMicrotask(() => done(r)); } };
  const dir = mkdtempSync(join(tmpdir(), 'map-ties-')), file = join(dir, 'loader.mjs');
  writeFileSync(file, readFileSync(join(DASH, 'vendor/rbl/Loaders/MapLoader.js'), 'utf8').replace("import FileManager from '../Core/FileManager.js';", 'const FileManager = globalThis.__odinMapTies;').replaceAll("from '../", `from '${RBL}/`).replaceAll("from './", `from '${RBL}/Loaders/`));
  const { default: MapLoader } = await import(pathToFileURL(file).href); rmSync(dir, { recursive: true, force: true });
  return { read, maps: [...manifest.rows.keys()].filter(k => /^data\/[^/]+\.rsw$/i.test(k)).map(k => k.slice(5, -4)), models: (map, tell = () => {}) => new Promise(ok => { const l = new MapLoader(); let got = null; l.onprogress = () => {}; l.ondata = (type, d) => { tell(type, d); if (type === 'MAP_MODELS') got = d; }; const late = setTimeout(() => ok(got), 60000), done = () => { clearTimeout(late); ok(got); got = null; }; l.onload = done; l.load(`${map}.rsw`); }) };
}
// 這張貼圖有沒有洞（洋紅去背、TGA 透明；判斷同 odin-rbl-textures.mjs removeMagenta）。讀不懂的當成有洞
export function whole(b) {
  if (!b) return false; const pink = (r, g, q) => r > 230 && g < 20 && q > 230;
  if (b[0] === 0x42 && b[1] === 0x4d) {
    const off = b.readUInt32LE(10), pal = 14 + b.readUInt32LE(14), w = b.readInt32LE(18), h = Math.abs(b.readInt32LE(22)), bits = b.readUInt16LE(28), s = bits / 8, row = (w * s + 3) & ~3; if (b.readUInt32LE(30) || ![8, 24, 32].includes(bits)) return false;
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { let o = off + y * row + x * s; if (bits === 8) o = pal + b[o] * 4; if (pink(b[o + 2], b[o + 1], b[o])) return false; } return true;
  }
  const w = b.readUInt16LE(12), h = b.readUInt16LE(14); if (b[2] !== 2) return false; if (b[16] === 24) return true; if (b[16] !== 32) return false; for (let i = 0, o = 18 + b[0]; i < w * h; i++) if (b[o + i * 4 + 3] !== 255) return false; return true;
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.on('unhandledRejection', () => {}); const c = await client(), known = new Map(), [part, of] = (process.env.PART ?? '0/1').split('/').map(Number), maps = process.argv.length > 2 ? process.argv.slice(2) : c.maps.filter((_, i) => i % of === part).slice(process.env.AFTER ? c.maps.filter((_, i) => i % of === part).indexOf(process.env.AFTER) + 1 : 0), names = new Map(); let n = 0;
  for (const map of maps) {
    const m = await c.models(map); if (!m?.infos?.length) continue; n++; const solid = m.infos.map(x => { const f = x.filename; if (!known.has(f)) known.set(f, whole(c.read(f))); let ok = known.get(f); for (let v = x.vertOffset; ok && v < x.vertOffset + x.vertCount; v++) if (m.buffer[v * 9 + 8] < 1) ok = false; return ok; });
    const late = keepOrder(tiesOf(m.buffer, m.infos), solid); for (const b of late) { const k = base(m.infos[b].filename); (names.get(k) ?? names.set(k, []).get(k)).push(map); } if (late.size) console.error(`${map}：${[...late].map(b => base(m.infos[b].filename)).join('、')}`);
  }
  console.error(`掃了 ${n} 張圖，${names.size} 張貼圖要照原本的先後`); console.log(JSON.stringify([...names.keys()].sort())); process.exit();
}
