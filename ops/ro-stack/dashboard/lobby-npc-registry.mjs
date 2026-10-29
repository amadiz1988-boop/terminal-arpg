// Lobby NPC registry (P2-B): which films the lobby can show and how to start each one. It only
// hands out data and adapters; the lobby shell (P2-C) owns the UI, the saved choice and dispose
// timing. mount(scene, {onShockWindow}) forwards the shock-segment signal (seven sins only: only they
// have the manifest timeline; the NPC stages ignore it). Every showcase mounts with music off: the lobby never touches a music function (the
// background music follows the map, not the lobby).
//   Seven sins: read at run time from /api/auction/assets/manifest.json (same path as
//     poc/auction-v1/app.js). Video, poster, timeline, weekday and focus come from the manifest (the user's asset, never edited);
//     film-stage plays them as ambient 'full-loop' (native 8 s loop, a click calls shock()). Framing is focusMode 'subject': where the
//     character is (point and box per segment) comes from our own lobby-showcase-layout.json keyed by sin id, and is held in the middle
//     and clear of the chrome (AVOID); a sin the layout does not list (or no layout) falls back to the focus points alone.
//   NPCs: 卡普拉, 五疼遊戲, 女武神, 川普 reuse their existing stage and their own timeline.
//     Excluded: 精煉兄弟 (the user said so) and 海姆達爾 (one-shot transition, not an idle loop).
// Fail closed: a manifest with a missing or malformed field drops that sin (a bad shared field drops
// all seven); nothing is substituted, so the lobby shows an empty stage instead of a wrong film.
import {filmStage} from './film-stage.mjs';
import {valkyrieStage} from './valkyrie-film.mjs';
import {cardAlchemistStage} from './card-alchemist-film.mjs';
import {kafraFilm} from './kafra-film.mjs';
import {resolveKafraTheme, isKafraFilmTheme, takeKafraFilm} from './kafra-themes.mjs';
import {merchantFilm, merchantCheer} from './krm-frozen-shared.mjs';

const ASSET_ROOT = '/api/auction/assets/';
const KAFRA_MANIFEST = '/kafra-themes-manifest.json';
const LAYOUT = '/lobby-showcase-layout.json';
const WEEKDAYS = Object.freeze({Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6, Sun: 7});
const SAFE_PATH = /^(?!.*\.\.)[A-Za-z0-9_][A-Za-z0-9_./-]*$/;
const finite = value => typeof value === 'number' && Number.isFinite(value);
// The lobby chrome that must not cover the character (the same parts lobby-stage.css steps back and hides; the menu and hint are transient).
export const AVOID = ['#game > #topBar :is(.glass-pane, .top-bar-actions > button)', '#game .tabs', '#game > .nav-more-button', '#chatDockToggle', '#lobby .side-rail', '#lobby .lobby-controls > :not(.lobby-hint, .lobby-menu)'].join(', ');
const isPoint = value => Array.isArray(value) && value.length === 2 && value.every(v => finite(v) && v >= 0 && v <= 1);
const isBox = value => Array.isArray(value) && value.length === 4 && value.every(v => finite(v) && v >= 0 && v <= 1) && value[0] < value[2] && value[1] < value[3];
const segment = value => isPoint(value?.point) && isBox(value?.box) ? {point: value.point, box: value.box} : null;
// undefined: the layout has nothing for this sin (focus only); null: it has an entry but malformed or partial (the sin is dropped); else the subject.
function subjectOf(layout, id) {
  const entry = layout?.sins?.[id];
  if (entry === undefined) return undefined;
  const idle = segment(entry?.idle), shock = segment(entry?.shock);
  return idle && shock ? {idle, shock} : null;
}

// Weekday 1 (Mon) to 7 (Sun) of `now` in `timeZone`; null for an unknown time zone.
export function weekdayIn(timeZone, now = new Date()) {
  if (typeof timeZone !== 'string') return null;
  try { return WEEKDAYS[new Intl.DateTimeFormat('en-US', {timeZone, weekday: 'short'}).format(now)] ?? null; } catch { return null; }
}

// One fetch per page life: a good answer is kept, a failure is forgotten so the next user action may retry.
const cached = new Map();
function once(key, load) {
  if (!cached.has(key)) cached.set(key, load().catch(() => { cached.delete(key); return null; }));
  return cached.get(key);
}
const fetchJson = async url => { const response = await fetch(url); if (!response.ok) throw new Error(url); return response.json(); };
export const loadSinManifest = () => once('sins', () => fetchJson(ASSET_ROOT + 'manifest.json'));
const loadLayout = () => once('layout', () => fetchJson(LAYOUT));

// Click anywhere on the scene (not on a control) plays the shock segment at once.
function bindShock(scene, handle) {
  const onClick = event => { if (!event.target?.closest?.('button,a,input,select,textarea,[role=button]')) handle.shock(); };
  scene.addEventListener('click', onClick);
  return {...handle, dispose: () => { scene.removeEventListener('click', onClick); handle.dispose(); }};
}
const releaseVideo = video => { video.pause(); video.removeAttribute('src'); video.load(); video.remove?.(); };

function sinShowcases(manifest, layout) {
  const tl = manifest?.timeline, zone = manifest?.weekdayTimezone;
  if (!Array.isArray(manifest?.sins) || typeof zone !== 'string' || weekdayIn(zone) === null) return [];
  if (!tl || ![tl.shockAt, tl.shockHit, tl.returnAt].every(finite) || !(tl.shockAt > 0 && tl.shockAt < tl.shockHit && tl.shockHit < tl.returnAt)) return [];
  const timing = Object.freeze({shockAt: tl.shockAt, hitAt: tl.shockHit, shockEnd: tl.returnAt});
  const days = new Map();
  for (const sin of manifest.sins) days.set(sin?.weekday, days.has(sin?.weekday) ? null : sin);
  const shows = [];
  for (const [weekday, sin] of days) {
    if (!sin || !Number.isInteger(weekday) || weekday < 1 || weekday > 7 || typeof sin.name !== 'string' || !sin.name) continue;
    if (![sin.video, sin.poster].every(path => typeof path === 'string' && SAFE_PATH.test(path)) || !isPoint(sin.idleFocus) || !isPoint(sin.shockFocus)) continue;
    const id = typeof sin.id === 'string' && sin.id ? sin.id : 'sin-' + weekday;
    const subject = subjectOf(layout, id);
    if (subject === null) continue;
    const film = {id, src: ASSET_ROOT + sin.video, poster: ASSET_ROOT + sin.poster};
    shows.push({
      id, kind: 'sin', label: sin.name, weekday,
      mount: async (scene, {onShockWindow} = {}) => bindShock(scene, filmStage(scene, {film, timing, ambient: 'full-loop', music: false, className: 'lobby', focus: {idle: sin.idleFocus, shock: sin.shockFocus}, focusMode: 'subject', subject, avoid: AVOID, onShockWindow})),
    });
  }
  return shows.sort((a, b) => a.weekday - b.weekday);
}

const NPCS = Object.freeze([
  {id: 'kafra', label: '卡普拉', mount: async scene => {
    const manifest = await once('kafra', () => fetchJson(KAFRA_MANIFEST));
    const theme = resolveKafraTheme(manifest, null);
    const pick = isKafraFilmTheme(manifest, theme) ? takeKafraFilm(manifest, theme, null) : null;
    if (!pick) return null;
    const video = kafraFilm(pick, scene, {music: false});
    scene.classList.add('kafra-film-scene'); scene.prepend(video);
    return bindShock(scene, {video, shock: () => video.kafraShock(), dispose: () => { video.merchantCleanup(); releaseVideo(video); }});
  }},
  {id: 'card-alchemist', label: '五疼遊戲', mount: async scene => bindShock(scene, cardAlchemistStage(scene, {music: false}))},
  {id: 'valkyrie', label: '女武神', mount: async scene => bindShock(scene, valkyrieStage(scene, {music: false}))},
  {id: 'merchant', label: '川普', mount: async scene => {
    const video = merchantFilm({music: false});
    scene.prepend(video);
    return bindShock(scene, {video, shock: () => merchantCheer(video), dispose: () => { video.merchantCleanup(); releaseVideo(video); }});
  }},
].map(npc => Object.freeze({...npc, kind: 'npc'})));

// Showcases in menu order: today's rotation first, then the seven sins by weekday, then the NPCs.
// No sins at all (manifest missing or broken) means no rotation entry either.
export async function listShowcases() {
  const sins = sinShowcases(await loadSinManifest(), await loadLayout());
  return [...(sins.length ? [{id: 'rotate', kind: 'rotate', label: '今日輪替'}] : []), ...sins, ...NPCS];
}

// pick('rotate') = the sin of today's Taipei weekday (the manifest's weekdayTimezone); pick(id) = that
// showcase; anything unknown or not valid right now = null (the caller shows an empty stage).
export async function pick(id, {now = new Date()} = {}) {
  const manifest = await loadSinManifest();
  const sins = sinShowcases(manifest, await loadLayout());
  if (id === 'rotate') { const day = weekdayIn(manifest?.weekdayTimezone, now); return sins.find(sin => sin.weekday === day) ?? null; }
  return sins.find(sin => sin.id === id) ?? NPCS.find(npc => npc.id === id) ?? null;
}
