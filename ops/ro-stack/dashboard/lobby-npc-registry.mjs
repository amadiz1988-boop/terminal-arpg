// Lobby NPC registry (P2-B): which films the lobby can show and how to start each one. It only
// hands out data and adapters; the lobby shell (P2-C) owns the UI, the saved choice and dispose
// timing. mount(scene, {onShockWindow}) forwards the manifest shock-segment signal for sins and
// Draconia. Every showcase mounts with music off: the lobby never touches a music function (the
// background music follows the map, not the lobby).
//   Seven sins: read at run time from /api/auction/assets/manifest.json (same path as
//     poc/auction-v1/app.js). Video, poster, timeline, weekday and focus come from the manifest (the user's asset, never edited);
//     film-stage plays them as ambient 'full-loop' (native loop of the file's own length, a click calls shock()). A sin's own timeline wins over the manifest's shared one, which old sins fall back on. Framing is focusMode 'subject': where the
//     character is (face rectangle per segment, centred by its middle; the file also holds the body box, which nothing reads yet) comes from our own
//     lobby-showcase-layout.json keyed by sin id, and is held in the middle of the cover-fitted frame; a sin the layout does not list (or no layout) falls back to the focus points alone.
//     The optional shockCutout in that same layout entry is the transparent shock frame film-stage lays over the UI during the shock segment.
//   Draconia (v2, v3, v4) and Dracolina (v1, her own group): read npcs/draconia-manifest.json and npcs/draconia-manifest-r4.json through the same private route and film adapter;
//     our layout.npcs holds their measured framing and defaultShowcase selects the no-choice default.
//     Reactions (v3, v4, Dracolina; never v2): an optional manifest entry reactions [{clip, region?, startAt?}] names the clip; the layout's npcs[id].reactions[i]
//     gives the default region ([x0,y0,x1,y1], fractions of the film frame) and startAt (seconds) where the manifest leaves them out. A reaction that does not
//     validate is dropped on its own (the showcase stays). A click on the scene goes to the film's react(x, y) first; only when that declines does the old shock play.
//   Lobby batch of 25 (11/02): npcs/lobby-batch25-manifest.json is a third optional manifest read the same way; layout.lobbyGroups names the culture groups (北歐, 東方, ...) and their members in list
//     order. The lobby list has one category folder per culture, even with one character; the characters are its versions.
//     A member the manifest or layout cannot give is left out; nothing is substituted.
//   Lobby batch 2 (11/02): npcs/lobby-batch2-manifest.json is a fourth optional manifest: the 七大罪 x7 on new material (16:9 stills and 1280x720 films; the stage reads the frame size from the
//     video itself, so nothing here assumes a ratio). Their groups are layout.lobbyGroupsBatch2, listed ahead of the cultures; the sins group names the legacy one it replaces (replaces: 'sins'), which is left out of the
//     list while any member loads, so the lobby never lists two 七大罪; without the manifest (tree not deployed yet) the legacy group stays.
//   董卓 (11/07): npcs/lobby-dongzhuo2-manifest.json is optional and read as a request-scoped snapshot (a held response costs only this entry). regionsSpace 'wide' with idleCamera: its regions and clips are in the wide picture its film pans over; shockAudio true: a click's shock speaks. Both go to film-stage as they are.
//   Other NPCs: 卡普拉, 五疼遊戲, 女武神, 川普 reuse their existing stage and their own timeline.
//     Excluded: 精煉兄弟 (the user said so) and 海姆達爾 (one-shot transition, not an idle loop).
// Fail closed: a manifest with a missing or malformed field drops that sin (a bad shared field drops
// all seven); nothing is substituted, so the lobby shows an empty stage instead of a wrong film.
import {filmStage} from './film-stage.mjs';
import {valkyrieStage, VALKYRIE_FILMS, VALKYRIE_TIMING} from './valkyrie-film.mjs';
import {cardAlchemistStage, CARD_ALCHEMIST_FILM} from './card-alchemist-film.mjs';
import {kafraFilm, KAFRA_FILM_TIMING} from './kafra-film.mjs';
import {resolveKafraTheme, isKafraFilmTheme, takeKafraFilm, kafraThemes, kafraImageUrl} from './kafra-themes.mjs';
import {merchantFilm, merchantCheer} from './krm-frozen-shared.mjs';

const ASSET_ROOT = globalThis.document?.querySelector('meta[name="auction-asset-root"]')?.content || null;
const KAFRA_MANIFEST = '/kafra-themes-manifest.json';
const LAYOUT = '/lobby-showcase-layout.json';
const WEEKDAYS = Object.freeze({Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6, Sun: 7});
const SAFE_PATH = /^(?!.*\.\.)[A-Za-z0-9_][A-Za-z0-9_./-]*$/;
// Web identity migration only; the source manifest and npcs/benzaiten/* stay immutable.
const LEGACY_IDS = Object.freeze({'benzaiten:v1': 'otohime:v1'});
export const canonicalId = id => Object.hasOwn(LEGACY_IDS, id) ? LEGACY_IDS[id] : id;
const finite = value => typeof value === 'number' && Number.isFinite(value);
const isPoint = value => Array.isArray(value) && value.length === 2 && value.every(v => finite(v) && v >= 0 && v <= 1);
// The camera pivot of the shock segment (shockFocus) is the point film.py zooms about; it may sit a little outside the frame (sloth's is 0.035 past the right edge), so it gets 0.1 of room, not more.
const isPivot = value => Array.isArray(value) && value.length === 2 && value.every(v => finite(v) && v >= -0.1 && v <= 1.1);
// The layout stores the FACE rectangle [left, top, right, bottom]; the lobby holds its middle (not the body) on the screen middle, so the subject point is the face centre.
const isFace = v => Array.isArray(v) && v.length === 4 && v.every(n => finite(n) && n >= 0 && n <= 1) && v[0] < v[2] && v[1] < v[3];
const segment = (value, allowPoint) => isFace(value?.face) ? {point: [(value.face[0] + value.face[2]) / 2, (value.face[1] + value.face[3]) / 2]} : allowPoint && isPoint(value?.point) ? {point: [...value.point]} : null;
// undefined: the layout has nothing for this sin (focus only); null: it has an entry but malformed or partial (the sin is dropped); else the subject.
function subjectOf(layout, id, allowPoint = false) {
  const entry = layout?.sins?.[id];
  if (entry === undefined) return undefined;
  const idle = segment(entry?.idle, allowPoint), shock = segment(entry?.shock, allowPoint);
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
// Sins and Draconia share this: without the server-provided asset root there is no URL and no fetch.
const loadAuctionJson = (key, file) => ASSET_ROOT ? once(key, () => fetchJson(ASSET_ROOT + file)) : Promise.resolve(null);
export const loadSinManifest = () => loadAuctionJson('sins', 'manifest.json');
// An optional manifest (the Draconia second file): that it is not there (404, or something that is not JSON) is an answer and is kept for the page life, so the lobby does not ask again on every
// action; only server trouble (5xx) or no answer at all is forgotten like the others and tried again.
const loadOptionalJson = (key, file) => ASSET_ROOT ? once(key, async () => {
  const response = await fetch(ASSET_ROOT + file);
  if (response.status >= 500) throw new Error(file);
  return response.ok ? response.json().catch(() => null) : null;
}) : Promise.resolve(null);
const loadLayout = () => once('layout', () => fetchJson(LAYOUT));
let heroesRequest = null;
function loadHeroes() {
  const promise = loadOptionalJson('lobby-heroes', 'npcs/lobby-heroes-manifest.json');
  if (heroesRequest?.promise !== promise) {
    const request = {promise, settled: false};
    heroesRequest = request;
    void promise.then(value => { request.value = value; request.settled = true; });
  }
  return heroesRequest;
}
// Capture only at a public entry. Both values below belong to this request, including a failed null.
async function captureHeroes({includeHeroes = false, start = false} = {}) {
  const heroLoad = start || includeHeroes ? loadHeroes() : heroesRequest;
  const settledHeroes = heroLoad?.settled ? heroLoad.value : null;
  const heroes = includeHeroes ? await (heroLoad ?? loadHeroes()).promise : null;
  return {heroes: heroes ?? settledHeroes, heroLoad, ready: heroLoad && !heroLoad.settled ? heroLoad.promise : null};
}
// 董卓's manifest is optional and is never awaited on the shared path: each public entry captures it once (a failure is null) and hands that on; only a choice of this entry, or a complete list, waits for the answer.
const DONGZHUO2 = 'dongzhuo2:v1';
let dongzhuo2Request = null;
function loadDongzhuo2() {
  const promise = loadOptionalJson('lobby-dongzhuo2', 'npcs/lobby-dongzhuo2-manifest.json');
  if (dongzhuo2Request?.promise !== promise) {
    const request = {promise, settled: false};
    dongzhuo2Request = request;
    void promise.then(value => { request.value = value; request.settled = true; });
  }
  return dongzhuo2Request;
}
async function captureDongzhuo2({start = false, wait = false} = {}) {
  const request = start || wait ? loadDongzhuo2() : dongzhuo2Request;
  const dongzhuo2 = wait ? await request.promise : request?.settled ? request.value : null;
  return {dongzhuo2, dongzhuo2Ready: request && !request.settled ? request.promise : null};
}

export const SHOCK_CLICK_COOLDOWN_MS = 5000;
let lastShockEnd = -Infinity;
// Media clocks report completion, not a wall-clock estimate of the clip length. A blocked attempt is dropped, never queued.
function playbackPolicy({canShock = () => true, onClickOutcome} = {}, timing) {
  let active = false, pending = false;
  const finish = () => { if (active) lastShockEnd = Date.now(); active = pending = false; };
  const allowed = () => canShock();
  const check = time => {
    if (!allowed()) { finish(); return false; }
    if (time >= timing.shockAt && time < timing.shockEnd) { active = true; pending = false; }
    else if (!pending) finish();
    return true;
  };
  const notify = kind => onClickOutcome?.({kind});
  return {check, finish, notify, click: handle => {
    if (!allowed()) { notify('ignored'); return; }
    check(handle.video.currentTime);
    if (active || Date.now() - lastShockEnd < SHOCK_CLICK_COOLDOWN_MS) { notify('cooldown'); return; }
    handle.shock(); active = true; pending = handle.video.readyState < 1;
    notify('shock');
  }};
}
// Reactions keep their existing precedence and are not subject to the shock click cooldown.
function bindShock(scene, handle, policy) {
  // Only a click's shock may speak, and only inside the click: iOS starts sound in the gesture alone.
  const clicked = {...handle, shock: () => handle.shock({audible: true})};
  const onClick = event => {
    if (event.target?.closest?.('button,a,input,select,textarea,[role=button]')) return;
    if (handle.react?.(event.clientX, event.clientY)) { policy.notify('reaction'); return; }
    policy.click(clicked);
  };
  const observe = () => policy.check(handle.video.currentTime);
  handle.video.addEventListener?.('timeupdate', observe);
  scene.addEventListener('click', onClick);
  return {...handle, dispose: () => { policy.finish(); handle.video.removeEventListener?.('timeupdate', observe); scene.removeEventListener('click', onClick); handle.dispose(); }};
}
const releaseVideo = video => { video.pause(); video.removeAttribute('src'); video.load(); video.remove?.(); };

const isRgb = v => Array.isArray(v) && v.length === 3 && v.every(n => finite(n) && n >= 0 && n <= 255);
const isRegion = v => Array.isArray(v) && v.length === 4 && v.every(n => finite(n) && n >= 0 && n <= 1) && v[0] < v[2] && v[1] < v[3];
const isIdleCamera = v => finite(v?.sourceWidth) && v.sourceWidth > 0 && finite(v.from) && v.from >= 0 && finite(v.span) && v.span >= 0 && v.from + v.span <= 1 && finite(v.until) && v.until > 0 && v.ease === 'smoothstep';
// The manifest's reactions with the layout's defaults filled in by position; one that is not a full valid {region, clip, startAt} is dropped alone.
function reactionsOf(item, defaults, root) {
  if (!Array.isArray(item?.reactions)) return [];
  return item.reactions.flatMap((entry, i) => {
    const base = Array.isArray(defaults) ? defaults[i] : undefined;
    const region = entry?.region ?? base?.region, startAt = entry?.startAt ?? base?.startAt;
    if (!isRegion(region) || !finite(startAt) || startAt < 0 || typeof entry?.clip !== 'string' || !SAFE_PATH.test(entry.clip)) return [];
    return [Object.freeze({region: Object.freeze([...region]), clip: Object.freeze({src: root + entry.clip}), startAt})];
  });
}

// Sins and Draconia use the same manifest-to-film adapter and the same click/dispose path.
function filmShowcase(item, layout, kind, tl) {
  if (typeof item?.id !== 'string' || !item.id || typeof item.name !== 'string' || !item.name) return null;
  if (![item.video, item.poster].every(path => typeof path === 'string' && SAFE_PATH.test(path)) || !isPoint(item.idleFocus) || !isPivot(item.shockFocus)) return null;
  if (!tl || ![tl.shockAt, tl.shockHit, tl.returnAt].every(finite) || !(tl.shockAt > 0 && tl.shockAt < tl.shockHit && tl.shockHit < tl.returnAt)) return null;
  const subject = subjectOf(layout, item.id, kind === 'npc');
  if (subject === null) return null;
  const film = {id: item.id, src: ASSET_ROOT + item.video, poster: ASSET_ROOT + item.poster};
  // idleEnd (optional) only narrows where a reaction is taken: a bad one is ignored, not the showcase, which still plays correctly on the checked shockAt.
  const timing = Object.freeze({shockAt: tl.shockAt, hitAt: tl.shockHit, shockEnd: tl.returnAt, ...(finite(tl.idleEnd) && tl.idleEnd > 0 && tl.idleEnd <= tl.shockAt ? {idleEnd: tl.idleEnd} : {})});
  // Optional breakout cutout: a missing or malformed path means no overlay, not a dropped showcase.
  const id = item.id, cutoutPath = layout?.sins?.[id]?.shockCutout;
  const cutout = typeof cutoutPath === 'string' && SAFE_PATH.test(cutoutPath) ? {src: ASSET_ROOT + cutoutPath} : undefined;
  // Wide regions mean nothing without the camera that lines them up, and the other way round: either one alone loses the reactions, not the showcase.
  const idleCamera = isIdleCamera(item.idleCamera) ? item.idleCamera : undefined;
  const aligned = (item.regionsSpace === 'wide') === Boolean(idleCamera);
  const reactions = aligned ? reactionsOf(item, layout?.sins?.[id]?.reactions, ASSET_ROOT) : [];
  // Optional framing and colours of a portrait film: a malformed one means the default, not a dropped showcase.
  const idlePan = finite(item.idlePan) && item.idlePan >= 0 && item.idlePan <= 1 ? item.idlePan : undefined;
  const fxTheme = isRgb(item.fxTheme?.main) && isRgb(item.fxTheme?.accent) ? {main: [...item.fxTheme.main], accent: [...item.fxTheme.accent]} : undefined;
  return {id: item.id, kind, label: item.name, poster: film.poster,
    mount: async (scene, options = {}) => {
      const policy = playbackPolicy(options, timing), {onShockWindow} = options;
      return bindShock(scene, filmStage(scene, {film, timing, ambient: 'full-loop', music: false, className: 'lobby', focus: {idle: item.idleFocus, shock: item.shockFocus}, ...(options.canShock ? {shockPolicy: policy.check} : {}), idlePan, fxTheme, ...(idleCamera ? {idleCamera} : {}), ...(item.shockAudio === true ? {shockSound: true} : {}), focusMode: 'subject', subject, reactions, onShockWindow, cutout}), policy);
    },
  };
}
function sinShowcases(manifest, layout) {
  const tl = manifest?.timeline, zone = manifest?.weekdayTimezone;
  if (!Array.isArray(manifest?.sins) || typeof zone !== 'string' || weekdayIn(zone) === null) return [];
  // A missing shared timeline is fine when each sin has its own (filmShowcase checks every one); a malformed one still drops all seven.
  if (tl !== undefined && (!tl || ![tl.shockAt, tl.shockHit, tl.returnAt].every(finite) || !(tl.shockAt > 0 && tl.shockAt < tl.shockHit && tl.shockHit < tl.returnAt))) return [];
  const days = new Map();
  for (const sin of manifest.sins) days.set(sin?.weekday, days.has(sin?.weekday) ? null : sin);
  const shows = [];
  for (const [weekday, sin] of days) {
    if (!sin || !Number.isInteger(weekday) || weekday < 1 || weekday > 7 || typeof sin.name !== 'string' || !sin.name) continue;
    const id = typeof sin.id === 'string' && sin.id ? sin.id : 'sin-' + weekday;
    const show = filmShowcase({...sin, id}, layout, 'sin', sin.timeline === undefined ? tl : sin.timeline);
    if (show) shows.push({...show, weekday});
  }
  return shows.sort((a, b) => a.weekday - b.weekday);
}

// Versions inside a group (r3c): one id each. Kafra's films are 'kafra:<film id>' (the manifest's own ids), the valkyries 'valkyrie:<id>'; a group with one
// version keeps its plain id ('card-alchemist', 'merchant'). Labels are the manifest's id (a code): the user has not named them, so nothing here invents a name.
const kafraFilms = manifest => {
  const theme = resolveKafraTheme(manifest, null);
  if (!isKafraFilmTheme(manifest, theme)) return null;
  const films = kafraThemes(manifest).find(t => t.id === theme).films;
  // Keep the original positions used by takeKafraFilm; a damaged theme is unavailable, never reindexed or substituted.
  return films.every(film => typeof film?.id === 'string' && film.id && [film.file, film.poster].every(path => typeof path === 'string' && SAFE_PATH.test(path))) ? {theme, films} : null;
};
const kafraShow = (filmId, index, count) => Object.freeze({id: 'kafra:' + filmId, kind: 'npc', label: filmId, mount: async (scene, options = {}) => {
  const manifest = await once('kafra', () => fetchJson(KAFRA_MANIFEST));
  const found = kafraFilms(manifest);
  const pick = found ? takeKafraFilm(manifest, found.theme, null, () => (index + 0.5) / count) : null; // rotation null: the index is exactly the film asked for
  if (!pick || pick.film.id !== filmId) return null;
  const policy = playbackPolicy(options, KAFRA_FILM_TIMING);
  const video = kafraFilm(pick, scene, {music: false, shockPolicy: policy.check});
  scene.classList.add('kafra-film-scene'); scene.prepend(video);
  return bindShock(scene, {video, shock: () => video.kafraShock(), syncPlayback: () => video.syncPlayback(), dispose: () => { video.merchantCleanup(); releaseVideo(video); }}, policy);
}});
const valkyrieShow = film => Object.freeze({id: 'valkyrie:' + film.id, kind: 'npc', label: film.id, poster: film.poster, mount: async (scene, options = {}) => {
  const policy = playbackPolicy(options, VALKYRIE_TIMING);
  return bindShock(scene, valkyrieStage(scene, {pick: film, music: false, shockPolicy: policy.check}), policy);
}});
const NPCS = Object.freeze([
  {id: 'card-alchemist', label: '五疼遊戲', mount: async (scene, options = {}) => {
    const policy = playbackPolicy(options, CARD_ALCHEMIST_FILM);
    return bindShock(scene, cardAlchemistStage(scene, {music: false, shockPolicy: policy.check}), policy);
  }},
  {id: 'merchant', label: '川普', mount: async (scene, options = {}) => {
    const policy = playbackPolicy(options, {shockAt: 4.7, shockEnd: 6.7});
    const video = merchantFilm({music: false, shockPolicy: policy.check});
    scene.prepend(video);
    return bindShock(scene, {video, shock: () => merchantCheer(video), syncPlayback: () => video.syncPlayback(), dispose: () => { video.merchantCleanup(); releaseVideo(video); }}, policy);
  }},
].map(npc => Object.freeze({...npc, kind: 'npc'})));
const VALKYRIES = Object.freeze(VALKYRIE_FILMS.map(valkyrieShow));

// What the lobby's list shows (user 10/30: "先放七大罪跟兩個Draconia就好"): these groups in this order, each limited to the versions named here (no
// versions named = every version the group has). The other showcases below keep their stages and their pick() ids, they are just not listed, so they are
// not in the random pool either. A stored choice that points at a version that is not listed reads as "nothing chosen" (lobby-stage.mjs). User 11/05: Kafra is not listed.
export const LOBBY_LIST = Object.freeze([
  Object.freeze({id: 'draconia', versions: Object.freeze(['draconia:v2', 'draconia:v3', 'draconia:v4'])}),
  Object.freeze({id: 'dracolina'}),
  Object.freeze({id: 'guardians'}),
]);
// Version ids only: display names, posters, camera pivots and timing belong to the private manifest.
const DRACONIA = Object.freeze(['draconia:v2', 'draconia:v3', 'draconia:v4']);
const DRACOLINA = Object.freeze(['dracolina:v1']);
// Four manifests, because the first is shared and never edited: npcs/draconia-manifest.json (v2, v3), npcs/draconia-manifest-r4.json (v4, Dracolina), npcs/lobby-batch25-manifest.json (the 25 of
// 11/02) and npcs/lobby-batch2-manifest.json (七大罪 on new material). The second one's top-level reactions {id: [{clip}]} names the chest-tap clip of a version the first file defines (v3). A file that cannot be read adds nothing; an id that two files define is dropped.
// The culture groups of the layout (layout.lobbyGroupsBatch2, then layout.lobbyGroups: [{id, label, replaces?, members: [showcase id]}]): a malformed group is dropped alone, a member listed twice stays in its first group.
function cultureGroups(layout) {
  const seen = new Set();
  // lobbyGroupsBatch2 (七大罪) is read first: it is the head of the list, and lobbyGroups (the cultures of batch 25) stays as it was delivered.
  return [layout?.lobbyGroupsBatch2, layout?.lobbyGroups].flatMap(list => Array.isArray(list) ? list : []).flatMap(group => {
    if (typeof group?.id !== 'string' || !SAFE_PATH.test(group.id) || typeof group.label !== 'string' || !group.label || !Array.isArray(group.members)) return [];
    const members = group.members.filter(id => typeof id === 'string' && id && !seen.has(id) && seen.add(id));
    return members.length ? [{id: group.id, label: group.label, ...(typeof group.replaces === 'string' ? {replaces: group.replaces} : {}), members}] : [];
  });
}
const cultureMemberIds = layout => cultureGroups(layout).flatMap(group => group.members);
const heroMemberIds = layout => cultureGroups(layout).filter(group => group.id === 'heroes').flatMap(group => group.members);
async function draconiaShowcases(layout, ids, heroes, dongzhuo2) {
  const base = await loadAuctionJson('draconia', 'npcs/draconia-manifest.json'), extra = await loadOptionalJson('draconia-r4', 'npcs/draconia-manifest-r4.json');
  const batch = await loadOptionalJson('lobby-batch25', 'npcs/lobby-batch25-manifest-r2.json'), batch2 = await loadOptionalJson('lobby-batch2', 'npcs/lobby-batch2-manifest.json');
  const lucky = await loadOptionalJson('lobby-lucky-gods', 'npcs/lobby-lucky-gods-manifest.json');
  return npcShowcases(layout, ids, {base, extra, batch, batch2, lucky, heroes, dongzhuo2});
}
function npcShowcases(layout, ids, {base, extra, batch, batch2, lucky, heroes, dongzhuo2}) {
  const npcs = [...[base, extra].flatMap(manifest => Array.isArray(manifest?.npcs) ? manifest.npcs : []), ...[batch, batch2].flatMap(manifest => Array.isArray(manifest?.npcs) ? manifest.npcs : []), ...(Array.isArray(lucky?.npcs) ? lucky.npcs : []), ...(Array.isArray(heroes?.npcs) ? heroes.npcs : []), ...(Array.isArray(dongzhuo2?.npcs) ? dongzhuo2.npcs : [])];
  return ids.flatMap(id => {
    const entries = npcs.filter(item => canonicalId(item?.id) === id);
    // The layout's displayNames are the one place a player-facing name is set (the private manifests are never edited and carry the English working name).
    const shown = layout?.displayNames?.[id];
    const item = entries.length === 1 ? {...entries[0], id, ...(typeof shown === 'string' && shown ? {name: shown} : {}), reactions: entries[0].reactions ?? extra?.reactions?.[id]} : null;
    const show = item ? filmShowcase(item, {sins: layout?.npcs}, 'npc', item.timeline) : null;
    // layout.thumbs {showcase id: path}: the small list picture derived from the poster (scripts/gen-lobby-thumbs.mjs). Without a valid entry the list falls back to the poster.
    const thumb = layout?.thumbs?.[id];
    return show ? [typeof thumb === 'string' && SAFE_PATH.test(thumb) ? {...show, thumb: ASSET_ROOT + thumb} : show] : [];
  });
}

// Every group the registry can build; only the listed ones are asked for. Each gives versions {id, label, poster?} and optional child groups;
// a parent's versions aggregate its descendants for the existing random pool and check rings. Empty groups are left out; nothing is substituted.
const version = show => ({id: show.id, label: show.label, ...(show.poster ? {poster: show.poster} : {}), ...(show.thumb ? {thumb: show.thumb} : {})});
// First-layer names are categories; Dracolina is shown only, party matchmaking is not open yet.
const GROUPS = Object.freeze({
  draconia: async ({heroes, dongzhuo2}) => ({label: '美容', versions: (await draconiaShowcases(await loadLayout(), DRACONIA, heroes, dongzhuo2)).map(version)}),
  dracolina: async ({heroes, dongzhuo2}) => ({label: '組隊（即將開放）', versions: (await draconiaShowcases(await loadLayout(), DRACOLINA, heroes, dongzhuo2)).map(version)}),
  guardians: async options => {
    const groups = await buildGroups([{id: 'sins'}, {id: 'cultures'}], options);
    return {label: '守護神（即將開放）', groups, versions: groups.flatMap(group => group.versions)};
  },
  // One folder per culture; even a single character stays inside its folder.
  cultures: async ({deferKafra = false, heroes, heroesReady, dongzhuo2, dongzhuo2Ready}) => {
    const layout = await loadLayout();
    const shows = new Map((await draconiaShowcases(layout, cultureMemberIds(layout), heroes, dongzhuo2)).map(show => [show.id, show]));
    const build = (group, shows) => {
      const versions = group.members.filter(id => shows.has(id)).map(id => version(shows.get(id)));
      if (!versions.length) return [];
      return [{id: 'culture:' + group.id, label: group.label, versions}];
    };
    // A folder with `ready` cannot be entered, so the entry waits in a row of its own beside its group and the group's others stay open. That row is what keeps a saved choice (pendingMembers); the next list has it in the group.
    const dongzhuo2Folder = group => {
      if (!dongzhuo2Ready || !group.members.includes(DONGZHUO2)) return [];
      const label = layout?.displayNames?.[DONGZHUO2];
      const ready = dongzhuo2Ready.then(value => draconiaShowcases(layout, [DONGZHUO2], heroes, value)).then(items => ({label, versions: items.map(version)}));
      return [{id: 'culture:' + group.id + '-dongzhuo2', label, versions: [], pending: true, pendingMembers: [DONGZHUO2], ready}];
    };
    return (await Promise.all(cultureGroups(layout).map(async group => {
      if (group.id !== 'heroes' || !heroesReady) return [...build(group, shows), ...dongzhuo2Folder(group)];
      const ready = heroesReady.then(value => draconiaShowcases(layout, group.members, value, dongzhuo2)).then(items => build(group, new Map(items.map(show => [show.id, show])))[0] ?? null);
      // Only this deferred folder may advance to its captured response; other builders keep the entry snapshot.
      return deferKafra ? [{id: 'culture:' + group.id, label: group.label, versions: [], pending: true, pendingMembers: group.members, ready}] : [await ready].filter(Boolean);
    }))).flat();
  },
  // The legacy sins (the auction's own weekday films) step aside once a culture group that names them (replaces: 'sins') has a member that loads.
  sins: async ({heroes, dongzhuo2}) => {
    const layout = await loadLayout(), shows = new Set((await draconiaShowcases(layout, cultureMemberIds(layout), heroes, dongzhuo2)).map(show => show.id));
    if (cultureGroups(layout).some(group => group.replaces === 'sins' && group.members.some(id => shows.has(id)))) return null;
    return {label: '七大罪', versions: sinShowcases(await loadSinManifest(), layout).map(version)};
  },
  kafra: async ({deferKafra = false} = {}) => {
    if (deferKafra) return {label: '卡普拉', versions: [], pending: true, ready: GROUPS.kafra().then(group => filterGroup(group))};
    const manifest = await once('kafra', () => fetchJson(KAFRA_MANIFEST)), kafra = kafraFilms(manifest);
    return {label: '卡普拉', versions: (kafra?.films ?? []).map(film => ({id: 'kafra:' + film.id, label: film.id, poster: kafraImageUrl(manifest, kafra.theme, {file: film.poster})}))};
  },
  'card-alchemist': async () => ({label: '五疼遊戲', versions: [version(NPCS.find(npc => npc.id === 'card-alchemist'))]}),
  valkyrie: async () => ({label: '女武神', versions: VALKYRIES.map(version)}),
  merchant: async () => ({label: '川普', versions: [version(NPCS.find(npc => npc.id === 'merchant'))]}),
});
const filterGroup = (group, wanted) => {
  const groups = group?.groups?.map(child => filterGroup(child, wanted)).filter(Boolean);
  const versions = groups ? groups.flatMap(child => child.versions) : group?.versions.filter(item => !wanted || wanted.includes(item.id)) ?? [];
  const pending = group?.pending || groups?.some(child => child.pending);
  return versions.length || pending ? {...group, versions, ...(groups ? {groups} : {}), ...(pending ? {pending: true} : {}), ...(group?.ready ? {ready: group.ready.then(value => filterGroup(value, wanted))} : {})} : null;
};
// The lobby can show other folders while Kafra loads; callers without this option still receive the complete validated list.
export async function listGroups(list = LOBBY_LIST, options = {}) {
  // Only folders that can hold heroes wait for the layout; standalone folders (valkyrie, merchant…) never depend on it.
  const mayHoldHeroes = list.some(group => group.id === 'guardians' || group.id === 'cultures');
  const wantsHeroes = mayHoldHeroes && heroMemberIds(await loadLayout()).length > 0;
  const wantsDongzhuo2 = mayHoldHeroes && cultureMemberIds(await loadLayout()).includes(DONGZHUO2);
  const {dongzhuo2, dongzhuo2Ready} = await captureDongzhuo2({start: wantsDongzhuo2, wait: wantsDongzhuo2 && !options.deferKafra});
  const captured = await captureHeroes({start: wantsHeroes});
  const heroLoad = !options.deferKafra && wantsHeroes ? captured.heroLoad : null;
  // Complete lists capture a value once; builders never consult the mutable request cache.
  if (heroLoad) await heroLoad.promise;
  const heroes = heroLoad?.settled ? heroLoad.value : captured.heroes;
  const heroesReady = heroLoad?.settled ? null : captured.ready;
  return buildGroups(list, Object.freeze({...options, heroes, heroesReady, dongzhuo2, dongzhuo2Ready}));
}
async function buildGroups(list, options) {
  const groups = [];
  for (const {id, versions: wanted} of list) {
    const built = await GROUPS[id]?.(options);
    // A group builder gives one group, or several (the cultures): each keeps its own id when it has one.
    for (const group of Array.isArray(built) ? built : [built]) {
      const filtered = filterGroup(group, wanted);
      if (filtered) groups.push({id: group.id ?? id, label: group.label, versions: filtered.versions, ...(filtered.groups ? {groups: filtered.groups} : {}), ...(filtered.pending ? {pending: true} : {}), ...(filtered.pendingMembers ? {pendingMembers: filtered.pendingMembers} : {}), ...(filtered.ready ? {ready: filtered.ready} : {})});
    }
  }
  return groups;
}

// 'rotate' is the legacy no-choice sentinel: use the layout's valid default, otherwise the original weekday sin.
// An explicit id always wins over the default; unknown ids remain null (the shell handles an invalid saved choice).
export async function pick(id, {now = new Date()} = {}) {
  id = canonicalId(id);
  const layout = await loadLayout();
  const {heroes} = await captureHeroes({includeHeroes: heroMemberIds(layout).includes(id === 'rotate' ? layout?.defaultShowcase : id)});
  const {dongzhuo2} = await captureDongzhuo2({wait: id === DONGZHUO2 || id === 'rotate' && layout?.defaultShowcase === DONGZHUO2});
  const manifest = await loadSinManifest();
  const sins = sinShowcases(manifest, layout), draconia = await draconiaShowcases(layout, [...DRACONIA, ...DRACOLINA, ...cultureMemberIds(layout)], heroes, dongzhuo2);
  if (id === 'rotate') {
    const defaultShowcase = layout?.defaultShowcase;
    const preferred = [...draconia, ...sins].find(show => show.id === defaultShowcase);
    if (preferred) return preferred;
    const day = weekdayIn(manifest?.weekdayTimezone, now); return sins.find(sin => sin.weekday === day) ?? null;
  }
  if (typeof id === 'string' && id.startsWith('kafra:')) {
    const found = kafraFilms(await once('kafra', () => fetchJson(KAFRA_MANIFEST))), index = found?.films.findIndex(film => 'kafra:' + film.id === id) ?? -1;
    return index < 0 ? null : kafraShow(id.slice(6), index, found.films.length);
  }
  return sins.find(sin => sin.id === id) ?? draconia.find(show => show.id === id) ?? VALKYRIES.find(film => film.id === id) ?? NPCS.find(npc => npc.id === id) ?? null;
}
