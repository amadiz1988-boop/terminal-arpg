#!/usr/bin/env node
// G8L-108 private release-asset manifest for the character-create hair colour set.
// The 756 PNGs (2 sexes x 42 styles x 9 colours) are licensed RO-derived PRIVATE RELEASE
// ASSETS: they are never committed. This tool reads the private runtime tree and writes a
// deterministic, hash-bound manifest (no binaries, no client or extraction paths) that a
// governed deployment can admit later. Read-only unless --write; exits non-zero on any gap.
// Usage: node scripts/build-hair-private-asset-manifest.mjs --root <dir>/ro/client/paperdoll/hair-color [--write <manifest.json>]
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

export const CONTRACT = Object.freeze({ id: 'G8L108_HAIR_COLOR_PRIVATE_ASSETS', version: 1,
  generator: 'scripts/build-ro-hair-color-paperdolls.mjs', generatorContract: 'ACT_ANCHOR_STAND_FRONT_64x112_COLOR0_SPRITE_PALETTE',
  runtimeRoot: 'ro/client/paperdoll/hair-color', sexes: ['male', 'female'], styles: 42, colors: 9 });
export const EXPECTED_COUNT = CONTRACT.sexes.length * CONTRACT.styles * CONTRACT.colors;
export const assetName = (sex, style, color) => `novice-${sex}-hair-${style}-c${color}.png`;
const sha = b => createHash('sha256').update(b).digest('hex');

export function buildManifest(root) {
  const assets = [], gaps = [], seen = new Set();
  for (const sex of CONTRACT.sexes)
    for (let style = 1; style <= CONTRACT.styles; style++)
      for (let color = 0; color < CONTRACT.colors; color++) {
        const key = `${sex}:${style}:${color}`, name = assetName(sex, style, color), file = join(root, name);
        if (seen.has(key)) gaps.push('DUPLICATE ' + key);
        seen.add(key);
        if (!existsSync(file)) { gaps.push('MISSING ' + key); continue; }
        const bytes = readFileSync(file);
        if (bytes.length < 8 || bytes.readUInt32BE(0) !== 0x89504e47) { gaps.push('NOT_PNG ' + key); continue; }
        assets.push({ key, sex, hair: style, hairColor: color, path: `${CONTRACT.runtimeRoot}/${name}`, bytes: bytes.length, sha256: sha(bytes) });
      }
  const indexFile = join(root, 'index.json');
  const index = existsSync(indexFile) ? readFileSync(indexFile) : null;
  if (!index) gaps.push('MISSING index.json');
  const expectedNames = new Set(assets.map(a => a.path.split('/').pop()).concat('index.json'));
  for (const name of existsSync(root) ? readdirSync(root) : [])
    if (!expectedNames.has(name) && statSync(join(root, name)).isFile()) gaps.push('UNEXPECTED ' + name);
  const manifest = { schema: 'private-release-asset-manifest-v1', contract: CONTRACT, expectedCount: EXPECTED_COUNT,
    count: assets.length, totalBytes: assets.reduce((n, a) => n + a.bytes, 0),
    index: index ? { path: `${CONTRACT.runtimeRoot}/index.json`, bytes: index.length, sha256: sha(index) } : null,
    fallbackPolicy: 'Only hairColor 0 may fall back to the legacy default-colour paperdoll of the same style; any other missing colour shows no hair image and never a different style or colour.',
    assets };
  const setDigest = sha(Buffer.from(assets.map(a => a.key + ' ' + a.sha256).join('\n')));
  return { manifest: { ...manifest, assetSetSha256: setDigest }, gaps };
}

if (import.meta.url === 'file:///' + resolve(process.argv[1]).replace(/\\/g, '/')) {
  const arg = n => { const i = process.argv.indexOf(n); return i > 0 ? process.argv[i + 1] : null; };
  const root = arg('--root'), out = arg('--write');
  if (!root) throw new Error('--root is required');
  const { manifest, gaps } = buildManifest(resolve(root));
  const text = JSON.stringify(manifest, null, 2) + '\n';
  if (out && !gaps.length) writeFileSync(out, text);
  console.log(`HAIR_PRIVATE_ASSETS count=${manifest.count}/${EXPECTED_COUNT} gaps=${gaps.length} set=${manifest.assetSetSha256} manifestSha256=${sha(Buffer.from(text))}`);
  for (const gap of gaps.slice(0, 20)) console.log('GAP ' + gap);
  if (gaps.length || manifest.count !== EXPECTED_COUNT) process.exitCode = 1;
}

