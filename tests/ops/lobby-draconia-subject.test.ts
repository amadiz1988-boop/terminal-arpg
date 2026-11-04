// G8L-211: reuse the seven-sin pixel/face/cover/UI checks with measured NPC stills.
// Only HTTP fixture responses contain synthetic media; private assets stay untouched.
import assert from 'node:assert/strict';
import path from 'node:path';
import {it} from 'vitest';
import {NPC_MANIFEST} from '../../scripts/lib/draconia-check.mjs';
import {LAYOUT} from '../../scripts/lib/lobby-subject-fixture.mjs';
import {runSubjectChecks, VIEWPORTS} from '../../scripts/lib/lobby-subject-check.mjs';

type ShowcaseLayout = typeof import('../../ops/ro-stack/dashboard/lobby-showcase-layout.json');
const layout: ShowcaseLayout = LAYOUT;
const ids: ('draconia:v2' | 'draconia:v3')[] = ['draconia:v2', 'draconia:v3'];
const mediaDir = process.env.LOBBY_OUT || path.resolve(import.meta.dirname, '../../../work/draconia-subject');
const viewports = [
  {name: 'iphone-393x805', width: 393, height: 805, mobile: true, insets: {top: 0, bottom: 34, left: 0, right: 0}},
  VIEWPORTS.find(viewport => viewport.name === 'android-360x640')!,
];

function subjectsFor() {
  return Object.fromEntries(ids.map(id => {
    const measured = layout.npcs[id], manifest = NPC_MANIFEST.npcs.find(npc => npc.id === id);
    assert.ok(manifest, `${id}: independent NPC manifest entry exists`);
    for (const segment of ['idle', 'shock'] as const) for (const field of ['face', 'box'] as const) {
      const rect = measured?.[segment]?.[field];
      assert.ok(Array.isArray(rect) && rect.length === 4 && rect.every(Number.isFinite), `${id} ${segment}: measured ${field} is required (no synthetic fallback for pending measurements)`);
    }
    return [id, {
      idleFace: measured.idle.face, idleSubjectBox: measured.idle.box,
      shockFace: measured.shock.face, shockSubjectBox: measured.shock.box,
      // Camera pivots/timing come from the independent fixture manifest, never the face centre.
      idleFocus: manifest.idleFocus, shockFocus: manifest.shockFocus, timeline: manifest.timeline,
    }];
  }));
}

it.each(viewports)('both Draconia versions retain the existing idle/early-shock/settled-shock framing checks on $name', async viewport => {
  const {evidence} = await runSubjectChecks({subjects: subjectsFor(), npcManifest: NPC_MANIFEST, ids, viewports: [viewport], mediaDir, legacy: false});
  assert.deepEqual(evidence.map(sample => sample.sin), ids, 'both versions pass the shared pixel/face/cover/UI assertions');
}, 240000);

it('kills a served NPC layout that frames the wrong idle face, without moving the synthetic subject', async () => {
  const wanted = ['draconia:v2'];
  let applied = 0;
  await assert.rejects(runSubjectChecks({
    subjects: subjectsFor(), npcManifest: NPC_MANIFEST, ids: wanted,
    viewports: [viewports[0]], mediaDir, legacy: false,
    transform: (pathname: string, text: string) => {
      if (pathname !== '/lobby-showcase-layout.json') return text;
      const layout: ShowcaseLayout = JSON.parse(text), face = layout.npcs['draconia:v2'].idle.face;
      layout.npcs['draconia:v2'].idle.face = [face[0] + 0.12, face[1], face[2] + 0.12, face[3]];
      applied++;
      return JSON.stringify(layout);
    },
  }), error => error instanceof assert.AssertionError, 'the original shared framing assertions must reject the misplaced NPC face');
  assert.ok(applied > 0, 'the mutated layout reached the real page');
}, 240000);
