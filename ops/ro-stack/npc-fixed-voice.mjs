import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

// Private manifest. Audio bytes use the dashboard's existing /ro static delivery.
export async function loadNpcFixedVoice(dir, warn = console.warn) {
  try {
    const { voices, clips } = JSON.parse(await readFile(join(dir, 'fixed-voice.json'), 'utf8'));
    const byNpc = new Map();
    for (const { npc_id, text, reference_id, sha256 } of clips) {
      if (!Object.hasOwn(voices, npc_id) || voices[npc_id] !== reference_id ||
          !/^[a-f0-9]{32}$/.test(reference_id) || !/^[a-f0-9]{64}$/.test(sha256) ||
          typeof text !== 'string' || !/[^\p{P}\s]/u.test(text)) continue;
      if (!byNpc.has(npc_id)) byNpc.set(npc_id, new Map());
      byNpc.get(npc_id).set(text, sha256);
    }
    return (id, text) => {
      const sha = byNpc.get(String(id))?.get(text);
      return sha ? `/ro/audio/npc-fixed/${sha}.ogg` : undefined;
    };
  } catch (error) {
    warn('npc fixed voice manifest unavailable', error?.code ?? error?.name);
    return undefined;
  }
}
