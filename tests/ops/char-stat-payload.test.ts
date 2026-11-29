import {expect, it} from 'vitest';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';

// G8L-211: /api/state answers {partial, character:{charId}, pushPending} before Native's first frame (dashboard.mjs).
// That placeholder has no stat field, so it must not log INVALID_CHARACTER_STAT_PAYLOAD; delivered-but-bad values still must.
const src = readFileSync(new URL('../../ops/ro-stack/dashboard/app.js', import.meta.url), 'utf8');
const grab = (start: string, end: string) => src.slice(src.indexOf(start), src.indexOf(end));
const code = `${grab('const characterBaseStatKeys', 'function mergeDomainRevisions')}`;
function run(character: object | undefined, derived: object | undefined, source = 'state-poll') {
  const errors: unknown[][] = [];
  const c = vm.createContext({console: {error: (...a: unknown[]) => errors.push(a)}});
  vm.runInContext(`${code};globalThis.out = reportInvalidCharacterStatPayload(${JSON.stringify(character)}, ${JSON.stringify(derived)}, ${JSON.stringify(source)});`, c);
  return {ok: (c as {out: boolean}).out, errors};
}
const good = {str: 1, agi: 1, vit: 1, int: 1, dex: 1, luk: 1, statusPoint: 0};

it('pending placeholder {charId} is quiet', () => {
  const r = run({charId: 150123}, undefined);
  expect(r.errors).toEqual([]);
});
it('full valid payload is quiet and true', () => {
  const r = run({charId: 1, ...good}, {});
  expect(r).toEqual({ok: true, errors: []});
});
it('delivered zero stats (server default 0) still reports all 7 fields', () => {
  const r = run({charId: 1, str: 0, agi: 0, vit: 0, int: 0, dex: 0, luk: 0, statusPoint: 0}, {});
  expect(r.ok).toBe(false);
  expect((r.errors[0][1] as {invalid: string[]}).invalid).toHaveLength(6);
});
it('a single delivered bad field reports; missing statusPoint reports', () => {
  expect(run({charId: 1, ...good, luk: 'x'}, {}).errors).toHaveLength(1);
  const {statusPoint, ...noSp} = good; void statusPoint;
  expect(run({charId: 1, ...noSp}, {}).ok).toBe(false);
});
