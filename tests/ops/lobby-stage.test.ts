// The lobby's saved choice (P2-C): ghost-island.lobby-showcase.v1 holds {mode, sin}; the default is today's rotation and any
// unreadable, malformed or throwing storage gives the default. The shell itself is checked in a real browser
// (scripts/test-lobby-stage-browser.mjs); this file covers the storage rules without a DOM.
import {afterEach, describe, expect, it, vi} from 'vitest';
import {chooseRandom, poolOf, readChoice, ringState, saveChoice, versionIds} from '../../ops/ro-stack/dashboard/lobby-stage.mjs';

const KEY = 'ghost-island.lobby-showcase.v1';
const memory = (initial?: string) => {
  const data = new Map<string, string>(initial === undefined ? [] : [[KEY, initial]]);
  return {data, getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => void data.set(k, v)};
};
const throwing = {getItem: () => { throw new Error('denied'); }, setItem: () => { throw new Error('denied'); }};
afterEach(() => vi.unstubAllGlobals());

describe('lobby saved choice', () => {
  it('defaults to a film chosen by today\'s rotation when nothing is stored', () => {
    expect(readChoice(memory())).toEqual({mode: 'npc', sin: 'rotate'});
  });

  it('round-trips a pinned showcase and the background mode', () => {
    const store = memory();
    saveChoice({mode: 'npc', sin: 'wrath'}, store);
    expect(store.data.get(KEY)).toBe('{"mode":"npc","sin":"wrath"}');
    expect(readChoice(store)).toEqual({mode: 'npc', sin: 'wrath'});
    saveChoice({mode: 'background', sin: 'wrath'}, store);
    expect(readChoice(store)).toEqual({mode: 'background', sin: 'wrath'});
  });

  it.each([
    ['not JSON', '{bad'], ['JSON null', 'null'], ['an array', '[]'], ['a string', '""'], ['no sin', '{"mode":"npc"}'],
    ['sin is a number', '{"mode":"npc","sin":5}'], ['empty sin', '{"mode":"npc","sin":""}'],
    ['a mode that is not selectable yet', '{"mode":"character","sin":"pride"}'], ['unknown mode', '{"mode":"x","sin":"pride"}'],
  ])('bad stored value (%s) gives the default', (_name, raw) => {
    expect(readChoice(memory(raw))).toEqual({mode: 'npc', sin: 'rotate'});
  });

  it('storage that throws on read gives the default and on write is ignored', () => {
    expect(readChoice(throwing)).toEqual({mode: 'npc', sin: 'rotate'});
    expect(() => saveChoice({mode: 'npc', sin: 'wrath'}, throwing)).not.toThrow();
  });

  it('even reaching localStorage may throw (blocked storage): default and no throw', () => {
    Object.defineProperty(globalThis, 'localStorage', {configurable: true, get() { throw new Error('SecurityError'); }});
    try {
      expect(readChoice()).toEqual({mode: 'npc', sin: 'rotate'});
      expect(() => saveChoice({mode: 'npc', sin: 'wrath'})).not.toThrow();
    } finally { delete (globalThis as {localStorage?: unknown}).localStorage; }
  });
});

describe('lobby 隨機 and the random pool (r3c)', () => {
  const groups = [
    {id: 'sins', label: '七大罪', versions: [{id: 'pride', label: '傲慢'}, {id: 'wrath', label: '憤怒'}, {id: 'envy', label: '嫉妒'}]},
    {id: 'merchant', label: '川普', versions: [{id: 'merchant', label: '川普'}]},
  ];
  it('an old value reads as before: rotate means nothing chosen, a sin id stays valid, no exclusion list appears', () => {
    expect(readChoice(memory('{"mode":"npc","sin":"rotate"}'))).toEqual({mode: 'npc', sin: 'rotate'});
    expect(readChoice(memory('{"mode":"npc","sin":"wrath"}'))).toEqual({mode: 'npc', sin: 'wrath'});
  });
  it('the exclusion list round-trips; a malformed one is ignored, non-string entries are dropped', () => {
    const store = memory();
    saveChoice({mode: 'npc', sin: 'random', off: ['pride', 'wrath']}, store);
    expect(store.data.get(KEY)).toBe('{"mode":"npc","sin":"random","off":["pride","wrath"]}');
    expect(readChoice(store)).toEqual({mode: 'npc', sin: 'random', off: ['pride', 'wrath']});
    expect(readChoice(memory('{"mode":"npc","sin":"random","off":"pride"}'))).toEqual({mode: 'npc', sin: 'random'});
    expect(readChoice(memory('{"mode":"npc","sin":"random","off":["pride",5,null]}'))).toEqual({mode: 'npc', sin: 'random', off: ['pride']});
  });
  it('the pool is every version that is not unchecked; a version the list does not know yet is in the pool', () => {
    expect(versionIds(groups)).toEqual(['pride', 'wrath', 'envy', 'merchant']);
    expect(poolOf(groups, [])).toEqual(['pride', 'wrath', 'envy', 'merchant']);
    expect(poolOf(groups, ['wrath', 'merchant'])).toEqual(['pride', 'envy']);
    expect(poolOf(groups, ['gone-version'])).toEqual(['pride', 'wrath', 'envy', 'merchant']);
  });
  it('a group ring is all, some or none', () => {
    expect(ringState(groups[0], [])).toBe('all');
    expect(ringState(groups[0], ['pride'])).toBe('some');
    expect(ringState(groups[0], ['pride', 'wrath', 'envy'])).toBe('none');
  });
  it('the random pick comes from the pool only, and never repeats the last pick while the pool has another', () => {
    const pool = ['pride', 'wrath', 'envy'];
    for (let seed = 0; seed < 30; seed++) {
      const last = pool[seed % 3];
      for (const r of [0, 0.34, 0.67, 0.999]) {
        const pick = chooseRandom(pool, last, () => r);
        expect(pool).toContain(pick);
        expect(pick).not.toBe(last);
      }
    }
    expect(chooseRandom(['pride'], 'pride', () => 0.5)).toBe('pride'); // a pool of one has nothing else to give
    expect(chooseRandom([], null)).toBeNull();
    const spread = new Set([0, 0.5, 0.99].map(r => chooseRandom(pool, null, () => r)));
    expect(spread.size).toBe(3); // different random numbers reach every entry
  });
  it('with Math.random replaced, two visits in a row play different versions', () => {
    const values = [0.1, 0.1, 0.1, 0.1];
    vi.spyOn(Math, 'random').mockImplementation(() => values.shift() ?? 0);
    const first = chooseRandom(['a', 'b', 'c'], null), second = chooseRandom(['a', 'b', 'c'], first);
    expect(second).not.toBe(first);
    vi.restoreAllMocks();
  });
});
