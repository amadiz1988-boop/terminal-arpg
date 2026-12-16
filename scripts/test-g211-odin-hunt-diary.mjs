// G8L-211 immersive-hunt-crash（任務條件 R2 第 2 點，FINDINGS #6）：狩獵沉浸的真機紀錄。
// 規則：沉浸中每 10 秒一筆水位；進出沉浸、分格開始／結束、收回、context lost 各一筆；localStorage 只留最近 20 筆；下次開頁取出一次就清掉；
// 最後一筆不是 exit＝上次沒有正常離開。只送白名單欄位（不帶帳號、金鑰、聊天）。伺服器：每個帳號都收（不限 canary），總開關關著不收；寫進既有滾動檔。
// 期望值出處：任務條件 R2 第 2 點原文（10 秒、20 筆、送一次清掉、辨識沒正常離開、不記帳號金鑰聊天、不加新端點）。
import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createHuntDiary, takeHuntDiary, normalizeHuntDiag, DIARY } from '../ops/ro-stack/dashboard/odin-hunt-diary.mjs';
import { createProductionTelemetry } from '../ops/ro-stack/web-experience/production-telemetry.mjs';

const memory = () => { const m = new Map(); return { getItem: k => m.get(k) ?? null, setItem: (k, v) => m.set(k, String(v)), removeItem: k => m.delete(k), size: () => m.size }; };

void test('diary: one water-level row every 10 s of frames, with fps, the worst frame and the worst frame inside a comic', () => {
  const storage = memory(), d = createHuntDiary({ storage, snap: () => ({ dofLevel: 3, pipLevel: 2, canvasM: 2.96, comics: 4, shot: 'N7' }) });
  d.enter(0);
  for (let t = 16; t < 10000; t += 16) d.frame(t, t === 4000 ? 120 : t === 6000 ? 300 : 16, t > 5000);
  let rows = JSON.parse(storage.getItem(DIARY.key));
  assert.deepEqual(rows.map(r => r.kind), ['enter'], 'nothing before 10 s');
  d.frame(10000, 16, false);
  rows = JSON.parse(storage.getItem(DIARY.key));
  const tick = rows.at(-1);
  assert.equal(tick.kind, 'tick'); assert.equal(tick.worstMs, 300); assert.equal(tick.comicMaxMs, 300); assert.equal(tick.dofLevel, 3); assert.equal(tick.shot, 'N7');
  assert.ok(tick.fps > 55 && tick.fps < 65, `fps ${tick.fps}`);
});

void test('diary: only the last 20 rows are kept', () => {
  const storage = memory(), d = createHuntDiary({ storage });
  d.enter(0); for (let i = 0; i < 50; i++) d.note('comicStart');
  assert.equal(JSON.parse(storage.getItem(DIARY.key)).length, 20);
});

void test('diary: taken once at the next page open, then gone; a last row other than exit is an unclean end', () => {
  const s1 = memory(), d1 = createHuntDiary({ storage: s1 });
  d1.enter(0); d1.note('comicStart');
  const unclean = takeHuntDiary(s1);
  assert.equal(unclean.actionId, 'immersive_hunt_diag'); assert.equal(unclean.unclean, true); assert.deepEqual(unclean.rows.map(r => r.kind), ['enter', 'comicStart']);
  assert.equal(takeHuntDiary(s1), null, 'cleared: nothing the second time'); assert.equal(s1.size(), 0);
  const s2 = memory(), d2 = createHuntDiary({ storage: s2 });
  d2.enter(0); d2.note('exit');
  assert.equal(takeHuntDiary(s2).unclean, false, 'left the normal way');
  assert.equal(takeHuntDiary(memory()), null, 'nothing recorded: nothing sent');
});

void test('diary: a storage that throws never stops the game', () => {
  const bad = { getItem() { throw new Error('denied'); }, setItem() { throw new Error('full'); }, removeItem() { throw new Error('denied'); } };
  const d = createHuntDiary({ storage: bad });
  assert.doesNotThrow(() => { d.enter(0); d.frame(20000, 16, true); d.note('lost'); });
  assert.equal(takeHuntDiary(bad), null);
  assert.doesNotThrow(() => createHuntDiary({ storage: null }).enter(0));
});

void test('diary: only the allowlisted kinds and numbers leave the phone (no account, token, chat or text)', () => {
  const out = normalizeHuntDiag({ actionId: 'immersive_hunt_diag', timestamp: 1, unclean: true, account: 'x', token: 'y',
    rows: [{ kind: 'tick', fps: 30, chat: 'hello', accountId: 2000038, shot: 'N7' }, { kind: 'whatever', fps: 1 }, { kind: 'lost', shot: '<script>' }] });
  assert.deepEqual(out, { actionId: 'immersive_hunt_diag', timestamp: 1, unclean: true, rows: [{ kind: 'tick', fps: 30, shot: 'N7' }, { kind: 'lost' }] });
  assert.equal(normalizeHuntDiag({ actionId: 'other', timestamp: 1, rows: [{ kind: 'tick' }] }), null);
  assert.equal(normalizeHuntDiag({ actionId: 'immersive_hunt_diag', timestamp: 1, rows: [] }), null);
  assert.equal(normalizeHuntDiag({ actionId: 'immersive_hunt_diag', rows: [{ kind: 'tick' }] }), null, 'no timestamp');
  assert.equal(normalizeHuntDiag({ actionId: 'immersive_hunt_diag', timestamp: 1, rows: Array.from({ length: 40 }, () => ({ kind: 'tick' })) }).rows.length, 20);
});

void test('server: any account\'s diary is written to the existing rolling file (not only canary); the off switch still stops it', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'hunt-diary-'));
  try {
    const registry = JSON.parse(readFileSync(new URL('../ops/ro-stack/web-experience/action-registry.json', import.meta.url), 'utf8'));
    const file = path.join(dir, 'web-experience-telemetry.ndjson');
    const sink = createProductionTelemetry({ registry, enabled: true, canaryAccountIds: [3], rollingFilePath: file });
    const diag = { actionId: 'immersive_hunt_diag', timestamp: 5, unclean: true, rows: [{ kind: 'enter' }, { kind: 'tick', fps: 12, worstMs: 900, accountId: 2000038 }] };
    assert.equal(sink.record(diag, { accountId: 2000038 }).accepted, true, 'a player outside the canary list');
    assert.equal(sink.record({ ...diag, rows: [{ kind: 'nope' }] }, { accountId: 2000038 }).accepted, false, 'nothing allowlisted: rejected');
    await sink.close?.();
    const written = (await readdir(dir)).filter(n => n.startsWith('web-experience-telemetry-')); // the sink day-stamps the file name
    assert.equal(written.length, 1);
    const lines = (await readFile(path.join(dir, written[0]), 'utf8')).trim().split('\n').map(l => JSON.parse(l)).filter(l => l.actionId === 'immersive_hunt_diag');
    assert.equal(lines.length, 1); assert.equal(lines[0].unclean, true); assert.deepEqual(lines[0].rows, [{ kind: 'enter' }, { kind: 'tick', fps: 12, worstMs: 900 }]);
    assert.ok(!JSON.stringify(lines[0]).includes('2000038'), 'no account in the line');
    const off = createProductionTelemetry({ registry, enabled: false, rollingFilePath: path.join(dir, 'off.ndjson') });
    assert.equal(off.record(diag, { accountId: 3 }).accepted, false, 'telemetry off: not written');
    await off.close?.();
  } finally { await rm(dir, { recursive: true, force: true }); }
});
