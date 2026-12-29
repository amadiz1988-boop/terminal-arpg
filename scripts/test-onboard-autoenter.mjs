// Real create handler -> entry/session gates -> enterGame, with offline DOM/API edges.
// No server, DB, timers, credentials or Native mutation. Native farming stays server-owned.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {runClassicAppInContext} from './lib/classic-app-fixture.mjs';
import { playerPageSource } from './lib/player-page-source.mjs';

const source = playerPageSource();
function between(start, end) {
  const i = source.indexOf(start), j = source.indexOf(end, i + start.length);
  assert.ok(i >= 0 && j > i, `source block missing: ${start}`);
  return source.slice(i, j);
}
const entry = between('// The light follows the health check result', '\nconst persistentLifeState');
const game = between('function entryErrorMessage(', '\nasync function act(');
const entryLimits = between('const LOGIN_DOWN_MESSAGE', '\nlet classicAuthEpoch');
const submit = between("$('#characterForm').onsubmit =", '\n// Character select states');
const validate = between('function validateCharacterCreate(', "\n$('#characterForm').addEventListener");
const character = { charId: 7, name: 'NewHero', classId: 0, baseLevel: 1, jobLevel: 1,
  baseExp: 0, jobExp: 0, zeny: 0, str: 1, agi: 1, vit: 1, int: 1, dex: 1, luk: 1,
  hp: 40, maxHp: 40, sp: 11, maxSp: 11, map: 'prt_fild08' };
const validSession = () => ({ account: { accountId: 3, characterId: 7, characterName: 'NewHero' },
  character: { ...character }, equipment: [] });

function harness({ session = validSession(), postError, sessionError, leanError, postWait } = {}) {
  const nodes = new Map(), calls = [], visible = [], errors = [];
  const $ = selector => {
    if (!nodes.has(selector)) nodes.set(selector, {
      dataset: {}, hidden: selector === '#game', disabled: false, textContent: '', value: '1',
      focus() {},
    });
    return nodes.get(selector);
  };
  $('#characterName').value = 'NewHero';
  $('#hairColor').value = '0';
  const noop = () => {};
  const context = {
    $, TextEncoder, console, window: {},
    document: { querySelector: () => ({ value: 'M' }) },
    sessionStorage: { getItem: () => null },
    api: async (path, options) => {
      calls.push({ path, options });
      if (path === '/api/characters') {
        if (postWait) await postWait;
        if (postError) throw postError;
        return { serverAgentBootstrap: 'QUEUED', directAutoFarm: 'PENDING_SERVER_AGENT' };
      }
      assert.equal(path, '/api/session?view=entry', 'UI must not start farming or bypass session');
      if (sessionError) throw sessionError;
      return session;
    },
    readLoginHealth: async () => ({ ok: true }),
    oauthReturnNotice: () => null,
    characterCreateError: message => { $('#characterError').textContent = message; },
    show: (node, enabled = true) => { node.hidden = !enabled; },
    setCharacterSelectState: state => { $('#characterSelectForm').dataset.state = state; },
    showEmptyCharacterSelect: () => {
      $('#game').hidden = true;
      $('#characterSelectForm').hidden = false;
      $('#characterSelectForm').dataset.state = 'empty';
    },
    loadAccountAudio: async () => {}, loadGameplayModules: async () => {},
    loadOfficialDamageAssets: async () => {}, loadRoAssetResolver: async () => {}, loadDeferredScript: async () => {}, odinSightWanted: false, primeHubLooksEarly() {}, scheduleOdinRblWarmup() {}, hydrateGameEntryBackground: async () => {},
    prepareCharacterSelectionCore: async () => {},
    hydrateCharacterSelectionEquipment: async () => {},
    loadGameEntryLeanState: async () => {
      if (leanError) throw leanError;
      visible.push('lean-state');
    },
    applyGameEntryBootstrap: bootstrap => { visible.push(bootstrap.character.charId); },
    reportWebPresence: async interest => { visible.push(interest); },
    ObservationInterest: { COMBAT_PAGE: 'COMBAT_PAGE' },
    clearInterval: noop, clearTimeout: noop,
    characterNameLetters: /^[\w\u4e00-\u9fff]{2,24}$/u, characterNameMaxBytes: 23,
    characterCreatePending: false, authenticated: false, disconnectedReturn: false, accountCredentials: {},
    characterAutonomyEligible: false, characterReleaseUsed: false, currentCreateSex: 'M',
    gameEntryBootstrap: { character: { charId: 999 } }, // stale prior bootstrap must not bypass gates
    releaseReauthVerified: false, releaseReauthPendingKey: 'release', jobNames: {},
    accountPreferences: null, currentChatChannel: 'world', currentChatSendChannel: 'world',
    streamWatchdog: null, eventTimer: null, socialTimer: null,
    eventCursor: null, gameplayLogCursor: null, gameplayStatusKey: null, socialCursor: null,
    eventPollFailures: 0, socialPollFailures: 0,
  };
  for (const name of ['applyObservationPolicy', 'applyWebExperienceTelemetry', 'syncSupportDebugBanner',
    'syncDiscordUi', 'syncGoogleUi', 'restartWebActivityHeartbeat', 'applyCombatStreamState',
    'setAuthLoading', 'setMusicContext', 'syncAudioControls', 'renderCharacterSelectionSummary',
    'openCharacterRelease', 'scheduleGameplayModuleWarmup', 'resetNativeLog',
    'resetCompletedQuestSection', 'activateDeferredGameImages', 'applyChatReadiness',
    'selectChatChannel', 'selectChatSendChannel', 'refreshCharacterResetInfo', 'closeCombatStream',
    'restartStatePolling', 'loadSocialOnce', 'restartCombatDelivery', 'scheduleWorldMapWarmup']) context[name] = noop;
  context.refreshCharacterResetInfo = async () => {};
  context.clearCharacterCreateDraft = () => { visible.push('draft-cleared'); };
  context.console = { ...console, error: (...args) => errors.push(args) };
  const entrypoints = runClassicAppInContext(`${entryLimits}\n${validate}\n${entry}\n${game}\n${submit}\n({ enter, submit: $('#characterForm').onsubmit });`,
    context, source, { timeout: 1000 });
  return { $, calls, visible, errors, context, ...entrypoints,
    create: () => entrypoints.submit({ preventDefault() {} }) };
}

let checks = 0;
async function test(name, run) {
  try { await run(); checks++; console.log(JSON.stringify({ result: 'PASS', test: name })); }
  catch (error) {
    console.log(JSON.stringify({ result: 'FAIL', firstBrokenLayer: 'BROWSER', test: name,
      error: error.message }));
    throw error;
  }
}

await test('creation enters the real game path once after authoritative session hydration', async () => {
  const h = harness(); await h.create();
  assert.equal(h.$('#game').hidden, false, h.$('#characterError').textContent);
  assert.equal(h.$('#auth').hidden, true);
  assert.deepEqual(h.calls.map(c => c.path), ['/api/characters', '/api/session?view=entry']);
  assert.deepEqual(h.visible, ['draft-cleared', 7, 'COMBAT_PAGE', 'lean-state']);
  assert.equal(h.context.gameEntryBootstrap.character.map, 'prt_fild08');
  assert.equal(h.$('#createSubmit').disabled, false);
});
await test('ordinary login still stops at character selection', async () => {
  const h = harness(); await h.enter();
  assert.equal(h.$('#game').hidden, true);
  assert.equal(h.$('#characterSelectForm').hidden, false);
  assert.deepEqual(h.visible, []);
});
await test('failed creation never enters or clears the draft', async () => {
  const h = harness({ postError: new Error('角色名稱已被使用') }); await h.create();
  assert.deepEqual(h.calls.map(c => c.path), ['/api/characters']);
  assert.deepEqual(h.visible, []);
  assert.equal(h.$('#characterError').textContent, '角色名稱已被使用');
  assert.equal(h.$('#createSubmit').disabled, false);
});
await test('invalid name never submits or enters', async () => {
  const h = harness(); h.$('#characterName').value = '!'; await h.create();
  assert.equal(h.calls.length, 0); assert.deepEqual(h.visible, []);
});
await test('auth and character gates block auto-entry even with a stale prior bootstrap', async () => {
  for (const session of [{ account: null }, { account: { accountId: 3 } },
    { ...validSession(), discord: { accessGate: 'discord_binding_required' } }]) {
    const h = harness({ session }); await h.create();
    assert.equal(h.$('#game').hidden, true);
    assert.deepEqual(h.visible, ['draft-cleared']);
  }
});
await test('incomplete character data fails closed', async () => {
  const session = validSession(); delete session.character.hp;
  const h = harness({ session }); await h.create();
  assert.equal(h.$('#game').hidden, true);
  assert.deepEqual(h.visible, ['draft-cleared']);
  assert.match(h.$('#characterError').textContent, /角色已建立/);
});
await test('session or game-state failure reports created character without another POST', async () => {
  for (const options of [{ sessionError: new Error('offline') }, { leanError: new Error('offline') }]) {
    const h = harness(options); await h.create();
    assert.match(h.$('#characterError').textContent, /角色已建立/);
    assert.equal(h.calls.filter(c => c.path === '/api/characters').length, 1);
    assert.equal(h.$('#createSubmit').disabled, false);
    assert.equal(h.$('#createBack').disabled, false);
  }
});
await test('rapid duplicate submission keeps one creation and one entry', async () => {
  let release; const postWait = new Promise(resolve => { release = resolve; });
  const h = harness({ postWait }); const first = h.create();
  await h.create();
  assert.equal(h.$('#createSubmit').disabled, true);
  release(); await first;
  assert.equal(h.calls.filter(c => c.path === '/api/characters').length, 1);
  assert.equal(h.visible.filter(v => v === 'COMBAT_PAGE').length, 1);
});
console.log(JSON.stringify({ result: 'PASS', scope: 'OFFLINE_SOURCE_DOM', checks,
  nativeGameplay: 'NOT_RUN', production: 'UNTOUCHED' }));
