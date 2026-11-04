// The oracle is read from delivered MP4 pixels, independently of the layout under test.
import assert from 'node:assert/strict';
import {coverFocusPosition, coverSize, shockCamera, subjectAt} from '../../ops/ro-stack/dashboard/film-stage.mjs';

const point = segment => segment.face
  ? [(segment.face[0] + segment.face[2]) / 2, (segment.face[1] + segment.face[3]) / 2]
  : segment.point;

function predictedFace(layout, sample) {
  const entry = layout.npcs[sample.id];
  const subject = {idle: {point: point(entry.idle)}, shock: {point: point(entry.shock)}};
  return subjectAt(subject, sample.pivot, {
    hitAt: sample.hitAt, shockEnd: sample.shockEnd,
  }, 8, sample.time, sample.height / sample.width);
}

export function portraitFaceX(layout, sample, box = {w: 390, h: 844}) {
  const focus = predictedFace(layout, sample);
  const size = {w: sample.width, h: sample.height};
  const [position] = coverFocusPosition(focus, box, size);
  const rendered = coverSize(box, size);
  return (sample.face[0] * rendered.w + (box.w - rendered.w) * position / 100) / box.w;
}

export function assertPortraitFace(layout, sample) {
  const x = portraitFaceX(layout, sample);
  assert.ok(x >= 0.35 && x <= 0.65,
    `${sample.id} ${sample.segment} @${sample.time}s: face x=${x.toFixed(4)} outside [0.35, 0.65]`);
  const predicted = predictedFace(layout, sample);
  const scale = sample.segment === 'shock' ? shockCamera(sample.time - sample.hitAt).scale : 1;
  const distance = Math.hypot(...predicted.map((value, axis) => value - sample.face[axis])) / scale;
  assert.ok(distance <= 0.03,
    `${sample.id} ${sample.segment}: pre-camera face error=${distance.toFixed(4)} exceeds 0.03`);
}
