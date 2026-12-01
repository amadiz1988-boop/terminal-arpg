// The lobby's saved choice (P2-C): ghost-island.lobby-showcase.v1 holds {sin}: the current guardian; nothing stored gives the default and any
// unreadable, malformed or throwing storage gives the default. The shell itself is checked in a real browser
// (scripts/test-lobby-stage-browser.mjs); this file covers the storage rules without a DOM.
import {afterEach, describe, expect, it, vi} from 'vitest';
import {SWITCH_COOLDOWN_MS, currentGuardian, readChoice, saveChoice} from '../../ops/ro-stack/dashboard/lobby-stage.mjs';

const KEY = 'ghost-island.lobby-showcase.v1';
const memory = (initial?: string) => {
  const data = new Map<string, string>(initial === undefined ? [] : [[KEY, initial]]);
  return {data, getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => void data.set(k, v)};
};
const throwing = {getItem: () => { throw new Error('denied'); }, setItem: () => { throw new Error('denied'); }};
afterEach(() => vi.unstubAllGlobals());

describe('lobby saved choice', () => {
  it('defaults to a film chosen by today\'s rotation when nothing is stored', () => {
    expect(readChoice(memory())).toEqual({sin: 'rotate'});
  });

  it('round-trips the current guardian', () => {
    const store = memory();
    saveChoice({sin: 'wrath'}, store);
    expect(store.data.get(KEY)).toBe('{"sin":"wrath"}');
    expect(readChoice(store)).toEqual({sin: 'wrath'});
  });

  it.each([
    ['not JSON', '{bad'], ['JSON null', 'null'], ['an array', '[]'], ['a string', '""'], ['no sin', '{"mode":"npc"}'],
    ['sin is a number', '{"mode":"npc","sin":5}'], ['empty sin', '{"mode":"npc","sin":""}'],
  ])('bad stored value (%s) gives the default', (_name, raw) => {
    expect(readChoice(memory(raw))).toEqual({sin: 'rotate'});
  });

  it('storage that throws on read gives the default and on write is ignored', () => {
    expect(readChoice(throwing)).toEqual({sin: 'rotate'});
    expect(() => saveChoice({sin: 'wrath'}, throwing)).not.toThrow();
  });

  it('even reaching localStorage may throw (blocked storage): default and no throw', () => {
    Object.defineProperty(globalThis, 'localStorage', {configurable: true, get() { throw new Error('SecurityError'); }});
    try {
      expect(readChoice()).toEqual({sin: 'rotate'});
      expect(() => saveChoice({sin: 'wrath'})).not.toThrow();
    } finally { delete (globalThis as {localStorage?: unknown}).localStorage; }
  });
});

describe('lobby current guardian (眾神殿)', () => {
  it('an old value keeps its sin: rotate means nothing chosen, a sin id stays, the mode and exclusion list are dropped', () => {
    expect(readChoice(memory('{"mode":"npc","sin":"rotate"}'))).toEqual({sin: 'rotate'});
    expect(readChoice(memory('{"sin":"wrath"}'))).toEqual({sin: 'wrath'});
    expect(readChoice(memory('{"mode":"background","sin":"wrath","off":["pride"]}'))).toEqual({sin: 'wrath'});
  });
  it('currentGuardian is the saved version id, and null while nothing is chosen or the old random pick is stored', () => {
    expect(currentGuardian(memory())).toBeNull();
    expect(currentGuardian(memory('{"sin":"rotate"}'))).toBeNull();
    expect(currentGuardian(memory('{"mode":"npc","sin":"random"}'))).toBeNull();
    const store = memory();
    saveChoice({sin: 'draconia:v3'}, store);
    expect(currentGuardian(store)).toBe('draconia:v3');
  });
  it('the switch pause is one second', () => {
    expect(SWITCH_COOLDOWN_MS).toBe(1000);
  });
});
