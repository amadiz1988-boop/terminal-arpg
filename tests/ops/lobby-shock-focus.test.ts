import assert from 'node:assert/strict';
import {it} from 'vitest';
import layout from '../../ops/ro-stack/dashboard/lobby-showcase-layout.json';
import oracle from '../fixtures/lobby-face-measurements.json';
import inventory from '../../docs/project-control/world-tree-auction-v1-private-assets.json';
import {assertPortraitFace} from '../fixtures/lobby-face-framing.mjs';

it('delivered MP4 oracle covers every layout NPC in both segments without duplicates', () => {
  const expected = Object.keys(layout.npcs).flatMap(id => ['idle', 'shock'].map(segment => `${id}/${segment}`)).sort();
  const actual = oracle.samples.map(sample => `${sample.id}/${sample.segment}`).sort();
  assert.deepEqual(actual, expected);
  for (const sample of oracle.samples) {
    assert.match(sample.sha256, /^[a-f0-9]{64}$/);
    assert.equal(inventory.files.find(row => row.path === sample.video)?.sha256, sample.sha256,
      `${sample.id}: remeasure if the delivered MP4 changes`);
    assert.ok(sample.face.every(value => value >= 0 && value <= 1));
    assert.ok(sample.uncertainty > 0 && sample.uncertainty <= 0.03);
    assert.equal(sample.time, sample.frame / sample.fps);
  }
});

it.each(oracle.samples)('$id $segment: measured delivered face remains within portrait width 35%–65%', sample => {
  assertPortraitFace(layout, sample);
});

it('rejects restoring Bishamonten shock x to the old camera pivot 0.719 in memory', () => {
  const sample = oracle.samples.find(row => row.id === 'lg_bishamonten:v1' && row.segment === 'shock');
  assert.ok(sample);
  assertPortraitFace(layout, sample);
  const mutant = structuredClone(layout);
  mutant.npcs['lg_bishamonten:v1'].shock.point[0] = 0.719;
  assert.throws(() => assertPortraitFace(mutant, sample), /lg_bishamonten:v1 shock.*outside/);
});
