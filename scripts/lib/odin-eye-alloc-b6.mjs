import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { scanFrameAllocations } from './odin-eye-alloc-lint.mjs';

// B6 is event-time allocation, not part of the steady-frame allowance.
export function scopeContract(base) {
  const roots = [
    { file: 'damage-fx-view.mjs', names: ['mountDamageFxGlyphs'] },
    { file: 'player-combat-event.mjs', names: ['validAttackFacts'] },
    { file: 'combat-timeline.mjs', names: ['queue'] },
  ];
  const files = Object.fromEntries(roots.map(({ file }) => [file, readFileSync(new URL(file, base), 'utf8')]));
  const { findings, missing } = scanFrameAllocations({ files, roots });
  assert.deepEqual(missing, []);
  const copies = findings.filter(({ kind, fn }) => ['Spread', 'ForOf', 'Destructure', 'Call:entries', 'Call:fromEntries'].includes(kind) ||
    (fn === 'validAttackFacts' && kind === 'Call:map') || (fn === 'queue' && kind === 'ObjectLiteral'));
  assert.deepEqual(copies.map(f => f.key), []);
  assert.equal(findings.filter(f => f.fn === 'queue' && f.kind === 'Closure').length, 1, 'only the timeline-owned queue function');
}
