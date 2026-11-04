// Job change film: 女武神 (Valkyrie). Five 8 s silent films (private local assets, not in Git):
//   0.0 to 5.0 s  ambient loop (idle, welcoming gesture, idle)
//   5.0 to 8.0 s  shock segment (flash, light wings, feather burst), then back to idle.
// Each open picks a random Valkyrie, never the same one twice in a row (stored per browser),
// matching the Kafra rotation. Shock plays on open and after a confirmed job change.
// Presentation only: never reads or changes job change state. Playback lives in film-stage.mjs.
import {filmStage} from './film-stage.mjs';
const ROOT = '/assets/ui-themes/valkyrie/';
// SHA256 prefix of the private bytes (not in Git). The HTTP handler refuses the
// immutable cache unless the file's digest still starts with this prefix.
const VALKYRIE_HASH = Object.freeze({
  v1: '956202c524dc8e93', v1Poster: '7524939d6762e331',
  v2: '5f992c7df7b25923', v2Poster: 'c30691b8cd34d126',
  v3: '35c66aab8895db11', v3Poster: '718ce485b6998f6a',
  v4: '79c51e7954c2ff84', v4Poster: 'fa1470c5cffda27e',
  v5: '7a7932bedf0ccf2d', v5Poster: '733bfedd10108054',
  bgm: 'b35ca8c0a385d5f5',
});
// Four Symbols plus Qilin; each carries its own accent for the glass window and banner.
export const VALKYRIE_FILMS = Object.freeze([
  {id: 'v1', label: '青龍', accent: '46 160 130'}, {id: 'v2', label: '白虎', accent: '84 104 140'},
  {id: 'v3', label: '朱雀', accent: '205 70 50'}, {id: 'v4', label: '玄武', accent: '40 95 85'}, {id: 'v5', label: '麒麟', accent: '200 150 40'},
].map(f => Object.freeze({...f,
  src: ROOT + 'valkyrie-' + f.id + '.' + VALKYRIE_HASH[f.id] + '.mp4',
  poster: ROOT + 'valkyrie-' + f.id + '-poster.' + VALKYRIE_HASH[f.id + 'Poster'] + '.jpg'})));
export const VALKYRIE_TIMING = Object.freeze({loopEnd: 4.92, shockAt: 5.0, hitAt: 5.18, shockEnd: 7.35});
// Background music: user-supplied 轉職BGM, looped while the service is open. A 2 s fade-in runs
// once in script (not baked into the file) so later loops restart at full level.
export const VALKYRIE_BGM = Object.freeze({src: ROOT + 'valkyrie-bgm.' + VALKYRIE_HASH.bgm + '.mp3', fadeMs: 2000});
const LAST_KEY = 'valkyrie-film-last';

export function pickValkyrie(storage = globalThis.localStorage, random = Math.random) {
  let last = null; try { last = storage?.getItem(LAST_KEY); } catch { /* storage unavailable */ }
  const pool = VALKYRIE_FILMS.filter(f => f.id !== last);
  const pick = pool[Math.floor(random() * pool.length) % pool.length];
  try { storage?.setItem(LAST_KEY, pick.id); } catch { /* storage unavailable */ }
  return pick;
}

export function valkyrieStage(scene, {pick = pickValkyrie(), music = true, shockPolicy} = {}) {
  return filmStage(scene, {
    film: pick, timing: VALKYRIE_TIMING, bgm: VALKYRIE_BGM, music, shockPolicy, className: 'valkyrie',
    banner: [{tag: 'span', cls: 'role', text: '轉職導師'}, {tag: 'strong', cls: 'name', text: '女武神'}, {tag: 'span', cls: 'style', text: pick.label}],
  });
}
