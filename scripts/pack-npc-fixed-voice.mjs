import { createHash } from 'node:crypto';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { isAbsolute, join, relative, resolve } from 'node:path';

// Run into a separate release staging directory. The live dashboard never runs this script.
const [indexDir, voiceFile, output] = process.argv.slice(2);
if (!indexDir || !voiceFile || !output) throw new Error('Usage: node scripts/pack-npc-fixed-voice.mjs <index-dir> <npc-voices.json> <staging-dir>');
const source = resolve(indexDir);
const stage = resolve(output);
const audio = join(stage, 'public', 'ro', 'audio', 'npc-fixed');
const manifest = join(stage, 'runtime', 'npc-chat');
const json = async path => JSON.parse(await readFile(path, 'utf8'));
const { jobs } = await json(join(source, '索引.json'));
const voices = await json(voiceFile);
const clips = [];
const missing = [];
const written = new Set();
await mkdir(audio, { recursive: true });
await mkdir(manifest, { recursive: true });
for (const { npc_id, text, reference_id, file } of jobs) {
  if (!Object.hasOwn(voices, npc_id) || voices[npc_id] !== reference_id || !/^[a-f0-9]{32}$/.test(reference_id)) {
    throw new Error('NPC voice mapping mismatch: ' + npc_id);
  }
  if (typeof text !== 'string' || !/[^\p{P}\s]/u.test(text)) continue;
  const path = resolve(source, file);
  const rel = relative(source, path);
  if (!rel || rel.startsWith('..') || isAbsolute(rel) || !rel.endsWith('.ogg')) throw new Error('Invalid NPC clip path');
  let bytes;
  try { bytes = await readFile(path); } catch (error) { if (error.code === 'ENOENT') { missing.push(file); continue; } throw error; }
  if (bytes.length < 128 || bytes.toString('ascii', 0, 4) !== 'OggS' || !bytes.subarray(0, 64).includes('OpusHead')) throw new Error('Invalid Opus clip: ' + file);
  const sha256 = createHash('sha256').update(bytes).digest('hex');
  if (!written.has(sha256)) {
    await writeFile(join(audio, sha256 + '.ogg'), bytes);
    written.add(sha256);
  }
  clips.push({ npc_id, text, reference_id, sha256 });
}
const temp = join(manifest, 'fixed-voice.json.tmp');
await writeFile(temp, JSON.stringify({ voices, clips }) + '\n');
await rename(temp, join(manifest, 'fixed-voice.json'));
await writeFile(join(stage, 'missing-clips.json'), JSON.stringify(missing) + '\n');
console.log(JSON.stringify({ missing: missing.length, indexed: jobs.length, staged: clips.length, files: written.size }));
