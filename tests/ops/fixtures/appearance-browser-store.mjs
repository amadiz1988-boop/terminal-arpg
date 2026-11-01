import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { brotliDecompressSync } from 'node:zlib';
import { buildAppearance, sha256 } from '../../../scripts/lib/ro-appearance-pack.mjs';
import { fixture } from '../../../scripts/lib/ro-appearance-contract-case.mjs';

export function store(options = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'appearance-browser-')), data = options.data ?? fixture();
  const palette = Buffer.from(data.spr.subarray(-1024)); palette[4] = 199;
  const assets = options.assets ?? [
    ...[0, 1].map(color => ({ kind: 'hair', id: 1, sex: 'male', color, ...data, ...(color ? { palette } : {}) })),
    { kind: 'body', id: 'novice', job: 'novice', sex: 'male', ...data },
    { kind: 'head', id: 1, sex: 'male', ...data },
    { kind: 'robe', id: 1, job: 'novice', sex: 'male', act: data.act, sharedSpr: data.spr },
  ];
  const built = buildAppearance({ out: dir, assets, client: sha256('browser contract fixture'), hairMap: options.hairMap ?? { M: { 2: 1 }, F: { 2: 4 } } });
  const rootUrl = `https://assets.example/appearance/${built.rootRel}`, calls = [];
  const fetch = async (url, options) => {
    const rel = new URL(url).pathname.split('/appearance/')[1]; calls.push(rel);
    if (options?.signal?.aborted) throw new Error('aborted');
    const encoded = readFileSync(join(dir, `${rel}.br`)), bytes = brotliDecompressSync(encoded);
    // Browser fetch has already decoded Brotli; Content-Length is still encoded bytes.
    return new Response(bytes, { headers: { 'content-length': String(encoded.length), 'content-encoding': 'br' } });
  };
  return { dir, data, built, rootUrl, fetch, calls, cleanup: () => rmSync(dir, { recursive: true, force: true }) };
}
export const need = (kind = 'hair', color = 0, group = 'stand') => ({ kind, id: kind === 'body' ? 'novice' : 1, sex: 'male', ...(kind === 'robe' ? { job: 'novice' } : {}), color, group, dir: 0 });
