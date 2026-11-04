// G8L-211 gacha Ebisu chest-fix (-r2), needs the private gacha bytes (never in public Git):
//   GACHA_PRIVATE_ASSET_ROOT=<dir containing gods/manifest.json, gods/manifest-r2.json, gods/films/> node --test scripts/test-g211-gacha-ebisu-r2-private.mjs
// manifest-r2.json differs from manifest.json only in ebisu video/poster/frames.idle (all pointing at -r2 files),
// and the r2 film/poster/manifest bytes equal the Git record.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { test } from 'node:test';

const root = process.env.GACHA_PRIVATE_ASSET_ROOT;
assert.ok(root, 'GACHA_PRIVATE_ASSET_ROOT is required');
const rd = (p) => fs.readFileSync(path.join(root, 'gods', p));
const record = new Map(JSON.parse(fs.readFileSync(new URL('../docs/project-control/world-tree-gacha-v1-private-assets.json', import.meta.url), 'utf8')).files.map((f) => [f.path, f]));

export function checkEbisu(oldText, newText) {
  const o = JSON.parse(oldText), n = JSON.parse(newText);
  const eo = o.machines.find((m) => m.id === 'ebisu'), en = n.machines.find((m) => m.id === 'ebisu');
  assert.equal(en.video, 'films/god-5-ebisu-r2.mp4');
  assert.equal(en.poster, 'films/god-5-ebisu-poster-r2.jpg');
  assert.equal(en.frames.idle, 'frames/ebisu-idle-r2.png');
  const strip = (m) => ({ ...m, video: 0, poster: 0, frames: { ...m.frames, idle: 0 } });
  assert.deepEqual(strip(en), strip(eo));
  n.machines = n.machines.filter((m) => m.id !== 'ebisu'); o.machines = o.machines.filter((m) => m.id !== 'ebisu');
  assert.deepEqual(n, o);
}

test('manifest-r2.json changes only the three ebisu strings', () => checkEbisu(rd('manifest.json').toString('utf8'), rd('manifest-r2.json').toString('utf8')));
test('mutation: manifest-r2 pointing at the old film is rejected', () => {
  const t = rd('manifest-r2.json').toString('utf8').replace('god-5-ebisu-r2.mp4', 'god-5-ebisu.mp4');
  assert.throws(() => checkEbisu(rd('manifest.json').toString('utf8'), t));
});
test('mutation: manifest-r2 pointing at the old idle frame is rejected', () => {
  const t = rd('manifest-r2.json').toString('utf8').replace('ebisu-idle-r2.png', 'ebisu-idle.png');
  assert.throws(() => checkEbisu(rd('manifest.json').toString('utf8'), t));
});
test('r2 bytes equal the Git record', () => {
  for (const p of ['films/god-5-ebisu-r2.mp4', 'films/god-5-ebisu-poster-r2.jpg', 'manifest-r2.json']) {
    const bytes = rd(p), row = record.get('gods/' + p);
    assert.equal(bytes.length, row.bytes);
    assert.equal(createHash('sha256').update(bytes).digest('hex'), row.sha256);
  }
});
