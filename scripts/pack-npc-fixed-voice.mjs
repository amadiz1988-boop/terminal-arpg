import { createHash } from 'node:crypto';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { validCaptionStarts } from '../ops/ro-stack/dashboard/npc-caption-timing.mjs';
import { decodeCaptionPcm, estimateCaptionStarts } from './lib/npc-caption-silence.mjs';
import { basename, isAbsolute, join, relative, resolve } from 'node:path';
import { existsSync } from 'node:fs';

// Run into a separate release staging directory. The live dashboard never runs this script.
const [indexDir, voiceFile, output, ffmpeg = process.env.NPC_CAPTION_FFMPEG, townTap] = process.argv.slice(2);
if (!indexDir || !voiceFile || !output) throw new Error('Usage: node scripts/pack-npc-fixed-voice.mjs <index-dir> <npc-voices.json> <staging-dir> [ffmpeg] [town-tap.json]');
const source = resolve(indexDir);
const stage = resolve(output);
const audio = join(stage, 'public', 'ro', 'audio', 'npc-fixed');
const manifest = join(stage, '.local', 'ro-stack', 'npc-chat');
const json = async path => JSON.parse(await readFile(path, 'utf8'));
const { jobs } = await json(join(source, '索引.json'));
const voices = await json(voiceFile);
const loud = existsSync(join(source, 'loud')); // 調過響度的（level-npc-voice.mjs）：有這個資料夾就只用調好的
const clips = [];
const missing = [];
const written = new Map();
const timingJobs = new Set();
let timings = 0, stale = 0;
await mkdir(audio, { recursive: true });
await mkdir(manifest, { recursive: true });
for (const { npc_id, text, reference_id, file, when } of jobs) {
  if (!/^[a-f0-9]{32}$/.test(reference_id)) throw new Error('Invalid NPC voice: ' + npc_id);
  if (!Object.hasOwn(voices, npc_id) || voices[npc_id] !== reference_id) { stale++; continue; } // 換了聲音或停用：舊的不播
  if (typeof text !== 'string' || !/[^\p{P}\s]/u.test(text)) continue;
  const path = resolve(source, file);
  const rel = relative(source, path);
  if (!rel || rel.startsWith('..') || isAbsolute(rel) || !rel.endsWith('.ogg')) throw new Error('Invalid NPC clip path');
  let bytes;
  try { bytes = await readFile(path); } catch (error) { if (error.code === 'ENOENT') { missing.push(file); continue; } throw error; }
  if (bytes.length < 128 || bytes.toString('ascii', 0, 4) !== 'OggS' || !bytes.subarray(0, 64).includes('OpusHead')) throw new Error('Invalid Opus clip: ' + file);
  const recorded = createHash('sha256').update(bytes).digest('hex'); // 時間資料綁的是原錄音；調響度不改長短
  if (loud) { try { bytes = await readFile(join(source, 'loud', basename(path))); } catch (error) { if (error.code === 'ENOENT') { missing.push(file); continue; } throw error; } }
  const sha256 = createHash('sha256').update(bytes).digest('hex');
  if (!written.has(sha256)) {
    await writeFile(join(audio, sha256 + '.ogg'), bytes);
    written.set(sha256, bytes.length);
  }
  let starts, from;
  try {
    const sidecar = await json(path + '.timing.json');
    if (sidecar.sha256 === recorded && sidecar.text === text && sidecar.reference_id === reference_id &&
        validCaptionStarts(text, sidecar.starts)) { starts = sidecar.starts; from = sidecar.source ?? 'fish'; }
  } catch (error) { if (error.code !== 'ENOENT' && !(error instanceof SyntaxError)) throw error; }
  const clip = { npc_id, text, reference_id, sha256, ...(when && { when }) }; // when：劇情條件（章節、選擇）原樣帶著，何時能說由劇情那邊判斷
  if (starts) { clip.captionStarts = starts; clip.captionSource = from; timings++; }
  clips.push(clip);
  if (!starts && ffmpeg) {
    const job = decodeCaptionPcm(ffmpeg, bytes).then(pcm => {
      const estimate = estimateCaptionStarts(text, pcm);
      if (validCaptionStarts(text, estimate)) {
        clip.captionStarts = estimate; clip.captionSource = 'silence'; timings++;
      }
    }).catch(() => {}).finally(() => timingJobs.delete(job));
    timingJobs.add(job);
    if (timingJobs.size >= 4) await Promise.race(timingJobs);
  }
}
await Promise.all(timingJobs);
let tap = null; // 走動居民被搭話時的台詞（私有）：檔名帶雜湊、寫進同一份索引，文字和錄音一起換
if (townTap) { const bytes = await readFile(townTap), sha256 = createHash('sha256').update(bytes).digest('hex'), dir = join(stage, 'public', 'ro', 'data'); await mkdir(dir, { recursive: true }); await writeFile(join(dir, `town-tap.${sha256}.json`), bytes); tap = { bytes: bytes.length, sha256 }; }
const temp = join(manifest, 'fixed-voice.json.tmp');
const index = JSON.stringify({ voices, clips, ...(tap && { tap: tap.sha256 }) }) + '\n';
await writeFile(temp, index);
await rename(temp, join(manifest, 'fixed-voice.json'));
await writeFile(join(stage, 'missing-clips.json'), JSON.stringify(missing) + '\n');
// deploy-211/npc-voice-release.mjs 的核對清單
const inventory = JSON.stringify({ audio_files: written.size, caption_lines: clips.length, audio_bytes: [...written.values()].reduce((a, b) => a + b, 0),
  ...(tap && { town_tap: tap }),
  private_caption_index: { bytes: Buffer.byteLength(index), sha256: createHash('sha256').update(index).digest('hex') },
  audio_manifest: Object.fromEntries([...written].toSorted().map(([sha256, bytes]) => [`public/ro/audio/npc-fixed/${sha256}.ogg`, { bytes, sha256 }])) }, null, 1) + '\n';
await writeFile(join(stage, 'inventory.json'), inventory);
console.log(JSON.stringify({ missing: missing.length, stale, indexed: jobs.length, staged: clips.length, files: written.size, timings, inventory: createHash('sha256').update(inventory).digest('hex') }));
