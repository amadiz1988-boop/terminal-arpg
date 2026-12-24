#!/usr/bin/env node
// Small still pictures for the World Tree home cards, cropped around the face from the posters the services already use.
//   node scripts/gen-service-thumbs.mjs --src <runtime ro-stack tree> --auction <private auction tree> --out <dir>   writes <dir>/public/*.webp and <dir>/hub/*.webp,
//        then dashboard/service-thumbs.mjs (poster file -> thumb URL, public services only) and this script's own rows in the two asset lists. Sources are only read.
// Public: merchant, storage, refine, card synthesis, job change (their posters are public service media already).
// Private: gacha gods and auction sins, hub/god-N.webp and hub/sin-<weekday>.webp; never in Git, served by /api/gacha/assets/ after the login check.
import {createHash} from 'node:crypto';
import {existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync} from 'node:fs';
import {basename, dirname, join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {parseArgs} from 'node:util';
import {VALKYRIE_FILMS} from '../ops/ro-stack/dashboard/valkyrie-film.mjs';

const MAX_BYTES = 25 * 1024, REPO = fileURLToPath(new URL('..', import.meta.url)), DASH = 'ops/ro-stack/dashboard/';
const json = file => JSON.parse(readFileSync(file, 'utf8'));
// Face centre in the 1280x720 poster, as fractions. A poster without a row uses DEFAULT.
const DEFAULT = [.69, .2];
const FACES = {k01: [.67, .2], k02: [.65, .2], k06: [.73, .2], k07: [.69, .16], k08: [.62, .15], k09: [.69, .15], kdo: [.73, .18], z01: [.68, .15], zdo: [.69, .18],
  v1: [.73, .2], v2: [.73, .15], v3: [.75, .2], v4: [.73, .22], v5: [.76, .22], merchant: [.69, .14], forge: [.73, .3], wuteng: [.78, .28],
  'god-1': [.5, .27], 'god-2': [.69, .2], 'god-3': [.62, .27], 'god-4': [.62, .35], 'god-5': [.72, .28], 'god-6': [.65, .25], 'god-7': [.78, .28],
  'sin-1': [.7, .15], 'sin-2': [.61, .15], 'sin-3': [.58, .28], 'sin-4': [.66, .22], 'sin-5': [.64, .22], 'sin-6': [.64, .2], 'sin-7': [.62, .28]};
// Card art is shown at about 180 CSS px (the auction card is the full row): 3x and 2x of that, the face at 70 % / 42 % of the crop: clear of the text on the left, room above the head. The card shows the crop from its top edge.
const CARD = {crop: [920, 460], out: [540, 270]}, WIDE = {crop: [1280, 340], out: [780, 207]};

async function thumb(file, key, shape) {
  const {default: sharp} = await import('sharp');
  const [fx, fy] = FACES[key] ?? DEFAULT, meta = await sharp(file).metadata(), k = meta.width / 1280;
  const width = Math.round(shape.crop[0] * k), height = Math.round(shape.crop[1] * k);
  const at = (centre, size, whole, place) => Math.round(Math.max(0, Math.min(whole - size, centre * whole - place * size)));
  const cut = sharp(file).extract({left: at(fx, width, meta.width, .7), top: at(fy, height, meta.height, .42), width, height});
  for (const scale of [1, .85, .72]) for (let quality = 74; quality >= 46; quality -= 4) { // busy art gets fewer pixels before it gets blocky
    const bytes = await cut.clone().resize(...shape.out.map(n => Math.round(n * scale))).webp({quality, effort: 6}).toBuffer();
    if (bytes.length <= MAX_BYTES) return bytes;
  }
  throw Error('THUMB_TOO_LARGE ' + key);
}

const {values} = parseArgs({options: {src: {type: 'string'}, auction: {type: 'string'}, out: {type: 'string'}}});
if (!values.src || !values.auction || !values.out) throw Error('usage: --src <ro-stack tree> --auction <auction tree> --out <dir>');
const themes = join(values.src, DASH, 'assets/ui-themes'), rows = [];
const film = json(join(REPO, DASH, 'kafra-themes-manifest.json')).themes.filter(t => t.kind === 'film').flatMap(t => t.films.map(f => ({key: f.id, name: 'kafra-' + f.id, file: join(themes, 'kafra', t.id, f.poster)})));
rows.push(...film, ...VALKYRIE_FILMS.map(f => ({key: f.id, name: 'valkyrie-' + f.id, file: join(themes, 'valkyrie', basename(f.poster))})),
  {key: 'merchant', name: 'merchant', file: join(themes, 'merchant-trump/merchant-poster.730388401eb4220e.jpg')},
  {key: 'forge', name: 'forge', file: join(themes, 'forge-brothers/forge-poster.3f190afe4397ad8f.jpg')},
  {key: 'wuteng', name: 'wuteng', file: join(themes, 'card-alchemist/wuteng-poster.23e0ff8b215e87a1.jpg')});
const write = (path, bytes) => { mkdirSync(dirname(path), {recursive: true}); if (!existsSync(path)) writeFileSync(path, bytes); else if (!readFileSync(path).equals(bytes)) throw Error('THUMB_EXISTS_DIFFERENT ' + path); };
const map = {}, sizes = [];
for (const row of rows) {
  const bytes = await thumb(row.file, row.key, CARD), hash = createHash('sha256').update(bytes).digest('hex').slice(0, 16), name = `${row.name}.${hash}.webp`;
  write(join(values.out, 'public', name), bytes); sizes.push([name, bytes.length]); map[basename(row.file)] = name;
}
const gods = join(values.src, 'ops/ro-stack/gacha-private-assets/gods');
for (const [i, m] of json(join(gods, 'manifest-r2.json')).machines.entries()) {
  const bytes = await thumb(join(gods, m.poster), 'god-' + (i + 1), CARD); write(join(values.out, 'hub', `god-${i + 1}.webp`), bytes); sizes.push([`hub/god-${i + 1}`, bytes.length]);
}
for (const sin of json(join(values.auction, 'manifest.json')).sins) {
  const bytes = await thumb(join(values.auction, sin.poster), 'sin-' + sin.weekday, WIDE); write(join(values.out, 'hub', `sin-${sin.weekday}.webp`), bytes); sizes.push([`hub/sin-${sin.weekday}`, bytes.length]);
}
writeFileSync(join(REPO, DASH, 'service-thumbs.mjs'), `// Generated by scripts/gen-service-thumbs.mjs: service poster file -> its small card picture. A poster without a row shows itself.
const ROOT = '/assets/ui-themes/service-thumbs/';
export const SERVICE_THUMBS = Object.freeze({
${Object.entries(map).map(([k, v]) => `  '${k}': '${v}',`).join('\n')}
});
export const thumbOf = poster => { const name = SERVICE_THUMBS[String(poster ?? '').split('/').pop()]; return name ? ROOT + name : poster ?? null; };
`);
// Its own rows only: service-media-manifest.json (public) and the private gacha record. Every other row stays as it is.
const sha = bytes => createHash('sha256').update(bytes).digest('hex'), order = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
const mediaFile = join(REPO, DASH, 'service-media-manifest.json'), media = json(mediaFile), folder = 'assets/ui-themes/service-thumbs/';
media.assets = [...media.assets.filter(row => !row.file.startsWith(folder)), ...Object.values(map).map(name => { const bytes = readFileSync(join(values.out, 'public', name));
  return {file: folder + name, service: 'service-thumbs', sha256: sha(bytes), bytes: bytes.length, type: 'image/webp', cache: 'public-immutable', hashed: true}; })].sort((a, b) => order(a.file, b.file));
writeFileSync(mediaFile, JSON.stringify(media, null, 2) + '\n');
const recordFile = join(REPO, 'docs/project-control/world-tree-gacha-v1-private-assets.json'), record = json(recordFile);
record.files = [...record.files.filter(row => !row.path.startsWith('hub/')), ...readdirSync(join(values.out, 'hub')).map(name => { const bytes = readFileSync(join(values.out, 'hub', name));
  return {path: 'hub/' + name, bytes: bytes.length, sha256: sha(bytes)}; })].sort((a, b) => a.path.localeCompare(b.path));
record.fileCount = record.files.length; record.totalBytes = record.files.reduce((n, row) => n + row.bytes, 0);
writeFileSync(recordFile, JSON.stringify(record, null, 1) + '\n');
console.log(JSON.stringify({count: sizes.length, max: Math.max(...sizes.map(s => s[1])), total: sizes.reduce((n, s) => n + s[1], 0)}));
