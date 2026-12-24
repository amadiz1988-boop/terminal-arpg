// G8L-211 TW NPC chatter: every decision of ops/ro-stack/dashboard/odin-tw-chatter.mjs, mutated in memory (no file is written: the mutant is imported
// from a data: URL; the module has no imports), must be killed by the rules table (scripts/lib/odin-tw-chatter-rules.mjs, the public entry
// createTwChatter). One mutant per judgement, comparison or guard: a changed condition or a deleted statement (LESSONS M36). Same frame as
// test-g211-odin-immersive-mutations.mjs.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { RULES } from './lib/odin-tw-chatter-rules.mjs';

const SOURCE = readFileSync(join(import.meta.dirname, '../ops/ro-stack/dashboard/odin-tw-chatter.mjs'), 'utf8').replaceAll('\r\n', '\n');
const load = source => import(`data:text/javascript;base64,${Buffer.from(source).toString('base64')}`);
function verdict(mod) {
  for (const [name, rule] of RULES) {
    try { rule(mod); } catch (error) { return `${String(name)}${error instanceof assert.AssertionError ? '' : ` (threw ${String(error?.name)})`}`; }
  }
  return null;
}

// [id, the source text (exactly once in the file), its mutant]
const MUTANTS = [
  // constants
  ['max 4', 'max: 3,', 'max: 4,'],
  ['gap 0', 'gap: 600,', 'gap: 0,'],
  ['show 2 s', 'show: 3000,', 'show: 2000,'],
  ['every from 7 s', 'every: [8000, 25000]', 'every: [7000, 25000]'],
  ['every to 30 s', 'every: [8000, 25000]', 'every: [8000, 30000]'],
  ['reply from 2 s', 'reply: [3000, 6000]', 'reply: [2000, 6000]'],
  ['near 5', 'near: 4,', 'near: 5,'],
  ['view 11', 'view: 10,', 'view: 11,'],
  ['phase 20 s', 'phase: 30000,', 'phase: 20000,'],
  ['check every frame', 'check: 250 }', 'check: 0 }'],
  ['first TW id 18999', 'TW_FIRST = 19000', 'TW_FIRST = 18999'],
  ['last TW id 19999', 'TW_LAST = 19998', 'TW_LAST = 19999'],
  ['talk list = alone', 'const TALK = Object.freeze([0, 1, 2, 5, 9, 15, 18, 20, 29, 33]);', 'const TALK = Object.freeze([2, 9, 20, 5]);'],
  ['alone list = talk', 'const ALONE = Object.freeze([2, 9, 20, 5]);', 'const ALONE = Object.freeze([0, 1, 2, 5, 9, 15, 18, 20, 29, 33]);'],
  // isTw / cells
  ['isTw: no integer check', 'Number.isInteger(entity?.job) && ', ''],
  ['isTw: > first', 'entity.job >= TW_FIRST', 'entity.job > TW_FIRST'],
  ['isTw: < last', 'entity.job <= TW_LAST', 'entity.job < TW_LAST'],
  ['cells: x only', 'Math.max(Math.abs(a[0] - b[0]), Math.abs(a[1] - b[1]))', 'Math.abs(a[0] - b[0])'],
  ['cells: y only', 'Math.max(Math.abs(a[0] - b[0]), Math.abs(a[1] - b[1]))', 'Math.abs(a[1] - b[1])'],
  // frame
  ['no throttle', '    if (now - checked < CHATTER.check) return null;\n', ''],
  ['throttle not moved', '    checked = now;\n', ''],
  ['non-TW counted', '        if (!isTw(entity)) return;\n', ''],
  ['first sight every frame', 'if (!next.has(entity.GID)) {', 'if (true) {'],
  ['no first wait', "next.set(entity.GID, now + within(CHATTER.every));\n          if", "next.set(entity.GID, now);\n          if"],
  ['no stagger', '          if (entity.animation) entity.animation.tick -= Math.floor(rand() * CHATTER.phase);\n', ''],
  ['stagger forward', 'entity.animation.tick -= ', 'entity.animation.tick += '],
  ['near ignores hero', 'if (at && entity.position && cells(entity.position, at) <= CHATTER.view)', 'if (entity.position)'],
  ['near: < view', 'cells(entity.position, at) <= CHATTER.view', 'cells(entity.position, at) < CHATTER.view'],
  ['gone kept', '      for (const gid of next.keys()) if (!seen.has(gid)) next.delete(gid);\n', ''],
  ['shows never end', '      while (shows.length && shows[0] <= now) shows.shift();\n', ''],
  ['shows end late', 'shows[0] <= now', 'shows[0] < now'],
  ['no max', 'shows.length >= CHATTER.max || ', ''],
  ['no gap', ' || now - last < CHATTER.gap', ''],
  ['due early', 'next.get(entity.GID) <= now', 'next.get(entity.GID) < now + 1000'],
  ['mates include self', 'entity !== speaker && ', ''],
  ['mates: < near', 'cells(entity.position, speaker.position) <= CHATTER.near', 'cells(entity.position, speaker.position) < CHATTER.near'],
  ['talk always', 'one(mates.length ? TALK : ALONE)', 'one(TALK)'],
  ['speaker not rescheduled', '      next.set(speaker.GID, now + within(CHATTER.every));\n', ''],
  ['no reply', '        next.set(mate.GID, Math.min(next.get(mate.GID), now + within(CHATTER.reply)));\n', ''],
  ['reply later than own', 'Math.min(next.get(mate.GID), now + within(CHATTER.reply))', 'now + within(CHATTER.reply) + 99999'],
  ['show not counted', '      shows.push(now + CHATTER.show);\n', ''],
  ['last not moved', '      last = now;\n', ''],
  ['no emit', '      emit(event);\n', ''],
  // R6: feature action, release, gate
  ['cap 23', 'TW_CAP = 24', 'TW_CAP = 23'],
  ['feature is ACT 2', 'action: 1, frame: 0, repeat: false', 'action: 2, frame: 0, repeat: false'],
  ['feature repeats', 'action: 1, frame: 0, repeat: false', 'action: 1, frame: 0, repeat: true'],
  ['next not standing', 'next: { action: 0,', 'next: { action: 1,'],
  ['next not repeating', 'repeat: true, play: true } })', 'repeat: false, play: true } })'],
  ['no feature', '      speaker.setAction?.(feature());\n', ''],
  ['worn not tracked', '        worn.add(entity.job);\n', ''],
  ['never released', 'looks.delete(job); unworn.push(job); hold(job, true);', 'looks.delete(job);'],
  ['released while worn', 'if (!worn.has(job))', 'if (worn.has(job))'],
  ['released again', 'looks.delete(job); unworn.push(job);', 'unworn.push(job);'],
  ['looks never filled', '{ looks.add(job); const i', '{ const i'],
  // R41 R2i: TW looks out of sight wait (TW_KEEP), freed past it, all on a new map
  ['keep: never freed past TW_KEEP', 'while (unworn.length > keep) { const job = unworn.shift(); hold(job, false); release(job); }', 'while (unworn.length > keep) { const job = unworn.shift(); hold(job, false); }'],
  ['keep: freed at once', 'unworn.push(job); hold(job, true);', 'release(job);'],
  ['keep 0', 'TW_KEEP = 24;', 'TW_KEEP = 0;'],
  ['keep 23', 'TW_KEEP = 24;', 'TW_KEEP = 23;'],
  ['keep: newest freed', 'const job = unworn.shift();', 'const job = unworn.pop();'],
  ['keep: worn again still waits', 'if (i >= 0) { unworn.splice(i, 1); hold(job, false); }', ''],
  ['keep: worn again not let go', 'unworn.splice(i, 1); hold(job, false);', 'unworn.splice(i, 1);'],
  ['flush keeps', 'flush() { for (const job of unworn.splice(0)) { hold(job, false); release(job); } },', 'flush() { },'],
  ['flush holds on', 'for (const job of unworn.splice(0)) { hold(job, false); release(job); }', 'for (const job of unworn.splice(0)) { release(job); }'],
  ['gate: any class', ' && isTw({ job: event.cls })', ''],
  ['gate: any kind', " && event.kd === 'npc'", ''],
  ['gap 0', 'TW_ADMIT_GAP = 300', 'TW_ADMIT_GAP = 0'],
  ['gate: cap + 1', 'shown.size >= cap', 'shown.size > cap'],
  ['gate: resend waits', '        if (shown.has(event.id)) return [event];\n', ''],
  ['gate: entry passes at once', '        held.set(event.id, event);\n        return [];', '        shown.add(event.id);\n        return [event];'],
  ['gate: held events pass', '      if (held.has(event?.id)) {', '      if (false) {'],
  ['gate: held out kept', "        if (event.e === 'out') { held.delete(event.id); asked.delete(event.id); }\n", ''], // D31 r9: anchor text only
  ['gate: out keeps the seat', "      if (event?.e === 'out') shown.delete(event.id);\n", ''],
  ['gate: admit ignores gap', ' || now - lastIn < gap) return out;', ') return out;'],
  ['gate: gap inclusive', 'now - lastIn < gap', 'now - lastIn <= gap'],
  ['gate: last not moved', '      lastIn = now;\n', ''],
  ['gate: admits with nobody waiting', '      if (!next) return out; // nobody (undecoded) waiting\n', ''],
  ['gate: farthest first', 'if (d < far)', 'if (d > far || !best)'],
  ['gate: ignores hero', 'at ? cells([event.x, event.y], at) : 0', '0'],
  ['gate: admitted stays held', '      held.delete(next.id); asked.delete(next.id);\n', '      asked.delete(next.id);\n'], // D31 r9: anchor text only
  ['gate: admitted not counted', '      shown.add(next.id);\n', ''],
  // R7: freeLook
  ['freeLook: first file only', 'for (const file of files)', 'for (const file of files.slice(0, 1))'],
  ['freeLook: no textures dropped', '    dropTextures(gl, memory.get(file));\n', ''],
  // r3: dropTextures (freeLook's and removeWithoutQuery's)
  ['drop: frames left to remove', '  for (const frame of data.frames ?? []) if (frame?.texture) { gl.deleteTexture(frame.texture); frame.texture = null; }\n', ''],
  ['drop: frame guard off', 'if (frame?.texture) {', '{'],
  ['drop: frame not deleted', '{ gl.deleteTexture(frame.texture); frame.texture = null; }', '{ frame.texture = null; }'],
  ['drop: frame not cleared', '{ gl.deleteTexture(frame.texture); frame.texture = null; }', '{ gl.deleteTexture(frame.texture); }'],
  ['drop: palette left to remove', '  if (data.texture) { gl.deleteTexture(data.texture); data.texture = null; }\n', ''],
  ['drop: palette guard off', 'if (data.texture) {', 'if (data) {'],
  ['drop: palette not cleared', '{ gl.deleteTexture(data.texture); data.texture = null; }', '{ gl.deleteTexture(data.texture); }'],
  ['freeLook: entry kept', '    memory.remove(gl, file);\n', ''],
  ['drop: str left to remove', '  for (const layer of data.layers ?? []) for (const [i, material] of (layer?.materials ?? []).entries()) if (material) { release(gl, material); layer.materials[i] = null; }\n', ''],
  ['drop: str guard off', 'if (material) {', '{'],
  ['drop: str not cleared', ' layer.materials[i] = null; }', ' }'],
  ['drop: no GL guard', 'if (!gl || !data) return;', 'if (!data) return;'],
  ['drop: no data guard', 'if (!gl || !data) return;', 'if (!gl) return;'],
  // r3: removeWithoutQuery
  ['remove: no textures dropped', '  if (memory.exist(filename)) dropTextures(gl, memory.get(filename), release);\n', ''],
  ['remove: makes slots', '  if (memory.exist(filename)) dropTextures(', '  if (filename) dropTextures('],
  ['remove: Legacy remove skipped', '  return remove(gl, filename);\n', ''],
  // R7: preloadLooks / lookDecoded / the gate's decoded admit
  ['gate: decoded ones wait the gap', '      const out = [...held.values()].filter(event => loaded(event)).slice(0, Math.max(0, Math.min(each, cap - shown.size)));', '      const out = [];'],
  ['gate: decoded ones over the cap', '.slice(0, Math.max(0, Math.min(each, cap - shown.size)))', ''],
  // r5: `each` decoded ones per frame; waiting() for the arrival veil
  ['gate: decoded all at once', 'Math.min(each, cap - shown.size)', 'cap - shown.size'],
  ['gate: each 3', 'export const TW_ADMIT_EACH = 2;', 'export const TW_ADMIT_EACH = 3;'],
  ['gate: gap takes a decoded one', '      if (loaded(event) || ', '      if (false || '], // D31 r9: anchor text only
  ['waiting: never', '    waiting: () => shown.size < cap && [...held.values()].some(event => loaded(event)),', '    waiting: () => false,'],
  ['waiting: full counts', 'waiting: () => shown.size < cap && ', 'waiting: () => '],
  ['waiting: undecoded counts', '[...held.values()].some(event => loaded(event))', 'held.size > 0'],
  ['gate: decoded ones stay held', '      for (const event of out) { held.delete(event.id); asked.delete(event.id); shown.add(event.id); }\n', ''], // D31 r9: anchor text only
  // r9: decode first
  ['gate r9: a decoding one taken on the gap', ' || asked.get(event.id) === false) continue;', ') continue;'],
  ['gate r9: never decoded first', 'if (decode && !asked.has(next.id))', 'if (false)'],
  ['gate r9: asked again after a failure', 'if (decode && !asked.has(next.id))', 'if (decode && asked.get(next.id) !== false)'],
  ['gate r9: done ignored', '{ if (asked.has(next.id)) asked.set(next.id, true); }', '{ }'],
  ['gate r9: late done counts', '{ if (asked.has(next.id)) asked.set(next.id, true); }', '{ asked.set(next.id, true); }'],
  ['gate r9: leaving keeps the ask', '{ held.delete(event.id); asked.delete(event.id); }\n', '{ held.delete(event.id); }\n'],
  ['gate r9: decoded one keeps the ask', '{ held.delete(event.id); asked.delete(event.id); shown.add(event.id); }', '{ held.delete(event.id); shown.add(event.id); }'],
  ['gate r9: gap one keeps the ask', '      held.delete(next.id); asked.delete(next.id);\n', '      held.delete(next.id);\n'],
  ['gate r9: decoding one let in', 'asked.set(next.id, true); }); return out; }', 'asked.set(next.id, true); }); }'],
  ['gate: no gap one after the decoded', '      return [...out, next];', '      return out.length ? out : [next];'],
  ['preload: view wider', 'export const PRELOAD_VIEW = 14;', 'export const PRELOAD_VIEW = 15;'],
  ['preload: out of sight too', 'cells([row[1], row[2]], at) <= view && ', ''],
  ['preload: no TW cap', '(!isTw({ job: row[0] }) || tw++ < cap)', 'true'],
  ['preload: look twice', 'const paths = [...sizes.keys()]', 'const paths = rows.filter(row => sizes.has(row[3])).map(row => row[3])'],
  ['preload: all at once', 'if (i < paths.length) { const path = paths[i++]; ', 'if (i < paths.length) { for (const other of paths.slice(i + 1)) client.loadFile(`${other}.spr`); const path = paths[i++]; '],
  ['preload: palette not RGBA', '{ to_rgba: true }', '{}'],
  ['preload: no act', 'client.loadFile(`${path}.act`); ', ''],
  ['preload: failure stops', 'client.loadFile(`${path}.spr`, packed, next, ', 'client.loadFile(`${path}.spr`, packed, null, '],
  // r3: the pack of a look decoded ahead, and the idle moments
  ['preload: no pack', 'try { pack(spr); }', 'try { }'],
  ['preload: pack in the load task', 'const packed = spr => idle(() => {', 'const packed = spr => (run => run())(() => {'],
  ['preload: next look in the pack task', 'idle(next); });', 'next(); });'],
  ['preload: pack after stop', 'idle(() => { if (!live) return; try', 'idle(() => { try'],
  ['preload: a throw stops', 'try { pack(spr); } catch { /* not packed now: Legacy packs it when it is first drawn, as before */ }', 'pack(spr);'],
  ['preload: failed one packed', 'client.loadFile(`${path}.spr`, packed, next, ', 'client.loadFile(`${path}.spr`, packed, () => packed(undefined), '],
  ['preload: stop ignored', 'const next = () => { if (!live) return; ', 'const next = () => { '],
  ['preload: no done', 'else { live = false; done(); }', 'else { live = false; }'],
  // r4: the bytes each look counts for on the logo's bar, and the looks kept from Legacy's clean until the hero reaches the tree
  ['progress: never told', 'progress(got, of); ', ''],
  ['progress: a look done not counted', 'if (i > 0) got += sizes.get(paths[i - 1]); ', ''],
  ['progress: act bytes not counted', '(row[4] || 0) + (row[5] || 0)', '(row[4] || 0)'],
  ['progress: no size is NaN', '(row[4] || 0) + (row[5] || 0)', 'row[4] + row[5]'],
  ['progress: whole counts every row', 'paths.reduce((sum, path) => sum + sizes.get(path), 0)', 'rows.reduce((sum, row) => sum + (row[4] || 0) + (row[5] || 0), 0)'],
  ['keep: kept not read', 'for (const file of kept) if (memory.exist(file)) memory.get(file); ', ''],
  ['keep: makes slots', 'if (memory.exist(file)) memory.get(file)', 'memory.get(file)'],
  ['keep: Legacy clean skipped', 'return clean(gl, now); };', '};'],
  ['keep: another set kept', '  return kept;', '  return new Set();'],
  ['ahead: not kept', 'kept.add(file); return client', 'return client'],
  ['ahead: not loaded', 'return client.loadFile(file, ...rest);', 'return undefined;'],
  ['ahead: never over', 'return () => (run.done ? null :', 'return () => (false ? null :'],
  ['ahead: no bytes', 'run.loaded = got; run.total = of;', ''],
  ['lookDecoded: act not asked', "['.spr', '.act'].every(ext => memory.exist", "['.spr'].every(ext => memory.exist"],
  ['lookDecoded: loading counts', ' && Boolean(memory.get(path + ext))', ''],
  ['lookDecoded: makes slots', 'memory.exist(path + ext) && ', ''],
];

void test('baseline: the rules table is green on the real source, read as the mutants are', async () => {
  assert.equal(verdict(await load(SOURCE)), null);
});

void test(`all ${MUTANTS.length} mutants of odin-tw-chatter.mjs are killed by the rules`, { timeout: 120000 }, async t => {
  const bad = [];
  for (const [id, from, to] of MUTANTS) {
    assert.equal(SOURCE.split(from).length, 2, `mutant anchor must be in the source exactly once: ${id}`);
    const killer = verdict(await load(SOURCE.replace(from, () => to)));
    t.diagnostic(`${killer === null ? 'SURVIVED' : 'KILLED'} ${id}${killer ? ` <- ${killer.slice(0, 160)}` : ''}`);
    if (killer === null) bad.push(id);
  }
  assert.deepEqual(bad, []);
});
