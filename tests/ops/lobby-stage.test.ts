// The lobby's saved choice (P2-C): ghost-island.lobby-showcase.v1 holds {mode, sin}; the default is today's rotation and any
// unreadable, malformed or throwing storage gives the default. The shell itself is checked in a real browser
// (scripts/test-lobby-stage-browser.mjs); this file covers the storage rules without a DOM.
import {afterEach, describe, expect, it, vi} from 'vitest';
import {readChoice, saveChoice} from '../../ops/ro-stack/dashboard/lobby-stage.mjs';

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
