// G8L-211 plan B (B2): the sounds Legacy plays for the files in the tree, read from the files' own reference tables, not listed by hand.
// Legacy asks for a wav only by a name some client file holds: an ACT's sound table, indexed by each frame's sound (Loaders/Action.js:48-55, :144;
// played by Renderer/Entity/EntitySound.js:65, the name 'atk' being the weapon's swing sound, :51-58) and an RSW's sound objects (Loaders/World.js:217-227;
// played by Renderer/Map/Sounds.js:43). Audio/SoundManager.js:70 reads data/wav/<name>.
import { readFileSync } from 'node:fs';
import { decodeAct } from './ro-client-image.mjs';
import { clientFile } from './odin-rbl-assets.mjs';
import { legacyWorldSounds } from './rbl-ground-legacy.mjs';
import { rblKey } from '../../ops/ro-stack/dashboard/rbl-client-static.mjs';

const ATK = 'atk';
const wavKey = name => rblKey(`data/wav/${name}`);

// The wav names an ACT's frames point at (a sound table entry no frame uses is never played).
export function actSounds(bytes) {
  const act = decodeAct(bytes), names = new Set();
  for (const action of act.actions) for (const frame of action.frames) {
    if (frame.sound < 0) continue;
    const name = act.sounds[frame.sound];
    if (name === undefined) throw new Error(`ACT sound index ${frame.sound} is outside its table of ${act.sounds.length}`);
    if (name === '' || name === ATK) continue;
    if (!/^[\x20-\x7e]+$/.test(name)) throw new Error(`ACT sound name is not ASCII (Legacy's key would differ from the decoded one): ${JSON.stringify(name)}`);
    names.add(name);
  }
  return [...names];
}

// The wav names an RSW's sound objects hold (Legacy's own loader, run from the pinned fixture).
export const rswSounds = bytes => [...new Set(legacyWorldSounds(bytes).map(sound => sound.file).filter(Boolean))];

// Every sound the tree's ACTs and RSWs refer to: { found: keys the client holds, absent: keys it does not (Legacy gets a 404 for them in the original client too) }.
export function collectSounds({ names, manifest, clientRoot }) {
  const found = new Set(), absent = new Set();
  for (const key of names) {
    const kind = key.slice(key.lastIndexOf('.'));
    if (kind !== '.act' && kind !== '.rsw') continue;
    const bytes = readFileSync(clientFile(clientRoot, manifest.rows.get(key)));
    for (const wav of kind === '.act' ? actSounds(bytes) : rswSounds(bytes)) (manifest.rows.has(wavKey(wav)) ? found : absent).add(wavKey(wav));
  }
  const order = (a, b) => (a < b ? -1 : 1);
  return { found: [...found].sort(order), absent: [...absent].sort(order) };
}
