#!/usr/bin/env node
// One public service-media list. Rows name the file the product already publishes;
// sha256 and bytes are hashed from a private byte root, never typed by hand.
// Kafra themes and Heimdall constants stay; checkServiceMediaManifest proves they
// still name the same bytes. Gacha and auction stay off this list (private no-store).
// Usage:
//   node scripts/build-service-media-manifest.mjs --root <private bytes> [--write]
//   node scripts/build-service-media-manifest.mjs --check
import {createHash} from 'node:crypto';
import {existsSync, readFileSync, writeFileSync} from 'node:fs';
import {dirname, join, resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {SERVICE_THUMBS, thumbOf} from '../ops/ro-stack/dashboard/service-thumbs.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, '..');
export const SERVICE_MEDIA_MANIFEST = 'ops/ro-stack/dashboard/service-media-manifest.json';
const CACHE = 'public-immutable';
const TYPES = {mp4: 'video/mp4', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp', mp3: 'audio/mpeg', wav: 'audio/wav', m4a: 'audio/mp4'};

// Product path, service, and where the private bytes live. source is relative to --root.
const SOURCES = [
  ['assets/ui-themes/idle-splash/splash.ec5c19095b01ce15.mp3', 'idle-splash', 'idle-splash/splash.mp3'],
  ['assets/ui-themes/rainbow-bridge/heim-musk-dall-idle.49fd488c8954.webp', 'heimdall', 'ELON/heim-musk-dall-idle.49fd488c8954.webp'],
  ['assets/ui-themes/rainbow-bridge/heim-musk-dall-transfer-backdrop.08417e985387.webp', 'heimdall', 'ELON/heim-musk-dall-transfer-backdrop.08417e985387.webp'],
  ['assets/ui-themes/rainbow-bridge/heim-musk-dall-transfer-backdrop-closeup.6eca6b994400.webp', 'heimdall', 'ELON/heim-musk-dall-transfer-backdrop-closeup.6eca6b994400.webp'],
  ['assets/ui-themes/rainbow-bridge/heim-musk-dall-transfer-salute.8dff351081ee.mp4', 'heimdall', 'ELON/heim-musk-dall-transfer-salute.8dff351081ee.mp4'],
  ['assets/ui-themes/rainbow-bridge/heim-musk-dall-transfer-salute-wide.1a4daa4c0cd0.mp4', 'heimdall', 'ELON/heim-musk-dall-transfer-salute-wide.1a4daa4c0cd0.mp4'],
  ['assets/ui-themes/rainbow-bridge/heim-musk-dall-transfer-stern.e2f42f3550f3.mp4', 'heimdall', 'ELON/heim-musk-dall-transfer-stern.e2f42f3550f3.mp4'],
  ['assets/ui-themes/rainbow-bridge/heim-musk-dall-transfer-stern-wide.309755332b13.mp4', 'heimdall', 'ELON/heim-musk-dall-transfer-stern-wide.309755332b13.mp4'],
  ['assets/ui-themes/rainbow-bridge/heim-musk-dall-transfer-wave.473e2633c63f.mp4', 'heimdall', 'ELON/heim-musk-dall-transfer-wave.473e2633c63f.mp4'],
  ['assets/ui-themes/rainbow-bridge/heim-musk-dall-transfer-wave-wide.675af16d11b8.mp4', 'heimdall', 'ELON/heim-musk-dall-transfer-wave-wide.675af16d11b8.mp4'],
  ['assets/ui-themes/rainbow-bridge/heimdall-idle.06cd03910777.webp', 'heimdall', 'legacy/heimdall-idle.06cd03910777.webp'],
  ['assets/ui-themes/rainbow-bridge/heimdall-transfer.1fe0ba29ba67.mp4', 'heimdall', 'legacy/heimdall-transfer.1fe0ba29ba67.mp4'],
  ['assets/ui-themes/merchant-trump/merchant-loop.53c10ee702ce0778.mp4', 'merchant', 'merchant/merchant-loop.mp4'],
  ['assets/ui-themes/merchant-trump/merchant-poster.730388401eb4220e.jpg', 'merchant', 'merchant/merchant-poster.jpg'],
  ['assets/ui-themes/merchant-trump/merchant-voice.705d17b9933f8217.mp3', 'merchant', 'merchant/merchant-voice.mp3'],
  ['assets/ui-themes/kafra/JENSEN/jensen-k01.670e65025f660413.mp4', 'kafra', 'kafra/JENSEN_FILM/films/k01.mp4'],
  ['assets/ui-themes/kafra/JENSEN/jensen-k01.935e2ac021c57997.jpg', 'kafra', 'kafra/JENSEN_FILM/films/k01.jpg'],
  ['assets/ui-themes/kafra/JENSEN/jensen-k02.47dd16da6156819c.mp4', 'kafra', 'kafra/JENSEN_FILM/films/k02.mp4'],
  ['assets/ui-themes/kafra/JENSEN/jensen-k02.5c5798e37c234b9e.jpg', 'kafra', 'kafra/JENSEN_FILM/films/k02.jpg'],
  ['assets/ui-themes/kafra/JENSEN/jensen-k03.8427089f28d921a4.mp4', 'kafra', 'kafra/JENSEN_FILM/films/k03.mp4'],
  ['assets/ui-themes/kafra/JENSEN/jensen-k03.3c5e9bc34a2b54d9.jpg', 'kafra', 'kafra/JENSEN_FILM/films/k03.jpg'],
  ['assets/ui-themes/kafra/JENSEN/jensen-k04.082f57aec7ff78ac.mp4', 'kafra', 'kafra/JENSEN_FILM/films/k04.mp4'],
  ['assets/ui-themes/kafra/JENSEN/jensen-k04.60afd54789c969b0.jpg', 'kafra', 'kafra/JENSEN_FILM/films/k04.jpg'],
  ['assets/ui-themes/kafra/JENSEN/jensen-k05.55d344fc05b74b12.mp4', 'kafra', 'kafra/JENSEN_FILM/films/k05.mp4'],
  ['assets/ui-themes/kafra/JENSEN/jensen-k05.3d01ed85808ed004.jpg', 'kafra', 'kafra/JENSEN_FILM/films/k05.jpg'],
  ['assets/ui-themes/kafra/JENSEN/jensen-k06.7dc8d57bcb775e32.mp4', 'kafra', 'kafra/JENSEN_FILM/films/k06.mp4'],
  ['assets/ui-themes/kafra/JENSEN/jensen-k06.e0b5d588273b6cd2.jpg', 'kafra', 'kafra/JENSEN_FILM/films/k06.jpg'],
  ['assets/ui-themes/kafra/JENSEN/jensen-k07.6791c8e6f9ea5d53.mp4', 'kafra', 'kafra/JENSEN_FILM/films/k07.mp4'],
  ['assets/ui-themes/kafra/JENSEN/jensen-k07.42973ef2a76ede23.jpg', 'kafra', 'kafra/JENSEN_FILM/films/k07.jpg'],
  ['assets/ui-themes/kafra/JENSEN/jensen-k08.7ba9b2763796ae57.mp4', 'kafra', 'kafra/JENSEN_FILM/films/k08.mp4'],
  ['assets/ui-themes/kafra/JENSEN/jensen-k08.5a6f855d60398bef.jpg', 'kafra', 'kafra/JENSEN_FILM/films/k08.jpg'],
  ['assets/ui-themes/kafra/JENSEN/jensen-k09.236922397755c399.mp4', 'kafra', 'kafra/JENSEN_FILM/films/k09.mp4'],
  ['assets/ui-themes/kafra/JENSEN/jensen-k09.67bbd7b3b8f10f38.jpg', 'kafra', 'kafra/JENSEN_FILM/films/k09.jpg'],
  ['assets/ui-themes/kafra/JENSEN/jensen-kdo.9c05a90df39f5275.mp4', 'kafra', 'kafra/JENSEN_FILM/films/kdo.mp4'],
  ['assets/ui-themes/kafra/JENSEN/jensen-kdo.e24a43d7d17a8234.jpg', 'kafra', 'kafra/JENSEN_FILM/films/kdo.jpg'],
  ['assets/ui-themes/kafra/JENSEN/jensen-z01.49760e509a09dfd8.mp4', 'kafra', 'kafra/JENSEN_FILM/films/z01.mp4'],
  ['assets/ui-themes/kafra/JENSEN/jensen-z01.e737c00c606fe769.jpg', 'kafra', 'kafra/JENSEN_FILM/films/z01.jpg'],
  ['assets/ui-themes/kafra/JENSEN/jensen-zdo.3c4888f737513747.mp4', 'kafra', 'kafra/JENSEN_FILM/films/zdo.mp4'],
  ['assets/ui-themes/kafra/JENSEN/jensen-zdo.73c19980ad1a998d.jpg', 'kafra', 'kafra/JENSEN_FILM/films/zdo.jpg'],
  ['assets/ui-themes/kafra/JENSEN/jensen-ambient.e4fa7a52b98bd3f7.wav', 'kafra', 'kafra/JENSEN_FILM/audio/ambient.wav'],
  ['assets/ui-themes/kafra/JENSEN/jensen-shock.a1472210f9ea4926.wav', 'kafra', 'kafra/JENSEN_FILM/audio/shock.wav'],
  ['assets/ui-themes/card-alchemist/wuteng-loop.e764849ae4aa787d.mp4', 'card-alchemist', 'card-alchemist/WUTENG_FILM/films/wuteng-loop.e764849ae4aa787d.mp4'],
  ['assets/ui-themes/card-alchemist/wuteng-poster.23e0ff8b215e87a1.jpg', 'card-alchemist', 'card-alchemist/WUTENG_FILM/films/wuteng-poster.jpg'],
  ['assets/ui-themes/card-alchemist/wuteng-bgm.de88b1122115df44.mp3', 'card-alchemist', 'card-alchemist/WUTENG_FILM/films/wuteng-bgm.mp3'],
  ['assets/ui-themes/valkyrie/valkyrie-v1.956202c524dc8e93.mp4', 'valkyrie', 'valkyrie/VALKYRIE_FILM/films/valkyrie-v1.mp4'],
  ['assets/ui-themes/valkyrie/valkyrie-v1-poster.7524939d6762e331.jpg', 'valkyrie', 'valkyrie/VALKYRIE_FILM/films/valkyrie-v1-poster.jpg'],
  ['assets/ui-themes/valkyrie/valkyrie-v2.5f992c7df7b25923.mp4', 'valkyrie', 'valkyrie/VALKYRIE_FILM/films/valkyrie-v2.mp4'],
  ['assets/ui-themes/valkyrie/valkyrie-v2-poster.c30691b8cd34d126.jpg', 'valkyrie', 'valkyrie/VALKYRIE_FILM/films/valkyrie-v2-poster.jpg'],
  ['assets/ui-themes/valkyrie/valkyrie-v3.35c66aab8895db11.mp4', 'valkyrie', 'valkyrie/VALKYRIE_FILM/films/valkyrie-v3.mp4'],
  ['assets/ui-themes/valkyrie/valkyrie-v3-poster.718ce485b6998f6a.jpg', 'valkyrie', 'valkyrie/VALKYRIE_FILM/films/valkyrie-v3-poster.jpg'],
  ['assets/ui-themes/valkyrie/valkyrie-v4.79c51e7954c2ff84.mp4', 'valkyrie', 'valkyrie/VALKYRIE_FILM/films/valkyrie-v4.mp4'],
  ['assets/ui-themes/valkyrie/valkyrie-v4-poster.fa1470c5cffda27e.jpg', 'valkyrie', 'valkyrie/VALKYRIE_FILM/films/valkyrie-v4-poster.jpg'],
  ['assets/ui-themes/valkyrie/valkyrie-v5.d77117fbe948d8d7.mp4', 'valkyrie', 'valkyrie/VALKYRIE_FILM/films/valkyrie-v5.d77117fbe948d8d7.mp4'],
  ['assets/ui-themes/valkyrie/valkyrie-v5-poster.733bfedd10108054.jpg', 'valkyrie', 'valkyrie/VALKYRIE_FILM/films/valkyrie-v5-poster.jpg'],
  ['assets/ui-themes/valkyrie/valkyrie-bgm.b35ca8c0a385d5f5.mp3', 'valkyrie', 'valkyrie/VALKYRIE_FILM/films/valkyrie-bgm.mp3'],
  ['assets/ui-themes/forge-brothers/forge-loop.a1faadc75564ce18.mp4', 'forge', 'refine/forge-loop.a1faadc75564ce18.mp4'],
  ['assets/ui-themes/forge-brothers/forge-poster.3f190afe4397ad8f.jpg', 'forge', 'refine/forge-poster.3f190afe4397ad8f.jpg'],
  ['assets/ui-themes/forge-brothers/forge-success.038c953dcdd69bfc.jpg', 'forge', 'refine/forge-success.038c953dcdd69bfc.jpg'],
  ['assets/ui-themes/forge-brothers/forge-fail.a0a549e3d7e7ae14.jpg', 'forge', 'refine/forge-fail.a0a549e3d7e7ae14.jpg'],
];

export function serviceMediaSources() {
  return [...SOURCES.map(([file, service, source]) => ({file, service, source})),
    ...Object.entries(SERVICE_THUMBS).map(([poster, name]) => ({file: thumbOf(poster).slice(1), service: 'service-thumbs', source: 'service-thumbs/r2/public/' + name}))]; // scripts/gen-service-thumbs.mjs
}

function contentAddress(file) {
  const match = String(file).match(/\.([0-9a-f]{12,16})\.[a-z0-9]+$/);
  return match ? match[1] : null;
}

function rowFromBytes(file, service, bytes) {
  const ext = file.split('.').pop().toLowerCase();
  const sha256 = createHash('sha256').update(bytes).digest('hex');
  const prefix = contentAddress(file);
  return {file, service, sha256, bytes: bytes.length, type: TYPES[ext], cache: CACHE,
    hashed: Boolean(prefix), ...(prefix && !sha256.startsWith(prefix) ? {prefixMismatch: prefix} : {})};
}

export function buildServiceMediaManifest(root, {sources = serviceMediaSources()} = {}) {
  const gaps = [];
  const assets = [];
  for (const {file, service, source} of sources) {
    const path = join(root, source);
    if (!existsSync(path)) { gaps.push('MISSING ' + source); continue; }
    const row = rowFromBytes(file, service, readFileSync(path));
    if (!row.type) gaps.push('TYPE ' + file);
    if (row.prefixMismatch) gaps.push('PREFIX ' + file + ' ' + row.prefixMismatch);
    assets.push(row);
  }
  assets.sort((a, b) => a.file < b.file ? -1 : a.file > b.file ? 1 : 0);
  for (const row of assets) delete row.prefixMismatch;
  return {manifest: {schemaVersion: 1, cache: CACHE, assets}, gaps};
}

export function renderServiceMediaManifest(manifest) {
  return JSON.stringify(manifest, null, 2) + '\n';
}

export function checkServiceMediaManifest(text, {kafraText, heimdallText, krmText, byteRoot, sources = serviceMediaSources()} = {}) {
  const manifest = JSON.parse(text);
  const gaps = [];
  const byFile = new Map();
  if (manifest.schemaVersion !== 1 || manifest.cache !== CACHE || !Array.isArray(manifest.assets)) gaps.push('SHAPE');
  for (const row of manifest.assets ?? []) {
    if (byFile.has(row.file)) gaps.push('DUP ' + row.file);
    byFile.set(row.file, row);
    if (row.cache !== CACHE) gaps.push('CACHE ' + row.file);
    if (!/^[0-9a-f]{64}$/.test(row.sha256 ?? '') || !Number.isInteger(row.bytes) || row.bytes < 1) gaps.push('DIGEST ' + row.file);
    const prefix = contentAddress(row.file);
    if (row.hashed !== Boolean(prefix)) gaps.push('HASHED ' + row.file);
    if (prefix && !row.sha256?.startsWith(prefix)) gaps.push('SHA ' + row.file);
    const ext = String(row.file).split('.').pop().toLowerCase();
    if (row.type !== TYPES[ext]) gaps.push('TYPE ' + row.file);
  }
  const expectedFiles = new Set(sources.map(row => row.file));
  for (const row of byFile.values()) if (!expectedFiles.has(row.file)) gaps.push('UNEXPECTED ' + row.file);
  for (const {file, service} of sources) {
    if (!byFile.has(file)) gaps.push('MISSING ' + file);
    else if (byFile.get(file).service !== service) gaps.push('SERVICE ' + file);
  }
  if (byteRoot != null) {
    for (const {file, service, source} of sources) {
      const path = join(byteRoot, source);
      if (!existsSync(path)) { gaps.push('MISSING ' + source); continue; }
      const row = byFile.get(file);
      if (!row) continue;
      const expected = rowFromBytes(file, service, readFileSync(path));
      for (const field of ['sha256', 'bytes', 'hashed', 'type']) {
        if (row[field] !== expected[field]) gaps.push((field === 'sha256' ? 'SHA' : field.toUpperCase()) + ' ' + file);
      }
      if (expected.prefixMismatch) gaps.push('PREFIX ' + file);
    }
  }
  if (kafraText) gaps.push(...kafraAgrees(byFile, JSON.parse(kafraText)));
  if (heimdallText) gaps.push(...heimdallAgrees(byFile, heimdallText));
  if (krmText) gaps.push(...krmAgrees(byFile, JSON.parse(krmText)));
  return gaps;
}

function kafraAgrees(byFile, manifest) {
  const theme = manifest.themes?.find(row => row.id === 'JENSEN');
  const gaps = [];
  const web = file => '/assets/ui-themes/kafra/JENSEN/' + file;
  for (const film of theme?.films ?? []) {
    gaps.push(...sameBytes(byFile, web(film.file).slice(1), film.sha256, 'kafra ' + film.file));
    gaps.push(...sameBytes(byFile, web(film.poster).slice(1), film.posterSha256, 'kafra ' + film.poster));
  }
  for (const key of ['ambient', 'shock']) {
    const audio = theme?.audio?.[key];
    if (audio) gaps.push(...sameBytes(byFile, web(audio.file).slice(1), audio.sha256, 'kafra ' + audio.file, audio.bytes));
  }
  return gaps;
}

function sameBytes(byFile, file, sha256, label, bytes) {
  const row = byFile.get(file);
  if (!row) return ['LIST_MISSING ' + label];
  const gaps = [];
  if (row.sha256 !== sha256) gaps.push('SHA ' + label);
  if (bytes != null && row.bytes !== bytes) gaps.push('BYTES ' + label);
  return gaps;
}

function heimdallAgrees(byFile, source) {
  const gaps = [];
  for (const match of source.matchAll(/url:'(\/assets\/ui-themes\/rainbow-bridge\/[^']+)',\s*sha256:'([0-9a-f]{64})'/g)) {
    gaps.push(...sameBytes(byFile, match[1].slice(1), match[2], 'heimdall ' + match[1]));
  }
  for (const match of source.matchAll(/'([^']+\.(?:webp|mp4))',\s*'([0-9a-f]{64})'/g)) {
    gaps.push(...sameBytes(byFile, 'assets/ui-themes/rainbow-bridge/' + match[1], match[2], 'heimdall ' + match[1]));
  }
  return gaps;
}

function krmAgrees(byFile, manifest) {
  const gaps = [];
  for (const asset of manifest.assets ?? []) {
    const file = String(asset.deploy_path ?? '').replace(/^ops\/ro-stack\/dashboard\//, '');
    if (!byFile.has(file)) continue;
    gaps.push(...sameBytes(byFile, file, asset.sha256, 'krm ' + file, asset.bytes));
  }
  return gaps;
}

function arg(name) {
  const index = process.argv.indexOf(name);
  return index > 0 ? process.argv[index + 1] : null;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const out = join(repoRoot, SERVICE_MEDIA_MANIFEST);
  if (process.argv.includes('--check')) {
    const byteRoot = arg('--root');
    const gaps = checkServiceMediaManifest(readFileSync(arg('--manifest') ?? out, 'utf8'), {
      byteRoot: byteRoot ? resolve(byteRoot) : null,
      kafraText: readFileSync(join(repoRoot, 'ops/ro-stack/dashboard/kafra-themes-manifest.json'), 'utf8'),
      heimdallText: readFileSync(join(repoRoot, 'ops/ro-stack/dashboard/heimdall-media.mjs'), 'utf8')
        + '\n' + readFileSync(join(repoRoot, 'ops/ro-stack/dashboard/service-entry-heimdall.mjs'), 'utf8'),
      krmText: readFileSync(join(repoRoot, 'ops/ro-stack/dashboard/krm-ui-assets.json'), 'utf8'),
    });
    console.log(byteRoot ? 'SERVICE_MEDIA_CHECK level=content gaps=' + gaps.length
      : 'SERVICE_MEDIA_CHECK level=metadata-only 未驗內容 metadata-errors=' + gaps.length);
    for (const gap of gaps) console.log('GAP ' + gap);
    if (gaps.length) process.exitCode = 1;
  } else {
    const root = arg('--root');
    if (!root) throw new Error('--root is required (or use --check)');
    const {manifest, gaps} = buildServiceMediaManifest(resolve(root));
    const text = renderServiceMediaManifest(manifest);
    if (process.argv.includes('--write') && !gaps.length) writeFileSync(out, text);
    console.log('SERVICE_MEDIA count=' + manifest.assets.length + ' gaps=' + gaps.length);
    for (const gap of gaps) console.log('GAP ' + gap);
    if (gaps.length) process.exitCode = 1;
  }
}
