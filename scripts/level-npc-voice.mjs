// 統一響度：每段量一次，調到約 -18 LUFS、峰值不超過 -1 dB，寫到 <資料夾>/loud/（原檔不動）；量到的數字記在 loud.json，可續跑。
// node scripts/level-npc-voice.mjs <資料夾> <ffmpeg>。打包時有 loud/ 就用調好的（pack-npc-fixed-voice.mjs）。
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const TARGET = -18, PEAK = -1, MOST = 24; // LUFS、dB、最多加減幾 dB（太小聲的多半是氣音，再加就是雜訊）
export const gainOf = lufs => Math.max(-MOST, Math.min(MOST, TARGET - lufs));
export function readLoudness(log) { const end = log.slice(log.lastIndexOf('Summary')), lufs = Number(/I:\s+(-?[\d.]+) LUFS/.exec(end)?.[1]), peak = Number(/Peak:\s+(-?[\d.]+) dBFS/.exec(end)?.[1]); return Number.isFinite(lufs) && Number.isFinite(peak) && lufs > -70 ? { lufs, peak } : null; }
const run = (ffmpeg, args) => new Promise((done, bad) => { const child = spawn(ffmpeg, ['-hide_banner', '-nostats', '-y', ...args], { windowsHide: true }); let log = ''; child.stderr.on('data', d => { log += d; }); child.on('error', bad); child.on('close', code => (code === 0 ? done(log) : bad(new Error(`ffmpeg ${code}`)))); });
export const measure = async (ffmpeg, file) => readLoudness(await run(ffmpeg, ['-i', file, '-af', 'ebur128=peak=true', '-f', 'null', '-']));
export async function level(ffmpeg, file, out) {
  const was = await measure(ffmpeg, file), gain = was ? gainOf(was.lufs) : 0, temp = out + '.tmp.ogg'; // 太短量不到（不到 0.4 秒）：照原樣
  await run(ffmpeg, ['-i', file, '-map_metadata', '-1', '-af', `volume=${gain.toFixed(2)}dB,alimiter=limit=${10 ** ((PEAK - 1) / 20)}:level=false:attack=2:release=40`, '-c:a', 'libopus', '-b:a', '32k', '-ac', '1', '-ar', '48000', '-fflags', '+bitexact', '-flags:a', '+bitexact', temp]);
  renameSync(temp, out); return { ...was, gain: Math.round(gain * 100) / 100 };
}

if (process.argv[1] && fileURLToPath(import.meta.url).toLowerCase() === resolve(process.argv[1]).toLowerCase()) {
  const [dir, ffmpeg] = process.argv.slice(2); if (!dir || !ffmpeg) throw new Error('Usage: node scripts/level-npc-voice.mjs <資料夾> <ffmpeg>'); mkdirSync(join(dir, 'loud'), { recursive: true });
  const book = join(dir, 'loud.json'), done = existsSync(book) ? JSON.parse(readFileSync(book, 'utf8')) : {}, save = () => { writeFileSync(book + '.tmp', JSON.stringify(done)); renameSync(book + '.tmp', book); };
  const files = [...new Set(JSON.parse(readFileSync(join(dir, '索引.json'), 'utf8')).jobs.map(job => job.file))].filter(file => existsSync(join(dir, file)) && !(done[basename(file)] && existsSync(join(dir, 'loud', basename(file))))), total = files.length; let failed = 0;
  await Promise.all(Array.from({ length: 4 }, async () => { for (let file; (file = files.shift());) { try { done[basename(file)] = await level(ffmpeg, join(dir, file), join(dir, 'loud', basename(file))); } catch (error) { failed++; console.error(file, error.message); } if (files.length % 500 === 0) save(); } }));
  save(); console.log(JSON.stringify({ levelled: total - failed, failed })); if (failed) process.exitCode = 1;
}
