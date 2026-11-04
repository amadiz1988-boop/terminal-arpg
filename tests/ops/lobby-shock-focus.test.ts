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

const corrected = [
  {id: 'lg_bishamonten:v1', segment: 'idle', before: [0.57, 0.19]},
  {id: 'lg_bishamonten:v1', segment: 'shock', before: [0.719, 0.33]},
  {id: 'lg_daikokuten:v1', segment: 'idle', before: [0.66, 0.23]},
  {id: 'lg_daikokuten:v1', segment: 'shock', before: [0.641, 0.356]},
  {id: 'lg_fukurokuju:v1', segment: 'idle', before: [0.62, 0.21]},
  {id: 'lg_fukurokuju:v1', segment: 'shock', before: [0.685, 0.293]},
  {id: 'lg_benzaiten:v1', segment: 'idle', before: [0.615, 0.22]},
  {id: 'lg_benzaiten:v1', segment: 'shock', before: [0.729, 0.309]},
  {id: 'lg_ebisu:v1', segment: 'idle', before: [0.73, 0.11]},
  {id: 'lg_ebisu:v1', segment: 'shock', before: [0.783, 0.37]},
  {id: 'lg_jurojin:v1', segment: 'idle', before: [0.59, 0.18]},
  {id: 'lg_jurojin:v1', segment: 'shock', before: [0.66, 0.33]},
  {id: 'lg_hotei:v1', segment: 'shock', before: [0.746, 0.344]},
  {id: 'lg_zerofuku:v1', segment: 'idle', before: [0.62, 0.24]},
  {id: 'lg_zerofuku:v1', segment: 'shock', before: [0.591, 0.271]},
];

it.each(corrected)('rejects restoring $id $segment to the old unmeasured point in memory', row => {
  const sample = oracle.samples.find(sample => sample.id === row.id && sample.segment === row.segment);
  assert.ok(sample);
  assertPortraitFace(layout, sample);
  const mutant = structuredClone(layout);
  type PointEntry = {idle: {point: number[]}; shock: {point: number[]}};
  const entry = mutant.npcs[row.id as keyof typeof mutant.npcs] as PointEntry;
  entry[row.segment as 'idle' | 'shock'].point = [...row.before];
  assert.throws(() => assertPortraitFace(mutant, sample), /outside|exceeds/);
});

it('rejects restoring Bishamonten shock x to the old camera pivot 0.719 in memory', () => {
  const sample = oracle.samples.find(row => row.id === 'lg_bishamonten:v1' && row.segment === 'shock');
  assert.ok(sample);
  assertPortraitFace(layout, sample);
  const mutant = structuredClone(layout);
  mutant.npcs['lg_bishamonten:v1'].shock.point[0] = 0.719;
  assert.throws(() => assertPortraitFace(mutant, sample), /lg_bishamonten:v1 shock.*outside/);
});
