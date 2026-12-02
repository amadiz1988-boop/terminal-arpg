// G8L-211 U4c: a short ACT is aliased at build time like Legacy EntityRender.js:796-800 (act.actions[(action*8+dir) % act.actions.length]).
import { test, expect } from 'vitest';
import { makePack, actionSlot } from '../../scripts/lib/ro-appearance-pack.mjs';
import { parsePack } from '../../scripts/lib/ro-appearance-consumer.mjs';

const i32 = (n: number) => { const b = Buffer.alloc(4); b.writeInt32LE(n); return b; };
const f32 = (n: number) => { const b = Buffer.alloc(4); b.writeFloatLE(n); return b; };
const spr = Buffer.concat([Buffer.from([83, 80, 1, 2, 1, 0, 0, 0]), Buffer.from([1, 0, 1, 0, 1, 0, 1]), Buffer.alloc(1024)]);
// ACT v2.5 with `count` actions; action a has one layer at offsetX = a (identifies the action) and interval a+1.
function act(count: number) {
  const parts: Buffer[] = [Buffer.from([65, 67, 5, 2, count & 255, count >> 8, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0])];
  for (let a = 0; a < count; a++) {
    parts.push(i32(1), Buffer.alloc(32), i32(1), i32(a), i32(0), i32(0), i32(0), Buffer.from([255, 255, 255, 255]), f32(1), f32(1), i32(0), i32(0), i32(0), i32(0), i32(-1), i32(0));
  }
  parts.push(i32(0)); for (let a = 0; a < count; a++) parts.push(f32(a + 1));
  return Buffer.concat(parts);
}
const offsets = (count: number, group: string, dir?: number) => {
  const groups = parsePack(makePack(spr, act(count), [group], undefined, dir).bytes).meta.groups[group].d;
  return groups.map((d: { iv: number; f: { l: number[][] }[] }) => [d.f[0].l[0][2], d.iv]);
};

test('actionSlot is the Legacy modulo for 0, 1, 7, 8, 40, 44, 104', () => {
  for (const n of [1, 7, 8, 40, 44, 104]) for (const base of [0, 8, 16, 32, 40, 80, 88]) for (let d = 0; d < 8; d++) expect(actionSlot(n, base, d)).toBe((base + d) % n);
});
test('N >= base+8 is unchanged (no aliasing)', () => {
  expect(offsets(104, 'attack3').map(([x]: number[]) => x)).toEqual([88, 89, 90, 91, 92, 93, 94, 95]);
  expect(offsets(96, 'attack').map(([, iv]: number[]) => iv)).toEqual([41, 42, 43, 44, 45, 46, 47, 48]);
});
test('N=44 aliases attack3 (88) to action (88+dir)%44 and takes the matching interval', () => {
  expect(offsets(44, 'attack3')).toEqual([0, 1, 2, 3, 4, 5, 6, 7].map(d => [d, d + 1]));
  expect(offsets(44, 'attack2')).toEqual([36, 37, 38, 39, 40, 41, 42, 43].map(d => [d, d + 1]));
  expect(offsets(44, 'attack')).toEqual([40, 41, 42, 43, 0, 1, 2, 3].map(d => [d, d + 1]));
});
test('N=1 maps every group and direction to action 0; a direction pack agrees with the full pack', () => {
  expect(offsets(1, 'attack').every(([x, iv]: number[]) => x === 0 && iv === 1)).toBe(true);
  expect(offsets(44, 'attack3', 5)).toEqual([[5, 6]]);
});
test('N=7 wraps within the short ACT', () => {
  expect(offsets(7, 'walk').map(([x]: number[]) => x)).toEqual([1, 2, 3, 4, 5, 6, 0, 1]);
});
test('N=0 stays ACTION_MISSING', () => {
  expect(() => makePack(spr, act(0), ['stand'])).toThrow(/ACTION_MISSING/);
});
