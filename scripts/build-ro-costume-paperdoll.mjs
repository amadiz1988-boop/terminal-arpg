#!/usr/bin/env node
// G8L-211 W-ASSET: costume paperdoll sprite generator (headgear Views and
// garment/robe Views) from the local official client. Design: costume
// paperdoll v5 §3.3.2; formats: docs/project-control/costume-paperdoll-asset-format.md.
//
// Reads only a directory that mirrors GRF entry paths (--source). With
// --extract it first fills that directory through
// scripts/extract-ro-costume-sprites.ps1 (GrfCL, read-only on the client).
// Output (--out, normally public/ro/client/costume/, never committed):
//   head/<view>.<h16>.json, head/<view>-<sex>-<front|back>-<action>.<h16>.png
//   robe/<view>-<job>-<sex>.<h16>.json, robe/<view>-<job>-<sex>-<action>.<h16>.png
//   index.json (written to a temp file, then renamed)
// Only adds files (a hashed name never changes content); cleanup removes only
// files referenced by neither the new nor the previous index. Single-run lock
// (.build.lock), caps on files / bytes / RSS, deterministic bytes.
// Exit: 0 ok, 1 error, 2 usage, 3 lock busy, 4 cap exceeded, 5 Lua unsupported.
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createReadStream, existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, statSync,
  unlinkSync, writeFileSync } from 'node:fs';
import { constants as osConstants, setPriority } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { encodePng, transformLayer } from './lib/ro-act-compose.mjs';
import { decodeAct, decodeSpr } from './lib/ro-client-image.mjs';
import { LuaUnsupportedError, decodeCp949, numericEntries, runLuaTables } from './lib/ro-lua51.mjs';

export const GENERATOR_VERSION = 'ro-costume-paperdoll-v1';
export const FRAME = Object.freeze({ width: 96, height: 160, originX: 48, originY: 108 });
// Same action groups as the body/hair showcase sheets (build-ro-character-showcase.mjs).
export const ACTIONS = Object.freeze({ stand: 0, walk: 8, sit: 16, attack: 32 });
export const SEXES = Object.freeze({ male: '남', female: '여' });
// Showcase body keys (public/ro/client/showcase/manifest.json body) -> client job sprite name.
export const JOBS = Object.freeze({
  novice: '초보자', swordsman: '검사', mage: '마법사', archer: '궁수', acolyte: '성직자', merchant: '상인',
  thief: '도둑', taekwon: '태권소년', supernovice: '슈퍼노비스', gunslinger: '건너', ninja: '닌자', knight: '기사',
});
export const ROBE_FRONT_DIRECTIONS = Object.freeze([3, 4, 5]);
const URL_ROOT = '/ro/client/costume/';
const B = '\\';
const DATAINFO = ['data', 'luafiles514', 'lua files', 'datainfo'];
const TABLES = Object.freeze({
  head: ['accessoryid.lub', 'accname.lub'],
  robe: ['spriterobeid.lub', 'spriterobename.lub'],
});
const repo = fileURLToPath(new URL('../', import.meta.url));
const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');

class ExitError extends Error {
  constructor(code, message) { super(message); this.exitCode = code; }
}
const cap = (what, value, limit) => new ExitError(4, `CAP_EXCEEDED ${what} ${value} > ${limit}`);

export const tablePath = (name) => [...DATAINFO, name].join(B);
export const headSpritePath = (sexKor, accName, ext) => ['data', 'sprite', '악세사리', sexKor, `${sexKor}${accName}.${ext}`].join(B);
export const robeSpritePath = (robeName, sexKor, jobKor, ext) =>
  ['data', 'sprite', '로브', robeName, sexKor, `${jobKor}_${sexKor}.${ext}`].join(B);
// Most robes ship one SPR for every job: 로브\<name>\<name>.spr; a per-job SPR wins when present.
export const robeSharedSprPath = (robeName) => ['data', 'sprite', '로브', robeName, `${robeName}.spr`].join(B);
export const bodySpritePath = (sexKor, jobKor, ext) => ['data', 'sprite', '인간족', '몸통', sexKor, `${jobKor}_${sexKor}.${ext}`].join(B);
export const hairSpritePath = (sexKor, style, ext) => ['data', 'sprite', '인간족', '머리통', sexKor, `${style}_${sexKor}.${ext}`].join(B);

export function robeLayer(overrides, view, jobSex, action, direction) {
  const hit = overrides[`${view}|${jobSex}|${action}|${direction}`];
  if (hit) return hit.layer;
  return ROBE_FRONT_DIRECTIONS.includes(direction) ? 'front' : 'back';
}

function parseArgs(argv) {
  const args = { head: null, robe: null, robeJobs: null, all: false, extract: false, verifyClient: false,
    overrides: join(repo, 'scripts', 'data', 'costume-robe-layer-overrides.json'),
    clientDir: 'C:\\Program Files (x86)\\Gravity\\RagnarokOnline',
    maxFiles: 40000, maxBytes: 1024 ** 3, maxRssMb: 1536, maxViews: 2200, maxExtract: 4000 };
  const numbers = (text) => String(text).split(',').filter(Boolean).map((v) => {
    if (!/^\d+$/.test(v)) throw new ExitError(2, `USAGE bad view id ${v}`);
    return Number(v);
  });
  for (let i = 2; i < argv.length; i += 1) {
    const flag = argv[i];
    const value = () => {
      if (i + 1 >= argv.length) throw new ExitError(2, `USAGE ${flag} needs a value`);
      return argv[++i];
    };
    switch (flag) {
      case '--source': args.source = resolve(value()); break;
      case '--out': args.out = resolve(value()); break;
      case '--head': args.head = numbers(value()); break;
      case '--robe': args.robe = numbers(value()); break;
      case '--robe-jobs': args.robeJobs = value().split(',').filter(Boolean); break;
      case '--all': args.all = true; break;
      case '--extract': args.extract = true; break;
      case '--verify-client': args.verifyClient = true; break;
      case '--client-dir': args.clientDir = value(); break;
      case '--overrides': args.overrides = resolve(value()); break;
      case '--preview': args.preview = resolve(value()); break;
      case '--report': args.report = resolve(value()); break;
      case '--max-files': args.maxFiles = Number(value()); break;
      case '--max-bytes': args.maxBytes = Number(value()); break;
      case '--max-rss-mb': args.maxRssMb = Number(value()); break;
      case '--max-views': args.maxViews = Number(value()); break;
      case '--max-extract': args.maxExtract = Number(value()); break;
      default: throw new ExitError(2, `USAGE unknown flag ${flag}`);
    }
  }
  if (!args.source || !args.out) throw new ExitError(2, 'USAGE --source <dir> --out <dir> required');
  if (!args.all && !args.head && !args.robe)
    throw new ExitError(2, 'USAGE pick --head/--robe views, or --all for the whole gacha pool (only after S0 sign-off)');
  for (const job of args.robeJobs ?? []) if (!JOBS[job]) throw new ExitError(2, `USAGE unknown job ${job}`);
  return args;
}

// ---- lock -----------------------------------------------------------------
function alive(pid) {
  try { process.kill(pid, 0); return true; } catch (error) { return error.code === 'EPERM'; }
}
function acquireLock(out) {
  const file = join(out, '.build.lock');
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      writeFileSync(file, String(process.pid), { flag: 'wx' });
      return file;
    } catch (error) {
      if (error.code !== 'EEXIST') throw error;
      const pid = Number(readFileSync(file, 'utf8').trim());
      if (Number.isInteger(pid) && pid > 0 && alive(pid)) throw new ExitError(3, `LOCK_BUSY pid=${pid} ${file}`);
      unlinkSync(file);
    }
  }
  throw new ExitError(3, `LOCK_BUSY ${file}`);
}

// ---- source ---------------------------------------------------------------
const sourceFile = (source, grfPath) => join(source, ...grfPath.split(B));
const readSource = (source, grfPath) => {
  const file = sourceFile(source, grfPath);
  return existsSync(file) ? readFileSync(file) : null;
};

// Sorted, de-duplicated, at most `max` entries per GrfCL call (the per-call cap
// stays; the whole pool is just several calls in a row).
export function extractBatches(paths, max) {
  const sorted = [...new Set(paths)].sort();
  const batches = [];
  for (let i = 0; i < sorted.length; i += max) batches.push(sorted.slice(i, i + max));
  return batches;
}

function extract(args, paths, label) {
  const need = paths.filter((p) => !existsSync(sourceFile(args.source, p)));
  const batches = extractBatches(need, args.maxExtract);
  if (!batches.length) return { requested: 0 };
  mkdirSync(args.source, { recursive: true });
  const rows = [];
  batches.forEach((batch, n) => {
    const tag = batches.length > 1 ? `${label}-${n + 1}` : label;
    const list = join(args.source, `.extract-${tag}.txt`);
    const result = join(args.source, `.extract-${tag}.tsv`);
    writeFileSync(list, batch.join('\n') + '\n');
    const run = spawnSync('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File',
      join(repo, 'scripts', 'extract-ro-costume-sprites.ps1'), '-ListFile', list, '-OutDir', args.source,
      '-ResultFile', result, '-ClientDir', args.clientDir, '-MaxFiles', String(args.maxExtract)],
    { encoding: 'utf8', timeout: 30 * 60_000, maxBuffer: 16 * 1024 * 1024 });
    if (run.status !== 0) throw new Error(`EXTRACT_FAILED ${tag}: ${run.stderr || run.stdout}`);
    rows.push(...readFileSync(result, 'utf8').trim().split(/\r?\n/).map((line) => line.split('\t')));
  });
  return { requested: rows.length, batches: batches.length, missing: rows.filter((r) => r[1] === 'MISSING').length,
    alsoIn: rows.filter((r) => r[4] && r[4] !== '-').length, rows };
}

export function loadTables(source) {
  const read = (name) => {
    const bytes = readSource(source, tablePath(name));
    if (!bytes) throw new Error(`TABLE_MISSING ${tablePath(name)}`);
    return bytes;
  };
  const hashes = {};
  const run = (names) => runLuaTables(names.map((name) => {
    const bytes = read(name);
    hashes[name] = sha256(bytes);
    return bytes;
  }));
  const head = run(TABLES.head);
  const robe = run(TABLES.robe);
  const decoded = (table) => new Map(numericEntries(table).filter(([, v]) => typeof v === 'string')
    .map(([k, v]) => [k, decodeCp949(v)]));
  return {
    accName: decoded(head.get('AccNameTable')),
    robeName: decoded(robe.get('RobeNameTable')),
    topLayer: new Set(numericEntries(robe.get('RobeTopLayer')).map(([, v]) => v)),
    hashes,
  };
}

// Gacha pool Views from the committed item index (docs/ro-asset-index).
export function poolViews(root = repo) {
  const pool = readFileSync(join(root, 'docs', 'ro-asset-index', 'gacha-costume-pool.tsv'), 'utf8')
    .trim().split(/\r?\n/).slice(1).map((line) => Number(line.split('\t')[0]));
  const entries = JSON.parse(readFileSync(join(root, 'docs', 'ro-asset-index', 'equipment.json'), 'utf8')).entries;
  const byId = new Map(entries.map((entry) => [entry.itemId, entry]));
  const head = new Set();
  const robe = new Set();
  for (const id of pool) {
    const entry = byId.get(id);
    const view = Number(entry?.viewId);
    if (!view) continue;
    if (Number(entry.equipMask) & 8192) robe.add(view);
    else head.add(view);
  }
  const sorted = (set) => [...set].sort((a, b) => a - b);
  return { head: sorted(head), robe: sorted(robe) };
}

// ---- drawing --------------------------------------------------------------
// Draws ACT layers into a cell (FRAME geometry); returns opaque pixels that
// fell outside the cell (clipping report).
function drawLayers(spr, layers, canvas, offsetX = 0, offsetY = 0) {
  let clipped = 0;
  const { width: W, height: H, originX, originY } = FRAME;
  for (const layer of layers) {
    if (layer.spriteIndex < 0) continue;
    const frame = spr.frames[layer.spriteType ? spr.indexedCount + layer.spriteIndex : layer.spriteIndex];
    if (!frame || !frame.width || !frame.height) continue;
    const image = transformLayer(frame, layer);
    const left = Math.round(originX + layer.offsetX - image.width / 2) + offsetX;
    const top = Math.round(originY + layer.offsetY - image.height / 2) + offsetY;
    for (let y = 0; y < image.height; y += 1)
      for (let x = 0; x < image.width; x += 1) {
        const s = (y * image.width + x) * 4;
        const alpha = image.rgba[s + 3] / 255;
        if (!alpha) continue;
        const tx = left + x;
        const ty = top + y;
        if (tx < 0 || ty < 0 || tx >= W || ty >= H) { clipped += 1; continue; }
        const t = (ty * W + tx) * 4;
        const keep = 1 - alpha;
        canvas[t] = image.rgba[s] * alpha + canvas[t] * keep;
        canvas[t + 1] = image.rgba[s + 1] * alpha + canvas[t + 1] * keep;
        canvas[t + 2] = image.rgba[s + 2] * alpha + canvas[t + 2] * keep;
        canvas[t + 3] = Math.min(255, image.rgba[s + 3] + canvas[t + 3] * keep);
      }
  }
  return clipped;
}

// back = layers before the first marker (spriteIndex < 0), front = after it;
// no marker -> everything is front. Same split as the hair/headgear sheets.
export function partLayers(layers, part) {
  const marker = layers.findIndex((layer) => layer.spriteIndex < 0);
  return layers.filter((layer, index) => {
    if (layer.spriteIndex < 0) return false;
    if (part === 'full') return true;
    if (part === 'back') return marker >= 0 && index < marker;
    return marker < 0 || index > marker;
  });
}

function buildSheet(act, spr, baseAction, part) {
  const directions = act.actions.slice(baseAction, baseAction + 8);
  if (directions.length !== 8 || directions.some((d) => !d.frames.length)) return null;
  const frameCounts = directions.map((action) => action.frames.length);
  const columns = Math.max(...frameCounts);
  const width = columns * FRAME.width;
  const height = 8 * FRAME.height;
  const sheet = Buffer.alloc(width * height * 4);
  let clipped = 0;
  let opaque = false;
  for (let direction = 0; direction < 8; direction += 1)
    for (let f = 0; f < frameCounts[direction]; f += 1) {
      const cell = Buffer.alloc(FRAME.width * FRAME.height * 4);
      clipped += drawLayers(spr, partLayers(directions[direction].frames[f].layers, part), cell);
      for (let y = 0; y < FRAME.height; y += 1) {
        const row = cell.subarray(y * FRAME.width * 4, (y + 1) * FRAME.width * 4);
        row.copy(sheet, ((direction * FRAME.height + y) * width + f * FRAME.width) * 4);
      }
    }
  for (let i = 3; i < sheet.length; i += 4) if (sheet[i]) { opaque = true; break; }
  return {
    png: encodePng(width, height, sheet), width, height, frameCounts, columns, clipped, opaque,
    delay: directions[0].delay,
    anchors: directions.map((action) => action.frames.map((frame) => frame.anchors?.[0] ?? null)),
  };
}

// ---- writing --------------------------------------------------------------
function makeWriter(args) {
  const state = { files: 0, bytes: 0, written: 0, referenced: new Map() };
  const put = (rel, bytes) => {
    if (state.referenced.has(rel)) return rel;
    state.files += 1;
    state.bytes += bytes.length;
    if (state.files > args.maxFiles) throw cap('files', state.files, args.maxFiles);
    if (state.bytes > args.maxBytes) throw cap('bytes', state.bytes, args.maxBytes);
    state.referenced.set(rel, sha256(bytes));
    const file = join(args.out, ...rel.split('/'));
    if (existsSync(file) && statSync(file).size === bytes.length) return rel;
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(`${file}.tmp`, bytes);
    renameSync(`${file}.tmp`, file);
    state.written += 1;
    return rel;
  };
  const asset = (dir, stem, ext, bytes) => put(`${dir}/${stem}.${sha256(bytes).slice(0, 16)}.${ext}`, bytes);
  return { state, asset };
}
const stableJson = (value) => Buffer.from(JSON.stringify(value, null, 1) + '\n');

function checkRss(args) {
  const mb = process.memoryUsage().rss / 1048576;
  if (mb > args.maxRssMb) throw cap('rssMb', Math.round(mb), args.maxRssMb);
  return mb;
}

function headView(args, writer, report, view, accName) {
  const out = { schema: 'ro-costume-head-view-v1', view };
  let any = false;
  for (const [sex, sexKor] of Object.entries(SEXES)) {
    const actBytes = readSource(args.source, headSpritePath(sexKor, accName, 'act'));
    const sprBytes = readSource(args.source, headSpritePath(sexKor, accName, 'spr'));
    if (!actBytes || !sprBytes) { report.missing.push({ kind: 'head', view, key: sex, reason: 'SPRITE_MISSING' }); continue; }
    const act = decodeAct(actBytes);
    const spr = decodeSpr(sprBytes);
    const layer = {};
    for (const [action, base] of Object.entries(ACTIONS)) {
      const front = buildSheet(act, spr, base, 'front');
      if (!front) { report.missing.push({ kind: 'head', view, key: `${sex}-${action}`, reason: 'ACTION_MISSING' }); continue; }
      const back = buildSheet(act, spr, base, 'back');
      const frontSrc = URL_ROOT + writer.asset('head', `${view}-${sex}-front-${action}`, 'png', front.png);
      const entry = { src: frontSrc, frameCounts: front.frameCounts, columns: front.columns, delay: front.delay,
        anchors: front.anchors, frontSrc, width: front.width, height: front.height, bytes: front.png.length };
      if (back?.opaque) {
        entry.backSrc = URL_ROOT + writer.asset('head', `${view}-${sex}-back-${action}`, 'png', back.png);
        entry.bytes += back.png.length;
      }
      const clipped = front.clipped + (back?.clipped ?? 0);
      if (clipped) report.clipped.push({ kind: 'head', view, key: sex, action, pixels: clipped });
      layer[action] = entry;
    }
    if (Object.keys(layer).length) { out[sex] = layer; any = true; }
  }
  if (!any) return null;
  return writer.asset('head', String(view), 'json', stableJson(out));
}

function robeView(args, writer, report, view, robeName, topLayer, overrides, jobs) {
  const perJob = {};
  for (const job of jobs)
    for (const [sex, sexKor] of Object.entries(SEXES)) {
      const jobSex = `${job}-${sex}`;
      const actBytes = readSource(args.source, robeSpritePath(robeName, sexKor, JOBS[job], 'act'));
      const sprBytes = readSource(args.source, robeSpritePath(robeName, sexKor, JOBS[job], 'spr'))
        ?? readSource(args.source, robeSharedSprPath(robeName));
      if (!actBytes || !sprBytes) { report.missing.push({ kind: 'robe', view, key: jobSex, reason: 'SPRITE_MISSING' }); continue; }
      const act = decodeAct(actBytes);
      const spr = decodeSpr(sprBytes);
      const out = { schema: 'ro-costume-robe-view-v1', view, job, sex, topLayer };
      let any = false;
      for (const [action, base] of Object.entries(ACTIONS)) {
        const sheet = buildSheet(act, spr, base, 'full');
        if (!sheet) { report.missing.push({ kind: 'robe', view, key: `${jobSex}-${action}`, reason: 'ACTION_MISSING' }); continue; }
        if (sheet.clipped) report.clipped.push({ kind: 'robe', view, key: jobSex, action, pixels: sheet.clipped });
        out[action] = {
          src: URL_ROOT + writer.asset('robe', `${view}-${jobSex}-${action}`, 'png', sheet.png),
          frameCounts: sheet.frameCounts, columns: sheet.columns, delay: sheet.delay, anchors: sheet.anchors,
          layer: Array.from({ length: 8 }, (_, d) => robeLayer(overrides, view, jobSex, action, d)),
          width: sheet.width, height: sheet.height, bytes: sheet.png.length,
        };
        any = true;
      }
      if (any) perJob[jobSex] = writer.asset('robe', `${view}-${jobSex}`, 'json', stableJson(out));
    }
  return Object.keys(perJob).length ? perJob : null;
}

// ---- preview (stand, frame 0, 8 directions per row) -----------------------
function anchorShift(bodyFrame, frame) {
  const target = bodyFrame?.anchors?.[0];
  const own = frame?.anchors?.[0];
  return target && own ? [target.offsetX - own.offsetX, target.offsetY - own.offsetY] : [0, 0];
}
function previewRow(args, row) {
  const sexKor = SEXES[row.sex];
  const load = (path) => {
    const act = readSource(args.source, path('act'));
    const spr = readSource(args.source, path('spr'));
    return act && spr ? { act: decodeAct(act), spr: decodeSpr(spr) } : null;
  };
  const body = load((ext) => bodySpritePath(sexKor, JOBS[row.job], ext));
  const hair = load((ext) => hairSpritePath(sexKor, 1, ext));
  const item = row.kind === 'head'
    ? load((ext) => headSpritePath(sexKor, row.name, ext))
    : load((ext) => (ext === 'spr' && !existsSync(sourceFile(args.source, robeSpritePath(row.name, sexKor, JOBS[row.job], ext)))
      ? robeSharedSprPath(row.name) : robeSpritePath(row.name, sexKor, JOBS[row.job], ext)));
  if (!body || !item) return null;
  const cells = [];
  for (let d = 0; d < 8; d += 1) {
    const cell = Buffer.alloc(FRAME.width * FRAME.height * 4);
    for (let y = 0; y < FRAME.height; y += 1)
      for (let x = 0; x < FRAME.width; x += 1) {
        const t = (y * FRAME.width + x) * 4;
        const shade = ((x >> 3) + (y >> 3)) % 2 ? 0xe4 : 0xf6;
        cell[t] = shade; cell[t + 1] = shade; cell[t + 2] = shade; cell[t + 3] = 255;
      }
    const bodyFrame = body.act.actions[d]?.frames[0];
    const itemFrame = item.act.actions[d]?.frames[0];
    const hairFrame = hair?.act.actions[d]?.frames[0];
    const [ix, iy] = anchorShift(bodyFrame, itemFrame);
    const robeFront = row.kind === 'robe' && robeLayer(row.overrides, row.view, `${row.job}-${row.sex}`, 'stand', d) === 'front';
    if (row.kind === 'head') drawLayers(item.spr, partLayers(itemFrame.layers, 'back'), cell, ix, iy);
    if (row.kind === 'robe' && !robeFront) drawLayers(item.spr, partLayers(itemFrame.layers, 'full'), cell, ix, iy);
    drawLayers(body.spr, partLayers(bodyFrame.layers, 'full'), cell);
    if (robeFront) drawLayers(item.spr, partLayers(itemFrame.layers, 'full'), cell, ix, iy);
    if (hairFrame) {
      const [hx, hy] = anchorShift(bodyFrame, hairFrame);
      drawLayers(hair.spr, partLayers(hairFrame.layers, 'full'), cell, hx, hy);
    }
    if (row.kind === 'head') drawLayers(item.spr, partLayers(itemFrame.layers, 'front'), cell, ix, iy);
    cells.push(cell);
  }
  return cells;
}
function writePreview(file, rows) {
  const width = 8 * FRAME.width;
  const height = rows.length * FRAME.height;
  const canvas = Buffer.alloc(width * height * 4);
  rows.forEach((cells, r) => cells.forEach((cell, d) => {
    for (let y = 0; y < FRAME.height; y += 1)
      cell.copy(canvas, ((r * FRAME.height + y) * width + d * FRAME.width) * 4,
        y * FRAME.width * 4, (y + 1) * FRAME.width * 4);
  }));
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, encodePng(width, height, canvas));
}

// ---- index / cleanup ------------------------------------------------------
function indexRefs(out, index) {
  const refs = new Set();
  if (!index) return refs;
  const views = [...Object.values(index.head ?? {})];
  for (const jobs of Object.values(index.robe ?? {})) views.push(...Object.values(jobs));
  for (const rel of views) {
    refs.add(rel);
    const file = join(out, ...rel.split('/'));
    if (!existsSync(file)) continue;
    JSON.stringify(JSON.parse(readFileSync(file, 'utf8')), (key, value) => {
      if ((key === 'src' || key.endsWith('Src')) && typeof value === 'string' && value.startsWith(URL_ROOT))
        refs.add(value.slice(URL_ROOT.length));
      return value;
    });
  }
  return refs;
}
function cleanup(out, keep) {
  let removed = 0;
  for (const dir of ['head', 'robe']) {
    const root = join(out, dir);
    if (!existsSync(root)) continue;
    for (const name of readdirSync(root).sort()) {
      const rel = `${dir}/${name}`;
      if (keep.has(rel)) continue;
      rmSync(join(root, name), { force: true });
      removed += 1;
    }
  }
  return removed;
}

async function hashFile(file) {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(file, { highWaterMark: 1 << 20 })) hash.update(chunk);
  return hash.digest('hex');
}
async function verifyClient(args) {
  const manifest = JSON.parse(readFileSync(join(repo, 'public', 'ro', 'client', 'manifest.json'), 'utf8'));
  const out = [];
  for (const archive of manifest.archives) {
    const actual = await hashFile(join(args.clientDir, archive.name));
    out.push({ name: archive.name, sha256: actual, matchesManifest: actual === archive.sha256 });
  }
  return out;
}

// ---- main -----------------------------------------------------------------
export async function main(argv = process.argv) {
  const started = Date.now();
  const args = parseArgs(argv);
  try { setPriority(0, osConstants.priority.PRIORITY_BELOW_NORMAL); } catch {}
  mkdirSync(args.out, { recursive: true });
  const lock = acquireLock(args.out);
  let maxRss = 0;
  try {
    const report = { schema: 'ro-costume-build-report-v1', generator: GENERATOR_VERSION, missing: [], clipped: [],
      extract: {}, perView: [], preview: { rows: [] } };
    if (args.verifyClient) report.client = await verifyClient(args);
    if (args.extract) report.extract.tables = extract(args, [...TABLES.head, ...TABLES.robe].map(tablePath), 'tables');
    const tables = loadTables(args.source);
    const selection = args.all ? poolViews() : { head: args.head ?? [], robe: args.robe ?? [] };
    const jobs = args.robeJobs ?? Object.keys(JOBS);
    if (selection.head.length + selection.robe.length > args.maxViews)
      throw cap('views', selection.head.length + selection.robe.length, args.maxViews);
    const overrides = existsSync(args.overrides) ? JSON.parse(readFileSync(args.overrides, 'utf8')).overrides ?? {} : {};
    report.source = { tables: tables.hashes, overridesSha256: existsSync(args.overrides) ? sha256(readFileSync(args.overrides)) : null,
      viewListSha256: sha256(Buffer.from(JSON.stringify({ selection, jobs }))), selection, jobs };
    const headNames = new Map();
    for (const view of selection.head) {
      const name = tables.accName.get(view);
      if (name) headNames.set(view, name);
      else report.missing.push({ kind: 'head', view, key: '-', reason: 'NO_TABLE_NAME' });
    }
    const robeNames = new Map();
    for (const view of selection.robe) {
      const name = tables.robeName.get(view);
      if (name) robeNames.set(view, name);
      else report.missing.push({ kind: 'robe', view, key: '-', reason: 'NO_TABLE_NAME' });
    }
    const previewJobs = [...new Set(['novice', ...jobs])];
    if (args.extract) {
      const paths = [];
      for (const [, name] of headNames) for (const sexKor of Object.values(SEXES))
        paths.push(headSpritePath(sexKor, name, 'act'), headSpritePath(sexKor, name, 'spr'));
      for (const [, name] of robeNames) {
        paths.push(robeSharedSprPath(name));
        for (const job of jobs) for (const sexKor of Object.values(SEXES))
          paths.push(robeSpritePath(name, sexKor, JOBS[job], 'act'), robeSpritePath(name, sexKor, JOBS[job], 'spr'));
      }
      if (args.preview) for (const job of previewJobs) for (const sexKor of Object.values(SEXES))
        paths.push(bodySpritePath(sexKor, JOBS[job], 'act'), bodySpritePath(sexKor, JOBS[job], 'spr'),
          hairSpritePath(sexKor, 1, 'act'), hairSpritePath(sexKor, 1, 'spr'));
      report.extract.sprites = extract(args, paths, 'sprites');
      delete report.extract.sprites.rows;
    }
    const writer = makeWriter(args);
    const index = { schema: 'ro-costume-index-v1', assetSetSha256: null, head: {}, robe: {} };
    const measure = (kind, view, key, run) => {
      const before = { files: writer.state.files, bytes: writer.state.bytes };
      const result = run();
      maxRss = Math.max(maxRss, checkRss(args));
      report.perView.push({ kind, view, key, files: writer.state.files - before.files, bytes: writer.state.bytes - before.bytes });
      return result;
    };
    for (const [view, name] of headNames) {
      const rel = measure('head', view, '-', () => headView(args, writer, report, view, name));
      if (rel) index.head[String(view)] = rel;
    }
    for (const [view, name] of robeNames) {
      const perJob = measure('robe', view, '-', () =>
        robeView(args, writer, report, view, name, tables.topLayer.has(view), overrides, jobs));
      if (perJob) index.robe[String(view)] = perJob;
    }
    const lines = [...writer.state.referenced].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
      .map(([rel, hash]) => `${rel} ${hash}`).join('\n');
    index.assetSetSha256 = sha256(Buffer.from(lines));
    const indexFile = join(args.out, 'index.json');
    const text = stableJson(index);
    const previousText = existsSync(indexFile) ? readFileSync(indexFile) : null;
    let removed = 0;
    if (!previousText || !previousText.equals(text)) {
      const previous = previousText ? JSON.parse(previousText.toString('utf8')) : null;
      const keep = new Set([...writer.state.referenced.keys(), ...indexRefs(args.out, previous)]);
      writeFileSync(`${indexFile}.tmp`, text);
      renameSync(`${indexFile}.tmp`, indexFile);
      writer.state.written += 1;
      removed = cleanup(args.out, keep);
    }
    if (args.preview) {
      const rows = [];
      for (const [view, name] of headNames)
        if (index.head[String(view)]) rows.push({ kind: 'head', view, name, job: 'novice', sex: 'male' });
      for (const [view, name] of robeNames)
        for (const jobSex of Object.keys(index.robe[String(view)] ?? {})) {
          const [job, sex] = jobSex.split('-');
          rows.push({ kind: 'robe', view, name, job, sex, overrides });
        }
      const drawn = [];
      for (const row of rows) {
        const cells = previewRow(args, row);
        if (!cells) { report.missing.push({ kind: 'preview', view: row.view, key: `${row.job}-${row.sex}`, reason: 'BODY_OR_ITEM_MISSING' }); continue; }
        drawn.push(cells);
        report.preview.rows.push({ kind: row.kind, view: row.view, job: row.job, sex: row.sex });
      }
      if (drawn.length) writePreview(args.preview, drawn);
      report.preview.file = args.preview;
    }
    maxRss = Math.max(maxRss, checkRss(args));
    Object.assign(report, { index: { assetSetSha256: index.assetSetSha256, sha256: sha256(text),
      head: Object.keys(index.head).length, robe: Object.keys(index.robe).length },
    counts: { files: writer.state.files, bytes: writer.state.bytes, written: writer.state.written, removed },
    elapsedMs: Date.now() - started, maxRssMb: Math.round(maxRss) });
    if (args.report) { mkdirSync(dirname(args.report), { recursive: true }); writeFileSync(args.report, JSON.stringify(report, null, 2) + '\n'); }
    console.log(`RO_COSTUME_PAPERDOLL head=${report.index.head} robe=${report.index.robe} files=${writer.state.files} ` +
      `bytes=${writer.state.bytes} written=${writer.state.written} removed=${removed} missing=${report.missing.length} ` +
      `clipped=${report.clipped.length} set=${index.assetSetSha256} maxRssMb=${Math.round(maxRss)} ms=${report.elapsedMs}`);
  } finally {
    rmSync(lock, { force: true });
  }
}

if (import.meta.url === 'file:///' + resolve(process.argv[1]).replace(/\\/g, '/')) {
  main().catch((error) => {
    const code = error instanceof LuaUnsupportedError ? 5 : error.exitCode ?? 1;
    console.error(error instanceof ExitError || error instanceof LuaUnsupportedError ? error.message : error.stack);
    process.exitCode = code;
  });
}
