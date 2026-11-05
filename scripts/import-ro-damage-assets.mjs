// Offline licensed-asset import. Private bytes never enter Git; --stage redirects
// them to <dir>/public/ro/client/damage. Metadata is generated in the working repo.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  createReadStream, existsSync, mkdirSync, mkdtempSync, readFileSync,
  readdirSync, rmSync, writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join, relative, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import sharp from 'sharp';
import { decodeSpr, decodeTga } from './lib/ro-client-image.mjs';

const repo = process.cwd();
const client = process.env.RO_CLIENT_DIR ?? 'C:\\Program Files (x86)\\Gravity\\RagnarokOnline';
const grfcl = process.env.GRFCL_EXE;
const extractedRoot = process.env.RO_DAMAGE_EXTRACTED_ROOT;
const clientFull = process.env.RO_CLIENT_FULL;
const runtime = 'public/ro/client/damage';
const recordPath = 'docs/project-control/odin-damage-v1-private-assets.json';
let stage;
for (let index = 2; index < process.argv.length; index += 1) {
  if (process.argv[index] === '--write') continue; // conventional explicit generation
  if (process.argv[index] !== '--stage' || !process.argv[index + 1] || process.argv[index + 1].startsWith('--'))
    throw new Error('用法：node scripts/import-ro-damage-assets.mjs [--stage <dir>]');
  if (stage) throw new Error('--stage 只能指定一次');
  stage = resolve(process.argv[++index]);
}
const privateRoot = stage ?? repo;
const effectFolder = new TextDecoder('euc-kr').decode(Buffer.from('c0ccc6d1c6ae', 'hex'));
const numberName = new TextDecoder('euc-kr').decode(Buffer.from('bcfdc0da', 'hex'));
const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');
const normalized = (path) => path.replaceAll('\\', '/').toLowerCase();
const walk = (root) => readdirSync(root, { withFileTypes: true }).flatMap((entry) => {
  const path = join(root, entry.name);
  return entry.isDirectory() ? walk(path) : [path];
}).sort((a, b) => a < b ? -1 : a > b ? 1 : 0);
const tinted = (rgba, red, green, blue) => {
  const output = Buffer.from(rgba);
  for (let offset = 0; offset < output.length; offset += 4) {
    output[offset] = Math.round(output[offset] * red);
    output[offset + 1] = Math.round(output[offset + 1] * green);
    output[offset + 2] = Math.round(output[offset + 2] * blue);
  }
  return output;
};
const requested = [
  [`${numberName}.spr`, effectFolder, `data/sprite/${effectFolder}/${numberName}.spr`],
  ['msg.spr', effectFolder, `data/sprite/${effectFolder}/msg.spr`],
  ['bluemsg.spr', effectFolder, `data/sprite/${effectFolder}/bluemsg.spr`],
  ['lens1.tga', 'effect', 'data/texture/effect/lens1.tga'],
  ['lens2.tga', 'effect', 'data/texture/effect/lens2.tga'],
  ['ef_hit2.wav', 'effect', 'data/wav/effect/ef_hit2.wav'],
];

// MANIFEST is large: retain only the six requested paths and stream its digest.
// Same adapter convention as odin-sfxpack: assumed_winner, else first GRF row.
async function fullSources(root) {
  const wanted = new Set(requested.map(([, , path]) => normalized(path)));
  const rows = new Map();
  const hash = createHash('sha256');
  const stream = createReadStream(join(root, 'MANIFEST.csv'));
  stream.on('data', (chunk) => hash.update(chunk));
  const lines = createInterface({ input: stream, crlfDelay: Infinity });
  stream.on('error', (error) => lines.close(error));
  for await (const line of lines) {
    const columns = line.split(',');
    const key = normalized(columns[1] ?? '');
    if (!wanted.has(key)) continue;
    const row = { path: key, safe: columns[2], grf: columns[3], bytes: Number(columns[4]), sha256: columns[5], winner: columns[9] === '1' };
    if (!rows.has(key) || row.winner) rows.set(key, row);
  }
  if (stream.errored) throw stream.errored;
  const sources = new Map();
  for (const [name, , path] of requested) {
    const row = rows.get(normalized(path));
    if (!row) continue;
    const parts = row.safe.replaceAll('\\', '/').split('/');
    if (!/^[a-z0-9_-]+\.grf$/i.test(row.grf) || parts.some((part) => !part || part === '.' || part === '..' || part.includes(':') || part.includes('\0')))
      throw new Error(`MANIFEST 路徑不安全：${path}`);
    const bytes = readFileSync(join(root, 'extract', 'raw', row.grf.replace(/\.grf$/i, ''), ...parts));
    if (bytes.length !== row.bytes || sha256(bytes) !== row.sha256)
      throw new Error(`MANIFEST bytes/sha256 不符：${path}`);
    sources.set(name, { path: row.path, grf: row.grf, bytes });
  }
  return { sources, manifestSha256: hash.digest('hex') };
}

if (!extractedRoot && !clientFull) {
  if (!existsSync(join(client, 'Ragnarok.exe'))) throw new Error(`找不到 RO 客戶端：${client}`);
  if (!grfcl || !existsSync(grfcl)) throw new Error('請以 GRFCL_EXE 指定唯讀 GRF 解包工具 GrfCL.exe');
}
const work = extractedRoot ?? (clientFull ? null : mkdtempSync(join(tmpdir(), 'ro-damage-import-')));
try {
  let sources;
  let manifestSha256;
  if (clientFull && !extractedRoot) {
    ({ sources, manifestSha256 } = await fullSources(clientFull));
  } else {
    if (!extractedRoot) {
      for (const archiveName of ['data.grf', 'data0.grf']) {
        const archive = join(client, archiveName);
        if (!existsSync(archive)) continue;
        execFileSync(grfcl, ['-breakOnExceptions', 'true', '-encoding', '949', '-open', archive,
          '-extractFiles', `*${numberName}.spr`, work,
          '-extractFiles', '*msg.spr', work,
          '-extractFiles', '*lens1.tga', work,
          '-extractFiles', '*lens2.tga', work,
          '-extractFiles', '*ef_hit2.wav', work], { stdio: 'inherit', windowsHide: true });
      }
    }
    const files = walk(work);
    sources = new Map();
    for (const [name, folder] of requested) {
      const matches = files.filter((path) => basename(path).toLowerCase() === name.toLowerCase());
      const preferred = matches.filter((path) => dirname(path).split(/[\\/]/).some((part) => part.toLowerCase() === folder.toLowerCase()));
      const candidates = preferred.length ? preferred : matches;
      if (candidates.length > 1) throw new Error(`來源不唯一：${name}`);
      if (candidates.length) {
        const path = candidates[0];
        sources.set(name, { path: normalized(relative(work, path)), grf: null, bytes: readFileSync(path) });
      }
    }
  }
  for (const [name] of requested.slice(0, -1)) {
    if (!sources.has(name)) throw new Error(`找不到原廠素材：${name}`);
  }
  const imported = [];
  const pending = new Map();
  const privateFiles = [];
  const emit = (name, bytes, source, kind, key, dimensions = {}, transform = '', frame) => {
    const output = `${runtime}/${name}`;
    const hash = sha256(bytes);
    const sourceRef = `GRF:${source.path}${frame === undefined ? '' : `#frame-${frame}`}${transform ? `; ${transform}` : ''}`;
    imported.push({ kind, key, source: sourceRef, output, ...dimensions, sha256: hash });
    privateFiles.push({ path: name, bytes: bytes.length, sha256: hash, grf: source.grf,
      sourceGrfPath: source.path, ...(frame === undefined ? {} : { frame }), ...(transform ? { transform } : {}) });
    pending.set(output, bytes);
  };
  const png = (frame, rgba = frame.rgba) => sharp(rgba, {
    raw: { width: frame.width, height: frame.height, channels: 4 },
  }).png().toBuffer();
  const dimensions = (frame) => ({ width: frame.width, height: frame.height });
  const numbers = sources.get(`${numberName}.spr`);
  const numberFrames = decodeSpr(numbers.bytes).frames;
  if (numberFrames.length < 10) throw new Error(`原廠傷害數字只有 ${numberFrames.length} 個畫格`);
  for (let digit = 0; digit <= 9; digit += 1) {
    const frame = numberFrames[digit];
    emit(`number-${digit}.png`, await png(frame), numbers, 'damage-number', String(digit), dimensions(frame), '', digit);
    emit(`critical-number-${digit}.png`, await png(frame, tinted(frame.rgba, 0.9, 0.9, 0.15)),
      numbers, 'critical-damage-number', String(digit), dimensions(frame), 'RGB×(0.9,0.9,0.15)', digit);
  }
  const message = sources.get('msg.spr');
  const messageFrames = decodeSpr(message.bytes).frames;
  if (messageFrames.length < 4) throw new Error(`原廠 msg.spr 只有 ${messageFrames.length} 個畫格`);
  const critical = messageFrames[3];
  emit('critical-bg.png', await png(critical, tinted(critical.rgba, 0.66, 0.66, 0.66)),
    message, 'damage-message', 'critbg', dimensions(critical), 'RGB×(0.66,0.66,0.66)', 3);
  for (const key of ['lens1', 'lens2']) {
    const source = sources.get(`${key}.tga`);
    const image = decodeTga(source.bytes);
    emit(`${key}.png`, await png(image), source, 'hit-effect', key, dimensions(image));
  }
  const hitSound = sources.get('ef_hit2.wav');
  if (hitSound) emit('ef_hit2.wav', hitSound.bytes, hitSound, 'hit-effect-audio', 'ef_hit2');

  const emitMessageFrame = async (prefix, index, frame, source) => {
    emit(`${prefix}-${index}.png`, await png(frame), source, 'damage-message', `${prefix}-${index}`, dimensions(frame), '', index);
  };
  for (const prefix of ['msg', 'bluemsg']) {
    const source = sources.get(`${prefix}.spr`);
    const frames = prefix === 'msg' ? messageFrames : decodeSpr(source.bytes).frames;
    if (!frames.length) throw new Error(`原廠 ${prefix}.spr 沒有畫格`);
    for (const [index, frame] of frames.entries()) {
      await emitMessageFrame(prefix, index, frame, source);
    }
  }
  privateFiles.sort((a, b) => a.path < b.path ? -1 : a.path > b.path ? 1 : 0);
  const json = (value) => `${JSON.stringify(value, null, 2)}\n`;
  const provenance = json({
    schema: 'odin-damage-provenance/1',
    ...(manifestSha256 ? { manifestSha256 } : {}),
    sources: [...sources.values()].map((source) => ({ path: source.path, grf: source.grf,
      bytes: source.bytes.length, sha256: sha256(source.bytes) })).sort((a, b) => a.path < b.path ? -1 : a.path > b.path ? 1 : 0),
    outputs: privateFiles,
  });
  const record = json({
    schema: 'odin-damage-private-assets/1',
    source: 'RO 客戶端 GRF 傷害字型及 EF_HIT2 素材；授權二進位不進 Git。grf=null 表示既有解包來源未提供封存名稱。',
    runtimeDir: runtime,
    provenancePath: `${runtime}/provenance.json`,
    provenanceSha256: sha256(provenance),
    fileCount: privateFiles.length,
    totalBytes: privateFiles.reduce((sum, file) => sum + file.bytes, 0),
    files: privateFiles,
  });
  const manifest = json({
    authorization: '使用者於 2026-09-10 聲明已取得官方客戶端內容授權',
    sourceVersion: '本機 Gravity RagnarokOnline 客戶端；SHA-256 見 public/ro/client/manifest.json',
    sourceStatus: 'verified',
    implementationNotes: '숫자.spr 畫格 0-9 為傷害數字；msg.spr 畫格 3 為 critbg；msg/bluemsg.spr 全畫格保留原始 RGBA；lens1/lens2 為 EF_HIT2 八方向放射貼圖。',
    imported,
  });

  // Preflight the whole batch before any writes. Existing private bytes are
  // append-only, including --stage: identical bytes are reusable, drift fails.
  for (const [path, bytes] of pending) {
    const target = join(privateRoot, path);
    if (existsSync(target) && !readFileSync(target).equals(bytes)) throw new Error(`素材碰撞（不覆寫）：${path}`);
  }
  for (const [path, bytes] of pending) {
    const target = join(privateRoot, path);
    mkdirSync(dirname(target), { recursive: true });
    try { writeFileSync(target, bytes, { flag: 'wx' }); }
    catch (error) {
      if (error.code !== 'EEXIST' || !readFileSync(target).equals(bytes)) throw error;
    }
  }
  for (const [path, text] of [[`${runtime}/manifest.json`, manifest], [`${runtime}/provenance.json`, provenance], [recordPath, record]]) {
    const target = join(repo, path);
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, text);
  }
  console.log(`RO_DAMAGE_ASSETS_IMPORTED=${imported.length}`);
} finally {
  if (!extractedRoot && !clientFull && work) rmSync(work, { recursive: true, force: true });
}
