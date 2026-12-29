#!/usr/bin/env node
// G8L-211 R8 C: map-info monster portraits for every monster a map-info page lists (RO and TW), in the format of the
// 127 existing ones (docs/ro-asset-index/monsters.json thumbnail: idle action 0 / direction S / frame 0, cropped to its
// pixels, fit into 96x96 nearest-neighbour, lossless WebP; Poring and Pupa rebuild byte-identical). The existing 127 are kept.
// Sprite path: RO = the client's own rule (roBrowser DB.getBodyPath through scripts/lib/odin-rbl-paperdoll.mjs) in the
// authorized client tree; TW = the live TW tree (tw-dec2026, docs/project-control/odin-rbl-tw-npc.json mob names).
// One file per look (same SPR+ACT bytes = same file; a look an existing portrait already shows reuses it).
// A monster without a 2D sprite of its own (3D .gr2 model, or no row in either client table) gets no portrait and is listed in the record's `missing`;
// no other monster's picture stands in.
// node scripts/build-ro-monster-thumbnails.mjs --client <ro-client-full> [--out <webp dir>] [--write]
// Without --write: builds in memory and exits 1 when monsters.json or the record differ from the committed ones.
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, posix } from 'node:path';
import sharp from 'sharp';
import { decodeAct, decodeSpr } from './lib/ro-client-image.mjs';
import { composeLayers } from './lib/ro-act-compose.mjs';
import { DB, tables } from './lib/odin-rbl-paperdoll.mjs';
import { readTwMobs, TW_DIR } from './lib/odin-rbl-tw.mjs';

const repo = join(import.meta.dirname, '..');
const arg = (name, fallback) => (process.argv.includes(name) ? process.argv[process.argv.indexOf(name) + 1] : fallback);
const client = arg('--client', 'E:/codex-task-data/ro-client-full');
const outDir = arg('--out', join(repo, 'public/ro/client/monsters'));
const write = process.argv.includes('--write');
const INDEX = join(repo, 'docs/ro-asset-index/monsters.json');
const RECORD = join(repo, 'docs/project-control/g211-monster-thumbs-v1-private-assets.json');
const SIZE = 96, RAW = 512;
const CONVERSION = 'ACT/SPR first idle frame to lossless WebP';
const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');
// Monsters whose first idle frame is not the monster: ACT action index to draw instead (8 directions per action; 16 = attack, S).
// 1789 Icicle (冰柱): its idle frame 0 is only the ground shadow (the ice spike appears in the attack), owner 12/18 G8L-211.
const FRAME_ACTION = { 1789: 16 };

// Monsters map-info showed as 怪物 #id (no twRO name): the project's series wording (monsters.json C1-C5 = 迅捷/雄壯/菁英/憤怒/狡猾 +
// base name, 270 entries; G_ = the base name, e.g. G_PORING 波利) or the nearest family name (S_DUMMY_100_* 訓練用石柱).
const NAMES = {
  2408: '訓練用石柱(Lv 10)', 2696: '菁英波利', 2697: '憤怒波利', 2698: '狡猾波利', 2776: '菁英小波利', 2701: '菁英波波利',
  2650: '狡猾慰勞者', 2684: '憤怒代行刑者', 2665: '狡猾安息者', 2726: '菁英監視者',
  2483: '巴風特-夢魘', 2485: '凱美拉-夢魘', // NG_BAPHOMET, NG_CHIMERA: no twRO name; the N_ series wording (2353 米洛斯-夢魘)
  1709: '達納托斯的憎恨', 1710: '達納托斯的絕望', 1711: '達納托斯的悲哀', 1712: '達納托斯的苦惱',
};

const mapIds = new Set();
for (const file of readdirSync(join(repo, 'public/ro/data/map-info')).filter((n) => n.endsWith('.json')))
  for (const m of JSON.parse(readFileSync(join(repo, 'public/ro/data/map-info', file), 'utf8')).monsters) mapIds.add(m.id);
const indexText = readFileSync(INDEX, 'utf8');
const index = JSON.parse(indexText);
const byId = new Map(index.entries.map((e) => [e.mobId, e]));
const tw = readTwMobs(repo);
for (const [id, name] of Object.entries(tw)) if (/^tw_20000\d\d$/.test(name)) mapIds.add(Number(id)); // the heroes: on no map (sync-tw-mobs.mjs HEROES)
const mapInfoMob = new Map();
for (const file of readdirSync(join(repo, 'public/ro/data/map-info')).filter((n) => n.endsWith('.json')))
  for (const m of JSON.parse(readFileSync(join(repo, 'public/ro/data/map-info', file), 'utf8')).monsters) mapInfoMob.set(m.id, m);

// The official client's own id -> body table: npcidentity.lub (JT_X = id) and jobname.lub ([jobtbl.JT_X] = "sprite"), Lua 5.1
// bytecode. Replays the main chunk's LOADK / GETGLOBAL / GETTABLE / NEWTABLE / MOVE / SETTABLE (lopcodes.h) to read the pairs.
function lubPairs(file) {
  const b = readFileSync(file);
  if (b.readUInt32BE(0) !== 0x1b4c7561 || b[4] !== 0x51 || b[8] !== 4) throw new Error(`not Lua 5.1 (32-bit size_t): ${file}`);
  let p = 12;
  const i32 = () => { const v = b.readInt32LE(p); p += 4; return v; };
  const str = () => { const n = b.readUInt32LE(p); p += 4; const v = n ? b.subarray(p, p + n - 1) : null; p += n; return v; };
  const fn = () => {
    str(); i32(); i32(); p += 4;
    const code = []; for (let n = i32(); n > 0; n--) code.push(i32() >>> 0);
    const ks = [];
    for (let n = i32(); n > 0; n--) {
      const t = b[p++];
      if (t === 0) ks.push(null); else if (t === 1) ks.push(!!b[p++]); else if (t === 3) { ks.push(b.readDoubleLE(p)); p += 8; } else if (t === 4) ks.push(str());
    }
    for (let n = i32(); n > 0; n--) fn();
    for (let n = i32(); n > 0; n--) i32();
    for (let n = i32(); n > 0; n--) { str(); i32(); i32(); }
    for (let n = i32(); n > 0; n--) str();
    return { code, ks };
  };
  const { code, ks } = fn(), R = new Map(), out = [];
  const rk = (x) => (x >= 256 ? { k: ks[x - 256] } : R.get(x));
  for (const ins of code) {
    const op = ins & 0x3f, a = (ins >>> 6) & 0xff, c = (ins >>> 14) & 0x1ff, bb = (ins >>> 23) & 0x1ff, bx = ins >>> 14;
    if (op === 0) R.set(a, R.get(bb)); else if (op === 1) R.set(a, { k: ks[bx] }); else if (op === 5) R.set(a, { g: ks[bx] });
    else if (op === 6) R.set(a, { field: rk(c) }); else if (op === 10) R.set(a, {}); else if (op === 9) out.push([rk(bb), rk(c)]);
  }
  return out;
}
const lubDir = join(client, 'kr-feb2026/raw/data/luafiles514/lua files/datainfo');
const jtOfId = new Map(lubPairs(join(lubDir, 'npcidentity.lub')).filter(([k, v]) => Buffer.isBuffer(k?.k) && typeof v?.k === 'number').map(([k, v]) => [v.k, k.k.toString('latin1')]));
const bodyOfJt = new Map(lubPairs(join(lubDir, 'jobname.lub')).filter(([k, v]) => Buffer.isBuffer(k?.field?.k) && Buffer.isBuffer(v?.k)).map(([k, v]) => [k.field.k.toString('latin1'), new TextDecoder('euc-kr').decode(v.k)]));

const dirCache = new Map();
function findFile(root, logical) { // case-insensitive, like the GRF
  const dir = posix.dirname(logical), want = posix.basename(logical).toLowerCase();
  if (!dirCache.has(root + dir)) {
    const abs = join(root, dir);
    dirCache.set(root + dir, new Map(existsSync(abs) ? readdirSync(abs).map((n) => [n.toLowerCase(), join(abs, n)]) : []));
  }
  return dirCache.get(root + dir).get(want) ?? null;
}
function sourceOf(id) {
  if (tw[id]) {
    const base = join(client, TW_DIR, 'data/sprite/\uBAAC\uC2A4\uD130', tw[id]);
    return existsSync(base + '.spr') && existsSync(base + '.act') ? { spr: base + '.spr', act: base + '.act', name: tw[id] } : { missing: 'tw-file-missing' };
  }
  // An id MonsterTable lacks makes Legacy fall back to another monster's body (MonsterTable[1001], scorpion); never use that.
  // That id takes the official client's own table instead (npcidentity.lub + jobname.lub, what MonsterTable is derived from).
  const official = bodyOfJt.get(jtOfId.get(id));
  const logical = Object.hasOwn(tables.MonsterTable, id) ? new TextDecoder('euc-kr').decode(Buffer.from(DB.getBodyPath(id, 0), 'latin1'))
    : official ? `data/sprite/몬스터/${official}` : null;
  if (!logical) return { missing: 'not-in-client-tables' };
  if (/\.gr2$/i.test(logical)) return { missing: '3d-model-gr2', detail: logical };
  const root = join(client, 'kr-feb2026/raw');
  const spr = findFile(root, logical + '.spr'), act = findFile(root, logical + '.act');
  return spr && act ? { spr, act, name: posix.basename(logical).toLowerCase() } : { missing: 'not-in-client', detail: logical };
}
async function render(sprPath, actPath, action = 0) {
  const spr = decodeSpr(readFileSync(sprPath)), act = decodeAct(readFileSync(actPath));
  const canvas = Buffer.alloc(RAW * RAW * 4);
  composeLayers(spr, act.actions[action]?.frames[0]?.layers ?? [], canvas, RAW, RAW, RAW / 2, RAW / 2);
  let l = RAW, t = RAW, r = -1, b = -1;
  for (let y = 0; y < RAW; y++) for (let x = 0; x < RAW; x++)
    if (canvas[(y * RAW + x) * 4 + 3]) { if (x < l) l = x; if (x > r) r = x; if (y < t) t = y; if (y > b) b = y; }
  if (r < 0) return null;
  const w = r - l + 1, h = b - t + 1;
  const crop = await sharp(canvas, { raw: { width: RAW, height: RAW, channels: 4 } }).extract({ left: l, top: t, width: w, height: h }).raw().toBuffer();
  return sharp(crop, { raw: { width: w, height: h, channels: 4 } })
    .resize(SIZE, SIZE, { fit: 'contain', kernel: 'nearest', background: { r: 0, g: 0, b: 0, alpha: 0 } }).webp({ lossless: true }).toBuffer();
}

// Rerun: portraits this generator made before (its record) are rebuilt; every other thumbnail is an original and stays.
const prev = existsSync(RECORD) ? JSON.parse(readFileSync(RECORD, 'utf8')) : { files: [], sharedWithExisting: {} };
const prevPaths = new Set(prev.files.map((f) => `/ro/client/monsters/${f.path}`));
for (const e of index.entries) if (e.thumbnail && (prevPaths.has(e.thumbnail.webPath) || prev.sharedWithExisting[e.mobId])) delete e.thumbnail;
const lookPath = new Map(); // spr+act sha -> webPath
for (const e of index.entries) if (e.thumbnail && e.sprite) lookPath.set(e.sprite.sprSha256 + e.sprite.actSha256, e.thumbnail.webPath);
const usedNames = new Set(index.entries.filter((e) => e.thumbnail).map((e) => posix.basename(e.thumbnail.webPath, '.webp')));
const files = new Map(), missing = [], fileBytes = new Map(), sharedWithExisting = {};
let added = 0, named = 0;
for (const id of [...mapIds].sort((a, b) => a - b)) {
  let entry = byId.get(id);
  if (!entry) { // the record a map-info monster lacks: its name and nothing else
    const mob = mapInfoMob.get(id);
    entry = { mobId: id, aegisName: mob.aegisName, internalName: mob.aegisName, zhHantName: NAMES[id], canonicalZhHant: NAMES[id],
      aliases: [mob.aegisName, NAMES[id]], translationStatus: 'verified-zh-hant', assetStatus: 'missing', verificationGrade: 'B' };
    if (!NAMES[id]) throw new Error(`monster ${id} has no index entry and no name`);
    index.entries.push(entry); byId.set(id, entry); added++;
  } else if (NAMES[id] && entry.canonicalZhHant !== NAMES[id]) {
    const old = entry.canonicalZhHant;
    entry.zhHantName = entry.canonicalZhHant = NAMES[id];
    entry.aliases = [...new Set([...(entry.aliases ?? []).filter((a) => a !== old), NAMES[id]])];
    named++;
  }
  if (entry.thumbnail) continue;
  const src = sourceOf(id);
  if (src.missing) { missing.push({ mobId: id, reason: src.missing, ...(src.detail ? { detail: src.detail } : {}) }); continue; }
  const action = FRAME_ACTION[id] ?? 0;
  const sprBytes = readFileSync(src.spr), actBytes = readFileSync(src.act), look = sha256(sprBytes) + sha256(actBytes) + (action ? `@${action}` : '');
  let webPath = lookPath.get(look);
  if (!webPath) {
    const webp = await render(src.spr, src.act, action);
    if (!webp) { missing.push({ mobId: id, reason: 'blank-idle-frame' }); continue; }
    let name = src.name.replace(/[^0-9a-z_]/g, '_');
    if (usedNames.has(name)) name = `${name}_${id}`;
    usedNames.add(name);
    webPath = `/ro/client/monsters/${name}.webp`;
    lookPath.set(look, webPath);
    files.set(webPath, { path: `${name}.webp`, bytes: webp.length, sha256: sha256(webp), mobIds: [] });
    fileBytes.set(webPath, webp);
  }
  if (files.has(webPath)) files.get(webPath).mobIds.push(id); else sharedWithExisting[id] = webPath; // same SPR+ACT bytes as an existing portrait
  const known = files.get(webPath) ?? { sha256: index.entries.find((e) => e.thumbnail?.webPath === webPath).thumbnail.webSha256 };
  entry.thumbnail = { webPath, webSha256: known.sha256, width: SIZE, height: SIZE,
    conversion: action ? `ACT/SPR action ${action} first frame to lossless WebP (idle frame is only a shadow)` : CONVERSION, verified: true };
}
const list = [...files.values()].sort((a, b) => a.path.localeCompare(b.path));
const record = {
  schema: 'g211-monster-thumbs-private-assets/1',
  source: 'Authorized RO client (ro-client-full/kr-feb2026/raw) and TW tree (ro-client-full/tw-dec2026) ACT/SPR derivatives; private licensed bytes, not for public Git. Generator: scripts/build-ro-monster-thumbnails.mjs',
  runtimeDir: 'public/ro/client/monsters',
  publicRoot: '/ro/client/monsters/',
  fileCount: list.length,
  totalBytes: list.reduce((n, f) => n + f.bytes, 0),
  files: list,
  sharedWithExisting,
  missing,
};
const indexOut = `${JSON.stringify(index, null, 2)}\n`, recordOut = `${JSON.stringify(record, null, 2)}\n`;
console.log(`RO_MONSTER_THUMBS mapInfoMonsters=${mapIds.size} newFiles=${list.length} bytes=${record.totalBytes} newEntries=${added} renamed=${named} missing=${missing.length}`);
if (write) {
  mkdirSync(outDir, { recursive: true });
  for (const [webPath, bytes] of fileBytes) writeFileSync(join(outDir, posix.basename(webPath)), bytes);
  writeFileSync(INDEX, indexOut);
  writeFileSync(RECORD, recordOut);
} else if (indexOut !== indexText || recordOut !== (existsSync(RECORD) ? readFileSync(RECORD, 'utf8') : '')) {
  console.error('RO_MONSTER_THUMBS_STALE');
  process.exit(1);
}
