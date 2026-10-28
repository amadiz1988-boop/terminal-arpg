import { it } from 'vitest';
import { splitCase, invalidSplitCase, rgbaCase, indexedPaletteCase } from './fixtures/ro-appearance-r2-case.mjs';

it('r2 splits only oversized head/robe packs by action, preserves small single objects and assembles every reference', splitCase, 60000);
for (const mode of ['missing', 'swapped', 'flags', 'extra']) {
  it(`r2 rejects ${mode} group references even with freshly hashed indexes`, () => invalidSplitCase(mode), 60000);
}
it('r2 reads RGBA-only SPR to its actual length, with or without an unused palette', rgbaCase);
it('r2 still rejects indexed SPR without its full 1024-byte palette', indexedPaletteCase);
