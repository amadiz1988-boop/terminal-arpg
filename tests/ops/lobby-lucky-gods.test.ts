// G8L-211, user decision 11/03 and prompt.txt 11/04: the old guardian becomes
// 乙姬 (otohime:v1), while lg_benzaiten alone is 辯才天. Read through the public
// saved-choice API: a player must not lose their guardian when the Web id changes.
import {expect, it} from 'vitest';

it('reads an existing benzaiten choice as 乙姬 without rewriting player storage', async () => {
  const {readChoice, currentGuardian} = await import('../../ops/ro-stack/dashboard/lobby-stage.mjs');
  const saved = JSON.stringify({mode: 'npc', sin: 'benzaiten:v1', off: []});
  const storage = {getItem: () => saved, setItem: () => { throw new Error('reading must not write'); }};
  expect(readChoice(storage)).toEqual({sin: 'otohime:v1'});
  expect(currentGuardian(storage)).toBe('otohime:v1');
  expect(storage.getItem()).toBe(saved);
});
