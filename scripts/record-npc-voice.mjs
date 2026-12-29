// 補錄 plan-npc-voice.mjs 列出的句子（資料夾/索引.json 裡還沒有音檔的）。金鑰從標準輸入讀，不印、不寫檔。
// node scripts/record-npc-voice.mjs <資料夾> [最多幾句] [同時幾句]。可以隨時中斷再跑：錄好的不重錄；一句最多自動重試 2 次；額度、權限、流量被拒就整批停下。
import { appendFileSync, existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { recordLine } from './generate-npc-fixed-voice.mjs';

const STOP = new Set([401, 402, 403]);
export async function recordAll({ jobs, record, atOnce = 4, tries = 3, wait = ms => new Promise(done => setTimeout(done, ms)), note = () => {} }) {
  const queue = [...new Map(jobs.map(job => [job.file, job])).values()], failed = []; let done = 0, stopped = null;
  async function worker() {
    for (let job; !stopped && (job = queue.shift());) for (let n = 1; ; n++) {
      try { const made = await record(job); done++; note({ ok: true, ...job, bytes: made?.bytes }); break; } catch (error) {
        if (STOP.has(error?.status)) { stopped = error.message; failed.push({ ...job, error: error.message }); break; }
        if (n >= tries || stopped) { failed.push({ ...job, error: error?.message ?? String(error) }); note({ ok: false, ...job, error: error?.message }); if (error?.status === 429) stopped = error.message; break; }
        await wait(error?.status === 429 ? 30000 * n : 2000 * n);
      }
    }
  }
  await Promise.all(Array.from({ length: atOnce }, worker));
  return { done, failed, stopped, left: queue.length };
}

if (process.argv[1] && fileURLToPath(import.meta.url).toLowerCase() === resolve(process.argv[1]).toLowerCase()) {
  const [dir, most = Infinity, atOnce = 4] = process.argv.slice(2), key = readFileSync(0, 'utf8').trim(); if (!dir || !key) throw new Error('Usage: node scripts/record-npc-voice.mjs <資料夾> [最多幾句]，金鑰走標準輸入');
  const { jobs } = JSON.parse(readFileSync(join(dir, '索引.json'), 'utf8')), log = join(dir, '補錄紀錄.jsonl');
  const todo = [...new Map(jobs.filter(job => !existsSync(join(dir, job.file))).map(job => [job.file, job])).values()].slice(0, Number(most));
  const { done, failed, stopped, left } = await recordAll({ jobs: todo, atOnce: Number(atOnce), record: job => recordLine({ key, ...job, file: join(dir, job.file) }), note: row => appendFileSync(log, JSON.stringify({ at: new Date().toISOString(), ...row }) + '\n') });
  console.log(JSON.stringify({ done, failed: failed.length, stopped, left, chars: todo.reduce((n, job) => n + [...job.text].length, 0) })); if (failed.length || stopped) process.exitCode = 1;
}
