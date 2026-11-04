// The lobby list thumbnails (scripts/gen-lobby-thumbs.mjs): derived from every showcase poster, registered in the private record, and the generator's --check stays idempotent.
// Reads the admitted private tree (G8L_AUCTION_ASSET_ROOT, else the ROIMG copy); no browser.
import assert from 'node:assert/strict';
import {cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {it} from 'vitest';
import {MANIFESTS, MAX_BYTES, check, posters, thumbPath} from '../../scripts/gen-lobby-thumbs.mjs';
const root = (await import('../../scripts/lib/auction-asset-root.mjs')).resolveAuctionAssetRoot();
const layout = JSON.parse(readFileSync(new URL('../../ops/ro-stack/dashboard/lobby-showcase-layout.json', import.meta.url), 'utf8'));
const record = JSON.parse(readFileSync(new URL('../../docs/project-control/world-tree-auction-v1-private-assets.json', import.meta.url), 'utf8')) as {files: {path: string, bytes: number, sha256: string}[]};
const shows = posters(root);

it('every showcase poster (44 guardians, 3 beauty, 1 Dracolina) has a thumbnail in the layout and in the record, and the posters themselves stay', () => {
  assert.equal(shows.length, 48);
  for (const show of shows) {
    assert.equal(layout.thumbs[show.id], thumbPath(show.id), show.id);
    assert.ok(record.files.some(row => row.path === show.thumb), show.id + ' is in the record');
    assert.ok(record.files.some(row => row.path === show.poster), show.id + ' poster stays in the record');
  }
  assert.deepEqual(Object.keys(layout.thumbs).sort((a, b) => a.localeCompare(b)), shows.map(show => show.id).sort((a, b) => a.localeCompare(b)), 'no thumbnail entry without a poster');
  assert.equal(record.files.filter(row => row.path.startsWith('npcs/thumbs/')).length, 48);
});

it('each thumbnail decodes as an 88x56 WebP within the byte limit', async () => {
  const {default: sharp} = await import('sharp') as {default: (input: Buffer) => {metadata(): Promise<{format?: string; width?: number; height?: number}>; stats(): Promise<{channels: unknown[]}>}}; // sharp ships no types here (a transitive dependency)
  for (const show of shows) {
    const bytes = readFileSync(join(root, show.thumb));
    assert.ok(bytes.length > 0 && bytes.length <= MAX_BYTES, `${show.thumb} ${bytes.length}`);
    const meta = await sharp(bytes).metadata();
    assert.deepEqual([meta.format, meta.width, meta.height], ['webp', 88, 56], show.thumb);
    assert.ok((await sharp(bytes).stats()).channels.length > 0, show.thumb + ' decodes');
  }
  assert.equal(MAX_BYTES, 8192);
});

it('--check is idempotent: the committed layout, record, pins and files equal what the generator derives', async () => {
  assert.deepEqual(await check(root), []);
});

it('--check names a deleted thumbnail and a tampered thumbnail', async () => {
  const temp = mkdtempSync(join(tmpdir(), 'lobby-thumbs-'));
  try {
    for (const file of MANIFESTS) cpSync(join(root, file), join(temp, file));
    cpSync(join(root, 'npcs/thumbs'), join(temp, 'npcs/thumbs'), {recursive: true});
    assert.deepEqual(await check(temp, {regen: false}), []);
    rmSync(join(temp, 'npcs/thumbs/gilgamesh-v1.webp'));
    writeFileSync(join(temp, 'npcs/thumbs/isis-v1.webp'), 'changed');
    const problems = await check(temp, {regen: false});
    assert.ok(problems.some(problem => /missing file npcs\/thumbs\/gilgamesh-v1\.webp/.test(problem)), problems.join('\n'));
    assert.ok(problems.some(problem => /isis-v1\.webp differs/.test(problem)), problems.join('\n'));
  } finally { rmSync(temp, {recursive: true, force: true}); }
});
