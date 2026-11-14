/* eslint-disable no-undef -- page.evaluate bodies run in the page, where app.js's globals live */
// G8L-211 Q4 on the shipped page in real Chromium: index.html and the whole app.js against odin-sight-browser's stand-in for Native's
// push. What a player hears and where it comes from, checked at the page: the volume controls, #bgm, the ro-combat-sound reports.
// Expected values are roBrowserLegacy's (00018f7), from the real code where it can run (scripts/lib/q4-audio-legacy.mjs):
//   defaults   Preferences/Audio.js:21,26 -> both sliders at 50, a sound's master 0.5
//   map music  DBManager.js:560-566 / MapRenderer.js:607 / BGM.js:93-119 over the client's mp3nametable.txt
//   distance   SoundManager.js:191-192: 5 cells -> 0.825, and a closed eye reads the state push's cells
//   button     LoginEngine.js:234 / CharEngine.js:785: Sound.play at the sound preference; no other button makes it
//   item, coin, potion, equip, fly wing, level up and heal sounds, and the logout / card-merge cancel: RBL has no such Sound.play, so the LOG text and those buttons play none
// Every wait is a condition with an upper bound; ODIN_SIGHT_CPU slows the page's CPU for the load reruns.
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import test, { after } from 'node:test';
import { closeSharedBrowser, mob, openSightPage } from './lib/odin-sight-browser.mjs';
import { pushCombat } from './lib/odin-sight-view-scenarios.mjs';
import { WEAPON_HIT_SOUNDS } from '../ops/ro-stack/dashboard/combat-sound-tables.mjs';
import { OUTPUT_PATH, readOutput } from './gen-map-bgm-table.mjs';
import { legacyAudioMissing, loadLegacyAudio } from './lib/q4-audio-legacy.mjs';

after(closeSharedBrowser);
const repo = new URL('../', import.meta.url);
const product = readOutput(readFileSync(new URL(OUTPUT_PATH, repo), 'utf8'));
const SOURCE_FILE = process.env.RO_MP3NAMETABLE || 'E:/codex-task-data/ro-client-full/extract/raw/data/data/mp3nametable.txt';
const POR = 110000123, TARGET = 110000124;
const near = (actual, expected, label) => assert.ok(typeof actual === 'number' && Math.abs(actual - expected) < 1e-9, `${label}: ${actual} != ${expected}`);
function silentWav() {
  const samples = 400, bytes = Buffer.alloc(44 + samples, 128);
  bytes.write('RIFF', 0); bytes.writeUInt32LE(36 + samples, 4); bytes.write('WAVEfmt ', 8); bytes.writeUInt32LE(16, 16); bytes.writeUInt16LE(1, 20); bytes.writeUInt16LE(1, 22);
  bytes.writeUInt32LE(8000, 24); bytes.writeUInt32LE(8000, 28); bytes.writeUInt16LE(1, 32); bytes.writeUInt16LE(8, 34); bytes.write('data', 36); bytes.writeUInt32LE(samples, 40);
  return bytes;
}
// preferences: undefined leaves the fixture's own answer (an account with nothing stored); an object is the account's stored row.
async function open({ preferences, stored, preferencesStatus = 200 } = {}) {
  const s = await openSightPage();
  await s.page.route('**/ro/client/sfx/official/**', route => route.fulfill({ status: 200, contentType: 'audio/wav', body: silentWav() }));
  await s.page.route('**/ro/client/bgm/**', route => route.fulfill({ status: 200, contentType: 'audio/wav', body: silentWav() })); // so #bgm really plays
  if (preferences !== undefined || preferencesStatus !== 200) await s.page.route('**/api/preferences', route => route.request().method() === 'GET'
    ? route.fulfill({ status: preferencesStatus, contentType: 'application/json', body: JSON.stringify({ preferences: preferences ?? {} }) }) : route.fulfill({ status: 200, contentType: 'application/json', body: '{}' }));
  await s.page.addInitScript(storedPrefs => {
    globalThis.__q4 = { sounds: [], loads: 0, plays: 0 };
    document.addEventListener('ro-combat-sound', event => globalThis.__q4.sounds.push(event.detail));
    const load = Reflect.get(HTMLMediaElement.prototype, 'load'), play = Reflect.get(HTMLMediaElement.prototype, 'play');
    HTMLMediaElement.prototype.load = function () { if (this.id === 'bgm') globalThis.__q4.loads += 1; return load.call(this); };
    HTMLMediaElement.prototype.play = function () { if (this.id === 'bgm') globalThis.__q4.plays += 1; return play.call(this); };
    if (storedPrefs && !localStorage.getItem('q4-seeded')) { localStorage.setItem('ro-audio', JSON.stringify(storedPrefs)); localStorage.setItem('q4-seeded', '1'); }
  }, stored ?? null);
  // A page that cannot be entered (a script that failed to load, an error on the way in) must not leave its server listening.
  try { await s.enter({}); } catch (error) { await s.close(); throw error; }
  return s;
}
const page = (name, options, run) => test(name, { timeout: 180000 }, async () => {
  const s = await open(options);
  try { await run(s); assert.deepEqual(s.errors, [], 'no page error'); } finally { await s.close(); }
});
const volumes = s => s.evaluate(() => ({ music: audioPrefs.musicVolume, sound: audioPrefs.soundVolume, musicSlider: document.querySelector('#musicVolume').value,
  soundSlider: document.querySelector('#soundVolume').value, musicLabel: document.querySelector('#musicValue')?.textContent, soundLabel: document.querySelector('#soundValue').textContent,
  bgm: document.querySelector('#bgm').volume, master: Math.min(audioPrefs.soundVolume / 100 * masterGain(), 1) }));
const settledPrefs = s => s.until('account preferences applied', () => s.evaluate(() => s => s, null).then(() => s.requests.some(r => r.path === '/api/preferences' && r.method === 'GET')));
async function hit(s) {
  const before = await s.evaluate(() => globalThis.__q4.sounds.length);
  pushCombat(s, { s: POR, t: TARGET, sk: 'mob', tk: 'mob', sc: 1002, tc: 1002 });
  const row = await s.until('the hit sound started', () => s.evaluate(([n, files]) => globalThis.__q4.sounds.slice(n).find(r => r.started && files.includes(r.key)) ?? null, [before, WEAPON_HIT_SOUNDS[0]]));
  await s.settled();
  return row.volume;
}

// ---- default volumes --------------------------------------------------------------------------------------------------
page('Q4 defaults: a new player has both volumes at 50 and hears a sound at 0.5 of the file (RBL Preferences/Audio.js:21,26)', {}, async s => {
  await settledPrefs(s);
  await s.until('audio context running', () => s.evaluate(() => combatAudioContext?.state === 'running'));
  const v = await volumes(s);
  assert.deepEqual([v.music, v.sound, v.musicSlider, v.soundSlider, v.soundLabel], [50, 50, '50', '50', '50%']);
  assert.equal(v.master, .5);
  near(await hit(s), .5, 'a hit with no coordinate at the default sound volume');
  assert.equal(JSON.parse(await s.evaluate(() => localStorage.getItem('ro-audio'))).soundVolume, 50);
});
page('Q4 defaults: an account with stored volumes keeps them (40 / 70 from before the change)', { preferences: { musicEnabled: true, soundEnabled: true, musicVolume: 40, soundVolume: 70, masterVolume: 100 } }, async s => {
  await s.until('stored volumes on the page', () => s.evaluate(() => audioPrefs.soundVolume === 70 && audioPrefs.musicVolume === 40));
  await s.until('audio context running', () => s.evaluate(() => combatAudioContext?.state === 'running'));
  const v = await volumes(s);
  assert.deepEqual([v.musicSlider, v.soundSlider, v.soundLabel], ['40', '70', '70%']);
  near(v.master, .7, 'the stored sound volume');
  near(await hit(s), .7, 'a hit at the stored volume');
});
page('Q4 defaults: a browser with stored volumes keeps them when the account has none to give', { stored: { musicVolume: 35, soundVolume: 65 }, preferencesStatus: 500 }, async s => {
  await s.until('audio context running', () => s.evaluate(() => combatAudioContext?.state === 'running'));
  const v = await volumes(s);
  assert.deepEqual([v.music, v.sound, v.musicSlider, v.soundSlider], [35, 65, '35', '65']);
  near(await hit(s), .65, 'a hit at the stored volume');
});

// ---- the music volume ---------------------------------------------------------------------------------------------------
// RBL BGM.js:142 / :180: audio.volume is the preference as it is (Preferences/Audio.js:21: 0.5); the master slider of ours scales it.
page('Q4 music volume: #bgm.volume is the preference itself (new player 0.5, 100 is 1), the master slider scales it, muting mutes (RBL BGM.js:142,180)', {}, async s => {
  assert.equal(legacyAudioMissing, false, String(legacyAudioMissing));
  const legacy = await loadLegacyAudio();
  await settledPrefs(s);
  const volume = () => s.evaluate(() => ({ volume: document.querySelector('#bgm').volume, muted: document.querySelector('#bgm').muted }));
  const apply = patch => s.evaluate(p => window.roAudio.set(p), patch); // the page's own entry for the volume sliders
  const rows = [], legacyRow = (musicVolume, master) => {
    legacy.BGM.setVolume(musicVolume / 100); // the real Legacy BGM: the slider sets audio.volume to the value
    return Math.min(legacy.world.bgmAudio.volume * master, 1); // our master slider (1 = untouched) is the only scale on top
  };
  assert.equal((await volume()).volume, .5, 'a new player: 0.5, as Legacy Preferences.BGM.volume');
  assert.equal(legacy.Preferences.BGM.volume, .5);
  for (const [musicVolume, masterVolume, expected] of [[50, 100, .5], [100, 100, 1], [100, 50, .5], [40, 100, .4], [80, 50, .4], [0, 100, 0], [100, 0, 0], [30, 100, .3]]) {
    await apply({ musicVolume, masterVolume, muted: false, musicEnabled: true });
    const now = await volume();
    near(now.volume, expected, `music ${musicVolume} master ${masterVolume}`);
    near(now.volume, legacyRow(musicVolume, masterVolume / 100), `the same preference through the real Legacy BGM (${musicVolume}/${masterVolume})`);
    rows.push([musicVolume, masterVolume, now.volume]);
  }
  await apply({ musicVolume: 100, masterVolume: 100, muted: true });
  assert.equal((await volume()).muted, true, 'muted');
  await apply({ muted: false, musicEnabled: false });
  assert.equal((await volume()).muted, true, 'music off');
  await apply({ musicEnabled: true });
  assert.equal((await volume()).muted, false, 'on again');
  await s.evaluate(() => window.setServiceMusicActive(true));
  assert.equal((await volume()).muted, true, 'the service entry music holds the map music');
  await s.evaluate(() => window.setServiceMusicActive(false));
  assert.equal((await volume()).muted, false, 'and gives it back');
  assert.equal(rows.length, 8);
});
page('Q4 music volume: a stored value outside 0..100 is held to 0..1 (an element refuses anything else)', { stored: { musicVolume: 250, soundVolume: 50 }, preferencesStatus: 500 }, async s => {
  await s.until('the stored value on the page', () => s.evaluate(() => audioPrefs.musicVolume === 250));
  assert.equal(await s.evaluate(() => document.querySelector('#bgm').volume), 1, '250 is the top');
  await s.evaluate(() => window.roAudio.set({ musicVolume: -20 }));
  assert.equal(await s.evaluate(() => document.querySelector('#bgm').volume), 0, '-20 is the bottom');
  await s.evaluate(() => window.roAudio.set({ musicVolume: 100, masterVolume: 400 }));
  assert.equal(await s.evaluate(() => document.querySelector('#bgm').volume), 1, 'a master over 100 is held at 100 (masterGain)');
});

// ---- map music --------------------------------------------------------------------------------------------------------
const bgm =s => s.evaluate(() => ({ src: document.querySelector('#bgm').getAttribute('src'), loop: document.querySelector('#bgm').loop, loads: globalThis.__q4.loads }));
const srcOf = track => product.root + (Object.hasOwn(product.files, track) ? product.files[track] : product.files['01.mp3']);
async function moveTo(s, map) {
  s.delta({ map, x: 100, y: 100 });
  await s.until(`the page is on ${map}`, () => s.evaluate(name => lastState?.character?.map === name, map));
  await s.settled();
  return bgm(s);
}
page('Q4 map music: each map plays its track of the client table, the same file keeps playing, a track without a file and a map without a row play 01', {}, async s => {
  const first = await bgm(s);
  assert.deepEqual([first.src, first.loop], ['/ro/client/bgm/12-streamside.mp3', true], 'prt_fild08 is 12.mp3 (mp3nametable), looping (BGM.js:47)');
  const steps = [
    ['prontera', '/ro/client/bgm/08-prontera.mp3', 1, '08.mp3'],
    ['prt_in', '/ro/client/bgm/08-prontera.mp3', 0, 'the same file: no reload (BGM.js:99)'],
    ['alberta', '/ro/client/bgm/01-title.mp3', 1, '15.mp3 has no file in the asset record: 01'],
    ['geffen', '/ro/client/bgm/13.mp3', 1, '13.mp3'],
    ['g8l_hub', '/ro/client/bgm/01-title.mp3', 1, 'no row in the client table: 01 (MapRenderer.js:607)'],
    ['payon', '/ro/client/bgm/14.mp3', 1, '14.mp3'],
    ['niflxmas', '/ro/client/bgm/14.mp3', 0, 'its row has no .mp3: BGM.play returns, the track stays (BGM.js:96-97)'],
    ['prt_fild08', '/ro/client/bgm/12-streamside.mp3', 1, '12.mp3, not a playlist'],
  ];
  let loads = first.loads;
  for (const [map, src, reload, why] of steps) {
    const now = await moveTo(s, map);
    assert.deepEqual([now.src, now.loads - loads, now.loop], [src, reload, true], `${map}: ${why}`);
    loads = now.loads;
  }
  assert.equal(product.tracks['alberta.rsw'], '15.mp3'); assert.ok(product.missing.includes('15.mp3'));
  assert.equal(await s.evaluate(() => document.querySelector('#bgm').onended), null, 'no playlist advances the track');
});
page('Q4 map music: the same map again leaves a playing track alone and resumes a paused one; a travel film holds the music', {}, async s => {
  const playing = () => s.until('#bgm playing', () => s.evaluate(() => !document.querySelector('#bgm').paused));
  await playing();
  const counts = () => s.evaluate(() => ({ loads: globalThis.__q4.loads, plays: globalThis.__q4.plays, src: document.querySelector('#bgm').getAttribute('src') }));
  const before = await counts();
  await s.evaluate(() => setMusicContext('prt_fild08'));
  assert.deepEqual(await counts(), before, 'the same file while it plays: nothing is asked of the element (BGM.js:99)');
  await s.evaluate(() => { document.querySelector('#bgm').pause(); setMusicContext('prt_fild08'); });
  await playing();
  assert.deepEqual(await counts(), { ...before, plays: before.plays + 1 }, 'paused: played again, not reloaded');
  // A world-map travel film owns the sound while it runs (worldMapTravelPresentation, as before Q4).
  await s.evaluate(() => { globalThis.__q4.film = worldMapTravelPresentation; worldMapTravelPresentation = { isTransitionActive: () => true }; setMusicContext('geffen'); });
  assert.equal((await counts()).src, before.src, 'held during the film');
  const held = await counts();
  await s.evaluate(() => unlockAudio());
  assert.equal((await counts()).plays, held.plays, 'and any other asker (unlockAudio) is held too: no play during the film');
  await s.evaluate(() => { worldMapTravelPresentation = { isTransitionActive: () => false }; setMusicContext('geffen'); worldMapTravelPresentation = globalThis.__q4.film; });
  assert.equal((await counts()).src, '/ro/client/bgm/13.mp3', 'and changed once it is over');
});
page('Q4 map music: every map of the client table, and names that are not maps, give #bgm what the real Legacy code loads', {}, async s => {
  assert.equal(legacyAudioMissing, false, String(legacyAudioMissing));
  const legacy = await loadLegacyAudio();
  // The client file where it exists (this machine); elsewhere the tracked table stands for it (its digest is checked by the generator).
  const table = existsSync(SOURCE_FILE) ? legacy.mapTable(readFileSync(SOURCE_FILE))
    : Object.fromEntries(Object.entries(product.tracks).map(([key, track]) => [key, { mp3: track === null ? 'bgm\\\\54' : `bgm\\\\${track}` }]));
  const maps = [...Object.keys(table).map(key => key.replace(/\.rsw$/, '')), 'g8l_hub', 'no_such_map', 'constructor', 'toString', '__proto__', 'hasOwnProperty', 'valueOf', 'PRONTERA', 'prontera.rsw', 'title'];
  const actual = await s.evaluate(names => names.map(name => { setMusicContext(name); return document.querySelector('#bgm').getAttribute('src'); }), maps);
  let previous = '/ro/client/bgm/12-streamside.mp3', mismatches = 0, played = 0; // previous: where the page stood (prt_fild08)
  maps.forEach((map, index) => {
    const [file] = legacy.bgmOf(table, [map]); // a fresh Legacy player: the file this map loads, or null when play() returns
    const expected = file === null ? previous : srcOf(file.slice('BGM/'.length));
    if (file !== null) played++;
    if (actual[index] !== expected) { mismatches++; assert.fail(`${map}: #bgm ${actual[index]}, Legacy ${file} -> ${expected}`); }
    previous = expected;
  });
  assert.equal(mismatches, 0);
  assert.ok(maps.length > 1200 && played > 1200, `${maps.length} maps compared, ${played} of them load a file`);
  // Values that are not a map name leave the music alone (a state without a map yet).
  await s.evaluate(() => setMusicContext('prontera'));
  const before = await bgm(s);
  assert.equal(before.src, '/ro/client/bgm/08-prontera.mp3');
  for (const value of [undefined, null, '', 0, false, 5, {}, [], ['prontera'], NaN]) {
    await s.evaluate(v => setMusicContext(v), value);
    assert.deepEqual(await bgm(s), before, `setMusicContext(${JSON.stringify(value)})`);
  }
  await s.evaluate(() => setMusicContext());
  assert.deepEqual(await bgm(s), before, 'no argument');
  await s.evaluate(() => setMusicContext('title'));
  assert.equal((await bgm(s)).src, '/ro/client/bgm/01-title.mp3', 'the title screens play 01.mp3 (LoginEngine.js:941)');
});

// ---- sounds the LOG text does not make: Legacy reads no LOG text for a sound --------------------------------------------------
page('Q4b LOG text: no LOG row makes a sound (picking up, dropping, Zeny, potions, fly wing, level up, job level up, heal)', {}, async s => {
  await s.until('audio context running', () => s.evaluate(() => combatAudioContext?.state === 'running'));
  const log = async lines => {
    const before = await s.evaluate(() => globalThis.__q4.sounds.length);
    await s.evaluate(rows => renderEventDelta(rows, false), lines);
    return before;
  };
  // A sound asked for directly closes the window: once it has started, everything the rows before it would have played has been asked for.
  const close = async (before, label) => {
    await s.evaluate(() => playCombatSound('success', 0, '', 0, 0.65));
    await s.until(label, () => s.evaluate(n => globalThis.__q4.sounds.slice(n).some(r => r.key === 'success' && r.started), before));
    await s.settled();
    return s.evaluate(n => globalThis.__q4.sounds.slice(n).map(r => r.key).filter(key => key !== 'success'), before);
  };
  const lines = ['Fly Wing relocated', '蒼蠅翅膀傳送完成', 'Base Level up to 11', 'Base Lv up', '等級提升', 'level up', 'Job Level up to 5', 'Job Lv up', '職業等級 5', 'You healed 30 HP', 'heal', '恢復 30', '治癒',
    'Item Jellopy picked up', 'picked up Apple x 2', '取得道具 蘋果', '獲得物品 傑勒比結晶', 'You drop Jellopy', '丟棄 蘋果', '丟下 紅色藥水', 'You gained 10 Zeny', '獲得 10 zeny', '金幣 +10',
    'You use Red Potion', 'You use potion', '使用紅色藥水', '使用 紅水', '使用藍水'];
  const rows = await s.evaluate(() => document.querySelector('#log').childElementCount);
  const before = await log(lines);
  assert.equal(await s.evaluate(() => document.querySelector('#log').childElementCount), rows + lines.length, 'every row reached the LOG');
  assert.deepEqual(await close(before, 'the marker after the rows started'), [], 'no sound for any LOG row');
  // The same through the historical (reset) path.
  const reset = await s.evaluate(() => globalThis.__q4.sounds.length);
  await s.evaluate(rows => renderEventDelta(rows, true), lines);
  assert.deepEqual(await close(reset, 'the marker after the reset rows started'), [], 'no sound for a reset LOG');
  // The sounds the LOG text used to ask for are not in the sound table either: nothing can ask for them.
  assert.deepEqual(await s.evaluate(() => ['uiOriginalCancel', 'jobLevelUp', 'heal'].filter(key => key in combatSounds)), [], 'their files are not preloaded');
  // The equip sound had no LOG row; it and the others have no file to play any more, whoever asks.
  const removed = ['itemPickup', 'itemDrop', 'getCoin', 'itemDrinkPotion', 'equipItem01', 'equipItem02', 'equipItem03', 'equipItem04', 'equipItem05', 'equipItem06', 'equipItem07'];
  const asked = await log([]);
  await s.evaluate(keys => { for (const key of keys) playCombatSound(key, 0, '', 0, 0.56); }, removed);
  assert.deepEqual(await close(asked, 'the marker after the direct asks started'), []);
  assert.deepEqual(await s.evaluate(keys => keys.filter(key => key in combatSounds), removed), [], 'their files are not preloaded either');
});

// ---- the button sound -------------------------------------------------------------------------------------------------
page('Q4 button sound: choosing a character plays it at the sound preference; tabs, bag tabs and other buttons do not', {}, async s => {
  const entered = await s.evaluate(() => globalThis.__q4.sounds.filter(r => r.key === 'uiOriginalButton'));
  assert.equal(entered.length, 1, 'the character-select button, once (CharEngine.js:785)');
  near(entered[0].volume, .5, 'Sound.play without a volume: the sound preference alone (SoundManager.js:123-125)');
  const before = await s.evaluate(() => globalThis.__q4.sounds.length);
  for (const tab of ['quests', 'equipment', 'inventory']) await s.page.locator(`#game .tabs > button[data-tab="${tab}"]`).click();
  await s.page.locator('[data-inventory="equipment"]').click();
  await s.page.locator('[data-inventory="consumable"]').click();
  await s.page.locator('#quickAudio').click(); // any other button; it mutes
  await s.page.locator('#quickAudio').click(); // and unmutes
  await s.page.locator('#game .tabs > button[data-tab="hunt"]').click();
  // A sound that still plays closes the window: every click before it has been handled.
  await s.evaluate(() => playCombatSound('success', 0, '', 0, 0.65));
  await s.until('the marker after the clicks started', () => s.evaluate(n => globalThis.__q4.sounds.slice(n).some(r => r.key === 'success' && r.started), before));
  assert.deepEqual(await s.evaluate(n => globalThis.__q4.sounds.slice(n).map(r => r.key).filter(key => key !== 'success'), before), []);
  assert.equal(await s.evaluate(() => document.documentElement.dataset.uiOriginalButtonStarted === '1' || document.documentElement.dataset.uiOriginalButtonFailed === '1'), true, 'one button sound in all');
  // The report counts the button sound alone, in the page and in the session (the counters survive a reload).
  const counted = await s.evaluate(() => ({ started: document.documentElement.dataset.uiOriginalButtonStarted, failed: document.documentElement.dataset.uiOriginalButtonFailed,
    savedStarted: sessionStorage.getItem('uiOriginalButtonStarted'), savedFailed: sessionStorage.getItem('uiOriginalButtonFailed') }));
  assert.equal(counted.savedStarted === null ? '0' : counted.savedStarted, counted.started, 'the started count is kept in the session');
  assert.equal(counted.savedFailed === null ? '0' : counted.savedFailed, counted.failed, 'the failed count is kept in the session');
  assert.equal(Number(counted.started) + Number(counted.failed), 1, 'one count, one button sound');
  assert.equal(counted.started, entered[0].started ? '1' : '0', 'the count follows what the sound did');
  // Legacy has no cancel sound on the card-merge cancel or the character-select logout button: the click makes none.
  const cancel = await s.evaluate(() => globalThis.__q4.sounds.length);
  await s.evaluate(() => {
    for (const id of ['cardMergeCancel', 'selectLogout']) {
      const button = document.body.appendChild(document.createElement('button'));
      button.id = id;
      button.dispatchEvent(new MouseEvent('click', { bubbles: true }));
      button.remove();
    }
    playCombatSound('success', 0, '', 0, 0.65);
  });
  await s.until('the marker after the cancel clicks started', () => s.evaluate(n => globalThis.__q4.sounds.slice(n).some(r => r.key === 'success' && r.started), cancel));
  await s.settled();
  assert.deepEqual(await s.evaluate(n => globalThis.__q4.sounds.slice(n).map(r => r.key).filter(key => key !== 'success'), cancel), [], '#cardMergeCancel and #selectLogout: no cancel sound, no button sound');
  // The login button (LoginEngine.js:234). The form's own submit is held back: only the click is under test.
  const login = await s.evaluate(() => globalThis.__q4.sounds.length);
  await s.evaluate(() => {
    const form = document.querySelector('#loginForm'), button = document.querySelector('#loginSubmit');
    form.addEventListener('submit', event => { event.preventDefault(); event.stopImmediatePropagation(); }, { capture: true, once: true });
    const click = node => node.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
    const label = button.appendChild(document.createElement('span'));
    click(form); // not a button
    button.disabled = true;
    click(label); // inside a disabled button: no sound
    button.disabled = false;
    // M70 refutation: the public DOM can put data-tab on a login button. The tab guard is NOT equivalent to deleting it.
    // Probe absent/undefined/null/0/empty/false/prototype-key attribute values, then remove it before the one audible click.
    for (const value of [undefined, null, 0, '', false, 'toString', '__proto__', 'constructor']) {
      button.setAttribute('data-tab', String(value));
      click(label);
    }
    button.removeAttribute('data-tab');
    click(label);
    label.remove();
  });
  const heard = await s.until('the login button sound reported', () => s.evaluate(n => { const rows = globalThis.__q4.sounds.slice(n).filter(r => r.key === 'uiOriginalButton'); return rows.length ? rows : null; }, login));
  assert.equal(heard.length, 1);
  near(heard[0].volume, .5, 'the login button at the sound preference');
});

// ---- distance with the eye closed ---------------------------------------------------------------------------------------
page('Q4 distance: with the eye closed a hit is as far as the state push says; the open eye reads its sight view; unlisted is the master', {}, async s => {
  await s.until('audio context running', () => s.evaluate(() => combatAudioContext?.state === 'running'));
  const master = await s.evaluate(() => Math.min(audioPrefs.soundVolume / 100 * masterGain(), 1));
  assert.equal(master, .5);
  const own = await s.evaluate(() => [minimapLive.playerX, minimapLive.playerY]);
  assert.deepEqual(own, [170, 375], 'the own cell of the state push');
  near(await hit(s), master, 'eye closed, the state lists no monster: no coordinate');
  // The state push's monster list (app.js minimapLive.monsters) with the target 5 cells from the own cell.
  await s.evaluate(([id, x, y]) => { minimapLive = { ...minimapLive, monsters: [{ id: String(id), x, y }] }; }, [TARGET, own[0] + 3, own[1] + 4]);
  near(await hit(s), master * .825, 'eye closed: 5 cells by the state (SoundManager.js:192)');
  await s.evaluate(([id, x, y]) => { minimapLive = { ...minimapLive, monsters: [{ id, x, y }] }; }, [TARGET, own[0] + 25, own[1]]);
  near(await hit(s), master * .1, 'eye closed: 25 cells is the floor');
  // The open eye: self (10, 10) and the target 5 cells away in the sight view, while the state still says 25.
  await s.openEye([{ ...mob(POR, 12) }, { ...mob(TARGET, 15) }]);
  await s.until('both monsters in the sight view', () => s.evaluate(ids => {
    const view = globalThis.roOdinSight.view(performance.now());
    return ids.every(id => view.entities.some(entity => entity.id === id)) && view.entities.some(entity => entity.id === view.selfId);
  }, [POR, TARGET]));
  near(await hit(s), master * .825, 'eye open: the sight view');
  await s.click();
  await s.until('eye closed', () => s.evaluate(() => odinDamageView.isOpen() === false));
  near(await hit(s), master, 'closed again: the state push that followed lists no monster');
  await s.evaluate(([id, x, y]) => { minimapLive = { ...minimapLive, monsters: [{ id, x, y }] }; }, [TARGET, own[0] + 25, own[1]]);
  near(await hit(s), master * .1, 'closed, the state lists it again: the state cells');
});

// ---- the track change asks #bgm to play; #logout is not a button with a sound; ids of mixed types ---------------------------------
page('Q4 map music: a track change starts playback (BGM.js:142-149 loads and plays), and so does a paused same-file return', {}, async s => {
  await s.until('#bgm playing', () => s.evaluate(() => !document.querySelector('#bgm').paused));
  const plays = () => s.evaluate(() => globalThis.__q4.plays);
  const before = await plays();
  await s.evaluate(() => setMusicContext('geffen'));
  await s.until('play asked after the change', () => plays().then(n => n === before + 1));
  assert.equal((await bgm(s)).src, '/ro/client/bgm/13.mp3');
  // A change while the music is off or at 0 asks nothing (unlockAudio's own condition), and a film holds it as before.
  await s.evaluate(() => window.roAudio.set({ musicEnabled: false }));
  const off = await plays();
  await s.evaluate(() => setMusicContext('payon'));
  assert.equal((await bgm(s)).src, '/ro/client/bgm/14.mp3', 'the file still changes');
  assert.equal(await plays(), off, 'music off: no play asked');
  await s.evaluate(() => window.roAudio.set({ musicEnabled: true, musicVolume: 0 }));
  await s.evaluate(() => setMusicContext('alberta'));
  assert.equal(await plays(), off, 'volume 0: no play asked');
  await s.evaluate(() => window.roAudio.set({ musicVolume: 50 }));
  const on = await plays(); // turning the music back on may itself ask; the change is what is counted
  await s.evaluate(() => setMusicContext('geffen'));
  await s.until('play asked with music on', () => plays().then(n => n === on + 1));
});
page('Q4 button sound: #logout, #selectLogout and #cardMergeCancel make no sound (RBL has none there)', {}, async s => {
  await s.until('audio context running', () => s.evaluate(() => combatAudioContext?.state === 'running'));
  const before = await s.evaluate(() => globalThis.__q4.sounds.length);
  // The real #logout is bound to the page's logout; a stand-in with the same id takes the click, and goes away.
  await s.evaluate(() => {
    const real = document.querySelector('#logout'), stand = document.createElement('button');
    real.id = 'logout-real'; stand.id = 'logout'; document.body.append(stand);
    stand.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
    stand.remove(); real.id = 'logout';
  });
  await s.evaluate(() => playCombatSound('success', 0, '', 0, 0.65));
  await s.until('the marker after the click started', () => s.evaluate(n => globalThis.__q4.sounds.slice(n).some(r => r.key === 'success' && r.started), before));
  await s.settled();
  assert.deepEqual(await s.evaluate(n => globalThis.__q4.sounds.slice(n).map(r => r.key).filter(key => key !== 'success'), before), [], '#logout: no button sound, no cancel sound');
  assert.deepEqual(await s.evaluate(() => Object.keys(document.documentElement.dataset).filter(key => /(?:Started|Failed)$/.test(key)).sort()), ['uiOriginalButtonFailed', 'uiOriginalButtonStarted'], 'only the button sound is counted; no cancel counter');
  // reportCombatSound called from the page: the button sound is counted as started or failed (by `started` alone); no other key is counted.
  const probe = detail => s.evaluate(d => {
    const data = document.documentElement.dataset, read = () => [data.uiOriginalButtonStarted ?? '0', data.uiOriginalButtonFailed ?? '0'];
    const before = read();
    reportCombatSound(d);
    return { before, after: read(), keys: Object.keys(data).filter(key => /(?:Started|Failed)$/.test(key)).sort() };
  }, detail);
  const counters = ['uiOriginalButtonFailed', 'uiOriginalButtonStarted'];
  let seen;
  // A counter the page has not set yet starts from 0, whatever the attribute held.
  await s.evaluate(() => { delete document.documentElement.dataset.uiOriginalButtonStarted; delete document.documentElement.dataset.uiOriginalButtonFailed; });
  seen = await probe({ key: 'uiOriginalButton', started: true });
  assert.deepEqual(seen.after, ['1', '0'], 'no attribute yet: the first count is 1');
  await s.evaluate(() => { delete document.documentElement.dataset.uiOriginalButtonStarted; delete document.documentElement.dataset.uiOriginalButtonFailed; });
  seen = await probe({ key: 'uiOriginalButton', started: false });
  assert.deepEqual(seen.after, ['0', '1'], 'no attribute yet: the first failed count is 1');
  seen = await probe({ key: 'uiOriginalButton', started: true });
  assert.deepEqual([Number(seen.after[0]) - Number(seen.before[0]), Number(seen.after[1]) - Number(seen.before[1])], [1, 0], 'started: counted as started');
  for (const started of [false, undefined, null, 0, '']) {
    seen = await probe({ key: 'uiOriginalButton', started });
    assert.deepEqual([Number(seen.after[0]) - Number(seen.before[0]), Number(seen.after[1]) - Number(seen.before[1])], [0, 1], `started ${JSON.stringify(started)}: counted as failed`);
  }
  for (const key of ['uiOriginalCancel', 'success', 'levelUp', '', undefined, null, 0, 'toString', '__proto__', 'constructor']) for (const started of [true, false]) {
    seen = await probe({ key, started });
    assert.deepEqual([seen.after, seen.keys], [seen.before, counters], `key ${String(key)}: not counted`);
  }
});
page('Q4 distance: a sound source is found by id whatever type the id arrives in; null, undefined and prototype keys find nothing', {}, async s => {
  const cell = (entity, entities) => s.evaluate(([e, list]) => combatCueSinks.soundCell(e, { entities: list }), [entity, entities]);
  const list = [{ id: 5, x: 1, y: 2 }, { id: '7', x: 3, y: 4 }, { id: 0, x: 8, y: 9 }];
  assert.deepEqual(await cell(5, list), [1, 2]);
  assert.deepEqual(await cell('5', list), [1, 2], 'a string id finds a number id');
  assert.deepEqual(await cell(7, list), [3, 4], 'a number id finds a string id');
  assert.deepEqual(await cell(0, list), [8, 9]);
  for (const miss of [null, undefined, '', NaN, 'constructor', '__proto__', 'toString', 6]) assert.equal(await cell(miss, list), null, String(miss));
  assert.equal(await cell(0, [{ id: null, x: 1, y: 1 }, { id: undefined, x: 2, y: 2 }]), null, 'a null or undefined id is nobody');
  assert.equal(await s.evaluate(() => combatCueSinks.soundCell(null, undefined)), null);
  assert.equal(await s.evaluate(() => combatCueSinks.soundCell(5, undefined)), null, 'no view is no cell');
  // The text of a missing id is not an id: "null" and "undefined" find nothing, and nothing finds a null or undefined id.
  const words = [{ id: 'null', x: 1, y: 1 }, { id: 'undefined', x: 2, y: 2 }, { id: null, x: 3, y: 3 }, { id: undefined, x: 4, y: 4 }];
  for (const miss of [null, undefined, 'null', 'undefined']) assert.equal(await cell(miss, miss === 'null' || miss === 'undefined' ? [{ id: null, x: 3, y: 3 }, { id: undefined, x: 4, y: 4 }] : words), null, `${miss} among ${miss === null || miss === undefined ? 'the words' : 'missing ids'}`);
  assert.deepEqual(await cell('null', words), [1, 1], 'the string "null" is a string id like any other');
  // An account id that is not a number (Number(undefined)) is NaN: it names no one, not even an entry that is NaN too.
  assert.equal(await cell(NaN, [{ id: NaN, x: 5, y: 5 }, { id: 'NaN', x: 6, y: 6 }]), null, 'NaN finds no one');
  assert.equal(await cell('NaN', [{ id: NaN, x: 5, y: 5 }]), null, 'no one is found by the text NaN');
});
