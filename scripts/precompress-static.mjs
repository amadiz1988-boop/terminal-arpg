// G8L-211 asset-speed: the .br transfer variants of a deployed (or staged) client tree, made once, so the server sends br without compressing
// per request (rbl-client-static.mjs for public/ro/client/rbl, static-content.mjs servePrecompressedStatic for fx / sfx and the other
// static client trees). Needs no RO client: it reads the tree's own files.
//   node scripts/precompress-static.mjs <tree> [--out <dir>] [--write]
// rbl:   <tree> = .../public/ro/client/rbl: every obj/<sha256>.bin (checked against its name first) gets obj/<sha256>.bin.br.
// other: <tree> = .../public/ro/client/fx (or sfx, ...): every file servePrecompressedStatic offers (PRECOMPRESSED_EXT) gets <file>.br.
// A variant is kept only when it is under 90% of the file (scripts/lib/precompress.mjs). Without --write: the summary only. --out (default
// <tree>): where the .br files go, mirrored; new files only (a .br the tree or --out already holds is left as it is), never another file.
// Deploy: place the --out files beside their originals (only new files); the server offers a .br from the moment it is there.
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { brotliDecompressSync } from 'node:zlib';
import { brotliVariant } from './lib/precompress.mjs';
import { PRECOMPRESSED_EXT } from '../ops/ro-stack/dashboard/static-content.mjs';

const OBJECT = /^[0-9a-f]{64}\.bin$/;

function* walk(dir) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) yield* walk(path);
    else if (entry.isFile()) yield path;
  }
}

// Which files of the tree get a variant: the rbl objects (content addressed; their names say nothing of the format), else the static formats.
export const wanted = (rel) => {
  const name = rel.split(/[\\/]/).at(-1);
  return OBJECT.test(name) ? true : !name.endsWith('.br') && PRECOMPRESSED_EXT.test(name);
};

export function precompressTree({ tree, out = tree, write = false, log = () => {} }) {
  const summary = { scanned: 0, present: 0, kept: 0, small: 0, wrote: 0, bytes: 0, packedBytes: 0, problems: [] };
  for (const file of walk(tree)) {
    const rel = relative(tree, file);
    if (!wanted(rel)) continue;
    summary.scanned++;
    if (existsSync(`${file}.br`)) { summary.present++; continue; }
    const bytes = readFileSync(file), name = rel.split(/[\\/]/).at(-1);
    if (OBJECT.test(name) && createHash('sha256').update(bytes).digest('hex') !== name.slice(0, 64)) { summary.problems.push(`SHA_MISMATCH ${rel}`); continue; }
    const packed = brotliVariant(bytes);
    if (!packed) { summary.small++; continue; }
    if (!brotliDecompressSync(packed).equals(bytes)) { summary.problems.push(`ROUNDTRIP ${rel}`); continue; }
    if (write) {
      const target = join(out, `${rel}.br`);
      mkdirSync(dirname(target), { recursive: true });
      try { writeFileSync(target, packed, { flag: 'wx' }); } // never replaces a file: one --out already holds stays as it is
      catch (error) { if (error.code !== 'EEXIST') throw error; summary.present++; continue; }
      if (++summary.wrote % 5000 === 0) log(`wrote ${summary.wrote}`);
    }
    summary.kept++; summary.bytes += bytes.length; summary.packedBytes += packed.length;
  }
  return summary;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const args = process.argv.slice(2), at = args.indexOf('--out');
  const tree = args[0] && !args[0].startsWith('--') ? resolve(args[0]) : null;
  if (!tree || !existsSync(tree) || (at >= 0 && !args[at + 1])) throw new Error('usage: node scripts/precompress-static.mjs <tree> [--out <dir>] [--write]');
  const summary = precompressTree({ tree, out: at >= 0 ? resolve(args[at + 1]) : tree, write: args.includes('--write'), log: console.log });
  console.log(JSON.stringify(summary.problems.length > 20 ? { ...summary, problems: summary.problems.slice(0, 20) } : summary));
  process.exitCode = summary.problems.length ? 1 : 0;
}
