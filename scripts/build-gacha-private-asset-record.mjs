import {assertDeployablePath} from '../ops/ro-stack/local-ingest-policy.mjs';
// Builds the tracked hash record for the World Tree gacha private assets.
// Default is a dry run that prints the summary. --execute writes the record; --stage <dir> also copies the
// exact source bytes to a non-Production staging directory for the manifest-driven deployment owner.
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';

const args = process.argv.slice(2), arg = (k) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : null; };
const source = path.resolve(arg('--source') || 'C:/Users/Administrator/Pictures/ROIMG');
const stage = arg('--stage'), execute = args.includes('--execute');
const out = path.resolve('docs/project-control/world-tree-gacha-v1-private-assets.json');
assertDeployablePath(source); if(stage)assertDeployablePath(path.resolve(stage));
if (stage && /ghost-island-production/i.test(path.resolve(stage))) throw Error('PRODUCTION_STAGE_FORBIDDEN');
const roots = { gods: path.join(source, 'gacha-lucky-gods'), exchange: path.join(source, 'hunt-exchange-zerofuku'), hub: path.join(source, 'service-thumbs', 'r2', 'hub') };
const pick = [];
const add = (prefix, dir, rel) => pick.push({ path: prefix + '/' + rel.replaceAll('\\', '/'), file: path.join(dir, rel) });
for (const f of ['manifest.json', 'manifest-r2.json', 'pools.json']) add('gods', roots.gods, f);
for (const f of fs.readdirSync(path.join(roots.gods, 'films'))) if (/^god-\d-[a-z]+(-poster(-r2)?\.jpg|(-r2)?\.mp4)$/.test(f)) add('gods', roots.gods, 'films/' + f);
for (const f of fs.readdirSync(path.join(roots.gods, 'item-icons'))) if (/(\.png|-(72|288)\.webp)$/i.test(f)) add('gods', roots.gods, 'item-icons/' + f);
add('exchange', roots.exchange, 'manifest.json');
for (const f of fs.readdirSync(path.join(roots.exchange, 'films'))) if (/^exchange-.*(-poster\.jpg|\.mp4)$/.test(f)) add('exchange', roots.exchange, 'films/' + f);
for (const f of fs.readdirSync(roots.hub)) if (/^(god|sin)-[1-7]\.webp$/.test(f)) add('hub', roots.hub, f); // World Tree home cards (scripts/gen-service-thumbs.mjs)
const files = pick.sort((a, b) => a.path.localeCompare(b.path)).map(({ path: p, file }) => {
  const bytes = fs.readFileSync(file);
  return { path: p, bytes: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex') };
});
const total = files.reduce((s, f) => s + f.bytes, 0);
const recordJson = { schema: 'world-tree-gacha-private-assets/1', source: 'User-approved private assets (AI-generated films/frames, RO Client icons). Not for public Git.',
  fileCount: files.length, totalBytes: total, files };
console.log(JSON.stringify({ mode: execute ? 'EXECUTE' : 'DRY_RUN', fileCount: files.length, totalBytes: total, out, stage: stage || null }));
if (!execute) process.exit(0);
fs.writeFileSync(out, JSON.stringify(recordJson, null, 1) + '\n');
if (stage) for (const { path: p, file } of pick) {
  const target = path.join(path.resolve(stage), p); fs.mkdirSync(path.dirname(target), { recursive: true }); fs.copyFileSync(file, target);
}
