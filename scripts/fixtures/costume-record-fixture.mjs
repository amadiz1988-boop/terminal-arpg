// G8L-211 W-ASSET (W10) fixture: a tiny synthetic costume output tree in the
// shape scripts/build-ro-costume-paperdoll.mjs writes (index.json, hashed view
// json, hashed PNG), plus the matching build report. PNGs are a PNG signature
// followed by unique bytes; the record tool only checks the signature.
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const repo = fileURLToPath(new URL('../../', import.meta.url));
const URL_ROOT = '/ro/client/costume/';
const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const sha = (bytes) => createHash('sha256').update(bytes).digest('hex');
const json = (value) => Buffer.from(JSON.stringify(value, null, 1) + '\n');

export const clientArchives = () =>
  JSON.parse(readFileSync(join(repo, 'public', 'ro', 'client', 'manifest.json'), 'utf8')).archives
    .map(({ name, sha256 }) => ({ name, sha256, matchesManifest: true }));

// spec: { head: [view...], robe: [view...], jobs: ['novice'], salt: { '<kind>:<view>': 'x' } }
// Returns { files: Map(rel -> bytes), index, report }.
export function writeGeneration(root, spec) {
  const jobs = spec.jobs ?? ['novice'];
  const salt = (kind, view) => spec.salt?.[`${kind}:${view}`] ?? '0';
  const files = new Map();
  const put = (dir, stem, ext, bytes) => {
    const rel = `${dir}/${stem}.${sha(bytes).slice(0, 16)}.${ext}`;
    files.set(rel, bytes);
    return rel;
  };
  const png = (label) => Buffer.concat([PNG_SIGNATURE, Buffer.from(`fixture ${label}`)]);
  const index = { schema: 'ro-costume-index-v1', assetSetSha256: null, head: {}, robe: {} };
  for (const view of spec.head ?? []) {
    const out = { schema: 'ro-costume-head-view-v1', view };
    for (const sex of ['male', 'female']) {
      const src = URL_ROOT + put('head', `${view}-${sex}-front-stand`, 'png', png(`head ${view} ${sex} ${salt('head', view)}`));
      out[sex] = { stand: { src, frontSrc: src } };
    }
    index.head[String(view)] = put('head', String(view), 'json', json(out));
  }
  for (const view of spec.robe ?? []) {
    index.robe[String(view)] = {};
    for (const job of jobs) for (const sex of ['male', 'female']) {
      const src = URL_ROOT + put('robe', `${view}-${job}-${sex}-stand`, 'png', png(`robe ${view} ${job} ${sex} ${salt('robe', view)}`));
      const out = { schema: 'ro-costume-robe-view-v1', view, job, sex, topLayer: false, stand: { src } };
      index.robe[String(view)][`${job}-${sex}`] = put('robe', `${view}-${job}-${sex}`, 'json', json(out));
    }
  }
  const lines = [...files].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)).map(([rel, bytes]) => `${rel} ${sha(bytes)}`);
  index.assetSetSha256 = sha(Buffer.from(lines.join('\n')));
  const indexBytes = json(index);
  for (const [rel, bytes] of files) {
    const file = join(root, ...rel.split('/'));
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, bytes);
  }
  mkdirSync(root, { recursive: true });
  writeFileSync(join(root, 'index.json'), indexBytes);
  const report = {
    schema: 'ro-costume-build-report-v1', generator: 'ro-costume-paperdoll-v1', client: clientArchives(),
    source: { tables: { 'accname.lub': '0'.repeat(64) }, overridesSha256: '1'.repeat(64), viewListSha256: '2'.repeat(64),
      selection: { head: [...(spec.head ?? []), ...(spec.unavailableHead ?? [])], robe: spec.robe ?? [] }, jobs },
    missing: (spec.unavailableHead ?? []).map((view) => ({ kind: 'head', view, key: '-', reason: 'NO_TABLE_NAME' })),
    index: { assetSetSha256: index.assetSetSha256, sha256: sha(indexBytes) },
  };
  return { files, index, indexBytes, report };
}

export function writeReport(file, report) {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, JSON.stringify(report, null, 2) + '\n');
  return file;
}
