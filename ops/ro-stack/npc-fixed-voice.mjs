import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { validCaptionStarts } from './dashboard/npc-caption-timing.mjs';

// Private manifest. Audio bytes use the dashboard's existing /ro static delivery.
export async function loadNpcFixedVoice(dir, warn = console.warn) {
  try {
    const { voices, clips, tap } = JSON.parse(await readFile(join(dir, 'fixed-voice.json'), 'utf8'));
    const byNpc = new Map();
    if (!voices || typeof voices !== 'object' || !Array.isArray(clips)) throw new TypeError('Invalid NPC voice manifest');
    for (const clip of clips) {
      if (!clip || typeof clip !== 'object') continue;
      const { npc_id, text, reference_id, sha256, captionStarts } = clip;
      if (typeof npc_id !== 'string' && typeof npc_id !== 'number') continue;
      const id = String(npc_id);
      if (!Object.hasOwn(voices, npc_id) || voices[npc_id] !== reference_id ||
          !/^[a-f0-9]{32}$/.test(reference_id) || !/^[a-f0-9]{64}$/.test(sha256) ||
          typeof text !== 'string' || !/[^\p{P}\s]/u.test(text)) continue;
      if (!byNpc.has(id)) byNpc.set(id, new Map());
      byNpc.get(id).set(text, { audioUrl: `/ro/audio/npc-fixed/${sha256}.ogg`,
        ...(validCaptionStarts(text, captionStarts) ? { captionStarts } : {}) });
    }
    return Object.assign((id, text) => byNpc.get(String(id))?.get(text), {
      words: /^[a-f0-9]{64}$/.test(tap) ? `/ro/data/town-tap.${tap}.json` : null, // 走動居民被搭話時的台詞檔（私有，不在倉庫）：寫在同一份索引，文字和錄音一起換
      voice: id => (Object.hasOwn(voices, id) && /^[a-f0-9]{32}$/.test(voices[id]) ? voices[id] : null), // 這位配到的模型：現場想的話也用同一個聲音（npc-live-voice.mjs）
    });
  } catch (error) {
    warn('npc fixed voice manifest unavailable', error?.code ?? error?.name);
    return undefined;
  }
}
