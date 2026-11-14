// G8L-211 Q4 M36: every judgement, comparison and regular expression of the functions this change touched gets a mutant (a line
// removed and a condition changed), each killed from a public entry. Mutations live in memory only: ES modules through
// registerHooks, files a fixture reads as text (app.js, index.html, dashboard.mjs) through a patched readFileSync, and what the
// shipped-page fixture serves through fs/promises readFile. Each mutant has its own timeout and the #609 memory watchdog (a child
// over 2 GB, or the machine under 3 GB free, is killed and recorded INVALID, never KILLED). Q4_MUTANT_RESULTS names a file that
// gets one result line per mutant as it finishes; Q4_MUTANT_ONLY (a regular expression) runs a part of the table.
import assert from 'node:assert/strict';
import { appendFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { watchMemory } from './lib/odin-fx-hook-mutants.mjs';

const D = 'ops/ro-stack/dashboard/';
const AUDIO = D + 'combat-audio.mjs', PREFS = D + 'audio-prefs.mjs', APP = D + 'app.js', EYE = D + 'odin-eye.js', INDEX = D + 'index.html';
const SERVER = 'ops/ro-stack/dashboard.mjs', GEN = 'scripts/gen-map-bgm-table.mjs';
const NODE = './test-g211-q4-audio.mjs', BROWSER = './test-g211-q4-audio-browser.mjs', ACCOUNT = './test-master-volume-preferences.mjs';

const STATE_LINE = '    stateView: () => odinDamageView?.isOpen() ? null : stateSoundView(minimapLive, Number(gameEntryBootstrap?.character?.accountId)),\n';
const SAME_BLOCK = "  if (source === currentMusic) { // BGM.js:99: the same file keeps playing; it loops by the element's own attribute (BGM.js:47)\n    if (bgm.paused) unlockAudio();\n    return;\n  }\n";
const BUTTON = "if (button.matches('#loginForm button, #characterSelectForm button')) playCombatSound('uiOriginalButton');";
const KEY_RE = '/^[\\w@-]+\\.rsw$/', TRACK_RE = '/^\\w+\\.mp3$/i', NAME_RE = '/^(\\d+)(?:-[a-z]+)?\\.mp3$/';
const CHECK_LINE = "    if (!existsSync(output) || readFileSync(output, 'utf8').replaceAll('\\r\\n', '\\n') !== content) throw stale('is out of date');\n";

const cases = [
  // ---- combat-audio.mjs stateSoundView ----
  { name: 'state-no-guard', file: AUDIO, pattern: '^stateSoundView: no state', edits: [['  if (!live) return null;\n', '']] },
  { name: 'state-guard-inverted', file: AUDIO, pattern: '^stateSoundView: the own cell', edits: [['if (!live) return null;', 'if (live) return null;']] },
  { name: 'state-monsters-not-checked', file: AUDIO, pattern: '^stateSoundView: a state without', edits: [['Array.isArray(live.monsters) ? live.monsters : []', 'live.monsters ?? []']] },
  { name: 'state-monsters-never', file: AUDIO, pattern: '^stateSoundView: the own cell', edits: [['Array.isArray(live.monsters) ? live.monsters : []', '[]']] },
  { name: 'state-monsters-inverted', file: AUDIO, pattern: '^stateSoundView: ', edits: [['Array.isArray(live.monsters) ? live.monsters : []', '!Array.isArray(live.monsters) ? live.monsters : []']] },
  { name: 'state-monster-id-raw', file: AUDIO, pattern: '^stateSoundView: the own cell', edits: [['({ id: Number(id), x, y })', '({ id, x, y })']] },
  { name: 'state-monster-axes-swapped', file: AUDIO, pattern: '^stateSoundView: the own cell', edits: [['({ id: Number(id), x, y })', '({ id: Number(id), x: y, y: x })']] },
  { name: 'state-self-dropped', file: AUDIO, pattern: '^stateSoundView: the own cell', edits: [['[{ id: selfId, x: live.playerX, y: live.playerY }, ...monsters.map', '[...monsters.map']] },
  { name: 'state-self-axes-swapped', file: AUDIO, pattern: '^stateSoundView: the own cell', edits: [['x: live.playerX, y: live.playerY', 'x: live.playerY, y: live.playerX']] },
  { name: 'state-selfid-dropped', file: AUDIO, pattern: '^stateSoundView: the own cell', edits: [['return { selfId, entities:', 'return { entities:']] },
  // ---- combat-audio.mjs createSoundOutput.levelOf ----
  { name: 'level-state-not-asked', file: AUDIO, pattern: '^Legacy diff: a closed eye', edits: [['const shot = snapshot() ?? stateView(),', 'const shot = snapshot(),']] },
  { name: 'level-state-first', file: AUDIO, pattern: '^Legacy diff: the same pairs through an open eye', edits: [['const shot = snapshot() ?? stateView(),', 'const shot = stateView() ?? snapshot(),']] },
  { name: 'level-state-for-any-falsy', file: AUDIO, pattern: '^createSoundOutput: a snapshot that answers', edits: [['snapshot() ?? stateView()', 'snapshot() || stateView()']] },
  { name: 'output-stateview-default-removed', file: AUDIO, pattern: '^createSoundOutput: without a stateView', edits: [['stateView = () => null, diagnose', 'stateView, diagnose']] },
  // ---- combat-audio.mjs createEffectSound.playState ----
  { name: 'flat-list-empty', file: AUDIO, pattern: '^createEffectSound.playState', edits: [["Object.freeze(['effect/assasin_cloaking.wav'])", 'Object.freeze([])']] },
  { name: 'flat-always', file: AUDIO, pattern: '^createEffectSound.playState', edits: [['STATE_SOUNDS_WITHOUT_DISTANCE.includes(wav) ? null : position', 'null']] },
  { name: 'flat-never', file: AUDIO, pattern: '^createEffectSound.playState', edits: [['STATE_SOUNDS_WITHOUT_DISTANCE.includes(wav) ? null : position', 'position']] },
  { name: 'flat-inverted', file: AUDIO, pattern: '^createEffectSound.playState', edits: [['STATE_SOUNDS_WITHOUT_DISTANCE.includes(wav) ? null : position', 'STATE_SOUNDS_WITHOUT_DISTANCE.includes(wav) ? position : null']] },
  { name: 'flat-line-removed', file: AUDIO, pattern: '^createEffectSound.playState', edits: [['    sound.play(wav, whenMs, valid, STATE_SOUNDS_WITHOUT_DISTANCE.includes(wav) ? null : position);\n', '']] },
  { name: 'flat-gate-dropped', file: AUDIO, pattern: '^createEffectSound.playState', edits: [['sound.play(wav, whenMs, valid, STATE', 'sound.play(wav, whenMs, undefined, STATE']] },
  { name: 'flat-time-dropped', file: AUDIO, pattern: '^createEffectSound.playState', edits: [['sound.play(wav, whenMs, valid, STATE', 'sound.play(wav, 0, valid, STATE']] },
  { name: 'flat-legacy-gain-not-flat', file: AUDIO, pattern: '^Legacy diff: the cloaking sound', edits: [['STATE_SOUNDS_WITHOUT_DISTANCE.includes(wav) ? null : position', 'position']] },
  // ---- app.js connectCombatCues: the closed eye's cells ----
  { name: 'app-state-view-absent', file: APP, pattern: '^app wiring: with the eye closed', edits: [[STATE_LINE, '']] },
  { name: 'app-state-for-open-eye', file: APP, pattern: '^app wiring: an open eye whose sight view answers nothing', edits: [['odinDamageView?.isOpen() ? null : stateSoundView(', 'false ? null : stateSoundView(']] },
  { name: 'app-state-inverted', file: APP, pattern: '^app wiring: with the eye closed', edits: [['odinDamageView?.isOpen() ? null : stateSoundView(', '!odinDamageView?.isOpen() ? null : stateSoundView(']] },
  { name: 'app-state-eye-optional', file: APP, pattern: '^app wiring: a page whose eye never mounted', edits: [['stateView: () => odinDamageView?.isOpen() ?', 'stateView: () => odinDamageView.isOpen() ?']] },
  { name: 'app-state-live-dropped', file: APP, pattern: '^app wiring: with the eye closed', edits: [['stateSoundView(minimapLive, Number(', 'stateSoundView(null, Number(']] },
  { name: 'app-state-self-raw', file: APP, pattern: '^app wiring: the own id of a closed eye', edits: [['stateSoundView(minimapLive, Number(gameEntryBootstrap?.character?.accountId))', 'stateSoundView(minimapLive, gameEntryBootstrap?.character?.accountId)']] },
  { name: 'app-state-bootstrap-optional', file: APP, pattern: '^app wiring: a closed eye before the game', edits: [['minimapLive, Number(gameEntryBootstrap?.character?.accountId)', 'minimapLive, Number(gameEntryBootstrap.character?.accountId)']] },
  { name: 'app-state-character-optional', file: APP, pattern: '^app wiring: a closed eye before the game', edits: [['minimapLive, Number(gameEntryBootstrap?.character?.accountId)', 'minimapLive, Number(gameEntryBootstrap?.character.accountId)']] },
  { name: 'app-state-not-in-module-list', file: APP, pattern: '^app wiring: with the eye closed', edits: [['createWeaponTypeOf, createEffectSound, stateSoundView },', 'createWeaponTypeOf, createEffectSound },']] },
  // ---- app.js eye mount playEffect, odin-eye.js sound ----
  { name: 'app-effect-never-state', file: APP, pattern: '^app wiring: the eye plays the cloaking', edits: [['(wav, tick, valid, cell, state) => state ? combatCueSinks', '(wav, tick, valid, cell, state) => false ? combatCueSinks']] },
  { name: 'app-effect-always-state', file: APP, pattern: "^app wiring: an effect's wav keeps", edits: [['(wav, tick, valid, cell, state) => state ? combatCueSinks', '(wav, tick, valid, cell, state) => true ? combatCueSinks']] },
  { name: 'app-effect-state-inverted', file: APP, pattern: '^app wiring: the eye plays the cloaking', edits: [['(wav, tick, valid, cell, state) => state ? combatCueSinks', '(wav, tick, valid, cell, state) => !state ? combatCueSinks']] },
  { name: 'app-effect-state-cell-dropped', file: APP, pattern: '^app wiring: the eye plays the cloaking', edits: [['combatCueSinks?.effectSound.playState(wav, tick, valid, cell)', 'combatCueSinks?.effectSound.playState(wav, tick, valid)']] },
  { name: 'eye-state-flag-dropped', file: EYE, pattern: '^app wiring: the eye plays the cloaking', edits: [['view => options.soundCell?.(entity, view) || null, true); }', 'view => options.soundCell?.(entity, view) || null); }']] },
  { name: 'eye-state-flag-false', file: EYE, pattern: '^app wiring: the eye plays the cloaking', edits: [['view => options.soundCell?.(entity, view) || null, true); }', 'view => options.soundCell?.(entity, view) || null, false); }']] },
  // ---- default volumes: app.js, audio-prefs.mjs, dashboard.mjs ----
  { name: 'app-default-music-40', file: APP, test: BROWSER, pattern: '^Q4 defaults: a new player', edits: [['musicVolume: 50, // RBL Preferences/Audio.js:21', 'musicVolume: 40, // RBL Preferences/Audio.js:21']] },
  { name: 'app-default-sound-70', file: APP, test: BROWSER, pattern: '^Q4 defaults: a new player', edits: [['soundVolume: 50, // RBL Preferences/Audio.js:26 Sound.volume 0.5\n    masterVolume', 'soundVolume: 70, // RBL Preferences/Audio.js:26 Sound.volume 0.5\n    masterVolume']] },
  { name: 'prefs-default-music-40', file: PREFS, pattern: '^Legacy diff: a first visit', edits: [['musicVolume: 50, soundVolume: 50,', 'musicVolume: 40, soundVolume: 50,']] },
  { name: 'prefs-default-sound-70', file: PREFS, pattern: '^Legacy diff: a first visit', edits: [['musicVolume: 50, soundVolume: 50,', 'musicVolume: 50, soundVolume: 70,']] },
  { name: 'prefs-default-for-stored', file: PREFS, pattern: '^defaults: a stored preference', edits: [["return {...DEFAULTS, ...JSON.parse(globalThis.localStorage?.getItem(KEY) || '{}')};", "return {...JSON.parse(globalThis.localStorage?.getItem(KEY) || '{}'), ...DEFAULTS};"]] },
  { name: 'server-default-music-40', file: SERVER, test: ACCOUNT, script: true, edits: [['  musicVolume: 50, // RBL Preferences/Audio.js:21 BGM.volume 0.5; an account', '  musicVolume: 40, // RBL Preferences/Audio.js:21 BGM.volume 0.5; an account']] },
  { name: 'server-default-sound-70', file: SERVER, test: ACCOUNT, script: true, edits: [['  soundVolume: 50, // RBL Preferences/Audio.js:26 Sound.volume 0.5\n  masterVolume', '  soundVolume: 70, // RBL Preferences/Audio.js:26 Sound.volume 0.5\n  masterVolume']] },
  // ---- app.js mapMusicSource / setMusicContext, index.html ----
  { name: 'music-null-plays', file: APP, test: BROWSER, pattern: '^Q4 map music: each map', edits: [['return track === null ? null : root +', 'return root +']] },
  { name: 'music-unknown-is-null', file: APP, test: BROWSER, pattern: '^Q4 map music: each map', edits: [['return track === null ? null : root +', 'return track == null ? null : root +']] },
  { name: 'music-null-inverted', file: APP, test: BROWSER, pattern: '^Q4 map music: each map', edits: [['return track === null ? null : root +', 'return track !== null ? null : root +']] },
  { name: 'music-no-fallback', file: APP, test: BROWSER, pattern: '^Q4 map music: each map', edits: [["(files[track] ?? files['01.mp3'])", '(files[track])']] },
  { name: 'music-always-01', file: APP, test: BROWSER, pattern: '^Q4 map music: each map', edits: [["(files[track] ?? files['01.mp3'])", "(files['01.mp3'] ?? files[track])"]] },
  { name: 'music-key-without-rsw', file: APP, test: BROWSER, pattern: '^Q4 map music: each map', edits: [['track = tracks[`${context}.rsw`];', 'track = tracks[context];']] },
  { name: 'music-table-not-loaded', file: INDEX, test: BROWSER, pattern: '^Q4 map music: each map', edits: [['    <script src="/map-bgm.generated.js" defer></script>\n', '']] },
  { name: 'music-nonmap-plays', file: APP, test: BROWSER, pattern: '^Q4 map music: every map', edits: [["  if (typeof context !== 'string' || !context) return; // no map is known yet\n", '']] },
  { name: 'music-type-inverted', file: APP, test: BROWSER, pattern: '^Q4 map music: every map', edits: [["typeof context !== 'string' || !context", "typeof context === 'string' || !context"]] },
  { name: 'music-empty-plays', file: APP, test: BROWSER, pattern: '^Q4 map music: every map', edits: [["typeof context !== 'string' || !context", "typeof context !== 'string'"]] },
  { name: 'music-type-unchecked', file: APP, test: BROWSER, pattern: '^Q4 map music: every map', edits: [["typeof context !== 'string' || !context", '!context']] },
  { name: 'music-empty-inverted', file: APP, test: BROWSER, pattern: '^Q4 map music: every map', edits: [["typeof context !== 'string' || !context", "typeof context !== 'string' || context"]] },
  { name: 'music-null-source-set', file: APP, test: BROWSER, pattern: '^Q4 map music: each map', edits: [['  if (source === null) return;\n', '']] },
  { name: 'music-null-source-inverted', file: APP, test: BROWSER, pattern: '^Q4 map music: each map', edits: [['if (source === null) return;', 'if (source !== null) return;']] },
  { name: 'music-same-reloads', file: APP, test: BROWSER, pattern: '^Q4 map music: each map', edits: [[SAME_BLOCK, '']] },
  { name: 'music-same-inverted', file: APP, test: BROWSER, pattern: '^Q4 map music: each map', edits: [['if (source === currentMusic) {', 'if (source !== currentMusic) {']] },
  { name: 'music-paused-not-resumed', file: APP, test: BROWSER, pattern: '^Q4 map music: the same map again', edits: [['    if (bgm.paused) unlockAudio();\n', '']] },
  { name: 'music-paused-inverted', file: APP, test: BROWSER, pattern: '^Q4 map music: the same map again', edits: [['if (bgm.paused) unlockAudio();', 'if (!bgm.paused) unlockAudio();']] },
  { name: 'music-film-ignored', file: APP, test: BROWSER, pattern: '^Q4 map music: the same map again', edits: [['function setMusicContext(context) {\n  if (worldMapTravelPresentation?.isTransitionActive()) return;\n', 'function setMusicContext(context) {\n']] },
  { name: 'music-film-inverted', file: APP, test: BROWSER, pattern: '^Q4 map music: the same map again', edits: [['function setMusicContext(context) {\n  if (worldMapTravelPresentation?.isTransitionActive()) return;', 'function setMusicContext(context) {\n  if (!worldMapTravelPresentation?.isTransitionActive()) return;']] },
  { name: 'music-film-optional', file: APP, test: BROWSER, pattern: '^Q4 map music: each map', edits: [['function setMusicContext(context) {\n  if (worldMapTravelPresentation?.isTransitionActive()) return;', 'function setMusicContext(context) {\n  if (worldMapTravelPresentation.isTransitionActive()) return;']] },
  // ---- app.js renderEventDelta: a LOG row makes no sound (Q4b: the retired LOG-text triggers come back one kind at a time) ----
  { name: 'log-sound-flywing-restored', file: APP, test: BROWSER, pattern: '^Q4b LOG text', edits: [["    log.append(row);\n    if (!reset) requestAnimationFrame(() => presentCombatEvent(row, line));\n", "    log.append(row);\n    if (/^(?:蒼蠅翅膀傳送完成|Fly Wing relocated)$/.test(line)) playCombatSound('flyWing', 0, '', 0, 0.72);\n    if (!reset) requestAnimationFrame(() => presentCombatEvent(row, line));\n"]] },
  { name: 'log-sound-flywing-reset-gate-restored', file: APP, test: BROWSER, pattern: '^Q4b LOG text', edits: [["    log.append(row);\n    if (!reset) requestAnimationFrame(() => presentCombatEvent(row, line));\n", "    log.append(row);\n    if (!reset || !/^(?:蒼蠅翅膀傳送完成|Fly Wing relocated)$/.test(line)) playCombatSound('flyWing', 0, '', 0, 0.72);\n    if (!reset) requestAnimationFrame(() => presentCombatEvent(row, line));\n"]] },
  { name: 'log-sound-flywing-fresh-only-restored', file: APP, test: BROWSER, pattern: '^Q4b LOG text', edits: [["    log.append(row);\n    if (!reset) requestAnimationFrame(() => presentCombatEvent(row, line));\n", "    log.append(row);\n    if (!reset && /^(?:蒼蠅翅膀傳送完成|Fly Wing relocated)$/.test(line)) playCombatSound('flyWing', 0, '', 0, 0.72);\n    if (!reset) requestAnimationFrame(() => presentCombatEvent(row, line));\n"]] },
  { name: 'log-sound-joblevel-restored', file: APP, test: BROWSER, pattern: '^Q4b LOG text', edits: [["    log.append(row);\n    if (!reset) requestAnimationFrame(() => presentCombatEvent(row, line));\n", "    log.append(row);\n    if (/Job (?:Level|Lv).*?(?:up|提升)|職業等級/i.test(line)) playCombatSound('levelUp', 0, '', 0, 0.65);\n    if (!reset) requestAnimationFrame(() => presentCombatEvent(row, line));\n"]] },
  { name: 'log-sound-level-restored', file: APP, test: BROWSER, pattern: '^Q4b LOG text', edits: [["    log.append(row);\n    if (!reset) requestAnimationFrame(() => presentCombatEvent(row, line));\n", "    log.append(row);\n    if (/Base (?:Level|Lv).*?(?:up|提升)|等級提升|level up/i.test(line)) playCombatSound('levelUp', 0, '', 0, 0.65);\n    if (!reset) requestAnimationFrame(() => presentCombatEvent(row, line));\n"]] },
  { name: 'log-sound-level-fresh-only-restored', file: APP, test: BROWSER, pattern: '^Q4b LOG text', edits: [["    log.append(row);\n    if (!reset) requestAnimationFrame(() => presentCombatEvent(row, line));\n", "    log.append(row);\n    if (!reset && /Base (?:Level|Lv).*?(?:up|提升)|等級提升|level up/i.test(line)) playCombatSound('levelUp', 0, '', 0, 0.65);\n    if (!reset) requestAnimationFrame(() => presentCombatEvent(row, line));\n"]] },
  { name: 'log-sound-level-reset-only-restored', file: APP, test: BROWSER, pattern: '^Q4b LOG text', edits: [["    log.append(row);\n    if (!reset) requestAnimationFrame(() => presentCombatEvent(row, line));\n", "    log.append(row);\n    if (reset && /Base (?:Level|Lv).*?(?:up|提升)|等級提升|level up/i.test(line)) playCombatSound('levelUp', 0, '', 0, 0.65);\n    if (!reset) requestAnimationFrame(() => presentCombatEvent(row, line));\n"]] },
  { name: 'log-sound-heal-restored', file: APP, test: BROWSER, pattern: '^Q4b LOG text', edits: [["    log.append(row);\n    if (!reset) requestAnimationFrame(() => presentCombatEvent(row, line));\n", "    log.append(row);\n    if (/heal|healed|恢復|治癒/i.test(line)) playCombatSound('uiCancel', 0, '', 0, 0.52);\n    if (!reset) requestAnimationFrame(() => presentCombatEvent(row, line));\n"]] },
  { name: 'log-sound-any-row', file: APP, test: BROWSER, pattern: '^Q4b LOG text', edits: [["    log.append(row);\n    if (!reset) requestAnimationFrame(() => presentCombatEvent(row, line));\n", "    log.append(row);\n    playCombatSound('uiCancel', 0, '', 0, 0.52);\n    if (!reset) requestAnimationFrame(() => presentCombatEvent(row, line));\n"]] },
  { name: 'native-log-sound-restored', file: D + 'native-log-presentation.js', test: './test-player-combat-authority.mjs', pattern: '^fresh effects only', edits: [["        if (!historical) {\n", "        if (!historical) {\n          deps.playInterfaceEventSound(event.line);\n"]] },
  { name: 'native-log-sound-restored-historical', file: D + 'native-log-presentation.js', test: './test-player-combat-authority.mjs', pattern: '^fresh effects only', edits: [["        if (!historical) {\n", "        deps.playInterfaceEventSound?.(event.line);\n        if (!historical) {\n"]] },
  { name: 'table-uiOriginalCancel-restored', file: APP, test: BROWSER, pattern: '^Q4b LOG text', edits: [["  uiOriginalButton: `${officialCombatSoundRoot}/ui_button_original.wav`,\n", "  uiOriginalButton: `${officialCombatSoundRoot}/ui_button_original.wav`,\n  uiOriginalCancel: `${officialCombatSoundRoot}/ui_cancel_original.wav`,\n"]] },
  { name: 'table-jobLevelUp-restored', file: APP, test: BROWSER, pattern: '^Q4b LOG text', edits: [["  uiOriginalButton: `${officialCombatSoundRoot}/ui_button_original.wav`,\n", "  uiOriginalButton: `${officialCombatSoundRoot}/ui_button_original.wav`,\n  jobLevelUp: `${officialCombatSoundRoot}/job_level_up.wav`,\n"]] },
  { name: 'table-heal-restored', file: APP, test: BROWSER, pattern: '^Q4b LOG text', edits: [["  uiOriginalButton: `${officialCombatSoundRoot}/ui_button_original.wav`,\n", "  uiOriginalButton: `${officialCombatSoundRoot}/ui_button_original.wav`,\n  heal: `${officialCombatSoundRoot}/heal.wav`,\n"]] },
  // ---- app.js the click handler: the cancel sound of #selectLogout / #cardMergeCancel stays gone (Q4b) ----
  { name: 'cancel-restored-both', file: APP, test: BROWSER, pattern: '^Q4 button sound: choosing', edits: [["  if (button.matches('#loginForm button, #characterSelectForm button')) playCombatSound('uiOriginalButton');", "  if (button.matches('#selectLogout, #cardMergeCancel')) { playCombatSound('uiCancel', 0, '', 0, 0.38); return; }\n  if (button.matches('#loginForm button, #characterSelectForm button')) playCombatSound('uiOriginalButton');"]] },
  { name: 'cancel-restored-selectlogout', file: APP, test: BROWSER, pattern: '^Q4 button sound: choosing', edits: [["  if (button.matches('#loginForm button, #characterSelectForm button')) playCombatSound('uiOriginalButton');", "  if (button.matches('#selectLogout')) { playCombatSound('uiCancel', 0, '', 0, 0.38); return; }\n  if (button.matches('#loginForm button, #characterSelectForm button')) playCombatSound('uiOriginalButton');"]] },
  { name: 'cancel-restored-cardmerge', file: APP, test: BROWSER, pattern: '^Q4 button sound: choosing', edits: [["  if (button.matches('#loginForm button, #characterSelectForm button')) playCombatSound('uiOriginalButton');", "  if (button.matches('#cardMergeCancel')) { playCombatSound('uiCancel', 0, '', 0, 0.38); return; }\n  if (button.matches('#loginForm button, #characterSelectForm button')) playCombatSound('uiOriginalButton');"]] },
  { name: 'cancel-restored-original-key', file: APP, test: BROWSER, pattern: '^Q4 button sound: choosing', edits: [["  if (button.matches('#loginForm button, #characterSelectForm button')) playCombatSound('uiOriginalButton');", "  if (button.matches('#selectLogout, #cardMergeCancel')) { playCombatSound('uiOriginalButton', 0, '', 0, 0.38); return; }\n  if (button.matches('#loginForm button, #characterSelectForm button')) playCombatSound('uiOriginalButton');"]] },
  { name: 'cancel-restored-logout-button', file: APP, test: BROWSER, pattern: '^Q4 button sound: #logout', edits: [["  if (button.matches('#loginForm button, #characterSelectForm button')) playCombatSound('uiOriginalButton');", "  if (button.matches('#selectLogout, #cardMergeCancel, #logout')) { playCombatSound('uiCancel', 0, '', 0, 0.38); return; }\n  if (button.matches('#loginForm button, #characterSelectForm button')) playCombatSound('uiOriginalButton');"]] },
  // ---- app.js reportCombatSound: only the button sound is counted ----
  { name: 'report-key-inverted', file: APP, test: BROWSER, pattern: '^Q4 button sound: choosing', edits: [["  if (detail.key === 'uiOriginalButton') {\n", "  if (detail.key !== 'uiOriginalButton') {\n"]] },
  { name: 'report-key-any', file: APP, test: BROWSER, pattern: '^Q4 button sound: #logout', edits: [["  if (detail.key === 'uiOriginalButton') {\n", "  if (true) {\n"]] },
  { name: 'report-key-never', file: APP, test: BROWSER, pattern: '^Q4 button sound: choosing', edits: [["  if (detail.key === 'uiOriginalButton') {\n", "  if (false) {\n"]] },
  { name: 'report-cancel-key-restored', file: APP, test: BROWSER, pattern: '^Q4 button sound: choosing', edits: [["  if (detail.key === 'uiOriginalButton') {\n", "  if (detail.key === 'uiOriginalButton' || detail.key === 'uiOriginalCancel') {\n"]] },
  { name: 'report-started-inverted', file: APP, test: BROWSER, pattern: '^Q4 button sound: #logout', edits: [["detail.started ? 'Started' : 'Failed'", "detail.started ? 'Failed' : 'Started'"]] },
  { name: 'report-started-always', file: APP, test: BROWSER, pattern: '^Q4 button sound: #logout', edits: [["detail.started ? 'Started' : 'Failed'", "'Started'"]] },
  { name: 'report-count-from-1', file: APP, test: BROWSER, pattern: '^Q4 button sound: choosing', edits: [["dataset[counter] ?? 0) + 1)", "dataset[counter] ?? 1) + 1)"]] },
  { name: 'report-count-by-2', file: APP, test: BROWSER, pattern: '^Q4 button sound: choosing', edits: [["dataset[counter] ?? 0) + 1)", "dataset[counter] ?? 0) + 2)"]] },
  { name: 'report-dataset-dropped', file: APP, test: BROWSER, pattern: '^Q4 button sound: choosing', edits: [["    document.documentElement.dataset[counter] = value;\n", ""]] },
  { name: 'report-session-dropped', file: APP, test: BROWSER, pattern: '^Q4 button sound: choosing', edits: [["    try { sessionStorage.setItem(counter, value); } catch {}\n", ""]] },
  { name: 'report-counter-list-cancel-restored', file: APP, test: BROWSER, pattern: '^Q4 button sound: #logout', edits: [["['uiOriginalButtonStarted', 'uiOriginalButtonFailed']", "['uiOriginalButtonStarted', 'uiOriginalButtonFailed', 'uiOriginalCancelStarted', 'uiOriginalCancelFailed']"]] },
  { name: 'report-event-dropped', file: APP, test: BROWSER, pattern: '^Q4 button sound: choosing', edits: [["  document.dispatchEvent(new CustomEvent('ro-combat-sound', { detail }));\n}", "}"]] },
  // ---- app.js the click handler ----
  { name: 'button-sound-gone', file: APP, test: BROWSER, pattern: '^Q4 button sound', edits: [['  ' + BUTTON + '\n', '']] },
  { name: 'button-any', file: APP, test: BROWSER, pattern: '^Q4 button sound', edits: [["if (button.matches('#loginForm button, #characterSelectForm button')) playCombatSound", 'if (true) playCombatSound']] },
  { name: 'button-inverted', file: APP, test: BROWSER, pattern: '^Q4 button sound', edits: [["if (button.matches('#loginForm button, #characterSelectForm button')) playCombatSound", "if (!button.matches('#loginForm button, #characterSelectForm button')) playCombatSound"]] },
  { name: 'button-no-charselect', file: APP, test: BROWSER, pattern: '^Q4 button sound', edits: [["button.matches('#loginForm button, #characterSelectForm button')) playCombatSound", "button.matches('#loginForm button')) playCombatSound"]] },
  { name: 'button-no-login', file: APP, test: BROWSER, pattern: '^Q4 button sound', edits: [["button.matches('#loginForm button, #characterSelectForm button')) playCombatSound", "button.matches('#characterSelectForm button')) playCombatSound"]] },
  { name: 'button-quiet', file: APP, test: BROWSER, pattern: '^Q4 button sound', edits: [["playCombatSound('uiOriginalButton');", "playCombatSound('uiOriginalButton', 0, '', 0, 0.38);"]] },
  { name: 'button-tab-check-removed', file: APP, test: BROWSER, pattern: '^Q4 button sound', edits: [[" || button.matches('[data-tab]')", '']] },
  { name: 'button-tab-check-inverted', file: APP, test: BROWSER, pattern: '^Q4 button sound', edits: [["|| button.matches('[data-tab]')", "|| !button.matches('[data-tab]')"]] },
  { name: 'button-disabled-sounds', file: APP, test: BROWSER, pattern: '^Q4 button sound', edits: [["if (!button || button.disabled || button.matches('[data-tab]')) return;", "if (!button || button.matches('[data-tab]')) return;"]] },
  { name: 'button-nonbutton-crashes', file: APP, test: BROWSER, pattern: '^Q4 button sound', edits: [["if (!button || button.disabled || button.matches('[data-tab]')) return;", "if (button.disabled || button.matches('[data-tab]')) return;"]] },
  // ---- PR632 round 2 (M-1) app.js syncAudioControls: #bgm.volume and #bgm.muted, RBL BGM.js:142,180 ----
  { name: 'bgm-volume-halved', file: APP, test: BROWSER, pattern: '^Q4 music volume: #bgm', edits: [['audioPrefs.musicVolume / 100 * masterGain()', 'audioPrefs.musicVolume / 200 * masterGain()']] },
  { name: 'bgm-volume-capped-at-half', file: APP, test: BROWSER, pattern: '^Q4 music volume: #bgm', edits: [['Math.max(0, Math.min(1, audioPrefs.musicVolume', 'Math.max(0, Math.min(0.5, audioPrefs.musicVolume']] },
  { name: 'bgm-volume-cap-removed', file: APP, test: BROWSER, pattern: '^Q4 music volume: a stored', edits: [['Math.max(0, Math.min(1, audioPrefs.musicVolume / 100 * masterGain()))', 'Math.max(0, audioPrefs.musicVolume / 100 * masterGain())']] },
  { name: 'bgm-volume-floor-removed', file: APP, test: BROWSER, pattern: '^Q4 music volume: a stored', edits: [['Math.max(0, Math.min(1, audioPrefs.musicVolume / 100 * masterGain()))', 'Math.min(1, audioPrefs.musicVolume / 100 * masterGain())']] },
  { name: 'bgm-volume-master-dropped', file: APP, test: BROWSER, pattern: '^Q4 music volume: #bgm', edits: [['audioPrefs.musicVolume / 100 * masterGain()', 'audioPrefs.musicVolume / 100']] },
  { name: 'bgm-volume-master-inverted', file: APP, test: BROWSER, pattern: '^Q4 music volume: #bgm', edits: [['audioPrefs.musicVolume / 100 * masterGain()', 'audioPrefs.musicVolume / 100 * (1 - masterGain())']] },
  { name: 'bgm-volume-line-removed', file: APP, test: BROWSER, pattern: '^Q4 music volume: #bgm', edits: [['  bgm.volume = Math.max(0, Math.min(1, audioPrefs.musicVolume / 100 * masterGain()));\n', '']] },
  { name: 'bgm-muted-music-off-ignored', file: APP, test: BROWSER, pattern: '^Q4 music volume: #bgm', edits: [['!(audioPrefs.musicEnabled && !audioPrefs.muted)', '!(!audioPrefs.muted)']] },
  { name: 'bgm-muted-mute-ignored', file: APP, test: BROWSER, pattern: '^Q4 music volume: #bgm', edits: [['!(audioPrefs.musicEnabled && !audioPrefs.muted)', '!(audioPrefs.musicEnabled)']] },
  { name: 'bgm-muted-or-instead-of-and', file: APP, test: BROWSER, pattern: '^Q4 music volume: #bgm', edits: [['!(audioPrefs.musicEnabled && !audioPrefs.muted)', '!(audioPrefs.musicEnabled || !audioPrefs.muted)']] },
  { name: 'bgm-muted-inverted', file: APP, test: BROWSER, pattern: '^Q4 music volume: #bgm', edits: [['bgm.muted = !(audioPrefs.musicEnabled && !audioPrefs.muted)', 'bgm.muted = (audioPrefs.musicEnabled && !audioPrefs.muted)']] },
  { name: 'bgm-muted-service-ignored', file: APP, test: BROWSER, pattern: '^Q4 music volume: #bgm', edits: [['!audioPrefs.muted) || serviceMusicActive;', '!audioPrefs.muted);']] },
  { name: 'bgm-muted-service-and', file: APP, test: BROWSER, pattern: '^Q4 music volume: #bgm', edits: [['!audioPrefs.muted) || serviceMusicActive;', '!audioPrefs.muted) && serviceMusicActive;']] },
  // ---- app.js setMusicContext: the change asks #bgm to play (unlockAudio), under unlockAudio's own conditions ----
  { name: 'music-change-unlock-removed', file: APP, test: BROWSER, pattern: '^Q4 map music: a track change', edits: [['  bgm.load();\n  unlockAudio();\n}', '  bgm.load();\n}']] },
  { name: 'music-change-load-removed', file: APP, test: BROWSER, pattern: '^Q4 map music: each map', edits: [['  bgm.src = source;\n  bgm.load();\n  unlockAudio();', '  bgm.src = source;\n  unlockAudio();']] },
  { name: 'unlock-music-off-ignored', file: APP, test: BROWSER, pattern: '^Q4 map music: a track change', edits: [['      audioPrefs.musicEnabled && audioPrefs.musicVolume > 0)', '      audioPrefs.musicVolume > 0)']] },
  { name: 'unlock-volume-zero-ignored', file: APP, test: BROWSER, pattern: '^Q4 map music: a track change', edits: [['audioPrefs.musicEnabled && audioPrefs.musicVolume > 0)', 'audioPrefs.musicEnabled)']] },
  { name: 'unlock-volume-inverted', file: APP, test: BROWSER, pattern: '^Q4 map music: a track change', edits: [['audioPrefs.musicVolume > 0)', 'audioPrefs.musicVolume < 1)']] },
  { name: 'unlock-film-ignored', file: APP, test: BROWSER, pattern: '^Q4 map music: the same map again', edits: [['  if (!worldMapTravelPresentation?.isTransitionActive() &&\n      audioPrefs.musicEnabled', '  if (audioPrefs.musicEnabled']] },
  // ---- app.js the click handler: #logout, #selectLogout ----
  { name: 'rv-logout-plays-button-sound', file: APP, test: BROWSER, pattern: '^Q4 button sound: #logout', edits: [["#loginForm button, #characterSelectForm button')) playCombatSound", "#loginForm button, #characterSelectForm button, #logout')) playCombatSound"]] },
  // ---- app.js connectCombatCues soundCell: an id is found by its text, a missing id is nobody ----
  { name: 'cc-soundcell-find-id', file: APP, test: BROWSER, pattern: '^Q4 distance: a sound source', edits: [['String(id) === String(entity)', 'id == entity']] },
  { name: 'cc-soundcell-strict-id', file: APP, test: BROWSER, pattern: '^Q4 distance: a sound source', edits: [['String(id) === String(entity)', 'id === entity']] },
  { name: 'cc-soundcell-number-id', file: APP, test: BROWSER, pattern: '^Q4 distance: a sound source', edits: [['String(id) === String(entity)', 'Number(id) === Number(entity)']] },
  { name: 'cc-soundcell-entity-guard-removed', file: APP, test: BROWSER, pattern: '^Q4 distance: a sound source', edits: [['nobody(entity) ? null : view?.entities', 'view?.entities']] },
  { name: 'cc-soundcell-entity-guard-inverted', file: APP, test: BROWSER, pattern: '^Q4 distance: a sound source', edits: [['nobody(entity) ? null : view?.entities', '!nobody(entity) ? null : view?.entities']] },
  { name: 'cc-soundcell-id-guard-removed', file: APP, test: BROWSER, pattern: '^Q4 distance: a sound source', edits: [['!nobody(id) && String(id)', 'String(id)']] },
  { name: 'cc-soundcell-id-guard-inverted', file: APP, test: BROWSER, pattern: '^Q4 distance: a sound source', edits: [['!nobody(id) && String(id)', 'nobody(id) && String(id)']] },
  { name: 'cc-soundcell-view-required', file: APP, test: BROWSER, pattern: '^Q4 distance: a sound source', edits: [['null : view?.entities.find(', 'null : view.entities.find(']] },
  { name: 'cc-soundcell-found-inverted', file: APP, test: BROWSER, pattern: '^Q4 distance: a sound source', edits: [['return found ? [found.x, found.y] : null;', 'return !found ? [found.x, found.y] : null;']] },
  { name: 'cc-soundcell-axes-swapped', file: APP, test: BROWSER, pattern: '^Q4 distance: a sound source', edits: [['return found ? [found.x, found.y] : null;', 'return found ? [found.y, found.x] : null;']] },
  { name: 'cc-soundcell-nan-is-someone', file: APP, test: BROWSER, pattern: '^Q4 distance: a sound source', edits: [['value == null || Number.isNaN(value)', 'value == null']] },
  { name: 'cc-soundcell-nullish-is-someone', file: APP, test: BROWSER, pattern: '^Q4 distance: a sound source', edits: [['value == null || Number.isNaN(value)', 'Number.isNaN(value)']] },
  { name: 'cc-soundcell-nan-always', file: APP, test: BROWSER, pattern: '^Q4 distance: a sound source', edits: [['value == null || Number.isNaN(value)', 'value == null || true']] },
  { name: 'cc-soundcell-always-null', file: APP, test: BROWSER, pattern: '^Q4 distance: a sound source', edits: [['return found ? [found.x, found.y] : null;', 'return null;']] },
  // ---- app.js the item double-click (before the command leaves): the retired sounds come back one kind at a time ----
  { name: 'rv-dbl-use-restored', file: APP, pattern: '^item double-click', edits: [["  pendingItemCommands.add(pendingKey);\n  if (action !== 'card') {", "  if (action === 'use') playCombatSound('itemDrinkPotion', 0, '', 0, 0.5);\n  pendingItemCommands.add(pendingKey);\n  if (action !== 'card') {"]] },
  { name: 'rv-dbl-card-restored', file: APP, pattern: '^item double-click', edits: [["  pendingItemCommands.add(pendingKey);\n  if (action !== 'card') {", "  if (action === 'card') playCombatSound('uiConfirm', 0, '', 0, 0.5);\n  pendingItemCommands.add(pendingKey);\n  if (action !== 'card') {"]] },
  { name: 'rv-dbl-equip-restored', file: APP, pattern: '^item double-click', edits: [["  pendingItemCommands.add(pendingKey);\n  if (action !== 'card') {", "  if (action === 'equip' || action === 'unequip') playCombatSound('equipItem01', 0, '', 0, 0.5);\n  pendingItemCommands.add(pendingKey);\n  if (action !== 'card') {"]] },
  { name: 'rv-dbl-all-restored', file: APP, pattern: '^item double-click', edits: [["  pendingItemCommands.add(pendingKey);\n  if (action !== 'card') {", "  playCombatSound('uiConfirm', 0, '', 0, 0.5);\n  pendingItemCommands.add(pendingKey);\n  if (action !== 'card') {"]] },
  { name: 'rv-dbl-card-dialog-restored', file: APP, pattern: '^item double-click', edits: [['    openCardMergeDialog(item);\n    setItemActionNotice', "    playCombatSound('uiConfirm', 0, '', 0, 0.5);\n    openCardMergeDialog(item);\n    setItemActionNotice"]] },
  { name: 'rv-dbl-use-potion-by-name', file: APP, pattern: '^item double-click', edits: [["  pendingItemCommands.add(pendingKey);\n  if (action !== 'card') {", "  if (action === 'use' && /藥水|Potion/i.test(item.dataset.name || '')) playCombatSound('itemDrinkPotion', 0, '', 0, 0.5);\n  pendingItemCommands.add(pendingKey);\n  if (action !== 'card') {"]] },
  // ---- gen-map-bgm-table.mjs parseNameTable ----
  { name: 'gen-comments-kept', file: GEN, pattern: '^Legacy diff: a table with every syntax case', edits: [[".replace(/\\n(\\/\\/[^\\n]+)/g, '')", '']] },
  { name: 'gen-comments-first-only', file: GEN, pattern: '^Legacy diff: a table with every syntax case', edits: [['/\\n(\\/\\/[^\\n]+)/g', '/\\n(\\/\\/[^\\n]+)/']] },
  { name: 'gen-pair-parity', file: GEN, pattern: '^Legacy diff: a table with every syntax case', edits: [['if (i % 2 === 0) {', 'if (i % 2 === 1) {']] },
  { name: 'gen-pair-first-pushed', file: GEN, pattern: '^Legacy diff: a table with every syntax case', edits: [['if (i) pairs.push([args[1], args[2]]);', 'pairs.push([args[1], args[2]]);']] },
  { name: 'gen-pair-never-pushed', file: GEN, pattern: '^Legacy diff: a table with every syntax case', edits: [['      if (i) pairs.push([args[1], args[2]]);\n', '']] },
  { name: 'gen-no-trim', file: GEN, pattern: '^Legacy diff: a table with every syntax case', edits: [[".replace(/^\\s+|\\s+$/g, '')", '']] },
  { name: 'gen-trim-leading-only', file: GEN, pattern: '^Legacy diff: a table with every syntax case', edits: [['/^\\s+|\\s+$/g', '/^\\s+/g']] },
  { name: 'gen-trim-trailing-only', file: GEN, pattern: '^Legacy diff: a table with every syntax case', edits: [['/^\\s+|\\s+$/g', '/\\s+$/g']] },
  // ---- bgmFileOf ----
  { name: 'gen-file-empty-crash', file: GEN, pattern: '^generator: bgmFileOf', edits: [['  if (!value) return null;\n  if (value.match(/bgm/i))', '  if (value.match(/bgm/i))']] },
  { name: 'gen-file-empty-inverted', file: GEN, pattern: '^generator: bgmFileOf', edits: [['  if (!value) return null;\n  if (value.match(/bgm/i))', '  if (value) return null;\n  if (value.match(/bgm/i))']] },
  { name: 'gen-file-bgm-case', file: GEN, pattern: '^generator: bgmFileOf', edits: [['if (value.match(/bgm/i)) return', 'if (value.match(/bgm/)) return']] },
  { name: 'gen-file-bgm-always', file: GEN, pattern: '^generator: bgmFileOf', edits: [['if (value.match(/bgm/i)) return', 'if (true) return']] },
  { name: 'gen-file-bgm-never', file: GEN, pattern: '^generator: bgmFileOf', edits: [['if (value.match(/bgm/i)) return', 'if (false) return']] },
  { name: 'gen-file-mp3-case', file: GEN, pattern: '^generator: bgmFileOf', edits: [['value.match(/\\w+\\.mp3/i)', 'value.match(/\\w+\\.mp3/)']] },
  { name: 'gen-file-mp3-any-dot', file: GEN, pattern: '^generator: bgmFileOf', edits: [['value.match(/\\w+\\.mp3/i)', 'value.match(/\\w+.mp3/i)']] },
  { name: 'gen-file-nomatch-undefined', file: GEN, pattern: '^generator: bgmFileOf', edits: [['?.toString() ?? null;', '?.toString();']] },
  // ---- mapTracks ----
  { name: 'gen-key-unchecked', file: GEN, pattern: '^generator: a key that is not', edits: [['    if (!' + KEY_RE + '.test(key)) throw new Error(`mp3nametable: unexpected map key ${JSON.stringify(key)}`);\n', '']] },
  { name: 'gen-key-inverted', file: GEN, pattern: '^generator: a key that is not', edits: [['if (!' + KEY_RE + '.test(key))', 'if (' + KEY_RE + '.test(key))']] },
  { name: 'gen-key-no-at', file: GEN, pattern: '^Legacy diff: a table with every syntax case', edits: [[KEY_RE, '/^[\\w-]+\\.rsw$/']] },
  { name: 'gen-key-no-dash', file: GEN, pattern: '^Legacy diff: a table with every syntax case', edits: [[KEY_RE, '/^[\\w@]+\\.rsw$/']] },
  { name: 'gen-key-unanchored-start', file: GEN, pattern: '^generator: a key that is not', edits: [[KEY_RE, '/[\\w@-]+\\.rsw$/']] },
  { name: 'gen-key-unanchored-end', file: GEN, pattern: '^generator: a key that is not', edits: [[KEY_RE, '/^[\\w@-]+\\.rsw/']] },
  { name: 'gen-key-any-dot', file: GEN, pattern: '^generator: a key that is not', edits: [[KEY_RE, '/^[\\w@-]+.rsw$/']] },
  { name: 'gen-track-unchecked', file: GEN, pattern: '^generator: a track that is not', edits: [['    if (track !== null && !' + TRACK_RE + '.test(track)) throw new Error(`mp3nametable: unexpected track ${JSON.stringify(value)} for ${key}`);\n', '']] },
  { name: 'gen-track-null-refused', file: GEN, pattern: '^generator: a track that is not', edits: [['if (track !== null && !' + TRACK_RE + '.test(track))', 'if (!' + TRACK_RE + '.test(track))']] },
  { name: 'gen-track-only-null-refused', file: GEN, pattern: '^generator: a track that is not', edits: [['if (track !== null && !' + TRACK_RE + '.test(track))', 'if (track === null && !' + TRACK_RE + '.test(track))']] },
  { name: 'gen-track-case', file: GEN, pattern: '^generator: a track that is not', edits: [[TRACK_RE, '/^\\w+\\.mp3$/']] },
  { name: 'gen-track-unanchored-end', file: GEN, pattern: '^generator: a track that is not', edits: [[TRACK_RE, '/^\\w+\\.mp3/i']] },
  { name: 'gen-track-unanchored-start', file: GEN, pattern: '^generator: a track that is not', edits: [[TRACK_RE, '/\\w+\\.mp3$/i']] },
  { name: 'gen-track-any-dot', file: GEN, pattern: '^generator: a track that is not', edits: [[TRACK_RE, '/^\\w+.mp3$/i']] },
  { name: 'gen-empty-keeps-earlier', file: GEN, pattern: '^Legacy diff: a table with every syntax case', edits: [['    else delete tracks[key];\n', '']] },
  { name: 'gen-empty-is-a-row', file: GEN, pattern: '^Legacy diff: a table with every syntax case', edits: [['    if (value) tracks[key] = track;\n    else delete tracks[key];\n', '    tracks[key] = track;\n']] },
  { name: 'gen-empty-inverted', file: GEN, pattern: '^Legacy diff: a table with every syntax case', edits: [['    if (value) tracks[key] = track;', '    if (!value) tracks[key] = track;']] },
  { name: 'gen-map-order-reversed', file: GEN, pattern: '^generator: a key that is not', edits: [['(a < b ? -1 : a > b ? 1 : 0)', '(a < b ? 1 : a > b ? -1 : 0)']] },
  // ---- recordedBgmFiles ----
  { name: 'gen-record-path-optional', file: GEN, pattern: '^generator: the files are', edits: [['asset.relative_path?.startsWith', 'asset.relative_path.startsWith']] },
  { name: 'gen-record-any-directory', file: GEN, pattern: '^generator: the files are', edits: [['if (!asset.relative_path?.startsWith(BGM_DIRECTORY) || asset.required_for_web_runtime !== true) continue;', "if (!asset.relative_path || asset.required_for_web_runtime !== true) continue;"]] },
  { name: 'gen-record-directory-inverted', file: GEN, pattern: '^generator: the files are', edits: [['if (!asset.relative_path?.startsWith(BGM_DIRECTORY) ||', 'if (asset.relative_path?.startsWith(BGM_DIRECTORY) ||']] },
  { name: 'gen-record-not-required', file: GEN, pattern: '^generator: the files are', edits: [[' || asset.required_for_web_runtime !== true) continue;', ') continue;']] },
  { name: 'gen-record-required-inverted', file: GEN, pattern: '^generator: the files are', edits: [['asset.required_for_web_runtime !== true) continue;', 'asset.required_for_web_runtime === true) continue;']] },
  { name: 'gen-record-name-unanchored-start', file: GEN, pattern: '^generator: the files are', edits: [[NAME_RE, '/(\\d+)(?:-[a-z]+)?\\.mp3$/']] },
  { name: 'gen-record-name-unanchored-end', file: GEN, pattern: '^generator: the files of the record', edits: [[NAME_RE, '/^(\\d+)(?:-[a-z]+)?\\.mp3/']] },
  { name: 'gen-record-name-no-suffix', file: GEN, pattern: '^generator: the files are', edits: [[NAME_RE, '/^(\\d+)\\.mp3$/']] },
  { name: 'gen-record-name-any-case', file: GEN, pattern: '^generator: the files are', edits: [[NAME_RE, '/^(\\d+)(?:-[a-z]+)?\\.mp3$/i']] },
  { name: 'gen-record-name-any-dot', file: GEN, pattern: '^generator: the files of the record', edits: [[NAME_RE, '/^(\\d+)(?:-[a-z]+)?.mp3$/']] },
  { name: 'gen-record-nomatch-crash', file: GEN, pattern: '^generator: the files are', edits: [['    if (!match) continue;\n', '']] },
  { name: 'gen-record-duplicate-silent', file: GEN, pattern: '^generator: the files are', edits: [['    if (Object.hasOwn(files, track)) throw new Error(`asset record: two files for BGM ${track}`);\n', '']] },
  { name: 'gen-record-duplicate-inverted', file: GEN, pattern: '^generator: the files are', edits: [['if (Object.hasOwn(files, track)) throw', 'if (!Object.hasOwn(files, track)) throw']] },
  { name: 'gen-record-no-fallback-check', file: GEN, pattern: '^generator: the files are', edits: [["  if (!files['01.mp3']) throw new Error('asset record: BGM 01.mp3 (the fallback) is missing');\n", '']] },
  { name: 'gen-record-fallback-inverted', file: GEN, pattern: '^generator: the files are', edits: [["if (!files['01.mp3']) throw", "if (files['01.mp3']) throw"]] },
  { name: 'gen-record-order-by-text', file: GEN, pattern: '^generator: the files of the record', edits: [['.sort(([a], [b]) => parseInt(a, 10) - parseInt(b, 10)));', '.sort());']] },
  // ---- missingTracks ----
  { name: 'gen-missing-null-named', file: GEN, pattern: '^generator: missing lists', edits: [['new Set(Object.values(tracks).filter(Boolean));', 'new Set(Object.values(tracks));']] },
  { name: 'gen-missing-prototype-is-a-file', file: GEN, pattern: '^generator: missing lists', edits: [['.filter(track => !Object.hasOwn(files, track))', '.filter(track => !(track in files))']] },
  { name: 'gen-missing-inverted', file: GEN, pattern: '^generator: missing lists', edits: [['.filter(track => !Object.hasOwn(files, track))', '.filter(track => Object.hasOwn(files, track))']] },
  { name: 'gen-missing-order-by-text', file: GEN, pattern: '^generator: missing lists', edits: [['parseInt(a, 10) - parseInt(b, 10) || (a < b ? -1 : 1)', '(a < b ? -1 : 1)']] },
  { name: 'gen-missing-no-tiebreak', file: GEN, pattern: '^generator: missing lists', edits: [['parseInt(a, 10) - parseInt(b, 10) || (a < b ? -1 : 1)', 'parseInt(a, 10) - parseInt(b, 10)']] },
  { name: 'gen-missing-tiebreak-reversed', file: GEN, pattern: '^generator: missing lists', edits: [['|| (a < b ? -1 : 1)', '|| (a < b ? 1 : -1)']] },
  // ---- additional decisions in the complete new generator functions, including the emitted runtime ----
  { name: 'gen-parser-loop-boundary', file: GEN, pattern: '^Legacy diff: a table with every syntax case', edits: [['i < elements.length;', 'i <= elements.length;']] },
  { name: 'gen-track-value-inverted', file: GEN, pattern: '^Legacy diff: a table with every syntax case', edits: [['const track = value ? bgmFileOf(value) : null;', 'const track = !value ? bgmFileOf(value) : null;']] },
  { name: 'gen-render-unsafe-script', file: GEN, pattern: '^generator: the shipped script', edits: [[".replaceAll('<', '\\\\u003c')", '']] },
  { name: 'gen-freeze-null-unguarded', file: GEN, pattern: '^generator: the shipped script', edits: [["if (value && typeof value === 'object')", "if (typeof value === 'object')"]] },
  { name: 'gen-freeze-type-inverted', file: GEN, pattern: '^generator: the shipped script', edits: [["if (value && typeof value === 'object')", "if (value && typeof value !== 'object')"]] },
  { name: 'gen-freeze-recursion-deleted', file: GEN, pattern: '^generator: the shipped script', edits: [['      for (const child of Object.values(value)) freeze(child);\n', '']] },
  { name: 'gen-freeze-deleted', file: GEN, pattern: '^generator: the shipped script', edits: [['      Object.freeze(value);\n', '']] },
  { name: 'cli-loop-boundary', file: GEN, pattern: '^generator CLI: the tree passes', edits: [['i < args.length;', 'i <= args.length;']] },
  // ---- readOutput / generate ----
  { name: 'gen-read-no-table-crash', file: GEN, pattern: 'refuses no table in the file', edits: [['sandbox.roMapBgm ?? null', 'sandbox.roMapBgm']] },
  { name: 'gen-mode-unchecked', file: GEN, pattern: '^generate: an unknown mode', edits: [["  if (!['--write', '--check'].includes(mode)) throw new Error('Expected --write or --check');\n", '']] },
  { name: 'gen-mode-inverted', file: GEN, pattern: '^generate: --write makes', edits: [["if (!['--write', '--check'].includes(mode)) throw", "if (['--write', '--check'].includes(mode)) throw"]] },
  { name: 'gen-write-without-source-verifies', file: GEN, pattern: '^generate: an unknown mode', edits: [["    if (mode === '--write') throw new Error('--write needs --source <the client data/mp3nametable.txt>');\n", '']] },
  { name: 'gen-check-without-source-refused', file: GEN, pattern: '^generate: --write makes', edits: [["if (mode === '--write') throw new Error('--write needs", "if (mode !== '--write') throw new Error('--write needs"]] },
  { name: 'gen-source-branch-inverted', file: GEN, pattern: '^generate: --write makes', edits: [['  if (!source) {\n    if (mode ===', '  if (source) {\n    if (mode ===']] },
  { name: 'gen-missing-output-raw', file: GEN, pattern: '^generate: --write replaces', edits: [["    if (!existsSync(output)) throw stale('is missing');\n", '']] },
  { name: 'gen-missing-output-inverted', file: GEN, pattern: '^generate: --write makes', edits: [["if (!existsSync(output)) throw stale('is missing');", "if (existsSync(output)) throw stale('is missing');"]] },
  { name: 'gen-no-table-crash', file: GEN, pattern: 'refuses no table in the file', edits: [['if (!data || data.schema !== 1)', 'if (data.schema !== 1)']] },
  { name: 'gen-schema-unchecked', file: GEN, pattern: 'refuses another schema', edits: [['if (!data || data.schema !== 1)', 'if (!data)']] },
  { name: 'gen-schema-inverted', file: GEN, pattern: '^generate: --write makes', edits: [['if (!data || data.schema !== 1)', 'if (!data || data.schema === 1)']] },
  { name: 'gen-pin-unchecked', file: GEN, pattern: 'refuses another source pin', edits: [["    if (data.source?.sha256 !== pin) throw stale('was not made from the pinned source');\n", '']] },
  { name: 'gen-pin-inverted', file: GEN, pattern: '^generate: --write makes', edits: [['if (data.source?.sha256 !== pin) throw', 'if (data.source?.sha256 === pin) throw']] },
  { name: 'gen-pin-source-optional', file: GEN, pattern: 'refuses no source pin', edits: [['data.source?.sha256 !== pin', 'data.source.sha256 !== pin']] },
  { name: 'gen-digest-unchecked', file: GEN, pattern: 'refuses a track edited by hand', edits: [["    if (data.digest !== tableDigest(data)) throw stale('was edited by hand (digest)');\n", '']] },
  { name: 'gen-digest-inverted', file: GEN, pattern: '^generate: --write makes', edits: [['if (data.digest !== tableDigest(data)) throw', 'if (data.digest === tableDigest(data)) throw']] },
  { name: 'gen-files-unchecked', file: GEN, pattern: '^generate: a changed file list', edits: [["    if (!same(data.files, files)) throw stale('does not match the BGM files of the asset record');\n", '']] },
  { name: 'gen-files-inverted', file: GEN, pattern: '^generate: --write makes', edits: [['if (!same(data.files, files)) throw', 'if (same(data.files, files)) throw']] },
  { name: 'gen-missing-unchecked', file: GEN, pattern: '^generate: a changed file list', edits: [["    if (!same(data.missing, missingTracks(data.tracks, files))) throw stale('has a wrong missing list');\n", '']] },
  { name: 'gen-missing-check-inverted', file: GEN, pattern: '^generate: --write makes', edits: [['if (!same(data.missing, missingTracks(data.tracks, files))) throw', 'if (same(data.missing, missingTracks(data.tracks, files))) throw']] },
  { name: 'gen-source-pin-unchecked', file: GEN, pattern: '^generate: an unknown mode', edits: [['  if (sourceSha256 !== pin) throw new Error(`source sha256 ${sourceSha256} is not the pinned ${pin}`);\n', '']] },
  { name: 'gen-source-pin-inverted', file: GEN, pattern: '^generate: --write makes', edits: [['if (sourceSha256 !== pin) throw', 'if (sourceSha256 === pin) throw']] },
  { name: 'gen-check-writes', file: GEN, pattern: '^generate: --write makes', edits: [["  if (mode === '--check') {\n    if (!existsSync(output) ||", "  if (mode !== '--check') {\n    if (!existsSync(output) ||"]] },
  { name: 'gen-check-drift-ignored', file: GEN, pattern: '^generate: --write replaces', edits: [[CHECK_LINE, '    void 0;\n']] },
  { name: 'gen-check-missing-crash', file: GEN, pattern: '^generate: --write replaces', edits: [["if (!existsSync(output) || readFileSync(output, 'utf8').replaceAll", "if (readFileSync(output, 'utf8').replaceAll"]] },
  { name: 'gen-check-crlf-differs', file: GEN, pattern: '^generate: --write replaces', edits: [[".replaceAll('\\r\\n', '\\n') !== content", ' !== content']] },
  { name: 'gen-check-same-refused', file: GEN, pattern: '^generate: --write makes', edits: [[".replaceAll('\\r\\n', '\\n') !== content", ".replaceAll('\\r\\n', '\\n') === content"]] },
  // ---- the command line ----
  { name: 'cli-runs-on-import', file: GEN, pattern: '^generator CLI: importing', edits: [['if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {', 'if (true) {']] },
  { name: 'cli-argv1-unchecked', file: GEN, pattern: '^generator CLI: importing', edits: [['if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {', 'if (resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {']] },
  { name: 'cli-never-runs', file: GEN, pattern: '^generator CLI: the tree passes', edits: [['resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {', 'resolve(process.argv[1]) !== fileURLToPath(import.meta.url)) {']] },
  { name: 'cli-env-source-ignored', file: GEN, pattern: '^generator CLI: the tree passes', edits: [['source = process.env.RO_MP3NAMETABLE || null;', 'source = null;']] },
  { name: 'cli-second-mode-wins', file: GEN, pattern: '^generator CLI: an argument it does not know', edits: [["if (['--check', '--write'].includes(args[i]) && !mode) mode", "if (['--check', '--write'].includes(args[i])) mode"]] },
  { name: 'cli-mode-ignored', file: GEN, pattern: '^generator CLI: the tree passes', edits: [["if (['--check', '--write'].includes(args[i]) && !mode) mode = args[i];", "if (['--check', '--write'].includes(args[i]) && !mode) mode = '--check';"]] },
  { name: 'cli-root-without-value', file: GEN, pattern: '^generator CLI: an argument it does not know', edits: [["else if (args[i] === '--root' && args[i + 1]) repository", "else if (args[i] === '--root') repository"]] },
  { name: 'cli-root-ignored', file: GEN, pattern: '^generator CLI: the tree passes', edits: [['repository = resolve(args[++i]);', '++i;']] },
  { name: 'cli-source-without-value', file: GEN, pattern: '^generator CLI: an argument it does not know', edits: [["else if (args[i] === '--source' && args[i + 1]) source", "else if (args[i] === '--source') source"]] },
  { name: 'cli-source-ignored', file: GEN, pattern: '^generator CLI: the tree passes', edits: [['source = resolve(args[++i]);', '++i;']] },
  { name: 'cli-unknown-ignored', file: GEN, pattern: '^generator CLI: an argument it does not know', edits: [["      else throw new Error('Usage: gen-map-bgm-table.mjs", "      else if (false) throw new Error('Usage: gen-map-bgm-table.mjs"]] },
  { name: 'cli-failure-exits-0', file: GEN, pattern: '^generator CLI: an argument it does not know', edits: [['console.error(error.message); process.exitCode = 1;', 'console.error(error.message); process.exitCode = 0;']] },
];

const resultsFile = process.env.Q4_MUTANT_RESULTS;
const row = line => { console.log(line); if (resultsFile) appendFileSync(resultsFile, line + '\n'); };

// No equivalent exclusions: M70's public-DOM refutation found a counterexample to removing the tab guard; it is killed above.

const only = process.env.Q4_MUTANT_ONLY ? new RegExp(process.env.Q4_MUTANT_ONLY) : null;
// One top-level test per mutant: a mutant's own timeout (180 s) covers that mutant alone, never the whole table (R4: the single
// 'complete table' test hit the runner's 120 s limit on CI and cancelled 158 sub-tests). A pool of two children starts them in
// table order in the background; each test only awaits the verdict of its own mutant.
async function runCase(item) {
  const target = fileURLToPath(new URL('../' + item.file, import.meta.url));
  const mutation = { href: new URL('../' + item.file, import.meta.url).href, target: target.toLowerCase(), edits: item.edits };
  const hook = `import {registerHooks, syncBuiltinESMExports} from 'node:module';
    import fs from 'node:fs';
    const m = ${JSON.stringify(mutation)};
    const mutate = source => {
      const text = source.replace(/\\r\\n/g, '\\n');
      let out = text;
      for (const [from, to] of m.edits) {
        if (out.split(from).length !== 2) throw Error('mutation anchor drift: ' + from.slice(0, 60));
        out = out.replace(from, () => to);
      }
      console.log('MUTANT_APPLIED ${item.name}');
      return out;
    };
    registerHooks({load(url, context, next) {
      const loaded = next(url, context);
      return url.split('?')[0] === m.href ? {...loaded, source: mutate(String(loaded.source))} : loaded;
    }});
    const same = file => (file instanceof URL ? file.pathname.replace(/^\\/([A-Za-z]:)/, '$1') : String(file)).replaceAll('/', '\\\\').toLowerCase() === m.target;
    const read = fs.readFileSync;
    fs.readFileSync = function (file, ...rest) {
      const out = read.call(this, file, ...rest);
      return same(file) && typeof out === 'string' ? mutate(out) : out;
    };
    // The shipped-page fixture serves dashboard files through fs/promises readFile (world-tree-browser-fixture.mjs).
    const readAsync = fs.promises.readFile;
    fs.promises.readFile = async function (file, ...rest) {
      const out = await readAsync.call(this, file, ...rest);
      if (!same(file)) return out;
      return typeof out === 'string' ? mutate(out) : Buffer.from(mutate(out.toString('utf8')));
    };
    syncBuiltinESMExports();`;
  const args = ['--max-old-space-size=1024', '--import', 'data:text/javascript,' + encodeURIComponent(hook), '--test', '--test-timeout=120000'];
  if (item.pattern) args.push('--test-name-pattern', item.pattern);
  args.push(fileURLToPath(new URL(item.test ?? NODE, import.meta.url)));
  const began = Date.now();
  const env = { ...process.env, NODE_OPTIONS: '--max-old-space-size=1024' };
  delete env.NODE_TEST_CONTEXT;
  const child = spawn(process.execPath, args, { windowsHide: true, env });
  let output = '', stopped = null;
  child.stdout.on('data', chunk => { output += chunk; });
  child.stderr.on('data', chunk => { output += chunk; });
  const stop = reason => { stopped ??= reason; child.kill(); };
  const watch = watchMemory(child, stop), timer = setTimeout(() => stop('TIMEOUT'), 150_000);
  const [status, signal] = await new Promise(resolve => child.on('close', (code, sig) => resolve([code, sig])));
  clearTimeout(timer); watch.stop();
  if (process.env.Q4_MUTANT_LOG_DIR) {
    mkdirSync(process.env.Q4_MUTANT_LOG_DIR, { recursive: true });
    writeFileSync(join(process.env.Q4_MUTANT_LOG_DIR, item.name + '.log'), output);
  }
  // A framework timeout/crashed browser is not evidence that an assertion killed a mutant.
  const timedOut = stopped === 'TIMEOUT' || /test timed out after|testTimeoutFailure|ERR_TEST_TIMEOUT/.test(output);
  const environmentFailed = /heap out of memory|Target page, context or browser has been closed|[Bb]rowser has (?:been closed|disconnected)|\b(?:ENOMEM|EMFILE)\b/.test(output);
  const applied = output.includes('MUTANT_APPLIED ' + item.name);
  // A test failure exits 1; anything else (a signal, a crash code, a watchdog stop) says nothing about the mutant.
  const invalid = !timedOut && (environmentFailed || stopped !== null || signal !== null || (status !== 0 && status !== 1));
  // Killed: a test of the file failed. A file that did not load (a mutant that is not JavaScript, or a drifted anchor) fails as one
  // test named after the file; only a plain script (item.script, no test() inside) may fail that way, with an assertion.
  const failures = Number(/^ℹ fail (\d+)$/m.exec(output)?.[1] ?? 0), ran = Number(/^ℹ tests (\d+)$/m.exec(output)?.[1] ?? 0);
  const fileLevel = new RegExp(`^✖ .*${(item.test ?? NODE).slice(2).replaceAll('.', '\\.')} \\(`, 'm').test(output);
  const broken = /mutation anchor drift/.test(output) || (fileLevel && !(item.script && /AssertionError/.test(output)));
  const killed = stopped === null && !invalid && status === 1 && applied && failures > 0 && ran > 0 && !broken;
  const verdict = timedOut ? 'TIMEOUT' : invalid ? 'INVALID' : killed ? 'KILLED' : broken ? 'TOOL_ERROR' : 'NOT_KILLED';
  row(`${verdict}\t${item.name}\t${item.file}\trc=${status}\tsignal=${signal}\tapplied=${applied}\tfail=${failures}/${ran}\t${Date.now() - began}ms\tpeakMB=${Math.round(watch.peak() / 2 ** 20)}${stopped ? '\t' + stopped : ''}`);
  return { verdict, tail: output.slice(-1500) };
}

const selected = cases.filter(item => !only || only.test(item.name));
let nextCase = 0;
const verdicts = selected.map(() => Promise.withResolvers());
async function worker() {
  while (nextCase < selected.length) {
    const index = nextCase++;
    try { verdicts[index].resolve(await runCase(selected[index])); } catch (error) { verdicts[index].reject(error); }
  }
}
if (selected.length) { void worker(); void worker(); }
for (const [index, item] of selected.entries()) {
  test(item.name + ' is killed from a public entry', { timeout: 180_000 }, async () => {
    const { verdict, tail } = await verdicts[index].promise;
    assert.equal(verdict, 'KILLED', `${item.name}: ${verdict}\n${tail}`);
  });
}
