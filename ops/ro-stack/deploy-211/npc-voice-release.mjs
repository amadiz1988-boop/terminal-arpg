import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { validCaptionStarts } from '../dashboard/npc-caption-timing.mjs';

const indexPath = '.local/ro-stack/npc-chat/fixed-voice.json';
const audioPath = /^public\/ro\/audio\/npc-fixed\/([a-f0-9]{64})\.ogg$/;
const CALL = /^(?:[喵嗚咕嚕～\p{P}\s]+|哈[—～\p{P}\s]+)$/u; // 貓叫、哈氣
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const need = (condition, error) => { if (!condition) throw new Error(error); };

// 只認清單釘住的音檔和字幕索引；開關（npc-chat/config.json）不在這裡，放好檔案之後才由人打開
export function verifyNpcVoiceRelease(candidate, inventoryPath, inventorySha) {
  const metadata = readFileSync(inventoryPath);
  need(sha(metadata) === inventorySha.toLowerCase(), 'NPC_VOICE_INVENTORY_HASH');
  const inventory = JSON.parse(metadata);
  const files = new Map();
  const readCandidate = (path, pin) => {
    const bytes = readFileSync(join(candidate, path));
    const digest = sha(bytes);
    need(bytes.length === pin?.bytes && digest === pin.sha256, 'NPC_VOICE_FILE_HASH:' + path);
    files.set(path, digest);
    return bytes;
  };

  const audio = Object.entries(inventory.audio_manifest ?? {});
  need(audio.length > 0 && audio.length === inventory.audio_files, 'NPC_VOICE_AUDIO_COUNT');
  let audioBytes = 0;
  for (const [path, pin] of audio) {
    need(audioPath.exec(path)?.[1] === pin?.sha256 && typeof pin?.sha256 === 'string', 'NPC_VOICE_PATH:' + path);
    const bytes = readCandidate(path, pin);
    need(bytes.subarray(0, 4).toString() === 'OggS' &&
      bytes.subarray(0, 64).includes('OpusHead'), 'NPC_VOICE_NOT_OPUS:' + path);
    audioBytes += bytes.length;
  }
  need(audioBytes === inventory.audio_bytes, 'NPC_VOICE_AUDIO_SIZE');

  const { voices, clips, tap } = JSON.parse(readCandidate(indexPath, inventory.private_caption_index));
  need(voices && typeof voices === 'object' && Array.isArray(clips) &&
    clips.length === inventory.caption_lines, 'NPC_VOICE_CAPTION_COUNT');
  const referenced = new Set(), lines = new Set();
  for (const clip of clips) {
    const { npc_id, text, reference_id, sha256, captionStarts } = clip;
    const path = 'public/ro/audio/npc-fixed/' + sha256 + '.ogg';
    const key = JSON.stringify([String(npc_id), text]);
    need((typeof npc_id === 'string' || typeof npc_id === 'number') &&
      Object.hasOwn(voices, npc_id) && voices[npc_id] === reference_id &&
      /^[a-f0-9]{32}$/.test(reference_id) && files.has(path) &&
      typeof text === 'string' && /[^\p{P}\s]/u.test(text) &&
      (!Object.hasOwn(clip, 'captionStarts') || validCaptionStarts(text, captionStarts)) && !lines.has(key), 'NPC_VOICE_INVALID_CAPTION');
    referenced.add(path);
    lines.add(key);
  }
  need(referenced.size === audio.length, 'NPC_VOICE_UNREFERENCED_AUDIO');

  if (tap !== undefined) { // 走動居民被搭話時的台詞：每一種情況、每一句都要有錄音（使用者 12/30：點了就要出聲）。只有標點的不念；動物只叫、不錄
    const path = `public/ro/data/town-tap.${tap}.json`, silent = [];
    need(/^[a-f0-9]{64}$/.test(tap) && inventory.town_tap?.sha256 === tap, 'NPC_VOICE_TOWN_TAP');
    for (const [id, kinds] of Object.entries(JSON.parse(readCandidate(path, inventory.town_tap)))) for (const [kind, texts] of Object.entries(kinds)) texts.forEach((text, k) => {
      if (/[^\p{P}\s]/u.test(text) && !CALL.test(text) && !lines.has(JSON.stringify([id, text]))) silent.push(`${id} ${kind} ${k}`);
    });
    need(silent.length === 0, `NPC_VOICE_SILENT_LINES:${silent.length}:${silent.slice(0, 10).join('、')}`); // 只報編號，不印台詞
  }

  return Object.fromEntries(files);
}

if (process.argv[1] && fileURLToPath(import.meta.url).toLowerCase() === resolve(process.argv[1]).toLowerCase()) {
  try { console.log(JSON.stringify(verifyNpcVoiceRelease(...process.argv.slice(2)))); }
  catch (error) { console.error(error.message); process.exitCode = 1; }
}
