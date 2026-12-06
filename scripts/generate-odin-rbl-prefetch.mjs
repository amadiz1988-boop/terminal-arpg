#!/usr/bin/env node
// G8L-211 odin-smooth (R2c): one list per map of the files Legacy asks for when it enters that map, with their sizes, for the opening preload
// (ops/ro-stack/dashboard/opening-preload.mjs): <tree>/prefetch/<map>.json = { schema, map, bytes, files: [[path, bytes], ...] }.
// path is the request path under /ro/client/rbl/ exactly as Legacy's FileManager.getHTTP builds it (Core/FileManager.js:246-250: '\' -> '/', each
// segment through encodeURIComponent), in Legacy's own spelling of the name: the browser's HTTP cache is keyed by that URL, so the preload must ask
// for the very same one. Which files: scripts/lib/odin-rbl-closure.mjs mapReferences (the closure the tree itself was built from) without the models and their
// textures (prefetchList below). Read from a deployed tree (index.json + obj/), so it needs no RO client.
//   node scripts/generate-odin-rbl-prefetch.mjs <tree: .../public/ro/client/rbl> [--map <name>]... [--out <dir>] [--write]
// Without --write nothing is written (the summary only). New files only: nothing in the tree is changed. Deploy: the lists go up with or after
// obj/ and index.json, before the Web version that reads them (a missing list only means that map is not fetched ahead).
import { mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { rblKey, rblKeyOfPath } from '../ops/ro-stack/dashboard/rbl-client-static.mjs';
import { mapReferences } from './lib/odin-rbl-closure.mjs';

const RBL = '/ro/client/rbl/';
export const PREFETCH_SCHEMA = 'odin-rbl-prefetch/2'; // /2: the first-frame part only (R5); the page reads no other
const legacyName = name => String(name).replaceAll('\\', '/'); // FileManager.js:247
export const requestPath = name => legacyName(name).replace(/[^/]+/g, part => encodeURIComponent(part)); // FileManager.js:248-250

// { map, bytes, files } of one map, or null when the tree does not hold its three map files.
// R5 (12/06, R82 regression: the whole closure, 472 files / 25 MB for payon, ran beside Legacy's own requests): only the part Legacy asks for one
// file after another before anything else - rsw, gat, gnd (Loaders/MapLoader.js:164-198, each waits for the one before) - and the ground and water
// textures it asks for next (:233-266). Models and their textures (:280-330) are left to Legacy's own loader (6 at a time, :37).
const isModel = name => name.toLowerCase().startsWith('data/model/');
export function prefetchList({ map, files, aliases = {}, read, size, refs = mapReferences }) {
  const has = name => Object.hasOwn(files, rblKey(name));
  let names;
  try { ({ names } = refs(map, name => (!isModel(name) && has(name) ? read(files[rblKey(name)]) : null), aliases, legacyName)); } catch { return null; }
  const rows = [];
  for (const name of names.filter(name => !isModel(name))) {
    if (!has(name)) continue; // not in the tree: Legacy's request would be a 404, there is nothing to fetch ahead
    const path = requestPath(name);
    if (rblKeyOfPath(RBL + path) !== rblKey(name)) throw new Error(`${map}: ${name} does not come back from its request path`);
    rows.push([path, size(files[rblKey(name)])]);
  }
  return { schema: PREFETCH_SCHEMA, map, bytes: rows.reduce((sum, [, bytes]) => sum + bytes, 0), files: rows };
}

if (process.argv[1] && import.meta.filename === process.argv[1]) {
  const args = process.argv.slice(2), tree = args.find(arg => !arg.startsWith('--') && args[args.indexOf(arg) - 1] !== '--map' && args[args.indexOf(arg) - 1] !== '--out');
  if (!tree) { console.error('usage: generate-odin-rbl-prefetch.mjs <tree> [--map <name>]... [--out <dir>] [--write]'); process.exit(2); }
  const only = args.flatMap((arg, i) => (arg === '--map' ? [args[i + 1]] : [])), out = args.includes('--out') ? args[args.indexOf('--out') + 1] : join(tree, 'prefetch');
  const index = JSON.parse(readFileSync(join(tree, 'index.json'), 'utf8'));
  const aliases = JSON.parse(readFileSync(join(tree, 'scope.json'), 'utf8')).mapAlias ?? {};
  const object = sha => join(tree, 'obj', `${sha}.bin`);
  let written = 0, skipped = 0, total = 0, largest = 0;
  if (args.includes('--write')) mkdirSync(out, { recursive: true });
  for (const map of only.length ? only : index.scope.maps) {
    const list = prefetchList({ map, files: index.files, aliases, read: sha => readFileSync(object(sha)), size: sha => statSync(object(sha)).size });
    if (!list) { skipped++; continue; }
    total += list.bytes; largest = Math.max(largest, list.bytes);
    if (args.includes('--write')) writeFileSync(join(out, `${map}.json`), JSON.stringify(list));
    written++;
  }
  console.log(JSON.stringify({ maps: written, skipped, totalBytes: total, largestBytes: largest, out: args.includes('--write') ? out : null }));
}
