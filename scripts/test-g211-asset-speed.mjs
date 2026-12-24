// G8L-211 asset-speed (12/06): the pre-compressed .br variants (scripts/lib/precompress.mjs, scripts/precompress-static.mjs), their route for
// the static client trees (static-content.mjs servePrecompressedStatic, wired in dashboard.mjs before serveFile), the cache policy of hash-named
// client files and pet animations (staticCacheControl / serveStaticContent), and the one explore map list (scripts/lib/explore-maps.mjs).
import assert from 'node:assert/strict';
import test from 'node:test';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import fs from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { brotliCompressSync, brotliDecompressSync } from 'node:zlib';
import { serveStaticContent, servePrecompressedStatic, staticCacheControl } from '../ops/ro-stack/dashboard/static-content.mjs';
import { brotliVariant, keepBrotli, KEEP_RATIO } from './lib/precompress.mjs';
import { precompressTree } from './precompress-static.mjs';
import { exploreReachableMaps } from './lib/explore-maps.mjs';
import { minimapPng } from './lib/minimap-png.mjs';
import sharp from 'sharp';

const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');
const IMMUTABLE = 'public, max-age=31536000, immutable';
function temp(t) {
  const root = mkdtempSync(join(tmpdir(), 'g211-asset-speed-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const put = (rel, bytes) => { mkdirSync(dirname(join(root, rel)), { recursive: true }); writeFileSync(join(root, rel), bytes); return bytes; };
  return { root, put };
}
function response() {
  return { writeHead(status, headers) { this.status = status; this.headers = headers; }, end(body) { this.body = body; this.ended = true; } };
}

test('a hash-named client file is immutable for a year; other client files, pets and the rest keep their policy', () => {
  const hex16 = '6ce939612d44d09a', hex64 = 'a'.repeat(64);
  // [path, policy] — the rule: /ro/client/ + name.<16 hex>.ext, or rbl obj/<64 hex>.bin(.br)
  for (const [path, policy] of [
    [`/ro/client/items/card-art/27014.${hex16}.webp`, IMMUTABLE],
    [`/ro/client/town-service/bs_refine_1.${hex16}.wav`, IMMUTABLE],
    [`/ro/client/x.${hex16}.png`, IMMUTABLE],
    [`/ro/client/rbl/obj/${hex64}.bin`, IMMUTABLE],
    [`/ro/client/rbl/obj/${hex64}.bin.br`, IMMUTABLE],
    ['/ro/client/items/ALTAIR_ARES.png', 'public, max-age=3600'],
    [`/ro/client/items/a.${hex16.slice(1)}.png`, 'public, max-age=3600'], // 15 hex
    [`/ro/client/items/a.${hex16.toUpperCase()}.png`, 'public, max-age=3600'],
    [`/ro/client/items/a.${hex16}`, 'public, max-age=3600'], // no extension after the hash
    [`/ro/client/rbl/obj/${hex64.slice(1)}.bin`, 'public, max-age=3600'],
    [`/ro/client/rbl/obj/${hex64}.bin.gz`, 'public, max-age=3600'],
    ['/ro/client/rbl/data/prontera.gnd', 'public, max-age=3600'], // a name, not content: rbl-client-static.mjs answers it (a day + ETag)
    ['/ro/client/fx/sprite/a.spr', 'public, max-age=3600'],
    [`/ro/maps/a.${hex16}.png`, 'no-store'], // maps stay as they were
    [`/assets/ui-themes/test/bgm.${'0'.repeat(16)}.mp3`, 'public, max-age=86400'], // outside /ro/client/: verified media decides
    [`/other/a.${hex16}.png`, 'no-store'],
    [`/x/ro/client/a.${hex16}.png`, 'no-store'], // only a path that starts at /ro/client/
    ['/assets/pets/terasoid/idle.webp', 'public, max-age=86400'],
    ['/assets/pets/terasoid/manifest.json', 'no-store'],
    ['/assets/petsx/idle.webp', 'no-store'],
  ]) assert.equal(staticCacheControl(path), policy, path);
});

test('a pet animation is revalidated by its ETag (304 when unchanged, 200 with a new tag when changed)', () => {
  const serve = (path, headers = {}, body = Buffer.from('webp-bytes'), method = 'GET') => {
    const out = response();
    serveStaticContent(path, path, body, out, { method, headers }, { '.webp': 'image/webp' }, {});
    return out;
  };
  const first = serve('/assets/pets/terasoid/idle.webp');
  assert.equal(first.status, 200); assert.equal(first.headers['cache-control'], 'public, max-age=86400');
  assert.match(first.headers.etag, /^W\/"[0-9a-f]{64}"$/);
  assert.equal(serve('/assets/pets/terasoid/idle.webp', { 'if-none-match': first.headers.etag }).status, 304);
  assert.equal(serve('/assets/pets/terasoid/idle.webp', { 'if-none-match': first.headers.etag }, undefined, 'HEAD').status, 304);
  const changed = serve('/assets/pets/terasoid/idle.webp', { 'if-none-match': first.headers.etag }, Buffer.from('other'));
  assert.equal(changed.status, 200); assert.notEqual(changed.headers.etag, first.headers.etag);
  assert.equal(serve('/ro/client/items/a.png').headers.etag, undefined, 'other images: no ETag, as before');
});

test('a client file with a deployed .br is offered br, identity otherwise, always with Vary; no .br leaves it to serveFile', async (t) => {
  const { root: base, put: putBase } = temp(t), root = join(base, 'public'), put = (rel, bytes) => putBase(`public/${rel}`, bytes);
  const spr = put('ro/client/fx/sprite/%ec%9d%b4/a.spr', Buffer.from('SP'.repeat(400)));
  const packed = put('ro/client/fx/sprite/%ec%9d%b4/a.spr.br', brotliCompressSync(spr));
  const bmp = put('ro/client/minimaps/m.bmp', Buffer.from('BM'.repeat(300)));
  put('ro/client/minimaps/m.bmp.br', brotliCompressSync(bmp));
  const wav = put('ro/client/sfx/a.wav', Buffer.from('RIFF'.repeat(100)));
  put('ro/client/sfx/a.wav.br', brotliCompressSync(wav));
  put('ro/client/fx/sprite/plain.act', Buffer.from('AC'.repeat(100)));
  put('ro/client/items/i.png', Buffer.from('PNG'));
  put('ro/client/items/i.png.br', Buffer.from('never sent'));
  put('ro/client/items/a.spr.png', Buffer.from('PNG')); put('ro/client/items/a.spr.png.br', Buffer.from('never sent'));
  put('ro/maps/a.spr', spr); put('ro/maps/a.spr.br', packed); put('assets/a.spr', spr); put('assets/a.spr.br', packed);
  const ask = async (path, headers = {}, method = 'GET') => {
    const out = response();
    out.result = await servePrecompressedStatic(path, root, out, { method, headers }, { 'x-frame-options': 'DENY' });
    return out;
  };
  // [path, accept-encoding, content-encoding, body, content-type]
  for (const [path, encoding, coded, body, type] of [
    ['/ro/client/fx/sprite/%ec%9d%b4/a.spr', 'gzip, deflate, br', 'br', packed, 'application/octet-stream'],
    ['/ro/client/fx/sprite/%ec%9d%b4/a.spr', 'br;q=0', undefined, spr, 'application/octet-stream'],
    ['/ro/client/fx/sprite/%ec%9d%b4/a.spr', 'gzip', undefined, spr, 'application/octet-stream'],
    ['/ro/client/fx/sprite/%ec%9d%b4/a.spr', undefined, undefined, spr, 'application/octet-stream'],
    ['/ro/client/fx/sprite/%ec%9d%b4/a.spr', 'identity;q=0', undefined, spr, 'application/octet-stream'], // nothing acceptable: the bytes, as serveFile
    ['/ro/client/minimaps/m.bmp', 'br', 'br', brotliCompressSync(bmp), 'image/bmp'],
    ['/ro/client/sfx/a.wav', 'br', 'br', brotliCompressSync(wav), 'audio/wav'],
  ]) {
    const out = await ask(path, encoding === undefined ? {} : { 'accept-encoding': encoding }), label = `${path} ${encoding}`;
    assert.equal(out.result, true, label); assert.equal(out.status, 200, label);
    assert.equal(out.headers['content-encoding'], coded, label);
    assert.equal(out.headers.vary, 'Accept-Encoding', label);
    assert.equal(out.headers['content-type'], type, label);
    assert.equal(out.headers['content-length'], body.length, label);
    assert.equal(out.headers['cache-control'], 'public, max-age=3600', label);
    assert.equal(out.headers['x-frame-options'], 'DENY', label);
    assert.deepEqual(out.body, body, label);
    assert.equal(brotliDecompressSync(coded ? out.body : brotliCompressSync(out.body)).equals(path.endsWith('.bmp') ? bmp : path.endsWith('.wav') ? wav : spr), true, label);
  }
  const head = await ask('/ro/client/fx/sprite/%ec%9d%b4/a.spr', { 'accept-encoding': 'br' }, 'HEAD');
  assert.equal(head.result, true); assert.equal(head.body, undefined); assert.equal(head.headers['content-length'], packed.length);
  // null: serveFile answers as before
  for (const [path, method] of [
    ['/ro/client/fx/sprite/plain.act', 'GET'], // no .br deployed
    ['/ro/client/fx/sprite/none.spr', 'GET'], // no file at all
    ['/ro/client/items/i.png', 'GET'], // not a pre-compressed format (its .br is never offered)
    ['/ro/client/items/a.spr.png', 'GET'], // the format is the name's last extension
    ['/ro/client/fx/sprite/%ec%9d%b4/a.spr', 'POST'],
    ['/ro/maps/a.spr', 'GET'], ['/assets/a.spr', 'GET'],
    ['/ro/client/../../outside.spr', 'GET'],
  ]) for (const encoding of ['br', 'identity']) assert.equal((await ask(path, { 'accept-encoding': encoding }, method)).result, null, `${method} ${path} ${encoding}`);
  // A path that leaves publicRoot is never read, even when a file with a .br is there.
  put('../outside.spr', spr); put('../outside.spr.br', packed);
  assert.equal((await ask('/ro/client/../../../outside.spr', { 'accept-encoding': 'br' })).result, null);
  // A .br without its original: an identity client gets nothing from this route (serveFile's 404), a br client still the .br.
  put('ro/client/fx/orphan.spr.br', brotliCompressSync(spr));
  assert.equal((await ask('/ro/client/fx/orphan.spr', {})).result, null);
});

test('dashboard routes the pre-compressed variants after the appearance, rbl and emblem routes and before serveFile', () => {
  const source = readFileSync(new URL('../ops/ro-stack/dashboard.mjs', import.meta.url), 'utf8');
  const line = source.split('\n').find(text => text.includes('await serveAppearanceStatic(url.pathname'));
  assert.match(line, /serveAppearanceStatic\(.*\?\? \(await serveRblClient\(.*\?\? \(await serveGuildEmblem\(.*\?\? \(await servePrecompressedStatic\(url\.pathname, publicRoot, response, request, securityHeaders\)\);$/);
  assert.match(source, /import \{serveStaticContent, servePrecompressedStatic, staticCacheControl\} from '\.\/dashboard\/static-content\.mjs';/);
});

test('a .br is kept only under 90% of the file: compressible formats keep one, a file that does not shrink a tenth has none', () => {
  assert.equal(KEEP_RATIO, 0.9);
  for (const [raw, packed, kept] of [[100, 89, true], [100, 90, false], [100, 91, false], [10, 8, true], [0, 0, false]]) {
    assert.equal(keepBrotli(Buffer.alloc(raw), Buffer.alloc(packed)), kept, `${packed}/${raw}`);
  }
  const text = Buffer.from('GRF map bytes '.repeat(500));
  assert.deepEqual(brotliDecompressSync(brotliVariant(text)), text);
  const noise = createHash('sha512').update('x').digest(); // 64 random-looking bytes do not shrink
  assert.equal(brotliVariant(Buffer.concat(Array.from({ length: 64 }, (_, i) => createHash('sha512').update(String(i)).digest()))), null);
  assert.equal(brotliVariant(noise), null);
});

test('precompress-static writes each wanted .br once, only new files, checks rbl objects against their name', (t) => {
  const { root, put } = temp(t);
  const gnd = Buffer.from('GRGN'.repeat(2000)), jpg = Buffer.from(createHash('sha512').update('j').digest());
  const obj = sha256(gnd);
  put(`rbl/obj/${obj}.bin`, gnd);
  put(`rbl/obj/${sha256(jpg)}.bin`, jpg); // does not shrink: no .br
  const had = put(`rbl/obj/${sha256(Buffer.from('had'.repeat(99)))}.bin`, Buffer.from('had'.repeat(99)));
  put(`rbl/obj/${sha256(had)}.bin.br`, Buffer.from('existing, left alone'));
  put(`rbl/obj/${'b'.repeat(64)}.bin`, Buffer.from('not my sha'.repeat(50)));
  put('rbl/index.json', Buffer.from('{"files":{}}'.repeat(50)));
  put('fx/a.spr', Buffer.from('SP'.repeat(500)));
  put('fx/a.png', Buffer.from('PNG'.repeat(500)));
  const tree = join(root, 'rbl');
  const dry = precompressTree({ tree });
  assert.deepEqual({ ...dry, problems: dry.problems.length }, { scanned: 4, present: 1, kept: 1, small: 1, wrote: 0, bytes: gnd.length, packedBytes: dry.packedBytes, problems: 1 });
  assert.match(dry.problems[0], /^SHA_MISMATCH obj[\\/]b{64}\.bin$/);
  assert.equal(existsSync(join(tree, 'obj', `${obj}.bin.br`)), false, 'a dry run writes nothing');
  const out = join(root, 'stage');
  const wrote = precompressTree({ tree, out, write: true });
  assert.equal(wrote.wrote, 1);
  assert.deepEqual(brotliDecompressSync(readFileSync(join(out, 'obj', `${obj}.bin.br`))), gnd);
  assert.equal(readFileSync(join(tree, 'obj', `${sha256(had)}.bin.br`), 'utf8'), 'existing, left alone');
  writeFileSync(join(out, 'obj', `${obj}.bin.br`), 'placed by hand');
  const again = precompressTree({ tree, out, write: true });
  assert.deepEqual([again.wrote, again.present, again.kept], [0, 2, 0], 'a second run finds the stage copy and writes nothing');
  assert.equal(readFileSync(join(out, 'obj', `${obj}.bin.br`), 'utf8'), 'placed by hand', 'never replaces a file');
  const fx = precompressTree({ tree: join(root, 'fx'), write: true });
  assert.deepEqual([fx.scanned, fx.wrote], [1, 1], 'only the formats the route offers');
  assert.equal(existsSync(join(root, 'fx', 'a.png.br')), false);
  // Any write failure other than "already there" stops the run (a full disk is not a file that exists).
  put('fx2/b.spr', Buffer.from('SP'.repeat(500)));
  const write = fs.writeFileSync;
  fs.writeFileSync = (path, ...rest) => { if (String(path).endsWith('.br')) throw Object.assign(Error('disk full'), { code: 'ENOSPC' }); return write(path, ...rest); };
  syncBuiltinESMExports();
  try { assert.throws(() => precompressTree({ tree: join(root, 'fx2'), write: true }), /disk full/); }
  finally { fs.writeFileSync = write; syncBuiltinESMExports(); }
});

test('explore maps: every town, the monster-free maps their warps reach (and on), monster-free interiors; never a monster map or an unloaded one', () => {
  const row = (id, category, hasMonsterSpawn, configuredForLoad = true) => ({ id, category, hasMonsterSpawn, configuredForLoad });
  const records = [
    row('town_a', 'TOWN', false), row('town_b', 'TOWN', true), row('a_in', 'OTHER_KNOWN', false), row('a_in2', 'SERVICE_ONLY', false),
    row('field', 'NORMAL_FIELD', true), row('behind_field', 'OTHER_KNOWN', false), row('lone_in', 'INTERIOR', false),
    row('mob_in', 'INTERIOR', true), row('off', 'OTHER_KNOWN', false, false), row('off_town', 'TOWN', false, false), row('b_in', 'OTHER_KNOWN', false),
  ];
  const graph = new Map(Object.entries({
    town_a: [{ to: 'a_in' }, { to: 'field' }, { to: 'off' }, { to: 'unknown' }],
    a_in: [{ to: 'a_in2' }, { to: 'town_a' }],
    field: [{ to: 'behind_field' }],
    town_b: [{ to: 'b_in' }],
  }));
  assert.deepEqual(exploreReachableMaps({ records, graph }), ['a_in', 'a_in2', 'b_in', 'lone_in', 'town_a', 'town_b']);
  assert.deepEqual(exploreReachableMaps({ records: [], graph }), []);
});

// A 24-bit bottom-up BMP of pixels [[r, g, b], ...] in rows top to bottom.
function bmp24(rows) {
  const height = rows.length, width = rows[0].length, stride = Math.ceil(width * 3 / 4) * 4, size = 54 + stride * height;
  const out = Buffer.alloc(size);
  out.write('BM', 0); out.writeUInt32LE(size, 2); out.writeUInt32LE(54, 10); out.writeUInt32LE(40, 14);
  out.writeInt32LE(width, 18); out.writeInt32LE(height, 22); out.writeUInt16LE(1, 26); out.writeUInt16LE(24, 28); out.writeUInt32LE(stride * height, 34);
  rows.forEach((row, y) => row.forEach(([r, g, b], x) => { const at = 54 + (height - 1 - y) * stride + x * 3; out[at] = b; out[at + 1] = g; out[at + 2] = r; }));
  return out;
}

test('minimap PNG: Legacy magenta key (r > 230, g < 20, b > 230 -> 0,0,0,0), every other pixel exact; the bytes must be the manifest row', async () => {
  const pixels = [[[255, 0, 255], [231, 19, 231], [230, 0, 255]], [[255, 20, 255], [255, 0, 230], [10, 20, 30]]];
  const bmp = bmp24(pixels);
  const out = await minimapPng(bmp, { sha256: sha256(bmp), path: 'data/texture/x/map/t.bmp' });
  assert.deepEqual([out.width, out.height, out.sourceHash, out.outputHash], [3, 2, sha256(bmp), sha256(out.png)]);
  const { data } = await sharp(out.png).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  assert.deepEqual([...data], [0, 0, 0, 0, 0, 0, 0, 0, 230, 0, 255, 255, 255, 20, 255, 255, 255, 0, 230, 255, 10, 20, 30, 255]);
  await assert.rejects(minimapPng(bmp, { sha256: '0'.repeat(64), path: 'changed.bmp' }), /client file differs from its manifest row: changed\.bmp/);
});
