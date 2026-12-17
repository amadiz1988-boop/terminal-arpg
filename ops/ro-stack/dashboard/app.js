const $ = (s) => document.querySelector(s) ?? window.ServiceEntryContext?.query(s);
const petsEnabled = document.documentElement.dataset.petsEnabled === 'true';
window.RoAppearanceEnabled = Boolean(document.querySelector('link[rel="preload"][as="fetch"][href*="/ro/client/appearance/root."]'));
if (window.RoAppearanceEnabled) window.RoAppearanceReady = import('./appearance-paperdoll.mjs').then(async module => {
  await loadRoAssetResolver();
  window.RoAppearanceModule = module;
  window.RoAppearanceLookApi = await window.roAssetResolver.appearanceLookAssets();
  window.RoAppearancePaperdoll = module.mountAppearancePaperdoll({lookApi: window.RoAppearanceLookApi});
  renderCharacterShowcase();
}).catch(error => console.warn('Appearance paperdoll unavailable', error));
window.getServiceEntryIdentity = () => lastState?.character?.charId;
window.getServiceEntryAudio = () => ({muted: !audioPrefs.soundEnabled || audioPrefs.muted, volume: audioPrefs.soundVolume / 100 * masterGain()});
function masterGain() { return Math.max(0, Math.min(1, (audioPrefs.masterVolume ?? 100) / 100)); }
let configEditorCharacterId = null;
// Catalog handles are presentation metadata; Native ids, levels and up remain untouched.
function skillPresentationRows() {
  const catalog = new Map(Object.values(skillTreeData?.jobs ?? {}).flatMap(job => job.skills ?? []).map(skill => [Number(skill.id), skill.handle]));
  return (lastState?.derived?.skills ?? []).map(row => ({...row, handle: catalog.get(row.id)}));
}
// Hunt Settings V3 replaces the generic config form; same /api/config contract.
const huntSettingsContext = () => ({
  characterId: Number(lastState?.character?.charId),
  classId: Number(lastState?.derived?.jobId ?? lastState?.character?.classId ?? 0),
  skills: skillPresentationRows(),
  inventory: lastState?.inventory ?? [],
  grindMap: String(lastState?.derived?.grindMap ?? ''), // Native farm target map: the avoid list shows its monsters
  fieldSupply: lastState?.derived?.fieldSupply === true, // G8L-287 A: Native supply.field; the supply page words the field supply
});
function mountCharacterConfigEditor(characterId) {
  const root = $('#configEditor');
  const id = Number(characterId);
  if (!root || !Number.isSafeInteger(id) || id <= 0 || configEditorCharacterId === id) return;
  configEditorCharacterId = id;
  root.dataset.configEditorMounted = '';
  root.replaceChildren();
  const scope = captureClassicAccountScope();
  const mount = () => {
    if (scope.isCurrent() && configEditorCharacterId === id)
      void window.GhostIslandHuntSettings.mount(root, { getContext: huntSettingsContext, scope });
  };
  if (window.GhostIslandHuntSettings?.mount) mount();
  else window.addEventListener('ghost-island-hunt-settings-ready', mount, { once: true });
}
// G8L-112: prod mobile-nav decorates button contents before the shell reads mail.
function renderAuctionMailBadge({ detail }) {
  const { count, unread } = detail || {};
  if (![count, unread].every(n => Number.isSafeInteger(n) && n >= 0)) return;
  const button = document.querySelector('.tabs [data-tab="mail"]');
  if (!button) return;
  let badge = document.querySelector('#mainMailBadge');
  if (!badge) {
    badge = document.createElement('span');
    badge.id = 'mainMailBadge';
    badge.setAttribute('aria-label', '郵件提醒');
    button.append(badge);
  }
  badge.textContent = count >= 100 ? '!' : unread > 0 ? '●' : '';
}
window.addEventListener('auction:mail-summary', renderAuctionMailBadge);
const rememberedAccountStorageKey = 'ghost-island.remembered-account.v1';
function hydrateRememberedAccount() {
  try {
    const username = localStorage.getItem(rememberedAccountStorageKey) ?? '';
    if (!/^[A-Za-z0-9_]{4,23}$/.test(username)) return;
    $('#username').value = username;
    $('#rememberAccount').checked = true;
  } catch {}
}
function persistRememberedAccount(username) {
  try {
    if ($('#rememberAccount').checked)
      localStorage.setItem(rememberedAccountStorageKey, username);
    else localStorage.removeItem(rememberedAccountStorageKey);
  } catch {}
}
function loadDeferredScript(source) { return globalThis.CommandTracking.loadDeferredScript(source); }
// The classic resolver script is deferred-loaded (memoized); every consumer waits for it here.
async function loadRoAssetResolver() {
  await loadDeferredScript('/ro-asset-resolver.js?v=r008-g211-look-l0');
  window.roAssetResolver?.configureLookAssets((await import('./ro-look-assets.mjs')).createLookAssets);
  await window.roAssetResolver?.load();
}
async function loadCharacterSelectionAssets() {
  await loadRoAssetResolver();
  void prefetchMapInfo();
}
let gameplayModulesPromise = null;
function loadGameplayModules() {
  if (!gameplayModulesPromise) {
    gameplayModulesPromise = (async () => {
      await loadCharacterSelectionAssets();
      if (typeof characterShowcase !== 'undefined' && characterShowcase.manifest) {
        if (characterShowcase.character) await preloadCharacterShowcase();
      }
      await Promise.all([
        ...(petsEnabled ? [loadDeferredScript('/pet-showcase.js?v=r001-g271'),
          loadDeferredScript('/pet-companion-settings.js?v=r003-size-aware-g271'),
          loadDeferredScript('/pet-sprite-source.js?v=r007-terasoid-move-g271')] : []),
        loadDeferredScript('/npc-visual-manifest.js?v=r001'),
      ]);
      await Promise.all([
        ...(petsEnabled ? [loadDeferredScript('/pet-companion.js?v=r012-g203-display-setting-g271')] : []),
      ]);
    })();
  }
  return gameplayModulesPromise;
}
function activateDeferredGameImages({ includeWorldMap = true } = {}) {
  document.querySelectorAll('img[data-game-src]').forEach((image) => {
    if (!includeWorldMap && image.id === 'worldMapImage') return;
    if (!image.src) image.src = image.dataset.gameSrc;
  });
}
function scheduleGameplayModuleWarmup() {
  const load = () => void loadGameplayModules().catch(() => null);
  if ('requestIdleCallback' in window)
    requestIdleCallback(load, { timeout: 1500 });
  else setTimeout(load, 750);
}
function scheduleWorldMapWarmup() {
  setTimeout(() => {
    if (!$('#game').classList.contains('hidden'))
      activateDeferredGameImages({ includeWorldMap: true });
  }, 1000);
}
const mapNames = {
  g8l_hub: '伊格德拉希爾(世界樹)',
  prontera: '普隆德拉',
  prt_in: '普隆德拉室內商店',
  prt_cas: '普隆德拉十字軍總部',
  job_cru: '十字軍考場',
  prt_fild08: '普隆德拉原野 08',
  morocc: '夢羅克',
  moc_fild19: '夢羅克原野 19',
  moc_ruins: '夢羅克遺跡',
  moc_pryd01: '金字塔迷宮 1F',
  moc_prydb1: '盜賊公會',
  in_moc_16: '刺客公會',
  moc_para01: '伊甸園總部',
  iz_int: '沉船船艙',
  iz_int01: '沉船船艙',
  iz_int02: '沉船船艙',
  iz_int03: '沉船船艙',
  iz_int04: '沉船船艙',
  int_land: '漂流島',
  int_land01: '漂流島',
  int_land02: '漂流島',
  int_land03: '漂流島',
  int_land04: '漂流島',
  izlude: '伊斯魯得島',
  iz_ac01: '克里圖拉學院 1F',
  iz_ac01_a: '克里圖拉學院 1F',
  iz_ac01_b: '克里圖拉學院 1F',
  iz_ac01_c: '克里圖拉學院 1F',
  iz_ac01_d: '克里圖拉學院 1F',
  'new_1-3': '新生訓練場',
};
const names = {
  Jellopy: '傑勒比結晶',
  'Sticky Mucus': '黏稠液體',
  Apple: '蘋果',
  Feather: '羽毛',
  Fluff: '柔毛',
  'Powder of Butterfly': '蝴蝶粉末',
  'Lunatic Card': '瘋兔卡片',
  Carrot: '紅蘿蔔',
  Clover: '三葉幸運草',
  'Fly Wing': '蒼蠅翅膀',
  'Green Herb': '綠色藥草',
  'Red Herb': '紅色藥草',
  'Sword [4]': '長劍 [4]',
  'Knife [4]': '短劍 [4]',
  'Novice Poring Card': '初心者波利卡片',
};
// G8L-211 U6: every item screen takes its name from the resolver (catalog, zh runtime name, ID index, then "道具 #編號").
function localizedItemDisplayName(item) { return window.roAssetResolver.resolveItemName(item, names); }
const bindItemName = (node, item, format) => window.roAssetResolver.bindItemName(node, item, format, names);
const jobNames = {
    // job-table:begin names
    0: '初心者',
    1: '劍士',
    2: '魔法師',
    3: '弓箭手',
    4: '服事',
    5: '商人',
    6: '盜賊',
    7: '騎士',
    8: '祭司',
    9: '巫師',
    10: '鐵匠',
    11: '獵人',
    12: '刺客',
    13: '騎士',
    14: '十字軍',
    15: '武道家',
    16: '賢者',
    17: '流氓',
    18: '鍊金術師',
    19: '吟遊詩人',
    20: '舞孃',
    21: '十字軍',
    23: '超級初心者',
    24: '神槍手',
    25: '忍者',
    4001: '進階初學者',
    4002: '進階劍士',
    4003: '進階魔法師',
    4004: '進階弓箭手',
    4005: '進階服事',
    4006: '進階商人',
    4007: '進階盜賊',
    4008: '騎士領主',
    4009: '神官',
    4010: '超魔導師',
    4011: '神工匠',
    4012: '神射手',
    4013: '十字刺客',
    4014: '騎士領主',
    4015: '聖殿十字軍',
    4016: '武術宗師',
    4017: '智者',
    4018: '神行太保',
    4019: '創造者',
    4020: '搞笑藝人',
    4021: '冷豔舞姬',
    4022: '聖殿十字軍',
    4046: '跆拳',
    4047: '拳聖',
    4049: '悟靈士',
    4054: '盧恩騎士',
    4055: '咒術士',
    4056: '遊俠',
    4057: '大主教',
    4058: '機械工匠',
    4059: '十字斬首者',
    4060: '盧恩騎士',
    4061: '咒術士',
    4062: '遊俠',
    4063: '大主教',
    4064: '機械工匠',
    4065: '十字斬首者',
    4066: '皇家禁衛隊',
    4067: '妖術師',
    4068: '宮廷樂師',
    4069: '浪姬舞者',
    4070: '修羅',
    4071: '基因學者',
    4072: '魅影追蹤者',
    4073: '皇家禁衛隊',
    4074: '妖術師',
    4075: '宮廷樂師',
    4076: '浪姬舞者',
    4077: '修羅',
    4078: '基因學者',
    4079: '魅影追蹤者',
    4080: '盧恩騎士',
    4081: '盧恩騎士',
    4082: '皇家禁衛隊',
    4083: '皇家禁衛隊',
    4084: '遊俠',
    4085: '遊俠',
    4086: '機械工匠',
    4087: '機械工匠',
    // job-table:end names
  },
  firstJobs = {
    swordman: {
      name: '劍士',
      destination: '克里圖拉學院',
      transport: '新生快速引導',
    },
    mage: {
      name: '魔法師',
      destination: '克里圖拉學院',
      transport: '新生快速引導',
    },
    archer: {
      name: '弓箭手',
      destination: '克里圖拉學院',
      transport: '新生快速引導',
    },
    acolyte: {
      name: '服事',
      destination: '克里圖拉學院',
      transport: '新生快速引導',
    },
    merchant: {
      name: '商人',
      destination: '克里圖拉學院',
      transport: '新生快速引導',
    },
    thief: {
      name: '盜賊',
      destination: '克里圖拉學院',
      transport: '新生快速引導',
    },
    supernovice: {
      name: '超級初心者',
      destination: '克里圖拉學院',
      transport: '新生快速引導',
      requirement: 'Base Lv.45、Job Lv.10',
    },
    taekwon: {
      name: '跆拳',
      destination: '克里圖拉學院',
      transport: '新生快速引導',
    },
    gunslinger: {
      name: '神槍手',
      destination: '克里圖拉學院',
      transport: '新生快速引導',
    },
    ninja: {
      name: '忍者',
      destination: '克里圖拉學院',
      transport: '新生快速引導',
    },
  },
  defaultAudio = {
    musicEnabled: true,
    soundEnabled: true,
    muted: false,
    musicVolume: 50, // RBL Preferences/Audio.js:21 BGM.volume 0.5
    soundVolume: 50, // RBL Preferences/Audio.js:26 Sound.volume 0.5
    masterVolume: 100,
    damageFloatsEnabled: true,
    damageFloatSize: 14,
    damageFloatScale: 500,
    damageFloatOpacity: 100,
    damageFloatWeight: 800,
    damageFloatFont: 'classic',
    damageFloatPositionX: 72,
    damageFloatPositionY: 72,
    damageFloatArc: 100,
    gfxEnhance: 'std', // 畫面增強 (odin-gfx.mjs) 關／省電／標準, 標準 by default (使用者 12/16; was a boolean: gfxSetting)
    glassStrength: 'std', // 擋風玻璃 (odin-glass.mjs) 關／淡／標準 (使用者 12/16)
  };
// 12/16: the stored value as the settings page shows it, the rule of odin-dof gfxMode (old true / unset = 標準, false = 關); the glass's of odin-glass glassStrength.
const gfxSetting = v => (v === false || v === 'off' ? 'off' : v === 'save' ? 'save' : 'std');
const glassSetting = v => (v === 'off' || v === 'light' ? v : 'std');
const GFX_LABEL = Object.freeze({ off: '關', save: '省電', std: '標準' });
let gfxStepped = false, gfxShown = null; // 標準 stepped down since the setting last changed (the stage's onGfxLevel; any change starts 標準 from level 1 again, odin-gfx)
const damageFloatFontFamilies = Object.freeze({
  classic: 'Tahoma, Arial, sans-serif',
  traditional: '"Microsoft JhengHei", "Noto Sans TC", sans-serif',
  arial: 'Arial, sans-serif',
  consolas: 'Consolas, monospace',
  system: 'system-ui, sans-serif',
});
const officialDamageRoot = '/ro/client/damage';
const officialDamageSources = Object.freeze({
  digits: Array.from(
    { length: 10 },
    (_, digit) => `${officialDamageRoot}/number-${digit}.png`,
  ),
  criticalDigits: Array.from(
    { length: 10 },
    (_, digit) => `${officialDamageRoot}/critical-number-${digit}.png`,
  ),
  criticalBackground: `${officialDamageRoot}/critical-bg.png`,
  rays: [`${officialDamageRoot}/lens1.png`, `${officialDamageRoot}/lens2.png`],
});
// Map music is the client's data/mp3nametable.txt, generated into map-bgm.generated.js (scripts/gen-map-bgm-table.mjs).
// RBL MapRenderer.js:607 BGM.play((mapInfo && mapInfo.mp3) || '01.mp3'); the title screens play 01.mp3 (LoginEngine.js:941).
// A map without a row, and a track the private asset record has no file for (roMapBgm.missing), play 01.mp3. A null track is
// BGM.js:96-97: play() returns. Keys end in .rsw and tracks in .mp3 (the generator refuses anything else), so no name of ours
// (title, g8l_hub) and no prototype key can meet a row.
function mapMusicSource(context) {
  const { tracks, files, root } = globalThis.roMapBgm, track = tracks[`${context}.rsw`];
  return track === null ? null : root + (files[track] ?? files['01.mp3']);
}
// G8L-211 hub-bgm: the user's own lists (South Gate 10/04, World Tree 10/09; docs/ro-user-map-music-g108.json playlists), played in order and around again,
// from the first track on each arrival or character (as before #632). null is the map's own track above. The keys are Native's map names (lastState.derived.map,
// character.map, the eye's base frame): the World Tree is g8l_hub (Legacy reads splendide's files under that name). The eye leaves these maps to the lobby.
// G8L-211 tw-bgm (12/08 user; TalesWeaver music licensed 12/06): the World Tree opens with TalesWeaver's login theme (01), then 0002 (04), then the five.
const userMapPlaylists = Object.freeze({
  prt_fild08: Object.freeze(['/ro/client/bgm/g108-one-step-closer.mp3', null]),
  g8l_hub: Object.freeze(['/ro/client/bgm/tw-login_bgm.42813e54e4bff988.mp3', '/ro/client/bgm/tw-0002.ab78b80d81946e9c.mp3', '/ro/client/bgm/g121-let-it-out.mp3', '/ro/client/bgm/g121-hioriyitai.mp3',
    '/ro/client/bgm/g121-homura.mp3', '/ro/client/bgm/g121-ai-wo-komete-hanataba-wo.mp3', '/ro/client/bgm/g121-beautiful.mp3']),
});
// tw-bgm 沉浸模式 (odin-fullscreen.mjs immersive): on the World Tree TalesWeaver's 01, 04, 10; on any other map the map's own music as above, then 08, 09, around.
const IMMERSIVE_WORLD_TREE = Object.freeze(['/ro/client/bgm/tw-login_bgm.42813e54e4bff988.mp3', '/ro/client/bgm/tw-0002.ab78b80d81946e9c.mp3', '/ro/client/bgm/tw-0011.48f7f665091afe33.mp3']);
const IMMERSIVE_HUNT_ADDED = Object.freeze(['/ro/client/bgm/tw-0180.03ebe01a626d8f9d.mp3', '/ro/client/bgm/tw-0087.fdbf149a027b24a7.mp3']);
let musicImmersive = false;
const ownMapPlaylist = context => (Object.hasOwn(userMapPlaylists, context) ? userMapPlaylists[context].map(source => source ?? mapMusicSource(context)) : null);
function userMapPlaylist(context) {
  if (!musicImmersive || context === 'title') return ownMapPlaylist(context);
  if (context === 'g8l_hub') return [...IMMERSIVE_WORLD_TREE];
  return [...(ownMapPlaylist(context) ?? [mapMusicSource(context)]).filter(source => source !== null), ...IMMERSIVE_HUNT_ADDED];
}
// 沉浸模式 on / off: the eye's Legacy BGM gives the map to the lobby's list (lobbyOwns) or takes it back (BGM.js:156-163 kept its place), and the list starts from its first track.
function setMusicImmersive(on) {
  if (musicImmersive === Boolean(on)) return;
  musicImmersive = Boolean(on);
  odinRblStage?.syncVolume?.(); // the stage asks lobbyOwns again (musicPlayback)
  setMusicContext(musicMapContext());
}
let musicPlaylistKey = null, musicPlaylistIndex = 0;
// G8L-211 bgm-loop: music that cannot be heard is not loaded (BGM.js:111,127 load nothing while Preferences.BGM.play is off).
function musicAudible() { return Boolean(audioPrefs.musicEnabled && !audioPrefs.muted && audioPrefs.musicVolume > 0 && masterGain() > 0); }
// A list's track counts as ended only past this much of its own time: iOS Safari sent 'ended' a moment after each load (12/06 Tokyo log: the
// World Tree's five tracks 17-19 times each in one minute), and every early one moved the list on at once. shortcut: a list track under 10 s never advances.
// R3 (R92 public-net run: 2, 4, 8 s retries fetched one file 4 times in 5 minutes): one retry per track and stay, a minute later, then rest until the next map.
const MUSIC_REAL_END_S = 10, MUSIC_RETRY_MS = [60000];
let musicContext = null, musicFailures = 0, musicRetryTimer = 0, musicResting = false;
const officialCombatSoundRoot = '/ro/client/sfx/official';
const combatSounds = {
  playerDamageMale: `${officialCombatSoundRoot}/damage_male.wav`,
  playerDieMale: `${officialCombatSoundRoot}/die_male.wav`,
  playerDamageNoviceFemale: `${officialCombatSoundRoot}/damage_novice_female.wav`,
  playerDieNoviceFemale: `${officialCombatSoundRoot}/die_novice_female.wav`,
  playerDamageSwordmanFemale: `${officialCombatSoundRoot}/damage_swordman_female.wav`,
  playerDieSwordmanFemale: `${officialCombatSoundRoot}/die_swordman_female.wav`,
  playerDamageMagicianFemale: `${officialCombatSoundRoot}/damage_magician_female.wav`,
  playerDieMagicianFemale: `${officialCombatSoundRoot}/die_magician_female.wav`,
  playerDamageArcherFemale: `${officialCombatSoundRoot}/damage_archer_female.wav`,
  playerDieArcherFemale: `${officialCombatSoundRoot}/die_archer_female.wav`,
  playerDamageAcolyteFemale: `${officialCombatSoundRoot}/damage_acolyte_female.wav`,
  playerDieAcolyteFemale: `${officialCombatSoundRoot}/die_acolyte_female.wav`,
  playerDamageMerchantFemale: `${officialCombatSoundRoot}/damage_merchant_female.wav`,
  playerDieMerchantFemale: `${officialCombatSoundRoot}/die_merchant_female.wav`,
  playerDamageThiefFemale: `${officialCombatSoundRoot}/damage_thief_female.wav`,
  playerDieThiefFemale: `${officialCombatSoundRoot}/die_thief_female.wav`,
  uiConfirm: `${officialCombatSoundRoot}/ui_confirm.wav`,
  uiCancel: `${officialCombatSoundRoot}/ui_cancel.wav`,
  uiOriginalButton: `${officialCombatSoundRoot}/ui_button_original.wav`,
  uiOriginalCancel: `${officialCombatSoundRoot}/ui_cancel_original.wav`,
  // G8L-211 chat room P1 (user 12/08): someone leaving the room plays the original data/wav/버튼소리_.wav (entering: uiOriginalButton).
  uiChatLeave: `${officialCombatSoundRoot}/버튼소리_.wav`,
  uiTab: `${officialCombatSoundRoot}/ui_tab.wav`,
  uiOpen: `${officialCombatSoundRoot}/ui_open.wav`,
  uiClose: `${officialCombatSoundRoot}/ui_close.wav`,
  flyWing: `${officialCombatSoundRoot}/fly_wing.wav`,
  warp: `${officialCombatSoundRoot}/warp.wav`,
  readyPortal: `${officialCombatSoundRoot}/ready_portal.wav`,
  portal: `${officialCombatSoundRoot}/portal.wav`,
  heal: `${officialCombatSoundRoot}/heal.wav`,
  levelUp: `${officialCombatSoundRoot}/level_up.wav`,
  jobLevelUp: `${officialCombatSoundRoot}/job_level_up.wav`,
  success: `${officialCombatSoundRoot}/success.wav`,
  failure: `${officialCombatSoundRoot}/failure.wav`,
};
const travelCueKeys = new Set(['readyPortal', 'portal', 'warp', 'flyWing']);
const combatAudio = Object.fromEntries(Object.keys(combatSounds).map(key => [
  key, Array.from({ length: 4 }, () => {
    const audio = Object.assign(new Audio(), {preload: 'none'});
    audio.setAttribute('playsinline', '');
    return audio;
  }),
]));
const combatAudioCursor = Object.fromEntries(Object.keys(combatSounds).map(key => [key, 0]));
let combatAudioContext = null;
const combatAudioBuffers = new Map(), combatAudioBufferLoads = new Map(), combatAudioAssetLoads = new Map(), travelCueSessions = new Map();
function createWebViewerId() {
  try {
    return crypto.randomUUID
      ? crypto.randomUUID()
      : [...crypto.getRandomValues(new Uint8Array(16))]
          .map((value) => value.toString(16).padStart(2, '0'))
          .join('');
  } catch {
    return [...crypto.getRandomValues(new Uint8Array(16))]
      .map((value) => value.toString(16).padStart(2, '0'))
      .join('');
  }
}
const ObservationInterest = Object.freeze({
    IDLE_PAGE: 'IDLE_PAGE',
    COMBAT_PAGE: 'COMBAT_PAGE',
    QUEST_PAGE: 'QUEST_PAGE',
    INVENTORY_PAGE: 'INVENTORY_PAGE',
    SOCIAL_PAGE: 'SOCIAL_PAGE',
    OTHER_GAME_PAGE: 'OTHER_GAME_PAGE',
    HIDDEN: 'HIDDEN',
    NO_WEB: 'NO_WEB',
  }),
  // G8L-211: the client reads nothing on a timer. statePollMs is now only the watchdog cadence (0 = no watchdog: a hidden
  // page keeps its stream, PK-W3; the server sends it fewer heartbeats). The former poll cadences are gone (server keys ignored).
  DEFAULT_OBSERVATION_POLICY = Object.freeze({
    COMBAT_PAGE: { statePollMs: 5000 },
    QUEST_PAGE: { statePollMs: 5000 },
    INVENTORY_PAGE: { statePollMs: 5000 },
    SOCIAL_PAGE: { statePollMs: 5000 },
    OTHER_GAME_PAGE: { statePollMs: 5000 },
    IDLE_PAGE: { statePollMs: 10000 },
    HIDDEN: { statePollMs: 0 },
    NO_WEB: { statePollMs: 0 },
  }),
  webViewerId = createWebViewerId();
let observationPolicy = DEFAULT_OBSERVATION_POLICY;
let authenticated = false,
  audioSaveTimer = null,
  petSettingsSaveTimer = null,
  sessionStartedAt = null,
  sessionEndedAt = null,
  streamWatchdog = null,
  eventPollFailures = 0,
  eventCursor = null,
  nativeLogCharacterId = 0,
  nativeLogGeneration = 0,
  nativeLogMap = '',
  nativeLogGroup = '',
  nativeLogSyncedAt = 0,
  nativeLogOccurredAt = 0,
  nativeCombatEventId = '0',
  nativeCombatEventIds = new Set(),
  gameplayLogCursor = null,
  gameplayStatusKey = null,
  eventLines = [],
  socialLoadActive = false,
  socialCursor = null,
  socialEvents = [],
  currentChatChannel = 'all',
  currentChatSendChannel = 'public',
  visibleChatChannels = (() => {
    try {
      const saved = JSON.parse(
        localStorage.getItem('ro-chat-visible-channels') || 'null',
      );
      const valid = Array.isArray(saved)
        ? saved.filter((channel) => chatChannelDefs[channel])
        : [];
      return new Set(valid.length ? valid : defaultVisibleChatChannels);
    } catch {
      return new Set(defaultVisibleChatChannels);
    }
  })(),
  chatReady = false,
  chatTransportReady = false,
  chatCapabilities = null,
  pendingChatRows = new Map(),
  taskCommandPendingUntil = 0,
  lastQuestFullRevision = null,
  mediaRecorder = null,
  voiceStream = null,
  voiceChunks = [],
  voiceStartedAt = 0,
  voiceLimitMs = 0,
  voiceStopTimer = null,
  currentCharacterName = '',
  lastState = null,
  gameEntryBootstrap = null,
  selectedCardBinId = null,
  selectedCardItemKey = null,
  selectedCardInventoryIndex = null,
  cardArtPreviewAnchor = null,
  cardArtPreviewReturnFocus = null,
  cardArtPreviewHideTimer = null,
  cardMergeReturnFocus = null,
  inventoryItemClickTimer = null,
  inventoryItems = [],
  inventoryLoading = true,
  pendingItemCommands = new Set(),
  optimisticItemActions = new Map(),
  inventoryCategory = 'consumable',
  lastEventAt = 0,
  currentRunning = false,
  mapField = null,
  mapFieldName = '',
  mapFieldError = '',
  mapInfoData = null,
  farmMapAvailabilityData = null,
  farmMapAvailabilityPromise = null,
  mapInfoCache = new Map(),
  mapInfoRenderedId = '',
  mapInfoLoadingId = '',
  mapInfoRequestId = 0,
  selectedWorldMapId = '',
  selectedWorldMapCategory = 'towns',
  characterSheetOpen = false,
  skillTreeData = null,
  skillTreeLayouts = null,
  skillUiAssets = null,
  lastSkillTreeSignature = '',
  skillControlsOpen = false,
  openSkillDescriptions = new Set(),
  openMapMonsters = new Set(),
  openMapDrops = new Set(),
  minimapLive = null,
  minimapFrame = null,
  minimapTerrain = null,
  minimapTerrainKey = '',
  minimapOriginalManager = null,
  minimapStateVersion = 0,
  minimapTracks = new Map(),
  minimapMotionLastMap = '',
  minimapMotionLastAuthoritativeAt = null,
  minimapMotionLastReceivedAt = null,
  minimapMotionGaps = [],
  minimapLastPaint = 0,
  minimapFreshnessTimer = null,
  minimapCombatObserved = true,
  minimapPlayerStale = false,
  lastLiveHp = null,
  damageFlashUntil = 0,
  damageFloatSequence = 0,
  officialDamageAssetsReady = false,
  damageAccumulation = new Map(),
  currentMusic = null,
  currentCreateSex = 'M';
let audioPrefs = (() => {
  try {
    return {
      ...defaultAudio,
      ...JSON.parse(localStorage.getItem('ro-audio') || '{}'),
    };
  } catch {
    return { ...defaultAudio };
  }
})();
let worldMapTravelPresentation = null;
let serviceMusicActive = false;
let odinRblStage = null; // G8L-211 plan B: Legacy's screen (odin-rbl-stage.mjs); its music holds the lobby's #bgm while it plays
// web-perf-bisect r6 (中控 12/10): every command the page sends passes command-post.mjs, which asks the stage whether it is a travel to another map
// (odin-rbl-stage travelSent: the eye goes black that moment) and tells it of a refusal (travelRefused).
globalThis.roTravelCover = {
  sent: (url, body, commandId) => odinRblStage?.travelSent?.(url, body, commandId) === true,
  refused: commandId => odinRblStage?.travelRefused?.(commandId),
  // r7: the destination was loaded from the send on (stage prime), so the eye's map is gone; the cover went with no travel (refused, 20 s): ask for a base again.
  lifted: () => { if (odinRblStage?.active?.() === false) odinSightLink?.rebase?.(); },
};
let worldMapTravelModulePromise = null;
let worldMapOpenGeneration = 0;
// Cooldowns arrive as a server snapshot; the countdown is local and never reads (the next press re-reads).
let farmMapAvailabilityLoadedAt = 0;
let worldMapCooldownTimer = null;
function worldMapCooldownLeft(row) {
  if (row?.buttonState !== 'WORLD_MAP_TELEPORT_COOLDOWN') return 0;
  // G8L-211 PK-N6: Native's pushed deadline on the server clock (StateDelta.teleportCooldownLeft); an older Native: the snapshot.
  return globalThis.StateDelta?.teleportCooldownLeft?.(lastState?.derived) ?? Math.max(0, Math.ceil(Number(row.cooldownRemaining ?? 0) -
    (Date.now() - farmMapAvailabilityLoadedAt) / 1000));
}
async function reloadWorldMapAvailability() {
  farmMapAvailabilityData = null;
  farmMapAvailabilityPromise = null;
  return loadFarmMapAvailability();
}
function startWorldMapCooldown(button, row, render, reselect) {
  clearInterval(worldMapCooldownTimer);
  let attached = false;
  const tick = async () => {
    if (!button.isConnected || !button.getClientRects().length) {
      if (attached) clearInterval(worldMapCooldownTimer);
      return;
    }
    attached = true;
    const left = worldMapCooldownLeft(row);
    if (left > 0) { render(left); return; }
    clearInterval(worldMapCooldownTimer);
    // G8L-211: reaching zero only changes the control (a local countdown, no network). The availability is re-read by the
    // player's next press, never by the timer.
    if (button.tagName === 'BUTTON') {
      render(0);
      button.disabled = false;
      button.onclick = async () => {
        try { await reloadWorldMapAvailability(); } catch { return; }
        if (button.isConnected) reselect();
      };
    } else reselect();
  };
  worldMapCooldownTimer = setInterval(() => void tick(), 1000);
  void tick();
}
let worldMapDetailTrigger = null;
let accountPreferences = null;
const roAssetDebug = new URLSearchParams(location.search).has('debugAssets');
function roAssetTooltip(resolved, fallback = {}) {
  const id =
    resolved?.itemId ?? resolved?.skillId ?? resolved?.mobId ??
    resolved?.npcId ?? resolved?.mapId ?? fallback.itemId ?? fallback.id;
  const lines = [resolved?.name ?? fallback.name ?? '未辨識資產'];
  // Identifier and asset provenance are internal metadata: they stay out of the
  // player view and only appear for GM/debug tooling.
  if (roAssetDebug) {
    if (id !== null && id !== undefined) lines.push(`ID：${id}`);
    lines.push(
      resolved?.assetStatus === 'ready'
        ? '圖片來源：RO 原廠資產'
        : '圖片來源：待補',
    );
    if (resolved?.enName) lines.push(`英文：${resolved.enName}`);
    if (resolved?.aegisName) lines.push(`Aegis：${resolved.aegisName}`);
    lines.push(`查核等級：${resolved?.verificationGrade ?? resolved?.verification ?? 'X'}`);
  }
  return lines.join('\n');
}
const equipmentSlotLabels = Object.freeze({
  costumeHeadTop: '服飾頭上',
  costumeHeadMid: '服飾頭中',
  costumeHeadLow: '服飾頭下',
  costumeGarment: '服飾披風',
  headTop: '頭上',
  headMid: '頭中',
  headLow: '頭下',
  armor: '鎧甲',
  rightHand: '右手',
  leftHand: '左手',
  garment: '披肩',
  robe: '披肩',
  shoes: '鞋子',
  accessoryLeft: '左飾品',
  accessoryRight: '右飾品',
  ammo: '彈藥',
});
function equipmentTooltip(resolved, fallback = {}, slot = null) {
  const name = localizedItemDisplayName({ ...fallback, itemId: resolved?.itemId ?? fallback.itemId });
  const itemId = resolved?.itemId ?? fallback.itemId;
  const lines = [
    `${Number(fallback.refine) > 0 ? `+${Number(fallback.refine)} ` : ''}${name}`,
  ];
  if (roAssetDebug && itemId !== null && itemId !== undefined)
    lines.push(`道具 ID：${itemId}`);
  const slotName = equipmentSlotLabels[slot ?? fallback.slot ?? resolved?.equipSlot];
  if (slotName) lines.push(`裝備部位：${slotName}`);
  const attack = Number(resolved?.attack ?? fallback.attack);
  const defense = Number(resolved?.defense ?? fallback.defense);
  if (Number.isFinite(attack) && attack > 0) lines.push(`ATK：${attack}`);
  if (Number.isFinite(defense) && defense > 0) lines.push(`DEF：${defense}`);
  const slots = Number(resolved?.slots ?? fallback.slots ?? 0);
  lines.push(`插槽：${Number.isFinite(slots) ? slots : 0}`);
  const cards = fallback.cards ?? fallback.cardIds ?? [];
  if (Array.isArray(cards) && cards.length)
    lines.push(`卡片：${cards.filter(Boolean).join('、') || '無'}`);
  const description = resolved?.description ?? fallback.description;
  lines.push(`說明：${description || '【資料不足，無法確認】'}`);
  if (roAssetDebug) {
    if (resolved?.aegisName) lines.push(`Aegis：${resolved.aegisName}`);
    lines.push(`查核等級：${resolved?.verificationGrade ?? 'X'}`);
  }
  return lines.join('\n');
}
const show = (el, on = true) => {
  el.classList.toggle('hidden', !on);
  if (el.id === 'game' && !on) globalThis.TopBar?.closeSheets();
  if (el.id === 'game' && on) {
    syncMinimapCanvas($('#minimap'));
    // first-visit (b): the film is only needed when a trip starts; it is asked for once the page can be used (the opening preload's operable), not while the logo's files and the first eye are still loading.
    void ensureHeimdallMedia().then(media => (globalThis.roOpeningPreload?.operable?.() ?? Promise.resolve()).then(() =>
      media.scheduleLogin(navigator.connection, () => !el.classList.contains('hidden'))));
  }
};
async function readClassicAsset(url, options = {}) { return globalThis.CommandTracking.readClassicAsset(url, options); }
function preloadImage(source) { return globalThis.CommandTracking.preloadImage(source); }
function decorateOfficialDamage(node) {
  const text = node.dataset.damageText ?? node.textContent?.trim() ?? '';
  node.dataset.damageText = text;
  if (!officialDamageAssetsReady || !/^\d+$/.test(text)) return;
  node.classList.add('has-official-digits');
  node.setAttribute('aria-label', text);
  const readable = document.createElement('span');
  readable.className = 'damage-readable';
  readable.textContent = text;
  const digits = [...text].map((digit) => {
    const image = document.createElement('img');
    image.className = 'official-damage-digit';
    image.src =
      node.classList.contains('critical') || node.classList.contains('total')
        ? officialDamageSources.criticalDigits[Number(digit)]
        : officialDamageSources.digits[Number(digit)];
    image.alt = '';
    image.setAttribute('aria-hidden', 'true');
    return image;
  });
  node.replaceChildren(readable, ...digits);
  if (node.classList.contains('critical')) {
    const background = document.createElement('img');
    background.className = 'official-critical-background';
    background.src = officialDamageSources.criticalBackground;
    background.alt = '';
    background.setAttribute('aria-hidden', 'true');
    node.prepend(background);
  }
}
function createOfficialHitRays(container, motion, delay = 0) {
  if (!officialDamageAssetsReady) return;
  const rays = document.createElement('span');
  rays.className = 'official-hit-rays';
  rays.style.left = `${motion.originX}px`;
  rays.style.top = `${motion.originY}px`;
  rays.style.setProperty('--hit-ray-delay', `${delay}ms`);
  const angleRanges = [
    [0, 35],
    [50, 85],
    [100, 135],
    [150, 185],
    [200, 235],
    [255, 290],
    [300, 335],
    [340, 360],
  ];
  for (let index = 0; index < angleRanges.length; index += 1) {
    const ray = document.createElement('img');
    const [minimum, maximum] = angleRanges[index];
    ray.src = officialDamageSources.rays[index % 2];
    ray.alt = '';
    ray.setAttribute('aria-hidden', 'true');
    ray.style.setProperty(
      '--hit-ray-angle',
      `${minimum + Math.random() * (maximum - minimum)}deg`,
    );
    ray.style.setProperty(
      '--hit-ray-duration',
      `${200 + Math.round(Math.random() * 150)}ms`,
    );
    rays.append(ray);
  }
  container.append(rays);
  setTimeout(() => rays.remove(), delay + 450);
}
async function loadOfficialDamageAssets() {
  const status = $('#damageAssetStatus');
  try {
    await Promise.all(
      [
        ...officialDamageSources.digits,
        ...officialDamageSources.criticalDigits,
        officialDamageSources.criticalBackground,
        ...officialDamageSources.rays,
      ].map(preloadImage),
    );
    officialDamageAssetsReady = true;
    document.documentElement.classList.add('official-damage-assets');
    document
      .querySelectorAll('.damage-preview-reference')
      .forEach(decorateOfficialDamage);
    if (status) status.textContent = '傷害數字與暴擊特效已啟用';
    requestAnimationFrame(layoutDamageFloatPreview);
  } catch {
    if (status) status.textContent = '傷害特效暫時無法顯示，目前使用基本數字';
  }
}
function setupFoldableWindows() {
  document.querySelectorAll('#game .window:not(.world-map-confirm-card, .social-window) > .titlebar').forEach((titlebar) => {
    const windowElement = titlebar.parentElement;
    if (!windowElement || titlebar.querySelector('.window-fold-button')) return;
    const title = titlebar.querySelector('span')?.textContent?.trim() || '視窗';
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'window-fold-button';
    button.setAttribute('aria-expanded', 'true');
    button.setAttribute('aria-label', `縮小${title}`);
    button.title = `縮小${title}`;
    const setCollapsed = (collapsed) => {
      windowElement.classList.toggle('window-collapsed', collapsed);
      button.classList.toggle('is-collapsed', collapsed);
      button.setAttribute('aria-expanded', String(!collapsed));
      button.setAttribute(
        'aria-label',
        `${collapsed ? '展開' : '縮小'}${title}`,
      );
      button.title = `${collapsed ? '展開' : '縮小'}${title}`;
    };
    button.addEventListener('click', () =>
      setCollapsed(!windowElement.classList.contains('window-collapsed')),
    );
    titlebar.append(button);
  });
}
function setRandomLoginBackground() {
  const verifiedBackgrounds = [
    'login-background-lofi-01',
    'login-background-lofi-02',
    'login-background-lofi-03',
    'login-background-lofi-04',
    'login-background-lofi-05',
    'login-background-lofi-06',
    'login-background-lofi-07',
    'login-background-lofi-08',
    'login-background-lofi-09',
    'login-background-lofi-10',
  ];
  const previous = (() => {
    try {
      return sessionStorage.getItem('ghost-island.login-background.last');
    } catch {
      return null;
    }
  })();
  const candidates = verifiedBackgrounds.filter((name) => name !== previous);
  const bytes = new Uint32Array(1);
  crypto.getRandomValues(bytes);
  const selected = (candidates.length ? candidates : verifiedBackgrounds)[
    bytes[0] % (candidates.length ? candidates.length : verifiedBackgrounds.length)
  ];
  const auth = $('#auth');
  auth.classList.remove(...verifiedBackgrounds);
  auth.classList.add(selected);
  try {
    sessionStorage.setItem('ghost-island.login-background.last', selected);
  } catch {}
}
const webLatencyTrace = {
  enabled: false,
  records: [],
  hiddenAt: null,
};
const webExperienceTelemetry = {
  enabled: false,
  eligible: false,
  actions: new Set(),
  deploymentId: null,
};
let minimapTelemetryLastAt = 0;
let minimapTelemetryLastPosition = null;
let minimapFreshnessTelemetryLastAt = 0;
function minimapMotionApi() {
  const api = globalThis.minimapPresence;
  return api && typeof api.updateMotionTrack === 'function' ? api : null;
}
function minimapMotionRumSnapshot() {
  const api = minimapMotionApi();
  return api
    ? {
        ...api.summarizeMotionGaps(minimapMotionGaps),
        spikeLayer: 'UNKNOWN',
        model: 'SNAPSHOT_INTERPOLATION',
        maxExtrapolationMs: api.motionConfig.maxExtrapolationMs,
      }
    : {
        count: 0,
        p50: null,
        p95: null,
        p99: null,
        max: null,
        countGt500Ms: 0,
        countGt1000Ms: 0,
        countGt2000Ms: 0,
        spikeLayer: 'UNKNOWN',
        model: 'SNAPSHOT_INTERPOLATION',
        maxExtrapolationMs: 0,
      };
}
globalThis.minimapRUM = minimapMotionRumSnapshot;
function noteMinimapDeliveryGap(live, now) {
  const map = String(live?.map ?? '');
  const authoritativeAt = Number(
    live?.freshness?.authoritativeAt ?? live?.updatedAt,
  );
  if (!map || !Number.isFinite(authoritativeAt)) return null;
  if (
    minimapMotionLastMap === map &&
    minimapMotionLastAuthoritativeAt === authoritativeAt
  )
    return null;
  const gapMs =
    minimapMotionLastMap === map &&
    Number.isFinite(minimapMotionLastReceivedAt)
      ? Math.max(0, now - minimapMotionLastReceivedAt)
      : null;
  minimapMotionLastMap = map;
  minimapMotionLastAuthoritativeAt = authoritativeAt;
  minimapMotionLastReceivedAt = now;
  if (gapMs === null) return null;
  minimapMotionGaps.push(gapMs);
  if (minimapMotionGaps.length > 240) minimapMotionGaps.shift();
  globalThis.playerWebObservability?.record('MINIMAP', 'snapshot_gap_ms', gapMs, 'ms', { map });
  if (gapMs >= 500) globalThis.playerWebObservability?.record('MINIMAP', gapMs >= 2000 ? 'snapshot_gap_gt2000_ms' : gapMs >= 1000 ? 'snapshot_gap_gt1000_ms' : 'snapshot_gap_gt500_ms', gapMs, 'ms', { map });
  return gapMs;
}
function applyWebExperienceTelemetry(config = {}) {
  webExperienceTelemetry.enabled = config.enabled === true;
  // Canary sampling is not authentication. Anonymous entry must never post
  // to the authenticated telemetry endpoint, even when sampled by config.
  webExperienceTelemetry.eligible = authenticated && config.eligible === true;
  webExperienceTelemetry.actions = new Set(
    Array.isArray(config.actions) ? config.actions : [],
  );
  webExperienceTelemetry.deploymentId = config.deploymentId ?? null;
  globalThis.__webExperienceTelemetryConfig = { enabled: webExperienceTelemetry.enabled, eligible: webExperienceTelemetry.eligible, web: webExperienceTelemetry.deploymentId }; // web: the crash diary's page version (odin-hunt-diary.mjs deviceOf)
  if (webExperienceTelemetry.enabled && webExperienceTelemetry.eligible && !globalThis.__playerWebObservabilityInitialRouteRecorded) {
    const navigation = performance.getEntriesByType('navigation')[0];
    const routeMs = Number(navigation?.loadEventEnd || navigation?.duration);
    if (Number.isFinite(routeMs)) {
      globalThis.playerWebObservability?.record('ROUTE_NAVIGATION', 'route_complete_ms', routeMs, 'ms', { source: 'navigation_timing' });
      globalThis.__playerWebObservabilityInitialRouteRecorded = true;
    }

  }
}
function telemetryActionForInteraction(name) {
  return {
    automation_start: 'automation_start',
    automation_stop: 'automation_stop',
    quest_page_open: 'quest_open',
    inventory_open: 'inventory_open',
    stat_allocate: 'stat_allocate',
    equip_item: 'equip_item',
    unequip_item: 'unequip_item',
    use_item: 'use_item',
    npc_dialog_action: 'npc_dialog_action',
    minimap_freshness: 'minimap_freshness',
  }[name] ?? null;
}
function browserDeviceClass() {
  if (window.innerWidth <= 600) return 'mobile';
  if (window.innerWidth <= 1024) return 'tablet';
  return 'desktop';
}
function telemetryAuthorityDuration(trace) {
  const timing = trace?.requests?.at(-1)?.serverTiming ?? {};
  const stages = ['db', 'projection', 'bridge'];
  const values = stages.map((stage) => Number(timing[stage])).filter(Number.isFinite);
  return values.length ? values.reduce((sum, value) => sum + value, 0) : null;
}

// WEB_REAL_USER_EXPERIENCE_V1: batched, bounded, fail-soft browser telemetry
// transport. Never one HTTP request per frame; telemetry never blocks gameplay.
const webExperienceTelemetryQueue = [];
const WEB_EXPERIENCE_QUEUE_LIMIT = 24;
const WEB_EXPERIENCE_BATCH_AT = 8;
const WEB_EXPERIENCE_FLUSH_MS = 1500;
// The telemetry endpoint enforces an 8 KiB request body cap. Batch by BYTES as
// well as count so a realistic burst can never turn into a rejected 413 batch.
const WEB_EXPERIENCE_BATCH_BYTES = 6000;
let webExperienceTelemetryQueuedBytes = 0;
let webExperienceTelemetryFlushTimer = null;
async function sendClassicTelemetry(url, options) {
  try {await globalThis.CommandTracking.httpModule(() => import('/http-read.mjs?v=g211-w2-f-http'),
    ({requestResponseJson}, deadline) => requestResponseJson(fetch, url, {...options, deadline, decode: null}), options);
  } catch {}
}
function flushWebExperienceTelemetry() {
  if (webExperienceTelemetryFlushTimer !== null) {
    clearTimeout(webExperienceTelemetryFlushTimer);
    webExperienceTelemetryFlushTimer = null;
  }
  if (!authenticated || !webExperienceTelemetry.enabled || !webExperienceTelemetry.eligible) {
    webExperienceTelemetryQueue.length = 0;
    webExperienceTelemetryQueuedBytes = 0;
    return;
  }
  if (!webExperienceTelemetryQueue.length) {
    webExperienceTelemetryQueuedBytes = 0;
    return;
  }
  const events = webExperienceTelemetryQueue.splice(0, webExperienceTelemetryQueue.length);
  webExperienceTelemetryQueuedBytes = 0;
  try {
    if (stateStreamSession?.isTaken()) return;
    void sendClassicTelemetry('/api/web-experience/telemetry', {
      method: 'POST',
      cache: 'no-store',
      keepalive: true,
      headers: { 'content-type': 'application/json', 'x-state-token': stateStreamSession?.connect?.().token ?? '' },
      body: JSON.stringify({ events }),
    }).catch(() => {});
  } catch {}
}
// G8L-211: a frame that failed to render -> server safety-net miss log (every account; a write on failure only).
let pushApplyFailureReportedAt = 0;
function reportPushApplyFailure(errorCode, error) {
  if (Date.now() - pushApplyFailureReportedAt < 5_000) return; // console keeps every one; the report is throttled
  pushApplyFailureReportedAt = Date.now();
  try {
    void sendClassicTelemetry('/api/web-experience/telemetry', { method: 'POST', cache: 'no-store', keepalive: true,
      headers: { 'content-type': 'application/json', 'x-state-token': stateStreamSession?.connect?.().token ?? '' }, body: JSON.stringify({ events: [{ actionId: 'state_push_apply_failed',
        success: false, errorCode, authoritySource: 'STATE_STREAM', detail: String(error?.message ?? error).slice(0, 200) }] }) }).catch(() => {});
  } catch {}
}
// G8L-211 immersive-hunt-crash／crash-report：上一頁在可見中沒有正常離開（疑似當機）時留在手機上的真機紀錄（odin-hunt-diary.mjs），每次開頁第一個有效 full 之後送一次就清掉；同上，每個帳號都送。
let huntDiaryReported = false;
function reportHuntDiary() {
  if (huntDiaryReported) return;
  huntDiaryReported = true;
  import('./odin-hunt-diary.mjs').then(({ takeHuntDiary }) => {
    const diag = takeHuntDiary(globalThis.localStorage);
    if (diag) void sendClassicTelemetry('/api/web-experience/telemetry', { method: 'POST', cache: 'no-store', keepalive: true,
      headers: { 'content-type': 'application/json', 'x-state-token': stateStreamSession?.connect?.().token ?? '' }, body: JSON.stringify({ events: [diag] }) }).catch(() => {});
  }).catch(() => {});
}
function payloadByteSize(payload) {
  try {
    return JSON.stringify(payload).length;
  } catch {
    return 0;
  }
}
function enqueueWebExperienceTelemetry(payload) {
  try {
    const size = payloadByteSize(payload);
    // A telemetry upload validates the session. Buffer only until explicit input/navigation.
    webExperienceTelemetryQueue.push(payload);
    webExperienceTelemetryQueuedBytes += size;
    while (webExperienceTelemetryQueue.length &&
      (webExperienceTelemetryQueue.length > WEB_EXPERIENCE_QUEUE_LIMIT ||
       webExperienceTelemetryQueuedBytes > WEB_EXPERIENCE_BATCH_BYTES))
      webExperienceTelemetryQueuedBytes -= payloadByteSize(webExperienceTelemetryQueue.shift());
  } catch {}
}
function sendWebExperienceTelemetry(event) {
  if (!webExperienceTelemetry.enabled || !webExperienceTelemetry.eligible)
    return;
  const actionId = telemetryActionForInteraction(event.name) ?? event.actionId;
  try {
    const actionDomain =
      actionId === 'automation_start' || actionId === 'automation_stop'
        ? 'FARM_STATUS'
        : actionId === 'quest_open' || actionId === 'npc_dialog_action'
          ? 'QUEST_UI'
          : actionId === 'inventory_open' || actionId === 'equip_item' || actionId === 'unequip_item' || actionId === 'use_item'
            ? 'INVENTORY'
            : actionId === 'minimap_freshness'
              ? 'MINIMAP'
              : 'BROWSER_RENDER_HEALTH';
    const duration = Number(event.durationMs);
    if (Number.isFinite(duration))
      globalThis.playerWebObservability?.record(
        actionDomain,
        'action_duration_ms',
        duration,
        'ms',
        { actionId, success: event.success === true, error: event.error === true },
      );
  } catch {}
  if (!webExperienceTelemetry.actions.has(actionId)) return;
  const metric = (value) => (Number.isFinite(Number(value)) ? Number(value) : null);
  const payload = {
    actionId,
    durationMs: metric(event.durationMs),
    authorityDurationMs: metric(event.authorityDurationMs),
    visibleDurationMs: metric(event.visibleDurationMs),
    freshnessMs: metric(event.freshnessMs),
    success: event.success === true ? true : event.success === false ? false : null,
    error: event.error === true ? true : event.error === false ? false : null,
    reject: event.reject === true ? true : event.reject === false ? false : null,
    timeout: event.timeout === true ? true : event.timeout === false ? false : null,
    stale: event.stale === true ? true : event.stale === false ? false : null,
    deviceClass: browserDeviceClass(),
    authoritySource: event.authoritySource ?? 'WEB_ONLY',
    // V1 layer breakdown. Unknown fields are ignored by the legacy canary
    // pipeline and aggregated by the RUM read model.
    traceId: typeof event.traceId === 'string' ? event.traceId : null,
    requestStartedAt: metric(event.requestStartedAt),
    responseAt: metric(event.responseAt),
    authoritativeStateAt: metric(event.authoritativeStateAt),
    visibleAt: metric(event.visibleAt),
    serverMs: metric(event.serverMs),
    playerPerceivedMs: metric(event.playerPerceivedMs),
    errorCode: /^[A-Z0-9_]{1,64}$/.test(String(event.errorCode ?? ''))
      ? String(event.errorCode)
      : null,
  };
  enqueueWebExperienceTelemetry(payload);
}

// Shared Player Web interaction trace. Every V1 action uses this helper so
// request RTT / server / state convergence / render stay comparable.
const experienceTraceActions = new Set([
  'stat_allocate',
  'equip_item',
  'unequip_item',
  'use_item',
  'npc_dialog_action',
  'minimap_freshness',
]);
function beginExperienceTrace(actionId) {
  if (!experienceTraceActions.has(actionId)) return null;
  return {
    actionId,
    interactionId: crypto.randomUUID(),
    traceId: crypto.randomUUID(),
    captureRequests: true,
    requests: [],
    startedAt: performance.now(),
    requestStartedAt: null,
    responseAt: null,
    authoritativeStateAt: null,
    visibleAt: null,
    serverMs: null,
    errorCode: null,
  };
}
function markExperienceRequest(trace) {
  if (!trace || trace.requestStartedAt !== null) return trace;
  trace.requestStartedAt = performance.now();
  return trace;
}
function experienceServerMs(trace) {
  const timing = trace?.requests?.at(-1)?.serverTiming ?? {};
  const app = Number(timing.app);
  if (Number.isFinite(app)) return app;
  return telemetryAuthorityDuration(trace);
}
function markExperienceResponse(trace) {
  if (!trace || trace.responseAt !== null) return trace;
  const last = trace.requests?.at(-1);
  trace.responseAt = performance.now();
  trace.serverMs = experienceServerMs(trace);
  // Prefer the real fetch start over the click time so request RTT excludes
  // any local queue wait.
  if (Number.isFinite(last?.requestStartMs))
    trace.requestStartedAt = trace.startedAt + last.requestStartMs;
  return trace;
}
function markExperienceAuthoritative(trace) {
  if (!trace || trace.authoritativeStateAt !== null) return trace;
  if (trace.responseAt === null) markExperienceResponse(trace);
  trace.authoritativeStateAt = performance.now();
  return trace;
}
async function settleExperienceTrace(trace, options = {}) {
  if (!trace) return;
  try {
    if (trace.requestStartedAt === null) trace.requestStartedAt = trace.startedAt;
    if (trace.responseAt === null) trace.responseAt = trace.requestStartedAt;
    if (trace.authoritativeStateAt === null)
      trace.authoritativeStateAt = trace.responseAt;
    if (trace.visibleAt === null)
      await new Promise((resolve) =>
        requestAnimationFrame(() => requestAnimationFrame(resolve)),
      );
    if (trace.visibleAt === null) trace.visibleAt = performance.now();
    const perceived = trace.visibleAt - trace.startedAt;
    const success =
      options.success === true ? true : options.success === false ? false : null;
    sendWebExperienceTelemetry({
      actionId: trace.actionId,
      traceId: trace.traceId,
      requestStartedAt: trace.requestStartedAt - trace.startedAt,
      responseAt: trace.responseAt - trace.startedAt,
      authoritativeStateAt: trace.authoritativeStateAt - trace.startedAt,
      visibleAt: perceived,
      serverMs: trace.serverMs,
      durationMs: perceived,
      visibleDurationMs: perceived,
      authorityDurationMs: trace.serverMs,
      playerPerceivedMs: perceived,
      freshnessMs: Number.isFinite(Number(options.freshnessMs))
        ? Number(options.freshnessMs)
        : null,
      success,
      error: success === false ? true : null,
      reject: options.reject === true ? true : null,
      timeout: options.timeout === true ? true : null,
      stale: options.stale === true ? true : null,
      errorCode: options.errorCode ?? trace.errorCode ?? null,
      authoritySource: options.authoritySource ?? 'RATHENA_NATIVE',
    });
  } catch {}
}

// Bounded MutationObserver probe: only a visible render, not a fetch resolution, signals success; no polling.
function observeVisibleChange(node, timeoutMs = 3000) {
  return new Promise((resolve) => {
    if (!node || typeof MutationObserver !== 'function') {
      resolve(false);
      return;
    }
    let settled = false;
    const finish = (observed) => {
      if (settled) return;
      settled = true;
      observer.disconnect();
      clearTimeout(timer);
      resolve(observed);
    };
    const observer = new MutationObserver(() => finish(true));
    const timer = setTimeout(
      () => finish(false),
      Math.max(250, Number(timeoutMs) || 3000),
    );
    observer.observe(node, {
      childList: true,
      subtree: true,
      characterData: true,
      attributes: true,
    });
  });
}
function beginLatencyInteraction(name, options = {}) {
  return {
    interactionId: crypto.randomUUID(),
    name,
    startedAt: Number(options.startedAt ?? performance.now()),
    wallStartedAt: Date.now(),
    requests: [],
    metadata: { ...(options.metadata ?? {}) },
  };
}
function parseServerTiming(value) {
  return Object.fromEntries(
    String(value ?? '')
      .split(',')
      .map((entry) => {
        const name = entry.trim().match(/^([a-z][a-z0-9_-]*)/i)?.[1];
        const duration = Number(entry.match(/;dur=([0-9.]+)/i)?.[1]);
        return name && Number.isFinite(duration) ? [name, duration] : null;
      })
      .filter(Boolean),
  );
}
function latencyAssetGroup(pathname) {
  if (pathname.startsWith('/api/')) return 'api';
  if (/world-map/i.test(pathname)) return 'world-map';
  if (/\.(?:css|js)$/i.test(pathname)) return 'js-css';
  if (pathname.startsWith('/ro/client/')) return 'game-assets';
  return 'first-screen';
}
function latencyResourcesSince(startedAt) {
  const groups = {};
  for (const entry of performance.getEntriesByType('resource')) {
    if (entry.startTime < startedAt) continue;
    const pathname = new URL(entry.name, location.href).pathname;
    const group = latencyAssetGroup(pathname);
    const summary = groups[group] ?? {
      count: 0,
      durationMs: 0,
      transferBytes: 0,
      decodedBytes: 0,
    };
    summary.count += 1;
    summary.durationMs += Number(entry.duration ?? 0);
    summary.transferBytes += Number(entry.transferSize ?? 0);
    summary.decodedBytes += Number(entry.decodedBodySize ?? 0);
    groups[group] = summary;
  }
  return groups;
}
async function completeLatencyInteraction(trace, metadata = {}) {
  if (!trace) return;
  await new Promise((resolve) =>
    requestAnimationFrame(() => requestAnimationFrame(resolve)),
  );
  const actionId = telemetryActionForInteraction(trace.name);
  sendWebExperienceTelemetry({
    name: trace.name,
    actionId,
    durationMs: performance.now() - trace.startedAt,
    visibleDurationMs: performance.now() - trace.startedAt,
    authorityDurationMs: telemetryAuthorityDuration(trace),
    success: metadata.success,
    error: metadata.error,
    reject: metadata.reject,
    timeout: metadata.timeout,
    stale: metadata.stale,
    freshnessMs: metadata.freshnessMs,
    authoritySource: metadata.authoritySource,
  });
  if (!webLatencyTrace.enabled) return;
  const navigation = performance.getEntriesByType('navigation')[0],
    record = {
    interactionId: trace.interactionId,
    name: trace.name,
    wallStartedAt: trace.wallStartedAt,
    actionToVisibleMs: performance.now() - trace.startedAt,
    requests: trace.requests,
    resources: latencyResourcesSince(trace.startedAt),
    navigation:
      trace.name === 'initial_entry' && navigation
        ? {
            requestStartMs: navigation.requestStart,
            responseStartMs: navigation.responseStart,
            responseEndMs: navigation.responseEnd,
            domInteractiveMs: navigation.domInteractive,
            domContentLoadedMs: navigation.domContentLoadedEventEnd,
            loadCompleteMs: navigation.loadEventEnd,
            transferBytes: Number(navigation.transferSize ?? 0),
            decodedBytes: Number(navigation.decodedBodySize ?? 0),
          }
        : undefined,
    metadata: { ...trace.metadata, ...metadata },
  };
  webLatencyTrace.records.push(record);
  if (webLatencyTrace.records.length > 200)
    webLatencyTrace.records.splice(0, webLatencyTrace.records.length - 200);
}
window.__webLatencyTrace = Object.freeze({
  enabled: () => webLatencyTrace.enabled,
  records: () => structuredClone(webLatencyTrace.records),
  clear: () => webLatencyTrace.records.splice(0),
});
let stateStreamSession = null;
// G8L-211 #216 r3: a 409 state_session_taken means another tab took this one over only once this tab's stream was
// accepted (connect().resume, the same rule the server applies to a resubscription). Before that the tab never held the
// character (refresh, duplicated tab): the write fails as retryable and this tab's own subscription takes over.
const stateStreamHeld = () => stateStreamSession?.connect?.().resume === true;
// G8L-211: module writes outside api() (state-write.mjs) send this tab's stream token and lock on a 409 takeover.
globalThis.stateWriter = { token: () => stateStreamSession?.connect?.().token ?? '', recoveryScope: () => ({accountId: Number(gameEntryBootstrap?.character?.accountId), charId: Number(gameEntryBootstrap?.character?.charId)}), takenOver: () => { if (stateStreamHeld()) stateStreamTakenOver(); } };
let connectionLock = null; // assigned in the state stream section (StateDelta.createConnectionLock)
const LOGIN_DOWN_MESSAGE = '無法連上伺服器，請稍後再試';
const ENTRY_PAGE_ERROR_MESSAGE = '畫面發生錯誤，請再按一次進入遊戲';
const LOGIN_REQUEST_TIMEOUT_MS = 8_000;
const GAME_ENTRY_TIMEOUT_MS = 8_000;
const OAUTH_BEGIN_TIMEOUT_MS = 8_000;
let classicAuthEpoch = 0, classicAuthLifetime = new AbortController();
function captureClassicAccountScope() {
  const epoch = classicAuthEpoch, signal = classicAuthLifetime.signal,
    generation = stateStreamSession?.generation?.(), writer = globalThis.stateWriter, token = writer?.token();
  return {signal, isCurrent: () => epoch === classicAuthEpoch && !signal.aborted &&
    stateStreamSession?.generation?.() === generation && !stateStreamSession?.isTaken() &&
    globalThis.stateWriter === writer && (!writer || writer.token() === token && writer.isCurrent?.() !== false)};
}
function beginClassicAuthIntent() {
  classicAuthLifetime.abort();
  classicAuthLifetime = new AbortController();
  classicAuthEpoch += 1;
  clearTimeout(audioSaveTimer);
  clearTimeout(petSettingsSaveTimer);
  characterCreatePending = characterReleasePending = false;
  return captureClassicAccountScope();
}
const api = async (url, options = {}) => {
  // While the push stream is down the screen is locked: no state-changing request leaves the page, whatever the UI does.
  if (connectionLock?.isLocked() && String(options.method ?? 'GET').toUpperCase() !== 'GET')
    throw new Error('連線中斷，請等待重新連線');
  // Nor is /api/state read while locked (waitForState and other one-shot readers): recovery comes only from the push stream.
  if (connectionLock?.isLocked() && /^\/api\/state(?:[?#]|$)/.test(String(url)))
    throw new Error('連線中斷，請等待重新連線');
  // Entry carries identity/vitals only; bag recovery waits for Native, including direct one-shot callers. The one entry
  // hydrate (entryHydrate: the entry body's deferred domains) still reads; the bag it carries stays hidden until the full.
  if (inventoryLoading && !options.entryHydrate && (/^\/api\/item-action(?:[?#]|$)/.test(String(url)) ||
      (/^\/api\/state(?:[?#]|$)/.test(String(url)) && new URL(url, location.href).searchParams.get('view') !== 'entry')))
    throw new Error('背包載入中，等待遊戲伺服器同步');
  const ownershipGeneration = stateStreamSession?.generation?.();
  if (stateStreamSession?.isTaken()) throw new Error('連線已由其他視窗接管');
  const requestOptions = { cache: 'no-store', ...options },
    trace = requestOptions.latencyTrace ?? null,
    timeoutMs = requestOptions.timeoutMs ?? 12000,
    requestStartedAt = performance.now();
  delete requestOptions.latencyTrace;
  delete requestOptions.timeoutMs;
  delete requestOptions.entryHydrate;
  // G8L-211 R2: the page's character is the last state's, else the entered one (entry bootstrap); here and where a state is applied
  // (applyStateBody, applyGameEntryLeanState). A pushed full that lands before the entry body is that character's first state, not a
  // change of character: it must not cancel the entry read still in flight (resetAppCommandScope's cancelAll, this request's check).
  const commandRequest = requestOptions.command === true, callerCurrent = requestOptions.isCurrent ?? (() => true),
    requestCharId = Number(lastState?.character?.charId ?? gameEntryBootstrap?.character?.charId ?? 0), requestWriter = globalThis.stateWriter, requestToken = requestWriter?.token();
  const commandCurrent = () => callerCurrent() && !requestOptions.signal?.aborted && !stateStreamSession?.isTaken() &&
    stateStreamSession?.generation?.() === ownershipGeneration && Number(lastState?.character?.charId ?? gameEntryBootstrap?.character?.charId ?? 0) === requestCharId &&
    globalThis.stateWriter === requestWriter && requestWriter?.token() === requestToken;
  delete requestOptions.command;
  delete requestOptions.isCurrent;
  if (['POST', 'PUT', 'PATCH', 'DELETE'].includes(requestOptions.method)) {
    const headers = new Headers(requestOptions.headers ?? {});
    headers.set('x-state-token', stateStreamSession?.connect?.().token ?? '');
    requestOptions.headers = headers;
    if (requestOptions.method === 'POST' &&
        /^\/api\/(?:ro\/agents\/\d+\/ownership\/commands|item-action|social|status-point|skill-point|supply-cycle|grind-target|world-map-teleport|saved-town|job-change|npc-dialog|character-reset|automation|gacha\/(?:draw|redeem))$/.test(url)) {
      const body = JSON.parse(requestOptions.body ?? '{}');
      body.commandId ??= crypto.randomUUID();
      requestOptions.body = JSON.stringify(body);
      options.body = requestOptions.body;
    }
  }
  if (trace) {
    const headers = new Headers(requestOptions.headers ?? {});
    headers.set('x-interaction-id', trace.interactionId);
    requestOptions.headers = headers;
  }
  let r, commandResponseText, commandAcceptanceUnknown = false;
  const deadline = globalThis.CommandTracking.httpDeadline({...requestOptions, timeoutMs: commandRequest ? timeoutMs || 12000 : timeoutMs, isCurrent: commandCurrent});
  try {
    if (commandRequest) {
      const {requestCommandResponseJson} = await deadline.load(() => import('/command-post.mjs?v=g211-w2-fix21'));
      const received = await requestCommandResponseJson(fetch, url, {...requestOptions, firstDeadline: deadline,
        timeoutMs: timeoutMs || 12000, decode: 'text', charId: requestCharId, isCurrent: commandCurrent});
      r = received.response; commandResponseText = received.data; commandAcceptanceUnknown = received.acceptanceUnknown === true;
    } else {
      const {requestResponseJson} = await deadline.load(() => import('/http-read.mjs?v=g211-w2-f-http'));
      const received = await requestResponseJson(fetch, url, {...requestOptions, deadline,
        timeoutMs, decode: 'text', isCurrent: commandCurrent});
      r = received.response; commandResponseText = received.data;
    }
  } catch (cause) {
    if (commandRequest || cause?.name === 'AbortError' || !commandCurrent() || options.timeoutMs === undefined) throw cause;
    const error = new Error(LOGIN_DOWN_MESSAGE);
    error.code = 'SERVER_UNREACHABLE';
    error.cause = cause;
    throw error;
  } finally {deadline.close();}
  const responseReceivedAt = performance.now(),
    traceEnabled = r.headers.get('x-web-latency-trace') === 'on';
  try {
    globalThis.playerWebObservability?.record(
      'HTTP_API',
      'request_duration_ms',
      responseReceivedAt - requestStartedAt,
      'ms',
      { endpoint: new URL(url, location.href).pathname, status: r.status },
    );
  } catch {}
  if (traceEnabled) webLatencyTrace.enabled = true;
  const responseContentType = r.headers.get('content-type') ?? '',
    responseText = commandResponseText;
  if (!commandCurrent() || stateStreamSession?.isTaken() || stateStreamSession?.generation?.() !== ownershipGeneration)
    throw new Error('連線已由其他視窗接管');
  let data = null;
  if (
    /application\/json|\+json/i.test(responseContentType) ||
    /^\s*[\[{]/.test(responseText)
  ) {
    try {
      data = JSON.parse(responseText);
    } catch {
      data = null;
    }
  }
  if (r.status === 409 && data?.code === 'state_session_taken') {
    if (stateStreamHeld()) stateStreamTakenOver();
    else data.error = '連線接手中，請稍後再試';
  }
  if (trace && (traceEnabled || trace.captureRequests))
    trace.requests.push({
      endpoint: new URL(url, location.href).pathname,
      requestStartMs: requestStartedAt - trace.startedAt,
      responseReceivedMs: responseReceivedAt - trace.startedAt,
      durationMs: responseReceivedAt - requestStartedAt,
      serverTiming: parseServerTiming(r.headers.get('server-timing')),
      status: r.status,
    });
  if (!data || typeof data !== 'object') {
    const error = new Error(r.ok ? '回應格式暫時異常' : '操作失敗');
    error.status = r.status;
    error.code = 'NON_JSON_RESPONSE';
    if (commandRequest) error.acceptanceUnknown = commandAcceptanceUnknown;
    error.responseContentType = responseContentType;
    error.responseBodyPrefix = responseText.slice(0, 200);
    throw error;
  }
  if (!r.ok) {
    const serverError = String(data.error || '操作失敗');
    const playerMessage = /openkore/i.test(serverError)
      ? '此角色的控制狀態需要處理，請聯絡管理員。'
      : /rathena|renewal/i.test(serverError)
        ? '操作暫時無法完成，請稍後再試。'
        : serverError;
    const error = new Error(playerMessage);
    error.status = r.status;
    error.code = data.code ?? serverError;
    error.payload = data;
    if (commandRequest) error.acceptanceUnknown = commandAcceptanceUnknown;
    error.retryAfterMs = r.status === 503 ? (globalThis.StateDelta?.retryAfterMs(r.headers.get('retry-after')) ?? 0) : 0;
    throw error;
  }
  return data;
};
const characterBaseStatKeys = Object.freeze([
  'str',
  'agi',
  'vit',
  'int',
  'dex',
  'luk',
]);
const liveFieldsByStateDomain = Object.freeze({
  vitals: Object.freeze([
    'updatedAt', 'lastCombatAt', 'name', 'jobId', 'baseLevel', 'jobLevel',
    'baseExp', 'jobExp', 'baseExpMax', 'jobExpMax', 'zeny', 'hp', 'maxHp',
    'baseLevelMaxed', 'jobLevelMaxed', 'sp', 'maxSp', 'weight', 'maxWeight', 'skillPoint',
    ...characterBaseStatKeys.map((key) => `${key}Bonus`),
  ]),
  stat: Object.freeze(['statusPoint', ...characterBaseStatKeys]),
  map: Object.freeze(['map', 'mapWidth', 'mapHeight', 'playerX', 'playerY']),
  combat: Object.freeze([
    'attack', 'attackBonus', 'matkMin', 'matkMax', 'def', 'defBonus',
    'mdef', 'mdefBonus', 'hit', 'flee', 'fleeBonus', 'critical', 'aspd',
    'monsters', 'players', 'supplyCycle',
  ]),
  inventory: Object.freeze([
    'inventory', 'skills', 'skillAutomation', 'basicSkillLevel',
    'basicSkillUpgradable',
  ]),
  quest: Object.freeze([
    'npcDialog', 'jobRoute', 'grindHubTransition',
  ]),
  events: Object.freeze(['taskEvents']),
});
const stateDomainForLiveField = new Map(
  Object.entries(liveFieldsByStateDomain).flatMap(([domain, fields]) =>
    fields.map((field) => [field, domain]),
  ),
);
let lastInvalidCharacterStatSignature = '';
function finiteNumber(value) {
  if (value === null || value === undefined || value === '') return false;
  return typeof value === 'number'
    ? Number.isFinite(value)
    : Number.isFinite(Number(value));
}
function reportInvalidCharacterStatPayload(character, derived, source) {
  // A pending body ({partial, character:{charId}, pushPending}) carries no stat field yet: not delivered, not invalid.
  if (![...characterBaseStatKeys, 'statusPoint'].some((key) => (derived?.[key] ?? character?.[key]) !== undefined)) return true;
  const invalid = [
    ...characterBaseStatKeys.filter((key) => {
      const value = derived?.[key] ?? character?.[key];
      return !finiteNumber(value) || Number(value) < 1;
    }),
    ...(
      finiteNumber(derived?.statusPoint ?? character?.statusPoint) ? [] : ['statusPoint']
    ),
  ];
  if (!invalid.length) return true;
  const signature = `${source}:${invalid.join(',')}`;
  if (signature !== lastInvalidCharacterStatSignature) {
    lastInvalidCharacterStatSignature = signature;
    console.error('INVALID_CHARACTER_STAT_PAYLOAD', {
      source,
      invalid,
      partial: Boolean(character?.partial),
    });
  }
  return false;
}
function mergeDomainRevisions(previous, incoming) {
  const merged = { ...(previous ?? {}) };
  for (const [domain, value] of Object.entries(incoming ?? {})) {
    const revision = Number(value);
    if (!Number.isFinite(revision)) continue;
    merged[domain] = Math.max(Number(merged[domain] ?? 0), revision);
  }
  return merged;
}
function stateDomainIsFresh(previousRevisions, incomingRevisions, domain) {
  const incoming = Number(incomingRevisions?.[domain]);
  if (!Number.isFinite(incoming)) return true;
  const previous = Number(previousRevisions?.[domain]);
  return !Number.isFinite(previous) || incoming >= previous;
}
// G8L-211 hotfix: the push merge guard and the LOG title label live in state-delta.js (tested there).
function pushedValueOmitted(...args) { return globalThis.StateDelta?.pushedValueOmitted(...args) ?? false; }
function withoutOmittedFields(previous, incoming) { return globalThis.StateDelta?.withoutOmittedFields(previous, incoming) ?? incoming; }
function logPositionLabel(live, mapFieldError = '') { return globalThis.StateDelta?.logPositionLabel(live, mapFieldError, mapDisplayName) ?? '—'; } // 與「目標」同一套地圖名
function mergeProjectedDerived(previous, incoming, source = 'delta') {
  if (!incoming) return previous ?? null;
  if (!previous) return incoming;
  const previousRevisions = previous.domainRevisions ?? {};
  const incomingRevisions = incoming.domainRevisions ?? {};
  const merged = { ...previous };
  for (const [field, value] of Object.entries(incoming)) {
    if (field === 'domainRevisions') continue;
    const domain = stateDomainForLiveField.get(field);
    if (
      domain &&
      !stateDomainIsFresh(previousRevisions, incomingRevisions, domain)
    ) {
      console.warn('STALE_DASHBOARD_STATE_IGNORED', {
        source,
        domain,
        field,
        incomingRevision: incomingRevisions[domain],
        currentRevision: previousRevisions[domain],
      });
      continue;
    }
    if (pushedValueOmitted(previous, incoming, field, value)) continue;
    merged[field] = value;
    if (typeof observeStatAllocationField === 'function') observeStatAllocationField(field, value);
  }
  merged.domainRevisions = mergeDomainRevisions(
    previousRevisions,
    incomingRevisions,
  );
  return merged;
}
function mergePartialCharacter(previous, incoming, derived) {
  const merged = { ...(previous ?? {}) };
  for (const [field, value] of Object.entries(incoming ?? {})) {
    if (
      characterBaseStatKeys.includes(field) &&
      (!finiteNumber(value) || Number(value) < 1)
    )
      continue;
    merged[field] = value;
  }
  for (const field of characterBaseStatKeys)
    if (finiteNumber(derived?.[field]) && Number(derived[field]) >= 1)
      merged[field] = Number(derived[field]);
  if (finiteNumber(derived?.statusPoint))
    merged.statusPoint = Number(derived.statusPoint);
  if (finiteNumber(derived?.skillPoint))
    merged.skillPoint = Number(derived.skillPoint);
  return merged;
}
function mergeDashboardState(previous, incoming, source = 'state') {
  if (!previous) return incoming;
  if (
    previous.character?.charId !== undefined &&
    incoming.character?.charId !== undefined &&
    Number(previous.character.charId) !== Number(incoming.character.charId)
  )
    return incoming;
  const previousRevisions =
    previous?.domainRevisions ?? previous?.derived?.domainRevisions ?? {};
  const incomingRevisions =
    incoming?.domainRevisions ?? incoming?.derived?.domainRevisions ?? {};
  const derived = mergeProjectedDerived(
    previous?.derived,
    incoming.derived,
    source,
  );
  const merged = {
    ...previous,
    ...withoutOmittedFields(previous, incoming),
    derived,
    character: mergePartialCharacter(
      previous?.character,
      withoutOmittedFields(previous?.character, incoming.character),
      derived,
    ),
    domainRevisions: mergeDomainRevisions(
      previousRevisions,
      incomingRevisions,
    ),
  };
  if (
    !stateDomainIsFresh(previousRevisions, incomingRevisions, 'inventory')
  ) {
    merged.inventory = previous?.inventory ?? [];
    merged.equipment = previous?.equipment ?? [];
  }
  reportInvalidCharacterStatPayload(merged.character, merged.derived, source);
  return merged;
}
function characterCommandMeta(domain) {
  const revision = Number(
    lastState?.derived?.domainRevisions?.[domain] ??
      lastState?.domainRevisions?.[domain],
  );
  return {
    commandId: crypto.randomUUID(),
    characterId: Number(lastState?.character?.charId),
    ...(Number.isSafeInteger(revision) && revision >= 0
      ? { expectedRevision: revision }
      : {}),
  };
}
function cloneDashboardState(state) {
  return state
    ? {
        ...state,
        character: state.character ? { ...state.character } : state.character,
        derived: state.derived
          ? {
              ...state.derived,
              domainRevisions: {
                ...(state.derived.domainRevisions ?? {}),
              },
              skills: state.derived.skills?.map((skill) => ({ ...skill })),
              inventory: state.derived.inventory?.map((item) => ({ ...item })),
            }
          : state.derived,
        inventory: state.inventory?.map((item) => ({ ...item })),
        equipment: state.equipment?.map((item) => ({ ...item })),
      }
    : state;
}
const bodyAsset = (c) =>
  `/ro/client/paperdoll/novice-${c.sex === 'F' ? 'female' : 'male'}.png`;
const paperdollAsset = (sex, hair = 1) => {
  const style = Math.max(1, Math.min(42, Number(hair) || 1));
  return `/ro/client/paperdoll/novice-${sex === 'F' ? 'female' : 'male'}-hair-${style}.png`;
};
const showcaseJobKeys = Object.freeze({
  // job-table:begin keys
  0: 'novice',
  1: 'swordsman',
  2: 'mage',
  3: 'archer',
  4: 'acolyte',
  5: 'merchant',
  6: 'thief',
  7: 'knight',
  8: 'priest',
  9: 'wizard',
  10: 'blacksmith',
  11: 'hunter',
  12: 'assassin',
  13: 'knight',
  14: 'crusader',
  15: 'monk',
  16: 'sage',
  17: 'rogue',
  18: 'alchemist',
  19: 'bard',
  20: 'dancer',
  21: 'crusader',
  23: 'supernovice',
  24: 'gunslinger',
  25: 'ninja',
  4001: 'novice',
  4002: 'swordsman',
  4003: 'mage',
  4004: 'archer',
  4005: 'acolyte',
  4006: 'merchant',
  4007: 'thief',
  4008: 'lordknight',
  4009: 'highpriest',
  4010: 'highwizard',
  4011: 'whitesmith',
  4012: 'sniper',
  4013: 'assassincross',
  4014: 'lordknight',
  4015: 'paladin',
  4016: 'champion',
  4017: 'professor',
  4018: 'stalker',
  4019: 'creator',
  4020: 'clown',
  4021: 'gypsy',
  4022: 'paladin',
  4046: 'taekwon',
  4047: 'stargladiator',
  4049: 'soullinker',
  4054: 'runeknight',
  4055: 'warlock',
  4056: 'ranger',
  4057: 'archbishop',
  4058: 'mechanic',
  4059: 'guillotinecross',
  4060: 'runeknight',
  4061: 'warlock',
  4062: 'ranger',
  4063: 'archbishop',
  4064: 'mechanic',
  4065: 'guillotinecross',
  4066: 'royalguard',
  4067: 'sorcerer',
  4068: 'minstrel',
  4069: 'wanderer',
  4070: 'sura',
  4071: 'genetic',
  4072: 'shadowchaser',
  4073: 'royalguard',
  4074: 'sorcerer',
  4075: 'minstrel',
  4076: 'wanderer',
  4077: 'sura',
  4078: 'genetic',
  4079: 'shadowchaser',
  4080: 'runeknight',
  4081: 'runeknight',
  4082: 'royalguard',
  4083: 'royalguard',
  4084: 'ranger',
  4085: 'ranger',
  4086: 'mechanic',
  4087: 'mechanic',
  // job-table:end keys
});
const showcaseActionLabels = Object.freeze({
  stand: '站立',
  walk: '走路',
  sit: '坐下',
  attack: '攻擊',
});
const showcaseDirectionLabels = [
  '正面',
  '左前方',
  '左側',
  '左後方',
  '背面',
  '右後方',
  '右側',
  '右前方',
];
const showcaseCycleDuration = 10000;
const showcaseManualPauseDuration = 60000;
const showcasePreloads = new Map();
const characterShowcase = {
  manifest: null,
  loading: null,
  character: null,
  action: 'stand',
  direction: 0,
  actionStartedAt: performance.now(),
  nextCycleAt: performance.now() + showcaseCycleDuration,
  dragging: false,
  lastPointerX: 0,
  lastUiSignature: '',
  equipment: [],
  assetsReady: false,
  preloadGeneration: 0,
  loadedSignature: '',
};
const rankingJobIds = Object.freeze([
  // job-table:begin ranking
  0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 14, 15, 16, 17, 18, 19, 20, 23, 24, 25, 4001, 4002, 4003, 4004, 4005, 4006, 4007, 4008, 4009, 4010, 4011, 4012, 4013, 4015, 4016, 4017, 4018, 4019, 4020, 4021, 4046, 4047, 4049, 4054, 4055, 4056, 4057, 4058, 4059, 4060, 4061, 4062, 4063, 4064, 4065, 4066, 4067, 4068, 4069, 4070, 4071, 4072, 4073, 4074, 4075, 4076, 4077, 4078, 4079,
  // job-table:end ranking
]);
const rankingState = {
  classId: null,
  loading: false,
  loaded: false,
  entries: [],
  generatedAt: 0,
};
function showcaseAsset(layer, action, equipment = characterShowcase.equipment) {
  const rightHand = equipment.find((item) => item.slot === 'rightHand');
  const resolvedWeapon = rightHand
    ? window.roAssetResolver?.resolveEquipmentAsset(rightHand)
    : null;
  const hasBow = String(rightHand?.weaponType ?? resolvedWeapon?.weaponType ?? '')
    .toLocaleLowerCase('en') === 'bow';
  const actionKey = action === 'attack' && hasBow ? 'bowAttack' : action;
  // G8L-211 R4: a layer without ATTACK2's sheet (a shield the client has no swing for) holds the READYFIGHT one, not the stand pose.
  const entry = layer?.[actionKey] ?? layer?.[action] ?? (action === 'bowAttack' ? layer?.attack : null) ?? layer?.stand;
  return entry?.src ? entry : null;
}
function createItemIcon(item, preResolved = null) {
  const holder = document.createElement('span');
  holder.className = 'item-icon item-icon-fallback item-icon-missing';
  holder.textContent = '?';
  holder.dataset.itemIconStatus = 'missing';
  holder.title = `圖示待補：${localizedItemDisplayName(item)}`;
  holder.setAttribute('aria-hidden', 'true');
  const resolved = preResolved ?? window.roAssetResolver?.resolveItemAsset(item);
  // Legacy InventoryCommon.js:796 selects the icon separately from item details.
  const source = window.roAssetResolver?.resolveItemIcon?.(item.itemId);
  holder.title = roAssetTooltip(resolved, item);
  holder.dataset.assetDiagnostic = resolved?.diagnosticCode ?? '';
  if (!source) return holder;
  const image = document.createElement('img');
  image.src = source;
  image.alt = '';
  image.onload = () => {
    holder.classList.add('item-icon-loaded');
    holder.classList.remove('item-icon-missing');
    holder.dataset.itemIconStatus = 'loaded';
  };
  image.onerror = () => {
    holder.classList.add('item-icon-missing');
    holder.dataset.itemIconStatus = 'load-error';
    image.remove();
  };
  holder.append(image);
  return holder;
}
function verifiedCardArt(resolved) {
  const asset =
    resolved?.asset?.assetRole === 'card-art' ? resolved.asset : resolved?.cardArt;
  if (
    resolved?.category !== 'card' ||
    resolved?.assetStatus !== 'ready' ||
    asset?.verified !== true ||
    asset?.assetRole !== 'card-art' ||
    Number(asset.sourceWidth) !== 300 ||
    Number(asset.sourceHeight) !== 400 ||
    !asset.webPath
  )
    return null;
  return {
    source: asset.webPath,
    width: Number(asset.sourceWidth) || 300,
    height: Number(asset.sourceHeight) || 400,
  };
}

// Description art priority for the shared detail panel: original collection
// art, then card illustration, then the bounded inventory-icon fallback.
function descriptionArtOf(resolved) {
  const collectionArt = resolved?.collectionArt;
  if (
    collectionArt?.verified === true &&
    collectionArt?.assetRole === 'collection-art' &&
    collectionArt.webPath
  )
    return { asset: collectionArt, role: 'collection-art' };
  const cardArt = resolved?.cardArt ?? (resolved?.asset?.assetRole === 'card-art' ? resolved.asset : null);
  if (cardArt?.verified === true && cardArt?.assetRole === 'card-art' && cardArt.webPath)
    return { asset: cardArt, role: 'card-art' };
  const icon = resolved?.asset;
  if (icon?.webPath) return { asset: icon, role: icon.assetRole ?? 'item-icon' };
  return null;
}
function attachCardArtPreviewData(node, item, resolved) {
  const art = verifiedCardArt(resolved);
  if (!art) return null;
  const name = localizedItemDisplayName(item);
  node.dataset.cardArtSource = art.source;
  node.dataset.cardArtName = name;
  node.dataset.cardArtItemId = String(resolved.itemId ?? item.itemId ?? '');
  node.dataset.cardArtWidth = String(art.width);
  node.dataset.cardArtHeight = String(art.height);
  node.dataset.itemAssetRole = 'card-art';
  node.dataset.itemDescription = resolved.description ?? item.description ?? '';
  node.dataset.itemCategory = item.category ?? resolved.category ?? 'card';
  node.dataset.itemBinId = item.binId ?? '';
  node.dataset.itemKey = item.itemKey ?? '';
  node.dataset.itemAction = item.category === 'card' ? 'card' : '';
  node.__roItemDetail = { item, resolved };
  return art;
}
function attachItemDetailData(node, item, resolved) {
  const art = descriptionArtOf(resolved);
  if (!art) return null;
  const asset = art.asset;
  node.dataset.cardArtSource = asset.webPath;
  node.dataset.cardArtName = localizedItemDisplayName(item);
  node.dataset.cardArtItemId = String(resolved.itemId ?? item.itemId ?? '');
  node.dataset.cardArtWidth = String(Number(asset.sourceWidth) || 32);
  node.dataset.cardArtHeight = String(Number(asset.sourceHeight) || 32);
  node.dataset.itemAssetRole = art.role;
  node.dataset.itemDescription = resolved.description ?? item.description ?? '';
  node.dataset.itemCategory = item.category ?? resolved.category ?? '';
  node.dataset.itemBinId = item.binId ?? '';
  node.dataset.itemKey = item.itemKey ?? '';
  node.dataset.itemAction =
    item.category === 'card'
      ? 'card'
      : item.category === 'equipment'
        ? item.equipped ? 'unequip' : item.canEquip === false ? '' : 'equip'
        : item.usable ? 'use' : '';
  node.__roItemDetail = { item, resolved };
  return asset;
}

function cardArtTouchMode() {
  return matchMedia('(hover: none), (pointer: coarse), (max-width: 650px)').matches;
}

function cardArtPreviewSourceNode(target) {
  return target instanceof Element
    ? target.closest('[data-card-art-source]')
    : null;
}

function positionCardArtPreview(anchor) {
  const panel = $('#cardArtPreviewPanel');
  if (!panel || !anchor) return;
  const anchorRect = anchor.getBoundingClientRect();
  const panelRect = panel.getBoundingClientRect();
  const gap = 8;
  const fitsRight = anchorRect.right + gap + panelRect.width <= innerWidth - 8;
  const left = fitsRight
    ? anchorRect.right + gap
    : Math.max(8, anchorRect.left - panelRect.width - gap);
  const top = Math.max(
    8,
    Math.min(anchorRect.top, innerHeight - panelRect.height - 8),
  );
  panel.style.left = `${Math.round(left)}px`;
  panel.style.top = `${Math.round(top)}px`;
}

function openCardArtPreview(anchor, forceMobile = cardArtTouchMode()) {
  const sourceNode = cardArtPreviewSourceNode(anchor);
  const preview = $('#cardArtPreview');
  if (!sourceNode || !preview) return;
  clearTimeout(cardArtPreviewHideTimer);
  cardArtPreviewAnchor = sourceNode;
  const detail = sourceNode.__roItemDetail ?? {
    item: {
      itemId: sourceNode.dataset.cardArtItemId,
      name: sourceNode.dataset.cardArtName,
      description: sourceNode.dataset.itemDescription,
    },
    resolved: {
      itemId: sourceNode.dataset.cardArtItemId,
      name: sourceNode.dataset.cardArtName,
      description: sourceNode.dataset.itemDescription,
      asset: sourceNode.dataset.cardArtSource
        ? {
            webPath: sourceNode.dataset.cardArtSource,
            assetRole: sourceNode.dataset.itemAssetRole,
            sourceWidth: Number(sourceNode.dataset.cardArtWidth) || undefined,
            sourceHeight: Number(sourceNode.dataset.cardArtHeight) || undefined,
            verified: true,
          }
        : null,
    },
  };
  const roItemDetail = window.RoOriginalUiKit?.RoItemDetail;
  const detailItem = {
    ...(detail.item ?? {}),
    amount:
      detail.item?.amount ??
      (Number.isFinite(Number(sourceNode.dataset.itemAmount))
        ? Number(sourceNode.dataset.itemAmount)
        : undefined),
  };
  const model = roItemDetail?.buildModel(detailItem, detail.resolved);
  if (model) roItemDetail.render(preview, model);
  // Description = the iteminfo-backed zh-Hant lines by ID (Legacy ItemInfo.js:264); no answer keeps the catalog text or the fallback line.
  if (model && window.roAssetResolver)
    void roItemDetail.loadIndexedDescription(preview, model, (id) => window.roAssetResolver.loadItemDescription(id),
      () => cardArtPreviewAnchor === sourceNode && !preview.classList.contains('hidden'));
  const actionButton = $('#cardArtPreviewAction');
  const fallbackAction = sourceNode.dataset.blockedReason
    ? ''
    : sourceNode.dataset.action || '';
  const action = sourceNode.dataset.itemAction || fallbackAction;
  actionButton.classList.toggle('hidden', !action);
  actionButton.dataset.itemAction = action;
  const actionLabel = action === 'card'
    ? '插入卡片'
    : action === 'equip'
      ? '穿上裝備'
      : action === 'unequip'
        ? '卸下裝備'
        : '使用道具';
  actionButton.textContent = actionLabel;
  actionButton.setAttribute('aria-label', actionLabel);
  actionButton.title = actionLabel;
  actionButton.disabled = false;
  preview.classList.toggle('mobile', forceMobile);
  preview.classList.toggle('anchored', !forceMobile);
  preview.classList.toggle('actionable', Boolean(action));
  preview.classList.remove('hidden');
  preview.setAttribute('role', forceMobile || action ? 'dialog' : 'tooltip');
  if (forceMobile) {
    preview.setAttribute('aria-modal', 'true');
    cardArtPreviewReturnFocus = document.activeElement;
    $('#cardArtPreviewClose')?.focus({ preventScroll: true });
  } else {
    preview.removeAttribute('aria-modal');
    positionCardArtPreview(sourceNode.closest('.inventory-item') ?? sourceNode);
  }
}

function closeCardArtPreview({ restoreFocus = true } = {}) {
  const preview = $('#cardArtPreview');
  if (!preview || preview.classList.contains('hidden')) return;
  const wasMobile = preview.classList.contains('mobile');
  preview.classList.add('hidden');
  preview.classList.remove('mobile', 'anchored');
  $('#cardArtPreviewImage').removeAttribute('src');
  cardArtPreviewAnchor = null;
  if (wasMobile && restoreFocus && cardArtPreviewReturnFocus instanceof HTMLElement)
    cardArtPreviewReturnFocus.focus({ preventScroll: true });
  cardArtPreviewReturnFocus = null;
}

function scheduleCardArtPreviewClose() {
  clearTimeout(cardArtPreviewHideTimer);
  cardArtPreviewHideTimer = setTimeout(
    () => closeCardArtPreview({ restoreFocus: false }),
    90,
  );
}

function setupCardArtPreview() {
  // G8L-211 U2: a tap waits out the 240 ms double-click window on touch too; a second tap on the same slot inside it is that
  // slot's double-click (Legacy InventoryCommon.js:252-256 dblclick → use/equip), not a tap on the detail popup's mask.
  let inventoryTapSlot = null;
  const openInventoryDetail = (source) => {
    clearTimeout(inventoryItemClickTimer);
    const slot = source.closest('.inventory-item, .equip-slot') ?? source;
    if (cardArtTouchMode() && inventoryTapSlot === slot) {
      inventoryTapSlot = null;
      slot.dispatchEvent(new MouseEvent('dblclick', { bubbles: true, cancelable: true }));
      return;
    }
    inventoryTapSlot = slot;
    inventoryItemClickTimer = setTimeout(() => {
      inventoryTapSlot = null;
      openCardArtPreview(source, true);
    }, 240);
  };
  document.addEventListener('pointerover', (event) => {
    if (cardArtTouchMode() || $('#cardArtPreview')?.classList.contains('mobile')) return;
    const source = cardArtPreviewSourceNode(event.target);
    if (source && source !== cardArtPreviewAnchor) openCardArtPreview(source, false);
  });
  document.addEventListener('pointerout', (event) => {
    if (cardArtTouchMode() || $('#cardArtPreview')?.classList.contains('mobile')) return;
    const source = cardArtPreviewSourceNode(event.target);
    const panel = $('#cardArtPreviewPanel');
    if (panel?.contains(event.relatedTarget)) {
      clearTimeout(cardArtPreviewHideTimer);
      return;
    }
    if (!source || source.contains(event.relatedTarget)) return;
    scheduleCardArtPreviewClose();
  });
  $('#cardArtPreviewPanel')?.addEventListener('pointerover', () => {
    clearTimeout(cardArtPreviewHideTimer);
  });
  document.addEventListener('focusin', (event) => {
    if (!cardArtTouchMode() && event.target.closest?.('.card-art-trigger'))
      openCardArtPreview(event.target, false);
  });
  document.addEventListener('focusout', (event) => {
    if (!cardArtTouchMode() && event.target.closest?.('.card-art-trigger'))
      scheduleCardArtPreviewClose();
  });
  document.addEventListener('click', (event) => {
    const trigger = event.target.closest?.('.card-art-trigger');
    if (trigger) {
      event.preventDefault();
      event.stopPropagation();
      if (trigger.closest('.inventory-item')) openInventoryDetail(trigger);
      else openCardArtPreview(trigger, cardArtTouchMode());
      return;
    }
    const inventoryItem = event.target.closest?.('.inventory-item[data-card-art-source], .equip-slot[data-card-art-source]');
    if (inventoryItem) {
      event.preventDefault();
      openInventoryDetail(inventoryItem);
      return;
    }
    if (
      event.target.closest?.('[data-card-preview-close]') ||
      event.target === $('#cardArtPreview')
    )
      closeCardArtPreview();
  });
  $('#cardArtPreviewAction')?.addEventListener('click', () => {
    if (inventoryLoading) return;
    const source = cardArtPreviewAnchor?.closest('.inventory-item') ?? cardArtPreviewAnchor;
    if (!source) return;
    const actionButton = $('#cardArtPreviewAction');
    const action = actionButton.dataset.itemAction;
    actionButton.disabled = true;
    closeCardArtPreview({ restoreFocus: false });
    if (action === 'card') openCardMergeDialog(source);
    else source.dispatchEvent(new MouseEvent('dblclick', { bubbles: true, cancelable: true }));
  });
  document.addEventListener('dblclick', (event) => {
    if (event.target.closest?.('.inventory-item')) clearTimeout(inventoryItemClickTimer);
    inventoryTapSlot = null;
    // Touch: the tap pair above already raised this double-click; the browser's own would send the action twice.
    if (event.isTrusted && cardArtTouchMode() && event.target.closest?.('.inventory-item, .equip-slot.equipped'))
      event.stopImmediatePropagation();
  }, true);
  addEventListener('resize', () => {
    if ($('#cardArtPreview')?.classList.contains('anchored') && cardArtPreviewAnchor)
      positionCardArtPreview(cardArtPreviewAnchor.closest('.inventory-item') ?? cardArtPreviewAnchor);
  });
  addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && !$('#cardArtPreview')?.classList.contains('hidden'))
      closeCardArtPreview();
  });
}

// SERVER_AGENT inventory items carry no binId/itemKey: their authoritative
// identity is the inventory slot index. These helpers let every inventory
// action resolve identity by itemKey, otherwise binId, otherwise
// inventoryIndex, so native SERVER_AGENT mutations work from the Web UI.
function inventoryIdentityOf(item) {
  return {
    itemKey: item?.itemKey || '',
    binId: Number.isInteger(item?.binId) ? Number(item.binId) : null,
    inventoryIndex: Number.isInteger(item?.inventoryIndex)
      ? Number(item.inventoryIndex)
      : null,
  };
}
function hasInventoryIdentity(identity) {
  return Boolean(identity?.itemKey)
    || identity?.binId !== null
    || identity?.inventoryIndex !== null;
}
function inventoryMatchesIdentity(entry, identity) {
  if (!entry || !identity) return false;
  if (identity.itemId !== undefined) return Number(entry.itemId) === identity.itemId
    && (entry.itemKey || '') === identity.itemKey
    && (Number.isInteger(entry.binId) ? entry.binId : null) === identity.binId
    && (Number.isInteger(entry.inventoryIndex) ? entry.inventoryIndex : null) === identity.inventoryIndex;
  if (identity.itemKey) return entry.itemKey === identity.itemKey;
  if (identity.inventoryIndex !== null && Number.isInteger(entry.inventoryIndex))
    return Number(entry.inventoryIndex) === identity.inventoryIndex;
  if (identity.binId !== null) return Number(entry.binId) === identity.binId;
  return false;
}
function inventoryIdentityKey(identity) {
  if (!identity) return '';
  if (identity.itemKey) return identity.itemKey;
  if (identity.inventoryIndex !== null) return `i${identity.inventoryIndex}`;
  if (identity.binId !== null) return String(identity.binId);
  return '';
}
function nodeInventoryIdentity(node) {
  const itemKey = node.dataset.itemKey || '';
  const binId = node.dataset.binId === '' || node.dataset.binId === undefined
    ? NaN
    : Number(node.dataset.binId);
  const inventoryIndex = node.dataset.inventoryIndex === ''
    || node.dataset.inventoryIndex === undefined
    ? NaN
    : Number(node.dataset.inventoryIndex);
  return {
    itemKey,
    binId: Number.isInteger(binId) ? binId : null,
    inventoryIndex: Number.isInteger(inventoryIndex)
      ? Number(inventoryIndex)
      : null,
  };
}
function selectedCardIdentity() {
  return {
    itemKey: selectedCardItemKey || '',
    binId: Number.isInteger(selectedCardBinId) ? selectedCardBinId : null,
    inventoryIndex: Number.isInteger(selectedCardInventoryIndex)
      ? selectedCardInventoryIndex
      : null,
  };
}

function compatibleCardTargets(cardItem) {
  const card = window.roAssetResolver?.resolveItemAsset(cardItem);
  const allowedLocations = new Set(card?.equipLocations ?? []);
  if (!allowedLocations.size) return [];
  return inventoryItems.flatMap((item) => {
    if (
      item.category !== 'equipment' ||
      !item.equippable || item.equipped ||
      !hasInventoryIdentity(inventoryIdentityOf(item))
    ) return [];
    const equipment = window.roAssetResolver?.resolveEquipmentAsset(item);
    const slots = Number(equipment?.slots ?? item.slots ?? 0);
    const cardIds = Array.isArray(item.cardIds) ? item.cardIds : [];
    const occupied = cardIds.filter((id) => Number(id) > 0 && ![254, 255].includes(Number(id))).length;
    const matchingLocation = (equipment?.equipLocations ?? []).some((location) =>
      allowedLocations.has(location));
    if (!matchingLocation || slots <= occupied) return [];
    return [{ item, equipment, availableSlots: slots - occupied, slots }];
  });
}

// G8L-211 R3 F1: what the picker showed is frozen when it opens. An authoritative push that changes any of it ends the picker (the
// player chooses again from what is there now); no request is ever built from a slot the player did not see.
function cardPickerFingerprint(entry) {
  return JSON.stringify([Number(entry.itemId), entry.inventoryIndex ?? null, Number(entry.refine ?? 0),
    (entry.cardIds ?? []).map(Number), entry.inventoryGeneration ?? null]);
}
function freezeCardPickerEntry(entry) {
  return Object.freeze({identity: Object.freeze({...inventoryIdentityOf(entry), itemId: Number(entry.itemId)}), fingerprint: cardPickerFingerprint(entry)});
}
function cardPickerCurrent(frozen) {
  const current = lastState?.inventory ?? [];
  return frozen.every(({identity, fingerprint}) => {
    const entry = current.find((candidate) => inventoryMatchesIdentity(candidate, identity));
    return Boolean(entry) && cardPickerFingerprint(entry) === fingerprint;
  });
}
function endCardPicker() {
  const dialog = $('#cardMergeDialog');
  if (dialog?.cardPicker) pushedStateWaiters.delete(dialog.cardPicker.watch);
  if (dialog) dialog.cardPicker = null;
}
function closeCardMergeDialog({ restoreFocus = true, clearSelection = true } = {}) {
  const dialog = $('#cardMergeDialog');
  if (!dialog) return;
  const wasVisible = !dialog.classList.contains('hidden');
  dialog.classList.add('hidden');
  endCardPicker();
  if (clearSelection) {
    dialog.cardIntent = null;
    selectedCardBinId = null;
    selectedCardItemKey = null;
    selectedCardInventoryIndex = null;
    document.querySelectorAll('.inventory-item.card-selected')
      .forEach((entry) => entry.classList.remove('card-selected'));
  }
  if (wasVisible && restoreFocus && cardMergeReturnFocus instanceof HTMLElement)
    cardMergeReturnFocus.focus({ preventScroll: true });
  cardMergeReturnFocus = null;
}

function openCardMergeDialog(cardNode) {
  const identity = nodeInventoryIdentity(cardNode);
  const binId = identity.binId ?? NaN;
  const itemKey = identity.itemKey;
  const cardItem = inventoryItems.find((entry) =>
    inventoryMatchesIdentity(entry, identity));
  if (!cardItem) {
    setItemActionNotice('遊戲伺服器尚未同步此卡片');
    return;
  }
  const source = freezeCardPickerEntry(cardItem);
  const resolvedCard = window.roAssetResolver?.resolveItemAsset(cardItem);
  selectedCardBinId = identity.binId;
  selectedCardItemKey = identity.itemKey;
  selectedCardInventoryIndex = identity.inventoryIndex;
  document.querySelectorAll('.inventory-item.card-selected')
    .forEach((entry) => entry.classList.toggle('card-selected', entry === cardNode));
  $('#cardMergeTitle').textContent = `插入 ${localizedItemDisplayName(cardItem)}`;
  $('#cardMergeDialog').dataset.cardBinId = String(binId);
  const candidates = compatibleCardTargets(cardItem);
  const frozen = Object.freeze([source, ...candidates.map(({ item }) => freezeCardPickerEntry(item))]);
  endCardPicker();
  const picker = {frozen, watch: () => {
    if (cardPickerCurrent(frozen)) return;
    closeCardMergeDialog({restoreFocus: false});
    setItemActionNotice('道具資料已更新，請重新選擇卡片');
  }};
  $('#cardMergeDialog').cardPicker = picker;
  pushedStateWaiters.add(picker.watch);
  $('#cardMergeList').replaceChildren(
    ...(candidates.length ? candidates.map(({ item, equipment, availableSlots, slots }) => {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'card-merge-candidate';
      button.append(createItemIcon(item, equipment));
      const copy = document.createElement('span');
      const name = document.createElement('b');
      bindItemName(name, item, (text) => `${Number(item.refine) > 0 ? `+${Number(item.refine)} ` : ''}${text}`);
      const meta = document.createElement('small');
      meta.textContent = `可用插槽 ${availableSlots}／${slots}`;
      copy.append(name, meta);
      button.append(copy);
      const targetIdentity = Object.freeze({...inventoryIdentityOf(item), itemId: Number(item.itemId)});
      const targetSeen = Object.freeze({refine: Number(item.refine ?? 0), cardIds: Object.freeze((item.cardIds ?? []).map(Number)),
        inventoryGeneration: item.inventoryGeneration});
      button.addEventListener('click', () => {
        if ($('#cardMergeDialog').cardPicker !== picker || !cardPickerCurrent(frozen)) {
          closeCardMergeDialog({restoreFocus: false});
          setItemActionNotice('道具資料已更新，請重新選擇卡片');
          return;
        }
        const target = [...document.querySelectorAll('.inventory-item[data-category="equipment"]')]
          .find((node) => inventoryMatchesIdentity(nodeInventoryIdentity(node), inventoryIdentityOf(item)));
        if (!target) {
          closeCardMergeDialog({restoreFocus: false});
          setItemActionNotice('裝備資料已更新，請重新選擇卡片');
          return;
        }
        $('#cardMergeDialog').cardIntent = Object.freeze({source: source.identity, target: targetIdentity, targetSeen, frozen});
        closeCardMergeDialog({ restoreFocus: false, clearSelection: false });
        target.dispatchEvent(new MouseEvent('dblclick', { bubbles: true, cancelable: true }));
        if (!pendingItemCommands.has(inventoryIdentityKey(source.identity))) closeCardMergeDialog({restoreFocus: false});
      });
      return button;
    }) : [Object.assign(document.createElement('p'), {
      className: 'card-merge-empty',
      textContent: '身上目前沒有可插入此卡片且仍有空洞的裝備。',
    })]),
  );
  cardMergeReturnFocus = document.activeElement;
  $('#cardMergeDialog').classList.remove('hidden');
  $('#cardMergeClose')?.focus({ preventScroll: true });
}

function setupCardMergeDialog() {
  $('#cardMergeClose')?.addEventListener('click', () => closeCardMergeDialog());
  $('#cardMergeCancel')?.addEventListener('click', () => closeCardMergeDialog());
  $('#cardMergeDialog')?.addEventListener('click', (event) => {
    if (event.target === $('#cardMergeDialog')) closeCardMergeDialog();
  });
}

function showcaseLayersFor(c, equipment = []) {
  const manifest = characterShowcase.manifest;
  if (!manifest || !c) return {};
  return window.roAssetResolver?.resolvePaperDoll(
    { character: c, equipment },
    manifest,
  ).layers ?? {};
}

function currentShowcaseLayers() {
  return showcaseLayersFor(
    characterShowcase.character,
    characterShowcase.equipment,
  );
}

let pendingJobChangeSound = null;
const observedJobChangeSounds = new Set();
document.addEventListener('ro-job-change-readback', ({detail}) => {
  const receipt = detail?.receipt;
  if (!detail?.freshTransition || receipt?.status !== 'CONFIRMED' || receipt.readback !== true ||
      receipt.currentJob === receipt.resultingJobId || observedJobChangeSounds.has(receipt.commandId)) return;
  observedJobChangeSounds.add(receipt.commandId);
  pendingJobChangeSound = receipt;
});
function playConfirmedJobChangeSound(character, modelReady) {
  const receipt = pendingJobChangeSound;
  if (!receipt || !character) return;
  if (Number(character.charId) !== receipt.charId) { pendingJobChangeSound = null; return; }
  if (!modelReady || Number(character.classId) !== receipt.resultingJobId) return;
  pendingJobChangeSound = null;
  playCombatSound('levelUp', 0, receipt.commandId, 0, 0.65);
}
function preloadShowcaseSource(source) {
  if (!source) return Promise.resolve();
  if (!showcasePreloads.has(source)) {
    showcasePreloads.set(
      source,
      preloadImage(source).catch(error => { showcasePreloads.delete(source); throw error; }),
    );
  }
  return showcasePreloads.get(source);
}

async function preloadCharacterShowcase() {
  if (window.RoAppearanceEnabled) return;
  if (!characterShowcase.manifest) await loadCharacterShowcase({ preload: false });
  const c = characterShowcase.character;
  if (!characterShowcase.manifest || !c) return;
  const body = $('#paperdollBody');
  if (body) window.RoPaperdollFit?.setFallbackBody?.(body, c, noviceFallbackAllowed(c), paperdollAsset);
  const signature = `${c.classId}|${c.sex}|${c.hair}|${JSON.stringify(c.look)}|${characterShowcase.equipment.map((item) => `${item.slot}:${item.itemId}`).join(',')}`;
  const generation = ++characterShowcase.preloadGeneration;
  if (characterShowcase.loadedSignature === signature) {
    characterShowcase.assetsReady = true;
    return;
  }
  if (c.look?.job === 32767) { renderCharacterShowcase(); return; }
  characterShowcase.assetsReady = false;
  $('#paperdollStage')?.classList.add('showcase-fallback');
  const sources = new Set();
  for (const layer of Object.values(currentShowcaseLayers())) {
    for (const actionName of Object.keys(showcaseActionLabels)) {
      const asset = showcaseAsset(layer, actionName);
      for (const source of [asset?.src, asset?.backSrc, asset?.frontSrc])
        if (source) sources.add(source);
    }
  }
  // G8L-203: optional sheets may fail (body+hair required); measure the rig for the integer fit.
  const rig = await window.RoPaperdollFit?.loadRig({ ...characterShowcase.manifest, look: c.look, sources: [...sources], layers: currentShowcaseLayers(),
    actions: Object.keys(showcaseActionLabels), assetFor: showcaseAsset, anchorOffset: layerAnchorOffset, loadImage: preloadShowcaseSource,
    isCurrent: () => generation === characterShowcase.preloadGeneration });
  if (!rig?.ready) return;
  Object.assign(characterShowcase, { fitBounds: rig.fitBounds, loadedSignature: signature, assetsReady: true });
  applyShowcaseFit();
  renderCharacterShowcase();
}

// G8L-203: uniform integer fit of the whole rig inside the existing frame (never resized).
const applyShowcaseFit = () => window.RoPaperdollFit?.applyFit($('#paperdollSprite'), characterShowcase.fitBounds, characterShowcase.manifest);
// Attachment basis. HEAD, HAIR, UPPER_HEADGEAR, MID_HEADGEAR and
// LOWER_HEADGEAR are all ordinary layers of one character rig, so every layer is
// placed by aligning its own per-frame anchor onto the *body's resolved frame
// anchor*. This is a single shared head/neck basis: headgear can never compute
// its own independent transform. When a layer ships fewer frames than the body
// it holds its closest authored frame for the sprite, but the reference anchor
// always comes from the body frame the character is actually rendering, so the
// layer stays welded to the head instead of drifting a frame behind.
function layerAnchorOffset(
  asset,
  reference,
  direction,
  layerFrame,
  referenceFrame = layerFrame,
) {
  const ownFrames = asset?.anchors?.[direction] ?? [];
  const referenceFrames = reference?.anchors?.[direction] ?? [];
  const own = ownFrames.length
    ? ownFrames[layerFrame % ownFrames.length]
    : null;
  const target = referenceFrames.length
    ? referenceFrames[referenceFrame % referenceFrames.length]
    : null;
  return own && target
    ? { x: target.offsetX - own.offsetX, y: target.offsetY - own.offsetY }
    : { x: 0, y: 0 };
}

// The same answer written into the caller's own object: the eye's per-frame layers take this one (nothing built per layer).
function layerAnchorOffsetInto(out, asset, reference, direction, layerFrame, referenceFrame = layerFrame) {
  const ownFrames = asset?.anchors?.[direction];
  const referenceFrames = reference?.anchors?.[direction];
  const own = ownFrames?.length
    ? ownFrames[layerFrame % ownFrames.length]
    : null;
  const target = referenceFrames?.length
    ? referenceFrames[referenceFrame % referenceFrames.length]
    : null;
  if (own && target) { out.x = target.offsetX - own.offsetX; out.y = target.offsetY - own.offsetY; }
  else { out.x = 0; out.y = 0; }
  return out;
}

function paintShowcaseLayer(element, asset, pose, source = asset?.src) {
  if (!element) return false;
  if (!asset || !source) {
    delete element.dataset.showcaseFrame;
    element.style.backgroundImage = '';
    element.style.transform = '';
    return false;
  }
  // Single canonical pose: every body/hair/equipment layer renders the exact
  // frame index and direction the body is rendering. A layer never advances its
  // own animation clock, so it cannot lag or drift a state behind the body; if
  // it has fewer authored frames it holds the closest valid frame instead of
  // cycling independently off the head.
  const count = Math.max(1, Number(asset.frameCounts?.[pose.direction] ?? 1));
  const safeFrame = Math.min(pose.frame, count - 1);
  const anchor = layerAnchorOffset(
    asset,
    pose.bodyAsset,
    pose.direction,
    safeFrame,
    pose.frame,
  );
  const frameKey = `${source}|${pose.direction}|${safeFrame}|${anchor.x}|${anchor.y}`;
  if (element.dataset.showcaseFrame !== frameKey) {
    element.dataset.showcaseFrame = frameKey;
    element.style.backgroundImage = `url("${source}")`;
    element.style.backgroundPosition = `${-safeFrame * 96}px ${-pose.direction * 160}px`;
    element.style.transform = `translate(${anchor.x}px, ${anchor.y}px)`;
  }
  return true;
}

// Authoritative pose state for the paperdoll. Action, direction, frame index
// and the body anchor are resolved exactly once per render, and every layer is
// painted against this single object.
function showcasePose(now = performance.now()) {
  const layers = currentShowcaseLayers();
  const bodyAsset = showcaseAsset(layers.body, characterShowcase.action);
  const direction = characterShowcase.direction;
  const frameCount = Math.max(
    1,
    Number(bodyAsset?.frameCounts?.[direction] ?? 1),
  );
  const frame = ['stand', 'sit'].includes(characterShowcase.action)
    ? 0
    : Math.floor(
        (now - characterShowcase.actionStartedAt) /
          Math.max(25, Number(bodyAsset?.delay ?? 100)),
      ) % frameCount;
  return { action: characterShowcase.action, direction, frame, frameCount, bodyAsset, layers };
}

function renderCharacterShowcase(now = performance.now()) {
  if (globalThis.RoAppearanceEnabled) { // globalThis: this function is sliced into window-less VM contexts by W-LOOK tests
    void globalThis.RoAppearancePaperdoll?.update({look: characterShowcase.character?.look, action: characterShowcase.action, dir: characterShowcase.direction, showEquipment: $('#paperdollEquipmentVisible')?.checked !== false});
    return;
  }
  const stage = $('#paperdollStage');
  const manifest = characterShowcase.manifest;
  const c = characterShowcase.character;
  if (!stage || !manifest || !c) return;
  stage.style.visibility = c.look?.job === 32767 ? 'hidden' : '';
  if (c.look?.job === 32767) return;
  if (!characterShowcase.assetsReady) {
    stage.classList.add('showcase-fallback');
    return;
  }
  const pose = showcasePose(now);
  const { hair, headTop, headMid, headLow, weapon, shield } = pose.layers;
  const bodyReady = paintShowcaseLayer(
    $('#paperdollBodyLayer'),
    pose.bodyAsset,
    pose,
  );
  const hairAsset = showcaseAsset(hair, pose.action);
  paintShowcaseLayer(
    $('#paperdollHairBackLayer'),
    hairAsset,
    pose,
    hairAsset?.backSrc,
  );
  const hairReady = paintShowcaseLayer(
    $('#paperdollHairFrontLayer'),
    hairAsset,
    pose,
    hairAsset?.frontSrc,
  ) || c.look?.hair === 0;
  const headTopAsset = showcaseAsset(headTop, pose.action);
  const headMidAsset = showcaseAsset(headMid, pose.action);
  const headLowAsset = showcaseAsset(headLow, pose.action);
  paintShowcaseLayer(
    $('#paperdollHeadBackLayer'),
    headTopAsset,
    pose,
    headTopAsset?.backSrc,
  );
  paintShowcaseLayer(
    $('#paperdollHeadFrontLayer'),
    headTopAsset,
    pose,
    headTopAsset?.frontSrc,
  );
  paintShowcaseLayer(
    $('#paperdollHeadMidBackLayer'),
    headMidAsset,
    pose,
    headMidAsset?.backSrc,
  );
  paintShowcaseLayer(
    $('#paperdollHeadMidFrontLayer'),
    headMidAsset,
    pose,
    headMidAsset?.frontSrc,
  );
  paintShowcaseLayer(
    $('#paperdollHeadLowBackLayer'),
    headLowAsset,
    pose,
    headLowAsset?.backSrc,
  );
  paintShowcaseLayer(
    $('#paperdollHeadLowFrontLayer'),
    headLowAsset,
    pose,
    headLowAsset?.frontSrc,
  );
  const weaponAsset = showcaseAsset(weapon, pose.action);
  paintShowcaseLayer(
    $('#paperdollWeaponBackLayer'),
    weaponAsset,
    pose,
    weaponAsset?.backSrc,
  );
  paintShowcaseLayer(
    $('#paperdollWeaponFrontLayer'),
    weaponAsset,
    pose,
    weaponAsset?.frontSrc,
  );
  const shieldAsset = showcaseAsset(shield, pose.action);
  paintShowcaseLayer(
    $('#paperdollShieldBackLayer'),
    shieldAsset,
    pose,
    shieldAsset?.backSrc,
  );
  paintShowcaseLayer(
    $('#paperdollShieldFrontLayer'),
    shieldAsset,
    pose,
    shieldAsset?.frontSrc,
  );
  stage.classList.toggle('showcase-fallback', !(bodyReady && hairReady));
  playConfirmedJobChangeSound(c, bodyReady && hairReady);
  const uiSignature = `${c.name}|${characterShowcase.action}|${characterShowcase.direction}`;
  if (characterShowcase.lastUiSignature !== uiSignature) {
    characterShowcase.lastUiSignature = uiSignature;
    stage.setAttribute(
      'aria-label',
      `${c.name}，${showcaseActionLabels[characterShowcase.action]}，${showcaseDirectionLabels[characterShowcase.direction]}。可左右拖曳旋轉角色。`,
    );
    document.querySelectorAll('[data-showcase-action]').forEach((button) => {
      button.classList.toggle(
        'active',
        button.dataset.showcaseAction === characterShowcase.action,
      );
    });
  }
}

function selectShowcaseAction(action, hold = showcaseCycleDuration) {
  if (!showcaseActionLabels[action]) return;
  const now = performance.now();
  characterShowcase.action = action;
  characterShowcase.actionStartedAt = now;
  characterShowcase.nextCycleAt = now + hold;
  renderCharacterShowcase(now);
}

function rotateShowcase(step) {
  const remaining = Math.max(
    0,
    characterShowcase.nextCycleAt - performance.now(),
  );
  characterShowcase.direction =
    (characterShowcase.direction + step + 8) % 8;
  selectShowcaseAction('stand', remaining);
}

async function loadCharacterShowcase({ preload = true } = {}) {
  if (!characterShowcase.loading && !characterShowcase.manifest) {
    characterShowcase.loading = readClassicAsset('/ro/client/showcase/manifest.json')
      .then((manifest) => {
        characterShowcase.manifest = manifest;
        return manifest;
      })
      .catch(() => null)
      .finally(() => { characterShowcase.loading = null; });
  }
  const manifest = characterShowcase.manifest ?? (await characterShowcase.loading);
  if (preload && manifest) await preloadCharacterShowcase();
  return manifest;
}

async function preloadCharacterSelectionFrame(character) {
  if (!characterShowcase.manifest) return false;
  const layers = rankingLayerAsset(
    {
      classId: character.classId,
      appearance: character,
      equipment: character.equipment ?? [],
    },
    'stand',
  );
  if (!layers.body?.src || !layers.hair?.src) return false;
  const sources = new Set();
  for (const asset of Object.values(layers)) {
    for (const source of [asset?.src, asset?.backSrc, asset?.frontSrc])
      if (source) sources.add(source);
  }
  await Promise.all([...sources].map(preloadShowcaseSource));
  return true;
}

function setAuthLoading(visible, message = '登入中，請稍候……') {
  const loading = $('#authLoading');
  if (!loading) return;
  loading.classList.toggle('hidden', !visible);
  loading.setAttribute('aria-busy', String(visible));
  $('#authLoadingMessage').textContent = message;
}

async function prepareCharacterSelectionCore(character, isCurrent = captureClassicAccountScope().isCurrent) {
  characterShowcase.character = character;
  characterShowcase.equipment = character.equipment ?? [];
  if (window.RoAppearanceEnabled) {
    await window.RoAppearanceReady;
    if (!isCurrent()) return;
    window.RoSelectionPaperdoll ??= window.RoAppearanceModule?.mountAppearancePaperdoll({
      lookApi: window.RoAppearanceLookApi,
      stageSelector: '#selectPaperdoll',
      canvasSelector: '#selectAppearance', unavailableMessage: '紙娃娃素材尚未就緒', fine: true, shadow: true,
    });
    await window.RoSelectionPaperdoll?.update({look: character.look, action: 'stand', dir: Number($('#selectPaperdoll').dataset.direction ?? 0)});
    if (window.RoSelectionPaperdoll?.active) return window.RoSelectionPaperdoll.status === 'ready';
  }
  if (!isCurrent()) return;
  const selectPaperdoll = $('#selectPaperdoll');
  selectPaperdoll.replaceChildren();
  selectPaperdoll.style.backgroundImage = '';
  selectPaperdoll.textContent = '紙娃娃素材尚未就緒';
  selectPaperdoll.setAttribute('aria-label', '角色紙娃娃素材尚未就緒');
  return false;
}

function renderCharacterSelectionSummary(character) {
  const value = (input, fallback = '未提供') =>
    input === null || input === undefined || input === ''
      ? fallback
      : Number.isFinite(Number(input))
        ? Number(input).toLocaleString()
        : String(input);
  const baseExp = value(character.baseExp);
  const jobExp = value(character.jobExp);
  $('#selectCharacterExp').textContent = baseExp;
  $('#selectCharacterJobExp').textContent = jobExp;
  $('#selectCharacterJobExpDisplay').textContent = jobExp;
  $('#selectCharacterHp').textContent = `${value(character.hp)} / ${value(character.maxHp)}`;
  $('#selectCharacterSp').textContent = `${value(character.sp)} / ${value(character.maxSp)}`;
  const stats = [
    ['STR', character.str],
    ['AGI', character.agi],
    ['VIT', character.vit],
    ['INT', character.int],
    ['DEX', character.dex],
    ['LUK', character.luk],
  ];
  $('#selectCharacterStats').textContent = stats
    .map(([name, stat]) => `${name} ${value(stat)}`)
    .join('　');
  stats.forEach(([name, stat]) => {
    const key = name[0] + name.slice(1).toLowerCase();
    $(`#selectCharacter${key}`).textContent = value(stat);
  });
  $('#selectCharacterMap').textContent = value(character.map);
  const zeny = value(character.zeny);
  $('#selectCharacterZeny').textContent = zeny;
  $('#selectCharacterZenyDisplay').textContent = zeny;
}

function setupCharacterShowcase() {
  const stage = $('#paperdollStage');
  if (!stage) return;
  new ResizeObserver(() => applyShowcaseFit()).observe($('#paperdollSprite').parentElement);
  stage.addEventListener('pointerdown', (event) => {
    if (event.target.closest('button, input, label')) return;
    characterShowcase.dragging = true;
    characterShowcase.lastPointerX = event.clientX;
    stage.classList.add('dragging');
    stage.setPointerCapture(event.pointerId);
    const remaining = Math.max(
      0,
      characterShowcase.nextCycleAt - performance.now(),
    );
    selectShowcaseAction('stand', remaining);
  });
  stage.addEventListener('pointermove', (event) => {
    if (!characterShowcase.dragging) return;
    const delta = event.clientX - characterShowcase.lastPointerX;
    if (Math.abs(delta) < 18) return;
    rotateShowcase(delta > 0 ? 1 : -1);
    characterShowcase.lastPointerX = event.clientX;
  });
  const stopDragging = () => {
    characterShowcase.dragging = false;
    stage.classList.remove('dragging');
  };
  stage.addEventListener('pointerup', stopDragging);
  stage.addEventListener('pointercancel', stopDragging);
  stage.addEventListener('keydown', (event) => {
    if (!['ArrowLeft', 'ArrowRight'].includes(event.key)) return;
    event.preventDefault();
    rotateShowcase(event.key === 'ArrowRight' ? 1 : -1);
  });
  $('#paperdollRotateLeft')?.addEventListener('click', () =>
    rotateShowcase(-1),
  );
  $('#paperdollRotateRight')?.addEventListener('click', () =>
    rotateShowcase(1),
  );
  document.querySelectorAll('[data-showcase-action]').forEach((button) => {
    button.addEventListener('click', () =>
      selectShowcaseAction(
        button.dataset.showcaseAction,
        showcaseManualPauseDuration,
      ),
    );
  });
  const equipmentVisible = $('#paperdollEquipmentVisible');
  const storedEquipmentVisibility = localStorage.getItem(
    'ro-showcase-equipment-visible',
  );
  equipmentVisible.checked = storedEquipmentVisibility !== '0';
  stage.classList.toggle(
    'hide-showcase-equipment',
    !equipmentVisible.checked,
  );
  equipmentVisible.addEventListener('change', () => {
    stage.classList.toggle(
      'hide-showcase-equipment',
      !equipmentVisible.checked,
    );
    localStorage.setItem(
      'ro-showcase-equipment-visible',
      equipmentVisible.checked ? '1' : '0',
    );
    if (window.RoAppearanceEnabled) renderCharacterShowcase();
  });
  if (window.RoAppearanceEnabled) return; // RAP controller owns the visible-only RAF.
  const cycle = ['stand', 'sit', 'stand', 'walk', 'attack'];
  let cycleIndex = 0;
  const animate = (now) => {
    if (!characterShowcase.dragging && now >= characterShowcase.nextCycleAt) {
      cycleIndex = (cycleIndex + 1) % cycle.length;
      selectShowcaseAction(cycle[cycleIndex], showcaseCycleDuration);
    }
    renderCharacterShowcase(now);
    requestAnimationFrame(animate);
  };
  requestAnimationFrame(animate);
}

function rankingLayerAsset(entry, action) {
  const equipment = entry.equipment ?? [];
  const layers = showcaseLayersFor(
    { ...entry.appearance, classId: entry.classId },
    equipment,
  );
  // G8L-211 R2: 'attack3' (ACT group 88, Legacy ATTACK3) is built only where a katar swings it. The body and what the hands hold move with
  // it, so they must all have it or the hero keeps 'attack'; a head layer without it rides the body's anchors on 'attack' (same head).
  const swing = action === 'attack3' && ['body', 'weapon', 'shield'].every((name) => !layers[name] || layers[name].attack3);
  return Object.fromEntries(
    Object.entries(layers).map(([name, layer]) => [
      name,
      showcaseAsset(layer, action === 'attack3' && !(swing && layer?.attack3) ? 'attack' : action, equipment),
    ]),
  );
}

function paintRankingLayer(
  element,
  asset,
  direction,
  frame,
  source = asset?.src,
  anchorReference = null,
) {
  if (!element || !source) {
    if (element) {
      element.style.backgroundImage = '';
      element.style.transform = '';
    }
    return false;
  }
  const count = Math.max(1, Number(asset.frameCounts?.[direction] ?? 1));
  const safeFrame = Math.min(count - 1, Math.max(0, frame % count));
  element.style.backgroundImage = `url("${source}")`;
  element.style.backgroundPosition = `${-safeFrame * 96}px ${-direction * 160}px`;
  const anchor = layerAnchorOffset(
    asset,
    anchorReference,
    direction,
    safeFrame,
    frame,
  );
  element.style.transform = `translate(${anchor.x}px, ${anchor.y}px)`;
  return true;
}

// Ranking cards draw Native look through the same A0 paperdoll as character select; the showcase layers below are
// only the fallback when A0 has no body for the job (e.g. 轉生/三轉 not yet packed) or A0 is not deployed.
function useRankingLegacyLayers(card) {
  card.rankingPaperdoll?.destroy();
  card.rankingPaperdoll = null;
  card.dataset.rankingMode = 'legacy';
  card.querySelector('.ranking-appearance-canvas')?.setAttribute('hidden', '');
  card.querySelectorAll('.ranking-character-layer').forEach((layer) => { layer.style.display = ''; });
}

function attachRankingPaperdoll(card, entry) {
  if (!window.RoAppearanceEnabled || !entry.appearance?.look) return;
  card.dataset.rankingMode = 'appearance';
  window.RoAppearanceReady.then(() => {
    if (!card.isConnected) return;
    const paperdoll = window.RoAppearanceModule?.mountAppearancePaperdoll({
      lookApi: window.RoAppearanceLookApi,
      stage: card.querySelector('.ranking-character-viewport'),
      canvasSelector: '.ranking-appearance-canvas',
      shadow: true,
    });
    if (!paperdoll) return useRankingLegacyLayers(card), paintRankingCharacter(card, entry, 'stand', performance.now());
    card.rankingPaperdoll = paperdoll;
    paintRankingCharacter(card, entry, card.dataset.action || 'stand', performance.now());
  }, () => {});
}

function paintRankingCharacter(card, entry, action, now) {
  const direction = Number(card.dataset.direction ?? 0);
  if (card.dataset.rankingMode === 'appearance') {
    const paperdoll = card.rankingPaperdoll;
    // status flips to unavailable while assets stream in (also on later visibility/resize reloads of an already
    // drawn card); only the status after the first update() has loaded everything decides the body fallback.
    const firstLoad = Boolean(paperdoll) && !card.rankingLoadChecked;
    if (paperdoll) card.rankingLoadChecked = true;
    paperdoll?.update({ look: entry.appearance.look, action, dir: direction }).then(() => {
      if (!firstLoad || paperdoll.status !== 'unavailable' || card.rankingPaperdoll !== paperdoll) return;
      useRankingLegacyLayers(card);
      paintRankingCharacter(card, entry, card.dataset.action || 'stand', performance.now());
    });
    card.dataset.action = action;
    return;
  }
  const layers = rankingLayerAsset(entry, action);
  const frame = ['stand', 'sit'].includes(action)
    ? 0
    : Math.floor(now / Math.max(25, Number(layers.body?.delay ?? 100)));
  const bodyReady = paintRankingLayer(
    card.querySelector('.ranking-body-layer'),
    layers.body,
    direction,
    frame,
  );
  paintRankingLayer(
    card.querySelector('.ranking-weapon-back-layer'),
    layers.weapon,
    direction,
    frame,
    layers.weapon?.backSrc,
    layers.body,
  );
  paintRankingLayer(
    card.querySelector('.ranking-head-back-layer'),
    layers.headTop,
    direction,
    frame,
    layers.headTop?.backSrc,
    layers.body,
  );
  paintRankingLayer(
    card.querySelector('.ranking-head-low-back-layer'),
    layers.headLow,
    direction,
    frame,
    layers.headLow?.backSrc,
    layers.body,
  );
  paintRankingLayer(
    card.querySelector('.ranking-head-mid-back-layer'),
    layers.headMid,
    direction,
    frame,
    layers.headMid?.backSrc,
    layers.body,
  );
  paintRankingLayer(
    card.querySelector('.ranking-hair-back-layer'),
    layers.hair,
    direction,
    frame,
    layers.hair?.backSrc,
    layers.body,
  );
  const hairReady = paintRankingLayer(
    card.querySelector('.ranking-hair-front-layer'),
    layers.hair,
    direction,
    frame,
    layers.hair?.frontSrc ?? layers.hair?.src,
    layers.body,
  );
  paintRankingLayer(
    card.querySelector('.ranking-weapon-front-layer'),
    layers.weapon,
    direction,
    frame,
    layers.weapon?.frontSrc ?? layers.weapon?.src,
    layers.body,
  );
  paintRankingLayer(
    card.querySelector('.ranking-head-front-layer'),
    layers.headTop,
    direction,
    frame,
    layers.headTop?.frontSrc ?? layers.headTop?.src,
    layers.body,
  );
  paintRankingLayer(
    card.querySelector('.ranking-head-low-front-layer'),
    layers.headLow,
    direction,
    frame,
    layers.headLow?.frontSrc ?? layers.headLow?.src,
    layers.body,
  );
  paintRankingLayer(
    card.querySelector('.ranking-head-mid-front-layer'),
    layers.headMid,
    direction,
    frame,
    layers.headMid?.frontSrc ?? layers.headMid?.src,
    layers.body,
  );
  card.classList.toggle(
    'ranking-appearance-unavailable',
    !(bodyReady && hairReady),
  );
  card.dataset.action = action;
}

function rotateRankingCard(card, entry, step) {
  const direction = (Number(card.dataset.direction ?? 0) + step + 8) % 8;
  card.dataset.direction = String(direction);
  const viewport = card.querySelector('.ranking-character-viewport');
  if (viewport)
    viewport.setAttribute(
      'aria-label',
      `${entry.name}的角色外觀，${showcaseDirectionLabels[direction]}，可左右拖曳旋轉`,
    );
  paintRankingCharacter(
    card,
    entry,
    card.dataset.action || 'stand',
    performance.now(),
  );
}

function setupRankingCardRotation(viewport, card, entry) {
  let gesture = null;
  viewport.tabIndex = 0;
  viewport.title = '左右拖曳旋轉，共八個方向';
  viewport.addEventListener('pointerdown', (event) => {
    gesture = { pointerId: event.pointerId, x: event.clientX };
    viewport.classList.add('dragging');
    try {
      viewport.setPointerCapture(event.pointerId);
    } catch {}
  });
  viewport.addEventListener('pointermove', (event) => {
    if (!gesture || gesture.pointerId !== event.pointerId) return;
    const delta = event.clientX - gesture.x;
    if (Math.abs(delta) < 18) return;
    event.preventDefault();
    rotateRankingCard(card, entry, delta > 0 ? 1 : -1);
    gesture.x = event.clientX;
  });
  const stopRotation = () => {
    gesture = null;
    viewport.classList.remove('dragging');
  };
  viewport.addEventListener('pointerup', stopRotation);
  viewport.addEventListener('pointercancel', stopRotation);
  viewport.addEventListener('keydown', (event) => {
    if (!['ArrowLeft', 'ArrowRight'].includes(event.key)) return;
    event.preventDefault();
    rotateRankingCard(card, entry, event.key === 'ArrowRight' ? 1 : -1);
  });
}

function rankingCard(entry) {
  const card = document.createElement('article');
  card.className = `ranking-card rank-${entry.rank}${entry.rank <= 3 ? ' animated' : ' compact'}`;
  card.dataset.rank = String(entry.rank);
  card.dataset.direction = String(
    entry.rank === 2 ? 1 : entry.rank === 3 ? 7 : 0,
  );
  const medal = document.createElement('b');
  medal.className = 'ranking-medal';
  medal.textContent = `第 ${entry.rank} 名`;
  const viewport = document.createElement('div');
  viewport.className = 'ranking-character-viewport';
  viewport.setAttribute(
    'aria-label',
    `${entry.name}的角色外觀，${showcaseDirectionLabels[Number(card.dataset.direction)]}，可左右拖曳旋轉`,
  );
  const sprite = document.createElement('div');
  sprite.className = 'ranking-character-sprite';
  const headBack = document.createElement('span');
  headBack.className =
    'ranking-character-layer ranking-head-back-layer';
  const headLowBack = document.createElement('span');
  headLowBack.className =
    'ranking-character-layer ranking-head-low-back-layer';
  const headMidBack = document.createElement('span');
  headMidBack.className =
    'ranking-character-layer ranking-head-mid-back-layer';
  const weaponBack = document.createElement('span');
  weaponBack.className =
    'ranking-character-layer ranking-weapon-back-layer';
  const hairBack = document.createElement('span');
  hairBack.className =
    'ranking-character-layer ranking-hair-back-layer';
  const body = document.createElement('span');
  body.className = 'ranking-character-layer ranking-body-layer';
  const hairFront = document.createElement('span');
  hairFront.className =
    'ranking-character-layer ranking-hair-front-layer';
  const unavailable = document.createElement('span');
  unavailable.className = 'ranking-character-unavailable';
  unavailable.textContent = '職業外觀製作中';
  const weaponFront = document.createElement('span');
  weaponFront.className =
    'ranking-character-layer ranking-weapon-front-layer';
  const headFront = document.createElement('span');
  headFront.className =
    'ranking-character-layer ranking-head-front-layer';
  const headLowFront = document.createElement('span');
  headLowFront.className =
    'ranking-character-layer ranking-head-low-front-layer';
  const headMidFront = document.createElement('span');
  headMidFront.className =
    'ranking-character-layer ranking-head-mid-front-layer';
  sprite.append(
    headBack,
    headMidBack,
    headLowBack,
    weaponBack,
    hairBack,
    body,
    weaponFront,
    hairFront,
    headLowFront,
    headMidFront,
    headFront,
  );
  viewport.append(sprite, unavailable);
  if (petsEnabled && entry.rank <= 3 && window.PetShowcaseMode) {
    const petShowcase = document.createElement('span');
    petShowcase.className = 'ranking-pet-showcase';
    petShowcase.setAttribute('aria-hidden', 'true');
    const showcase = window.PetShowcaseMode.createCharacterShowcase({
      characterAppearance: entry.appearance ?? null,
      equipmentAppearance: entry.equipmentAppearance ?? null,
      pet: entry.pet ?? null,
      title: entry.title ?? null,
      seasonInfo: entry.seasonInfo ?? null,
    });
    window.PetShowcaseMode.render(petShowcase, showcase);
    viewport.append(petShowcase);
  }
  const name = document.createElement('strong');
  name.textContent = entry.name;
  const levels = document.createElement('small');
  levels.textContent = `${jobNames[entry.classId] ?? `職業 ${entry.classId}`}　Base ${entry.baseLevel} / Job ${entry.jobLevel}`;
  card.append(medal, viewport, name, levels);
  setupRankingCardRotation(viewport, card, entry);
  attachRankingPaperdoll(card, entry);
  paintRankingCharacter(card, entry, 'stand', 0);
  return card;
}

function renderRanking() {
  const podium = $('#rankingPodium');
  const rows = $('#rankingRows');
  [...podium.children].forEach((card) => card.rankingPaperdoll?.destroy());
  podium.replaceChildren(...rankingState.entries.slice(0, 10).map(rankingCard));
  rows.replaceChildren();
  for (const entry of rankingState.entries.slice(10)) {
    const row = document.createElement('tr');
    for (const value of [
      entry.rank,
      entry.name,
      jobNames[entry.classId] ?? `職業 ${entry.classId}`,
      `Lv. ${entry.baseLevel}`,
      `Lv. ${entry.jobLevel}`,
    ]) {
      const cell = document.createElement('td');
      cell.textContent = String(value);
      row.append(cell);
    }
    rows.append(row);
  }
  if (!rankingState.entries.length) {
    const empty = document.createElement('p');
    empty.className = 'ranking-empty';
    empty.textContent = '這個職業目前還沒有上榜角色。';
    podium.append(empty);
  }
  if (rankingState.entries.length <= 10) {
    const row = document.createElement('tr');
    const cell = document.createElement('td');
    cell.colSpan = 5;
    cell.textContent = rankingState.entries.length ? `共 ${rankingState.entries.length} 名，皆已顯示於前十名展示區` : '目前沒有上榜角色';
    row.append(cell);
    rows.append(row);
  }
  const updatedAt = new Date(rankingState.generatedAt);
  $('#rankingUpdated').textContent = Number.isFinite(updatedAt.getTime()) ? `榜單更新（台灣時間）${formatLogTime(updatedAt.toISOString())}` : '尚未載入';
  $('#rankingStatus').textContent = `共 ${rankingState.entries.length} 名，資料快取60秒`;
}

async function loadRanking() {
  const requestId = rankingState.requestId = (rankingState.requestId ?? 0) + 1;
  const classId = Number($('#rankingJob').value), scope = captureClassicAccountScope();
  const current = () => scope.isCurrent() && rankingState.requestId === requestId && Number($('#rankingJob').value) === classId;
  rankingState.loading = true;
  $('#rankingRefresh').disabled = true;
  $('#rankingStatus').textContent = '正在讀取排行榜';
  try {
    await loadCharacterShowcase();
    if (!current()) return;
    const query = new URLSearchParams({ classId: String(classId) });
    const data = await api(`/api/rankings?${query}`, {isCurrent: current});
    if (!current()) return;
    rankingState.classId = classId;
    rankingState.loaded = true;
    rankingState.entries = data.ranking.entries;
    rankingState.generatedAt = data.ranking.generatedAt;
    renderRanking();
  } catch (error) {
    if (current()) $('#rankingStatus').textContent = error.message;
  } finally {
    if (current()) {
      rankingState.loading = false;
      $('#rankingRefresh').disabled = false;
    }
  }
}

function setupRankings() {
  const select = $('#rankingJob');
  for (const classId of rankingJobIds) {
    const option = document.createElement('option');
    option.value = String(classId);
    option.textContent = jobNames[classId];
    select.append(option);
  }
  select.addEventListener('change', () => void loadRanking());
  $('#rankingRefresh').addEventListener('click', () => void loadRanking());
  const actionTimeline = [
    ['stand', 6000],
    ['walk', 3500],
    ['stand', 4500],
    ['sit', 2500],
    ['stand', 4500],
    ['attack', 1200],
  ];
  const actionCycle = actionTimeline.reduce(
    (total, [, duration]) => total + duration,
    0,
  );
  const actionAt = (now, rank) => {
    let elapsed = (now + (rank - 1) * 900) % actionCycle;
    for (const [action, duration] of actionTimeline) {
      if (elapsed < duration) return action;
      elapsed -= duration;
    }
    return 'stand';
  };
  const animate = (now) => {
    if ($('#rankings').classList.contains('active')) {
      document.querySelectorAll('.ranking-card.animated').forEach((card) => {
        const entry = rankingState.entries[Number(card.dataset.rank) - 1];
        if (!entry) return;
        const action = actionAt(now, entry.rank);
        paintRankingCharacter(card, entry, action, now);
      });
    }
    requestAnimationFrame(animate);
  };
  requestAnimationFrame(animate);
}
// Native uptime is authoritative; only legacy sessions use start/end wall time. Neither yet (no farm frame since entering): a dash, not 00:00:00.
const duration = (s, end, upMs) => {
  if (!s && !Number.isFinite(upMs)) return '—';
  const n = Math.max(0, Math.floor((Number.isFinite(upMs) ? upMs : (end || Date.now()) - s) / 1000));
  return [Math.floor(n / 3600), Math.floor((n % 3600) / 60), n % 60]
    .map((v) => String(v).padStart(2, '0'))
    .join(':');
};
const pct = (v, m) => `${m > 0 ? Math.min(100, (v / m) * 100) : 0}%`;
const statCost = (value) =>
  value < 100
    ? 2 + Math.floor((value - 1) / 10)
    : 16 + 4 * Math.floor((value - 100) / 5);

// 畫面增強／擋風玻璃 (12/16): the choices, the glass greyed out while 畫面增強 is 關, and one line of where 標準 is now (the stage's level, read here:
// the settings page opening and the stage stepping down, no timer).
function syncGfxControls() {
  const mode = gfxSetting(audioPrefs.gfxEnhance), glass = glassSetting(audioPrefs.glassStrength);
  if (mode !== gfxShown) { if (gfxShown !== null) gfxStepped = false; gfxShown = mode; }
  document.querySelectorAll('input[name="gfxEnhance"]').forEach((input) => { input.checked = input.value === mode; });
  document.querySelectorAll('input[name="glassStrength"]').forEach((input) => { input.checked = input.value === glass; });
  if ($('#glassStrengthMode')) $('#glassStrengthMode').disabled = mode === 'off';
  if ($('#gfxEnhanceStatus')) $('#gfxEnhanceStatus').textContent = gfxStepped ? '手機較吃力，已自動切到省電' : `目前：${GFX_LABEL[mode]}`;
}
function syncAudioControls() {
  window.dispatchEvent(new CustomEvent('ro-audio-change'));
  for (const id of ['authMusicVolume', 'musicVolume'])
    if ($(`#${id}`)) $(`#${id}`).value = audioPrefs.musicVolume;
  for (const id of ['authMusicValue', 'musicValue'])
    if ($(`#${id}`)) $(`#${id}`).textContent = `${audioPrefs.musicVolume}%`;
  $('#soundVolume').value = audioPrefs.soundVolume;
  $('#soundValue').textContent = `${audioPrefs.soundVolume}%`;
  if ($('#authMusicToggle')) $('#authMusicToggle').checked = audioPrefs.musicEnabled;
  $('#musicToggle').checked = audioPrefs.musicEnabled;
  $('#soundToggle').checked = audioPrefs.soundEnabled;
  $('#damageFloatToggle').checked = audioPrefs.damageFloatsEnabled;
  syncGfxControls();
  $('#damageFloatScale').value = audioPrefs.damageFloatScale;
  $('#damageFloatOpacity').value = audioPrefs.damageFloatOpacity;
  $('#damageFloatWeight').value = String(audioPrefs.damageFloatWeight);
  $('#damageFloatFont').value = audioPrefs.damageFloatFont;
  $('#damageFloatPositionX').value = audioPrefs.damageFloatPositionX;
  $('#damageFloatPositionY').value = audioPrefs.damageFloatPositionY;
  $('#damageFloatArc').value = audioPrefs.damageFloatArc;
  const damageSize = (28 * audioPrefs.damageFloatScale) / 100;
  $('#damageFloatScaleValue').textContent = `${audioPrefs.damageFloatScale}%`;
  $('#damageFloatOpacityValue').textContent =
    `${audioPrefs.damageFloatOpacity}%`;
  $('#damageFloatPositionXValue').textContent =
    `${audioPrefs.damageFloatPositionX}%`;
  $('#damageFloatPositionYValue').textContent =
    `${audioPrefs.damageFloatPositionY}%`;
  $('#damageFloatArcValue').textContent = `${audioPrefs.damageFloatArc}%`;
  $('#damagePreviewResizeHandle').setAttribute(
    'aria-valuenow',
    String(audioPrefs.damageFloatScale),
  );
  for (const node of [$('#damageFloatLayer'), $('#damageFloatPreview')]) {
    node.style.setProperty('--damage-float-size', `${damageSize}px`);
    node.style.setProperty(
      '--damage-float-opacity',
      String(audioPrefs.damageFloatOpacity / 100),
    );
    node.style.setProperty(
      '--damage-float-weight',
      audioPrefs.damageFloatWeight,
    );
    node.style.setProperty(
      '--damage-float-family',
      damageFloatFontFamilies[audioPrefs.damageFloatFont] ??
        damageFloatFontFamilies.classic,
    );
  }
  requestAnimationFrame(layoutDamageFloatPreview);
  const bgm = $('#bgm');
  // RBL BGM.js:142,180 sets audio.volume to the preference as it is (Preferences/Audio.js:21: 0.5); only our master slider scales it.
  bgm.volume = Math.max(0, Math.min(1, audioPrefs.musicVolume / 100 * masterGain()));
  bgm.muted = !(audioPrefs.musicEnabled && !audioPrefs.muted) || serviceMusicActive;
  if (musicAudible() !== (currentMusic !== null)) setMusicContext(musicContext); // bgm-loop: unmuting loads the map's track, muting lets it go
  for (const session of travelCueSessions.values()) session.updateVolume?.();
  const audioToggle = $('#quickAudio');
  if (audioToggle) {
    const muted = Boolean(audioPrefs.muted);
    audioToggle.dataset.audioState = muted ? 'muted' : 'on';
    audioToggle.setAttribute('aria-pressed', String(muted));
    audioToggle.setAttribute(
      'aria-label',
      muted ? '音效已靜音，點擊恢復' : '音效開啟，點擊靜音',
    );
    audioToggle.title = muted ? '音效已靜音' : '音效開啟';
  }
  const authAudio = $('#authAudio');
  if (authAudio) {
    const audible = Boolean(audioPrefs.musicEnabled && !audioPrefs.muted);
    authAudio.dataset.audioState = audible ? 'on' : 'muted';
    authAudio.setAttribute('aria-pressed', String(!audible));
    authAudio.setAttribute(
      'aria-label',
      audible ? '背景音樂開啟，點擊靜音' : '背景音樂已靜音，點擊播放',
    );
    authAudio.title = audible ? '背景音樂開啟' : '背景音樂已靜音';
  }
}

function layoutDamageFloatPreview() {
  const preview = $('#damageFloatPreview');
  if (!preview) return;
  // The numeric view module loads after the page; a settings tab opened before it re-lays out once it arrives.
  if (!combatCueSinks?.preview) return void combatCuesStarted?.then(() => combatCueSinks?.preview && layoutDamageFloatPreview());
  const { motion, pose, mount, frames } = combatCueSinks.preview,
    width = preview.clientWidth,
    height = preview.clientHeight,
    guide = (time) => {
      const { left, top } = pose(motion({ type: 'damage' }, time), { width, height, prefs: audioPrefs });
      return [left, top];
    },
    positions = { start: guide(0), apex: guide(500), end: guide(1500) };
  for (const [name, position] of Object.entries(positions)) {
    const marker = preview.querySelector(`[data-preview-marker="${name}"]`);
    marker.style.left = `${position[0]}px`;
    marker.style.top = `${position[1]}px`;
  }
  const path = $('#damagePreviewPathLine'),
    pathCanvas = path.closest('svg');
  pathCanvas.setAttribute('viewBox', `0 0 ${width} ${height}`);
  path.setAttribute(
    'points',
    `${positions.start.join(',')} ${positions.apex.join(',')} ${positions.end.join(',')}`,
  );
  const reference = preview.querySelector('.damage-preview-reference');
  // Grey reference = a 13 px digit at its starting RBL size 4 (Damage.js:588), relative to the 500% default, centered like the number.
  reference.style.fontSize = `${(13 * 4 * audioPrefs.damageFloatScale) / 500}px`;
  reference.style.transform = 'translate(-50%, -50%)';
  reference.style.left = `${positions.start[0]}px`;
  reference.style.top = `${positions.start[1]}px`;
  const handle = $('#damagePreviewResizeHandle'),
    previewRect = preview.getBoundingClientRect(),
    referenceRect = reference.getBoundingClientRect();
  handle.style.left = `${Math.min(width - 16, referenceRect.right - previewRect.left + 9)}px`;
  handle.style.top = `${Math.min(height - 16, referenceRect.bottom - previewRect.top + 9)}px`;
  // One number at a time, each drawn by the live view's own glyphs and pose.
  const samples = [...preview.querySelectorAll('.damage-preview')].map((node) => {
    const type = node.classList.contains('critical') ? 'critical' : node.classList.contains('total') ? 'combo' : 'damage';
    return { node, effect: { type, final: true, text: node.dataset.damageText ?? (node.dataset.damageText = node.textContent.trim()) } };
  });
  const cycle = samples.reduce((sum, { effect }) => sum + motion(effect, 0).duration, 0);
  let start = 0;
  for (const { node, effect } of samples) {
    node.classList.add('has-official-digits'); // retires the sample's CSS-drawn critical star
    if (!damagePreviewBackgrounds.has(node))
      damagePreviewBackgrounds.set(node, mount(document, node, effect, () => requestAnimationFrame(layoutDamageFloatPreview)));
    const background = damagePreviewBackgrounds.get(node),
      { numbers, backdrop } = frames(node, effect, { width, height, prefs: audioPrefs, start, cycle, background });
    for (const animation of [node, background?.image].flatMap((target) => target?.getAnimations() ?? [])) animation.cancel();
    node.style.animation = 'none';
    node.style.left = `${width * audioPrefs.damageFloatPositionX / 100}px`;
    node.style.top = `${height * audioPrefs.damageFloatPositionY / 100}px`;
    node.animate(numbers, { duration: cycle, iterations: Infinity });
    background?.image.animate(backdrop, { duration: cycle, iterations: Infinity });
    start += motion(effect, 0).duration;
  }
}
const damagePreviewBackgrounds = new Map();
// The settings tab starts hidden with no layout to measure: it is laid out again the moment it gets a size.
new ResizeObserver(() => layoutDamageFloatPreview()).observe($('#damageFloatPreview'));
let damagePreviewGesture = null;
function clampDamagePreviewValue(value, minimum, maximum) {
  return Math.min(maximum, Math.max(minimum, value));
}
function updateDamagePreviewGesture(event) {
  const preview = $('#damageFloatPreview'),
    gesture = damagePreviewGesture;
  if (!gesture || gesture.pointerId !== event.pointerId) return;
  if (gesture.mode === 'position') {
    const rect = preview.getBoundingClientRect();
    setAudio({
      damageFloatPositionX: Math.round(
        clampDamagePreviewValue(((event.clientX - rect.left) / rect.width) * 100, 0, 100),
      ),
      damageFloatPositionY: Math.round(
        clampDamagePreviewValue(((event.clientY - rect.top) / rect.height) * 100, 0, 100),
      ),
    });
    return;
  }
  const distance =
      ((event.clientX - gesture.startX) + (event.clientY - gesture.startY)) / 2,
    scale = Math.round(
      clampDamagePreviewValue(gesture.startScale + distance * (100 / 28), 10, 1000) /
        10,
    ) * 10;
  setAudio({ damageFloatScale: scale });
}
function stopDamagePreviewGesture(event) {
  if (!damagePreviewGesture || damagePreviewGesture.pointerId !== event.pointerId)
    return;
  damagePreviewGesture = null;
  $('#damageFloatPreview').classList.remove('is-direct-editing');
}
$('#damageFloatPreview').addEventListener('pointerdown', (event) => {
  const position = event.target.closest('.damage-preview-reference'),
    resize = event.target.closest('#damagePreviewResizeHandle');
  if (!position && !resize) return;
  event.preventDefault();
  const preview = $('#damageFloatPreview');
  damagePreviewGesture = {
    pointerId: event.pointerId,
    mode: resize ? 'size' : 'position',
    startX: event.clientX,
    startY: event.clientY,
    startScale: audioPrefs.damageFloatScale,
  };
  preview.classList.add('is-direct-editing');
  preview.setPointerCapture(event.pointerId);
  updateDamagePreviewGesture(event);
});
$('#damageFloatPreview').addEventListener('pointermove', updateDamagePreviewGesture);
for (const type of ['pointerup', 'pointercancel'])
  $('#damageFloatPreview').addEventListener(type, stopDamagePreviewGesture);
$('#damagePreviewPositionHandle').addEventListener('keydown', (event) => {
  const patch = {};
  if (event.key === 'ArrowLeft') patch.damageFloatPositionX = audioPrefs.damageFloatPositionX - 1;
  else if (event.key === 'ArrowRight')
    patch.damageFloatPositionX = audioPrefs.damageFloatPositionX + 1;
  else if (event.key === 'ArrowUp')
    patch.damageFloatPositionY = audioPrefs.damageFloatPositionY - 1;
  else if (event.key === 'ArrowDown')
    patch.damageFloatPositionY = audioPrefs.damageFloatPositionY + 1;
  else return;
  event.preventDefault();
  for (const key of Object.keys(patch))
    patch[key] = clampDamagePreviewValue(patch[key], 0, 100);
  setAudio(patch);
});
$('#damagePreviewResizeHandle').addEventListener('keydown', (event) => {
  if (!['ArrowDown', 'ArrowLeft', 'ArrowRight', 'ArrowUp'].includes(event.key))
    return;
  event.preventDefault();
  const direction = ['ArrowDown', 'ArrowLeft'].includes(event.key) ? -1 : 1;
  setAudio({
    damageFloatScale: clampDamagePreviewValue(
      audioPrefs.damageFloatScale + direction * 10,
      10,
      1000,
    ),
  });
});
function prepareCombatAudio(key) {
  const source = combatSounds[key];
  if (!source) return Promise.resolve();
  if (!combatAudioAssetLoads.has(source)) {
    const loading = readClassicAsset(source, { cache: 'default', decode: 'blob' })
      .then(blob => ({blob, url: null}))
      .catch(error => { combatAudioAssetLoads.delete(source); throw error; });
    combatAudioAssetLoads.set(source, loading);
  }
  return combatAudioAssetLoads.get(source).then(async asset => {
    const context = combatAudioContext;
    if (context && !combatAudioBuffers.has(key)) {
      if (!combatAudioBufferLoads.has(key)) {
        const loading = asset.blob.arrayBuffer().then(bytes => context.decodeAudioData(bytes))
          .then(buffer => combatAudioBuffers.set(key, buffer))
          .catch(error => console.warn('戰鬥音效解碼失敗，改用媒體播放', error))
          .finally(() => combatAudioBufferLoads.delete(key));
        combatAudioBufferLoads.set(key, loading);
      }
      await combatAudioBufferLoads.get(key);
    }
    return asset;
  });
}
function mediaCombatAudio(key, asset, index) {
  const audio = combatAudio[key]?.[index];
  if (!audio || !asset) return null;
  asset.url ||= URL.createObjectURL(asset.blob);
  if (audio.src !== asset.url) audio.src = asset.url;
  return audio;
}
// G8L-211 開眼換原版 BGM. iOS Safari lets code play an <audio> only after that very element has played inside a gesture, and Legacy's BGM element
// (Audio/BGM.js:24) is made by a module the open click has not loaded yet. So the element is made here, in the click (or the first gesture after a stored
// open), played once on a silent clip, and handed to the stage (music.audio); the stage never touches it before it has taken it.
let odinMusicAudio = null, odinMusicSilence = null, odinMusicPrimed = false, odinMusicTaken = false;
function primeOdinMusic() {
  if (odinMusicPrimed || odinMusicTaken) return;
  const audio = odinMusicAudio ??= new Audio();
  if (!odinMusicSilence) {
    const wav = new Uint8Array(44 + 800).fill(0x80), view = new DataView(wav.buffer); // 800 samples of 8 kHz mono 8-bit silence
    const tag = (at, text) => { for (let i = 0; i < text.length; i++) wav[at + i] = text.charCodeAt(i); };
    tag(0, 'RIFF'); view.setUint32(4, 36 + 800, true); tag(8, 'WAVEfmt '); view.setUint32(16, 16, true); view.setUint16(20, 1, true); view.setUint16(22, 1, true);
    view.setUint32(24, 8000, true); view.setUint32(28, 8000, true); view.setUint16(32, 1, true); view.setUint16(34, 8, true); tag(36, 'data'); view.setUint32(40, 800, true);
    odinMusicSilence = URL.createObjectURL(new Blob([wav], { type: 'audio/wav' })); // CSP media-src allows blob:, not data:
  }
  audio.src = odinMusicSilence;
  audio.play().then(() => { odinMusicPrimed = true; if (audio.src === odinMusicSilence) audio.pause(); }, () => {}); // refused: the next gesture asks again
}
// G8L-211 L4: the one AudioContext of the page; the eye's Legacy SoundManager plays through it too (odin-rbl-stage.mjs shareAudioContext).
// 12/06 錄影聲音: every sound of it (ours, combat-audio.mjs, Legacy's SoundManager.js:164 — each connects to `destination`) meets in one gain of 1 on the
// way to the speakers, so the eye's video can take a copy of exactly what is heard (pageAudioCopy); the speakers hear what they did before.
function pageAudioContext() {
  const AudioContextClass = window.AudioContext || window.webkitAudioContext;
  if (AudioContextClass && !combatAudioContext) {
    combatAudioContext = new AudioContextClass();
    const heard = combatAudioContext.createGain();
    heard.connect(combatAudioContext.destination);
    Object.defineProperty(combatAudioContext, 'destination', { value: heard });
  }
  return combatAudioContext;
}
// 12/06 錄影聲音 (odin-fullscreen.mjs sound): a copy of what is heard, for one clip; close() lets it go. The music elements (the eye's Legacy BGM, the lobby's
// #bgm; same origin, CSP media-src 'self') that are playing join the context at a clip (createMediaElementSource, for good: a second call throws, caught) and go on
// to the speakers through it at their own volume and mute. Asked inside the 錄影 tap: a context iOS has suspended is resumed there. null: no Web Audio.
function pageAudioCopy() {
  const context = pageAudioContext();
  if (!context?.createMediaStreamDestination) return null;
  if (context.state !== 'running') void context.resume().catch(() => {});
  for (const element of [odinMusicAudio, $('#bgm')]) {
    try { if (element && !element.paused) context.createMediaElementSource(element).connect(context.destination); } catch {}
  }
  const copy = context.createMediaStreamDestination();
  context.destination.connect(copy);
  return { stream: copy.stream, close: () => context.destination.disconnect(copy) };
}
function unlockAudio(fromUserGesture = false) {
  if (!worldMapTravelPresentation?.isTransitionActive() &&
      currentMusic !== null && !odinRblStage?.lobbyHeld()) // bgm-loop: no track (muted) is nothing to play
    $('#bgm')
      .play()
      .catch(() => {});
  if (!fromUserGesture) return;
  primeOdinMusic();
  odinRblStage?.resumeMusic();
  const context = pageAudioContext();
  if (context && context.state !== 'running')
    void context.resume().catch(() => {});
}
// G8L-211: BGM follows the pushed map only (not the availability snapshot cached when the world map was opened).
function musicMapContext() {
  return lastState?.derived?.map;
}
// An error, or an early 'ended', waits a minute and goes on with the same track from where it stopped (the list does not move on): the same src is loaded
// again and the position put back (BGM.js:136-144 restores cache.currentTime the same way), so the browser asks from there (Range), not the whole file.
// A second failure lets the file go and the music rests until the next map: no gesture, push or unmute asks for it again.
function musicFailed() {
  if (musicRetryTimer) return; // a retry is already waiting (an error and an early 'ended' of one load are one failure)
  const bgm = $('#bgm');
  if (musicFailures >= MUSIC_RETRY_MS.length) {
    musicResting = true; currentMusic = null;
    bgm.pause(); bgm.removeAttribute('src'); bgm.load();
    return;
  }
  const at = bgm.currentTime, delay = MUSIC_RETRY_MS[musicFailures++];
  musicRetryTimer = setTimeout(() => { // a new map clears it (setMusicContext)
    musicRetryTimer = 0;
    bgm.load(); // muted meanwhile: #bgm has no src, nothing is asked
    bgm.currentTime = at;
    unlockAudio();
  }, delay);
}
function setMusicContext(context) {
  if (worldMapTravelPresentation?.isTransitionActive()) return;
  if (typeof context !== 'string' || !context) return; // no map is known yet
  if (context !== musicContext) { musicContext = context; musicFailures = 0; musicResting = false; clearTimeout(musicRetryTimer); musicRetryTimer = 0; }
  const bgm = $('#bgm'), playlist = userMapPlaylist(context);
  const key = playlist && `${lastState?.character?.charId ?? gameEntryBootstrap?.character?.charId}:${context}:${musicImmersive}`;
  if (key !== musicPlaylistKey) { musicPlaylistKey = key; musicPlaylistIndex = 0; }
  bgm.loop = !playlist;
  bgm.onerror = () => musicFailed();
  bgm.onended = playlist && (() => {
    if (musicPlaylistKey !== key) return;
    if (bgm.currentTime < MUSIC_REAL_END_S) return void musicFailed();
    musicFailures = 0;
    musicPlaylistIndex = (musicPlaylistIndex + 1) % playlist.length;
    setMusicContext(context);
  });
  const source = playlist ? playlist[musicPlaylistIndex] : mapMusicSource(context);
  if (!musicAudible()) { // muted: no file, and the one being fetched is let go; unmuting asks again (syncAudioControls)
    if (bgm.hasAttribute('src')) { bgm.pause(); bgm.removeAttribute('src'); bgm.load(); }
    currentMusic = null;
    return;
  }
  if (source === null) return;
  if (musicResting) return; // the failed track rests until the next map
  if (source === currentMusic) { // BGM.js:99: the same file keeps playing; it loops by the element's own attribute (BGM.js:47)
    if (bgm.paused) unlockAudio();
    return;
  }
  currentMusic = source;
  bgm.src = source;
  bgm.load();
  unlockAudio();
}
// G8L-211 bgm-loop ?bgmdbg=1 (as ?stickdbg=1, odin-explore.mjs stickTrace): this phone keeps #bgm's own event sequence in its localStorage, the last
// BGMDBG_ROWS rows, to see why iOS Safari ends a track early on 4G; a link saves them as JSON. Nothing is uploaded and no request is made; without the flag nothing is kept.
const BGMDBG_KEY = 'ghost-island.bgmdbg.v1', BGMDBG_ROWS = 3000;
(function bgmTrace() {
  if (!/[?&]bgmdbg=1(&|$)/.test(location.search)) return;
  const bgm = $('#bgm');
  const load = () => { try { const v = JSON.parse(localStorage.getItem(BGMDBG_KEY)); return Array.isArray(v?.rows) ? v.rows : []; } catch { return []; } };
  for (const type of ['loadstart', 'loadedmetadata', 'canplay', 'playing', 'pause', 'waiting', 'progress', 'stalled', 'suspend', 'abort', 'error', 'emptied', 'ended'])
    bgm.addEventListener(type, () => {
      const buffered = [];
      for (let i = 0; i < bgm.buffered.length; i++) buffered.push([bgm.buffered.start(i), bgm.buffered.end(i)]);
      const row = { at: Date.now(), type, src: bgm.getAttribute('src'), currentTime: bgm.currentTime, duration: bgm.duration, buffered,
        networkState: bgm.networkState, readyState: bgm.readyState, error: bgm.error?.code ?? null, online: navigator.onLine };
      try { localStorage.setItem(BGMDBG_KEY, JSON.stringify({ v: 1, rows: [...load(), row].slice(-BGMDBG_ROWS) })); } catch { /* full or private */ }
    });
  const link = Object.assign(document.createElement('a'), { className: 'bgmdbg-export', textContent: '匯出音樂紀錄', href: '#' });
  link.style.cssText = 'position:fixed;right:8px;top:8px;z-index:9;font:12px sans-serif;color:#fff;background:#0008;padding:4px 6px';
  link.addEventListener('click', () => {
    if (link.href.startsWith('blob:')) URL.revokeObjectURL(link.href); // G8L-211 leak-guard: one export at a time
    link.href = URL.createObjectURL(new Blob([JSON.stringify({ v: 1, ua: navigator.userAgent, rows: load() })], { type: 'application/json' }));
    link.download = `bgmdbg-${Date.now()}.json`;
  });
  document.body.append(link);
})();
function reportCombatSound(detail) {
  if (detail.key === 'uiOriginalButton' || detail.key === 'uiOriginalCancel') {
    const counter = `${detail.key}${detail.started ? 'Started' : 'Failed'}`;
    const value = String(Number(document.documentElement.dataset[counter] ?? 0) + 1);
    document.documentElement.dataset[counter] = value;
    try { sessionStorage.setItem(counter, value); } catch {}
  }
  document.dispatchEvent(new CustomEvent('ro-combat-sound', { detail }));
}
for (const counter of ['uiOriginalButtonStarted', 'uiOriginalButtonFailed', 'uiOriginalCancelStarted', 'uiOriginalCancelFailed']) {
  try {
    document.documentElement.dataset[counter] = sessionStorage.getItem(counter) ?? '0';
  } catch {
    document.documentElement.dataset[counter] = '0';
  }
}
function stopTravelCue(key) {
  travelCueSessions.get(key)?.stop();
}
function playTravelCue(key, { loop = false } = {}) {
  if (!travelCueKeys.has(key)) return Promise.reject(new Error('unknown travel cue'));
  stopTravelCue(key);
  return new Promise((resolve, reject) => {
    const session = { source: null, gain: null, audio: null, settled: false };
    const volume = () => Math.max(0, Math.min(1, audioPrefs.soundVolume / 100 * masterGain()));
    const audible = () => audioPrefs.soundEnabled && !audioPrefs.muted;
    const settle = (result, error = null) => {
      if (session.settled) return;
      session.settled = true;
      if (travelCueSessions.get(key) === session) travelCueSessions.delete(key);
      if (session.audio) {
        session.audio.onended = null;
        session.audio.onerror = null;
        session.audio.loop = false;
      }
      if (error) reject(error);
      else resolve(result);
    };
    session.updateVolume = () => {
      if (session.gain) session.gain.gain.value = audible() ? volume() : 0;
      if (session.audio) {
        session.audio.volume = volume();
        session.audio.muted = !audible();
      }
    };
    session.stop = () => {
      if (session.source) {
        session.source.onended = null;
        try { session.source.stop(); } catch {}
      }
      if (session.audio) session.audio.pause();
      settle('cancelled');
    };
    travelCueSessions.set(key, session);
    void prepareCombatAudio(key).then((asset) => {
      if (session.settled) return;
      const buffer = combatAudioBuffers.get(key);
      if (combatAudioContext?.state === 'running' && buffer) {
        session.source = combatAudioContext.createBufferSource();
        session.gain = combatAudioContext.createGain();
        session.source.buffer = buffer;
        session.source.loop = loop;
        session.source.connect(session.gain);
        session.gain.connect(combatAudioContext.destination);
        session.updateVolume();
        session.source.onended = () => settle('ended');
        session.source.start();
        reportCombatSound({ key, backend: 'web-audio', started: true,
          loop, volume: audible() ? volume() : 0 });
        return;
      }
      session.audio = mediaCombatAudio(key, asset, combatAudio[key]?.length - 1);
      if (!session.audio) throw new Error(`音效不存在：${key}`);
      session.audio.pause();
      session.audio.currentTime = 0;
      session.audio.loop = loop;
      session.updateVolume();
      session.audio.onended = () => settle('ended');
      session.audio.onerror = () => settle(null, new Error(`音效播放失敗：${key}`));
      void session.audio.play().then(() => {
        reportCombatSound({ key, backend: 'html-audio', started: true,
          loop, volume: audible() ? volume() : 0 });
      }).catch((error) => settle(null, error));
    }).catch((error) => settle(null, error));
  });
}
function playCombatSound(
  key,
  delay = 0,
  combatEventId = '',
  hitIndex = 0,
  gainScale = 1,
) {
  if (
    !key ||
    !combatSounds[key] ||
    !(audioPrefs.soundEnabled && !audioPrefs.muted) ||
    audioPrefs.soundVolume <= 0
  )
    return;
  const start = () => prepareCombatAudio(key).then(asset => {
    if (!audioPrefs.soundEnabled || audioPrefs.muted || audioPrefs.soundVolume <= 0) return;
    const volume = Math.max(
        0,
        Math.min(1, (audioPrefs.soundVolume / 100) * gainScale * masterGain()),
      ),
      buffer = combatAudioBuffers.get(key);
    if (
      combatAudioContext &&
      combatAudioContext.state === 'running' &&
      buffer
    ) {
      const source = combatAudioContext.createBufferSource(),
        gain = combatAudioContext.createGain();
      source.buffer = buffer;
      gain.gain.value = volume;
      source.connect(gain);
      gain.connect(combatAudioContext.destination);
      source.start();
      reportCombatSound({
        key,
        combatEventId,
        hitIndex,
        backend: 'web-audio',
        volume,
        started: true,
      });
      return;
    }
    const pool = combatAudio[key];
    if (!pool?.length) return;
    const available = travelCueKeys.has(key) ? pool.length - 1 : pool.length,
      cursor = combatAudioCursor[key]++ % available,
      sound = mediaCombatAudio(key, asset, cursor);
    sound.currentTime = 0;
    sound.muted = false;
    sound.volume = volume;
    sound
      .play()
      .then(() =>
        reportCombatSound({
          key,
          combatEventId,
          hitIndex,
          backend: 'html-audio',
          volume,
          started: true,
        }),
      )
      .catch((error) => {
        reportCombatSound({
          key,
          combatEventId,
          hitIndex,
          backend: 'html-audio',
          volume,
          started: false,
        });
        console.warn('戰鬥音效播放失敗', key, error);
      });
  }).catch(error => console.warn('戰鬥音效讀取失敗', key, error));
  if (delay > 0) setTimeout(start, delay);
  else return start();
}
let accountAudioReadSerial = 0, audioPreferencesVersion = 0;
function persistAudio() {
  audioPreferencesVersion += 1;
  try {
    localStorage.setItem('ro-audio', JSON.stringify(audioPrefs));
  } catch {}
  syncAudioControls();
  unlockAudio();
  if (!authenticated) return;
  const scope = captureClassicAccountScope(), body = JSON.stringify(audioPrefs);
  clearTimeout(audioSaveTimer);
  audioSaveTimer = setTimeout(() => {
    if (!scope.isCurrent()) return;
    void api('/api/preferences', {
      ...scope, method: 'POST', headers: { 'content-type': 'application/json' }, body,
    }).catch(() => {});
  }, 250);
}
function setAudio(patch) {
  audioPrefs = { ...audioPrefs, ...patch };
  persistAudio();
}
window.roAudio = { get: () => ({ ...audioPrefs }), set: (patch) => setAudio(patch) };
window.setServiceMusicActive = (active) => { serviceMusicActive = Boolean(active); syncAudioControls(); };
async function loadAccountAudio() {
  const scope = captureClassicAccountScope(), serial = ++accountAudioReadSerial, version = audioPreferencesVersion;
  const current = () => scope.isCurrent() && serial === accountAudioReadSerial && version === audioPreferencesVersion;
  try {
    const data = await api('/api/preferences', {...scope, isCurrent: current});
    if (!current()) return;
    accountPreferences = data.preferences;
    const localPrefs = (() => {
      try {
        return JSON.parse(localStorage.getItem('ro-audio') || '{}');
      } catch {
        return {};
      }
    })();
    audioPrefs = {
      ...defaultAudio,
      ...data.preferences,
      ...(typeof localPrefs.muted === 'boolean'
        ? { muted: localPrefs.muted }
        : {}),
      ...(localPrefs.gfxEnhance !== undefined ? { gfxEnhance: localPrefs.gfxEnhance } : {}), // 12/16: this device's choice, kept as muted is (the account row has no such column)
      ...(localPrefs.glassStrength !== undefined ? { glassStrength: localPrefs.glassStrength } : {}),
    };
    window.PetCompanionSettings?.hydrateFromApi(data.preferences);
    localStorage.setItem('ro-audio', JSON.stringify(audioPrefs));
  } catch {}
  if (!current()) return;
  syncAudioControls();
  unlockAudio();
}

addEventListener(
  window.PetCompanionSettings?.changeEvent ?? 'petcompanion:settingschange',
  (event) => {
    if (!petsEnabled || event.detail?.source !== 'user' || !authenticated) return;
    audioPreferencesVersion += 1;
    const scope = captureClassicAccountScope(), body = JSON.stringify(event.detail.api);
    clearTimeout(petSettingsSaveTimer);
    petSettingsSaveTimer = setTimeout(() => {
      if (!scope.isCurrent()) return;
      void api('/api/preferences', {
        ...scope, method: 'POST', headers: { 'content-type': 'application/json' }, body,
      }).catch(() => {});
    }, 250);
  },
);

function monsterDisplayName(name, mobId) {
  const numericId = Number(mobId);
  const query =
    Number.isFinite(numericId) && numericId > 0
      ? { mobId: numericId, name: name ?? undefined }
      : name;
  if (!query) return name ?? null;
  const resolved = window.roAssetResolver?.resolveMonsterDisplayName?.(query);
  return resolved ?? name ?? null;
}
const hasHan = (value) => /[\u3400-\u9fff]/u.test(String(value ?? ''));
// Single shared map display name for every player-facing surface. Reuses the
// existing project name table first, then the generated map-info index, then
// the canonical Web map-name index exposed by resolveMapAsset, and only
// then the raw English/OpenKore label.
function mapDisplayName(mapId, englishName) {
  const id = String(mapId ?? '').trim();
  if (!id) return englishName ?? null;
  if (mapNames[id]) return mapNames[id];
  const info = mapInfoData?.maps?.[id];
  if (info?.name && info.name !== id && hasHan(info.name)) return info.name;
  const canonical = window.roAssetResolver?.resolveMapAsset?.(id)?.name;
  if (canonical && hasHan(canonical)) return canonical;
  return englishName ?? id;
}
function mapDisplayLabel(mapId, englishName) {
  const id = String(mapId ?? '').trim();
  return `${mapDisplayName(id, englishName)} (${id})`;
}
let mapInfoPrefetch = null;
function prefetchMapInfo() {
  if (mapInfoData?.maps || mapInfoPrefetch) return mapInfoPrefetch;
  mapInfoPrefetch = readClassicAsset('/ro/data/map-info.json')
    .then((data) => {
      if (data?.maps) mapInfoData = data;
      return data;
    })
    .catch(() => null);
  return mapInfoPrefetch;
}
function localize(line) {
  const passiveProc = passiveProcName(line);
  for (const [from, to] of Object.entries(names))
    line = line.replaceAll(from, to);
  line = line
    .replace(/^鎖定 (.+?)(?:\s+\(\d+\))?$/, (_, name) => `[索敵] 鎖定 ${monsterDisplayName(name)}`)
    .replace(/^攻擊 (.+?)(?:\s+\(\d+\))?(?: 造成 (.+) 傷害)?$/, (_, name, damage) =>
      `[攻擊] 攻擊 ${monsterDisplayName(name)}${damage ? ` 造成 ${damage} 傷害` : ''}`)
    .replace(/^擊倒 (.+?)(?:\s+\(\d+\))?$/, (_, name) => `[擊倒] ${monsterDisplayName(name)}`)
    .replace(/^拾取 (.+?) \(\d+\) × (\d+)$/, '[拾取] $1 × $2')
    .replace(/^切換地圖：(.+)$/, (_, mapId) => `[地圖] 進入 ${mapDisplayLabel(mapId)}`)
    .replace(/^\[\s*(\d+)\/\s*(\d+)\]\s*/, '[HP $1% · SP $2%] ')
    .replace(
      /Map Change: ([a-z0-9_@-]+)(?:\.gat)?(?:\s*\((\d+),\s*(\d+)\))?/i,
      (_, mapId, x, y) =>
        `[地圖] 進入 ${mapDisplayLabel(mapId)}${x && y ? ` (${x}, ${y})` : ''}`,
    )
    .replace(
      /Auto-buying due to insufficient (.+)/,
      '[補給] $1 數量不足，前往商店購買',
    )
    .replace(/Auto-storage sequence completed\./, '[補給] 卡普拉存倉完成')
    .replace(/Auto-sell sequence completed\./, '[補給] 戰利品販售完成')
    .replace(/Auto-buy sequence completed\./, '[補給] 補給品購買完成')
    .replace(
      /Calculating random route to: (.+?) \(([a-z0-9_@-]+)\)(?::|：)\s*(\d+,\s*\d+)/i,
      (_, englishName, mapId, coordinates) =>
        `[尋路] 計算路徑：${mapDisplayLabel(mapId, englishName)}：${coordinates}`,
    )
    .replace(
      /Calculating lockMap route to: (.+?)\s*\(([a-z0-9_@-]+)\)/i,
      (_, englishName, mapId) =>
        `[尋路] 目標地圖：${mapDisplayLabel(mapId, englishName)}`,
    )
    .replace(/Moving to /, '[移動] 前往 ')
    .replace(
      /You are now attacking Monster (.+?)(?:\s+\(\d+\))?$/,
      (_, name) => `[索敵] 鎖定 ${monsterDisplayName(name)}`,
    )
    .replace(
      /You attack Monster (.+?)(?:\s+\(\d+\))?(?=\s+\(Dmg:|$)/,
      (_, name) => `[攻擊] 你攻擊 ${monsterDisplayName(name)}`,
    )
    .replace(
      /You use (.+?) \(Lv: (\d+)\) on Monster (.+?)(?:\s+\(\d+\))?(?=\s+\(Dmg:|$)/,
      (_, skill, level, name) =>
        `[主動技能] ${localizedSkillName(skill)} Lv.${level} · 攻擊 ${monsterDisplayName(name)}`,
    )
    .replace(
      /You use (.+?) on Monster (.+?)(?:\s+\(\d+\))? \(Lv: (\d+)\)/,
      (_, skill, name, level) =>
        `[主動技能] ${localizedSkillName(skill)} Lv.${level} · 攻擊 ${monsterDisplayName(name)}`,
    )
    .replace(/You use (.+?) on yourself \(Lv: (\d+)\)/, (_, skill, level) => {
      const definition = localizedSkillDefinition(skill);
      const name = localizedSkillName(skill);
      return definition?.automationMode === 'selfBuff'
        ? `[輔助技能] ${name} Lv.${level} · 自動維持狀態`
        : `[主動技能] ${name} Lv.${level} · 以自身為中心施放`;
    })
    .replace(
      /You use (.+?) on yourself \(Gained: (\d+) hp\)/,
      (_, skill, gained) =>
        `[主動技能] ${localizedSkillName(skill)} · 自身恢復 ${gained} HP`,
    )
    .replace(
      /Monster (.+?)(?:\s+\(\d+\))? attacks you/,
      (_, name) => `[受傷] ${monsterDisplayName(name)} 攻擊你`,
    )
    .replace(
      /You have gained ([-\d]+)\/([-\d]+).* Exp/,
      '[經驗] 人物 +$1，職業 +$2',
    )
    .replace(/You are now level (\d+)/, '[升級] 人物等級 $1')
    .replace(/You are now job level (\d+)/, '[升級] 職業等級 $1')
    .replace(/Item Appeared: (.+?) \(\d+\) x (\d+).*/, '[掉落] $1 × $2')
    .replace(
      /Item added to inventory: (.+?) \(\d+\) x (\d+).*/,
      '[拾取] $1 × $2',
    )
    .replace(
      /Target Monster (.+?)(?:\s+\(\d+\))? died/,
      (_, name) => `[擊倒] ${monsterDisplayName(name)}`,
    )
    .replace(/You have died/, '[死亡] 你被擊倒')
    .replace(/Sending respawn\./, '[復活] 返回儲存點')
    .replace(/^Fly Wing relocated$/, '蒼蠅翅膀傳送完成')
    .replace(/^Server Agent session started$/, '角色自主已開始')
    .replace(/^Server Agent session ended$/, '角色自主已結束')
    .replace(/^NPC Interaction: (.+?)(?: \(cancelled\))?$/, (_, npc) => `與 ${npc} 互動${line.endsWith(' (cancelled)') ? '（已取消）' : ''}`)
    .replace(/\(Dmg: ([^)]+)\)/, '(傷害：$1)')
    .replace(/\(Delay: (\d+)ms\)/, '(延遲：$1ms)');
  return passiveProc
    ? line.replace('[攻擊]', `[被動技能] ${passiveProc}觸發 ·`)
    : line;
}
function localizedSkillDefinition(englishName) {
  const normalized = String(englishName).trim().toLocaleLowerCase('en');
  for (const job of Object.values(skillTreeData?.jobs ?? {})) {
    const skill = job.skills?.find((entry) => {
      const firstLine = String(entry.description ?? '')
        .split('\n', 1)[0]
        .toLocaleLowerCase('en');
      return (
        String(entry.englishName ?? '')
          .trim()
          .toLocaleLowerCase('en') === normalized ||
        firstLine.includes(`(${normalized})`)
      );
    });
    if (skill) return skill;
  }
  return null;
}
function localizedSkillName(englishName) {
  const name = String(englishName ?? '').trim();
  if (!name) return name;
  const definition = localizedSkillDefinition(name);
  const query = definition?.id
    ? { skillId: definition.id, internalName: definition.handle, enName: name }
    : { enName: name };
  const canonical = window.roAssetResolver?.resolveSkillDisplayName?.(query);
  if (canonical && hasHan(canonical)) return canonical;
  return definition?.name ?? name;
}
const passiveProcRules = Object.freeze([
  { handle: 'TF_DOUBLE', hits: 2, name: '二刀連擊' },
  { handle: 'MO_TRIPLEATTACK', hits: 3, name: '三段掌' },
  { handle: 'GS_CHAINACTION', hits: 2, name: '連鎖動作' },
]);
function passiveProcName(line) {
  if (!/You attack Monster|^攻擊 /.test(line)) return '';
  const hits = Number(line.match(/(?:\(Dmg: |造成 )[^)]+\*(\d+)(?:\)| 傷害)/)?.[1] ?? 0);
  if (!hits) return '';
  const learned = new Set(
    skillPresentationRows()
      .filter((skill) => Number(skill.level) > 0)
      .map((skill) => skill.handle),
  );
  return (
    passiveProcRules.find(
      (rule) => rule.hits === hits && learned.has(rule.handle),
    )?.name ?? ''
  );
}
function eventClass(line) {
  if (passiveProcName(line)) return 'passive-proc';
  if (/You use /.test(line)) return 'active-skill';
  if (/Item |inventory|^拾取 |^\[拾取\]/.test(line)) return 'drop-event';
  if (/gained|level/.test(line)) return 'exp';
  if (/attacks you|died|^擊倒 /.test(line)) return 'hurt';
  if (/You attack|attacking|^(?:攻擊|鎖定) /.test(line)) return 'hit';
  if (/route|Moving|Map Change|^切換地圖：/.test(line)) return 'route';
  return 'system';
}
const nativeLogPresentationState = {
  get nativeLogCharacterId() { return nativeLogCharacterId; }, set nativeLogCharacterId(v) { nativeLogCharacterId = v; },
  get nativeLogGeneration() { return nativeLogGeneration; }, set nativeLogGeneration(v) { nativeLogGeneration = v; },
  get nativeLogMap() { return nativeLogMap; }, set nativeLogMap(v) { nativeLogMap = v; },
  get nativeLogGroup() { return nativeLogGroup; }, set nativeLogGroup(v) { nativeLogGroup = v; },
  get nativeLogSyncedAt() { return nativeLogSyncedAt; }, set nativeLogSyncedAt(v) { nativeLogSyncedAt = v; },
  get nativeLogOccurredAt() { return nativeLogOccurredAt; }, set nativeLogOccurredAt(v) { nativeLogOccurredAt = v; },
  get eventCursor() { return eventCursor; }, set eventCursor(v) { eventCursor = v; },
  get gameplayLogCursor() { return gameplayLogCursor; }, set gameplayLogCursor(v) { gameplayLogCursor = v; },
  get gameplayStatusKey() { return gameplayStatusKey; }, set gameplayStatusKey(v) { gameplayStatusKey = v; },
  get nativeCombatEventId() { return nativeCombatEventId; }, set nativeCombatEventId(v) { nativeCombatEventId = v; },
  get lastEventAt() { return lastEventAt; }, set lastEventAt(v) { lastEventAt = v; },
  get eventPollFailures() { return eventPollFailures; }
};
const { formatLogTime, eventNode, resetNativeLog, updateNativeLogMap,
  renderNativeLogFreshness, renderNativeCombatDelta, renderNativeCombatBatch,
  shouldFollowLog, followLogBottom } = window.GhostIslandNativeLog.createPresentation({
  state: nativeLogPresentationState, document, performance, eventLines, nativeCombatEventIds,
  $: (...args) => $(...args), eventClass, localize, mapDisplayName,
  eventNode: (...args) => eventNode(...args), shouldRenderPlayerLog,
  renderEventDelta: (...args) => renderEventDelta(...args),
  playInterfaceEventSound: (...args) => playInterfaceEventSound(...args),
  requestAnimationFrame: (...args) => requestAnimationFrame(...args),
  presentCombatEvent: (...args) => presentCombatEvent(...args)
});
const combatLogReady = import('/combat-log-push.mjs?v=g285-v1').then(({ createCombatLog, combatEventLine }) => createCombatLog({
  renderBatch: entries => renderNativeCombatBatch(entries),
  diagnose: (metric, count, context) => globalThis.playerWebObservability?.record('BROWSER_RENDER_HEALTH', metric, count, 'count', context),
  lineForEvent: event => combatEventLine(event, {
    monsterName: id => monsterDisplayName('', id),
    itemName: id => localizedItemDisplayName({ itemId: id }),
  }),
  // G8L-211 W4: the page's one combat-timeline; LOG rows land on its logRow cues, sound and numbers on the others.
  timing: { profile: (entity, facts) => combatActorProfile(entity, facts),
    // G8L-211 18/21: while Legacy's screen is the eye's scene its EntityRender/EntitySound play the ACT frame sounds; the timeline builds none then.
    legacySound: () => odinDamageView?.legacyActive?.() === true,
    clock: { now: () => performance.now(), requestFrame: callback => requestAnimationFrame(callback) } },
}));
function shouldRenderPlayerLog(line) {
  const text = String(line ?? '');
  if (/^(?:鎖定 |You are now attacking |Attacking |Dropping target |Can't reach or damage target|Routing towards Monster |Calculating route to .*attack)/i.test(text)) return false;
  if (!/^(?:攻擊 |You attack Monster )/i.test(text)) return true;
  const damage = damageEvent(text);
  return Boolean(damage && Number(damage.total) > 0);
}
function damageEvent(line) {
  if (!/You (?:attack|use)|^攻擊 /.test(line)) return null;
  const target = line.match(/(?:Monster |^攻擊 )(.+?) \((\d+)\)/),
    damage = line.match(/\(Dmg: ([^)]+)\)/) ?? line.match(/造成 (.+) 傷害$/);
  if (!target || !damage) return null;
  const expression = damage[1].trim();
  if (/^Miss!?$/i.test(expression))
    return {
      target: `${target[1]}:${target[2]}`,
      targetName: target[1],
      parts: [],
      total: 0,
      miss: true,
    };
  const critical = expression.includes('!'),
    parts = [];
  for (const component of expression.replaceAll('!', '').split(/\s*\+\s*/)) {
    const multiple = component.match(/^(\d+)\s*\*\s*(\d+)$/);
    if (multiple) {
      const value = Number(multiple[1]),
        hits = Math.min(8, Number(multiple[2]));
      if (value > 0 && hits > 0)
        for (let index = 0; index < hits; index += 1) parts.push(value);
      continue;
    }
    const value = Number(component);
    if (Number.isFinite(value) && value > 0) parts.push(value);
  }
  if (!parts.length) return null;
  return {
    target: `${target[1]}:${target[2]}`,
    targetName: target[1],
    parts,
    total: parts.reduce((sum, value) => sum + value, 0),
    critical,
    miss: false,
  };
}
function playerCombatVoice(event) {
  if (lastState?.character?.sex !== 'F')
    return event === 'death' ? 'playerDieMale' : 'playerDamageMale';
  const job =
      {
        0: 'Novice',
        1: 'Swordman',
        2: 'Magician',
        3: 'Archer',
        4: 'Acolyte',
        5: 'Merchant',
        6: 'Thief',
      }[Number(lastState?.character?.classId)] ?? 'Novice',
    prefix = event === 'death' ? 'playerDie' : 'playerDamage';
  return `${prefix}${job}Female`;
}
function playInterfaceEventSound(line) {
  if (/^(?:蒼蠅翅膀傳送完成|Fly Wing relocated)$/.test(line)) {
    if (worldMapTravelPresentation?.isTransitionActive()) return;
    playCombatSound('flyWing', 0, '', 0, 0.72);
    return;
  }
  if (/Job (?:Level|Lv).*?(?:up|提升)|職業等級/i.test(line)) {
    playCombatSound('jobLevelUp', 0, '', 0, 0.65);
    return;
  }
  if (/Base (?:Level|Lv).*?(?:up|提升)|等級提升|level up/i.test(line)) {
    playCombatSound('levelUp', 0, '', 0, 0.65);
    return;
  }
  if (/heal|healed|恢復|治癒/i.test(line))
    playCombatSound('heal', 0, '', 0, 0.52);
}
function monsterNameFromLine(line, suffix) {
  const native = line.match(/^擊倒 (.+?)(?:\s+\(\d+\))?$/);
  if (native) return native[1];
  const match = line.match(new RegExp(`Monster (.+?)${suffix}`));
  return match?.[1]?.replace(/\s+\(\d+\)$/, '') ?? '';
}
function createDamageFloat(
  text,
  kind,
  delay = 0,
  lane = 0,
  combatEventId = '',
  hitIndex = 0,
) {
  // Legacy log rows carry no world entity. Reuse the numeric view without inventing an eye position.
  damageFloatSequence++;
  combatCueSinks?.damage.onCue({ kind: kind === 'total' ? 'combo' : 'hit',
    damage: text === 'MISS' ? 0 : Number(text), entity: combatEventId, final: kind === 'total',
    t: performance.now() + delay, eventId: combatEventId, segment: hitIndex,
    facts: { ty: kind === 'critical' ? 10 : 0 } });
}
function spawnDamageFloats(row, event, combatEventId, hitInterval = 75) {
  if (!event || !audioPrefs.damageFloatsEnabled) return;
  const layer = $('#damageFloatLayer'),
    message = row.querySelector('span'),
    layerRect = layer?.getBoundingClientRect(),
    messageRect = message?.getBoundingClientRect();
  if (!layerRect || !messageRect || messageRect.bottom < layerRect.top) return;
  const now = performance.now(),
    previous = damageAccumulation.get(event.target),
    continuing = previous && now - previous.at <= 1200,
    accumulated = (continuing ? previous.total : 0) + event.total;
  damageAccumulation.set(event.target, { at: now, total: accumulated });
  for (const [index, value] of event.parts.entries())
    createDamageFloat(
      String(value),
      event.critical ? 'critical' : 'segment',
      index * hitInterval,
      index,
      combatEventId,
      index,
    );
  if (event.miss) createDamageFloat('MISS', 'miss', 0, 0, combatEventId, 0);
  if (!event.critical && (event.parts.length > 1 || continuing))
    createDamageFloat(
      String(accumulated),
      'total',
      Math.max(0, event.parts.length - 1) * hitInterval + 130,
      1,
      combatEventId,
      event.parts.length,
    );
}
// Sound is not played here: combat-audio.mjs is the only exit and takes its cues from combat-timeline.mjs.
function presentCombatEvent(row, line) {
  const damage = damageEvent(line);
  if (damage) spawnDamageFloats(row, damage, `hit-${Date.now()}-${damageFloatSequence}`);
}
// G8L-211 odin-audio W4: the sound exit (combat-audio.mjs) and the looks the timeline asks for (combat-act-profile.mjs)
// subscribe to the timeline combatLogReady made. Files are /ro/client/sfx/official/<lower-case name> (sfxpack).
let combatCueSinks = null, combatCuesStarted = null, ownSkillSound = null;
let odinDamageView = null;
function combatActorProfile(entity, facts) { return combatCueSinks?.profile(entity, facts) ?? null; }
function combatSoundBuffer(file) {
  const context = combatAudioContext;
  if (!context) return null; // no user gesture yet: nothing is kept, the next cue asks again
  const url = file.startsWith('/ro/client/') ? file : `${officialCombatSoundRoot}/${encodeURIComponent(file.toLowerCase())}`;
  return readClassicAsset(url, { cache: 'default', decode: 'blob' })
    .then(blob => blob.arrayBuffer()).then(bytes => context.decodeAudioData(bytes));
}
function connectCombatCues(timeline, { createOwnSkillSound, createCombatAudio, createSoundOutput, createWeaponTypeOf, createEffectSound, stateSoundView }, { createCombatActProfile }, { createDamageFxView, damageFx, damageFxPanelPose, mountDamageFxGlyphs, damageFxPreviewFrames }, soundView = () => null) {
  const diagnose = (metric, count, context) => globalThis.playerWebObservability?.record('BROWSER_RENDER_HEALTH', metric, count, 'count', context);
  const damageLayerFlags = { log: true, eye: false };
  const lookAsset = (kind, value, options) => { try { return window.roAssetResolver.lookAsset(kind, value, options); } catch { return { valid: false }; } };
  // ATTACK_ACT names a player by its block id, the account id; only the own look is known (state look, decision q5).
  const lookOf = id => id > 0 && id === Number(gameEntryBootstrap?.character?.accountId) ? lastState?.character?.look ?? null : null;
  const record = (cue, detail) => reportCombatSound({ combatEventId: cue?.eventId ?? '', cueIndex: cue?.cueIndex, cueKind: cue?.kind,
    hitIndex: cue?.segment ?? 0, ...detail });
  // S17 distance volume: each sound takes one snapshot of the sight view (S11-A session.view(t)), of an open eye only, and reads
  // its source and the listener from it. Q4: a closed eye reads the cells of the state push instead (RBL SoundManager.js:191 has
  // no eye to ask, it always has Session.Entity.position); no view and no state is factor 1.
  const soundCell = (entity, view) => {
    const nobody = value => value == null || Number.isNaN(value); // a missing or unknown id (an account id that is not a number) names no one
    const found = nobody(entity) ? null : view?.entities.find(({ id }) => !nobody(id) && String(id) === String(entity));
    return found ? [found.x, found.y] : null;
  };
  const output = createSoundOutput({ context: () => combatAudioContext, loadBuffer: combatSoundBuffer, now: () => performance.now(),
    volume: () => audioPrefs.soundEnabled && !audioPrefs.muted ? Math.max(0, Math.min(1, audioPrefs.soundVolume / 100 * masterGain())) : 0,
    snapshot: () => odinDamageView?.isOpen() === true ? soundView(performance.now()) : null, listener: view => soundCell(view?.selfId, view),
    stateView: () => odinDamageView?.isOpen() ? null : stateSoundView(minimapLive, Number(gameEntryBootstrap?.character?.accountId)),
    diagnose, onStart: ({ file, whenMs, gain, tag }) => record(tag, { key: file, whenMs, backend: 'web-audio', volume: gain, started: true }) });
  let cue = null; // the cue being handed to combat-audio; its playAt calls are synchronous
  const audio = createCombatAudio({ lookOf, lookAsset, diagnose, positionOf: soundCell, output: { playAt(file, whenMs, position) {
    record(cue, { key: file, whenMs, requested: true });
    output.playAt(file, whenMs, position, cue);
  } } });
  combatCueSinks = { soundCell, effectSound: createEffectSound({ output, assets: globalThis.roOdinFxData?.assets }), profile: createCombatActProfile({ lookOf, weaponTypeOf: createWeaponTypeOf(lookAsset), diagnose }), preview: { motion: damageFx, pose: damageFxPanelPose, mount: mountDamageFxGlyphs, frames: damageFxPreviewFrames },
    damage: createDamageFxView({ document, now: () => performance.now(), requestFrame: cb => requestAnimationFrame(cb),
      logLayer: () => $('#damageFloatLayer'), settings: () => audioPrefs,
      // R2b/Q2: one cue has one destination; the mounted eye owns its actual scene projection.
      layers: () => { const eye = odinDamageView?.isOpen() === true; damageLayerFlags.log = !eye; damageLayerFlags.eye = eye; return damageLayerFlags; }, // one flags object, rewritten: a frame asks for it
      eyeLayer: () => odinDamageView?.damageLayer() ?? null,
      project: (entity, position) => odinDamageView?.projectDamage(entity, position) ?? null,
      track: (entity, hold) => odinDamageView?.trackDamage?.(entity, hold) ?? null }) };
  // G8L-211 17: the own skill's sound with the eye closed (an open eye's scene plays its own); the timeline is the lane already running, no loop of its own.
  ownSkillSound = createOwnSkillSound?.({ selfId: () => Number(gameEntryBootstrap?.character?.accountId), closed: () => odinDamageView?.isOpen() !== true,
    now: () => performance.now(), play: (wav, whenMs, valid) => combatCueSinks.effectSound.play(wav, whenMs, valid), diagnose });
  timeline.subscribe(next => {
    cue = next;
    // G8L-211 plan B: while Legacy's screen is the eye's scene, its Damage and EntitySound/SoundManager play the hit and ACT sounds (Damage.js:616-621); one sound per hit.
    try { if (odinDamageView?.legacyActive?.() !== true) audio.onCue(next); } finally { cue = null; }
    presentCombatCue(next);
    ownSkillSound?.onCue(next);
  });
}
function startCombatCues() {
  return combatCuesStarted = Promise.all([combatLogReady, import('/combat-audio.mjs?v=g211-odin-own-skill-w5'), import('/combat-act-profile.mjs?v=g211-odin-audio-w4'), import('/damage-fx-view.mjs')])
    .then(([log, audio, profile, damage]) => connectCombatCues(log.timeline, audio, profile, damage, t => globalThis.roOdinSight?.view(t) ?? null))
    .catch(error => console.error('combat cue wiring failed', error));
}
void startCombatCues();
// Numeric effects use the timeline's original cues, including MISS, Lucky, incoming hits and combo titles.
function presentCombatCue(cue) {
  if (odinDamageView?.isOpen() && odinDamageView.acceptDamageCue?.(cue) === false) return;
  combatCueSinks?.damage.onCue(cue);
  odinDamageView?.onCombatCue?.(cue);
}
function renderEventDelta(lines, reset = false) {
  const log = $('#log');
  if (reset) {
    eventLines = [];
    log.replaceChildren();
    $('#damageFloatLayer').replaceChildren();
    damageAccumulation.clear();
  }
  if (!lines.length) return;
  eventLines.push(...lines);
  while (eventLines.length > 1000) eventLines.shift();
  const playerLogLines = lines.filter(shouldRenderPlayerLog);
  const follow = shouldFollowLog(log);
  for (const line of playerLogLines) {
    const row = eventNode(line);
    log.append(row);
    if (!reset || !/^(?:蒼蠅翅膀傳送完成|Fly Wing relocated)$/.test(line))
      playInterfaceEventSound(line);
    if (!reset) globalThis.glassMotion?.levelUp(row.textContent); // G8L-211 glass motion 7/11: the [升級] row's island (glass-motion.js)
    if (!reset) requestAnimationFrame(() => presentCombatEvent(row, line));
  }
  while (log.childElementCount > 220) {
    log.firstElementChild.remove();
  }
  followLogBottom(log, follow);
  lastEventAt = performance.now();
  $('#logLatency').textContent = '即時';
}
function socialNode(entry) {
  const row = document.createElement('div');
  const channel = entry.channel || 'public';
  row.className = `chat-line ${entry.type} ${channel}`;
  row.dataset.chatChannel = channel;
  // The player's own lines get a light tint so a conversation reads at a glance.
  if (entry.own === true || (entry.sender && entry.sender === currentCharacterName))
    row.classList.add('own');
  const time = document.createElement('time');
  time.dateTime = new Date(entry.at).toISOString();
  time.textContent = new Date(entry.at).toLocaleTimeString('zh-TW', {
    hour12: false,
    hour: '2-digit',
    minute: '2-digit',
  });
  const sender = document.createElement('b');
  // G8L-241: the sender's own whisper names its recipient.
  sender.textContent = channel === 'private' && entry.target && row.classList.contains('own') ? `${entry.sender} → ${entry.target}` : entry.sender;
  const badge = document.createElement('small');
  badge.className = 'chat-channel-badge';
  badge.textContent = chatChannelBadges[channel] ?? '一般';
  const message = document.createElement('span');
  if (entry.type === 'voice') {
    row.classList.add('voice');
    const audio = document.createElement('audio');
    audio.controls = true;
    audio.preload = 'metadata';
    audio.src = `/api/social/voice/${encodeURIComponent(entry.voiceId)}`;
    audio.setAttribute('aria-label', `${entry.sender}的語音訊息`);
    const duration = document.createElement('small');
    duration.textContent = `${Math.max(1, Math.round(Number(entry.durationMs) / 1000))} 秒`;
    message.append(audio, duration);
  } else {
    message.textContent = entry.message;
  }
  row.append(time, badge, sender, message);
  return row;
}
// G8L-211 chat p2 (user 12/06, anti-flood): RO emotes and actions show only above the character's head, never as chat lines.
function isInternalChatEvent(entry) {
  return entry?.type === 'emotion' || (
    entry?.type === 'chat' &&
    /^@web_[a-z0-9_]+(?:\s.*)?$/iu.test(String(entry.message ?? '').trim())
  );
}
function pendingChatKey(channel, target, message) {
  return `${channel}\u0000${target || ''}\u0000${message}`;
}
function renderSocialDelta(events, reset = false) {
  const feed = $('#chatFeed');
  // G8L-211 chat room P1: room lines and room events belong to the room window (chat-room.mjs), never this feed (rAthena AREA_CHAT_WOC).
  events = globalThis.ChatRoom ? globalThis.ChatRoom.take(events) : events.filter((entry) => entry?.type !== 'chatroom' && entry?.channel !== 'chatroom');
  events = events.filter((entry) => !isInternalChatEvent(entry));
  // roBrowserLegacy ChatBox.js:1390,1417-1419,1446-1455: follow new lines only if the reader was already at the bottom
  // (5px tolerance, or nothing to scroll yet); someone reading older lines is not pulled down.
  const wasAtBottom = reset || feed.scrollTop + feed.clientHeight >= feed.scrollHeight - 5;
  if (reset) {
    feed.replaceChildren();
    socialEvents = [];
    pendingChatRows.clear();
  }
  if (events.length) feed.querySelector('.chat-empty')?.remove();
  for (const entry of events) {
    socialEvents.push(entry);
    // G8L-71: the authoritative event replaces the sender's pending row by
    // the exact command identity; a matching local text alone is not proof.
    const pendingById = entry.commandId ? pendingChatRows.get(entry.commandId) : null;
    if (pendingById) {
      pendingById.remove();
      pendingChatRows.delete(entry.commandId);
    } else if (!entry.commandId && entry.sender === currentCharacterName) {
      const key = pendingChatKey(
        entry.channel || 'public',
        entry.target,
        entry.message,
      );
      const pending = pendingChatRows.get(key);
      if (pending) {
        pending.remove();
        pendingChatRows.delete(key);
      }
    }
    const node = socialNode(entry);
    if (entry.commandId) node.dataset.commandId = entry.commandId;
    feed.append(node);
    if (entry.own === true || (!entry.commandId && entry.sender === currentCharacterName))
      $('#chatStatus').textContent =
        entry.type === 'error'
          ? `伺服器拒絕：${entry.message}`
          : '遊戲伺服器已確認送出。';
  }
  while (socialEvents.length > 300) socialEvents.shift();
  while (feed.childElementCount > 120) feed.firstElementChild.remove();
  applyChatFilter();
  if (events.length && wasAtBottom) feed.scrollTop = feed.scrollHeight;
}
// G8L-211: the chat feed is read ONLY on a user action (entering the game, a resubscribe / reconnect, opening the chat tab, the
// result of the player's own send). Nothing re-reads it on a timer; incoming messages of other players need the Native chat push
// (#55: public/party/guild/whisper/global/system/emotion events with a cursor).
async function loadSocialOnce() {
  if (stateStreamSession?.isTaken()) return;
  const interest = currentWebInterest();
  if (!authenticated || interest === ObservationInterest.NO_WEB) {
    applyChatReadiness(false, '對話尚未連線');
    return;
  }
  if (socialLoadActive?.isCurrent?.()) return;
  const scope = captureClassicAccountScope();
  const current = () => socialLoadActive === scope && scope.isCurrent();
  socialLoadActive = scope;
  const pushesAtStart = globalThis.socialCapabilityPushes;
  try {
    const query = socialCursor === null ? '' : `?cursor=${socialCursor}`,
      data = await api(`/api/social${query}`, {...scope, isCurrent: current});
    if (!current()) return;
    socialCursor = data.cursor;
    renderSocialDelta(data.events, data.reset);
    // A push accepted during this request is newer than its HTTP capability snapshot.
    if (globalThis.socialCapabilityPushes !== pushesAtStart) return;
    // Outbound capability can change while the inbound feed stays readable (for example, the character goes offline).
    const previousReady = chatReady, previousStatus = $('#chatStatus').textContent;
    chatCapabilities = data.capabilities ?? null;
    applyChatReadiness(true);
    // Keep send/receipt feedback while readiness is unchanged.
    if (previousReady && chatReady) $('#chatStatus').textContent = previousStatus;
  } catch (error) {
    if (!current() || globalThis.socialCapabilityPushes !== pushesAtStart) return;
    applyChatReadiness(
      false,
      /登入/.test(error.message) ? '請重新登入後使用對話' : '對話暫時無法讀取',
    );
  } finally {
    if (socialLoadActive === scope) socialLoadActive = false;
  }
}
function parseFld2(bytes) {
  if (bytes.byteLength < 4) throw new Error('地圖檔標頭不完整');
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength),
    width = view.getUint16(0, true),
    height = view.getUint16(2, true);
  if (!width || !height || bytes.byteLength !== width * height + 4)
    throw new Error('地圖尺寸不符');
  return { width, height, cells: bytes.slice(4) };
}
function originalMinimapApi() {
  return globalThis.roOriginalMinimap ?? null;
}
function ensureOriginalMinimapManager() {
  const api = originalMinimapApi();
  if (!api) return null;
  if (!minimapOriginalManager) {
    minimapOriginalManager = api.createManager({
      onChange: () => {
        minimapStateVersion++;
        minimapTerrain = null;
        minimapTerrainKey = '';
        if (minimapLive && !minimapFrame)
          minimapFrame = requestAnimationFrame(paintMinimap);
      },
    });
    // G8L-212: wheel and pinch zoom belong to the in-window MapZoom (fit..3x).
    globalThis.RO_MINIMAP_DEBUG = Object.freeze({
      setMode(mode) {
        return minimapOriginalManager.setMode(mode);
      },
      getMode() {
        return minimapOriginalManager.getMode();
      },
      setZoom(zoom) {
        return minimapOriginalManager.setZoom(zoom);
      },
      getZoom() {
        return minimapOriginalManager.getZoom();
      },
      getState(map = minimapLive?.map) {
        return minimapOriginalManager.state(map);
      },
    });
  }
  return minimapOriginalManager;
}
let mapFieldRequestId = 0;
async function ensureMap(name) {
  if (!name) return;
  const originalManager = ensureOriginalMinimapManager();
  void originalManager?.load(name);
  if (mapFieldName === name) return;
  const requestId = ++mapFieldRequestId;
  const current = () => requestId === mapFieldRequestId && mapFieldName === name;
  mapFieldName = name;
  mapField = null;
  mapFieldError = '';
  try {
    const bytes = await readClassicAsset('/ro/maps/' + encodeURIComponent(name) + '.fld2.bin?v=2',
      { cache: 'default', decode: 'arrayBuffer', isCurrent: current });
    if (!current()) return;
    mapField = parseFld2(new Uint8Array(bytes));
    minimapTerrain = null;
    minimapTerrainKey = '';
  } catch {
    if (!current()) return;
    mapFieldError = '地形檔讀取失敗';
    mapFieldName = '';
  }
}
const trackAt = { x: 0, y: 0 }; // the minimap paint's one scratch: read at once (projected), never kept
function sampleMinimapTrackInto(out, track, now) {
  if (!track || now >= track.until) {
    out.x = track?.toX ?? 0;
    out.y = track?.toY ?? 0;
    return out;
  }
  const progress = Math.max(
    0,
    Math.min(1, (now - track.since) / (track.until - track.since)),
  );
  const eased = progress * progress * (3 - 2 * progress);
  out.x = track.fromX + (track.toX - track.fromX) * eased;
  out.y = track.fromY + (track.toY - track.fromY) * eased;
  return out;
}
function sampleMinimapTrack(track, now) {
  return sampleMinimapTrackInto({ x: 0, y: 0 }, track, now);
}
function updateMinimapTrack(key, x, y, now) {
  const previous = minimapTracks.get(key);
  if (!previous) {
    minimapTracks.set(key, {
      fromX: x,
      fromY: y,
      toX: x,
      toY: y,
      since: now,
      until: now,
    });
    return;
  }
  if (previous.toX === x && previous.toY === y) return;
  const current = sampleMinimapTrack(previous, now),
    distance = Math.hypot(x - current.x, y - current.y),
    duration = distance > 6 ? 0 : Math.max(260, Math.min(420, distance * 145));
  minimapTracks.set(key, {
    fromX: duration ? current.x : x,
    fromY: duration ? current.y : y,
    toX: x,
    toY: y,
    since: now,
    until: now + duration,
  });
}
function minimapPresenceApi() {
  return globalThis.minimapPresence ?? null;
}
function compactMinimapViewport() {
  return window.innerWidth <= 600;
}
// G8L-211 I-43: minimap freshness is the push stream's health, never derived.freshness. That block is the age a
// /api/state read measured once (read time - last Native frame); pushed frames carry none, so it stayed in the merged
// derived for good and froze the minimap as 資料延遲 with an ever-growing number. Live = the current stream itself
// delivered a frame or heartbeat within one liveness window (stateStreamHeartbeatMs; the server heartbeat, state-sse.mjs
// heartbeatMs, is well inside it): a character standing still sends no frame and is still live; a reopened stream is
// live from its first frame (the reconnect full renders before the lock lifts). The server withholds the heartbeat
// while it cannot vouch for the data (hub down, congested, waiting on a full), so a missed heartbeat shows 資料延遲 on
// the next 250 ms clock tick, not after the watchdog's two windows (stateStreamHealthy); a closed stream (onerror nulls
// stateStream) shows it at once. Otherwise the delay counts from the last frame or heartbeat this page received.
function minimapPushLive() {
  return !stateStreamWaiting.waiting() && stateStreamSeenStream === stateStream && Date.now() - stateStreamSeenAt < stateStreamHeartbeatMs;
}
function minimapPushAgeMs() {
  return stateStreamSeenAt > 0 ? Math.max(0, Date.now() - stateStreamSeenAt) : null;
}
function renderMinimapFreshness() {
  const element = $('#mapFreshness'),
    presence = minimapPresenceApi();
  if (!element || !presence) return;
  const ageMs = minimapPushAgeMs();
  if (ageMs === null) {
    element.textContent = '—';
    element.dataset.state = 'unknown';
    element.title = '小地圖資料即時性：等待資料';
    return;
  }
  if (minimapPushLive()) {
    element.textContent = '即時';
    element.dataset.state = 'live';
    element.title = '小地圖資料即時：推送連線正常';
    return;
  }
  element.textContent = `資料延遲 ${presence.formatFreshnessMs(ageMs)}`;
  element.dataset.state = 'stale';
  element.title = `小地圖距離上次收到推送 ${Math.round(ageMs)}ms`;
}
function startMinimapFreshnessClock() {
  if (minimapFreshnessTimer !== null) return;
  minimapFreshnessTimer = setInterval(renderMinimapFreshness, 250);
}
function updateMinimapTargets(live, options = {}) {
  const now = performance.now(),
    combatObserved = options.combatObserved ?? true,
    // I-43: stale only while the push stream is not live (minimapPushLive), not from a read's freshness.ageMs.
    pushLive = minimapPushLive(),
    playerStale = combatObserved && !pushLive;
  minimapCombatObserved = combatObserved;
  minimapPlayerStale = playerStale;
  // Position advances only in authoritative time on the same map; interpolation smooths received samples.
  const incomingAuthoritativeAt = Number(live?.freshness?.authoritativeAt),
    displayedAuthoritativeAt = Number(
      minimapLive?.freshness?.authoritativeAt ?? minimapLive?.updatedAt,
    );
  if (
    minimapLive?.map &&
    live?.map === minimapLive.map &&
    Number.isFinite(incomingAuthoritativeAt) &&
    Number.isFinite(displayedAuthoritativeAt) &&
    incomingAuthoritativeAt < displayedAuthoritativeAt
  ) {
    live = {
      ...live,
      playerX: minimapLive.playerX,
      playerY: minimapLive.playerY,
      updatedAt: minimapLive.updatedAt,
      freshness: minimapLive.freshness ?? live.freshness,
    };
  }
  const monsters = combatObserved && !playerStale ? live.monsters ?? [] : [],
    players = combatObserved && !playerStale ? live.players ?? [] : [],
    mapMonsterCount = Number(
      live.mapMonsterCount ?? mapInfoData?.maps?.[live.map]?.totalMonsters ?? 0,
    ),
    mapPlayerCount = Number(live.mapPlayerCount ?? 0),
    nextKeys = new Set(['self']);
  if (minimapLive?.map && minimapLive.map !== live.map) {
    minimapTracks.clear();
    minimapPlayerStale = false;
  }
  // STALE: authoritative state is delayed. Keep the last known terrain and
  // marker tracks on screen (the freshness banner shows 資料延遲) instead of
  // blanking the minimap. Only a genuine map change (cleared above) or an
  // unavailable map (OFFLINE) removes markers.
  const mapUnavailable = !live.map;
  if (mapUnavailable) minimapTracks.clear();
  const retainStale = !mapUnavailable
    && Boolean(playerStale)
    && Boolean(minimapLive?.map);
  noteMinimapDeliveryGap(live, now);
  if (!retainStale) {
    updateMinimapTrack('self', live.playerX, live.playerY, now);
    for (const monster of monsters) {
      const key = `monster:${monster.id}`;
      nextKeys.add(key);
      updateMinimapTrack(key, monster.x, monster.y, now);
    }
    for (const player of players) {
      const key = `player:${player.id}`;
      nextKeys.add(key);
      updateMinimapTrack(key, player.x, player.y, now);
    }
    for (const key of minimapTracks.keys())
      if (!nextKeys.has(key)) minimapTracks.delete(key);
  }
  const telemetryPosition = `${live.map ?? ''}:${Number(live.playerX ?? 0)}:${Number(live.playerY ?? 0)}`;
  const telemetryMoved = minimapTelemetryLastPosition !== telemetryPosition;
  if (
    webExperienceTelemetry.enabled &&
    webExperienceTelemetry.eligible &&
    webExperienceTelemetry.actions.has('minimap_marker_update') &&
    (now - minimapTelemetryLastAt >= 1000 || minimapTelemetryLastPosition === null)
  ) {
    sendWebExperienceTelemetry({
      actionId: 'minimap_marker_update',
      success: true,
      authoritySource: 'RATHENA_LIVE_STATUS',
    });
    minimapTelemetryLastAt = now;
    minimapTelemetryLastPosition = telemetryPosition;
  }
  // MINIMAP_FRESHNESS: the rendered marker's data age, not a user click. This
  // is what feeds dataAgeP50/P95/Max for the minimap in the health read model.
  if (
    webExperienceTelemetry.enabled &&
    webExperienceTelemetry.eligible &&
    webExperienceTelemetry.actions.has('minimap_freshness') &&
    telemetryMoved &&
    (now - minimapFreshnessTelemetryLastAt >= 1000 || minimapFreshnessTelemetryLastAt === 0)
  ) {
    // I-43: the same push-stream age the banner shows (time since the last frame or heartbeat), not a read's ageMs.
    const freshnessAgeMs = Number(minimapPushAgeMs() ?? NaN);
    const stale = !pushLive;
    sendWebExperienceTelemetry({
      actionId: 'minimap_freshness',
      success: !stale,
      stale,
      freshnessMs: Number.isFinite(freshnessAgeMs) ? freshnessAgeMs : null,
      durationMs: Number.isFinite(freshnessAgeMs) ? freshnessAgeMs : null,
      visibleDurationMs: Number.isFinite(freshnessAgeMs) ? freshnessAgeMs : null,
      playerPerceivedMs: Number.isFinite(freshnessAgeMs) ? freshnessAgeMs : null,
      errorCode: stale ? 'STALE_AUTHORITATIVE_STATE' : null,
      authoritySource: 'RATHENA_LIVE_STATUS',
    });
    minimapFreshnessTelemetryLastAt = now;
  }
  minimapLive = live;
  if (lastLiveHp !== null && live.hp < lastLiveHp) damageFlashUntil = now + 180;
  lastLiveHp = live.hp;
  $('#mapMonsterCount').textContent = String(
    Number.isFinite(mapMonsterCount) ? mapMonsterCount : 0,
  );
  $('#mapPlayerCount').textContent = String(
    Number.isFinite(mapPlayerCount) ? mapPlayerCount : 0,
  );
  $('#mapPosition').textContent = (live.map === undefined || live.map === null || live.map === '')
    ? '—'
    : mapFieldError
    ? `${mapDisplayName(live.map)} · ${mapFieldError}`
    : compactMinimapViewport()
      ? `${mapDisplayName(live.map)} (${live.playerX}, ${live.playerY})`
      : `${mapDisplayName(live.map)} (${live.playerX}, ${live.playerY}) · 視野怪物 ${retainStale ? (minimapLive?.monsters?.length ?? monsters.length) : monsters.length}${retainStale ? ' · 狀態更新延遲' : ''}`;
  $('#logMapPosition').textContent = logPositionLabel(live, mapFieldError);
  startMinimapFreshnessClock();
  renderMinimapFreshness();
  if (!minimapFrame) minimapFrame = requestAnimationFrame(paintMinimap);
}
function syncMinimapCanvas(canvas) {
  const available = Math.floor(canvas.closest('.minimap-wrap').clientWidth - 12);
  if (available < 240) return;
  const original = ensureOriginalMinimapManager()?.state(mapFieldName),
    originalWidth = Number(original?.entry?.width),
    originalHeight = Number(original?.entry?.height),
    useOriginal =
      original?.mode === 'RO_ORIGINAL' &&
      Number.isFinite(originalWidth) &&
      Number.isFinite(originalHeight),
    naturalWidth = useOriginal ? originalWidth : mapField?.width,
    naturalHeight = useOriginal ? originalHeight : mapField?.height;
  const width = available,
    ratio = naturalWidth && naturalHeight ? naturalHeight / naturalWidth : 1,
    height = Math.max(240, Math.round(width * ratio));
  canvas.style.height = `${height}px`;
  if (canvas.width !== width || canvas.height !== height) {
    canvas.width = width;
    canvas.height = height;
    minimapTerrain = null;
    minimapTerrainKey = '';
  }
}
function terrainLayer() {
  const key = `${mapFieldName}:${mapField?.width}:${mapField?.height}`;
  if (minimapTerrain && minimapTerrainKey === key) return minimapTerrain;
  const layer = document.createElement('canvas');
  layer.width = mapField.width;
  layer.height = mapField.height;
  const ctx = layer.getContext('2d');
  ctx.fillStyle = '#050805';
  ctx.fillRect(0, 0, layer.width, layer.height);
  ctx.fillStyle = '#617365';
  for (let y = 0; y < mapField.height; y++)
    for (let x = 0; x < mapField.width; x++)
      if (mapField.cells[y * mapField.width + x] & 1)
        ctx.fillRect(x, mapField.height - 1 - y, 1, 1);
  minimapTerrain = layer;
  minimapTerrainKey = key;
  return layer;
}
function paintMinimap(now) {
  minimapFrame = null;
  if (!minimapLive) return;
  if (now - minimapLastPaint < 30) {
    minimapFrame = requestAnimationFrame(paintMinimap);
    return;
  }
  minimapLastPaint = now;
  const live = minimapLive,
    canvas = $('#minimap');
  syncMinimapCanvas(canvas);
  const ctx = canvas.getContext('2d'),
    width = canvas.width,
    height = canvas.height;
  ctx.fillStyle = '#050805';
  ctx.fillRect(0, 0, width, height);
  if (mapField) {
    const originalApi = originalMinimapApi(),
      originalManager = ensureOriginalMinimapManager(),
      background = originalManager?.state(mapFieldName),
      sourceWidth =
        background?.mode === 'RO_ORIGINAL'
          ? Number(background.entry?.width)
          : mapField.width,
      sourceHeight =
        background?.mode === 'RO_ORIGINAL'
          ? Number(background.entry?.height)
          : mapField.height,
      baseRect = originalApi
        ? originalApi.fitRect(width, height, sourceWidth, sourceHeight)
        : { x: 0, y: 0, width, height },
      rect = originalApi
        ? originalApi.viewportRect(
            baseRect,
            mapField,
            { x: live.playerX, y: live.playerY },
            originalManager?.getZoom() ?? 1,
            { width, height },
          )
        : baseRect;
    ctx.imageSmoothingEnabled = true;
    if (background?.mode === 'RO_ORIGINAL' && background.image)
      ctx.drawImage(background.image, rect.x, rect.y, rect.width, rect.height);
    else
      ctx.drawImage(terrainLayer(), rect.x, rect.y, rect.width, rect.height);
    canvas.dataset.backgroundMode = background?.mode ?? 'COLLISION_MAP';
    canvas.dataset.fallbackReason = background?.reason ?? '';
    canvas.title =
      background?.mode === 'RO_ORIGINAL'
        ? 'RO 原廠彩色小地圖'
        : `碰撞地圖${background?.reason ? `：${background.reason}` : ''}`;
    const projected = (x, y) =>
      originalApi
        ? originalApi.worldMapCoordinate({ x, y }, mapField, rect)
        : { x: rect.x + x, y: rect.y + mapField.height - y };
    const point = (x, y, size, color) => {
      const pixel = projected(x, y);
      ctx.fillStyle = color;
      ctx.beginPath();
      ctx.arc(pixel.x, pixel.y, size / 2, 0, Math.PI * 2);
      ctx.fill();
    };
    const route = Array.isArray(live.route) ? live.route : [];
    for (const step of route) point(step.x, step.y, 2, '#fff2a8');
    for (const portal of live.portals ?? [])
      point(portal.x ?? portal.pos?.x, portal.y ?? portal.pos?.y, 6, '#ff9854');
    for (const npc of live.npcs ?? [])
      point(npc.x ?? npc.pos?.x, npc.y ?? npc.pos?.y, 5, '#c873ff');
    if (minimapCombatObserved) {
      for (const monster of live.monsters ?? []) {
        const position = sampleMinimapTrackInto(
          trackAt,
          minimapTracks.get(`monster:${monster.id}`),
          now,
        );
        point(
          position.x,
          position.y,
          monster.engaged ? 6 : 4,
          monster.engaged ? '#ff4f62' : '#f4a7d2',
        );
      }
    }
    const self = sampleMinimapTrack(minimapTracks.get('self'), now);
    const selfPixel = projected(self.x, self.y),
      selfX = selfPixel.x,
      selfY = selfPixel.y,
      presence = minimapPresenceApi();
    if (
      minimapCombatObserved &&
      !minimapPlayerStale &&
      presence &&
      Array.isArray(live.players)
    ) {
      const compact = compactMinimapViewport(),
        fontSize = compact ? 10 : 11,
        labelCandidates = [];
      for (const player of live.players) {
        const position = sampleMinimapTrackInto(
          trackAt,
          minimapTracks.get(`player:${player.id}`),
          now,
        );
        const playerPixel = projected(position.x, position.y),
          playerX = playerPixel.x,
          playerY = playerPixel.y;
        ctx.fillStyle = '#70b8ff';
        ctx.strokeStyle = '#0b2a45';
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.rect(playerX - 3, playerY - 3, 6, 6);
        ctx.fill();
        ctx.stroke();
        const name = String(player.name ?? '').trim();
        if (!name) continue;
        labelCandidates.push({
          key: `player:${player.id}`,
          text: name,
          x: playerX,
          y: playerY,
          distance: Math.hypot(playerX - selfX, playerY - selfY),
          markerSize: 6,
        });
      }
      const placements = presence.placePlayerLabels(labelCandidates, {
        width,
        height,
        fontSize,
        maxLabels: presence.maxPlayerLabels(window.innerWidth),
        margin: 2,
      });
      ctx.font = `${fontSize}px "Noto Sans TC", "Microsoft JhengHei", sans-serif`;
      ctx.textBaseline = 'middle';
      for (const placement of placements) {
        ctx.fillStyle = '#04121fdd';
        ctx.fillRect(placement.x, placement.y, placement.w, placement.h);
        ctx.strokeStyle = '#2f6ea5';
        ctx.lineWidth = 1;
        ctx.strokeRect(
          placement.x + 0.5,
          placement.y + 0.5,
          placement.w - 1,
          placement.h - 1,
        );
        ctx.fillStyle = '#dff0ff';
        ctx.fillText(placement.text, placement.x + 3, placement.y + placement.h / 2);
      }
    }
    point(
      self.x,
      self.y,
      performance.now() < damageFlashUntil ? 9 : 6,
      performance.now() < damageFlashUntil ? '#ff354a' : '#50ffb1',
    );
  }
  const moving = [...minimapTracks.values()].some((track) => now < track.until);
  if (moving || now < damageFlashUntil)
    minimapFrame = requestAnimationFrame(paintMinimap);
}
new ResizeObserver(() => {
  cancelAnimationFrame(minimapFrame);
  minimapFrame = requestAnimationFrame((now) => {
    minimapLastPaint = 0;
    if (!minimapLive) syncMinimapCanvas($('#minimap'));
    paintMinimap(now);
  });
}).observe($('#minimap').closest('.minimap-wrap'));
// G8L-211 S11-A: Native's sight lane (odin-sight-link.mjs). Nothing is loaded or allocated until the player's first open intent.
let odinSightLink = null, odinSightLoad = null, odinSightWanted = false;
// push-sweep V4: the server-wide 奧丁之眼維護 switch (state-sse-rollout.json odinEyeMaintenance), carried by the state stream's heartbeat (eyeMaint).
let odinEyeMaintFlag = false;
// G8L-211 plan B: Legacy's screen (odin-rbl-stage.mjs), the eye's only scene (R3: the self-written one is archived). No index (the tree is not
// deployed) or a failed load leaves the eye's 地圖準備中, and the Legacy modules are not even fetched.
// G8L-211 A1: the page reads the tree's scope.json (the scope, guardians and Legacy's lazyInit rows; tens of KiB), never the path index the server
// answers paths from (plan B.5, first load <= 512 KiB); a tree deployed before it has only index.json, read as before.
// ?v= is the first 12 hex of sha256(scope.json) (payloadOf(record).scope; test-g211-odin-rbl-closure.mjs checks it): the server keeps /ro/ for an hour
// (static-content.mjs) and asset-sw.js lets a URL with a query through, so a new tree is read at once; the bare name still answers.
// 12/02 C: the stage is one file (odin-rbl-bundle/, scripts/gen-odin-rbl-bundle.mjs: roBrowserLegacy's own release build, builder-web.mjs:102-160) and
// is asked once the game screen is up and the page is idle (scheduleOdinRblWarmup), with its worker and WebGL context; the unbundled modules stay
// the fallback. One load for both callers; a load that gave no stage is asked again by the next open intent.
let odinRblLoad = null;
function loadOdinRblStage() {
  return (odinRblLoad ??= Promise.resolve().then(() => fetch('/ro/client/rbl/scope.json?v=edff7b55bc35')).then(response => (response.ok ? response : fetch('/ro/client/rbl/index.json'))).then(response => (response.ok ? response.json() : null)).then(index => !index?.scope ? null
    : Promise.all([import('./odin-rbl-bundle/odin-rbl-stage.js').catch(() => import('./odin-rbl-stage.mjs')), index.guardians ? import('./lobby-stage.mjs') : null]).then(([{ createRblStage }, lobby]) => (odinRblStage = createRblStage({ scope: index.scope, mapAlias: index.mapAlias, tables: index.tables, guardians: index.guardians, guardian: () => lobby?.currentGuardian() ?? null, exploring: () => odinExploreField?.allowed === true,
      audioContext: pageAudioContext, volume: () => (audioPrefs.soundEnabled && !audioPrefs.muted ? audioPrefs.soundVolume / 100 * masterGain() : 0), selfLook: () => lastState?.character?.look,
      // The map's original track: the page's copy of mp3nametable (map-bgm.generated.js), the music setting and mute of the lobby's own music, and its element.
      music: { audio: () => { odinMusicTaken = true; return odinMusicAudio; },
        track: name => { const tracks = globalThis.roMapBgm?.tracks; return tracks && Object.hasOwn(tracks, name) ? tracks[name] : undefined; },
        volume: () => (audioPrefs.musicEnabled && !audioPrefs.muted && !serviceMusicActive ? audioPrefs.musicVolume / 100 * masterGain() : 0), lobby: () => $('#bgm'),
        lobbyOwns: map => musicImmersive || Object.hasOwn(userMapPlaylists, map) }, // hub-bgm: the user's lists (and 沉浸模式's, tw-bgm) stay the lobby's while the eye is open
      // R3: each piece the tree lacks (a layer Legacy skips, a map shown as 地圖準備中), once, on the page's render-health channel (as the eye's FX faults were).
      diagnose: (kind, file) => globalThis.playerWebObservability?.record('BROWSER_RENDER_HEALTH', `odin_rbl_missing_${kind}`, 1, 'count', { detail: String(file).slice(0, 160) }),
      enhance: () => gfxSetting(audioPrefs.gfxEnhance), glassStrength: () => audioPrefs.glassStrength, onGfxLevel: () => { gfxStepped = true; syncGfxControls(); }, // 畫面增強／擋風玻璃: the stage reads them each frame (odin-gfx.mjs, odin-glass.mjs)
      // G8L-211 resume-freeze: a new WebGL context after iOS took the old one (odin-rbl-context.mjs) wants a fresh base; no context at all reloads the page
      rebase: () => odinSightLink?.rebase?.(), onDead: () => location.reload(),
      onLoading: on => { odinMapLoading = on; odinExplore?.mapLoading(on); } }))))
    .catch(error => { console.warn('Odin Legacy stage unavailable', error); return null; })
    .then(stage => { if (!stage) odinRblLoad = null; return stage; }));
}
// R1c (使用者 12/06): an eye remembered open has Legacy build the character's map as soon as it is known, behind the logo when there is one, the way the
// bridge-hold film does (stage prime: Legacy loads behind its loading picture, Renderer/MapRenderer.js:193-232, :630-650); the base that follows enters it
// with no reload. The logo waits while it builds (opening-preload hold; no time cap, idle-splash.js STALL); a stage that failed or a map outside the tree does not hold.
function primeOdinMapEarly(map) {
  if (!map) return;
  odinEarlyMap = map;
  void loadOdinRblStage().then(stage => stage?.prime?.(map));
  holdLogoForOdin();
}
// web-perf-bisect r4 (user 12/09 「利用這個畫面去載該載的東西，讓下一頁不用再花力氣去載」): a hero away from the World Tree has its NPC looks in sight of
// the bridge's arrival decoded and packed behind the logo too (stage primeLooks), cached or not; the logo's bar counts them (their bytes) and waits.
let odinEarlyMap = null, odinEarlyLooks = false;
function primeHubLooksEarly() {
  odinEarlyLooks = true;
  void loadOdinRblStage().then(stage => stage?.primeLooks?.('g8l_hub'));
  holdLogoForOdin();
}
// The logo's hold (opening-preload hold): false, true (waiting, nothing to count) or { loaded, total } bytes of the looks under way.
function holdLogoForOdin() {
  globalThis.roOpeningPreload?.hold?.(() => {
    if (odinRblLoad === null) return false; // the stage failed: nothing holds
    if (odinRblStage === null) return true;
    return (odinEarlyLooks ? odinRblStage.looksAhead?.() ?? null : null) ?? (odinEarlyMap !== null && odinRblStage.mapState?.(odinEarlyMap) === 'loading');
  });
}
function scheduleOdinRblWarmup() {
  if (globalThis.navigator?.connection?.saveData) return; // the player asked for less data: the first open loads it, as before
  const warm = () => void loadOdinRblStage().then(stage => { try { stage?.warm?.(); } catch (error) { console.warn('Odin Legacy warm-up failed', error); } });
  if ('requestIdleCallback' in window) requestIdleCallback(warm, { timeout: 3000 });
  else setTimeout(warm, 1500); // iOS Safari has no requestIdleCallback
}
// G8L-211 town explore (odin-explore.mjs): the stick and the enter card, loaded with the eye; Native's last explore field waits for it.
// odinMapLoading: Legacy's stage is loading another map (createRblStage onLoading); the stick waits for it, as upstream's JoystickUI does.
let odinExplore = null, odinExploreLoad = null, odinExploreField = null, odinFullscreenLoad = null, odinMapLoading = false;
function loadOdinExplore() {
  // G8L-211 W3 (odin-fullscreen.mjs): the fully open eye's full-screen button, turn buttons, photo and video of Legacy's canvas.
  odinFullscreenLoad ??= import('./odin-fullscreen.mjs').then(({ createOdinFullscreen }) => createOdinFullscreen({ win: $('#log')?.closest('.combat-window'),
    canvas: () => odinRblStage?.canvas ?? null, left: () => { odinRblStage?.cameraReset?.(); setMusicImmersive(false); },
    immersive: on => { odinRblStage.immersive(on); setMusicImmersive(on); }, sound: pageAudioCopy, drone: () => odinRblStage?.drone?.() ?? null })).catch(error => { odinFullscreenLoad = null; console.warn('Odin full screen unavailable', error); });
  odinExploreLoad ??= import('./odin-explore.mjs').then(({ createOdinExplore }) => {
    odinExplore = createOdinExplore({ win: $('#log')?.closest('.combat-window'), charId: () => Number(lastState?.character?.charId ?? nativeLogCharacterId),
      viewerToken: () => globalThis.stateWriter?.token() ?? '', mapName: code => mapDisplayName(code), storage: globalThis.localStorage,
      camera: () => odinRblStage?.cameraDirection?.() ?? 0, arm: (ms, name) => odinRblStage?.exploreLoading?.(ms, name),
      look: (x, y) => odinRblStage?.cameraLook?.(x, y), zoom: px => odinRblStage?.cameraZoom?.(px), commands: globalThis.StateDelta?.commands,
      drone: () => odinRblStage?.drone?.() ?? null, // G8L-211 城鎮空拍機：開著時搖桿／WASD 送空拍機，不送角色指令（odin-explore.mjs）
      pick: (x, y) => odinRblStage?.explorePick?.(x, y) ?? null, mark: cell => odinRblStage?.exploreMark?.(cell), // G8L-211 explore touch: tap-to-walk, Legacy's GridSelector
      wipe: (x, y) => odinRblStage?.glassClaims?.(x, y) ?? false, // G8L-211 鏡頭玻璃層：起點在霧／水上＝擦、不轉鏡頭
      notify: code => { const text = globalThis.StateDelta?.knownReasonText?.(code); if (text) $('#automationNotice').textContent = text; } });
    odinExplore.update(odinExploreField);
    odinExplore.room(odinInRoom, ROOM_STICK_TEXT);
    odinExplore.mapLoading(odinMapLoading);
  }).catch(error => { odinExploreLoad = null; console.warn('Odin explore unavailable', error); });
}
// G8L-211 explore minimap (odin-minimap.mjs): Legacy's MiniMap in the eye's top-left corner while fully open, drawn in the stage's frame; the map
// pictures are the LOG minimap's (ensureOriginalMinimapManager, one load per map). odinMinimap.mount(container) is the full-screen container's mount point.
let odinMinimap = null, odinMinimapLoad = null;
function loadOdinMinimap() {
  odinMinimapLoad ??= import('./odin-minimap.mjs').then(({ createOdinMinimap }) => {
    odinMinimap = createOdinMinimap({ win: $('#log')?.closest('.combat-window'), storage: globalThis.localStorage,
      image: name => ensureOriginalMinimapManager()?.load(name).then(record => record?.image ?? null) ?? null });
  }).catch(error => { odinMinimapLoad = null; console.warn('Odin minimap unavailable', error); });
  void Promise.all([odinMinimapLoad, loadOdinRblStage()]).then(([, stage]) => { if (odinMinimap) stage?.minimap?.(odinMinimap.draw); });
}
function odinExploreState(fields) {
  if (fields !== null && !(fields && Object.hasOwn(fields, 'explore') && fields.explore !== null)) return; // absent = unchanged; null = trimmed, Native resends it
  odinExploreField = fields?.explore ?? null;
  odinExplore?.update(odinExploreField);
  // R1d: an explorable map (Native's explore.mapExplorable, eye open or not; allowed for a Native without it) locks the eye full;
  // a closed stream is not a map change (no unlock flicker).
  if (fields !== null) odinDamageView?.lockFull?.(odinExploreField?.mapExplorable === true || odinExploreField?.allowed === true);
}
// G8L-211 chat room P1: Native's chatroom field (rAthena sd->chatID). In a room the body cannot walk (clif_parse_WalkToXY pc_cant_act):
// the stick is locked and says why. Absent = unchanged; a closed stream is no room.
const ROOM_STICK_TEXT = '在聊天室中・離開後才能移動';
let odinInRoom = false;
function odinRoomState(fields) {
  if (fields !== null && !(fields && Object.hasOwn(fields, 'chatroom'))) return;
  odinInRoom = Boolean(fields?.chatroom);
  odinExplore?.room(odinInRoom, ROOM_STICK_TEXT);
}
function odinSightIntent(on) {
  odinSightWanted = on;
  if (on) odinEyeSeen = true;
  if (on) { loadOdinExplore(); loadOdinMinimap(); }
  // odin-smooth B: the map's files are asked for as the button is pressed, not when Native's base arrives (in the cache already: nothing is sent).
  if (on && lastState?.character?.map) globalThis.roOpeningPreload?.map(lastState.character.map, true);
  if (odinSightLink) { odinSightLink.setWanted(on); return; }
  if (!on) return;
  odinSightLoad ??= import('./odin-sight-link.mjs').then(async ({ createOdinSightLink }) => {
    await loadOdinRblStage(); // before the lane: its first session already has the stage (null when the tree is absent)
    odinSightLink = createOdinSightLink({
      charId: () => Number(lastState?.character?.charId ?? nativeLogCharacterId),
      viewerToken: () => globalThis.stateWriter?.token() ?? '',
      ready: () => stateStream?.fullSeen === true,
      closeView: () => odinDamageView?.closeKeepingIntent(),
      changed: () => odinDamageView?.sightChanged?.(),
      notify: code => { $('#automationNotice').textContent = globalThis.StateDelta?.knownReasonText?.(code) ?? '這次操作沒有完成，請稍後再試'; },
      trace: (metric, value, context) => globalThis.playerWebObservability?.record('ODIN_SIGHT', metric, value, 'count', context),
      commands: globalThis.StateDelta?.commands,
      eye: () => odinDamageView, selfLv: () => lastState?.character?.baseLevel, // S16-B: state cues go to the mounted eye; the own level is the state push's (PLAN 1.12)
      rbl: () => odinRblStage?.open() ?? null, // plan B: each session's packet feed; its close leaves and frees Legacy's map
      brokenChanged: () => odinDamageView?.maintenanceChanged?.(),
      // retries used up (was: the player pressed 重試, 'map_wait_retry'): once per give-up, so Control sees how often it happens
      gaveUp: () => globalThis.playerWebObservability?.record('ODIN_SIGHT', 'map_wait_retry', 1, 'count', { exhausted: true, loading: odinRblStage?.loading?.() === true }),
    });
    odinSightLink.setWanted(odinSightWanted);
  }).catch(error => {
    odinSightLoad = null; // The next open intent asks for the module again.
    globalThis.playerWebObservability?.record('ODIN_SIGHT', 'link_load_failed', 1, 'count', {});
    console.warn('Odin sight link unavailable', error);
  });
}
globalThis.roOdinSight = Object.freeze({
  view: t => odinSightLink?.view(t), // Undefined until the first open intent: rift-core's CLOSED_VIEW is not even loaded before that.
  isOpen: () => odinSightLink?.isOpen() === true,
  tick: t => odinSightLink?.tick(t),
  accepting: () => odinSightLink?.accepting() === true,
  state: fields => { odinSightLink?.state(fields); odinExploreState(fields); odinRoomState(fields); },
  frame: (frame, at, raw) => odinSightLink?.frame(frame, at, raw),
  streamClosed: () => { odinSightLink?.streamClosed(); odinExploreState(null); odinRoomState(null); },
  exploreAllowed: () => odinExploreField?.allowed === true, // chat-room.mjs: a room opens where Native allows exploring (standby, eye open)
  // push-sweep V4: the heartbeat's switch; a change closes an open eye and flips the button (odin-eye.js maintenanceChanged).
  maintenanceFlag: on => { if (on === odinEyeMaintFlag) return; odinEyeMaintFlag = on; odinDamageView?.maintenanceChanged?.(); },
  diagnostics: () => odinSightLink?.diagnostics() ?? null,
  states: () => odinSightLink?.stateDiagnostics() ?? null, // S16-B: what the state layer applied, placed and skipped (odin-sight-states diagnostics)
});
globalThis.roOdinEye?.mount({
  onIntent: on => { if (on) primeOdinMusic(); odinSightIntent(on); },
  sightActive: () => globalThis.roOdinSight?.isOpen() ?? true,
  sightFrame: t => globalThis.roOdinSight?.tick(t),
  sight: t => globalThis.roOdinSight?.view(t),
  timeline: () => combatLogReady.then(log => log.timeline),
  combatIdentity: () => ({ charId: lastState?.character?.charId, heroId: gameEntryBootstrap?.character?.accountId, session: globalThis.stateWriter?.token() }),
  clearDamage: () => combatCueSinks?.damage.clear(),
  prepareDamage: () => combatCueSinks?.damage.prepareEye(),
  releaseDamage: () => combatCueSinks?.damage.releaseEye(),
  onMount: view => { odinDamageView = view; },
  legacyScene: () => odinRblStage, // plan B: Legacy's screen, the scene while it is active (odin-eye.js legacy)
  // r9 (user 12/10): the loading page's bar is the travel hold's share (loadShare: the preload's real bytes and Legacy's own progress), 100 only once the
  // stage shows the map (ready: loaded, drawn, its reveal's hold over).
  scenePercent: () => (odinRblStage ? loadShare(odinRblStage, odinRblStage.ready()) : 0),
  // odin-smooth B: the open asked for is still on its way to a first frame (stage or lane loading, no base yet, map loading): the eye holds its shatter.
  sceneWait: () => odinSightWanted && odinRblLoad !== null && (odinSightLink === null || odinRblStage?.waiting() === true),
  // push-sweep V4 (12/15 ruling, user R3): no button and nothing sent on its own. The wait screen says what the sight link is really doing
  // (odin-sight-link status: 連線中 / 重新連線中（第 N 次）); retries used up or the server-wide switch on -> 維護中 (odin-eye.js maintenance).
  sceneStatus: () => (odinSightWanted ? (odinSightLink?.status() ?? '連線中') : null),
  maintenance: () => odinEyeMaintFlag || odinSightLink?.broken() === true,
  playEffect: (wav, tick, valid, cell, state) => state ? combatCueSinks?.effectSound.playState(wav, tick, valid, cell) : combatCueSinks?.effectSound.play(wav, tick, valid, cell),
  soundCell: (entity, view) => combatCueSinks?.soundCell(entity, view) ?? null,
  selfId: () => gameEntryBootstrap?.character?.accountId,
  live: () => minimapLive,
  observed: () => minimapCombatObserved && !minimapPlayerStale,
  position: (key) => (minimapTracks.has(key) ? sampleMinimapTrack(minimapTracks.get(key), performance.now()) : null),
});
function renderMinimap(live, options = {}) {
  if (!live) return;
  ensureMap(live.map);
  updateMinimapTargets(live, options);
  syncMapInfoToLive(live);
}

function applyObservationPolicy(policy) {
  const incoming = policy?.interests;
  if (!incoming) return;
  observationPolicy = Object.fromEntries(
    Object.values(ObservationInterest).map((interest) => [
      interest,
      { ...DEFAULT_OBSERVATION_POLICY[interest], ...(incoming[interest] ?? {}) },
    ]),
  );
}

// G8L-285: all combat rows arrive on the shared Native state stream.
function closeCombatStream() {}
function restartCombatDelivery() {}

// G8L-211 P1-F: while the 角色 overlay (top-bar.mjs, the old 能力 / 技能 pages) is open the page is watched as the inventory page.
function currentWebInterest() {
  if (!authenticated || $('#game').classList.contains('hidden'))
    return ObservationInterest.NO_WEB;
  if (document.visibilityState !== 'visible') return ObservationInterest.HIDDEN;
  const activeTab = document.querySelector('[data-tab].active')?.dataset.tab;
  if (activeTab === 'hunt' && ($('#worldMapOverlay').classList.contains('hidden') || travelInterestEarly))
    return ObservationInterest.COMBAT_PAGE;
  if (activeTab === 'quests') return ObservationInterest.QUEST_PAGE;
  if (characterSheetOpen || ['equipment', 'inventory'].includes(activeTab))
    return ObservationInterest.INVENTORY_PAGE;
  if (activeTab) return ObservationInterest.OTHER_GAME_PAGE;
  return ObservationInterest.IDLE_PAGE;
}

function currentWebViewMode(interest = currentWebInterest()) {
  if (interest === ObservationInterest.NO_WEB) return 'hidden';
  if (interest === ObservationInterest.HIDDEN) return 'hidden';
  return interest === ObservationInterest.COMBAT_PAGE ? 'high' : 'low';
}

function policyForInterest(interest = currentWebInterest()) {
  return observationPolicy[interest] ?? observationPolicy.IDLE_PAGE;
}

async function reportWebPresence(interest = currentWebInterest(), keepalive = false, timeoutMs = 12000) {
  if (!authenticated || stateStreamSession?.isTaken()) return;
  const deadline = globalThis.CommandTracking.httpDeadline({timeoutMs}), token = stateStreamSession?.connect?.().token ?? '';
  try {
    const {requestResponseJson} = await deadline.load(() => import('/http-read.mjs?v=g211-w2-f-http'));
    await requestResponseJson(fetch, '/api/web-presence', {
      method: 'POST', cache: 'no-store', keepalive, timeoutMs, deadline, decode: null,
      headers: { 'content-type': 'application/json', 'x-state-token': token },
      body: JSON.stringify({viewerId: webViewerId, interest, mode: currentWebViewMode(interest)}),
    });
  } catch {} finally {deadline.close();}
}

// G8L-211: no web-activity heartbeat and no presence lease. Presence is exactly the live state-stream connection on the
// server; this page only reports a change of interest / visibility (a user action), and the connection's close ends it.

// MINIMAP POSITION DELIVERY. The authoritative position arrives on the state stream (Native full/delta fields);
// no position request is scheduled. Old/new is decided by Native epoch+seq only (state-delta.js).

const stateStreamHeartbeatMs = 15_000;
let stateStream = null,
  stateStreamSeenAt = 0,
  stateStreamSeenStream = null;
  // One active web connection per character; 'taken' means another window took the character over.
stateStreamSession = globalThis.StateDelta?.createStreamSession(() => crypto.randomUUID()) ?? {
    isTaken: () => false,
    // Writes must send the same token the stream subscribed with, or the server refuses them as another tab.
    token: null,
    connect() { this.token ??= crypto.randomUUID(); return { token: this.token, resume: false }; },
    markTaken() {},
    takeOver() { this.token = null; },
  };
function showStateStreamTaken(visible) {
  $('#stateStreamTakenDialog')?.classList.toggle('hidden', !visible);
  if (visible) $('#stateStreamTakenContinue')?.focus();
}
function stateStreamTakenOver() {
  resetAppCommandScope();
  if (typeof stateDeltaClient !== 'undefined') stateDeltaClient?.release?.();
  stateStreamSession.markTaken(); stateStreamWaiting.cancel();
  import('./odin-hunt-diary.mjs').then(({ pauseDiary }) => pauseDiary(true)).catch(() => {}); // taken by another window: a normal end for the crash diary (odin-hunt-diary.mjs), not a crash
  closeStateStream();
  stateStreamResubscribe?.reset();
  connectionLock?.restored();
  closeCombatStream();
  afkLabelHold?.cancel?.();
  clearInterval(streamWatchdog);
  streamWatchdog = null;
  showStateStreamTaken(true);
}
function continueHere() {
  if (!stateStreamSession.isTaken()) return;
  stateStreamSession.takeOver();
  import('./odin-hunt-diary.mjs').then(({ pauseDiary }) => pauseDiary(false)).catch(() => {});
  stateDeltaClient?.suspend();
  showStateStreamTaken(false);
  restartStatePolling();
  void loadSocialOnce();
}
$('#stateStreamTakenContinue')?.addEventListener('click', continueHere);
// Belt for the inert root: anything that still reaches the document while locked (programmatic clicks, hotkeys, stray forms) is dropped.
for (const type of ['click', 'dblclick', 'pointerdown', 'submit', 'keydown', 'keypress', 'keyup', 'input', 'change'])
  document.addEventListener(
    type,
    (event) => {
      if (!connectionLock?.isLocked()) return;
      const overlay = $('#connectionLock');
      event.preventDefault();
      if (!overlay?.contains?.(event.target)) event.stopImmediatePropagation();
      else if (type === 'keydown' && event.key === 'Tab') overlay.focus?.();
    },
    true,
  );
function stateStreamHealthy() {
  return Boolean(stateStream?.readyState === 1 && Date.now() - stateStreamSeenAt < globalThis.StateDelta.connectionHealth.silenceMs);
}
function closeStateStream() {
  if (typeof stateDeltaClient !== 'undefined') stateDeltaClient?.release?.();
  if (typeof stateStreamShown !== 'undefined') stateStreamShown.clear(); // tests that lift these functions alone have no probe
  if (typeof commandReplayClient === 'function') commandReplayClient.value?.closed?.(); stateStream?.close(); stateStream = null;
  globalThis.roOdinSight?.streamClosed?.();
}
function closeStateStreamTemporarily() {
  if (typeof stateStreamShown !== 'undefined') stateStreamShown.clear();
  if (typeof commandReplayClient === 'function') commandReplayClient.value?.closed?.(true); stateStream?.close(); stateStream = null;
  globalThis.roOdinSight?.streamClosed?.();
}
const stateStreamWaiting = globalThis.StateDelta.createFullWait({
  onWaiting: () => { connectionLock?.waiting(); },
});
// PK-W3 R3: shown and still silent after shownMs, the stream the phone cut while hidden is dropped as the watchdog drops a quiet
// one: lock, then the backoff's reconnect with full=1 (once; the backoff owns any further try). Armed only on a live stream; every
// close (takeover included) clears it.
const stateStreamShown = globalThis.StateDelta.createShownProbe({ onSilent: () => {
  stateDeltaClient?.suspend();
  closeStateStreamTemporarily();
  connectionDropped();
} });
// A dropped push stream locks the screen and backs off; full unlocks, 30 s returns to login.
function paintConnectionLock({ locked, attempts }) {
  const overlay = $('#connectionLock');
  if (!overlay) return;
  const count = $('#connectionLockCount');
  if (count) count.textContent = String(Math.max(1, attempts));
  overlay.classList.toggle('hidden', !locked);
  setConnectionLockInert(locked);
  if (locked) overlay.focus?.();
}
const connectionLockInerted = [];
function setConnectionLockInert(on) {
  if (!on) {
    for (const node of connectionLockInerted.splice(0)) {
      node.inert = false;
      node.removeAttribute?.('aria-hidden');
    }
    return;
  }
  const overlay = $('#connectionLock');
  for (const node of [...(document.body?.children ?? [])]) {
    if (node === overlay || node.inert || /^(SCRIPT|STYLE|LINK)$/.test(node.tagName)) continue;
    node.inert = true;
    node.setAttribute?.('aria-hidden', 'true');
    connectionLockInerted.push(node);
  }
}
connectionLock = globalThis.StateDelta?.createConnectionLock({
  setTimer: (fn, ms) => setTimeout(fn, ms),
  clearTimer: (id) => clearTimeout(id),
  isVisible: () => document.visibilityState !== 'hidden',
  onChange: paintConnectionLock,
  onTimeout: () => { closeStateStream(); stateStreamResubscribe?.reset(); location.assign('/?disconnected=1'); },
});
const stateStreamResubscribe = globalThis.StateDelta?.createResubscriber({
  reopen: () => {
    openStateStream(stateDeltaClient?.lastId() ?? null);
  },
  isVisible: () => document.visibilityState !== 'hidden',
  setTimer: (fn, ms) => setTimeout(fn, ms),
  clearTimer: (id) => clearTimeout(id),
});
function connectionDropped(retryAfterMs = 0, capacity = false) {
  stateStreamWaiting.cancel();
  if (!connectionLock || connectionLock.isExpired?.() || stateStreamSession.isTaken()) return;
  setInventoryLoading(true);
  if (capacity) connectionLock.capacity(); else connectionLock.lost();
  if (!connectionLock.isExpired?.()) stateStreamResubscribe?.start(retryAfterMs);
}
// G8L-211: pushed full/delta apply directly; reconnect carries lastEventId.
// Set by the apply callbacks below when a pushed frame could not be applied to the screen; read by the stream listeners.
let pushApplyFailed = false;
const stateDeltaClient = globalThis.StateDelta?.createDeltaClient({
  getState: () => lastState,
  apply: (partial) => {
    // G8L-211: Native #55 pushes slot metadata; no follow-up state read.
    if (!applyPushed(partial)) pushApplyFailed = true;
  },
  fullState: (body) => { if (!applyPushed(body)) pushApplyFailed = true; },
  flashSupply: () => afkLabelHold?.flash(),
  reconnect: (id) => reopenStateStream(id),
});
function reopenStateStream(lastId) {
  if (stateStreamWaiting.waiting()) return;
  closeStateStreamTemporarily();
  // A resync / gap / epoch event that reaches a background tab does not reconnect: the screen locks and waits for visibilitychange.
  if (document.hidden) {
    stateDeltaClient?.suspend();
    connectionDropped();
    return;
  }
  openStateStream(lastId);
}
// Hidden pauses recovery; foreground resumes once, respecting Retry-After.
document.addEventListener('visibilitychange', () => {
  if (document.hidden) {
    stateStreamShown.clear();
    stateStreamResubscribe?.hidden();
    connectionLock?.pause();
  } else if (!stateStreamSession.isTaken()) {
    if (connectionLock?.isLocked()) {
      closeStateStreamTemporarily();
      const retryRemaining = stateStreamResubscribe?.retryRemaining?.() ?? 0;
      stateStreamResubscribe?.reset();
      connectionLock.resume();
      if (retryRemaining > 0) stateStreamResubscribe?.start(retryRemaining);
      else openStateStream(stateDeltaClient?.lastId() ?? null);
    } else if (!stateStream) stateStreamResubscribe?.visible();
    else if (!stateStreamWaiting.waiting()) stateStreamShown.shown(); // a waiting stream keeps the watchdog's 30 s, as before PK-W3
  }
});
// Opt-in per-hop trace (set globalThis.STATE_LATENCY_TRACE = true): Native send -> browser receive -> applied.
const traceStatePush = globalThis.StateDelta.traceStatePush;
// G8L-211 W2-B C8 (指令結果推送合約 v0.4 §9.2): one read of each pending command when pushed results may have been lost
// (first full after open, a new Native epoch, a full marked cr:1, a command frame with lost>0). Never on a timer.
function commandReplayClient() {
  const delta = globalThis.StateDelta;
  if (!delta?.createCommandReplay) return null;
  return (commandReplayClient.value ??= delta.createCommandReplay({
    bus: delta.commands, charId: () => Number(lastState?.character?.charId),
    abandon: (charId, commandId, options) => globalThis.CommandTracking.httpModule(() => import('/command-post.mjs?v=g211-w2-fix21'),
      ({abandonCommand}, deadline) => abandonCommand(charId, commandId, {...options, deadline}), options),
    read: (charId, commandId, options = {}) => globalThis.CommandTracking.httpModule(() => import('/http-read.mjs?v=g211-w2-fix11'), async ({readResponseJson}, deadline) => {
      const {response, data} = await readResponseJson(fetch, `/api/ro/agents/${charId}/ownership/commands/${commandId}`, {...options, deadline, cache: 'no-store', credentials: 'same-origin'});
      if (!response.ok) throw Object.assign(new Error('COMMAND_READ_FAILED'), {status: response.status, retryAfterMs: globalThis.StateDelta.retryAfterMs(response.headers.get('retry-after'))});
      return data.command ?? null;
    }, options),
  }));
}
function openStateStream(lastId = stateDeltaClient?.lastId() ?? null) {
  if (stateStreamWaiting.expireIfDue() || connectionLock?.isExpired?.()) return;
  const interest = currentWebInterest();
  if (stateStreamSession.isTaken()) return;
  if (stateStreamResubscribe?.waiting()) return;
  if (document.hidden && connectionLock?.isLocked()) return;
  // PK-W3: an interest change (tab, character sheet, world map, hidden/shown) is POST /api/web-presence on this same stream.
  if (stateStream) return;
  closeStateStreamTemporarily();
  if (typeof EventSource !== 'function' || interest === ObservationInterest.NO_WEB) {
    stateStreamResubscribe?.reset();
    connectionLock?.restored();
    return;
  }
  const { token, resume } = stateStreamSession.connect();
  setInventoryLoading(true);
  const lastCid = stateDeltaClient?.lastCid();
  const stream = new ((typeof fetch === 'function' && globalThis.StateDelta?.StateEventSource) || EventSource)(
    `/api/state-stream?view=lean&interest=${encodeURIComponent(interest)}&delta=1&token=${encodeURIComponent(token)}&viewer=${encodeURIComponent(webViewerId)}` +
      (resume ? '&resume=1' : '') +
      (resume && lastId ? `&lastEventId=${encodeURIComponent(lastId)}` : '') +
      (resume && lastId && lastCid ? `&lastCid=${encodeURIComponent(lastCid)}` : '') +
      (connectionLock?.isLocked() || inventoryLoading ? '&full=1' : ''),
  );
  stateStream = stream;
  stream.openedAt = Date.now(); // watchdog grace only; never a receive/liveness watermark
  (typeof commandReplayClient === 'function' ? commandReplayClient() : null)?.opened();
  const heard = () => {
    stateStreamSeenAt = Date.now();
    stateStreamSeenStream = stream;
    stream.heard = true;
    if (typeof stateStreamShown !== 'undefined') stateStreamShown.clear(); // any frame: the stream is alive
  };
  // Before the entry body lands (pageshow opened the stream first) lastState has no character yet: the entered one is the
  // bootstrap's, as for combat/sight (nativeLogCharacterId). Dropping that first full left the page loading for good (R86c ⑥).
  const seen = (type, event) => {
    const data = globalThis.StateDelta.connectionHealth.receive(type, event.data, lastState?.character?.charId ?? entryCharacterId());
    if (!data) return null;
    heard();
    return data;
  };
  stream.addEventListener('heartbeat', (event) => {
    if (stateStream !== stream || stateStreamSession.isTaken()) return;
    try {
      const data = seen('heartbeat', event);
      if (!data) return;
      stateDeltaClient?.handle('heartbeat', data);
      globalThis.roOdinSight?.maintenanceFlag?.(data.eyeMaint === 1); // 12/15: the server-wide 奧丁之眼維護 switch rides the heartbeat
      if (Number.isFinite(data.timestamp) && data.epoch === undefined && data.seq === undefined) {
        stateStreamSession.degrade?.(); stateStreamWaiting.start(stream);
      }
    } catch {}
  });
  // A Native gone is not a disconnect: the stream is live and Native answered that the character is not on the map-server
  // (NOT_RESIDENT: not loaded yet / map-server restarting; FORGET: logged out). Like roBrowser waiting for its map data: no
  // lock, no resubscribe, no timer and no state read (only parked command UUIDs reconcile); Native sends the full once resident, and that
  // full ends the state. No deadline (only the character is waited on); the player can log the character in, pick another
  // or leave. Only the stream closing (onerror) or a takeover is a disconnect. The player sees no extra status text: the
  // character status keeps Native's last behavior; cold entry keeps the existing loading UI until Native sends behavior.
  // A reconnect gets the relay's copy of that gone ('dup') only while the hub is up, so it lifts the lock; hub down: 30 s rule.
  for (const type of ['full', 'delta', 'resync', 'gone'])
    stream.addEventListener(type, (event) => {
      if (stateStream !== stream || stateStreamSession.isTaken() || (type === 'full' && stateStreamWaiting.expireIfDue())) return;
      const receivedAt = Date.now();
      let result = null;
      let data = null;
      pushApplyFailed = false;
      try {
        data = seen(type, event);
        if (!data) return;
        result = stateDeltaClient?.handle(type, data);
        if (result === 'full') stream.fullSeen = true;
        if (result === 'full' && Number.isFinite(data.ts)) globalThis.roServerTime = { serverMs: data.ts, localMs: performance.now() }; // G8L-211 畫面增強 R6：日夜用伺服器時刻（odin-gfx-stage.mjs serverNow），不看手機時鐘
        // Only a frame the delta client accepted: a duplicate or a gap must not bring an old eye value back.
        if (result === 'full' || result === 'applied') globalThis.roOdinSight?.state?.(data.f);
        if (result === 'full' || result === 'applied') globalThis.ChatRoom?.state(data.f); // G8L-211 chat room P1: the chatroom field opens / closes the room window
        if (!pushApplyFailed && type === 'full' && result === 'full' &&
            Array.isArray(data.f?.inv?.d))
          setInventoryLoading(false);
      } catch (error) {
        console.error('state push frame failed', type, error);
        if (typeof reportPushApplyFailure === 'function') reportPushApplyFailure('PUSH_FRAME_FAILED', error);
      }
      if (type === 'full' && result === 'full' && pushApplyFailed) pushApplyFailed = false;
      const validFull = type === 'full' && result === 'full', finishedWaiting = validFull && stateStreamWaiting.waiting();
      if (validFull || type === 'gone') stateStreamSession.accepted?.();
      if (validFull) (typeof commandReplayClient === 'function' ? commandReplayClient() : null)?.full(data);
      if (validFull) { stateStreamWaiting.cancel(); stateStreamResubscribe?.reset(); if (typeof reportHuntDiary === 'function') reportHuntDiary(); }
      if (globalThis.STATE_LATENCY_TRACE) traceStatePush(type, event, receivedAt);
      if (validFull) { connectionLock?.restored(); if (finishedWaiting) restartStatePolling({ loadQuest: false }); }
      else if (type === 'gone' && (result === 'gone' || (result === 'dup' && stateDeltaClient?.goneReason())) && stateStream === stream) {
        if (result === 'gone') (typeof commandReplayClient === 'function' ? commandReplayClient() : null)?.gone?.();
        stateStreamWaiting.cancel(); stateStreamResubscribe?.reset(); connectionLock?.restored();
        if (stateDeltaClient?.behavior(lastState?.character?.charId)?.running === false) setAfkStatus('待機中');
      }
    });
  stream.addEventListener('patch', (event) => {
    if (stateStream !== stream || stateStreamSession.isTaken()) return;
    try {
      const data = seen('patch', event);
      if (data) stateDeltaClient?.handle('patch', data);
    } catch {}
  });
  // Sight has its own envelope and no state seq (sight-contract.md §6.1). A closed eye drops the frame before parsing it.
  stream.addEventListener('sight', (event) => {
    if (stateStream !== stream || stateStreamSession.isTaken() || globalThis.roOdinSight?.accepting?.() !== true) return;
    let data;
    try {data = JSON.parse(event.data);} catch {return;}
    if (!data || typeof data !== 'object' || Array.isArray(data) || !(nativeLogCharacterId > 0) || Number(data.cid) !== Number(nativeLogCharacterId)) return;
    heard();
    globalThis.roOdinSight.frame(data, performance.now(), event.data);
  });
  // G8L-211 17: with the eye closed Native sends only the viewer's own use / cast rows (DECISIONS 11/04 18:09): a sound and nothing else.
  stream.addEventListener('sight', (event) => {
    if (stateStream !== stream || stateStreamSession.isTaken() || globalThis.roOdinSight?.accepting?.() === true || !ownSkillSound) return;
    if (typeof event.data !== 'string' || !(event.data.includes('"e":"use"') || event.data.includes('"e":"cast"'))) return;
    let data;
    try {data = JSON.parse(event.data);} catch {return;}
    if (!data || typeof data !== 'object' || Array.isArray(data) || !(nativeLogCharacterId > 0) || Number(data.cid) !== Number(nativeLogCharacterId)) return;
    heard();
    ownSkillSound.frame(data);
  });
  stream.addEventListener('combat', (event) => {
    if (stateStream !== stream || stateStreamSession.isTaken()) return;
    // Combat has its own character before state full. Receipt must not wait for module loading or rendering.
    let data;
    try {data = JSON.parse(event.data);} catch {return;}
    if (!data || typeof data !== 'object' || Array.isArray(data) || !(nativeLogCharacterId > 0) || Number(data.cid) !== Number(nativeLogCharacterId)) return;
    heard();
    const generation = nativeLogGeneration;
    void combatLogReady.then(log => {
      if (stateStream !== stream || stateStreamSession.isTaken() || generation !== nativeLogGeneration) return;
      const result = log.handle(data, {
        characterId: nativeLogCharacterId, generation, taken: stateStreamSession.isTaken(),
      });
      if (['base', 'ev', 'gap'].includes(result)) {
        nativeLogSyncedAt = Date.now();
        renderNativeLogFreshness();
      }
    }).catch(error => console.error('combat push frame failed', error));
  });
  // Item facts of the bag slots (P-INVHYDRATE): remembered by item id, no seq and no render of their own unless a shown slot lacks them.
  stream.addEventListener('itemfacts', (event) => {
    if (stateStream !== stream || stateStreamSession.isTaken()) return;
    try {
      const data = seen('itemfacts', event);
      if (data) stateDeltaClient?.handle('itemfacts', data);
    } catch {}
  });
  // Native #55 command rows go directly to the transaction waiters.
  stream.addEventListener('command', (event) => {
    if (stateStream !== stream || stateStreamSession.isTaken()) return;
    try {
      const data = seen('command', event);
      if (!data) return;
      globalThis.StateDelta?.commands?.deliver(data);
      if (Number(data.lost) > 0) (typeof commandReplayClient === 'function' ? commandReplayClient() : null)?.lost();
      void reconcilePendingStatCommands();
    } catch {}
  });
  for (const type of ['social','gameplay','voice','service','mail','diary']) stream.addEventListener(type, event => {
    if (stateStream !== stream || stateStreamSession.isTaken()) return;
    try {
      const data = seen(type, event);
      if (!data) return;
      if (type === 'social') {
        socialCursor = data.cursor ?? socialCursor;
        if (data.capabilities) {
          // The in-flight HTTP read now carries an older capability snapshot; mark it by counting the push (globalThis keeps loadSocialOnce free of extra top-level names).
          globalThis.socialCapabilityPushes = (globalThis.socialCapabilityPushes ?? 0) + 1;
          chatCapabilities = data.capabilities; applyChatReadiness(true, null, true);
        }
        renderSocialDelta(data.events ?? [], data.reset === true);
      }
      if (type === 'gameplay') renderEventDelta(data.lines ?? [], data.reset === true);
      if (type === 'service') {
        if (data.state) applyPushed(typeof stateDeltaClient === 'undefined' ? data.state : stateDeltaClient.authoritative(data.state, null, true));
        // C7: a service frame's command row is handled like a command frame.
        if (data.command) { globalThis.StateDelta?.commands?.deliver(data); if (typeof reconcilePendingStatCommands === 'function') void reconcilePendingStatCommands(); }
      }
      if (type === 'diary' && data.diary) {
        persistentLifeState.charId = Number(data.characterId);
        persistentLifeState.data = data.diary;
        renderPersistentLife();
      }
      window.dispatchEvent(new CustomEvent(`native:${type}`, {detail: data}));
    } catch (error) { console.error('Native auxiliary push apply failed', error); }
  });
  stream.addEventListener('taken', () => {
    if (stateStream === stream) stateStreamTakenOver();
  });
  stream.addEventListener('reject', (event) => {
    if (stateStream !== stream || stateStreamSession.isTaken()) return;
    stateStreamSession.rejected?.();
    $('#automationNotice').textContent = '連線名額已滿，稍後自動重試';
    // The server ends this stream after the frame; retryMs (5-10 s) is the floor of the gated reconnect (G8L-211 P0 F167).
    let retryMs = 0;
    try { retryMs = Math.min(60_000, Math.max(0, Number(JSON.parse(event.data).retryMs) || 0)); } catch {}
    stateDeltaClient?.suspend();
    closeStateStreamTemporarily();
    connectionDropped(retryMs, true);
  });
  stream.onerror = (error) => {
    if (stateStream !== stream || stateStreamSession.isTaken()) return;
    stateDeltaClient?.suspend();
    closeStateStreamTemporarily();
    connectionDropped(error?.retryAfterMs ?? 0, error?.status === 429 || error?.status === 503); // 503 and 429 carry Retry-After (StateEventSource)
  };
}
function restartStatePolling({ loadQuest = true } = {}) {
  clearInterval(streamWatchdog);
  streamWatchdog = null;
  if (!authenticated || $('#game').classList.contains('hidden'))
    return closeStateStream();
  if (stateStreamSession.isTaken() || stateStreamWaiting.expireIfDue()) return;
  const interval = policyForInterest().statePollMs;
  if (!interval) return stateStreamWaiting.waiting() ? openStateStream() : undefined; // hidden: the stream stays, no watchdog
  openStateStream();
  // G8L-211: nothing here reads /api/state on a timer; silence detection only.
  streamWatchdog = setInterval(() => {
    if (stateStreamSession.isTaken() || (connectionLock?.isLocked() && !stateStreamWaiting.waiting())) return;
    if (stateStream?.readyState === 1 && (stateStream.heard || Date.now() - stateStream.openedAt >= globalThis.StateDelta.connectionHealth.silenceMs) && !stateStreamHealthy()) {
      stateDeltaClient?.suspend();
      closeStateStreamTemporarily();
      connectionDropped();
    }
  }, interval);
  // The quest page needs a domain revision Native does not push: one load on entering it, never repeated on a timer.
  if (loadQuest && currentWebInterest() === ObservationInterest.QUEST_PAGE && lastState?.derived?.domainRevisions?.quest === undefined && !connectionLock?.isLocked())
    void refresh({ full: true });
}
function setCharacterHeader(c, derived) {
  if (window.RoAppearanceEnabled) { characterShowcase.character = c; renderCharacterShowcase(); }
  if (window.RoPaperdollFit?.jobChanged(characterShowcase.character, c, derived)) setEquipment(c, characterShowcase.equipment, derived);
  if (Number(c.charId) > 0 && Number(c.charId) !== nativeLogCharacterId) resetNativeLog(c.charId);
  updateNativeLogMap(derived?.map);
  window.ServiceEntryContext?.restore(Number(c.charId));
  const liveBaseLevel = Number(derived?.baseLevel),
    liveJobLevel = Number(derived?.jobLevel),
    classId = Number(derived?.jobId ?? c.classId),
    baseLevel =
      liveBaseLevel > 0 ? liveBaseLevel : Math.max(1, Number(c.baseLevel) || 1),
    jobLevel =
      liveJobLevel > 0 ? liveJobLevel : Math.max(1, Number(c.jobLevel) || 1),
    baseExp = finiteNumber(derived?.baseExp ?? c.baseExp)
      ? Number(derived?.baseExp ?? c.baseExp)
      : null,
    jobExp = finiteNumber(derived?.jobExp ?? c.jobExp)
      ? Number(derived?.jobExp ?? c.jobExp)
      : null,
    baseExpMax = finiteNumber(derived?.baseExpMax)
      ? Number(derived.baseExpMax)
      : null,
    jobExpMax = finiteNumber(derived?.jobExpMax)
      ? Number(derived.jobExpMax)
      : null,
    hp = finiteNumber(derived?.hp ?? c.hp)
      ? Number(derived?.hp ?? c.hp)
      : null,
    maxHp = finiteNumber(derived?.maxHp ?? c.maxHp)
      ? Number(derived?.maxHp ?? c.maxHp)
      : null,
    sp = finiteNumber(derived?.sp ?? c.sp)
      ? Number(derived?.sp ?? c.sp)
      : null,
    maxSp = finiteNumber(derived?.maxSp ?? c.maxSp)
      ? Number(derived?.maxSp ?? c.maxSp)
      : null,
    zeny = finiteNumber(derived?.zeny ?? c.zeny)
      ? Number(derived?.zeny ?? c.zeny)
      : null,
    map = derived?.map || c.map,
    x = finiteNumber(derived?.playerX ?? c.x)
      ? Number(derived?.playerX ?? c.x)
      : null,
    y = finiteNumber(derived?.playerY ?? c.y)
      ? Number(derived?.playerY ?? c.y)
      : null,
    job = jobNames[classId] ?? `職業 ${classId}`;
  $('#name').textContent = c.name;
  $('#jobName').textContent = job;
  $('#base').textContent = baseLevel;
  $('#jobLevel').textContent = jobLevel;
  $('#baseExp').textContent = expProgressText(baseExp, baseExpMax, derived?.baseLevelMaxed === true);
  $('#jobExp').textContent = expProgressText(jobExp, jobExpMax, derived?.jobLevelMaxed === true);
  $('#baseExp').title = expProgressDetail(baseExp, baseExpMax, derived?.baseLevelMaxed === true);
  $('#jobExp').title = expProgressDetail(jobExp, jobExpMax, derived?.jobLevelMaxed === true);
  $('#hpText').textContent =
    hp === null || maxHp === null ? '—' : `${hp} / ${maxHp}`;
  $('#spText').textContent =
    sp === null || maxSp === null ? '—' : `${sp} / ${maxSp}`;
  $('#hpBar').style.width = pct(hp ?? 0, maxHp ?? 0);
  $('#spBar').style.width = pct(sp ?? 0, maxSp ?? 0);
  $('#baseBar').style.width = derived?.baseLevelMaxed === true ? '100%' : pct(baseExp ?? 0, baseExpMax ?? 0);
  $('#jobBar').style.width = derived?.jobLevelMaxed === true ? '100%' : pct(jobExp ?? 0, jobExpMax ?? 0);
  $('#zeny').textContent = zeny === null ? '—' : zeny.toLocaleString();
  $('#location').textContent = `${mapDisplayName(map) ?? '—'} (${x ?? '—'}, ${y ?? '—'})`;
  globalThis.TopBar?.render({ name: c.name, baseLevel, jobLevel, hp, maxHp, sp, maxSp, zeny, baseExp, baseExpMax, jobExp, jobExpMax, gachaTokens: derived?.gachaTokens, baseMaxed: derived?.baseLevelMaxed === true, jobMaxed: derived?.jobLevelMaxed === true });
}
function expProgressText(current, required, maxed = false) {
  if (!finiteNumber(current)) return '—';
  if (maxed) return 'MAX';
  if (!(required > 0)) return `${current.toLocaleString()} EXP · 同步中`;
  const progress = Math.min(100, Math.max(0, (current / required) * 100));
  return `${current.toLocaleString()} / ${required.toLocaleString()} EXP · ${progress.toFixed(1)}%`;
}
function expProgressDetail(current, required, maxed = false) {
  if (!finiteNumber(current)) return '經驗資料未同步';
  if (maxed) return '已達最高等級';
  if (!(required > 0)) return '需求經驗同步中';
  const progress = Math.min(100, Math.max(0, (current / required) * 100));
  const remaining = Math.max(0, required - current);
  return `${current.toLocaleString()} / ${required.toLocaleString()} EXP · ${progress.toFixed(2)}% · 尚差 ${remaining.toLocaleString()}`;
}
function setCharacter(c, derived) {
  if (!c) return;
  derived = statDisplayDerived(c, derived);
  currentCharacterName = c.name;
  setCharacterHeader(c, derived);
  const payloadValid = reportInvalidCharacterStatPayload(
      c,
      derived,
      'character-render',
    ),
    rawStatusPoints = derived?.statusPoint ?? c.statusPoint,
    availableStatusPoints = finiteNumber(rawStatusPoints)
      ? Number(rawStatusPoints)
      : null;
  $('#points').textContent = `Status Point ${availableStatusPoints ?? '—'}`;
  $('#statusPointValue').textContent = `${availableStatusPoints ?? '—'}`;
  const labels = {
      str: 'Str',
      agi: 'Agi',
      vit: 'Vit',
      int: 'Int',
      dex: 'Dex',
      luk: 'Luk',
    },
    bonuses = {
      str: derived?.strBonus,
      agi: derived?.agiBonus,
      vit: derived?.vitBonus,
      int: derived?.intBonus,
      dex: derived?.dexBonus,
      luk: derived?.lukBonus,
    };
  $('#stats').replaceChildren(
    ...Object.entries(labels).map(([key, label]) => {
      const rawBaseValue = derived?.[key] ?? c[key],
        baseValue =
          finiteNumber(rawBaseValue) && Number(rawBaseValue) >= 1
            ? Number(rawBaseValue)
            : null,
        cost = baseValue === null ? null : statCost(baseValue),
        bonus = finiteNumber(bonuses[key]) ? Number(bonuses[key]) : null,
        row = document.createElement('div');
      row.dataset.statRow = key;
      const name = document.createElement('span');
      name.className = 'ro-status-label';
      name.textContent = label;
      const value = document.createElement('b');
      value.className = 'ro-status-value';
      value.textContent = baseValue === null ? '—' : String(baseValue);
      const bonusValue = document.createElement('span');
      bonusValue.className = 'ro-status-bonus';
      bonusValue.textContent = bonus ? `+${bonus}` : '';
      const requirement = document.createElement('small');
      requirement.className = 'ro-status-cost';
      requirement.textContent = cost === null ? '資料未同步' : `需要 ${cost}`;
      const button = document.createElement('button');
      button.type = 'button';
      button.dataset.stat = key;
      button.dataset.roPrimitive = 'RoIconButton';
      button.dataset.roSourceState = 'SOURCE_VERIFIED';
      button.className = 'ro-status-increase';
      button.setAttribute('aria-label', `增加 ${label}`);
      button.title = cost === null ? '資料未同步' : `增加 ${label}，需要 ${cost} 點`;
      button.disabled =
        !payloadValid ||
        availableStatusPoints === null ||
        cost === null ||
        availableStatusPoints < cost;
      button.textContent = '增加';
      row.title = button.title;
      row.append(name, value, bonusValue, requirement, button);
      return row;
    }),
  );
  const statNumber = (field) =>
      finiteNumber(derived?.[field]) ? Number(derived[field]) : null,
    pair = (left, right, separator = ' + ') =>
      left === null || right === null ? '—' : `${left}${separator}${right}`,
    details = derived
      ? [
          ['attack', 'Atk', pair(statNumber('attack'), statNumber('attackBonus'))],
          ['def', 'Def', pair(statNumber('def'), statNumber('defBonus'))],
          ['matk', 'Matk', pair(statNumber('matkMin'), statNumber('matkMax'), ' ~ ')],
          ['mdef', 'Mdef', pair(statNumber('mdef'), statNumber('mdefBonus'))],
          ['hit', 'Hit', statNumber('hit') ?? '—'],
          ['flee', 'Flee', pair(statNumber('flee'), statNumber('fleeBonus'))],
          ['critical', 'Critical', statNumber('critical') ?? '—'],
          ['aspd', 'Aspd', statNumber('aspd') ?? '—'],
        ]
      : null;
  $('#derivedStats').replaceChildren(
    ...(
      details ?? [
        ['attack', 'Atk', '同步中'],
        ['def', 'Def', '同步中'],
        ['matk', 'Matk', '同步中'],
        ['mdef', 'Mdef', '同步中'],
        ['hit', 'Hit', '同步中'],
        ['flee', 'Flee', '同步中'],
        ['critical', 'Critical', '同步中'],
        ['aspd', 'Aspd', '同步中'],
      ]
    ).map(([key, label, value]) => {
      const row = document.createElement('div');
      row.dataset.derivedRow = key;
      const name = document.createElement('span');
      name.className = 'ro-derived-label';
      name.textContent = label;
      const amount = document.createElement('b');
      amount.className = 'ro-derived-value';
      amount.textContent = value;
      row.append(name, amount);
      return row;
    }),
  );
  $('#skillPoints').textContent =
    `Skill Point ${derived?.skillPoint ?? c.skillPoint ?? '—'}`;
  renderSkillTree(c, derived);
  renderJobChange(c, derived);
}

const skillResourceLabels = Object.freeze({
  Bow: '弓',
  Arrow: '箭矢',
  Dagger: '飛刀',
  Bullet: '子彈',
  Shell: '彈殼',
  Grenade: '榴彈',
  Shuriken: '飛鏢',
  Kunai: '苦無',
  Cannonball: '砲彈',
  Throwweapon: '投擲武器',
});
// rAthena exports every Type: Ammo item as IT_AMMO (10) in the live inventory.
const skillAmmoItemTypes = Object.freeze({
  Arrow: 10,
  Dagger: 10,
  Bullet: 10,
  Shell: 10,
  Grenade: 10,
  Shuriken: 10,
  Kunai: 10,
  Cannonball: 10,
  Throwweapon: 10,
});
function skillResourceState(skill, level, derived) {
  const resources = skill.resources ?? {},
    spCost = Number(resources.spCostByLevel?.[level - 1] ?? 0),
    zenyCost = Number(resources.zenyCostByLevel?.[level - 1] ?? 0),
    weapons = Array.isArray(resources.weapons) ? resources.weapons : [],
    ammo = Array.isArray(resources.ammo) ? resources.ammo : [],
    ammoAmount = Math.max(0, Number(resources.ammoAmount) || 0),
    inventory = Array.isArray(derived?.inventory) ? derived.inventory : [],
    equippedWeaponTypes = new Set(
      inventory
        .filter((item) => item.equipped)
        .map((item) => String(item.weaponType ?? '')),
    ),
    weaponReady =
      !weapons.length ||
      weapons.some((weapon) => equippedWeaponTypes.has(weapon)),
    ammoTypes = ammo
      .map((name) => skillAmmoItemTypes[name])
      .filter(Number.isInteger),
    ammoReady =
      !ammo.length ||
      inventory.some(
        (item) =>
          item.equipped &&
          ammoTypes.includes(Number(item.itemType)) &&
          Number(item.amount) >= ammoAmount,
      ),
    zenyReady = !zenyCost || Number(derived?.zeny ?? 0) >= zenyCost,
    parts = [];
  if (spCost) parts.push(`SP ${spCost}`);
  if (zenyCost)
    parts.push(`Zeny ${zenyCost}${zenyReady ? '' : '（目前不足）'}`);
  if (weapons.length)
    parts.push(
      `裝備 ${weapons.map((name) => skillResourceLabels[name] ?? name).join('／')}${weaponReady ? '' : '（未裝備）'}`,
    );
  if (ammo.length)
    parts.push(
      `已裝備 ${ammo.map((name) => skillResourceLabels[name] ?? name).join('／')} × ${ammoAmount}${ammoReady ? '' : '（目前不足）'}`,
    );
  return {
    text: parts.join(' · '),
    ready: zenyReady && weaponReady && ammoReady,
  };
}

const firstSkillLayout = {
  1: 'SWORDMAN', 2: 'MAGICIAN', 3: 'ARCHER', 4: 'ACOLYTE',
  5: 'MERCHANT', 6: 'THIEF',
};
const advancedSkillLayout = {
  7: [1, 'KNIGHT'], 8: [4, 'PRIEST'], 9: [2, 'WIZARD'],
  10: [5, 'BLACKSMITH'], 11: [3, 'HUNTER'], 12: [6, 'ASSASSIN'],
  14: [1, 'CRUSADER'], 15: [4, 'MONK'], 16: [2, 'SAGE'],
  17: [6, 'ROGUE'], 18: [5, 'ALCHEMIST'], 19: [3, 'BARD'],
  20: [3, 'DANCER'],
};
const expandedSkillLayout = {
  23: 'SUPERNOVICE', 24: 'GUNSLINGER', 25: 'NINJA', 4046: 'TAEKWON',
};
function skillLayoutSections(classId) {
  if (classId === 0) return [{ key: 'JT_NOVICE', name: '初心者' }];
  if (firstSkillLayout[classId]) return [
    { key: 'JT_NOVICE', name: '初心者' },
    { key: `JT_${firstSkillLayout[classId]}`, name: skillTreeData.jobs[String(classId)].name },
  ];
  if (advancedSkillLayout[classId]) {
    const [firstId, advanced] = advancedSkillLayout[classId];
    return [
      { key: 'JT_NOVICE', name: '初心者' },
      { key: `JT_${firstSkillLayout[firstId]}`, name: skillTreeData.jobs[String(firstId)].name },
      { key: `JT_${advanced}`, name: skillTreeData.jobs[String(classId)].name },
    ];
  }
  if (expandedSkillLayout[classId]) return [
    { key: `JT_${expandedSkillLayout[classId]}`, name: skillTreeData.jobs[String(classId)].name },
  ];
  return [];
}
function fillSkillDetail(target, skill, level, liveSkills, derived) {
  const heading = document.createElement('strong');
  heading.className = 'skill-detail-heading';
  heading.textContent = `${skill.name}${skill.englishName ? ` (${skill.englishName})` : ''}`;
  const maximum = document.createElement('span');
  maximum.textContent = `目前 Lv.${level} / MAX Lv.${skill.maxLevel}`;
  const requirements = document.createElement('div');
  requirements.className = 'skill-detail-requirements';
  if (skill.requires?.length) {
    const label = document.createElement('b');
    label.textContent = '前置技能';
    requirements.append(label);
    for (const required of skill.requires) {
      const metadata = Object.values(skillTreeData.jobs).flatMap(job => job.skills).find(row => row.handle === required.handle);
      const owned = Number(liveSkills.get(Number(metadata?.id))?.level ?? 0);
      const line = document.createElement('span');
      line.className = owned >= required.level ? 'met' : 'unmet';
      line.textContent = `${required.name} Lv.${required.level}（目前 Lv.${owned}）`;
      requirements.append(line);
    }
  } else {
    requirements.textContent = '無前置技能';
  }
  const description = document.createElement('p');
  description.className = 'skill-detail-description';
  description.textContent = skill.description || '目前沒有此技能說明。';
  target.replaceChildren(heading, maximum, requirements, description);
}

function canRequestSkillPoint(skill, live, level, availablePoints, derived) {
  const cid = Number(lastState?.character?.charId);
  return Boolean(Number.isInteger(cid) && cid > 0 && !stateStreamSession?.isTaken() &&
    derived?.skillsReady === true && live?.id === Number(skill.id) && live.up === true &&
    Number.isFinite(availablePoints) && availablePoints >= 1 && !appCommandLaneFull() &&
    ![...skillCommandProjections.values()].some(p => p.charId === cid && p.skillId === Number(skill.id)));
}

function renderSkillTree(character, derived) {
  if (!skillUiAssets) return; // Native rows may arrive before this lazy UI's assets.
  // The live character packet is authoritative after a job change. The SQL-backed
  // character snapshot can trail it briefly and must not render the old tree.
  const classId = Number(derived?.jobId ?? character?.classId ?? 0);
  const catalogJob = skillTreeData?.jobs?.[String(classId)];
  if (!catalogJob && !derived?.skills?.length) return;
  const catalogRows = Object.values(skillTreeData?.jobs ?? {}).flatMap(job => job.skills);
  const listed = new Set((catalogJob?.skills ?? []).map(skill => Number(skill.id)));
  const job = {skills: [...(catalogJob?.skills ?? []), ...(derived?.skills ?? []).filter(row => !listed.has(row.id)).map(row =>
    catalogRows.find(skill => Number(skill.id) === row.id) ?? {id: row.id, handle: `NATIVE_${row.id}`, name: `技能 #${row.id}`, maxLevel: '—', requires: []})]};
  const liveSkills = new Map(
      (derived?.skills ?? []).map((skill) => [Number(skill.id), skill]),
    ),
    availablePoints = Number(derived?.skillPoint ?? 0);
  const signature = JSON.stringify({
    classId,
    availablePoints,
    skills: job.skills.map((skill) => {
      const live = liveSkills.get(Number(skill.id)),
        level = Number(live?.level ?? 0),
        resourceState = skillResourceState(skill, level, derived),
        slotKey =
          skill.automationMode === 'selfRecovery'
            ? 'self'
            : skill.automationMode === 'selfBuff'
              ? 'buff'
              : 'attack',
        active = derived?.skillAutomation?.[slotKey];
      return [
        skill.handle,
        level,
        canRequestSkillPoint(skill, live, level, availablePoints, derived),
        active?.handle === skill.handle
          ? [active.level, active.minimumSp, active.hpBelow]
          : null,
        resourceState.text,
        resourceState.ready,
      ];
    }),
  });
  if (signature === lastSkillTreeSignature) return;
  lastSkillTreeSignature = signature;
  const oldDialog = $('#skillDetailDialog');
  if (oldDialog?.open) oldDialog.close();
  const controlEntries = job.skills.map((skill) => {
      const live = liveSkills.get(Number(skill.id)),
        level = Number(live?.level ?? 0),
        entry = document.createElement('div');
      entry.className = 'skill-entry';
      const information = document.createElement('div');
      const resolvedSkill = window.roAssetResolver?.resolveSkillAsset({
        skillId: skill.id,
        internalName: skill.handle,
      });
      if (resolvedSkill?.asset?.webPath) {
        const icon = document.createElement('img');
        icon.className = 'skill-icon';
        icon.src = resolvedSkill.asset.webPath;
        icon.alt = '';
        icon.title = roAssetTooltip(resolvedSkill, skill);
        icon.dataset.assetStatus = resolvedSkill.assetStatus;
        icon.onerror = () => {
          icon.dataset.assetStatus = 'load-error';
          icon.remove();
          console.debug('MISSING_RO_ASSET', { kind: 'skill', skillId: skill.id });
        };
        information.append(icon);
      }
      const name = document.createElement('b');
      name.textContent = resolvedSkill?.name ?? skill.name;
      const meta = document.createElement('small');
      const requirements = skill.requires
        .map((requirement) => `${requirement.name} Lv.${requirement.level}`)
        .join('、');
      meta.textContent = `${roAssetDebug ? `${skill.handle} · ` : ''}最高 Lv.${skill.maxLevel}${requirements ? ` · 前置 ${requirements}` : ''}`;
      const description = document.createElement('details');
      description.className = 'skill-description';
      description.open = openSkillDescriptions.has(skill.handle);
      description.addEventListener('toggle', () => {
        if (description.open) openSkillDescriptions.add(skill.handle);
        else openSkillDescriptions.delete(skill.handle);
      });
      const summary = document.createElement('summary');
      summary.textContent = '技能說明';
      const text = document.createElement('p');
      text.textContent = skill.description || '目前沒有此技能說明。';
      description.append(summary, text);
      information.append(name, meta, description);
      if (skill.targetType === 'Passive' && level > 0) {
        const passive = document.createElement('span');
        passive.className = 'skill-passive-state';
        passive.textContent =
          skill.handle === 'TF_DOUBLE'
            ? '被動技能 · 觸發時會在戰鬥 Log 顯示'
            : '被動技能 · 常駐生效';
        information.append(passive);
      }
      const current = document.createElement('strong');
      current.textContent = `Lv.${level}`;
      current.dataset.skillLevel = skill.id;
      if (skill.handle === 'NV_BASIC') current.id = 'basicSkillLevel';
      const button = document.createElement('button');
      button.type = 'button';
      button.dataset.skillId = skill.id;
      button.disabled = !canRequestSkillPoint(skill, live, level, availablePoints, derived);
      button.textContent = '＋';
      button.title = button.disabled ? '目前無法提升' : `提升${skill.name}`;
      if (skill.handle === 'NV_BASIC') button.id = 'addBasicSkill';
      entry.append(information, current, button);
      if (skill.quest && level > 0) {
        const granted = document.createElement('span');
        granted.className = 'skill-quest-granted';
        granted.textContent = '轉職自動取得';
        information.append(granted);
      }
      return entry;
    });

  const tree = document.createElement('div');
  tree.className = 'skill-tree-sections';
  tree.dataset.layoutSource = skillTreeLayouts?.sourceSha256 ?? 'unavailable';
  const tooltip = document.createElement('div');
  tooltip.className = 'skill-tree-tooltip';
  tooltip.id = 'skillTreeTooltip';
  tooltip.role = 'tooltip';
  tooltip.hidden = true;
  tooltip.addEventListener('pointerleave', () => {
    tooltip.hidden = true;
    clearSkillHighlight();
  });
  const dialog = document.createElement('dialog');
  dialog.id = 'skillDetailDialog';
  dialog.className = 'skill-detail-dialog';
  dialog.setAttribute('aria-label', '技能詳細說明');
  const dialogBody = document.createElement('div');
  dialogBody.className = 'skill-detail-body';
  const dialogActions = document.createElement('div');
  dialogActions.className = 'skill-detail-actions';
  const detailAdd = document.createElement('button');
  detailAdd.type = 'button';
  detailAdd.id = 'skillDetailAdd';
  detailAdd.className = 'skill-detail-add';
  detailAdd.textContent = '提升技能 1 點';
  const detailClose = document.createElement('button');
  detailClose.type = 'button';
  detailClose.className = 'official-skin-button official-cancel';
  detailClose.setAttribute('aria-label', '關閉技能說明');
  detailClose.addEventListener('click', () => dialog.close());
  dialogActions.append(detailAdd, detailClose);
  dialog.append(dialogBody, dialogActions);
  dialog.addEventListener('click', (event) => {
    if (event.target === dialog) dialog.close();
  });
  const skillByHandle = new Map(job.skills.map((skill) => [skill.handle, skill]));
  const nodesByHandle = new Map();
  const placed = new Set();
  function clearSkillHighlight() {
    for (const node of nodesByHandle.values()) {
      node.classList.remove('is-selected', 'is-prerequisite');
    }
  }
  dialog.addEventListener('close', clearSkillHighlight);
  function highlightSkill(skill) {
    clearSkillHighlight();
    nodesByHandle.get(skill.handle)?.classList.add('is-selected');
    for (const required of skill.requires ?? []) {
      nodesByHandle.get(required.handle)?.classList.add('is-prerequisite');
    }
  }
  function showTooltip(trigger, skill, level) {
    if (dialog.open) return;
    highlightSkill(skill);
    fillSkillDetail(tooltip, skill, level, liveSkills, derived);
    tooltip.hidden = false;
    const bounds = trigger.getBoundingClientRect();
    const width = tooltip.getBoundingClientRect().width;
    const height = tooltip.getBoundingClientRect().height;
    const left = bounds.right + width <= window.innerWidth - 8
      ? bounds.right : Math.max(8, bounds.left - width);
    tooltip.style.left = `${left}px`;
    tooltip.style.top = `${Math.max(8, Math.min(bounds.top, window.innerHeight - height - 8))}px`;
  }
  function createNode(skill) {
    const live = liveSkills.get(Number(skill.id));
    const level = Number(live?.level ?? 0);
    const canAdd = canRequestSkillPoint(skill, live, level, availablePoints, derived);
    const resolved = window.roAssetResolver?.resolveSkillAsset({
      skillId: skill.id, internalName: skill.handle,
    });
    const tile = document.createElement('div');
    tile.className = 'skill-tree-node';
    tile.dataset.skillHandle = skill.handle;
    nodesByHandle.set(skill.handle, tile);
    const name = document.createElement('span');
    name.className = 'skill-tree-name';
    name.textContent = resolved?.name ?? skill.name;
    const iconButton = document.createElement('button');
    iconButton.type = 'button';
    iconButton.className = 'skill-tree-icon-button';
    iconButton.setAttribute('aria-label', `查看${name.textContent}技能說明`);
    iconButton.setAttribute('aria-describedby', tooltip.id);
    if (resolved?.asset?.webPath) {
      const icon = document.createElement('img');
      icon.src = resolved.asset.webPath;
      icon.alt = '';
      icon.dataset.assetStatus = resolved.assetStatus;
      icon.onerror = () => {
        icon.replaceWith(document.createTextNode('缺圖'));
        iconButton.dataset.assetStatus = 'load-error';
      };
      iconButton.append(icon);
    } else {
      iconButton.textContent = '缺圖';
      iconButton.dataset.assetStatus = 'missing';
    }
    iconButton.addEventListener('pointerenter', (event) => {
      if (event.pointerType === 'mouse') showTooltip(iconButton, skill, level);
    });
    iconButton.addEventListener('pointerleave', (event) => {
      if (event.relatedTarget === tooltip || tooltip.contains(event.relatedTarget)) return;
      tooltip.hidden = true;
      if (!dialog.open) clearSkillHighlight();
    });
    iconButton.addEventListener('focus', () => showTooltip(iconButton, skill, level));
    iconButton.addEventListener('blur', () => {
      tooltip.hidden = true;
      if (!dialog.open) clearSkillHighlight();
    });
    iconButton.addEventListener('click', () => {
      tooltip.hidden = true;
      highlightSkill(skill);
      fillSkillDetail(dialogBody, skill, level, liveSkills, derived);
      detailAdd.dataset.skillId = skill.id;
      detailAdd.disabled = !canAdd;
      detailAdd.title = canAdd ? `提升${skill.name}` : '目前無法提升';
      dialog.showModal();
      detailClose.focus();
    });
    const current = document.createElement('strong');
    current.className = 'skill-tree-level';
    current.textContent = String(level);
    const add = document.createElement('button');
    add.type = 'button';
    add.className = 'skill-tree-add';
    add.dataset.skillId = skill.id;
    add.disabled = !canAdd;
    add.setAttribute('aria-label', `提升${skill.name}`);
    add.title = canAdd ? `提升${skill.name}` : '目前無法提升';
    tile.append(name, iconButton, current, add);
    return tile;
  }
  function appendSection(label, positions) {
    if (!positions.length) return;
    const section = document.createElement('section');
    section.className = 'skill-tree-section';
    const heading = document.createElement('h3');
    heading.textContent = `${label} · 技能樹`;
    const grid = document.createElement('div');
    grid.className = 'skill-tree-grid';
    const byPosition = new Map(positions.map(([position, skill]) => [Number(position), skill]));
    const last = Math.max(...byPosition.keys());
    const count = Math.ceil((last + 1) / 7) * 7;
    for (let position = 0; position < count; position++) {
      const skill = byPosition.get(position);
      if (skill) grid.append(createNode(skill));
      else {
        const blank = document.createElement('span');
        blank.className = 'skill-tree-empty';
        blank.setAttribute('aria-hidden', 'true');
        const image = document.createElement('img');
        image.src = skillUiAssets.emptySlot.dataUrl;
        image.alt = '';
        blank.append(image);
        grid.append(blank);
      }
    }
    section.append(heading, grid);
    tree.append(section);
  }
  for (const section of skillLayoutSections(classId)) {
    const positions = Object.entries(skillTreeLayouts?.jobs?.[section.key] ?? {})
      .filter(([, handle]) => skillByHandle.has(handle) && !placed.has(handle))
      .map(([position, handle]) => {
        placed.add(handle);
        return [position, skillByHandle.get(handle)];
      });
    appendSection(section.name, positions);
  }
  const extras = job.skills.filter((skill) => !placed.has(skill.handle));
  if (extras.length) {
    appendSection('特殊技能（原廠座標未收錄）', extras.map((skill, index) => [index, skill]));
  }
  const controls = document.createElement('details');
  controls.className = 'skill-tree-controls';
  controls.open = skillControlsOpen;
  controls.addEventListener('toggle', () => { skillControlsOpen = controls.open; });
  const controlsLabel = document.createElement('summary');
  controlsLabel.textContent = '自動施放與進階設定';
  const controlsList = document.createElement('div');
  controlsList.className = 'skill-control-list';
  controlsList.append(...controlEntries);
  controls.append(controlsLabel, controlsList);
  $('#skillList').replaceChildren(tree, controls, tooltip, dialog);
}

async function loadSkillTrees() {
  if (!skillTreeData || !skillTreeLayouts || !skillUiAssets) {
    [skillTreeData, skillTreeLayouts, skillUiAssets] = await Promise.all([
      readClassicAsset('/ro/data/skill-trees.json'),
      readClassicAsset('/skill-tree-layouts.json'),
      readClassicAsset('/skill-ui-assets.json'),
    ]);
    lastSkillTreeSignature = '';
  }
  renderSkillTree(lastState?.character, lastState?.derived);
}

function renderJobChange(character, live) {
  if (!character) return;
  const classId = Number(live?.jobId ?? character.classId ?? 0),
    jobLevel = Number(live?.jobLevel ?? character.jobLevel ?? 0),
    baseLevel = Number(live?.baseLevel ?? character.baseLevel ?? 0),
    basicLevel = Number(live?.basicSkillLevel ?? 0),
    route = live?.jobRoute,
    dialog = live?.npcDialog,
    routeJob = route ? firstJobs[route.job] : null,
    targetJob = character.targetJob || null,
    targetNeedsBase45 = targetJob === 'supernovice',
    baseEligible = !targetNeedsBase45 || baseLevel >= 45,
    eligible =
      classId === 0 && jobLevel >= 10 && basicLevel >= 9 && baseEligible;
  $('#jobChangeState').textContent =
    classId !== 0
      ? `已轉職：${jobNames[classId] ?? `職業 ${classId}`}`
      : eligible
        ? '可以轉職'
        : '尚未符合資格';
  $('#jobEligibility').textContent =
    classId !== 0
      ? `角色已完成一轉，Job Lv.${jobLevel}。`
      : `${targetJob ? `創角志願：${firstJobs[targetJob]?.name ?? targetJob}。` : '舊角色請先選擇一轉志願。'} 一轉資格：初心者 Job Lv.10、基本技能 Lv.9${targetNeedsBase45 ? '、超級初心者另需 Base Lv.45' : ''}。目前為 Base Lv.${baseLevel}、Job Lv.${jobLevel}、基本技能 Lv.${basicLevel}。`;
  document.querySelectorAll('[data-job-route]').forEach((button) => {
    show(button, !targetJob || button.dataset.jobRoute === targetJob);
    button.disabled = !eligible || Boolean(route);
  });
  document
    .querySelectorAll('.first-job-choices .job-group-heading')
    .forEach((heading) => {
      show(heading, !targetJob);
    });
  show($('#firstJobChoices'), classId === 0);
  show($('#jobRoutePanel'), Boolean(route));
  if (route) {
    $('#jobRouteStatus').textContent = route.arrived
      ? `已抵達${routeJob?.destination ?? route.map}，可向學院結業導師完成${routeJob?.name ?? ''}一轉。`
      : `前往${routeJob?.destination ?? route.map}：${routeJob?.transport ?? '步行'}，目前 ${mapDisplayName(live.map)} (${live.playerX}, ${live.playerY})。`;
    $('#jobTalk').disabled = !route.arrived || Boolean(dialog?.active);
    $('#jobTalk').dataset.job = route.job;
  }
  show($('#npcDialog'), Boolean(dialog?.active));
  if (!dialog?.active) return;
  $('#npcName').textContent = '克里圖拉學院結業導師';
  $('#npcMessage').textContent = dialog.message || 'NPC 對話讀取中';
  const actions = [];
  if (dialog.stage === 'select') {
    for (const [index, response] of (dialog.responses ?? []).entries()) {
      const button = document.createElement('button');
      button.type = 'button';
      button.dataset.npcChoice = index + 1;
      button.textContent = response;
      actions.push(button);
    }
  } else {
    const button = document.createElement('button');
    button.type = 'button';
    button.dataset.npcAction = dialog.stage === 'next' ? 'next' : 'close';
    button.textContent = dialog.stage === 'next' ? '下一步' : '關閉';
    button.className = `official-skin-button ${
      dialog.stage === 'next' ? 'official-next' : 'official-close'
    }`;
    actions.push(button);
  }
  $('#npcActions').replaceChildren(...actions);
}

async function jobChangeAction(body, pendingText, experienceTrace = null) {
  $('#jobChangeNotice').textContent = pendingText;
  markExperienceRequest(experienceTrace);
  try {
    await api('/api/job-change', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      latencyTrace: experienceTrace,
      body: JSON.stringify(body),
    });
    markExperienceResponse(experienceTrace);
    $('#jobChangeNotice').textContent = '指令已接受，等待遊戲伺服器確認。';
    if (experienceTrace) {
      // NPC_DIALOG_ACTION visible success = the next dialog state is actually
      // rendered, not merely that the command POST resolved.
      const observed = await observeVisibleChange($('#npcDialog'), 3000);
      if (observed) markExperienceAuthoritative(experienceTrace);
      await settleExperienceTrace(experienceTrace, {
        success: observed,
        errorCode: observed ? null : 'VISIBLE_UPDATE_TIMEOUT',
      });
    }
  } catch (error) {
    $('#jobChangeNotice').textContent = error.message;
    await settleExperienceTrace(experienceTrace, { success: false, errorCode: 'ACTION_FAILED' });
  }
}
// G8L-203: the doll follows the live job (derived.jobId), not the trailing SQL snapshot;
// the novice fallback is only shown for a novice or a job with no showcase body.
const noviceFallbackAllowed = (c) => !c.look && (Number(c.classId) === 0 || Boolean(characterShowcase.manifest && !showcaseLayersFor(c).body));
function setEquipment(c, items = [], derived = lastState?.derived) {
  if (!c) return;
  c = window.RoPaperdollFit?.liveCharacter(c, derived) ?? c;
  if (c.look) c = {...c, hair:c.look.hair, hairColor:c.look.hairColor, sex:c.look.sex === 0 ? 'F' : 'M'};
  const job = jobNames[c.classId] ?? `職業 ${c.classId}`;
  if (!window.RoAppearanceEnabled && !characterShowcase.manifest) window.RoPaperdollFit?.setFallbackBody($('#paperdollBody'), c, noviceFallbackAllowed(c), paperdollAsset);
  characterShowcase.character = c;
  characterShowcase.equipment = items;
  if (window.RoAppearanceEnabled) renderCharacterShowcase();
  else if (characterShowcase.manifest) void preloadCharacterShowcase(); // Legacy Client.js:115–120: reuse the view's loaded assets on updates.
  $('#paperdollName').textContent = c.name;
  $('#appearanceMeta').textContent =
    `${job} · ${c.sex === 'F' ? '女性' : '男性'}`;
  $('#paperdollDetails').textContent =
    `已裝備 ${items.length} 件 · 髮型 ${c.hair} · 髮色 ${c.hairColor}`;
  document.querySelectorAll('.equip-slot').forEach((slot) => {
    slot.classList.remove('equipped');
    delete slot.dataset.binId;
    delete slot.dataset.itemKey;
    delete slot.dataset.inventoryIndex;
    delete slot.dataset.inventoryGeneration;
    delete slot.dataset.action;
    delete slot.dataset.category;
    delete slot.dataset.iconFallback;
    for (const key of ['cardArtSource', 'cardArtName', 'cardArtItemId', 'cardArtWidth', 'cardArtHeight',
      'itemAssetRole', 'itemDescription', 'itemCategory', 'itemBinId', 'itemKey', 'itemAction']) delete slot.dataset[key];
    delete slot.__roItemDetail;
    slot.removeAttribute('title');
    slot.removeAttribute('tabindex');
    slot.querySelector('b').textContent = '未裝備';
    slot.querySelector('img')?.remove();
  });
  for (const item of items) {
    const costumeSlots = equipmentSlotBits.filter(([bit, name]) => name.startsWith('costume') &&
      (Number(item.equipMask || item.equipTarget) & bit) !== 0).map(([, name]) => name);
    for (const name of costumeSlots.length ? costumeSlots : [item.slot]) {
      const slot = document.querySelector(`.equip-slot[data-slot="${name}"]`);
      if (!slot) continue;
      slot.classList.add('equipped');
      const live = inventoryItems.find((candidate) =>
        Number.isInteger(item.inventoryIndex)
          ? Number(candidate.inventoryIndex) === Number(item.inventoryIndex)
          : Number.isInteger(item.binId)
            ? candidate.binId === item.binId
            : candidate.itemId === item.itemId && candidate.equipped,
      );
      const liveIdentity = inventoryIdentityOf(live);
      if (hasInventoryIdentity(liveIdentity)) {
        slot.dataset.binId = live.binId ?? '';
        slot.dataset.itemKey = live.itemKey ?? '';
        slot.dataset.inventoryIndex = liveIdentity.inventoryIndex !== null
          ? String(liveIdentity.inventoryIndex)
          : '';
        slot.dataset.inventoryGeneration = Number.isInteger(live.inventoryGeneration)
          ? String(live.inventoryGeneration)
          : '';
        slot.dataset.action = 'unequip';
        slot.dataset.category = 'equipment';
        slot.tabIndex = 0;
      }
      const resolved = window.roAssetResolver?.resolveEquipmentAsset(item);
      attachItemDetailData(slot, { ...item, ...live, category: 'equipment', equipped: true }, resolved);
      bindItemName(slot.querySelector('b'), item, (text) => `${item.refine > 0 ? `+${item.refine} ` : ''}${text}`);
      slot.title = `${equipmentTooltip(resolved, item, name)}\n\n雙擊卸下`;
      // Legacy EquipmentCommon.js:562 selects the icon independently of descriptive metadata.
      const source = window.roAssetResolver?.resolveItemIcon?.(item.itemId);
      slot.dataset.assetStatus = source ? 'ready' : 'missing';
      if (source) {
        const icon = document.createElement('img');
        icon.src = source;
        icon.alt = slot.querySelector('b').textContent;
        icon.title = equipmentTooltip(resolved, item, item.slot);
        icon.onerror = () => {
          slot.dataset.assetStatus = 'missing';
          icon.remove();
        };
        slot.prepend(icon);
      }
    }
  }
}
function setServices(s) {
  const node = document.createElement('div');
  node.className = `service ${s.online ? 'ok' : ''}`;
  const indicator = document.createElement('i');
  const label = document.createElement('b');
  label.textContent = '世界伺服器';
  const status = document.createElement('small');
  status.textContent = s.online ? ' 正常' : ' 無法連線';
  node.append(indicator, label, status);
  $('#services').replaceChildren(node);
  const ok = Boolean(s.online);
  $('#worldLamp').className = `lamp ${ok ? 'online' : ''}`;
  $('#worldLamp').textContent = ok ? '世界伺服器正常' : '服務異常';
  $('#onlinePlayers').textContent = `${s.onlinePlayers ?? 0} 人在線`;
}
const lootEmptyPlaceholder = Object.freeze({ name: '尚未撿取物品', amount: '' });
function setLoot(items) {
  if (Number.isFinite(items)) { // farm.pickups counts successful floor pickups, not item kinds/amounts.
    $('#itemKinds').textContent = '—'; $('#lootTotal').textContent = `${items} 次`;
    const label = document.createElement('span'), row = document.createElement('div');
    label.textContent = `已撿取 ${items} 次`; row.append(label); $('#lootSummary').replaceChildren(row); return;
  }
  $('#itemKinds').textContent = items.length;
  $('#lootTotal').textContent =
    `${items.reduce((sum, item) => sum + item.amount, 0)} 件`;
  $('#lootSummary').replaceChildren(
    ...(items.length ? items : [lootEmptyPlaceholder]).map(
      (item) => {
        const node = document.createElement('div');
        const name = document.createElement('span');
        // G8L-211 P-RENDER: the empty-list placeholder is display text, not an item name; never look it up.
        if (item === lootEmptyPlaceholder) name.textContent = item.name;
        else bindItemName(name, item);
        const amount = document.createElement('b');
        amount.textContent = item.amount ? `× ${item.amount}` : '';
        node.append(name, amount);
        return node;
      },
    ),
  );
}
const supplyStageLabels = Object.freeze({
  storageAuto: '卡普拉存倉中',
  sellAuto: '販售戰利品中',
  buyAuto: '購買補給品中',
  mapRoute: '前往補給地點',
  route: '移動中',
});
// Authoritative PA runtime phase -> Supply window label. Only the phases that
// actually change the supply-cycle display are mapped; every other
// authoritative phase (AUTO_FARM, IDLE, ...) and every unknown/absent phase
// keeps the existing neutral label instead of inventing supply activity.
const supplyPhaseLabels = Object.freeze({
  SUPPLY: '補給中',
  SUPPLY_REST: '補給中', // G8L-287: resting in the World Tree without Zeny for potions
  RETURN_TO_FARM: '返回練功地圖',
  // M1_INVENTORY_MAINTENANCE_V1 authoritative Native phases.
  INVENTORY_MAINTENANCE: '背包整理中（存倉／販售）',
  INV_MAINT_BLOCKED: '背包整理受阻，已安全暫停',
  INVENTORY_MAINTENANCE_BLOCKED: '背包整理受阻，已安全暫停',
  INVENTORY_CAPACITY_BLOCKED: '背包受限，暫停攻擊',
});
// G8L-273: the title-bar status shows exactly three states. Supply is decided
// from the authoritative runtime phase first, then the supply-cycle stage;
// a running task (activeTask) pauses AFK and is shown as standby.
const afkStatusSupplyPhases = Object.freeze([
  'SUPPLY',
  'SUPPLY_REST',
  'INVENTORY_MAINTENANCE',
  'RETURN_TO_FARM',
]);
const afkStatusSupplyStages = Object.freeze([
  'storageAuto',
  'sellAuto',
  'buyAuto',
  'mapRoute',
]);
function afkStatusLabel(state, activeTask = false) {
  if (activeTask || !state?.running) return '待機中';
  const derived = state.derived,
    phase = derived?.runtimePhase,
    supplyPhase = derived?.supplyPhase,
    supplyActive =
      (supplyPhase && supplyPhase !== 'IDLE') ||
      afkStatusSupplyPhases.includes(phase);
  // G8L-274: an M1 supply leg travels in NAVIGATING with supplyPhase set; it is 補給中, not 待機中.
  if ((!['AUTO_FARM', 'IDLE', ...afkStatusSupplyPhases].includes(phase) && !(phase === 'NAVIGATING' && supplyActive)) || /DEATH|STUCK|RESPAWNING|DEAD/.test(supplyPhase ?? '')) return '待機中';
  if (supplyActive) return '補給中';
  if (phase === 'AUTO_FARM') return '掛機中';
  return afkStatusSupplyStages.includes(derived?.supplyCycle?.stage) ? '補給中' : '待機中';
}
function renderAfkStatus(state, activeTask = false) { StateDelta.renderNativeBehavior(stateDeltaClient?.behavior(state?.character?.charId), behavior => setAfkStatus(afkStatusLabel(behavior, activeTask)), () => { afkLabelHold?.reset(); writeAfkStatus(null); }); }
// G8L-211: the only writer of the title-bar #status accepts the three AFK labels.
const afkStatusLabels = Object.freeze(['掛機中', '補給中', '待機中']);
function setAfkStatus(label) {
  if (!afkStatusLabels.includes(label)) return;
  if (afkLabelHold) afkLabelHold.show(label);
  else writeAfkStatus(label);
}
function writeAfkStatus(label) {
  const element = $('#status');
  const text = label ?? '', title = text || '鬼島傳說';
  if (document.title !== title) document.title = title;
  if (element) element.hidden = label === null;
  if (element && element.textContent !== text) element.textContent = text;
  globalThis.TopBar?.setStatus(label);
}
const afkLabelHold = globalThis.StateDelta?.createLabelHold({ write: writeAfkStatus }); // 補給中 is shown at least 1.5 s so a short supply is never skipped (G8L-211, single helper).
// G8L-211: supply is a fixed part of the farm loop (no player switch), so the summary cell always shows the
// authoritative phase / stage text, or the neutral loop label.
function setSupplyCycle(live) {
  const stage = live?.supplyCycle?.stage,
    phaseLabel = supplyPhaseLabels[live?.runtimePhase];
  $('#supplyStage').textContent = phaseLabel ?? supplyStageLabels[stage] ?? '掛機循環待命';
}
function percentage(rate) {
  const value = Number(rate) / 100;
  return `${Number.isInteger(value) ? value : value.toFixed(2).replace(/0+$/, '').replace(/\.$/, '')}%`;
}
function currentMapInfoId() {
  return (
    minimapLive?.map ??
    lastState?.derived?.map ??
    lastState?.character?.map ??
    ''
  );
}
let farmMapAvailabilityScope = null;
async function loadFarmMapAvailability() {
  if (!farmMapAvailabilityScope?.isCurrent()) {
    const account = captureClassicAccountScope(), command = appCommandScope(Number(lastState?.character?.charId));
    farmMapAvailabilityScope = {isCurrent: () => account.isCurrent() && command.isCurrent()};
    farmMapAvailabilityData = null;
    farmMapAvailabilityPromise = null;
  }
  if (farmMapAvailabilityData) return farmMapAvailabilityData;
  if (!farmMapAvailabilityPromise) {
    const scope = appCommandScope(Number(lastState?.character?.charId)), owner = farmMapAvailabilityScope;
    const loading = api('/api/farm-map-availability', {signal: scope.signal, isCurrent: owner.isCurrent}).then(data => {
      if (!Array.isArray(data?.maps) || !Array.isArray(data?.towns) ||
          !Array.isArray(data?.worldMap?.regions) || !data?.worldMap?.maps)
        throw new Error('掛機地圖開放資料格式錯誤');
      if (farmMapAvailabilityPromise === loading && owner.isCurrent()) {
        farmMapAvailabilityData = data;
        farmMapAvailabilityLoadedAt = Date.now();
      }
      return data;
    }).finally(() => { if (farmMapAvailabilityPromise === loading) farmMapAvailabilityPromise = null; });
    farmMapAvailabilityPromise = loading;
  }
  return farmMapAvailabilityPromise;
}
function farmMapAvailabilityFor(mapId) {
  return (
    farmMapAvailabilityData?.maps?.find((row) => row.map === mapId) ?? null
  );
}
function farmMapSelectionAvailable(mapId,
  summary = farmMapAvailabilityData?.worldMap?.maps?.[mapId]) {
  return (
    Boolean(summary) &&
    Number(summary.normalMonsterCount) > 0 &&
    farmMapAvailabilityFor(mapId)?.farmSelectionAvailable === true
  );
}
// Player-facing reason when the server refuses a farm-map selection because the
// relocation planner cannot reach it. Internal reason codes never reach the UI.
const farmTargetRouteBlockerMessages = {...globalThis.ReasonText.scope('farmRoute')}; // reason-text.json scope farmRoute
function farmTargetRouteMessage(reason) {
  return farmTargetRouteBlockerMessages[reason] ??
    (/^(ATTACK_SKILL_|PROFILE_|HP_POTION_|SELF_RECOVERY_SKILL)/.test(String(reason ?? ''))
      ? '戰鬥設定與自動掛機不相容，請到戰鬥設定調整後再試' : undefined);
}
// The hunt Start/Stop buttons (syncAutomationControls): not a teleport. W2's plain table first; only a code the teleport table words
// (StateDelta.knownReasonText misses it) gets teleport text; a sentence the caller already has stays; a code nobody words shows the generic line.
function farmTargetBlockedMessage(reason) {
  const known = farmTargetRouteMessage(reason) ?? StateDelta.knownReasonText(reason) ?? globalThis.teleportCodeMessage?.(reason);
  if (known !== undefined) return known;
  const text = String(reason ?? '').trim();
  return !text || /^[A-Za-z0-9_.:= -]+$/.test(text) ? '這次操作沒有完成，請稍後再試' : reason;
}
// A World Map teleport failure or refusal: unknown codes get the teleport line.
function teleportBlockedMessage(reason) {
  return farmTargetRouteMessage(reason) ?? (globalThis.teleportReasonMessage?.(reason) ?? reason);
}
// G8L-211: a refused World Map press. The server puts a listed reason in body.code (api() error.code) and keeps the generic
// error line; a known code shows its plain reason (the table shared with the hunt notice, StateDelta.knownReasonText),
// anything else the generic line, so no code reaches the screen.
function worldMapRefusalText(error) {
  for (const key of [error?.code, error?.message]) {
    const code = String(key ?? '').trim();
    if (Object.hasOwn(farmTargetRouteBlockerMessages, code)) return farmTargetRouteBlockerMessages[code];
    const known = StateDelta.knownReasonText(code);
    if (known !== undefined) return known;
  }
  const shown = String(teleportBlockedMessage(error?.message) ?? '').trim();
  return !shown || /^[A-Za-z0-9_.:= -]+$/.test(shown) ? '伺服器操作失敗' : shown;
}
// A refused or failed press ends its presentation (film stopped, music back). While the player still looks at the map it goes back to the state a
// press needs, so the cause (a full bag, a full storage) can be fixed and the same button pressed again without closing the map; a map the player
// closed while waiting is left idle (openWorldMap opens it again).
function settleWorldMapPressFailure(error) {
  if (!worldMapTravelPresentation.failed(error)) worldMapTravelPresentation.preflightRejected();
  else if (!$('#worldMapOverlay').classList.contains('hidden')) worldMapTravelPresentation.open();
}
function renderMapInfo(mapId, map = mapInfoCache.get(mapId)) {
  const displayName = mapDisplayName(mapId, hasHan(map?.name) ? map.name : '未命名地圖');
  const mapNpcs = window.roAssetResolver?.resolveNpcAssetsForMap(mapId) ?? [];
  mapInfoRenderedId = mapId;
  $('#mapInfoTitle').textContent = displayName;
  if (!map) {
    $('#mapInfoTotal').textContent = '無資料';
    $('#mapInfoSource').textContent = mapId
      ? `目前地圖 ${displayName} 尚無已查核的固定怪物資料`
      : '角色地圖尚未同步';
    $('#mapMonsterList').replaceChildren();
    return;
  }
  $('#mapInfoTitle').textContent = displayName;
  $('#mapInfoTotal').textContent =
    `${map.monsters.length} 種／${map.totalMonsters} 隻`;
  $('#mapInfoSource').textContent =
    '怪物、重生與掉落資料以目前遊戲世界的設定為準';
  $('#mapMonsterList').replaceChildren(
    ...map.monsters.map((monster) => {
      const details = document.createElement('details');
      details.className = 'monster-entry';
      const monsterDisclosureKey = `${map.id}:${monster.id}`;
      details.open = openMapMonsters.has(monsterDisclosureKey);
      details.addEventListener('toggle', () => {
        if (details.open) openMapMonsters.add(monsterDisclosureKey);
        else openMapMonsters.delete(monsterDisclosureKey);
      });
      const summary = document.createElement('summary');
      const resolvedMonster = window.roAssetResolver?.resolveMonsterAsset({
        mobId: monster.id,
        name: monster.name,
      });
      const portraitSlot = document.createElement('span');
      portraitSlot.className = 'monster-icon-slot';
      if (resolvedMonster?.asset?.webPath) {
        const portrait = document.createElement('img');
        portrait.className = 'monster-icon';
        portrait.src = resolvedMonster.asset.webPath;
        portrait.alt = '';
        portrait.title = roAssetTooltip(resolvedMonster, monster);
        portrait.onerror = () => portrait.remove();
        portraitSlot.append(portrait);
      } else {
        portraitSlot.textContent = '?';
        portraitSlot.dataset.assetDiagnostic = 'MISSING_RO_ASSET';
      }
      summary.append(portraitSlot);
      const name = document.createElement('b');
      name.textContent = resolvedMonster?.name ?? monster.name;
      const level = document.createElement('small');
      level.textContent = `Lv.${monster.level}`;
      const count = document.createElement('span');
      count.textContent = `${monster.count} 隻`;
      summary.append(name, level, count);
      const stats = document.createElement('div');
      stats.className = 'monster-stats';
      for (const [label, value] of [
        ['HP', monster.hp.toLocaleString()],
        ['屬性', monster.element],
        ['體型', monster.size],
        ['種族', monster.race],
        ['人物 EXP', monster.baseExp.toLocaleString()],
        ['職業 EXP', monster.jobExp.toLocaleString()],
        ['ATK', `${monster.attackMin}～${monster.attackMax}`],
        [
          '重生',
          monster.respawnMinMs === monster.respawnMaxMs
            ? `${monster.respawnMinMs / 1000} 秒`
            : `${monster.respawnMinMs / 1000}～${monster.respawnMaxMs / 1000} 秒`,
        ],
      ]) {
        const cell = document.createElement('span');
        cell.textContent = `${label}：${value}`;
        stats.append(cell);
      }
      const drops = document.createElement('div');
      drops.className = 'monster-drops';
      for (const drop of monster.drops) {
        const dropDetails = document.createElement('details');
        dropDetails.className = 'drop-entry';
        const dropDisclosureKey = `${monsterDisclosureKey}:${drop.itemId ?? drop.aegisName}`;
        dropDetails.open = openMapDrops.has(dropDisclosureKey);
        dropDetails.addEventListener('toggle', () => {
          if (dropDetails.open) openMapDrops.add(dropDisclosureKey);
          else openMapDrops.delete(dropDisclosureKey);
        });
        const dropSummary = document.createElement('summary');
        const resolvedDrop = window.roAssetResolver?.resolveItemAsset(drop);
        const icon = createItemIcon(drop, resolvedDrop);
        const cardArt = attachCardArtPreviewData(
          dropSummary,
          drop,
          resolvedDrop,
        );
        if (cardArt) {
          const trigger = document.createElement('button');
          trigger.type = 'button';
          trigger.className = 'card-art-trigger';
          trigger.setAttribute(
            'aria-label',
            `查看${localizedItemDisplayName(drop)}原廠卡片美術`,
          );
          trigger.setAttribute('aria-haspopup', 'dialog');
          attachCardArtPreviewData(trigger, drop, resolvedDrop);
          trigger.append(icon);
          dropSummary.append(trigger);
        } else dropSummary.append(icon);
        const dropName = document.createElement('b');
        bindItemName(dropName, drop);
        const rate = document.createElement('span');
        rate.className = 'drop-rate';
        rate.textContent = percentage(drop.ratePerTenThousand);
        dropSummary.append(dropName, rate);
        const description = document.createElement('div');
        description.className = 'drop-description';
        const copy = document.createElement('p');
        copy.textContent = drop.description;
        const meta = document.createElement('small');
        meta.textContent = `${drop.type}${drop.attack ? `　ATK ${drop.attack}` : ''}${drop.defense ? `　DEF ${drop.defense}` : ''}${drop.slots ? `　插槽 ${drop.slots}` : ''}`;
        description.append(copy, meta);
        dropDetails.append(dropSummary, description);
        drops.append(dropDetails);
      }
      // G8L-211: TW monsters drop only Zeny (map-info zeny rows, scripts/build-ro-map-info.mjs).
      for (const row of monster.zeny ?? []) {
        const zenyEntry = document.createElement('details');
        zenyEntry.className = 'drop-entry drop-zeny';
        const zenySummary = document.createElement('summary');
        const zenyName = document.createElement('b');
        zenyName.textContent = `${row.amount.toLocaleString()} Zeny`;
        const rate = document.createElement('span');
        rate.className = 'drop-rate';
        rate.textContent = percentage(row.ratePerTenThousand);
        zenySummary.append(document.createElement('span'), zenyName, rate);
        zenyEntry.append(zenySummary);
        drops.append(zenyEntry);
      }
      details.append(summary, stats, drops);
      return details;
    }),
    ...mapNpcs.map((npc) => {
      const details = document.createElement('details');
      details.className = 'monster-entry map-npc-entry';
      const summary = document.createElement('summary');
      const portraitSlot = document.createElement('span');
      portraitSlot.className = 'monster-icon-slot';
      if (npc.asset?.webPath) {
        const portrait = document.createElement('img');
        portrait.className = 'monster-icon';
        portrait.src = npc.asset.webPath;
        portrait.alt = '';
        portrait.title = roAssetTooltip(npc);
        portrait.onerror = () => portrait.remove();
        portraitSlot.append(portrait);
      } else {
        portraitSlot.textContent = '?';
        portraitSlot.dataset.assetDiagnostic = 'MISSING_RO_ASSET';
      }
      const name = document.createElement('b');
      name.textContent = npc.name;
      const kind = document.createElement('small');
      kind.textContent = 'NPC';
      const role = document.createElement('span');
      role.textContent = npc.function ?? '地圖服務角色';
      summary.append(portraitSlot, name, kind, role);
      const information = document.createElement('div');
      information.className = 'monster-stats';
      information.textContent = `${mapDisplayName(npc.map, '未命名地圖')} (${npc.position?.x ?? '?'}, ${npc.position?.y ?? '?'})`;
      details.append(summary, information);
      return details;
    }),
  );
}
async function loadMapInfo(mapId = currentMapInfoId()) {
  const targetMap = mapId || currentMapInfoId(), requestId = ++mapInfoRequestId,
    scope = captureClassicAccountScope(), view = $('#mapInfo'), active = view.classList.contains('active');
  const current = () => scope.isCurrent() && requestId === mapInfoRequestId &&
    view.classList.contains('active') === active && targetMap === currentMapInfoId();
  try {
  if (!mapInfoData) {
    const data = await readClassicAsset('/ro/data/map-info.json');
    mapInfoData ??= data;
  }
  if (!current()) return;
  const summary = mapInfoData?.maps?.[targetMap];
  if (!summary) {
    mapInfoLoadingId = '';
    renderMapInfo(targetMap);
    return;
  }
  if (mapInfoCache.has(targetMap)) {
    mapInfoLoadingId = '';
    renderMapInfo(targetMap);
    return;
  }
  mapInfoLoadingId = targetMap;
  $('#mapInfoTitle').textContent = mapDisplayName(targetMap, '未命名地圖');
  $('#mapInfoTotal').textContent = '讀取中';
  $('#mapInfoSource').textContent = `正在讀取 ${mapDisplayName(targetMap, '未命名地圖')} 地圖資料`;
  try {
    const map = await readClassicAsset(summary.detail, { cache: 'no-store' });
    mapInfoCache.set(targetMap, map);
    if (current()) renderMapInfo(targetMap, map);
  } finally {
    if (current() && mapInfoLoadingId === targetMap) mapInfoLoadingId = '';
  }
  if (current() && minimapLive)
    updateMinimapTargets(minimapLive, {
      combatObserved: minimapCombatObserved,
    });
  } catch (error) {
    if (current()) throw error;
  }
}
function levelRangeText(range) {
  return range ? `Lv. ${range.min}～${range.max}` : '無一般怪物等級資料';
}
// Other screens retain the complete map catalog; the Player World Map receives
// only destinations admitted by the server-side player projection.
function isFarmableMapSummary(summary) {
  if (!summary) return false;
  return (
    Number(summary.normalMonsterCount ?? 0) > 0 ||
    Number(summary.combatMonsterCount ?? 0) > 0 ||
    Number(summary.bossCount ?? 0) > 0 ||
    (summary.primaryMonsters?.length ?? 0) > 0
  );
}
// 目標 shows only Native's farm target (derived.grindMap, from the pushed grind.map). The Web-saved grindTarget is never shown, and
// without a Native value the line says 尚未設定 instead of falling back to another map.
function syncGrindTargetSummary(state = lastState) {
  const transition = state?.grindHubTransition ?? state?.grindTarget?.hubTransition;
  if (transition?.active) {
    $('#grindTargetSummary').textContent =
      `掛機據點遷移中：前往${transition.hubName ?? transition.hubId}登記儲存點`;
    return;
  }
  const targetMap = String(state?.derived?.grindMap ?? '');
  const valid = /^[a-z0-9_]{1,31}$/.test(targetMap);
  $('#grindTargetSummary').textContent = valid
    ? `目標：${mapInfoData?.maps?.[targetMap]?.name ?? targetMap}`
    : '目標：尚未設定';
}
// A non-JSON reply to the farm-target press: one read of the state shows whether the server did take the target (no retry loop).
async function reconcileFarmTargetAfterNonJsonResponse(mapId) {
  const targetMap = String(mapId ?? '');
  if (connectionLock?.isLocked()) return null;
  await refresh({ full: false });
  return String(lastState?.grindTarget?.mapId ?? '') === targetMap ? lastState.grindTarget : null;
}
function renderWorldMapNodes() {
  const view = farmMapAvailabilityData?.worldMap;
  renderWorldMapDestinationList();
  if (!view) return;
  const image = $('#worldMapImage');
  const asset = '/ro/client/world-map/rainbow-world-map.png';
  image.dataset.gameSrc = asset;
  if (image.getAttribute('src') !== asset) image.src = asset;
  $('#worldMapCanvas').onclick = null;
  RainbowWorldMap.mount({view, config: RainbowWorldMapConfig,
    nodes: $('#worldMapNodes'), image, detail: $('#worldMapDetail'),
    select: id => view.maps[id]?.category === 'TOWN'
      ? selectTownWorldMap(id) : selectWorldMap(id),
    show: showWorldMapDetail, close: () => closeWorldMapDetail()});
}
function setSelectedWorldMap(mapId) {
  selectedWorldMapId = mapId;
  document.querySelectorAll('.world-map-region').forEach((region) => {
    const selected = region.dataset.mapIds.split(' ').includes(mapId);
    region.classList.toggle('selected', selected);
    region.dataset.mapSelected = String(selected);
  });
}
function closeWorldMapDetail({ restoreFocus = true } = {}) {
  const detail = $('#worldMapDetail');
  detail.classList.add('hidden');
  $('#worldMapDetailBackdrop').classList.add('hidden');
  $('#worldMapOverlay .world-map-stage').inert = false;
  $('#worldMapOverlay .world-map-destinations').inert = false;
  setSelectedWorldMap('');
  if (restoreFocus && !$('#worldMapOverlay').classList.contains('hidden'))
    (worldMapDetailTrigger?.isConnected ? worldMapDetailTrigger : $('#closeWorldMap')).focus();
  worldMapDetailTrigger = null;
}
function showWorldMapDetail() {
  $('#worldMapDetailBackdrop').classList.remove('hidden');
  $('#worldMapDetail').classList.remove('hidden');
  $('#worldMapOverlay .world-map-stage').inert = true;
  $('#worldMapOverlay .world-map-destinations').inert = true;
  $('#worldMapDetail').querySelector('button')?.focus();
}
async function selectWorldMap(mapId) {
  const summary = farmMapAvailabilityData?.worldMap?.maps?.[mapId];
  if (!summary || !farmMapAvailabilityData?.maps?.some((row) =>
    row.map === mapId && row.farmSelectionAvailable)) return;
  $('#worldMapNotice').classList.add('hidden');
  const category = farmMapAvailabilityData.destinationList?.wild?.some((row) => row.map === mapId)
    ? 'wild' : 'caves';
  if (selectedWorldMapCategory !== category && !$('#worldMapRegionSearch').value.trim()) {
    selectedWorldMapCategory = category;
    renderWorldMapDestinationList();
  }
  setSelectedWorldMap(mapId);
  const map = summary;
  if (selectedWorldMapId !== mapId) return;
  const detail = $('#worldMapDetail');
  if (detail.classList.contains('hidden')) worldMapDetailTrigger = document.activeElement;
  const title = document.createElement('h3');
  title.id = 'worldMapDetailTitle';
  title.textContent = `${map.name} ${map.id}（${RainbowWorldMap.rangeText(map.fullLevelRange)}）`;
  const heading = document.createElement('div');
  heading.className = 'world-map-detail-heading';
  const close = document.createElement('button');
  close.type = 'button';
  close.textContent = '關閉';
  close.onclick = () => closeWorldMapDetail();
  heading.append(title, close);
  const floorPicker = document.createElement('section');
  floorPicker.className = 'world-map-floor-picker';
  const region = farmMapAvailabilityData.worldMap.regions.find((candidate) =>
    candidate.mapIds?.includes(mapId),
  );
  const relatedMaps = (summary.dungeon
    ? Object.values(farmMapAvailabilityData.worldMap.maps).filter(
        (candidate) => candidate.dungeon?.id === summary.dungeon.id,
      )
    : (region?.mapIds ?? [])
        .map((candidateMapId) => farmMapAvailabilityData.worldMap.maps[candidateMapId])
        .filter(Boolean)
  ).sort(
    (a, b) =>
      (a.dungeon?.order ?? Number.MAX_SAFE_INTEGER) -
        (b.dungeon?.order ?? Number.MAX_SAFE_INTEGER) ||
      a.id.localeCompare(b.id),
  );
  if (relatedMaps.length > 1) {
    const floorTitle = document.createElement('b');
    floorTitle.textContent = summary.dungeon
      ? `${summary.dungeon.name}樓層`
      : region?.labelKind === 'red' ? `${region.name}樓層` : '同區域地圖';
    const floorButtons = document.createElement('div');
    floorButtons.className = 'world-map-floor-buttons';
    for (const floor of relatedMaps) {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'world-map-floor-button';
      button.dataset.mapId = floor.id;
      button.classList.toggle('selected', floor.id === mapId);
      button.setAttribute('aria-pressed', String(floor.id === mapId));
      button.textContent = `${floor.dungeon?.floorLabel ?? floor.name}　${levelRangeText(floor.levelRange)}`;
      button.onclick = () => void selectWorldMap(floor.id);
      floorButtons.append(button);
    }
    floorPicker.append(floorTitle, floorButtons);
  }
  const monsterTitle = document.createElement('b');
  monsterTitle.textContent = '主要怪物';
  const monsters = document.createElement('ul');
  for (const monster of map.primaryMonsters ?? []) {
    const row = document.createElement('li');
    row.textContent = `${monster.name}　Lv.${monster.level}　${monster.count} 隻`;
    monsters.append(row);
  }
  const controls = document.createElement('div');
  controls.className = 'controls';
  const availability = farmMapAvailabilityFor(mapId);
  const farmSelectionAvailable = farmMapSelectionAvailable(mapId, summary);
  const buttonState = availability?.buttonState ?? 'UNAVAILABLE_MAP';
  const teleportInfo = document.createElement('p');
  teleportInfo.className = 'world-map-teleport-info';
  teleportInfo.textContent = `地圖需求：${availability?.minLevel ? `Base Lv.${availability.minLevel}` : '未開放'}　傳送費：${availability?.cost === 0 ? '免費' : Number.isFinite(availability?.cost) ? `${availability.cost} Zeny` : '待確認'}　冷卻：${availability?.cooldownSeconds || farmMapAvailabilityData?.cooldownSeconds || 60} 秒`;
  const apply = document.createElement('button');
  apply.type = 'button';
  apply.className = 'primary';
  if (farmSelectionAvailable) {
    apply.textContent = buttonState === 'ALREADY_ON_TARGET_MAP' ? '已經在該地圖'
      : buttonState === 'LEVEL_TOO_LOW' ? `需要 Base Lv.${availability.minLevel}`
        : buttonState === 'WORLD_MAP_TELEPORT_COOLDOWN'
          ? `${worldMapCooldownLeft(availability)} 秒後可再次傳送`
          : buttonState === 'INSUFFICIENT_ZENY'
            ? `Zeny 不足：需 ${availability.cost}，現有 ${availability.currentZeny}`
            : '設定掛機地圖';
    apply.disabled = buttonState !== 'AVAILABLE';
    if (buttonState === 'WORLD_MAP_TELEPORT_COOLDOWN')
      startWorldMapCooldown(apply, availability,
        (left) => { apply.textContent = left > 0 ? `${left} 秒後可再次傳送` : '冷卻已結束，點擊重新確認'; },
        () => { if (selectedWorldMapId === mapId) void selectWorldMap(mapId); });
  }
  apply.onclick = () => {
    if (worldMapTravelPresentation?.state !== 'MAP_PORTAL_OPEN') return;
    const confirm = $('#worldMapConfirm');
    $('#worldMapConfirmTitle').textContent = `是否設定 ${map.name} 為掛機地圖？需要補給時，先前往世界樹，完成後自動前往此地掛機。`;
    $('#worldMapConfirmCost').textContent =
      `傳送費用：${availability?.cost === 0 ? '免費' : `${availability?.cost ?? '待確認'} Zeny`}`;
    const submit = $('#worldMapConfirmSubmit');
    submit.textContent = '設定掛機地圖';
    submit.disabled = false;
    prepareWorldMapTravelFilm('high');
    confirm.classList.remove('hidden');
    $('#worldMapConfirmCancel').onclick = () => {
      confirm.classList.add('hidden');
      apply.focus();
    };
    submit.onclick = async () => {
      if (!worldMapTravelPresentation?.beginSubmission()) return;
      const travelLifetime = globalThis.CommandTracking.scope(worldMapTravelLifetime.signal), travelSignal = travelLifetime.signal, travelOwner = appCommandScope(Number(lastState?.character?.charId));
      submit.disabled = true;
      apply.disabled = true;
      try {
        const commandId = crypto.randomUUID(), charId = Number(lastState?.character?.charId), scope = appCommandScope(charId);
        const arrivalPromise = waitForWorldMapAuthority(state => state.player?.currentMap === mapId && state.player?.phase === 'AUTO_FARM', 30000, {commandId, charId}, travelSignal);
        // W-HUNT-a (control ruling 2): the film starts only on Native's pushed frame carrying stage 'travel' (route TRAVEL), never on
        // the 202; START (already there) and SUPPLY (supply first) have no film. The final result is the arv under closedThrough.
        const filmed = worldMapFarmRoute(commandId, charId, travelSignal, () => {
          if (travelSignal.aborted || !travelOwner.isCurrent()) return;
          confirm.classList.add('hidden');
          worldMapTravelPresentation.preflightAccepted({ mapId, name: map.name });
        }, (routed) => {
          if (!travelSignal.aborted && travelOwner.isCurrent()) $('#worldMapStatus').textContent = worldMapFarmRouteText(routed, map.name);
        });
        const posted = api('/api/grind-target', {
          method: 'POST', command: true, signal: travelSignal, isCurrent: scope.isCurrent,
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({mapId, requestId: commandId, commandId}),
        }).then(result => {
          if (scope.isCurrent() && !travelSignal.aborted) deliverAppCommand(result, commandId, charId);
          return result;
        }).catch(error => {
          if (!scope.isCurrent() || travelSignal.aborted) throw error;
          if (!rejectAppCommand(error, commandId, charId)) $('#worldMapStatus').textContent = '結果未定，繼續等候伺服器推送';
          return arrivalPromise.then(arrival => ({arrival}));
        });
        const result = await Promise.race([posted, arrivalPromise.then(arrival => ({arrival}))]);
        if (travelSignal.aborted || !travelOwner.isCurrent()) return;
        if (!filmed()) $('#worldMapStatus').textContent = `已送出 ${map.name}，等待遊戲伺服器決定路線`;
        const arrival = result.arrival ?? await arrivalPromise;
        if (travelSignal.aborted || !travelOwner.isCurrent()) return;
        confirm.classList.add('hidden');
        if (!filmed()) { // no film was announced (START / SUPPLY): nothing to land, close the map on the result
          worldMapTravelPresentation.preflightRejected();
          closeWorldMap();
          renderWorldMapNodes();
          showWorldMapArrival(map.name);
        } else {
          worldMapTravelPresentation.authoritativeArrival(arrival.player.currentMap,
        arrival.maps?.find(row => row.map === arrival.player.currentMap)?.name ||
        arrival.towns?.find(town => town.map === arrival.player.currentMap)?.name || arrival.player.currentMap);
        }
      } catch (error) {
        if (travelSignal.aborted || !travelOwner.isCurrent()) return;
        if (travelSignal.aborted || !travelOwner.isCurrent()) return;
        settleWorldMapPressFailure(error);
        confirm.classList.add('hidden');
        showWorldMapNotice(worldMapRefusalText(error));
      } finally {
        if (!travelSignal.aborted && travelOwner.isCurrent()) {
          submit.disabled = false;
          apply.disabled = false;
        }
        travelLifetime.abort();
      }
    };
    submit.focus();
  };
  controls.append(apply);
  detail.replaceChildren(
    heading,
    teleportInfo,
    floorPicker,
    monsterTitle,
    monsters,
    controls,
  );
  showWorldMapDetail();
}
function renderWorldMapDestinationList() {
  const input = $('#worldMapRegionSearch');
  const list = $('#worldMapRegionIndex');
  const tabs = $('#worldMapCategoryTabs');
  const categories = [
    { id: 'towns', label: '城鎮' },
    { id: 'wild', label: '野外' },
    { id: 'caves', label: '洞穴' },
  ];
  $('#worldMapSavedTown').textContent =
    `儲存據點：${farmMapAvailabilityData?.player?.savedTown?.name ?? '尚未設定'}`;
  $('#worldMapSavedTownHint').classList.toggle('hidden',
    farmMapAvailabilityData?.player?.savedTownSetupRequired !== true);
  const render = () => {
    tabs.replaceChildren(...categories.map((category) => {
      const button = document.createElement('button');
      button.type = 'button';
      button.role = 'tab';
      button.id = `worldMapTab-${category.id}`;
      button.textContent = category.label;
      button.dataset.category = category.id;
      button.setAttribute('aria-controls', 'worldMapRegionIndex');
      button.setAttribute('aria-selected', String(selectedWorldMapCategory === category.id));
      button.tabIndex = selectedWorldMapCategory === category.id ? 0 : -1;
      button.onclick = () => {
        input.value = '';
        $('#worldMapNotice').classList.add('hidden');
        closeWorldMapDetail({ restoreFocus: false });
        selectedWorldMapCategory = category.id;
        render();
      };
      button.onkeydown = (event) => {
        const offset = event.key === 'ArrowRight' ? 1 : event.key === 'ArrowLeft' ? -1 : 0;
        if (!offset) return;
        event.preventDefault();
        const index = categories.findIndex((entry) => entry.id === category.id);
        input.value = '';
        $('#worldMapNotice').classList.add('hidden');
        closeWorldMapDetail({ restoreFocus: false });
        selectedWorldMapCategory = categories[(index + offset + categories.length) % categories.length].id;
        render();
        tabs.querySelector(`[data-category="${selectedWorldMapCategory}"]`)?.focus();
      };
      return button;
    }));
    list.setAttribute('aria-labelledby', `worldMapTab-${selectedWorldMapCategory}`);
    list.dataset.category = selectedWorldMapCategory;
    const worldMaps = farmMapAvailabilityData?.worldMap?.maps ?? {};
    // G8L-236: the search box searches items only (rainbow-item-search.js, absent in app.js-only harnesses).
    if (globalThis.RainbowItemSearch?.mountQuery(list, input, farmMapAvailabilityData, selectWorldMap)) return;
    // Save hubs and service interiors stay server destinations but are not towns.
    const rows = (farmMapAvailabilityData?.destinationList?.[selectedWorldMapCategory] ?? [])
      .filter((row) => selectedWorldMapCategory !== 'towns' ||
        (worldMaps[row.map]?.category === 'TOWN' && !/_in\d*$/.test(row.map)));
    const listed = RainbowWorldMap.listRows(rows, worldMaps);
    const nameCount = new Map();
    for (const row of rows) nameCount.set(row.name, (nameCount.get(row.name) ?? 0) + 1);
    list.replaceChildren(...listed
      .map((row) => {
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'world-map-destination';
        button.dataset.mapId = row.map;
        button.dataset.category = selectedWorldMapCategory;
        button.title = row.name;
        const name = document.createElement('span');
        const level = selectedWorldMapCategory === 'towns' && !row.range ? '' : `（${RainbowWorldMap.rangeText(row.range)}）`;
        name.textContent = `${row.name}${nameCount.get(row.name) > 1 ? ` ${row.map}` : ''}${level}`;
        button.append(name);
        button.classList.toggle('long-name', [...row.name.replace(/\s/g, '')].length > 12);
        button.onclick = () => {
          if (selectedWorldMapCategory === 'towns') selectTownWorldMap(row.map);
          else void selectWorldMap(row.map);
        };
        return button;
      }));
  };
  input.oninput = render;
  render();
}
async function ensureWorldMapTravelPresentation() {
  if (worldMapTravelPresentation) return worldMapTravelPresentation;
  worldMapTravelModulePromise ||= import('/world-map-teleport-presentation.mjs');
  const { createWorldMapTeleportPresentation } =
    await worldMapTravelModulePromise;
  if (worldMapTravelPresentation) return worldMapTravelPresentation;
  const media = await ensureHeimdallMedia();
  if (worldMapTravelPresentation) return worldMapTravelPresentation;
  worldMapTravelPresentation = createWorldMapTeleportPresentation({
    playPresentation: destination => {
      const hold = worldMapTravelWaiting ? null : travelHold(destination);
      travelFilmHeld = hold !== null; travelInterestEarly = false;
      return worldMapTravelWaiting ? Promise.resolve() : media.play(destination, hold);
    },
    stopPresentation: () => media.stop(),
    showFallback: destination => { if (!worldMapTravelWaiting) media.showFallback(destination); },
    pauseBgm: () => $('#bgm').pause(),
    resumeBgm: (mapId) => setMusicContext(mapId || musicMapContext()),
    onStage: (stage) => {
      if (stage === 'PREFLIGHT_PENDING') {
        worldMapTravelWaiting = false;
        clearWorldMapTravelBlockTimer();
        // C-1 releases a stalled presentation at 3 s. bridge-hold R4: a film that is playing is not stalled (it was cut at about 3 s, before its 3.5 s hold):
        // it ends by itself (heimdall-media bounds playback and the hold), and its end releases the lock (WAIT_FOR_ARRIVAL below) or the arrival completes it.
        worldMapTravelBlockTimer = setTimeout(() => { if (!filmPlaying()) releaseWorldMapTravelBlock(); }, 3000);
      }
      if (['IDLE', 'MAP_PORTAL_OPEN', 'ARRIVED'].includes(stage)) {
        clearWorldMapTravelBlockTimer();
        worldMapTravelWaiting = false;
        delete $('#worldMapOverlay').dataset.travelWaiting;
        $('#worldMapOverlay').setAttribute('aria-modal', 'true');
      }
      const locked = !worldMapTravelWaiting && ['PREFLIGHT_PENDING', 'TELEPORT_CONFIRMED',
        'FINAL_TELEPORT', 'WAIT_FOR_ARRIVAL'].includes(stage);
      $('#worldMapOverlay').dataset.travelState = stage;
      $('#worldMapOverlay').setAttribute('aria-busy', String(locked));
      $('#worldMapOverlay').querySelector('.world-map-layout').inert = locked;
      $('#closeWorldMap').disabled = locked;
      $('#worldMapConfirmCancel').disabled = locked;
      const label = {
        MAP_PORTAL_OPEN: '',
        PREFLIGHT_PENDING: '正在確認傳送資格',
        TELEPORT_CONFIRMED: '傳送之陣正在啟動',
        FINAL_TELEPORT: '正在傳送',
        WAIT_FOR_ARRIVAL: '等待伺服器確認抵達', ARRIVED: '',
      }[stage];
      if (stage === 'PREFLIGHT_PENDING') $('#worldMapNotice').classList.add('hidden');
      if (stage === 'WAIT_FOR_ARRIVAL' && !$('#worldMapTravelCinematic').classList.contains('hidden')) {
        const status = $('#worldMapTravelCinematicStatus');
        status.textContent = `正在前往${worldMapTravelFilmTarget || '目的地'}`;
        status.classList.remove('hidden');
      }
      if (stage === 'IDLE' || stage === 'MAP_PORTAL_OPEN') showWorldMapTravelFilm(false);
      if (label !== undefined) $('#worldMapStatus').textContent = label;
      if (stage === 'WAIT_FOR_ARRIVAL' || worldMapTravelWaiting) releaseWorldMapTravelBlock();
    },
    onComplete: ({ mapId, name }) => {
      showWorldMapTravelFilm(false);
      $('#worldMapConfirm').classList.add('hidden');
      closeWorldMap();
      showWorldMapArrival(name || mapId);
    },
    onFailure: (error) => {
      showWorldMapTravelFilm(false);
      showWorldMapNotice(teleportBlockedMessage(error?.message ?? '傳送未完成'));
    },
  });
  const acceptTravel = worldMapTravelPresentation.preflightAccepted;
  worldMapTravelPresentation.preflightAccepted = (destination) => {
    worldMapTravelFilmTarget = destination?.name || destination?.mapId || '';
    const accepted = acceptTravel(destination);
    // odin-smooth R3: the Heimdall film is Legacy's loading screen (MapRenderer.js:193-232 loads behind UI/Background.js's picture): the destination's
    // files are fetched while it plays (both sends, /api/grind-target and /api/world-map-teleport, start the film here); only after the eye was opened (no eye, no extra data).
    // R7 (user 12/08 19:45): the World Tree always (its NPCs are loaded and decoded behind the film: opening-preload npcMedia, odin-rbl-stage prime).
    if (accepted && (odinEyeSeen || destination?.mapId === 'g8l_hub')) {
      globalThis.roOpeningPreload?.map(destination.mapId, true);
      // R4: Legacy itself loads it too (parsed, on the GPU: odin-rbl-stage prime) - for an open eye the arrival loads it anyway; a closed eye only off Save-Data.
      if (odinSightWanted || !globalThis.navigator?.connection?.saveData) odinRblStage?.prime?.(destination.mapId);
    }
    return accepted;
  };
  const acceptArrival = worldMapTravelPresentation.authoritativeArrival;
  worldMapTravelPresentation.authoritativeArrival = (...args) => {
    const accepted = acceptArrival(...args);
    // R5: Native's arrival comes 0.03-0.2 s after the confirm (R82 frames): releasing here cut the film at once, so the 3.5 s hold never came and the eye
    // showed 地圖準備中 instead (the user's report). A film that waits for the eye's map plays on; its end completes the arrival (finish: ARRIVED).
    if (accepted) heimdallMedia?.arrived(); // the film's one skip (heimdall-media.mjs) may show once the destination is loaded
    // 使用者 12/15 (global rule): an arrival never cuts a film that is on screen, held or not: it plays out (or the player skips it), and its end completes the arrival.
    if (accepted && !travelFilmHeld && $('#worldMapTravelCinematic').classList.contains('hidden')) {
      clearWorldMapTravelBlockTimer();
      if (worldMapTravelPresentation.isTransitionActive()) releaseWorldMapTravelBlock();
    } else if (accepted) switchInterestBehindFilm(args[0]);
    return accepted;
  };
  // The confirm click is the player's gesture; it unlocks film playback with sound.
  $('#worldMapConfirmSubmit').addEventListener('click', primeWorldMapTravelFilm, true);
  return worldMapTravelPresentation;
}
// The retained media controller is presentation-only. Assets stay in the private package.
let heimdallMediaPromise;
let heimdallMedia;
let worldMapTravelFilmTarget = '';
function ensureHeimdallMedia() {
  return heimdallMediaPromise ||= import('/heimdall-media.mjs').then(({ createHeimdallMedia, filmSkipButton }) => {
    heimdallMedia = createHeimdallMedia({
      video: $('#worldMapTravelVideo'), overlay: $('#worldMapTravelCinematic'), skipButton: filmSkipButton($('#worldMapTravelCinematic')),
      status: $('#worldMapTravelCinematicStatus'), backdrop: $('#worldMapTravelBackdrop'),
      getAudio: () => ({ muted: !(audioPrefs.soundEnabled && !audioPrefs.muted),
        volume: audioPrefs.soundVolume / 100 * masterGain() }),
    });
    return heimdallMedia;
  });
}
function prepareWorldMapTravelFilm(priority = 'low') {
  void ensureHeimdallMedia().then(media => media.preload(priority));
}
function primeWorldMapTravelFilm() { heimdallMedia?.unlock(); }
function showWorldMapTravelFilm(visible) {
  if (!visible) heimdallMedia?.stop();
}
// odin-smooth R3: the eye has been opened since this login (logout reloads the page); only then is a new map fetched ahead (no eye, no extra data).
// Declared here, with what reads it, inside the world-map slices scripts/heimdall-browser-fixture.mjs and scripts/test-g211-c1-overlay-cap.mjs run.
// var, not let (map-stuck 12/06): an eye remembered open sets it while this script is still running (roOdinEye.mount above calls odinSightIntent
// at once); a let down here is not initialised yet then, the throw is swallowed by the eye and the lane is never asked: 地圖準備中 0% for good.
var odinEyeSeen = odinEyeSeen === true;
let travelFilmHeld = false; // R5: this travel's film holds for the eye's map (travelHold): the arrival does not cut it
// R5: closing the world map changes the page's interest (currentWebInterest) and restartStatePolling reopens the state stream, and with it the eye's
// session: its new base enters the kept map again from black (odin-rbl-stage enter: parked), 1 s of dark eye after the film (real-page frames).
// After a held film's arrival the switch is made behind the film, once the destination has loaded (a reopen while Legacy loads lets the load go:
// stage leave); closeWorldMap then finds the interest unchanged and keeps the stream (openStateStream).
let travelInterestEarly = false;
function switchInterestBehindFilm(mapId) {
  if (!travelFilmHeld || travelInterestEarly || $('#worldMapTravelCinematic').classList.contains('hidden')) return; // film over: closeWorldMap does it
  if (odinRblStage?.mapState?.(mapId) === 'loading') { setTimeout(switchInterestBehindFilm, 100, mapId); return; }
  travelInterestEarly = true;
  void reportWebPresence();
  restartCombatDelivery();
  restartStatePolling();
}
// G8L-211 bridge-hold (R4, the user's pick): an open eye shows the destination after the film, so the film waits for it - at 3.5 s (the sword in, just lit, the
// pose set; the same frame in all three endings) it holds while Legacy still loads the map, with Legacy's loading bar (UI/Background.js:299-331 setPercent,
// fed by the map load's own MAP_PROGRESS, Renderer/MapRenderer.js:416-421), gold, 'into <map> NN%'; loaded, it plays on. A closed eye has nothing to wait for.
// R7 (user 12/08 19:35-19:45): the trips into the World Tree that are not World Map travels (a service entered from another map: service-entry.mjs, its
// Heimdall film; 回世界樹: world-tree-return.mjs) load it ahead as the bridge does (preflightAccepted above): the preload (urgent, its NPCs: opening-preload
// npcMedia) and Legacy's prime, its NPCs in sight decoded (odin-rbl-stage), a closed eye only off Save-Data. On the World Tree already: nothing.
globalThis.roWorldTreeAhead = () => {
  if (lastState?.character?.map === 'g8l_hub') return;
  globalThis.roOpeningPreload?.map('g8l_hub', true);
  if (odinSightWanted || !globalThis.navigator?.connection?.saveData) odinRblStage?.prime?.('g8l_hub');
};
// 回世界樹 keeps its travel overlay until Legacy has the World Tree and those looks (world-tree-return.mjs), as Legacy's loading screen stays until the map is
// in (Renderer/MapRenderer.js:193-232): at most 15 s, none for a stage not loading it (mapState null: none, failed, Save-Data)
// and none for a closed eye (nothing of it is on the screen; its load goes on behind).
// 1 while Legacy still loads that map behind a film (what roWorldTreeReady and travelHold wait for too), else 0: the film's skip button waits for 0.
globalThis.roMapLoadPending = mapId => (odinRblStage?.mapState?.(mapId) === 'loading' && odinSightWanted ? 1 : 0);
globalThis.roWorldTreeReady = () => new Promise(resolve => { const end = Date.now() + 15000, check = () => (odinRblStage?.mapState?.('g8l_hub') === 'loading' && odinSightWanted && Date.now() < end ? setTimeout(check, 100) : resolve()); check(); });
function travelHold(destination) {
  if ((!odinEyeSeen || !odinSightWanted) && destination?.mapId !== 'g8l_hub') return null; // R7: the World Tree's NPCs are decoded before the film goes
  const stage = odinRblStage, mapId = destination?.mapId;
  if (!stage?.mapState) return null; // a map not primed (not in the tree, failed) is not waited for either: mapState null
  return { ready: () => stage.mapState(mapId) !== 'loading', paint: on => paintTravelHold(on, stage, mapId, mapDisplayName(mapId, destination.name)) };
}
// The share is the larger of two real counts: Legacy's own load progress (files, then parse and GPU) and the destination's bytes already read by the
// preload (roOpeningPreload, the same files; up to 90%: what is left after the download is Legacy's). It never goes back.
let travelHoldShare = 0;
function loadShare(stage, done) {
  const p = globalThis.roOpeningPreload?.progress(), bytes = p?.sized && p.total > 0 ? p.loaded / p.total : 0;
  return Math.max(done ? 100 : Math.min(99, Number(stage.loadPercent()) || 0), Math.floor(bytes * 90));
}
function paintTravelHold(on, stage, mapId, name) {
  const overlay = $('#worldMapTravelCinematic'), status = $('#worldMapTravelCinematicStatus');
  overlay.toggleAttribute('data-hold', on);
  status.classList.toggle('hidden', !on);
  if (!on) { travelHoldShare = 0; return; }
  travelHoldShare = Math.max(travelHoldShare, loadShare(stage, stage.mapState(mapId) === 'ready'));
  overlay.style.setProperty('--travel-load', String(travelHoldShare / 100));
  status.textContent = `正在進入 ${name}　${travelHoldShare}%`;
}
function filmPlaying() {
  const film = $('#worldMapTravelCinematic');
  return !film.classList.contains('hidden') && film.dataset.presentation === 'playing';
}
// This deadline only releases presentation locks; the pushed arrival keeps its owner.
let worldMapTravelBlockTimer = null;
let worldMapTravelWaiting = false;
function clearWorldMapTravelBlockTimer() {
  clearTimeout(worldMapTravelBlockTimer);
  worldMapTravelBlockTimer = null;
}
function releaseWorldMapTravelBlock() {
  clearWorldMapTravelBlockTimer();
  worldMapTravelWaiting = true;
  showWorldMapTravelFilm(false);
  const overlay = $('#worldMapOverlay');
  overlay.dataset.travelWaiting = 'true';
  overlay.setAttribute('aria-busy', 'false');
  overlay.setAttribute('aria-modal', 'false');
  overlay.querySelector('.world-map-layout').inert = false;
  $('#closeWorldMap').disabled = false;
  $('#worldMapConfirmCancel').disabled = false;
  $('#worldMapConfirm').classList.add('hidden');
  document.body.classList.remove('world-map-open');
  showWorldMapNotice('等待伺服器確認抵達');
}
function showWorldMapNotice(message) {
  $('#worldMapStatus').textContent = message;
  const notice = $('#worldMapNotice');
  notice.textContent = message;
  notice.classList.remove('hidden');
}
async function openWorldMap() {
  const generation = ++worldMapOpenGeneration, scope = captureClassicAccountScope();
  const current = () => generation === worldMapOpenGeneration && scope.isCurrent();
  const presentation = await ensureWorldMapTravelPresentation();
  if (!current()) return;
  // G8L-211 W-UI: close only hides a waiting travel (the pushed arrival still completes it). Opening again is the
  // player leaving that wait: end its presentation and its UI observers, send nothing, cancel nothing in Native.
  if (worldMapTravelWaiting && presentation.isTransitionActive()) {
    presentation.dispose();
    worldMapTravelLifetime.abort();
    worldMapTravelLifetime = new AbortController();
    setMusicContext(musicMapContext());
  }
  if (!presentation.open()) return;
  $('#worldMapNotice').classList.add('hidden');
  selectedWorldMapCategory = 'towns';
  RainbowWorldMap.cancelPendingTap();
  closeWorldMapDetail({ restoreFocus: false });
  $('#worldMapOverlay').classList.remove('hidden');
  worldMapZoom?.reset();
  document.body.classList.add('world-map-open');
  activateDeferredGameImages();
  prepareWorldMapTravelFilm();
  farmMapAvailabilityData = null;
  farmMapAvailabilityPromise = null;
  try {
    await loadFarmMapAvailability();
  } catch (error) {
    if (!current()) return;
    closeWorldMap();
    throw error;
  }
  if (!current() || presentation.state !== 'MAP_PORTAL_OPEN') return;
  renderWorldMapNodes();
  syncGrindTargetSummary();
  void reportWebPresence();
  restartCombatDelivery();
  restartStatePolling();
  $('#closeWorldMap').focus();
}
function closeWorldMap() {
  if (worldMapTravelPresentation?.isTransitionActive() && !worldMapTravelWaiting) return;
  clearWorldMapTravelBlockTimer();
  showWorldMapTravelFilm(false);
  worldMapOpenGeneration += 1;
  worldMapTravelPresentation?.cancel();
  RainbowWorldMap.cancelPendingTap();
  closeWorldMapDetail({ restoreFocus: false });
  $('#worldMapConfirm').classList.add('hidden');
  $('#worldMapOverlay').classList.add('hidden');
  worldMapZoom?.reset();
  document.body.classList.remove('world-map-open');
  travelInterestEarly = false; // the overlay is hidden now: the interest is the same
  void reportWebPresence();
  restartCombatDelivery();
  restartStatePolling();
  $('#openWorldMap').focus();
}
function syncMapInfoToLive(live) {
  if (
    !live?.map ||
    !mapInfoData ||
    !$('#mapInfo').classList.contains('active') ||
    live.map === mapInfoRenderedId ||
    live.map === mapInfoLoadingId
  )
    return;
  void loadMapInfo(live.map).catch((error) => {
    if (live.map === currentMapInfoId()) {
      renderMapInfo(live.map);
      $('#mapInfoSource').textContent = error.message;
    }
  });
}
function renderInventoryList(target, category) {
  if (inventoryLoading) {
    const loading = document.createElement('p');
    loading.className = 'inventory-empty';
    loading.textContent = '背包載入中，等待遊戲伺服器同步';
    loading.setAttribute('role', 'status');
    target.replaceChildren(loading);
    return;
  }
  const filtered = inventoryItems.filter((item) => item.category === category);
  target.replaceChildren(
    ...(filtered.length
      ? filtered
      : [{ empty: true, name: '此分類目前沒有道具' }]
    ).map((item) => {
      const node = document.createElement('div');
      if (item.empty) {
        node.className = 'inventory-empty';
        node.textContent = item.name;
        return node;
      }
      node.className = 'inventory-item';
      const resolvedItem = item.category === 'equipment'
        ? window.roAssetResolver?.resolveEquipmentAsset(item)
        : window.roAssetResolver?.resolveItemAsset(item);
      node.dataset.binId = item.binId ?? '';
      node.dataset.itemKey = item.itemKey ?? '';
      node.dataset.inventoryIndex = Number.isInteger(item.inventoryIndex)
        ? String(item.inventoryIndex)
        : '';
      node.dataset.inventoryGeneration = Number.isInteger(item.inventoryGeneration)
        ? String(item.inventoryGeneration)
        : '';
      node.dataset.itemAmount = Number.isFinite(Number(item.amount))
        ? String(item.amount)
        : '';
      node.dataset.category = item.category;
      node.dataset.blockedReason = item.equipRestriction || '';
      node.dataset.action =
        item.category === 'card'
          ? 'card'
          : item.category === 'equipment'
            ? item.equipped
              ? 'unequip'
              : 'equip'
            : 'use';
      if (
        item.category === 'card' &&
        inventoryMatchesIdentity(item, selectedCardIdentity())
      ) node.classList.add('card-selected');
      const cardArt = attachCardArtPreviewData(node, item, resolvedItem);
      attachItemDetailData(node, item, resolvedItem);
      node.title = item.category === 'equipment'
        ? `${equipmentTooltip(resolvedItem, item)}\n\n${item.equipped ? '雙擊卸下' : item.canEquip === false ? item.equipRestriction || '此裝備目前無法穿上' : '雙擊裝備'}`
        :
        item.binId === null && !Number.isInteger(item.inventoryIndex)
          ? '等待角色資料同步'
          : item.category === 'equipment'
            ? item.equipped
              ? '雙擊卸下'
              : item.canEquip === false
                ? item.equipRestriction || '此裝備目前無法穿上'
                : '雙擊裝備'
            : item.usable
              ? '雙擊使用'
              : '此物品不可使用';
      const icon = createItemIcon(item, resolvedItem);
      if (cardArt) {
        const trigger = document.createElement('button');
        trigger.type = 'button';
        trigger.className = 'card-art-trigger';
        trigger.setAttribute(
          'aria-label',
          `查看${localizedItemDisplayName(item)}原廠卡片美術`,
        );
        trigger.setAttribute('aria-haspopup', 'dialog');
        attachCardArtPreviewData(trigger, item, resolvedItem);
        trigger.append(icon);
        node.append(trigger);
      } else node.append(icon);
      const text = document.createElement('span');
      const name = document.createElement('b');
      bindItemName(name, item, (text) => `${item.refine ? `+${item.refine} ` : ''}${text}`);
      const amount = document.createElement('small');
      amount.textContent = item.equipRestriction
        ? `${item.equipRestriction} · 持有 × ${item.amount}`
        : `${item.equipped ? '裝備中' : '持有'} × ${item.amount}`;
      text.append(name, amount);
      node.append(text);
      return node;
    }),
  );
}
function renderInventory() {
  renderInventoryList($('#inventoryList'), inventoryCategory);
  renderInventoryList($('#equipmentInventoryList'), 'equipment');
}
function equippedItemEntries() {
  return inventoryItems.filter((item) => item.category === 'equipment' && item.equipped).map(itemEquipmentEntry);
}
function setInventoryLoading(loading) {
  inventoryLoading = loading;
  if (loading) {
    inventoryItems = [];
    optimisticItemActions.clear();
    clearTimeout(inventoryItemClickTimer);
    closeCardArtPreview({ restoreFocus: false });
    closeCardMergeDialog({ restoreFocus: false });
  } else setInventory(lastState?.inventory ?? []);
  for (const node of [$('#inventoryList'), $('#equipmentInventoryList'), ...document.querySelectorAll('.equip-slot')]) {
    node.inert = loading;
    node.setAttribute('aria-busy', String(loading));
    node.setAttribute('aria-disabled', String(loading));
    node.style.opacity = loading ? '0.5' : '';
  }
  $('#cardArtPreviewAction').disabled = loading;
  if (loading) setInventory([]);
}
function setInventory(items = []) {
  inventoryItems = inventoryLoading ? [] : globalThis.GhostIslandItemOptimistic?.project(items, optimisticItemActions.values()) ?? items;
  $('#inventoryTotal').textContent = inventoryLoading ? '載入中' : `${inventoryItems.length} 種`;
  renderInventory();
}
function taskInProgress() {
  // P4 W-c: the retired quest fields (onboarding, Eden journey, questRuntime, questJournal) no longer hold the AFK controls.
  return Date.now() < taskCommandPendingUntil;
}
const equipmentSlotBits = [
  [1024, 'costumeHeadTop'],
  [2048, 'costumeHeadMid'],
  [4096, 'costumeHeadLow'],
  [8192, 'costumeGarment'],
  [256, 'headTop'],
  [512, 'headMid'],
  [1, 'headLow'],
  [2, 'rightHand'],
  [4, 'garment'],
  [8, 'accessoryRight'],
  [16, 'armor'],
  [32, 'leftHand'],
  [64, 'shoes'],
  [128, 'accessoryLeft'],
];
function itemEquipmentEntry(item) {
  const mask = Number(item.equipMask || item.equipTarget || 0);
  return {
    binId: item.binId,
    itemKey: item.itemKey,
    itemId: item.itemId,
    equipMask: Number(item.equipMask || 0),
    equipTarget: Number(item.equipTarget || 0),
    slot:
      equipmentSlotBits.find(([bit]) => (mask & bit) !== 0)?.[1] ?? 'unknown',
    amount: item.amount,
    refine: item.refine,
    aegisName: item.aegisName,
    name: item.name,
  };
}

function syncAdminSurfaceLink(adminSurface) {
  const headerRow = document.querySelector(
    '#game header.brand > div:last-child',
  );
  if (!headerRow) return;
  const existing = $('#adminObservatoryLink');
  if (!adminSurface) {
    existing?.remove();
    return;
  }
  if (existing) return;
  const link = document.createElement('a');
  link.id = 'adminObservatoryLink';
  link.href = '/admin/observatory.html';
  link.target = '_blank';
  link.className = 'admin-nav-link';
  link.setAttribute('aria-label', '管理後台：Web 體驗監控');
  link.textContent = '管理後台';
  const logout = $('#logout');
  if (logout) headerRow.insertBefore(link, logout);
  else headerRow.append(link);
}

// G8L-211: nothing polls for the arrival. The wait is settled by what Native pushes (map / phase on the state stream) and a
// rejection by the pushed `command` row; the only read is the one availability load after the arrival (a user-action result).
const pushedStateWaiters = new Set();
let worldMapTravelLifetime = new AbortController();
function settlePushedStateWaiters() {
  for (const waiter of [...pushedStateWaiters]) waiter();
}
function pushedPlayerView() {
  const derived = lastState?.derived ?? {}, character = lastState?.character ?? {};
  return { currentMap: derived.map ?? character.map ?? null, phase: derived.runtimePhase ?? derived.phase ?? null };
}
// W-HUNT-a: watch one go-farm command's pushed rows (memory only, no read, no timer). onFilm runs once, on the first row carrying
// stage 'travel' before the command is final; onRoute gets the routed receipt row once. Returns whether the film was started.
function worldMapFarmRoute(commandId, charId, signal, onFilm, onRoute) {
  const bus = globalThis.StateDelta.commands;
  let film = false, routed = false;
  void globalThis.StateDelta.followResult(commandId, {bus, charId, deadlineMs: null, signal, until: row => film || bus.isTerminal(row), onUpdate: row => {
    if (bus.isTerminal(row)) return;
    if (row?.routed && !routed) { routed = true; onRoute(row); }
    if (row?.stage === 'travel' && !film) { film = true; onFilm(); }
  }});
  return () => film;
}
function worldMapFarmRouteText(routed, name) { // a supply journey's next destination (#90) or the hunt route (P-ASYNC-5 §2.3)
  const route = routed?.receipt?.route;
  const words = globalThis.ReasonText.scope('worldMapFarm');
  const key = routed?.routeReason === 'NEXT_DESTINATION_SET' ? 'NEXT_DESTINATION_SET' : route === 'SUPPLY' ? 'SUPPLY' : route === 'START' ? 'START' : 'TRAVEL';
  return words[key].replace('{name}', () => name);
}
async function waitForWorldMapAuthority(predicate, _timeoutMs = 30000, command = null, signal = worldMapTravelLifetime.signal) {
  const charId = Number(command?.charId ?? lastState?.character?.charId), owner = appCommandScope(charId),
    current = () => !signal.aborted && owner.isCurrent();
  const player = await new Promise((resolve, reject) => {
    const commandObserver = new AbortController();
    let settled = false;
    const settle = (fn, value) => {
      if (settled) return;
      settled = true;
      pushedStateWaiters.delete(check);
      signal.removeEventListener('abort', cancel);
      owner.signal?.removeEventListener('abort', cancel);
      commandObserver.abort();
      fn(value);
    };
    const cancel = () => settle(reject, signal.reason ?? new Error('畫面已切換，停止等待傳送結果'));
    const check = () => { if (!current()) { settle(reject, new Error('COMMAND_SCOPE_STALE')); return; } if (predicate({ player: pushedPlayerView() })) settle(resolve, pushedPlayerView()); };
    signal.addEventListener('abort', cancel, { once: true });
    owner.signal?.addEventListener('abort', cancel, { once: true });
    pushedStateWaiters.add(check);
    // W-HUNT-a: NEXT_DESTINATION_UNCHANGED (#90) is final on its receipt: Native keeps the journey's own command and this one never
    // enters closedThrough, so it is answered here (the journey goes on to the destination already chosen).
    const unchanged = (row) => row?.status === 'CONFIRMED' && row.reasonCode === 'NEXT_DESTINATION_UNCHANGED';
    const terminal = (row) => (['ABANDONED', 'REJECTED', 'FAILED', 'CANCELLED'].includes(row?.status) || unchanged(row) || row?.status === 'CONFIRMED' && Number.isSafeInteger(row.closedThrough) && row.closedThrough > 0) && row.reasonCode !== 'SUPPLY_RESTART_RETRY_REQUIRED';
    const finishCommand = (row) => {
      if (unchanged(row)) settle(reject, new Error(globalThis.ReasonText.text('NEXT_DESTINATION_UNCHANGED', 'base')));
      else if (row?.status === 'CONFIRMED') {
        // A retained arv closes the command, not the current position. Never leave an old arrival ready to play later.
        if (current() && predicate({player: pushedPlayerView()})) settle(resolve, pushedPlayerView());
        else settle(reject, new Error(globalThis.ReasonText.scope('worldMapFarm').FINISHED));
      } else if (row) settle(reject, new Error(row.reasonCode || 'WORLD_MAP_TELEPORT_REJECTED'));
      else settle(reject, new Error('畫面已切換，停止等待傳送結果'));
    };
    if (terminal(command)) finishCommand(command);
    else if (command?.commandId) {
      void globalThis.StateDelta?.followResult(command.commandId, {
        deadlineMs: _timeoutMs, charId, isCurrent: current,
        onDeadline: () => { if (current()) $('#worldMapStatus').textContent = globalThis.StateDelta.COMMAND_OUTCOME_TEXT.CHECKING; },
        signal: commandObserver.signal,
        until: terminal,
      }).then(finishCommand);
    }
    check();
  });
  signal.throwIfAborted();
  // PK-N6 (W-C-08 retired): the cooldown is pushed, so the arrival reads nothing; only an older Native without f.tpAt keeps the one read.
  if ((globalThis.StateDelta?.teleportCooldownLeft?.(lastState?.derived) ?? null) !== null) {
    if (!current()) throw new Error('COMMAND_SCOPE_STALE');
    return { ...farmMapAvailabilityData,
      player: { ...farmMapAvailabilityData?.player, currentMap: player.currentMap, phase: player.phase ?? farmMapAvailabilityData?.player?.phase } };
  }
  const {readResponseJson} = await import('/http-read.mjs?v=g211-w2-fix11');
  if (!current()) throw new Error('COMMAND_SCOPE_STALE');
  const {response, data: state} = await readResponseJson(fetch, '/api/farm-map-availability', {cache: 'no-store', signal, isCurrent: current});
  if (!response.ok) throw new Error('伺服器尚未確認傳送，請查看角色目前地圖');
  signal.throwIfAborted();
  if (!current()) throw new Error('COMMAND_SCOPE_STALE');
  farmMapAvailabilityData = state;
  farmMapAvailabilityLoadedAt = Date.now();
  // The availability export can trail the Native push: the pushed map / phase are what the arrival is judged on.
  return { ...state, player: { ...state.player, currentMap: player.currentMap, phase: player.phase ?? state.player?.phase } };
}

function showWorldMapArrival(name) {
  const toast = $('#worldMapArrivalToast');
  toast.textContent = `已抵達 ${name}`;
  toast.classList.remove('hidden');
  setTimeout(() => toast.classList.add('hidden'), 3000);
}

function selectTownWorldMap(mapId) {
  clearInterval(worldMapCooldownTimer);
  const town = farmMapAvailabilityData?.towns?.find((row) => row.map === mapId);
  if (!town) return;
  $('#worldMapNotice').classList.add('hidden');
  if (worldMapTravelPresentation?.state !== 'MAP_PORTAL_OPEN') return;
  if (town.buttonState !== 'AVAILABLE') {
    if (town.buttonState === 'WORLD_MAP_TELEPORT_COOLDOWN' && worldMapCooldownLeft(town) === 0) {
      void reloadWorldMapAvailability().then(() => selectTownWorldMap(mapId), () => null);
      return;
    }
    showWorldMapNotice(town.buttonState === 'ALREADY_ON_TARGET_MAP'
      ? '已在此城鎮'
      : town.buttonState === 'WORLD_MAP_TELEPORT_COOLDOWN'
        ? `${worldMapCooldownLeft(town)} 秒後可再次傳送`
        : '目前無法傳送至此地');
    if (town.buttonState === 'WORLD_MAP_TELEPORT_COOLDOWN') {
      const notice = $('#worldMapNotice');
      startWorldMapCooldown(notice, town,
        (left) => { notice.textContent = `${left} 秒後可再次傳送`; },
        () => { if (!notice.classList.contains('hidden')) notice.textContent = '冷卻已更新，請重新選擇城鎮'; });
    }
    return;
  }
  if (supplyTravelRefused(mapId)) { showWorldMapNotice(globalThis.SupplyTravelGuard.SUPPLY_TRAVEL_BLOCKED_TEXT); return; }
  const trigger = document.activeElement;
  const confirm = $('#worldMapConfirm');
  $('#worldMapConfirmTitle').textContent = `是否前往 ${town.name ?? town.map}？抵達後回城待機。`;
  $('#worldMapConfirmCost').textContent = '傳送費用：免費';
  const submit = $('#worldMapConfirmSubmit');
  submit.textContent = '前往城鎮';
  submit.disabled = false;
  prepareWorldMapTravelFilm('high');
  confirm.classList.remove('hidden');
  $('#worldMapConfirmCancel').onclick = () => {
    confirm.classList.add('hidden');
    trigger?.focus();
  };
  submit.onclick = async () => {
    if (supplyTravelRefused(mapId)) { confirm.classList.add('hidden'); showWorldMapNotice(globalThis.SupplyTravelGuard.SUPPLY_TRAVEL_BLOCKED_TEXT); return; }
    if (!worldMapTravelPresentation?.beginSubmission()) return;
    const travelLifetime = globalThis.CommandTracking.scope(worldMapTravelLifetime.signal), travelSignal = travelLifetime.signal, travelOwner = appCommandScope(Number(lastState?.character?.charId));
    submit.disabled = true;
    try {
      const commandId = crypto.randomUUID(), charId = Number(lastState?.character?.charId), scope = appCommandScope(charId);
      const arrivalPromise = waitForWorldMapAuthority(state => state.player?.currentMap === mapId, 30000, {commandId, charId}, travelSignal);
      const posted = api('/api/world-map-teleport', {
        method: 'POST', command: true, signal: travelSignal, isCurrent: scope.isCurrent,
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({mapId, requestId: commandId, commandId}),
      }).then(result => {
        if (scope.isCurrent() && !travelSignal.aborted) deliverAppCommand(result, commandId, charId);
        return result;
      }).catch(error => {
        if (!scope.isCurrent() || travelSignal.aborted) throw error;
        if (!rejectAppCommand(error, commandId, charId)) $('#worldMapStatus').textContent = '結果未定，繼續等候伺服器推送';
        return arrivalPromise.then(arrival => ({arrival}));
      });
      const result = await Promise.race([posted, arrivalPromise.then(arrival => ({arrival}))]);
      if (travelSignal.aborted || !travelOwner.isCurrent()) return;
      if (result.reason === 'ALREADY_ON_TARGET_MAP') {
        worldMapTravelPresentation.preflightRejected();
        confirm.classList.add('hidden');
        showWorldMapNotice('已在此城鎮');
        return;
      }
      confirm.classList.add('hidden');
      worldMapTravelPresentation.preflightAccepted({
        mapId, name: town.name ?? town.map,
      });
      const arrival = result.arrival ?? await arrivalPromise;
      if (travelSignal.aborted || !travelOwner.isCurrent()) return;
      if (travelSignal.aborted || !travelOwner.isCurrent()) return;
      worldMapTravelPresentation.authoritativeArrival(arrival.player.currentMap,
        arrival.towns?.find(town => town.map === arrival.player.currentMap)?.name || arrival.player.currentMap);
    } catch (error) {
      if (travelSignal.aborted || !travelOwner.isCurrent()) return;
      settleWorldMapPressFailure(error);
      showWorldMapNotice(worldMapRefusalText(error));
      confirm.classList.add('hidden');
    } finally { if (!travelSignal.aborted && travelOwner.isCurrent()) submit.disabled = false; travelLifetime.abort(); }
  };
  submit.focus();
}
function supplyTravelRefused(townMapId = null) { // P-ASYNC-1 (I-27): the server's supply-travel check (supply-travel-guard.js) on the pushed state, never the title text; town travel passes its mapId (the hub is never refused), reset none
  return Boolean(globalThis.SupplyTravelGuard?.refusedByPush(lastState?.derived, townMapId));
}
function syncDiscordUi(discord, { required = false } = {}) {
  const state = discord ?? {};
  const login = $('#discordLoginButton');
  const link = $('#discordLinkButton');
  const unlink = $('#discordUnlinkButton');
  const summary = $('#discordIdentitySummary');
  const notice = $('#discordSettingsNotice');
  const requiredLink = $('#discordRequiredLink');
  if (requiredLink) {
    requiredLink.disabled = !state.configured || state.linked;
    requiredLink.classList.toggle('hidden', Boolean(state.linked));
  }
  if (login) {
    login.disabled = !state.configured;
    login.title = state.configured ? '' : 'Discord 登入尚未設定';
  }
  if (link) {
    link.disabled = !state.configured || !state.managementAllowed;
    link.classList.toggle('hidden', Boolean(state.linked));
  }
  if (unlink) {
    unlink.disabled = !state.managementAllowed;
    unlink.classList.toggle('hidden', !state.linked);
  }
  if (summary) {
    summary.replaceChildren();
    if (state.identity) {
      if (state.identity.avatarUrl) {
        const image = document.createElement('img');
        image.src = state.identity.avatarUrl;
        image.alt = '';
        image.width = 32;
        image.height = 32;
        image.className = 'discord-avatar';
        summary.append(image);
      }
      const label = document.createElement('span');
      label.textContent = state.identity.displayName + ' · 已綁定';
      summary.append(label);
    } else {
      summary.textContent = state.configured ? '未綁定' : 'Discord 登入尚未設定';
    }
  }
  if (notice) notice.textContent = state.guildMembershipRequired
    ? '官方 Discord 公會資格會在啟用後由伺服器驗證。'
    : 'Discord 名稱與頭像只用於顯示。';
  const gate = $('#discordRequiredGate');
  if (gate) gate.classList.toggle('hidden', !required);
}

const discordMessages = {
  linked: 'Discord 已綁定。',
  logged_in: 'Discord 登入成功。',
  discord_oauth_cancelled: '已取消 Discord 授權。',
  login_required: '請先登入 Ghost Island，再綁定 Discord。',
  discord_oauth_not_configured: 'Discord 登入尚未設定。',
  discord_oauth_state_invalid: '驗證已失效或已使用，請重新開始。',
  discord_account_not_linked: '此 Discord 尚未綁定，請先用原帳號完成綁定。',
  discord_identity_already_linked: '此 Discord 已綁定其他 Ghost Island 帳號。',
  discord_link_session_required: '請以原帳號重新登入，再開始綁定。',
  discord_unlink_requires_alternative_login: '請先綁定另一種登入方式，再解除 Discord 綁定。',
  registered: '帳號已建立，歡迎來到鬼島。',
  reauthenticated: '身分驗證完成。',
  discord_reauth_identity_mismatch: '請使用此帳號已綁定的 Discord 驗證身分。',
  discord_registration_unavailable: '目前無法建立新帳號，請稍後再試。',
};
function discordReturnNotice() {
  const value = new URLSearchParams(location.search).get('discord');
  if (!value) return null;
  history.replaceState({}, document.title, location.pathname);
  return discordMessages[value] ?? 'Discord 驗證未完成。';
}

// Google sign-in (CI-824 2026-10-02). New players register only through Google
// or Discord; password login stays for existing accounts.
function syncGoogleUi(google) {
  const state = google ?? {};
  const login = $('#googleLoginButton');
  const link = $('#googleLinkButton');
  const unlink = $('#googleUnlinkButton');
  const summary = $('#googleIdentitySummary');
  if (login) {
    login.disabled = !state.configured;
    login.title = state.configured ? '' : 'Google 登入尚未設定';
  }
  if (link) {
    link.disabled = !state.configured || !state.managementAllowed;
    link.classList.toggle('hidden', Boolean(state.linked));
  }
  if (unlink) {
    unlink.disabled = !state.managementAllowed;
    unlink.classList.toggle('hidden', !state.linked);
  }
  if (summary) {
    summary.replaceChildren();
    if (state.identity) {
      if (state.identity.avatarUrl) {
        const image = document.createElement('img');
        image.src = state.identity.avatarUrl;
        image.alt = '';
        image.width = 32;
        image.height = 32;
        image.referrerPolicy = 'no-referrer';
        image.className = 'discord-avatar';
        summary.append(image);
      }
      const label = document.createElement('span');
      label.textContent = state.identity.displayName + ' · 已綁定';
      summary.append(label);
    } else {
      summary.textContent = state.configured ? '未綁定' : 'Google 登入尚未設定';
    }
  }
}
const googleMessages = {
  linked: 'Google 已綁定。',
  logged_in: 'Google 登入成功。',
  registered: '帳號已建立，歡迎來到鬼島。',
  reauthenticated: '身分驗證完成。',
  google_oauth_cancelled: '已取消 Google 授權。',
  google_oauth_not_configured: 'Google 登入尚未設定。',
  google_oauth_state_invalid: '驗證已失效或已使用，請重新開始。',
  google_identity_already_linked: '此 Google 帳號已綁定其他 Ghost Island 帳號。',
  google_link_session_required: '請重新登入，再開始綁定。',
  google_reauth_identity_mismatch: '請使用此帳號已綁定的 Google 帳號驗證身分。',
  google_registration_unavailable: '目前無法建立新帳號，請稍後再試。',
  google_unlink_requires_alternative_login: '請先綁定另一種登入方式，再解除 Google 綁定。',
};
const releaseReauthPendingKey = 'ghost-island.release-reauth-pending.v1';
let releaseReauthVerified = false;
let disconnectedReturn = false;
function oauthReturnNotice() {
  const params = new URLSearchParams(location.search);
  if (params.get('disconnected') === '1') {
    // Sent here by the connection lock after 30 s without a full: drop the marker so a reload is clean. enter() then always shows
    // the login page (no auto-entry, no character select); pressing the button re-enters on a still-valid session.
    history.replaceState({}, document.title, location.pathname);
    disconnectedReturn = true;
    return null;
  }
  const google = params.get('google');
  const discord = params.get('discord');
  if (!google && !discord) return null;
  if (google === 'reauthenticated' || discord === 'reauthenticated') releaseReauthVerified = true;
  else sessionStorage.removeItem(releaseReauthPendingKey);
  if (google) {
    history.replaceState({}, document.title, location.pathname);
    return googleMessages[google] ?? 'Google 驗證未完成。';
  }
  return discordReturnNotice();
}
// Starting OAuth must not hang: the begin call aborts after OAUTH_BEGIN_TIMEOUT_MS and reports the server-down message; the
// buttons that started it are disabled meanwhile and always re-enabled.
async function guardedOAuthBegin(buttons, begin, showError) {
  const intent = beginClassicAuthIntent();
  const controls = buttons.map((id) => $(id)).filter(Boolean);
  for (const control of controls) control.disabled = true;
  try {
    await begin(intent);
  } catch (error) {
    if (intent.isCurrent()) showError(entryErrorMessage(error));
  } finally {
    if (intent.isCurrent()) for (const control of controls) control.disabled = false;
  }
}
async function beginOAuthAccountAction(provider, action, intent = beginClassicAuthIntent()) {
  const result = await api(`/api/account/${provider}/${action}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: '{}',
    timeoutMs: OAUTH_BEGIN_TIMEOUT_MS, ...intent,
  });
  if (!intent.isCurrent()) return;
  if (!result.authorizationUrl) throw new Error('驗證尚未就緒');
  location.assign(result.authorizationUrl);
}
async function beginDiscordLink(intent = beginClassicAuthIntent()) {
  const result = await api('/api/account/discord/link', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: '{}',
    timeoutMs: OAUTH_BEGIN_TIMEOUT_MS, ...intent,
  });
  if (!intent.isCurrent()) return;
  if (!result.authorizationUrl) throw new Error('Discord 綁定尚未就緒');
  location.assign(result.authorizationUrl);
}

// inventoryLoading (a full is awaited) holds back repeated whole reads; the one entry hydrate (`entry`, the deferred
// domains of the entry body) is not one of them. A lock holds back every read.
async function refreshOnce(full, latencyTrace = null, pushed = null, entry = false) {
  if (!pushed && (connectionLock?.isLocked() || (inventoryLoading && !entry))) return false;
  const ownershipGeneration = stateStreamSession?.generation?.(), pushVersion = stateDeltaClient?.version();
  try {
    const interest = currentWebInterest();
    let incoming = pushed ?? await api(
        full
          ? `/api/state?view=full&interest=${encodeURIComponent(interest)}`
          : `/api/state?view=lean&interest=${encodeURIComponent(interest)}`,
        { latencyTrace, entryHydrate: entry },
      );
    if (stateStreamSession.isTaken() || stateStreamSession.generation?.() !== ownershipGeneration) return false;
    if (!pushed && inventoryLoading && !entry) return false;
    if (!pushed) incoming = stateDeltaClient?.authoritative(incoming, pushVersion) ?? incoming;
    applyStateBody(incoming);
    return true;
  } catch (error) {
    if (stateStreamSession.isTaken() || stateStreamSession.generation?.() !== ownershipGeneration) return false;
    if (/登入/.test(error.message)) {
      resetAppCommandScope();
      show($('#auth'));
      show($('#game'), false);
      clearInterval(streamWatchdog);
      closeStateStream(); stateStreamWaiting.cancel();
      // Auth lost: a taken overlay must not cover the login form, and the next login starts a fresh session.
      stateStreamSession.takeOver();
      showStateStreamTaken(false);
      closeCombatStream();
      applyChatReadiness(false, '請重新登入後使用對話');
    } else {
      // Surfaced, never swallowed: the caller sees `false` and a pushed full keeps the screen locked.
      console.error('state apply failed', error);
      $('#worldLamp').textContent = '無法連線';
    }
  }
  return false;
}
// Applies one state body (polled, pushed or a pushed partial) to the screen. Throws when the merge or a render fails.
function applyStateBody(incoming) {
  const state = mergeDashboardState(lastState, incoming, 'state-poll');
  if (Array.isArray(incoming.removed)) globalThis.StateDelta?.removePaths(state, incoming.removed);
  if (Number(lastState?.character?.charId ?? gameEntryBootstrap?.character?.charId ?? 0) !== Number(state.character?.charId ?? 0)) { // the page's character (R2, api)
    resetAppCommandScope();
    window.dispatchEvent(new Event('merchant-scope-reset'));
  }
  if (incoming.character?.look && lastState?.character?.charId === state.character?.charId) odinRblStage?.updateSelfLook(state.character.look);
  if (state.character?.map && odinEyeSeen) globalThis.roOpeningPreload?.map(state.character.map); // odin-smooth: a new map is fetched ahead, at an idle moment (the same map again does nothing)
  lastState = state;
  if (Array.isArray(incoming.inventory))
    window.dispatchEvent(new CustomEvent('inventory-state', {detail: state}));
  if (!incoming.partial && state.derived?.domainRevisions?.quest !== undefined)
    lastQuestFullRevision = state.derived.domainRevisions.quest;
  if (state.needsCharacter) {
    show($('#auth'));
    show($('#loginForm'), false);
    show($('#characterForm'));
    show($('#game'), false);
    return;
  }
  sessionStartedAt = state.startedAt;
  sessionEndedAt = state.endedAt ?? null;
  currentRunning = state.running;

  mountCharacterConfigEditor(state.character?.charId ?? state.account?.characterId);
  syncAdminSurfaceLink(state.account?.adminSurface === true);
  const activeTask = taskInProgress(state.derived);
  renderAfkStatus(state, activeTask);
  syncAutomationControls(state);
  // A counter the body does not carry keeps what the screen shows.
  for (const [selector, value] of [['#kills', state.kills],
    ['#baseExpGained', state.baseExpGained], ['#jobExpGained', state.jobExpGained]])
    if (Number.isFinite(Number(value)) && value !== null && value !== '')
      $(selector).textContent = selector === '#kills' ? Number(value) : Number(value).toLocaleString();
  $('#deaths').textContent = '—'; // no Native deaths counter yet: always a dash
  $('#duration').textContent = duration(state.startedAt, state.endedAt, state.derived?.farmUpMs);
  setCharacter(state.character, state.derived);
  if (statCommandQueue.length) void reconcilePendingStatCommands();
  renderMinimap(state.derived, {
    combatObserved: Object.hasOwn(incoming.derived ?? {}, 'players'),
  });
  setMusicContext(state.character?.map);
  const editingChat = document.activeElement === $('#chatInput');
  if (!editingChat) {
    setInventory(state.inventory);
    setEquipment(state.character, optimisticItemActions.size ? equippedItemEntries() : state.equipment);
  }
  if (state.world) setServices(state.world); // G8L-211: a pushed body without world/items keeps what is shown
  if (Array.isArray(state.items)) setLoot(state.items);
  if (Number.isFinite(state.derived?.pickups)) setLoot(state.derived.pickups);
  setSupplyCycle(state.derived);
  syncGrindTargetSummary(state);
}
// A pushed frame is applied synchronously; true only when it really reached the screen (a pushed full unlocks on this).
function applyPushed(incoming) {
  if (stateStreamSession.isTaken()) return false;
  try {
    applyStateBody(incoming);
    settlePushedStateWaiters();
    return true;
  } catch (error) {
    // G8L-211 hotfix: one frame that fails to render is recorded (console + server safety-net telemetry)
    // and is not a broken stream: only a real disconnect reconnects.
    console.error('pushed state apply failed', error);
    pushApplyFailed = true;
    if (typeof reportPushApplyFailure === 'function') reportPushApplyFailure('PUSH_APPLY_FAILED', error);
    return true;
  }
}

let stateRefreshInFlight = null,
  stateRefreshInFlightFull = false,
  stateRefreshInFlightEntry = false;
async function refresh(options = {}) {
  const full = options?.full !== false,
    latencyTrace = options?.latencyTrace ?? null;
  // A pushed frame is applied directly; it never waits on or replaces a poll.
  if (stateStreamSession.isTaken()) return;
  if (options?.pushed) return await refreshOnce(false, null, options.pushed);
  // Locked (push stream down): never read /api/state, whoever asks (resume, action follow-ups, reconcile loops).
  if (connectionLock?.isLocked()) return;
  const entry = options?.entry === true;
  if (stateRefreshInFlight) {
    // The one entry hydrate is not folded into a read that was not asked as an entry read (held back by inventoryLoading, it
    // would return false without a request): wait for it, then run the entry read itself.
    if ((full && !stateRefreshInFlightFull) || (entry && !stateRefreshInFlightEntry)) {
      await stateRefreshInFlight;
      return await refresh(options);
    }
    return await stateRefreshInFlight;
  }
  stateRefreshInFlightFull = full;
  stateRefreshInFlightEntry = entry;
  stateRefreshInFlight = refreshOnce(full, latencyTrace, null, entry);
  try {
    return await stateRefreshInFlight;
  } finally {
    stateRefreshInFlight = null;
    stateRefreshInFlightFull = false;
    stateRefreshInFlightEntry = false;
  }
}
function syncAutomationControls(state) { StateDelta.syncAutomationControls(state, {query: $, taskInProgress, message: farmTargetBlockedMessage, rejected: stateStreamSession.isRejected?.(), nativeClient: stateDeltaClient, unavailable: true}); }
function applyAutomationController(controller, scope = lastState?.automationNative) {
  if (controller) syncAutomationControls(lastState = StateDelta.withAutomationController(lastState, controller, scope));
}
function applyGameEntryLeanState(incoming) {
  if (incoming?.contract !== 'GAME_ENTRY_LEAN_STATE' || !incoming.uiReady)
    throw new Error('最小遊戲狀態尚未就緒');
  if (typeof stateDeltaClient !== 'undefined') incoming = stateDeltaClient.authoritative(incoming, null, true);
  const state = mergeDashboardState(lastState, incoming, 'game-entry');
  StateDelta.removePaths(state, incoming.removed);
  if (Number(lastState?.character?.charId ?? gameEntryBootstrap?.character?.charId ?? 0) !== Number(state.character?.charId ?? 0)) { // the page's character (R2, api)
    resetAppCommandScope();
    window.dispatchEvent(new Event('merchant-scope-reset'));
  }
  lastState = state;
  sessionStartedAt = state.startedAt;
  sessionEndedAt = state.endedAt ?? null;
  currentRunning = Boolean(state.running);

  renderAfkStatus(state, taskInProgress(state.derived));
  syncAutomationControls(state);
  if (incoming.world) setServices(incoming.world);
  setCharacterHeader(state.character, state.derived);
  renderMinimap(state.derived, {
    combatObserved: Object.hasOwn(incoming.derived ?? {}, 'players'),
  });
  setMusicContext(state.character?.map);
  $('#game').dataset.hydrationState = 'first-playable';
  $('#game').dataset.hydratedDomains = incoming.hydratedDomains.join(',');
  return state;
}

function normalizeGameEntryState(incoming) {
  if (incoming?.contract === 'GAME_ENTRY_LEAN_STATE' && incoming.uiReady)
    return incoming;
  if (!incoming?.account || !incoming?.character)
    throw new Error('最小遊戲狀態尚未就緒');
  const character = incoming.character;
  return {
    ...incoming,
    contract: 'GAME_ENTRY_LEAN_STATE',
    partial: false,
    firstPlayable: true,
    uiReady: true,
    hydratedDomains: [
      'identity',
      'vitals',
      'map',
      'automation',
      'ownership',
    ],
    derived: incoming.derived ?? {
      ...character,
      jobId: character.classId,
      playerX: character.x,
      playerY: character.y,
      domainRevisions: incoming.domainRevisions ?? {},
    },
  };
}

function applyGameEntryBootstrap(bootstrap) {
  if (!bootstrap?.account || !bootstrap?.character) return;

  renderAfkStatus({character: bootstrap.character});
  $('#start').disabled = true;
  $('#stop').disabled = true;
  $('#automationNotice').textContent = '正在讀取角色即時狀態';
  setCharacterHeader(bootstrap.character, bootstrap.derived);
  $('#game').dataset.hydrationState = 'bootstrap';
  $('#game').dataset.hydratedDomains = 'identity,vitals,map';
}

async function loadGameEntryLeanState(latencyTrace, intent = captureClassicAccountScope()) {
  const incoming = await api(
    `/api/state?view=entry&interest=${encodeURIComponent(ObservationInterest.COMBAT_PAGE)}`,
    { ...intent, latencyTrace, timeoutMs: GAME_ENTRY_TIMEOUT_MS },
  );
  if (!intent.isCurrent()) return;
  return applyGameEntryLeanState(normalizeGameEntryState(incoming));
}

async function hydrateGameEntryBackground() {
  const latencyTrace = beginLatencyInteraction('game_entry_background_hydration');
  try {
    await Promise.all([
      refresh({ full: false, latencyTrace, entry: true }),
      Promise.resolve(restartCombatDelivery()),
    ]);
    $('#game').dataset.hydrationState = 'background-ready';
  } finally {
    void completeLatencyInteraction(latencyTrace, {
      visibleTarget: 'game-background-ready',
    });
  }
}
// One health read per login / reconnect action; a failure is shown as it is (no timed retry).
async function readLoginHealth(latencyTrace = null) {
  const health = await api('/api/health', { latencyTrace, timeoutMs: LOGIN_REQUEST_TIMEOUT_MS });
  return health;
}
async function hydrateCharacterSelectionEquipment(charId) {
  const intent = captureClassicAccountScope();
  try {
    const session = await api('/api/session?view=equipment', intent);
    if (!intent.isCurrent() || Number(session.account?.characterId) !== Number(charId) ||
        Number(gameEntryBootstrap?.character?.charId) !== Number(charId)) return;
    characterShowcase.equipment = session.equipment ?? [];
    const character = gameEntryBootstrap.character;
    if (window.RoAppearanceEnabled) {
      await window.RoSelectionPaperdoll?.update({look: character.look, action: 'stand', dir: Number($('#selectPaperdoll').dataset.direction ?? 0)});
      return;
    }
  } catch {
    // Equipment is deferred decoration; character selection remains usable.
  }
}

function syncSupportDebugBanner(supportSession) {
  const banner = $('#supportDebugBanner');
  const details = $('#supportDebugDetails');
  if (!banner || !details) return;
  if (!supportSession?.supportSessionId) {
    banner.classList.add('hidden');
    return;
  }
  const remaining = Math.max(0, Number(supportSession.remainingMs ?? 0));
  const minutes = Math.floor(remaining / 60000);
  const seconds = Math.floor((remaining % 60000) / 1000);
  details.textContent = `角色 ${supportSession.effectiveCharId} · 帳號 ${supportSession.effectiveAccountId} · 操作者 ${supportSession.actorAdminId} · 模式 ${supportSession.mode} · 剩餘 ${minutes}:${String(seconds).padStart(2, '0')}`;
  banner.classList.remove('hidden');
}

$('#supportDebugEnd')?.addEventListener('click', async () => {
  const intent = beginClassicAuthIntent();
  await api('/api/support-session/revoke', { ...intent, method: 'POST' });
  if (intent.isCurrent()) window.location.reload();
});

// The light follows the health check result itself; a redirect (?disconnected=1) never sets it.
function paintLoginServerStatus(ok) {
  $('#loginServerStatus').textContent = ok ? '伺服器正常' : '無法連線';
  $('#loginServerStatus').dataset.state = ok ? 'ok' : 'down';
}
// The login page. `resume` = a valid session exists (back from the 30 s redirect): the form then needs no credentials, so its
// field validation is off until the press has been answered.
let sessionResume = false;
function showLoginPage(resume, message) {
  sessionResume = resume;
  $('#loginForm').noValidate = resume;
  setAuthLoading(false);
  setMusicContext('title');
  show($('#auth'));
  show($('#loginForm'));
  show($('#characterForm'), false);
  show($('#characterSelectForm'), false);
  show($('#game'), false);
  syncAudioControls();
  $('#loginSubmit').disabled = false;
  $('#authError').textContent = message;
}
async function enter(latencyTrace = null, autoEnter = false, intent = beginClassicAuthIntent(), propagateEntryError = false) {
  const [session, health] = await Promise.all([
    api('/api/session?view=entry', { ...intent, latencyTrace, timeoutMs: LOGIN_REQUEST_TIMEOUT_MS }),
    readLoginHealth(latencyTrace),
  ]);
  if (!intent.isCurrent()) return;
  globalThis.roOpeningPreload?.yieldTo(() => odinRblStage?.loading?.() === true); // R5: Legacy's own map requests first
  // R1c: remembered eye; R7 (user 12/08 19:45): the World Tree always, its NPCs decoded behind the logo (odin-rbl-stage prime), unless Save-Data.
  if (session.account && (odinSightWanted || (session.character?.map === 'g8l_hub' && !globalThis.navigator?.connection?.saveData))) primeOdinMapEarly(session.character?.map);
  if (session.account && session.character?.map && session.character.map !== 'g8l_hub' && !globalThis.navigator?.connection?.saveData) primeHubLooksEarly(); // r4
  globalThis.roOpeningPreload?.map(session.account ? session.character?.map ?? null : null); // odin-smooth: the opening preload's list is now known (the lobby, this map)
  paintLoginServerStatus(health.ok === true);
  applyObservationPolicy(session.observationPolicy);
  authenticated = Boolean(session.account);
  globalThis.GhostIslandItemActions = Object.freeze(session.itemActions ?? []);
  applyWebExperienceTelemetry(session.webExperienceTelemetry);
  syncSupportDebugBanner(session.supportSession);
  let returnNotice = oauthReturnNotice();
  // Back from the 30 s redirect: the login page is always shown (even with a valid session: no auto-entry, no character select).
  // The down message is shown only while the health check above says the server is still unhealthy. Pressing the login button
  // then enters the character on the existing session (submitLoginResume), or falls back to the password login.
  // The same page is shown when that press finds the server still down.
  if (disconnectedReturn || (autoEnter && session.account && health.ok !== true)) {
    disconnectedReturn = false;
    showLoginPage(Boolean(session.account), health.ok === true ? '' : LOGIN_DOWN_MESSAGE);
    return;
  }
  sessionResume = false;
  syncDiscordUi(session.discord);
  syncGoogleUi(session.google);
  accountCredentials = session.credentials ?? accountCredentials;
  characterAutonomyEligible = Boolean(session.characterAutonomy?.eligible);
  const autonomyNotice = $('#characterAutonomyNotice');
  if (autonomyNotice) autonomyNotice.textContent = session.characterAutonomy?.eligible
    ? '已同時綁定 Google 與 Discord，角色自主開放後即可使用。'
    : '同時綁定 Google 與 Discord，才能使用未來開放的角色自主。';
  characterReleaseUsed = Boolean(session.characterRelease?.used);
  if (!session.account) {
    showLoginPage(false, returnNotice ?? (health.ok === true ? '' : LOGIN_DOWN_MESSAGE));
    return;
  }
  if (session.discord?.accessGate) {
    setAuthLoading(false);
    setMusicContext('title');
    show($('#auth'));
    show($('#loginForm'), false);
    show($('#characterForm'), false);
    show($('#characterSelectForm'), false);
    show($('#game'), false);
    syncDiscordUi(session.discord, { required: true });
    $('#discordRequiredMessage').textContent =
      session.discord.accessGate === 'discord_guild_membership_unavailable'
        ? '官方 Discord 成員驗證尚未設定。'
        : session.discord.accessGate === 'discord_guild_membership_required'
          ? '此帳號需要官方 Discord 公會資格才能繼續。'
          : '此帳號需要先完成 Discord 綁定。';
    return;
  }
  if (!session.account.characterId || !session.account.characterName) {
    setAuthLoading(false);
    setMusicContext('title');
    currentCreateSex = session.account.sex === 'F' ? 'F' : 'M';
    document.querySelector(
      `[name=createSex][value=${currentCreateSex}]`,
    ).checked = true;
    show($('#game'), false);
    showEmptyCharacterSelect(returnNotice ?? '');
    void loadAccountAudio();
    return;
  }
  setAuthLoading(true, '登入成功，正在準備角色資料……');
  const requiredCharacterFields = [
    'baseExp', 'jobExp', 'zeny', 'str', 'agi', 'vit', 'int', 'dex', 'luk',
    'hp', 'maxHp', 'sp', 'maxSp', 'map',
  ];
  if (!session.character || requiredCharacterFields.some(
    (field) => session.character[field] === null || session.character[field] === undefined,
  )) throw new Error('角色資料尚未完整，請重試登入');
  const character = {
    charId: session.account.characterId,
    name: session.account.characterName,
    ...session.account,
    ...(session.character ?? {}),
    name: session.character?.name ?? session.account.characterName,
    equipment: session.equipment ?? [],
  };
  gameEntryBootstrap = {
    account: { username: session.account.username },
    character,
    derived: {
      ...character,
      jobId: character.classId,
      playerX: character.x,
      playerY: character.y,
      hp: character.hp,
      maxHp: character.maxHp,
      sp: character.sp,
      maxSp: character.maxSp,
      map: character.map,
    },
  };
  const selectPaperdoll = $('#selectPaperdoll');
  selectPaperdoll.dataset.direction = '0';
  $('#selectCharacterName').textContent = character.name;
  $('#selectCharacterMeta').textContent =
    jobNames[character.classId] ?? `職業 ${character.classId}`;
  $('#selectCharacterLevel').textContent =
    `Base ${character.baseLevel} / Job ${character.jobLevel}`;
  renderCharacterSelectionSummary(character);
  setMusicContext('title');
  // Paperdoll PNGs and title audio are decoration: never gate the select button on them.
  const selectionCore = prepareCharacterSelectionCore(character, intent.isCurrent).catch(() => false);
  // Auto-entry keeps the old ordering so the form is never enterable twice.
  if (autoEnter) await selectionCore;
  if (!intent.isCurrent()) return;
  setCharacterSelectState('ready');
  $('#characterSelectError').textContent = returnNotice ?? '';
  show($('#auth'));
  show($('#loginForm'), false);
  show($('#characterForm'), false);
  show($('#characterSelectForm'), !autoEnter); // auto-entry goes straight into the game: character select is never shown
  show($('#game'), false);
  setAuthLoading(false);
  void hydrateCharacterSelectionEquipment(character.charId);
  if (releaseReauthVerified && sessionStorage.getItem(releaseReauthPendingKey)) openCharacterRelease();
  void loadAccountAudio();
  if (autoEnter) {
    try {
      await enterGame(latencyTrace, intent);
    } catch (error) {
      if (!intent.isCurrent()) return;
      // enterGame already put the entry screen back; show the character select with the error so it can be retried.
      show($('#characterSelectForm'));
      $('#characterSelectError').textContent = entryErrorMessage(error);
      if (propagateEntryError) throw error;
    }
  } else scheduleGameplayModuleWarmup();
}
const persistentLifeState = { charId: null, data: null, timelineOpen: false };

// rAthena applies the travel effect without consuming these project-defined
// permanent items. Their authoritative success signal is movement, not a
// quantity decrement.
const nonConsumableTravelItemIds = new Set([601, 602]);


function formatPersistentLifeDuration(session) {
  if (!session?.startedAt || !session?.endedAt) return null;
  const started = Date.parse(String(session.startedAt).replace(' ', 'T'));
  const ended = Date.parse(String(session.endedAt).replace(' ', 'T'));
  if (!Number.isFinite(started) || !Number.isFinite(ended) || ended < started)
    return null;
  const totalMinutes = Math.round((ended - started) / 60000);
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  return hours > 0 ? `${hours} 小時 ${minutes} 分鐘` : `${minutes} 分鐘`;
}

function persistentLifeFactsText(facts) {
  if (!facts || typeof facts !== 'object') return '';
  const entries = Object.entries(facts).filter(
    ([, value]) => value !== null && value !== undefined && value !== '',
  );
  return entries.length ? `｜事實 ${JSON.stringify(Object.fromEntries(entries))}` : '';
}

function persistentLifeEventText(event) {
  if (!event || typeof event !== 'object') return '';
  const identity = [
    Number.isFinite(Number(event.eventId)) ? `#${Number(event.eventId)}` : null,
    Number.isFinite(Number(event.sequence)) ? `第 ${Number(event.sequence)} 段` : null,
  ]
    .filter(Boolean)
    .join(' ');
  const occurredAt = event.occurredAt ? String(event.occurredAt) : '時間未提供';
  const label = event.label ? String(event.label) : String(event.eventType ?? '事件');
  const map = event.map ? `（${String(event.map)}）` : '';
  const type = event.eventType ? `｜類型 ${String(event.eventType)}` : '';
  const source = event.source ? `｜來源 ${String(event.source)}` : '';
  return `${identity ? `${identity}｜` : ''}${occurredAt}｜${label}${map}${type}${source}${persistentLifeFactsText(event.facts)}`;
}

function renderPersistentLife() {
  const container = $('#persistentLifeWindow');
  if (!container) return;
  const data = persistentLifeState.data;
  const session = data?.session;
  if (!data?.available || !session) {
    container.hidden = true;
    return;
  }
  const counts = data.counts ?? {};
  const highlightsData = Array.isArray(data.highlights) ? data.highlights : [];
  const eventsData = Array.isArray(data.events) ? data.events : [];
  const duration = formatPersistentLifeDuration(session);
  $('#persistentLifeStatus').textContent = session.seen ? '已查看' : '新的足跡';
  $('#persistentLifeSummary').textContent = [
    duration ? `離線時間 ${duration}` : null,
    session.startMap ? `從 ${session.startMap} 出發` : null,
    session.endMap ? `最後在 ${session.endMap}` : null,
    `擊殺 ${Number(counts.kills ?? 0)}、取得物品 ${Number(counts.loot ?? 0)}、NPC 互動 ${Number(counts.npcInteractions ?? 0)}`,
    `地圖變更 ${Number(counts.mapChanges ?? 0)}、死亡 ${Number(counts.deaths ?? 0)}`,
  ]
    .filter(Boolean)
    .join('｜');
  const highlights = $('#persistentLifeHighlights');
  highlights.replaceChildren(
    ...highlightsData.map((event) => {
      const item = document.createElement('li');
      item.textContent = persistentLifeEventText(event);
      return item;
    }),
  );
  const timeline = $('#persistentLifeTimeline');
  timeline.replaceChildren(
    ...eventsData.map((event) => {
      const item = document.createElement('li');
      item.textContent = persistentLifeEventText(event);
      return item;
    }),
  );
  timeline.hidden = !persistentLifeState.timelineOpen;
  $('#persistentLifeTimelineToggle').textContent = persistentLifeState.timelineOpen
    ? '收起足跡'
    : '查看完整足跡';
  container.hidden = false;
}

async function dismissPersistentLife() {
  const container = $('#persistentLifeWindow');
  if (container) container.hidden = true;
  const id = persistentLifeState.charId;
  if (!Number.isSafeInteger(id) || id <= 0) return;
  try {
    await api(`/api/ro/agents/${id}/persistent-life/latest/seen`, {
      method: 'POST',
    });
    if (persistentLifeState.data?.session)
      persistentLifeState.data.session.seen = true;
  } catch (error) {
    console.error('PERSISTENT_LIFE_SEEN_FAILED', error);
  }
}

// A network failure or timeout while entering/starting something reads as the same server-down message as the login page.
// G8L-211 R2: a fault of the page itself (a TypeError that is not fetch's network failure, a ReferenceError...) is not the server:
// it is logged and shown as a page error the player can retry, never as 無法連上伺服器.
function entryErrorMessage(error) {
  const networkTypeError = error?.name === 'TypeError' && /fetch|network|load failed/i.test(String(error?.message ?? ''));
  if (error?.code === 'SERVER_UNREACHABLE' || networkTypeError || error?.name === 'AbortError') return LOGIN_DOWN_MESSAGE;
  if (['TypeError', 'ReferenceError', 'RangeError', 'SyntaxError'].includes(error?.name)) {
    console.error('ENTRY_PAGE_ERROR', error);
    return ENTRY_PAGE_ERROR_MESSAGE;
  }
  return error?.message || LOGIN_DOWN_MESSAGE;
}
async function enterGame(latencyTrace = null, intent = captureClassicAccountScope()) {
  try {
    await enterGameUnguarded(latencyTrace, intent);
  } catch (error) {
    if (!intent.isCurrent()) return;
    // Failed (timeout/unreachable/...): back to the entry screen so the player is not left on an empty game view.
    show($('#game'), false);
    show($('#auth'));
    throw error;
  }
}
// G8L-211: the entered character is the entry bootstrap's; a previous character's lastState never stands in.
function entryCharacterId() { return Number(gameEntryBootstrap?.character?.charId ?? 0); }
async function enterGameUnguarded(latencyTrace = null, intent = captureClassicAccountScope()) {
  if (!intent.isCurrent()) return;
  // G8L-211 R2: the item screens' resolver is there before the game shows, so before the state stream can open (pageshow): a pushed
  // full rendered without it threw in setEquipment, its apply stopped half way and the bag stayed loading. Legacy loads its tables
  // before it connects (Engine/GameEngine.js:83-93 DB.init / onReady); the script is small and already loading (RoAppearanceReady).
  await loadDeferredScript('/ro-asset-resolver.js?v=r008-g211-look-l0').catch(error => console.warn('RO asset resolver unavailable', error)); // loadRoAssetResolver's script (memoized)
  if (!intent.isCurrent()) return;
  resetNativeLog(gameEntryBootstrap?.character?.charId);
  show($('#auth'), false);
  show($('#game'));
  applyGameEntryBootstrap(gameEntryBootstrap);
  activateDeferredGameImages({ includeWorldMap: false });
  void loadGameplayModules()
    .then(() => {
      if (intent.isCurrent() && accountPreferences)
        window.PetCompanionSettings?.hydrateFromApi(accountPreferences);
    })
    .catch((error) => console.error('DEFERRED_GAME_MODULE_LOAD_FAILED', error));
  void loadOfficialDamageAssets();
  applyChatReadiness(false, '正在同步對話紀錄');
  selectChatChannel(currentChatChannel);
  selectChatSendChannel(currentChatSendChannel);
  await Promise.all([
    reportWebPresence(ObservationInterest.COMBAT_PAGE, false, GAME_ENTRY_TIMEOUT_MS),
    loadGameEntryLeanState(latencyTrace, intent),
  ]);
  if (!intent.isCurrent()) return;
  // RETIRE: persistent-life has no mounted player window; do not resurrect its automatic HTTP read.
  characterResetCharId = entryCharacterId();
  void refreshCharacterResetInfo().catch(() => {});
  clearInterval(streamWatchdog);
  closeCombatStream();
  eventCursor = null;
  gameplayLogCursor = null;
  gameplayStatusKey = null;
  socialCursor = null;
  eventPollFailures = 0;
  restartStatePolling();
  void loadSocialOnce();
  void hydrateGameEntryBackground().catch((error) => {
    console.error('GAME_ENTRY_BACKGROUND_HYDRATION_FAILED', error);
    restartCombatDelivery();
  });
  scheduleWorldMapWarmup();
  scheduleOdinRblWarmup(); // G8L-211 12/02 C: Legacy's stage before the first open
}
async function act(action) {
  if (!stateDeltaClient?.behavior(lastState?.character?.charId)) { syncAutomationControls(lastState); return; }
  if (itemCommandObservers.size >= 24) { $('#automationNotice').textContent = '指令確認中，請稍候'; return; }
  const scope = lastState?.automationNative, characterId = lastState?.character?.charId, generation = stateStreamSession.generation?.();
  const isCurrent = () => !stateStreamSession.isTaken?.() && generation === stateStreamSession.generation?.() && characterId === lastState?.character?.charId && scope?.epoch === lastState?.automationNative?.epoch;
  const latencyTrace = beginLatencyInteraction(
    action === 'start' ? 'automation_start' : 'automation_stop',
  );
  if (taskInProgress()) {
    renderAfkStatus(lastState, true);
    $('#automationNotice').textContent =
      '目前正在執行任務，完成後會自動恢復掛機。';
    void completeLatencyInteraction(latencyTrace, {
      success: false,
      reject: true,
    });
    return;
  }
  $('#start').disabled = $('#stop').disabled = true;
  const commandId = crypto.randomUUID(), commandScope = appCommandScope(Number(characterId));
  const current = () => commandScope.isCurrent() && isCurrent();
  const waiting = waitAppCommandAcrossPages(late => StateDelta.settleAutomationCommand({commandId, charId: Number(characterId)}, {isCurrent: current, query: $,
    applyController: controller => applyAutomationController(controller, scope), sync: () => syncAutomationControls(lastState), resumed: late}),
    commandId, Number(characterId), {...commandScope, isCurrent: current});
  void api('/api/automation', {
    method: 'POST', command: true, signal: commandScope.signal, isCurrent: current,
    headers: { 'content-type': 'application/json' }, body: JSON.stringify({action, commandId}), latencyTrace,
  }).then(result => {
    if (!current() || StateDelta.commands.isTerminal(StateDelta.commands.latest(commandId, Number(characterId)))) return;
    applyAutomationController(result.controller ?? result.command?.controller, scope);
    deliverAppCommand(result, commandId, Number(characterId));
    settleNoopAppCommand(result, commandId, Number(characterId));
  }).catch(error => {
    if (!current()) return;
    if (!rejectAppCommand(error, commandId, Number(characterId)))
      $('#automationNotice').textContent = '結果未定，繼續等候伺服器推送';
  });
  try {
    if (!await waiting || !current()) return;
    void completeLatencyInteraction(latencyTrace, { success: true });
  } catch (error) {
    if (!isCurrent()) return;
    if (error.payload?.controller) applyAutomationController(error.payload.controller, scope);
    else syncAutomationControls(lastState);
    renderAfkStatus(lastState, taskInProgress());
    $('#automationNotice').textContent = StateDelta.automationReasonText(error.code, error.message);
    void completeLatencyInteraction(latencyTrace, {
      success: false,
      error: true,
      reject: error.status === 409,
    });
  }
}
$('#discordLoginButton')?.addEventListener('click', () => {
  location.assign('/auth/discord');
});
$('#googleLoginButton')?.addEventListener('click', () => {
  location.assign('/auth/google');
});
$('#googleLinkButton')?.addEventListener('click', () => {
  void guardedOAuthBegin(['#googleLinkButton'], intent => beginOAuthAccountAction('google', 'link', intent), (message) => {
    $('#googleSettingsNotice').textContent = message;
  });
});
$('#googleUnlinkButton')?.addEventListener('click', async () => {
  const button = $('#googleUnlinkButton'), intent = beginClassicAuthIntent();
  button.disabled = true;
  try {
    const result = await api('/api/account/google', { ...intent, method: 'DELETE' });
    if (intent.isCurrent()) syncGoogleUi(result.google);
  } catch (error) {
    if (intent.isCurrent()) $('#googleSettingsNotice').textContent = error.message;
  } finally {
    if (intent.isCurrent()) button.disabled = false;
  }
});
$('#discordRequiredLink')?.addEventListener('click', () => {
  void guardedOAuthBegin(['#discordRequiredLink'], beginDiscordLink, (message) => {
    $('#discordRequiredMessage').textContent = message;
  });
});
$('#discordLinkButton')?.addEventListener('click', () => {
  void guardedOAuthBegin(['#discordLinkButton'], beginDiscordLink, (message) => {
    $('#discordSettingsNotice').textContent = message;
  });
});
$('#discordUnlinkButton')?.addEventListener('click', async () => {
  const button = $('#discordUnlinkButton'), intent = beginClassicAuthIntent();
  button.disabled = true;
  try {
    const result = await api('/api/account/discord', { ...intent, method: 'DELETE' });
    if (!intent.isCurrent()) return;
    syncDiscordUi(result.discord);
    if (result.discord?.accessGate) await enter(null, false, intent);
  } catch (error) {
    if (intent.isCurrent()) $('#discordSettingsNotice').textContent = error.message;
  } finally {
    if (intent.isCurrent()) button.disabled = false;
  }
});
// Login button after the 30 s redirect with a still-valid session: no password, no character select. enter() checks the health
// first; a server that is still down keeps this page (and the resume state) with the down message.
async function submitLoginResume() {
  const intent = beginClassicAuthIntent();
  const latencyTrace = beginLatencyInteraction('login');
  const submit = $('#loginSubmit');
  submit.disabled = true;
  setAuthLoading(true, '連線中，請稍候……');
  $('#authError').textContent = '正在連線';
  try {
    $('#authError').textContent = '';
    await enter(latencyTrace, true, intent);
  } catch (error) {
    if (!intent.isCurrent()) return;
    setAuthLoading(false);
    paintLoginServerStatus(false);
    $('#authError').textContent = entryErrorMessage(error);
  } finally {
    if (intent.isCurrent()) submit.disabled = false;
    void completeLatencyInteraction(latencyTrace, { visibleTarget: 'auth' });
  }
}
$('#loginForm').onsubmit = async (event) => {
  event.preventDefault();
  if (sessionResume) return submitLoginResume();
  // Self-registration (login-register.mjs): new usernames need 密碼確認 first.
  const loginRegister = window.GhostIslandLoginRegister;
  const body = loginRegister ? loginRegister.plan() : { username: $('#username').value, password: $('#password').value };
  if (!body) return;
  const intent = beginClassicAuthIntent();
  const latencyTrace = beginLatencyInteraction('login');
  const submit = $('#loginSubmit');
  submit.disabled = true;
  setAuthLoading(true, '登入中，請稍候……');
  $('#authError').textContent = '正在連線';
  try {
    const result = await api('/api/account', {
      ...intent, method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), latencyTrace, timeoutMs: LOGIN_REQUEST_TIMEOUT_MS,
    });
    if (!intent.isCurrent()) return;
    persistRememberedAccount($('#username').value);
    $('#authError').textContent = '';
    await enter(latencyTrace, false, intent);
    if (intent.isCurrent() && result?.registered) showCharacterCreate();
  } catch (error) {
    if (!intent.isCurrent()) return;
    setAuthLoading(false);
    const serverDown = error?.code === 'SERVER_UNREACHABLE' || error?.status >= 500 || error?.name === 'TypeError';
    if (serverDown) {
      paintLoginServerStatus(false);
      $('#authError').textContent = LOGIN_DOWN_MESSAGE;
    } else if (!loginRegister?.handleError(error)) $('#authError').textContent = error.message;
  } finally {
    if (intent.isCurrent()) submit.disabled = false;
    void completeLatencyInteraction(latencyTrace, {
      visibleTarget: 'auth',
    });
  }
};
// Character creation (CI-824 2026-10-02): the player must pick a first-job
// aspiration explicitly; the button locks while the request is in flight and
// an in-progress draft survives a reload. The server remains the authority.
const characterCreateDraftKey = 'ghost-island.character-create-draft.v1';
const characterNameLetters = /^[\p{L}\p{N}_]{2,24}$/u;
const characterNameMaxBytes = 23; // rAthena NAME_LENGTH - 1
let characterCreatePending = false;
function characterCreateError(message) {
  const output = $('#characterError');
  output.dataset.state = 'error';
  output.textContent = message;
}
function saveCharacterCreateDraft() {
  try {
    sessionStorage.setItem(characterCreateDraftKey, JSON.stringify({
      name: $('#characterName').value,
      sex: document.querySelector('[name=createSex]:checked')?.value ?? null,
      hair: Number($('#hair').value),
      hairColor: Number($('#hairColor').value),
    }));
  } catch {}
}
function clearCharacterCreateDraft() {
  try { sessionStorage.removeItem(characterCreateDraftKey); } catch {}
}
function restoreCharacterCreateDraft() {
  let draft = null;
  try { draft = JSON.parse(sessionStorage.getItem(characterCreateDraftKey) ?? 'null'); } catch {}
  if (!draft || typeof draft !== 'object') return;
  if (typeof draft.name === 'string') $('#characterName').value = draft.name.slice(0, 24);
  const sex = draft.sex === 'F' || draft.sex === 'M' ? draft.sex : null;
  if (sex) {
    currentCreateSex = sex;
    document.querySelector(`[name=createSex][value=${sex}]`).checked = true;
  }
  const hair = Number(draft.hair);
  if (Number.isInteger(hair) && hair >= 1 && hair <= 42) $('#hair').value = String(hair);
  const hairColor = Number(draft.hairColor);
  if (Number.isInteger(hairColor) && hairColor >= 0 && hairColor <= 8)
    $('#hairColor').value = String(hairColor);
}
function validateCharacterCreate(name) {
  if (!characterNameLetters.test(name))
    return '角色名稱需為 2 至 24 個中英文、數字或底線';
  if (new TextEncoder().encode(name).length > characterNameMaxBytes)
    return '角色名稱過長：最多 23 位元組，中文每字算 3 位元組';
  return null;
}
$('#characterForm').addEventListener('input', saveCharacterCreateDraft);
$('#characterForm').addEventListener('change', saveCharacterCreateDraft);
$('#characterForm').onsubmit = async (event) => {
  event.preventDefault();
  if (characterCreatePending) return;
  const name = $('#characterName').value.trim();
  const invalid = validateCharacterCreate(name);
  if (invalid) {
    characterCreateError(invalid);
    $('#characterName').focus();
    return;
  }
  const intent = beginClassicAuthIntent();
  characterCreatePending = true;
  $('#createSubmit').disabled = true;
  $('#createBack').disabled = true;
  delete $('#characterError').dataset.state;
  $('#characterError').textContent = '建立中';
  let created = false;
  try {
    await api('/api/characters', {
      ...intent, method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        name,
        hair: Number($('#hair').value),
        hairColor: Number($('#hairColor').value),
        sex: document.querySelector('[name=createSex]:checked').value,
      }),
    });
    if (!intent.isCurrent()) return;
    created = true;
    clearCharacterCreateDraft();
    await enter(null, true, intent, true);
  } catch (error) {
    if (!intent.isCurrent()) return;
    characterCreateError(
      created
        ? '角色已建立，載入角色時連線中斷，請重新整理'
        : error instanceof TypeError
          ? '連線中斷，請確認網路後再試'
          : error.message,
    );
  } finally {
    if (!intent.isCurrent()) return;
    characterCreatePending = false;
    $('#createSubmit').disabled = false;
    $('#createBack').disabled = false;
  }
};
// Character select states (CI-824 2026-10-02). An account without a character
// sees an empty slot; double-clicking it or pressing 創造角色 opens creation, and
// the creation page returns here. 刪除角色 is the roadmap VOLUNTARY_RELEASE: the
// character stays in the world as a FREE_AGENT and the player loses control.
let characterReleaseUsed = false;
let accountCredentials = { password: true, google: false, discord: false };
let characterAutonomyEligible = false;
function setCharacterSelectState(state) {
  const form = $('#characterSelectForm');
  const empty = state === 'empty';
  form.dataset.state = empty ? 'empty' : 'ready';
  $('#emptyCharacterSlot').hidden = !empty;
  $('#selectCreate').hidden = !empty;
  $('#selectRelease').hidden = empty;
  $('#selectEnter').hidden = empty;
  $('#selectEnter').disabled = empty;
  // Each account may release a character once in its lifetime (anti-reroll).
  $('#selectRelease').disabled = characterReleaseUsed;
  $('#selectRelease').textContent = characterReleaseUsed ? '刪除已使用' : '刪除角色';
  $('#selectRelease').title = characterReleaseUsed ? '每個帳號只能刪除角色一次' : '';
}
function showEmptyCharacterSelect(notice = '') {
  setAuthLoading(false);
  setMusicContext('title');
  gameEntryBootstrap = null;
  setCharacterSelectState('empty');
  $('#selectCharacterName').textContent = '尚無角色';
  $('#selectCharacterMeta').textContent = '空白欄位';
  $('#selectCharacterLevel').textContent = '尚未建立';
  $('#characterSelectError').textContent = notice;
  show($('#auth'));
  show($('#loginForm'), false);
  show($('#characterForm'), false);
  show($('#characterSelectForm'));
  $('#emptyCharacterSlot').focus({ preventScroll: true });
}
function showCharacterCreate() {
  if ($('#characterSelectForm').dataset.state !== 'empty') return;
  show($('#characterSelectForm'), false);
  show($('#characterForm'));
  restoreCharacterCreateDraft();
  document.querySelector(`[name=createSex][value=${currentCreateSex}]`).checked = true;
  renderCreateAppearance();
  void loadHairColorIndex();
  delete $('#characterError').dataset.state;
  $('#characterError').textContent = '';
  $('#characterName').focus({ preventScroll: true });
}
$('#emptyCharacterSlot').ondblclick = showCharacterCreate;
$('#emptyCharacterSlot').onkeydown = (event) => {
  if (event.key === 'Enter') showCharacterCreate();
};
$('#selectCreate').onclick = showCharacterCreate;
$('#createBack').onclick = () => {
  if (characterCreatePending) return;
  showEmptyCharacterSelect('');
};
let characterReleasePending = false;
function closeCharacterRelease() {
  if (characterReleasePending) return;
  $('#characterReleasePassword').value = '';
  $('#characterReleaseError').textContent = '';
  show($('#characterReleaseDialog'), false);
  $('#selectRelease').focus({ preventScroll: true });
}
function openCharacterRelease() {
  if ($('#characterSelectForm').dataset.state !== 'ready' || characterReleaseUsed) return;
  const usesPassword = Boolean(accountCredentials.password);
  const eligible = characterAutonomyEligible;
  $('#characterReleaseName').textContent = $('#selectCharacterName').textContent;
  $('#characterReleasePassword').value = '';
  $('#characterReleaseError').textContent = '';
  // Releasing creates a FREE_AGENT, an autonomy feature: Google and Discord
  // must both be linked first (user decision 2026-10-02).
  $('#characterReleaseRequirement').hidden = eligible;
  $('#characterReleaseConfirm').hidden = !eligible;
  $('#characterReleasePasswordField').hidden = !eligible || !usesPassword;
  $('#characterReleaseReauth').hidden = !eligible || usesPassword;
  $('#characterReleaseGoogle').hidden = usesPassword || !accountCredentials.google || releaseReauthVerified;
  $('#characterReleaseDiscord').hidden = usesPassword || !accountCredentials.discord || releaseReauthVerified;
  $('#characterReleaseReauthText').textContent = releaseReauthVerified
    ? '身分驗證完成，請在 10 分鐘內確認刪除。'
    : '此帳號以 Google 或 Discord 登入，請重新驗證身分。';
  $('#characterReleaseConfirm').disabled = !usesPassword && !releaseReauthVerified;
  show($('#characterReleaseDialog'));
  if (eligible && usesPassword) $('#characterReleasePassword').focus();
  else $('#characterReleaseCancel').focus();
}
$('#selectRelease').onclick = openCharacterRelease;
for (const [id, provider] of [['#characterReleaseGoogle', 'google'], ['#characterReleaseDiscord', 'discord']])
  $(id).onclick = () => {
    sessionStorage.setItem(releaseReauthPendingKey, '1');
    void guardedOAuthBegin(['#characterReleaseGoogle', '#characterReleaseDiscord'], intent => beginOAuthAccountAction(provider, 'reauth', intent), (message) => {
      sessionStorage.removeItem(releaseReauthPendingKey);
      $('#characterReleaseError').textContent = message;
    });
  };
$('#characterReleaseCancel').onclick = closeCharacterRelease;
$('#characterReleaseDialog').onkeydown = (event) => {
  if (event.key === 'Escape') closeCharacterRelease();
};
$('#characterReleaseForm').onsubmit = async (event) => {
  event.preventDefault();
  if (characterReleasePending) return;
  if (!characterAutonomyEligible) return;
  const usesPassword = Boolean(accountCredentials.password);
  const password = usesPassword ? $('#characterReleasePassword').value : '';
  if (!usesPassword && !releaseReauthVerified) {
    $('#characterReleaseError').textContent = '請先以 Google 或 Discord 重新驗證身分';
    return;
  }
  if (usesPassword && !password) {
    $('#characterReleaseError').textContent = '請輸入帳號密碼';
    $('#characterReleasePassword').focus();
    return;
  }
  const intent = beginClassicAuthIntent();
  characterReleasePending = true;
  $('#characterReleaseConfirm').disabled = true;
  $('#characterReleaseCancel').disabled = true;
  $('#characterReleaseError').textContent = '處理中';
  try {
    const result = await api('/api/characters/release', {
      ...intent, method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ password }),
    });
    if (!intent.isCurrent()) return;
    characterReleasePending = false;
    releaseReauthVerified = false;
    sessionStorage.removeItem(releaseReauthPendingKey);
    $('#characterReleasePassword').value = '';
    globalThis.glassMotion?.dust($('#characterReleaseForm')); // G8L-211 glass motion 18: the card turns to dust as it goes
    show($('#characterReleaseDialog'), false);
    clearCharacterCreateDraft();
    await enter(null, false, intent);
    if (intent.isCurrent() && $('#characterSelectForm').dataset.state === 'empty')
      $('#characterSelectError').textContent =
        `${result?.characterName ?? '角色'} 已成為自由居民`;
  } catch (error) {
    if (!intent.isCurrent()) return;
    $('#characterReleaseError').textContent =
      error instanceof TypeError ? '連線中斷，請確認網路後再試' : error.message;
    $('#characterReleasePassword').select();
  } finally {
    if (!intent.isCurrent()) return;
    characterReleasePending = false;
    $('#characterReleaseConfirm').disabled = false;
    $('#characterReleaseCancel').disabled = false;
  }
};
$('#characterSelectForm').onsubmit = async (event) => {
  event.preventDefault();
  const selectTrace = beginLatencyInteraction('character_select'),
    entryTrace = beginLatencyInteraction('enter_game');
  $('#selectEnter').disabled = true;
  $('#characterSelectError').textContent = '正在進入遊戲';
  void completeLatencyInteraction(selectTrace, {
    visibleTarget: 'characterSelectError',
  });
  try {
    await enterGame(entryTrace);
    $('#characterSelectError').textContent = '';
  } catch (error) {
    $('#characterSelectError').textContent = entryErrorMessage(error);
  } finally {
    $('#selectEnter').disabled = false;
    void completeLatencyInteraction(entryTrace, { visibleTarget: 'game' });
  }
};
$('#selectLogout').onclick = async () => {
  applyWebExperienceTelemetry({});
  flushWebExperienceTelemetry();
  const intent = beginClassicAuthIntent();
  await api('/api/account', { ...intent, method: 'DELETE' });
  if (intent.isCurrent()) location.reload();
};
// G8L-108 hair picker. All 42 styles are shown at once in their default colour; the colour row
// recolours only the preview and the selected style (one image per change, user decision). Assets come from the private
// paperdoll/hair-color set (build-ro-hair-color-paperdolls.mjs). Fallback policy: without that
// set only the default colour (0) is offered and the legacy default-colour paperdoll is used;
// a missing colour 1..8 image is never replaced by another colour or style.
const hairColorRoot = '/ro/client/paperdoll/hair-color';
let hairColorIndex = null,
  hairColorIndexLoad = null;
const createSexKey = () => (currentCreateSex === 'F' ? 'female' : 'male');
const hairColorAsset = (style, color) =>
  hairColorIndex
    ? `${hairColorRoot}/novice-${createSexKey()}-hair-${style}-c${color}.png`
    : paperdollAsset(currentCreateSex, style);
function loadHairColorIndex() {
  const scope = captureClassicAccountScope();
  hairColorIndexLoad ??= readClassicAsset(`${hairColorRoot}/index.json`, { cache: 'force-cache' })
    .then((index) => {
      if (index?.swatch?.male?.length === 42 && index?.swatch?.female?.length === 42)
        hairColorIndex = index;
    })
    .catch(() => {});
  return hairColorIndexLoad.then(() => {
    if (scope.isCurrent() && !$('#characterForm').classList.contains('hidden') && hairColorIndex)
      renderCreateAppearance();
  });
}
const hairColorZeroAlias = (style) =>
  hairColorIndex?.colorZeroAlias?.[createSexKey()]?.[style - 1] ?? 0;
// Colour 0 is the style's own palette; when it equals one of colours 1..8 only that one is offered.
function hairColorChoices(style) {
  if (!hairColorIndex) return [0];
  const alias = hairColorZeroAlias(style);
  return Array.from({ length: 9 }, (_, color) => color).filter((color) => !(color === 0 && alias));
}
function renderCreateAppearance() {
  const style = Math.max(1, Math.min(42, Number($('#hair').value) || 1));
  let color = Math.max(0, Math.min(8, Number($('#hairColor').value) || 0));
  const choices = hairColorChoices(style);
  if (!choices.includes(color)) color = hairColorZeroAlias(style) || choices[0];
  $('#hair').value = String(style);
  $('#hairColor').value = String(color);
  $('#hairValue').textContent = `${style} / 42`;
  const preview = $('#createPaperdoll');
  preview.onerror = () => {
    preview.onerror = null;
    if (color === 0) preview.src = paperdollAsset(currentCreateSex, style);
    else preview.removeAttribute('src');
  };
  preview.src = hairColorAsset(style, color);
  const swatches = hairColorIndex?.swatch?.[createSexKey()]?.[style - 1];
  $('#hairColorSwatches').replaceChildren(
    ...choices.map((value, order) => {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'ro-hair-swatch';
      button.setAttribute('role', 'radio');
      button.setAttribute('aria-checked', String(value === color));
      button.title = value === 0 ? '預設' : '';
      button.setAttribute('aria-label', value === 0 ? '髮色 預設' : `髮色 ${value}`);
      button.dataset.hairColor = String(value);
      if (swatches) button.style.background = swatches[value];
      else button.textContent = order === 0 ? '預' : String(order + 1);
      return button;
    }),
  );
  const grid = $('#hairStyleGrid');
  if (grid.children.length !== 42)
    grid.replaceChildren(
      ...Array.from({ length: 42 }, (_, index) => {
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'ro-hair-cell';
        button.setAttribute('role', 'radio');
        button.setAttribute('aria-label', `髮型 ${index + 1}`);
        button.dataset.hairStyle = String(index + 1);
        return button;
      }),
    );
  for (const button of grid.children) {
    const value = Number(button.dataset.hairStyle);
    const shown = value === style ? color : 0;
    button.setAttribute('aria-checked', String(value === style));
    button.style.backgroundImage = `url("${hairColorAsset(value, shown)}")`;
  }
}
$('#hairStyleGrid').onclick = (event) => {
  const button = event.target.closest('[data-hair-style]');
  if (!button) return;
  $('#hair').value = button.dataset.hairStyle;
  renderCreateAppearance();
  saveCharacterCreateDraft();
};
$('#hairColorSwatches').onclick = (event) => {
  const button = event.target.closest('[data-hair-color]');
  if (!button) return;
  $('#hairColor').value = button.dataset.hairColor;
  renderCreateAppearance();
  saveCharacterCreateDraft();
};
for (const input of document.querySelectorAll('[name=createSex]'))
  input.onchange = (event) => {
    currentCreateSex = event.target.value;
    renderCreateAppearance();
  };
if ($('#authMusicVolume'))
  $('#authMusicVolume').oninput = (event) =>
    setAudio({ musicVolume: Number(event.target.value) });
$('#authAudio').onclick = () =>
  setAudio(
    audioPrefs.musicEnabled && !audioPrefs.muted
      ? { muted: true }
      : { muted: false, musicEnabled: true },
  );
$('#musicVolume').oninput = (event) =>
  setAudio({ musicVolume: Number(event.target.value) });
$('#soundVolume').oninput = (event) =>
  setAudio({ soundVolume: Number(event.target.value) });
$('#damageFloatScale').oninput = (event) =>
  setAudio({ damageFloatScale: Number(event.target.value) });
$('#damageFloatOpacity').oninput = (event) =>
  setAudio({ damageFloatOpacity: Number(event.target.value) });
$('#damageFloatWeight').onchange = (event) =>
  setAudio({ damageFloatWeight: Number(event.target.value) });
$('#damageFloatFont').onchange = (event) =>
  setAudio({ damageFloatFont: event.target.value });
$('#damageFloatPositionX').oninput = (event) =>
  setAudio({ damageFloatPositionX: Number(event.target.value) });
$('#damageFloatPositionY').oninput = (event) =>
  setAudio({ damageFloatPositionY: Number(event.target.value) });
$('#damageFloatArc').oninput = (event) =>
  setAudio({ damageFloatArc: Number(event.target.value) });
if ($('#authMusicToggle'))
  $('#authMusicToggle').onchange = (event) =>
    setAudio({ musicEnabled: event.target.checked });
$('#rememberAccount').onchange = (event) => {
  if (!event.target.checked) persistRememberedAccount('');
};
$('#musicToggle').onchange = (event) =>
  setAudio({ musicEnabled: event.target.checked });
$('#soundToggle').onchange = (event) =>
  setAudio({ soundEnabled: event.target.checked });
$('#damageFloatToggle').onchange = (event) =>
  setAudio({ damageFloatsEnabled: event.target.checked });
$('#gfxEnhanceMode').onchange = (event) => setAudio({ gfxEnhance: event.target.value });
$('#glassStrengthMode').onchange = (event) => setAudio({ glassStrength: event.target.value });
// The settings opened / closed, 戰鬥顯示 shown: the line read again; their long frames are not counted as the phone being slow (odin-gfx hold, R1b).
for (const node of [$('#topBarMore'), document.querySelector('[data-subtab="combat-display"]')]) node?.addEventListener('click', () => { window.dispatchEvent(new CustomEvent('odin-gfx-hold')); syncGfxControls(); });
$('#quickAudio').onclick = () => setAudio({ muted: !audioPrefs.muted });
document.addEventListener('pointerdown', () => unlockAudio(true));
document.addEventListener('keydown', () => unlockAudio(true));
hydrateRememberedAccount();
setRandomLoginBackground();
syncAudioControls();
renderChatChannelSettings();
document.querySelectorAll('#chatChannels [data-chat-channel], #chatSendChannel option').forEach((node) => {
  if (!chatChannelUnwired(node.dataset.chatChannel ?? node.value)) return;
  node.title = '此頻道尚未開放';
  node.append(node.tagName === 'OPTION' ? '（尚未開放）' : Object.assign(document.createElement('small'), { textContent: '尚未開放' }));
});
if (!visibleChatChannels.has(currentChatChannel))
  currentChatChannel = [...visibleChatChannels][0];
$('#chatFilterToggle').onclick = () => {
  const panel = $('#chatChannelSettings'),
    opening = panel.classList.contains('hidden');
  show(panel, opening);
  $('#chatFilterToggle').setAttribute('aria-expanded', String(opening));
};
$('#chatChannelSettings').onchange = (event) => {
  const input = event.target.closest('[data-chat-visibility]');
  if (!input) return;
  const channel = input.dataset.chatVisibility;
  if (input.checked) visibleChatChannels.add(channel);
  else if (visibleChatChannels.size === 1) {
    input.checked = true;
    $('#chatStatus').textContent = '至少保留一個顯示分頁';
    return;
  } else visibleChatChannels.delete(channel);
  localStorage.setItem(
    'ro-chat-visible-channels',
    JSON.stringify([...visibleChatChannels]),
  );
  renderChatChannelSettings();
  if (!visibleChatChannels.has(currentChatChannel))
    selectChatChannel([...visibleChatChannels][0]);
};
$('#chatChannels').onclick = (event) => {
  const button = event.target.closest('[data-chat-channel]');
  if (button) selectChatChannel(button.dataset.chatChannel);
};
$('#chatSendChannel').onchange = (event) => {
  stopVoiceRecording(true);
  resetVoiceRecordButton();
  selectChatSendChannel(event.target.value);
};
$('#chatForm').onsubmit = async (event) => {
  event.preventDefault();
  if (!chatReady || !chatPrerequisitesMet() || !chatCapabilityReady()) {
    applyChatReadiness(false, '正在同步對話紀錄');
    return;
  }
  const input = $('#chatInput'),
    message = input.value.trim(),
    definition = chatChannelDefs[currentChatSendChannel],
    channel = currentChatSendChannel,
    target = definition?.target ? $('#chatRecipient').value.trim() : '';
  if (!message) return;
  if (definition?.readonly) return;
  if (definition?.target && !target) {
    $('#chatStatus').textContent = '請先輸入密語對象';
    $('#chatRecipient').focus();
    return;
  }
  // Same text rule as the server (chat-emotes.mjs -> public-chat-contract.mjs); keep the text for editing.
  const refusal = globalThis.ChatEmotes?.textRefusal?.(message);
  if (refusal) {
    $('#chatStatus').textContent = chatErrorText(refusal);
    return;
  }
  // Native accepts at most 80 UTF-8 bytes; keep the text for editing.
  if (new TextEncoder().encode(message).length > 80) {
    $('#chatStatus').textContent = chatErrorText('CHAT_MESSAGE_TOO_LONG');
    return;
  }
  const commandId = crypto.randomUUID(), scope = appCommandScope(Number(lastState?.character?.charId));
  input.value = '';
  input.focus();
  $('#chatSend').disabled = true;
  $('#chatStatus').textContent = '傳送中';
  const pending = socialNode({
    at: Date.now(),
    type: 'chat pending',
    channel,
    target,
    sender: currentCharacterName,
    message,
  });
  pending.dataset.commandId = commandId;
  pendingChatRows.set(commandId, pending);
  $('#chatFeed').querySelector('.chat-empty')?.remove();
  $('#chatFeed').append(pending);
  $('#chatFeed').scrollTop = $('#chatFeed').scrollHeight;
  const current = () => scope.isCurrent() && pendingChatRows.get(commandId) === pending;
  const failPending = (code) => {
    if (!current()) return;
    pending.classList.remove('pending');
    pending.classList.add('error');
    pending.querySelector('span').textContent = `${message}（${chatErrorText(code)}）`;
    pendingChatRows.delete(commandId);
    $('#chatStatus').textContent = chatErrorText(code);
  };
  void trackChatCommand(commandId, failPending, scope);
  try {
    const accepted = await api('/api/social', {
      ...scope, command: true, method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ action: 'chat', channel, ...(definition?.target ? { target } : {}), message, commandId }),
    });
    if (!current()) return;
    if (accepted.commandId !== commandId) throw Object.assign(new Error('CHAT_COMMAND_IDENTITY_CHANGED'), {acceptanceUnknown: true});
    $('#chatStatus').textContent = '已送出，等待遊戲伺服器確認';
  } catch (error) {
    if (!current()) return;
    if (error.acceptanceUnknown === true || !error.status || error.status >= 500)
      $('#chatStatus').textContent = '結果確認中';
    else {
      failPending(error.message);
      if (/登入/.test(error.message)) applyChatReadiness(false, '請重新登入後使用對話');
    }
  } finally {
    if (scope.isCurrent()) { $('#chatSend').disabled = !chatReady; input.focus(); }
  }
};
async function trackChatCommand(commandId, failPending, scope = appCommandScope(Number(lastState?.character?.charId))) {
  const charId = Number(lastState?.character?.charId);
  if (!Number.isSafeInteger(charId) || charId <= 0) return;
  const pending = pendingChatRows.get(commandId), current = () => scope.isCurrent() && pendingChatRows.get(commandId) === pending;
  const text = globalThis.StateDelta.COMMAND_OUTCOME_TEXT;
  const command = await globalThis.StateDelta.followResult(commandId, { ...scope, charId, deadlineMs: 15_000,
    isCurrent: current, onDeadline: () => { if (current()) $('#chatStatus').textContent = text.CHECKING; } });
  if (!current()) return;
  const outcome = command?.status === 'ABANDONED' ? 'UNCERTAIN' : globalThis.StateDelta.commandOutcome(command);
  if (globalThis.StateDelta.isNotDelivered(command, {commandId, charId})) return failPending(text.ABANDONED);
  if (outcome === 'REJECTED') return failPending(command.reasonCode || 'MESSAGE_REJECTED_BY_NATIVE_POLICY');
  if (outcome === 'CONFIRMED') {
    $('#chatStatus').textContent = '遊戲伺服器已接受，正在同步對話';
    return void loadSocialOnce();
  }
  $('#chatStatus').textContent = text[outcome] ?? text.CHECKING;
}
// G8L-112: Opus first. Its encoder honours audioBitsPerSecond, so a full-length
// clip fits the server byte limit. mp4 (Safari) is the last resort; its encoder
// may ignore the bitrate, so voiceByteBudget() stops it before the limit.
function preferredVoiceMimeType() {
  return [
    'audio/webm;codecs=opus',
    'audio/webm',
    'audio/ogg;codecs=opus',
    'audio/mp4',
  ].find((type) => window.MediaRecorder?.isTypeSupported(type));
}
// Bytes a recording may reach before it is stopped: 90% of the server limit,
// leaving room for the final chunk and container trailer. 0 = server sent none.
function voiceByteBudget(recorder) {
  const maxBytes = Number(recorder?.maxBytes);
  return Number.isSafeInteger(maxBytes) && maxBytes > 0 ? Math.floor(maxBytes * 0.9) : 0;
}
let voiceRecordingIntent = null;
function resetVoiceRecordButton() {
  $('#voiceRecord').classList.remove('recording');
  $('#voiceRecord').setAttribute('aria-pressed', 'false');
  $('#voiceRecord').textContent = '錄音';
}
function stopVoiceRecording(cancel = false) {
  const intent = voiceRecordingIntent;
  if (cancel) voiceRecordingIntent = null;
  intent?.stop?.();
}
async function startVoiceRecording() {
  if (!navigator.mediaDevices?.getUserMedia || !window.MediaRecorder)
    throw new Error('此瀏覽器不支援錄音');
  const mimeType = preferredVoiceMimeType();
  if (!mimeType) throw new Error('此瀏覽器沒有可用的語音格式');
  // The server owns every limit (config/voice-limits.json); never guess one.
  voiceLimitMs = Number(chatCapabilities?.voiceMaxDurationMs);
  const recorder = chatCapabilities?.voiceRecorder;
  if (!(voiceLimitMs > 0) || !(recorder?.audioBitsPerSecond > 0)) throw new Error('語音長度上限尚未載入');
  if (voiceRecordingIntent?.isCurrent()) return;
  const account = captureClassicAccountScope(), scope = appCommandScope(Number(lastState?.character?.charId)),
    channel = currentChatSendChannel, limitMs = voiceLimitMs;
  const intent = {isCurrent: () => voiceRecordingIntent === intent && account.isCurrent() && scope.isCurrent() && channel === currentChatSendChannel};
  voiceRecordingIntent = intent;
  const active = globalThis.CommandTracking.scope(account.signal);
  intent.stop = active.abort;
  scope.signal.addEventListener('abort', active.abort, {once: true});
  let stream, bindRecording, createRecorder;
  try {
    ({stream, bindRecording, createRecorder} = await globalThis.CommandTracking.httpModule(() => import('/voice-recording.mjs?v=g211-w2-f'),
      async (module, deadline) => ({bindRecording: module.bindRecording, createRecorder: module.createRecorder,
        stream: await module.acquireMicrophone(() => navigator.mediaDevices.getUserMedia({audio: {echoCancellation: true, noiseSuppression: true}}), deadline)}),
      {signal: active.signal, isCurrent: intent.isCurrent}));
  } catch (error) {
    if (!intent.isCurrent()) return;
    voiceRecordingIntent = null;
    throw error.code === 'REQUEST_TIMEOUT' ? new Error('麥克風授權等候逾時，請重新錄音') : error;
  } finally {scope.signal.removeEventListener('abort', active.abort); active.abort();}
  if (!intent.isCurrent()) {stream.getTracks().forEach(track => track.stop()); return;}
  let recording;
  try {recording = createRecorder(MediaRecorder, stream, {mimeType, audioBitsPerSecond: recorder.audioBitsPerSecond});}
  catch (error) {
    if (voiceRecordingIntent === intent) voiceRecordingIntent = null;
    throw error;
  }
  const chunks = [], startedAt = Date.now();
  voiceStream = stream; voiceChunks = chunks; mediaRecorder = recording;
  let voiceBytes = 0;
  const byteBudget = voiceByteBudget(recorder),
    maxBytes = Number(recorder.maxBytes) > 0 ? Number(recorder.maxBytes) : 0;
  let stopTimer;
  const lifetime = bindRecording(recording, stream, {signals: [account.signal, scope.signal], onRelease: () => {
    clearTimeout(stopTimer);
    if (mediaRecorder === recording) {voiceStream = null; mediaRecorder = null;}
  }, onMissingStop: () => {
    if (!intent.isCurrent()) return;
    resetVoiceRecordButton();
    $('#chatStatus').textContent = '錄音未完成，請重新錄音';
    voiceRecordingIntent = null;
  }}), stop = lifetime.stop;
  intent.stop = stop;
  recording.ondataavailable = (event) => {
    if (!event.data.size) return;
    chunks.push(event.data);
    voiceBytes += event.data.size;
    if (byteBudget && voiceBytes >= byteBudget) stop();
  };
  recording.onstop = async () => {
    if (!lifetime.finish()) return;
    const durationMs = Math.max(250, Date.now() - startedAt),
      recorderMime = recording.mimeType || mimeType,
      blob = new Blob(chunks, {type: recorderMime});
    if (!intent.isCurrent()) return;
    resetVoiceRecordButton();
    if (blob.size < 128) {
      voiceRecordingIntent = null;
      $('#chatStatus').textContent = '沒有錄到聲音';
      return;
    }
    if (maxBytes && blob.size > maxBytes) {
      voiceRecordingIntent = null;
      $('#chatStatus').textContent = '語音檔案太大';
      return;
    }
    $('#voiceRecord').disabled = true;
    $('#chatStatus').textContent = '正在上傳語音';
    // G8L-112: keep the outcome visible; the channel reset below rewrites the hint.
    let outcome = '';
    try {
      const result = await api('/api/social/voice', {
        signal: account.signal, isCurrent: intent.isCurrent, method: 'POST',
        headers: {
          'content-type': recorderMime, 'x-command-id': crypto.randomUUID(),
          'x-ro-voice-duration': String(Math.min(limitMs, durationMs)),
        },
        body: blob,
      });
      if (!intent.isCurrent()) return;
      $('#voiceRecord').dataset.lastVoiceId = result.voiceId;
      outcome = '語音已送出，等待遊戲伺服器確認';
    } catch (error) {
      if (!intent.isCurrent()) return;
      outcome = !error.status || error.status >= 500 ? '語音送達結果未定，請勿重複上傳' : error.message;
    } finally {
      if (intent.isCurrent()) {
        selectChatSendChannel(channel);
        if (outcome) $('#chatStatus').textContent = outcome;
        voiceRecordingIntent = null;
      }
    }
  };
  voiceStartedAt = startedAt;
  try {recording.start(250);} catch (error) {
    lifetime.finish();
    if (voiceRecordingIntent === intent) voiceRecordingIntent = null;
    throw error;
  }
  if (!intent.isCurrent()) {stop(); return;}
  $('#voiceRecord').classList.add('recording');
  $('#voiceRecord').setAttribute('aria-pressed', 'true');
  $('#voiceRecord').textContent = '停止';
  $('#chatStatus').textContent = `錄音中，最長 ${Math.round(voiceLimitMs / 1000)} 秒`;
  stopTimer = setTimeout(stop, Math.max(0, limitMs - recorder.stopLeadMs));
  voiceStopTimer = stopTimer;
}
$('#voiceRecord').onclick = async () => {
  if (mediaRecorder?.state === 'recording') {
    stopVoiceRecording();
    return;
  }
  const scope = captureClassicAccountScope(), channel = currentChatSendChannel;
  try {
    await startVoiceRecording();
  } catch (error) {
    if (!scope.isCurrent() || channel !== currentChatSendChannel || voiceRecordingIntent?.isCurrent()) return;
    $('#chatStatus').textContent = error.message;
  }
};
$('#logout').onclick = async () => {
  resetAppCommandScope();
  window.dispatchEvent(new Event('merchant-scope-reset'));
  applyWebExperienceTelemetry({});
  flushWebExperienceTelemetry();
  closeCombatStream();
  stateStreamSession.takeOver();
  showStateStreamTaken(false);
  const intent = beginClassicAuthIntent();
  await reportWebPresence(ObservationInterest.NO_WEB);
  if (!intent.isCurrent()) return;
  await api('/api/account', { ...intent, method: 'DELETE' });
  if (intent.isCurrent()) location.reload();
};
document.querySelectorAll('[data-tab]').forEach((button) =>
  button.addEventListener('click', async () => {
    const latencyTrace =
      button.dataset.tab === 'quests'
        ? beginLatencyInteraction('quest_page_open')
        : button.dataset.tab === 'inventory'
          ? beginLatencyInteraction('inventory_open')
          : null;
    if(window.ServiceEntryContext?.navigate(button.dataset.tab)===false)return;
    document
      .querySelectorAll('[data-tab],.panel')
      .forEach((element) => element.classList.remove('active'));
    button.classList.add('active');
    $(`#${button.dataset.tab}`).classList.add('active');
    if (button.dataset.tab === 'equipment') void preloadCharacterShowcase();
    // PK-W3: the bag and the equipment are pushed fields already on screen; a tab is never a read (the quest page: restartStatePolling).
    void reportWebPresence();
    restartCombatDelivery();
    restartStatePolling();
    if (latencyTrace)
      void completeLatencyInteraction(latencyTrace, {
        visibleTarget: button.dataset.tab,
        success: true,
      });
    if (button.dataset.tab === 'mapInfo')
      void loadMapInfo().catch((error) => {
        $('#mapInfoSource').textContent = error.message;
      });
    if (button.dataset.tab === 'rankings') {
      if (!rankingState.loaded) {
        const currentClassId = Number(
          lastState?.derived?.jobId ?? lastState?.character?.classId ?? 0,
        );
        if (rankingJobIds.includes(currentClassId))
          $('#rankingJob').value = String(currentClassId);
        void loadRanking();
      } else if (!characterShowcase.manifest) {
        const scope = captureClassicAccountScope();
        void loadCharacterShowcase({ preload: false }).then((manifest) => {
          if (manifest && scope.isCurrent() && !rankingState.loading) renderRanking();
        });
      }
    }
  }),
);
// Opening / closing the overlay is what a 能力 / 技能 tab click used to be; the skill data waits for the first time 技能 is shown.
window.addEventListener('top-bar:character', async ({ detail }) => {
  const changed = detail.open !== characterSheetOpen;
  characterSheetOpen = detail.open;
  if (detail.open && detail.subtab === 'skills')
    void loadSkillTrees().catch((error) => {
      $('#skillNotice').textContent = error.message;
    });
  if (!changed) return;
  void reportWebPresence();
  restartCombatDelivery();
  restartStatePolling();
});
document.addEventListener('visibilitychange', async () => {
  if (document.hidden) webLatencyTrace.hiddenAt = performance.now();
  const resumeTrace = !document.hidden
    ? beginLatencyInteraction('hidden_foreground_resume', {
        startedAt: webLatencyTrace.hiddenAt ?? performance.now(),
      })
    : null;
  await reportWebPresence(currentWebInterest(), document.hidden);
  // PK-W3: the hidden stream got a heartbeat a minute; the watchdog's silence window starts again from being shown.
  if (!document.hidden && stateStream) { stateStream.heard = false; stateStream.openedAt = Date.now(); }
  restartCombatDelivery();
  restartStatePolling();
  if (resumeTrace)
    void completeLatencyInteraction(resumeTrace, {
      visibleTarget: 'fresh-state',
      hiddenAt: webLatencyTrace.hiddenAt,
    });
});
window.addEventListener('pagehide', (event) => {
  classicAuthLifetime.abort(); classicAuthEpoch += 1;
  clearTimeout(audioSaveTimer); clearTimeout(petSettingsSaveTimer);
  void reportWebPresence(ObservationInterest.NO_WEB, true);
  closeCombatStream();
  clearInterval(streamWatchdog);
  if (event?.persisted === true) closeStateStreamTemporarily(); else closeStateStream();
});
window.addEventListener('pageshow', () => {
  if (classicAuthLifetime.signal.aborted) classicAuthLifetime = new AbortController();
  void reportWebPresence();
  restartCombatDelivery();
  restartStatePolling();
  void loadSocialOnce();
});
document.addEventListener('click', (event) => {
  flushWebExperienceTelemetry();
  const button = event.target.closest('button');
  if (!button || button.disabled || button.matches('[data-tab]')) return;
  if (button.matches('#selectLogout, #cardMergeCancel')) {
    playCombatSound('uiOriginalCancel', 0, '', 0, 0.38);
    return;
  }
  // RBL plays the button sound when the login is sent and when a character is chosen (LoginEngine.js:234, CharEngine.js:785),
  // through Sound.play without a volume: the sound preference alone (SoundManager.js:123-125).
  if (button.matches('#loginForm button, #characterSelectForm button')) playCombatSound('uiOriginalButton');
}, true);
document.querySelectorAll('[data-inventory]').forEach((button) =>
  button.addEventListener('click', () => {
    document
      .querySelectorAll('[data-inventory]')
      .forEach((element) => element.classList.remove('active'));
    button.classList.add('active');
    inventoryCategory = button.dataset.inventory;
    renderInventory();
  }),
);
let statHoldDelay = null,
  statHoldTimer = null,
  statHoldStartedAt = 0,
  statHoldToken = 0,
  statHoldPointerId = null,
  statHoldButton = null,
  statAuthoritativeState = null,
  statCharacterId = null;
const statCommandQueue = [];
const statCommandQueueLimit = 8;
const skillCommandProjections = new Map();
const itemCommandObservers = new Map();
function appCommandLaneFull() {
  return statCommandQueue.length + skillCommandProjections.size + pendingItemCommands.size >= statCommandQueueLimit;
}
function allocationReceipt(row, kind, key) {
  if (row?.status !== 'CONFIRMED' || row.action && row.action !== `allocate_${kind}_point`) return null;
  const receipt = row.receipt, count = value => Number.isSafeInteger(value) && value >= 0;
  if (!receipt || typeof receipt !== 'object' || Array.isArray(receipt) || !count(receipt.points)) return null;
  if (kind === 'stat') return receipt.stat === key && count(receipt.value) && count(receipt.applied) && receipt.applied <= receipt.value ? receipt : null;
  return receipt.skillId === key && count(receipt.level) && typeof receipt.up === 'boolean' ? receipt : null;
}
function waitAllocationResult(commandId, charId, kind, key, scope, deadlineMs, onDeadline) {
  const bus = globalThis.StateDelta.commands;
  return globalThis.StateDelta.followResult(commandId, { charId, deadlineMs, join: true,
    until: row => Number(row?.charId) === charId && bus.isTerminal(row) &&
      (row.status !== 'CONFIRMED' || allocationReceipt(row, kind, key)),
    signal: scope.signal, isCurrent: scope.isCurrent, onDeadline });
}
function retireClosedStatIntent(intent) {
  if (intent.closed && intent.statFieldFresh && intent.statPointsFresh)
    settleStatIntent(intent, { accepted: false, reason: 'result_unknown_closed' });
}
function observeStatAllocationField(field, value) {
  // Accepted fields only retire closed UI occupancy; they never confirm a command.
  if (value == null || !Number.isFinite(Number(value)) || Number(value) < (field === 'statusPoint' ? 0 : 1)) return;
  for (const intent of [...statCommandQueue]) {
    if (field === intent.stat) intent.statFieldFresh = true;
    if (field === 'statusPoint') intent.statPointsFresh = true;
    retireClosedStatIntent(intent);
  }
}
let appCommandController = null, appCommandCharId = null, appCommandPageHidden = false;
function resetAppCommandScope() {
  appCommandController?.abort(); appCommandController = null; appCommandCharId = null;
  globalThis.CommandTracking?.cancelAll();
  for (const intent of [...statCommandQueue]) settleStatIntent(intent, { accepted: false, reason: 'character_changed' });
  statAuthoritativeState = null; statCharacterId = null; skillCommandProjections.clear();
  for (const observer of itemCommandObservers.values()) if (observer.pendingKey != null) { pendingItemCommands.delete(observer.pendingKey); optimisticItemActions.delete(observer.pendingKey); }
  itemCommandObservers.clear();
}
function appCommandScope(charId) {
  if (appCommandCharId !== charId) { if (appCommandCharId !== null) resetAppCommandScope(); appCommandCharId = charId; }
  appCommandController ??= new AbortController();
  const signal = appCommandController.signal, writer = globalThis.stateWriter, token = writer?.token(),
    generation = stateStreamSession?.generation?.();
  return { signal, isCurrent: () => !signal.aborted && !stateStreamSession?.isTaken() &&
    stateStreamSession?.generation?.() === generation && globalThis.stateWriter === writer &&
    (!writer || writer.token() === token && writer.isCurrent?.() !== false) &&
    Number(lastState?.character?.charId ?? lastState?.character?.characterId) === charId };
}
function deliverAppCommand(posted, commandId, charId) {
  const row = posted?.command ?? posted;
  if (row?.commandId === commandId && Number(row.charId) === charId)
    globalThis.StateDelta.commands.deliver({command: row});
}
// W2 fix19: 停止掛機 when the server's fresh read proved nothing is farming answers { settled: 'noop', reason, message } with no command, so no
// terminal row will ever be pushed. The page ends the wait itself with the plain reason (not 結果未定). Anything else is left to the pushed row.
function settleNoopAppCommand(posted, commandId, charId) {
  if (posted?.settled !== 'noop') return false;
  const bus = globalThis.StateDelta.commands;
  if (bus.isTerminal(bus.latest(commandId, charId))) return false;
  bus.deliver({command: {commandId, charId, status: 'REJECTED', reasonCode: typeof posted.reason === 'string' && posted.reason ? posted.reason : 'nothing_to_stop',
    reasonText: typeof posted.message === 'string' ? posted.message : undefined}});
  return true;
}
function rejectAppCommand(error, commandId, charId) {
  const bus = globalThis.StateDelta.commands;
  if (bus.isTerminal(bus.latest(commandId, charId))) return true;
  const row = error.payload?.command ?? error.data?.command;
  if (row) { deliverAppCommand({command: row}, commandId, charId); return bus.isTerminal(bus.latest(commandId, charId)); }
  // A refusal on a resend cannot decide whether the original POST was accepted.
  if (error.acceptanceUnknown) return false;
  // W2 fix21 (整合預演 r4 M2-3): a manual travel press that ended before its teleport could be queued, and cannot be called refused (it
  // cancelled an earlier trip), answers settled:'ended'. No row is ever pushed for this request id, so the wait ends here with the plain reason.
  if (error.payload?.settled === 'ended') {
    bus.deliver({command: {commandId, charId, status: 'REJECTED',
      reasonCode: typeof error.payload.code === 'string' && error.payload.code ? error.payload.code : 'MANUAL_TRAVEL_SETTLEMENT_TIMEOUT'}});
    return true;
  }
  // W2 fix22 (review21 m-1): settled:'closed' = the press ended after its stop was sent; the stop's result is not known, so the wait closes as
  // 結果未定（已結案） (CANCELLED with an uncertain reason = UNKNOWN_CLOSED), not REJECTED (which would put the screen back to the old value).
  if (error.payload?.settled === 'closed') {
    bus.deliver({command: {commandId, charId, status: 'CANCELLED', reasonCode: 'MANUAL_TRAVEL_RESULT_UNKNOWN'}});
    return true;
  }
  // W2 fix27 (整合預演 r6 M-A): settled:'stopped_only' = the stop was CONFIRMED but the teleport was not sent (the rows could not say the character may be
  // teleported yet, e.g. supply still being cancelled). The stop's result is known, so this is a plain REJECTED with its own sentence (the panel and the
  // button recover; the player presses again), not 結果未定. The code is fixed here: whatever else the body carries, the sentence must be this one.
  if (error.payload?.settled === 'stopped_only') {
    bus.deliver({command: {commandId, charId, status: 'REJECTED', reasonCode: 'MANUAL_TRAVEL_STOPPED_ONLY'}});
    return true;
  }
  if (globalThis.CommandTracking.commandAdmissionRefused(error)) {
    bus.deliver({command: {commandId, charId, status: 'REJECTED',
      reasonCode: error.code ?? error.data?.code ?? error.payload?.code ?? 'command_rejected', reasonText: error.message}});
    return true;
  }
  return false;
}
async function waitAppCommandAcrossPages(wait, commandId, charId, scope) {
  const observer = {charId, pendingKey: null, resume: null}; itemCommandObservers.set(commandId, observer);
  try {
    let result = await wait(false);
    while (!result && appCommandPageHidden && scope.isCurrent()) {
      await new Promise(resolve => {
        const resume = () => { scope.signal.removeEventListener('abort', resume); observer.resume = null; resolve(); };
        observer.resume = resume; scope.signal.addEventListener('abort', resume, {once: true}); if (scope.signal.aborted) resume();
      });
      if (!scope.isCurrent()) return null;
      result = await wait(true);
    }
    return result;
  } finally { if (itemCommandObservers.get(commandId) === observer) itemCommandObservers.delete(commandId); }
}
function skillRefusalText(row) {
  const code = String(row?.reasonCode ?? '').trim(), words = globalThis.ReasonText;
  return words.known(code, 'skill') ?? words.known(code.toLowerCase(), 'skill') ?? globalThis.StateDelta.serverReasonText(row) ?? '伺服器拒絕了這次技能配點';
}
function trackStatIntent(intent, deadlineMs = 15_000) {
  if (intent.observing || intent.closed) return;
  intent.observing = true;
  const scope = appCommandScope(intent.characterId);
  void waitAllocationResult(intent.commandId, intent.characterId, 'stat', intent.stat, scope, deadlineMs,
    () => { if (scope.isCurrent()) $('#statNotice').textContent = globalThis.StateDelta.COMMAND_OUTCOME_TEXT.CHECKING; })
    .then(row => { if (row && scope.isCurrent()) reconcilePendingStatCommands(); })
    .finally(() => { intent.observing = false; });
}
globalThis.addEventListener?.('pagehide', () => { appCommandPageHidden = true; });
globalThis.addEventListener?.('pageshow', event => {
  appCommandPageHidden = false;
  if (!event.persisted || !appCommandController || appCommandController.signal.aborted || stateStreamSession?.isTaken()) return;
  const charId = Number(lastState?.character?.charId ?? lastState?.character?.characterId);
  for (const intent of statCommandQueue) if (intent.characterId === charId) trackStatIntent(intent, null);
  for (const projection of skillCommandProjections.values()) if (projection.charId === charId) projection.resume?.();
  for (const observer of itemCommandObservers.values()) if (observer.charId === charId) observer.resume?.();
});
const statHoldTiming = Object.freeze({
  initialDelayMs: 380,
  initialIntervalMs: 220,
  minimumIntervalMs: 65,
  accelerationPerMs: 0.04,
});
function currentStatDomainState() {
  const source = lastState?.derived ?? lastState?.character ?? {};
  const advertisedRevision =
    lastState?.derived?.domainRevisions?.stat ??
    lastState?.domainRevisions?.stat;
  return {
    str: Number(source.str ?? 0),
    agi: Number(source.agi ?? 0),
    vit: Number(source.vit ?? 0),
    int: Number(source.int ?? 0),
    dex: Number(source.dex ?? 0),
    luk: Number(source.luk ?? 0),
    remainingStatPoints: Number(source.statusPoint ?? 0),
    statRevision: Number(advertisedRevision ?? 0),
    hasStatRevision: advertisedRevision !== undefined,
  };
}
function normalizeStatDomainState(value, fallback = currentStatDomainState()) {
  if (!value) return fallback;
  return {
    str: Number(value.str ?? fallback.str),
    agi: Number(value.agi ?? fallback.agi),
    vit: Number(value.vit ?? fallback.vit),
    int: Number(value.int ?? fallback.int),
    dex: Number(value.dex ?? fallback.dex),
    luk: Number(value.luk ?? fallback.luk),
    remainingStatPoints: Number(
      value.remainingStatPoints ?? fallback.remainingStatPoints,
    ),
    statRevision: Number(value.statRevision ?? fallback.statRevision),
    hasStatRevision: value.statRevision !== undefined || fallback.hasStatRevision,
  };
}
function settleStatIntent(intent, outcome) {
  const index = statCommandQueue.indexOf(intent);
  if (index < 0) return;
  statCommandQueue.splice(index, 1);
  markExperienceAuthoritative(intent.experience);
  if (!intent.closed) intent.resolve(outcome);
  if (outcome.accepted) $('#statNotice').textContent = statCommandQueue.length
    ? `能力配點確認中（${statCommandQueue.length}）` : '伺服器已確認能力配點';
}
function rejectStatIntent(intent, reason) {
  settleStatIntent(intent, { accepted: false, reason });
}
function reconcilePendingStatCommands() {
  for (const intent of [...statCommandQueue]) {
    const command = globalThis.StateDelta?.commands?.latest(intent.commandId);
    if (!command || command.commandId !== intent.commandId || Number(command.charId) !== intent.characterId) continue;
    if (globalThis.StateDelta.commands.outcome(command) === 'REJECTED') {
      rejectStatIntent(intent, command.reasonCode ?? 'command_rejected');
      $('#statNotice').textContent = '伺服器已拒絕能力配點';
    } else if (command.status === 'CONFIRMED') {
      const receipt = allocationReceipt(command, 'stat', intent.stat);
      if (!receipt) continue;
      settleStatIntent(intent, { accepted: true, commandId: intent.commandId, applied: receipt.applied });
    } else if (!intent.closed && globalThis.StateDelta.commands.outcome(command) === 'UNKNOWN_CLOSED') {
      intent.closed = true; intent.resolve({ accepted: false, reason: command.reasonCode });
      retireClosedStatIntent(intent);
      $('#statNotice').textContent = globalThis.StateDelta.COMMAND_OUTCOME_TEXT.UNKNOWN_CLOSED;
    }
    renderStatQueueProjection();
  }
}
function observeStatSnapshot(value, revision) {
  if (!value || !['str', 'agi', 'vit', 'int', 'dex', 'luk', 'statusPoint']
    .every((key) => Number.isFinite(Number(value[key])) && value[key] != null)) return;
  const next = normalizeStatDomainState({ ...value,
    remainingStatPoints: value.statusPoint,
    ...(revision === undefined ? {} : { statRevision: revision }),
  }, statAuthoritativeState ?? currentStatDomainState());
  if (statAuthoritativeState?.hasStatRevision &&
      (!next.hasStatRevision || next.statRevision < statAuthoritativeState.statRevision)) return;
  if (statAuthoritativeState && next.hasStatRevision && next.statRevision > statAuthoritativeState.statRevision)
    for (const intent of [...statCommandQueue]) if (intent.closed) settleStatIntent(intent, { accepted: false, reason: 'result_unknown_closed' });
  statAuthoritativeState = next;
}
function projectStatState() {
  return { ...statAuthoritativeState };
}
function statDisplayDerived(character, derived) {
  const charId = Number(character?.charId ?? character?.characterId);
  if (!Number.isSafeInteger(charId)) return derived;
  if (statCharacterId !== charId) {
    appCommandScope(charId);
    statCharacterId = charId;
    statAuthoritativeState = null;
  }
  observeStatSnapshot(derived ?? character,
    derived?.domainRevisions?.stat ?? lastState?.domainRevisions?.stat);
  if (!statAuthoritativeState) return derived;
  const projected = projectStatState();
  return { ...derived,
    ...Object.fromEntries(['str', 'agi', 'vit', 'int', 'dex', 'luk'].map(key => [key, projected[key]])),
    statusPoint: projected.remainingStatPoints,
  };
}
function renderStatQueueProjection() {
  if (lastState?.character) setCharacter(lastState.character, lastState.derived);
  return projectStatState();
}
async function sendStatIntent(intent, latencyTrace = null) {
  if (!statCommandQueue.includes(intent)) return null;
  const scope = appCommandScope(intent.characterId);
  return api('/api/status-point', {
    method: 'POST', command: true, ...scope, headers: { 'content-type': 'application/json' }, latencyTrace,
    body: JSON.stringify({ commandId: intent.commandId, characterId: intent.characterId, stat: intent.stat,
      ...(intent.amount === undefined ? {} : { amount: intent.amount }),
      ...(statAuthoritativeState.hasStatRevision ? { expectedRevision: statAuthoritativeState.statRevision } : {}) }),
  });
}
function isStatCommandRejection(result) {
  return result?.rejected === true || result?.accepted === false || Boolean(result?.reason || result?.code || result?.error) ||
    ['REJECTED', 'CANCELLED'].includes(result?.command?.status ?? result?.status);
}
async function processStatCommandQueue(intent) {
  const scope = appCommandScope(intent.characterId);
  if (!scope.isCurrent()) return;
  try {
    const result = await sendStatIntent(intent, intent.experience ?? null);
    if (!scope.isCurrent()) return;
    markExperienceResponse(intent.experience);
    if (allocationReceipt(result?.command ?? result, 'stat', intent.stat))
      deliverAppCommand(result, intent.commandId, intent.characterId);
    if (!statCommandQueue.includes(intent) || globalThis.StateDelta.commands.isTerminal(globalThis.StateDelta.commands.latest(intent.commandId))) return;
    if ((result?.commandId && result.commandId !== intent.commandId) ||
        (result?.command?.commandId && result.command.commandId !== intent.commandId))
      throw new Error('能力配點回應識別不符');
    if (result?.command && Number(result.command.charId) !== intent.characterId) return;
    if (result?.command && result.command.status !== 'CONFIRMED' && globalThis.StateDelta.commands.isTerminal(result.command)) { globalThis.StateDelta.commands.deliver({ command: result.command }); return; }
    if (isStatCommandRejection(result)) {
      const error = new Error(result.reason ?? result.command?.reasonCode ?? '能力配點遭拒絕');
      error.status = 409;
      error.payload = result;
      throw error;
    }
    // Acceptance and receipts settle commands; only Native field deltas supply displayed values.
    intent.awaitingLive = result?.accepted === true;
    deliverAppCommand(result, intent.commandId, intent.characterId);
    $('#statNotice').textContent = statCommandQueue.length
      ? `能力配點確認中（${statCommandQueue.length}）` : '伺服器已確認能力配點';
  } catch (error) {
    const bus = globalThis.StateDelta.commands;
    if (!scope.isCurrent()) return;
    const terminal = error.payload?.command ?? error.data?.command;
    if (allocationReceipt(terminal, 'stat', intent.stat))
      deliverAppCommand(terminal, intent.commandId, intent.characterId);
    if (!statCommandQueue.includes(intent) || bus.isTerminal(bus.latest(intent.commandId))) return;
    if (terminal && bus.isTerminal(terminal)) { if (terminal.commandId === intent.commandId && Number(terminal.charId) === intent.characterId) bus.deliver({ command: terminal }); return; }
    if (globalThis.CommandTracking.commandAdmissionRefused(error)) {
      const payload = error.payload ?? error.data,
        reason = payload?.reason ?? payload?.command?.reasonCode ?? payload?.code ?? payload?.error ?? error.code ?? 'command_rejected',
        command = payload?.command ?? { commandId: intent.commandId, charId: intent.characterId, status: 'REJECTED', reasonCode: reason };
      if (command.commandId !== intent.commandId || Number(command.charId) !== intent.characterId) return;
      // G8L-211 P-ASYNC-Q (F040): any refusal ends a press-and-hold, the rate cap's 429 included; repeating would only be refused again.
      stopStatHold();
      bus.deliver({ command }); return;
    } else intent.awaitingLive = true;
    $('#statNotice').textContent = error.acceptanceUnknown ? globalThis.StateDelta.COMMAND_OUTCOME_TEXT.CHECKING : error.message;
  }
  if (scope.isCurrent()) renderStatQueueProjection();
}
function addStatusPoint(stat, amount) {
  if (!['str', 'agi', 'vit', 'int', 'dex', 'luk'].includes(stat))
    return Promise.resolve({ accepted: false, reason: 'invalid_stat' });
  const charId = Number(lastState?.character?.charId ?? lastState?.character?.characterId);
  if (!lastState?.character || !Number.isSafeInteger(charId))
    return Promise.resolve({ accepted: false, reason: 'character_required' });
  appCommandScope(charId);
  if (appCommandLaneFull()) {
    $('#statNotice').textContent = '配點佇列已滿，請等待伺服器確認';
    return Promise.resolve({ accepted: false, reason: 'queue_full' });
  }
  statDisplayDerived(lastState?.character, lastState?.derived);
  const projected = projectStatState();
  if (projected[stat] >= 130 || projected.remainingStatPoints < statCost(projected[stat])) {
    $('#statNotice').textContent = '能力點數不足或能力值已達上限';
    stopStatHold();
    return Promise.resolve({ accepted: false, reason: 'insufficient_points' });
  }
  const statExperience = beginExperienceTrace('stat_allocate');
  markExperienceRequest(statExperience);
  let resolveIntent;
  const completion = new Promise((resolve) => {
      resolveIntent = resolve;
    }),
    intent = {
      commandId: crypto.randomUUID(),
      stat, ...(amount === undefined ? {} : { amount }),
      characterId: statCharacterId,
      resolve: resolveIntent,
      experience: statExperience,
    };
  statCommandQueue.push(intent);
  trackStatIntent(intent);
  void completion.then((outcome) =>
    settleExperienceTrace(statExperience, {
      success: outcome?.accepted === true,
      errorCode: outcome?.accepted === true
        ? null
        : String(outcome?.reason ?? 'stat_rejected').toUpperCase().slice(0, 64),
    }),
  );
  renderStatQueueProjection();
  $('#statNotice').textContent = `能力配點確認中（${statCommandQueue.length}）`;
  void processStatCommandQueue(intent);
  return completion;
}
let statInputBatch = null, statInputTimer = null;
function flushStatInput() {
  clearTimeout(statInputTimer); statInputTimer = null;
  const batch = statInputBatch; statInputBatch = null;
  if (batch?.scope.isCurrent()) void addStatusPoint(batch.stat, batch.amount);
}
function collectStatPoint(stat) {
  const charId = Number(lastState?.character?.charId ?? lastState?.character?.characterId);
  if (!Number.isSafeInteger(charId)) return;
  clearTimeout(statInputTimer); statInputTimer = null;
  if (statInputBatch && (statInputBatch.stat !== stat || !statInputBatch.scope.isCurrent())) flushStatInput();
  statInputBatch ??= { stat, amount: 0, scope: appCommandScope(charId) };
  statInputBatch.amount = Math.min(100, statInputBatch.amount + 1);
  $('#statNotice').textContent = `準備配點（${statInputBatch.amount}）`;
}
function stopStatHold() {
  statHoldToken += 1;
  clearTimeout(statHoldDelay);
  clearTimeout(statHoldTimer);
  statHoldDelay = statHoldTimer = null;
  if (statHoldButton) {
    statHoldButton.dataset.statHold = 'idle';
    if (
      statHoldPointerId !== null &&
      statHoldButton.hasPointerCapture?.(statHoldPointerId)
    )
      statHoldButton.releasePointerCapture(statHoldPointerId);
  }
  statHoldPointerId = null;
  statHoldButton = null;
  if (statInputBatch) { clearTimeout(statInputTimer); statInputTimer = setTimeout(flushStatInput, 250); }
}
function statHoldInterval(elapsedMs) {
  return Math.max(
    statHoldTiming.minimumIntervalMs,
    statHoldTiming.initialIntervalMs - elapsedMs * statHoldTiming.accelerationPerMs,
  );
}
async function continueStatHold(stat, token) {
  if (token !== statHoldToken) return;
  if (!statInputBatch?.scope.isCurrent()) { stopStatHold(); return; }
  collectStatPoint(stat);
  if (token !== statHoldToken) return;
  statHoldTimer = setTimeout(
    () => continueStatHold(stat, token),
    statHoldInterval(performance.now() - statHoldStartedAt),
  );
}
$('#stats').addEventListener('pointerdown', (event) => {
  const button = event.target.closest('[data-stat]');
  if (!button || button.disabled || (event.button !== undefined && event.button !== 0))
    return;
  event.preventDefault();
  stopStatHold();
  const stat = button.dataset.stat;
  const token = statHoldToken;
  statHoldPointerId = event.pointerId;
  statHoldButton = button;
  button.dataset.statHold = 'active';
  try {
    button.setPointerCapture?.(event.pointerId);
  } catch {}
  collectStatPoint(stat);
  statHoldDelay = setTimeout(() => {
    statHoldStartedAt = performance.now();
    continueStatHold(stat, token);
  }, statHoldTiming.initialDelayMs);
});
for (const type of ['pointerup', 'pointercancel'])
  window.addEventListener(type, (event) => {
    if (statHoldPointerId === null || event.pointerId === statHoldPointerId)
      stopStatHold();
  });
window.addEventListener('blur', stopStatHold);
$('#stats').addEventListener('contextmenu', (event) => {
  if (event.target.closest('[data-stat]')) event.preventDefault();
});
let characterResetInfo = null;
let characterResetFetchedAt = 0;
let characterResetCharId = 0;
let characterResetPending = null;
let characterResetPendingCommandId = null;
let characterResetBusy = false;
let characterResetDialogResolve = null;
let characterResetDialogReturnFocus = null;
function closeCharacterResetDialog(approved = false) {
  const resolve = characterResetDialogResolve;
  if (!resolve) return;
  characterResetDialogResolve = null;
  show($('#characterResetConfirm'), false);
  if (characterResetDialogReturnFocus?.isConnected)
    characterResetDialogReturnFocus.focus({ preventScroll: true });
  characterResetDialogReturnFocus = null;
  resolve(approved);
}
function confirmCharacterReset(type) {
  if (characterResetDialogResolve) return Promise.resolve(false);
  $('#resetConfirmQuestion').textContent = type === 'stat'
    ? '確定要重置能力值嗎？' : '確定要重置技能點嗎？';
  $('#resetConfirmCooldown').textContent = type === 'stat'
    ? '成功後，能力值重置將進入 8 小時冷卻。'
    : '成功後，技能點重置將進入 8 小時冷卻。';
  characterResetDialogReturnFocus = document.activeElement;
  show($('#characterResetConfirm'));
  const result = new Promise((resolve) => { characterResetDialogResolve = resolve; });
  $('#resetConfirmCancel').focus({ preventScroll: true });
  return result;
}
$('#resetConfirmOk').addEventListener('click', () => closeCharacterResetDialog(true));
$('#resetConfirmCancel').addEventListener('click', () => closeCharacterResetDialog(false));
$('#characterResetConfirm').addEventListener('click', (event) => {
  if (event.target === $('#characterResetConfirm')) closeCharacterResetDialog(false);
});
$('#characterResetConfirm').addEventListener('keydown', (event) => {
  if (event.key === 'Escape') {
    event.preventDefault();
    closeCharacterResetDialog(false);
  } else if (event.key === 'Tab') {
    const next = event.shiftKey ? $('#resetConfirmOk') : $('#resetConfirmCancel');
    if (document.activeElement === next) {
      event.preventDefault();
      (event.shiftKey ? $('#resetConfirmCancel') : $('#resetConfirmOk')).focus();
    }
  }
});
function resetRemainingSeconds(type) {
  if (!characterResetInfo) return null;
  const initial = Number(characterResetInfo[type]?.remainingSeconds);
  if (!Number.isFinite(initial)) return null;
  return Math.max(0, initial - Math.floor((performance.now() - characterResetFetchedAt) / 1000));
}
function formatResetRemaining(seconds) {
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  const rest = seconds % 60;
  return [hours, minutes, rest].map((value) => String(value).padStart(2, '0')).join(':');
}
function renderCharacterResetState() {
  for (const [type, buttonId, stateId] of [
    ['stat', 'resetStats', 'statResetState'],
    ['skill', 'resetSkills', 'skillResetState'],
  ]) {
    const remaining = resetRemainingSeconds(type);
    const pending = characterResetPending === type;
    $(`#${stateId}`).textContent = pending
      ? '伺服器確認中'
      : remaining === null ? '狀態讀取中'
        : remaining > 0 ? `冷卻中：${formatResetRemaining(remaining)}`
          : '可立即重置';
    $(`#${buttonId}`).disabled = characterResetBusy || pending || remaining === null || remaining > 0;
  }
}
let characterResetReadSerial = 0;
async function refreshCharacterResetInfo() {
  if (!authenticated || $('#game').classList.contains('hidden')) return;
  const charId = Number(lastState?.character?.charId ?? 0);
  if (!Number.isSafeInteger(charId) || charId <= 0) return;
  const scope = appCommandScope(charId), serial = ++characterResetReadSerial,
    pending = characterResetPendingCommandId;
  const current = () => scope.isCurrent() && serial === characterResetReadSerial &&
    pending === characterResetPendingCommandId && !$('#game').classList.contains('hidden');
  const info = await api('/api/status-reset-info', {...scope, isCurrent: current});
  if (current()) applyCharacterResetInfo(info, charId);
}
function applyCharacterResetInfo(info, charId) {
  if (charId !== Number(lastState?.character?.charId)) return;
  characterResetReadSerial += 1;
  characterResetInfo = info;
  characterResetFetchedAt = performance.now();
  characterResetCharId = charId;
  if (characterResetPending && Number(info[characterResetPending]?.remainingSeconds) > 0)
    characterResetPending = characterResetPendingCommandId = null;
  renderCharacterResetState();
}
// A still-pending reset: its Native result arrives as a pushed `command` row (no status polling, no GET loop).
function settleResetCommand(row) {
  if (!row || row.commandId !== characterResetPendingCommandId ||
      Number(lastState?.character?.charId) !== Number(characterResetCharId)) return;
  if (row.status === 'ABANDONED') {
    if (!globalThis.StateDelta.isNotDelivered(row, {commandId: characterResetPendingCommandId, charId: Number(characterResetCharId)})) return;
    const notice = characterResetPending === 'stat' ? $('#statNotice') : $('#skillNotice');
    notice.textContent = globalThis.StateDelta.COMMAND_OUTCOME_TEXT.ABANDONED;
    characterResetPending = characterResetPendingCommandId = null;
  } else if (row.status === 'REJECTED' || row.status === 'CANCELLED') {
    const notice = characterResetPending === 'stat' ? $('#statNotice') : $('#skillNotice');
    const closed = globalThis.StateDelta.commandOutcome(row) === 'UNKNOWN_CLOSED';
    notice.textContent = closed ? globalThis.StateDelta.COMMAND_OUTCOME_TEXT.UNKNOWN_CLOSED : `重置未完成：${row.reasonCode ? globalThis.ReasonText.text(row.reasonCode, 'base') : '伺服器拒絕'}`;
    characterResetPending = characterResetPendingCommandId = null;
  } else if (row.status === 'CONFIRMED') {
    // Stat/skill values arrive in Native full/delta bodies; the cooldown is re-read once (the server took it from this frame).
    characterResetPending = characterResetPendingCommandId = characterResetInfo = null;
    void refreshCharacterResetInfo().catch(() => {});
  }
  renderCharacterResetState();
}
async function submitCharacterReset(type) {
  if (itemCommandObservers.size >= 24 || characterResetBusy || characterResetPending || characterResetDialogResolve ||
      resetRemainingSeconds(type) !== 0) return;
  const stat = type === 'stat';
  const notice = stat ? $('#statNotice') : $('#skillNotice');
  const supplyRefused = () => supplyTravelRefused() && (notice.textContent = globalThis.SupplyTravelGuard.SUPPLY_TRAVEL_BLOCKED_TEXT, true); // P-ASYNC-1: checked before the confirm dialog and again at send time (supply can start while it is open)
  if (supplyRefused()) return;
  const charId = characterResetCharId, scope = appCommandScope(Number(charId));
  if (!await confirmCharacterReset(type) || !scope.isCurrent() ||
      charId !== characterResetCharId || resetRemainingSeconds(type) !== 0 || supplyRefused()) return;
  const commandId = crypto.randomUUID();
  characterResetReadSerial += 1;
  const current = () => scope.isCurrent() && characterResetPendingCommandId === commandId;
  characterResetBusy = true; characterResetPending = type; characterResetPendingCommandId = commandId;
  renderCharacterResetState();
  notice.textContent = stat ? '正在重置能力值' : '正在重置技能點';
  const waiting = waitAppCommandAcrossPages(late => globalThis.StateDelta.followResult(commandId, {...scope, charId, deadlineMs: late ? null : 120_000, isCurrent: current,
    onDeadline: () => { if (current()) { characterResetBusy = false; notice.textContent = globalThis.StateDelta.COMMAND_OUTCOME_TEXT.CHECKING; renderCharacterResetState(); } }}),
    commandId, Number(charId), {...scope, isCurrent: current});
  void api('/api/character-reset', {
    method: 'POST', command: true, signal: scope.signal, isCurrent: current,
    headers: { 'content-type': 'application/json' }, body: JSON.stringify({type, commandId}),
  }).then(result => {
    if (!current()) return;
    deliverAppCommand(result, commandId, Number(charId));
    if (current() && result.info) applyCharacterResetInfo(result.info, charId);
  }).catch(error => {
    if (!current()) return;
    if (!rejectAppCommand(error, commandId, Number(charId))) {
      characterResetBusy = false; notice.textContent = '結果未定，繼續等候伺服器推送'; renderCharacterResetState();
    }
  });
  try {
    const row = await waiting;
    if (!current() || !row) return;
    settleResetCommand(row);
  } finally {
    if (scope.isCurrent() && (!characterResetPendingCommandId || characterResetPendingCommandId === commandId)) {
      characterResetBusy = false; renderCharacterResetState();
    }
  }
}
$('#resetStats').onclick = () => void submitCharacterReset('stat');
$('#resetSkills').onclick = () => void submitCharacterReset('skill');
setInterval(() => {
  const charId = Number(lastState?.character?.charId ?? 0);
  if (charId !== characterResetCharId) {
    characterResetInfo = null;
    characterResetCharId = charId;
    characterResetPending = null;
    characterResetPendingCommandId = null;
    closeCharacterResetDialog(false);
    renderCharacterResetState();
  }
  // UI-only cooldown repaint; never reads state or command results.
  renderCharacterResetState();
}, 1000);
$('#skillList').onclick = async (event) => {
  const button = event.target.closest('[data-skill-id]');
  if (!button || button.disabled) return;
  const skillId = Number(button.dataset.skillId);
  if (appCommandLaneFull() || [...skillCommandProjections.values()].some(p => p.skillId === skillId)) { $('#skillNotice').textContent = '配點確認中，請稍候'; return; }
  const skillCharId = Number(lastState?.character?.charId),
    scope = appCommandScope(skillCharId), meta = characterCommandMeta('inventory'),
    commandId = meta.commandId ?? crypto.randomUUID(), bus = globalThis.StateDelta.commands,
    projection = { skillId, charId: skillCharId };
  skillCommandProjections.set(commandId, projection);
  button.disabled = true;
  $('#skillNotice').textContent = '技能配點確認中';
  const waiting = globalThis.StateDelta.followResult(commandId, { ...scope, charId: skillCharId, deadlineMs: 15_000,
    until: row => Number(row.charId) === skillCharId && bus.isTerminal(row),
    onDeadline: () => { $('#skillNotice').textContent = globalThis.StateDelta.COMMAND_OUTCOME_TEXT.CHECKING; } });
  void api('/api/skill-point', { method: 'POST', command: true, ...scope, headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ skillId, ...meta, commandId }),
  }).then(posted => {
    if (!scope.isCurrent()) return;
    deliverAppCommand(posted, commandId, skillCharId);
  }).catch(error => {
    if (!scope.isCurrent() || bus.isTerminal(bus.latest(commandId))) return;
    if (!rejectAppCommand(error, commandId, skillCharId))
      $('#skillNotice').textContent = globalThis.StateDelta.COMMAND_OUTCOME_TEXT.CHECKING;
  });
  try {
    let settled = await waiting;
    while (!settled && appCommandPageHidden && scope.isCurrent()) {
      await new Promise(resolve => { const resume = () => { scope.signal.removeEventListener('abort', resume); projection.resume = null; resolve(); }; projection.resume = resume; scope.signal.addEventListener('abort', resume, { once: true }); if (scope.signal.aborted) resume(); });
      if (!scope.isCurrent()) return;
      settled = await globalThis.StateDelta.followResult(commandId, { ...scope, charId: skillCharId, deadlineMs: null, until: row => Number(row.charId) === skillCharId && bus.isTerminal(row) });
    }
    if (!scope.isCurrent() || !settled) return;
    const outcome = bus.outcome(settled);
    if (outcome === 'CONFIRMED') $('#skillNotice').textContent = '伺服器已確認技能配點';
    else if (outcome === 'UNKNOWN_CLOSED') $('#skillNotice').textContent = globalThis.StateDelta.COMMAND_OUTCOME_TEXT.UNKNOWN_CLOSED;
    else {
      $('#skillNotice').textContent = skillRefusalText(settled);
    }
  } finally { if (scope.isCurrent()) { skillCommandProjections.delete(commandId); button.disabled = false; } }
};
$('#firstJobChoices').onclick = (event) => {
  const button = event.target.closest('[data-job-route]');
  if (!button || button.disabled) return;
  void (async () => {
    const job = button.dataset.jobRoute;
    await jobChangeAction(
      { action: 'route', job },
      `正在以${firstJobs[job].transport}前往${firstJobs[job].destination}`,
    );
  })().catch((error) => {
    $('#jobChangeNotice').textContent = error.message;
  });
};
$('#jobTalk').onclick = () =>
  void jobChangeAction(
    { action: 'talk', job: $('#jobTalk').dataset.job },
    '正在開啟轉職 NPC 對話',
  );
$('#jobResume').onclick = () =>
  void jobChangeAction({ action: 'resume' }, '正在恢復原掛機設定');
$('#npcActions').onclick = (event) => {
  const choice = event.target.closest('[data-npc-choice]'),
    action = event.target.closest('[data-npc-action]');
  if (choice)
    void jobChangeAction(
      { action: 'select', choice: Number(choice.dataset.npcChoice) },
      '正在送出 NPC 選項',
      beginExperienceTrace('npc_dialog_action'),
    );
  else if (action)
    void jobChangeAction(
      { action: action.dataset.npcAction },
      '正在更新 NPC 對話',
      beginExperienceTrace('npc_dialog_action'),
    );
};
$('#start').onclick = () => act('start');
// G8L-267: the bottom 角色自主 entry point stays hidden unless this flag is true.
const SHOW_CHARACTER_AUTONOMY_BUTTON = false;
$('#stop').hidden = !SHOW_CHARACTER_AUTONOMY_BUTTON;
$('#stop').onclick = () => act('stop');
// G8L-212: only these two maps zoom, each inside its own window; the page stays locked.
globalThis.MapZoom?.attach({ viewport: $('#minimapZoom'), content: $('#minimap'), label: '小地圖' });
const worldMapZoom = globalThis.MapZoom?.attach({
  viewport: $('#worldMapOverlay .world-map-stage'),
  content: $('#worldMapCanvas'),
  label: '彩虹橋地圖',
  onGesture: () => RainbowWorldMap.cancelPendingTap(),
});
$('#openWorldMap').onclick = () =>
  void openWorldMap().catch((error) => {
    $('#grindTargetSummary').textContent = error.message;
  });
$('#closeWorldMap').onclick = closeWorldMap;
$('#worldMapDetailBackdrop').onclick = () => closeWorldMapDetail();
$('#persistentLifeTimelineToggle')?.addEventListener('click', () => {
  persistentLifeState.timelineOpen = !persistentLifeState.timelineOpen;
  renderPersistentLife();
});
$('#persistentLifeDismiss')?.addEventListener('click', () => void dismissPersistentLife());
$('#worldMapOverlay').addEventListener('click', (event) => {
  if (event.target === $('#worldMapOverlay')) closeWorldMap();
});
addEventListener('keydown', (event) => {
  if (event.key !== 'Escape') return;
  if (!$('#worldMapConfirm').classList.contains('hidden')) {
    const cancel = $('#worldMapConfirmCancel');
    if (!cancel.disabled) cancel.click();
  } else if (!$('#worldMapDetail').classList.contains('hidden')) {
    closeWorldMapDetail();
  } else if (!$('#worldMapOverlay').classList.contains('hidden')) closeWorldMap();
});
addEventListener('pagehide', () => { clearWorldMapTravelBlockTimer(); worldMapTravelLifetime.abort(); worldMapTravelLifetime = new AbortController(); worldMapTravelPresentation?.dispose(); heimdallMedia?.dispose(); });
setInterval(() => {
  if (!$('#game').classList.contains('hidden'))
    $('#duration').textContent = duration(sessionStartedAt, sessionEndedAt, lastState?.derived?.farmUpMs);
  if (nativeLogSyncedAt) renderNativeLogFreshness();
  else if (lastEventAt && performance.now() - lastEventAt > 2000 && currentRunning)
    $('#logLatency').textContent = '等待戰鬥事件';
}, 1000);
setupFoldableWindows();
setupCharacterShowcase();
setupRankings();
setupCardArtPreview();
setupCardMergeDialog();
// G8L-171: a World Tree service page (轉蛋) closes to /?return=world-tree. With a ready character the
// game is entered and the World Tree page opened; anything else stays on the normal entry screen.
const worldTreeReturnRequested = consumeWorldTreeReturnParam();
function consumeWorldTreeReturnParam() {
  const params = new URLSearchParams(location.search);
  if (params.get('return') !== 'world-tree') return false;
  params.delete('return');
  const query = params.toString();
  history.replaceState(history.state, '', location.pathname + (query ? '?' + query : '') + location.hash);
  return true;
}
async function returnToWorldTreePage() {
  if (!gameEntryBootstrap || $('#characterSelectForm').classList.contains('hidden')) return;
  try {
    await enterGame();
  } catch (error) {
    show($('#game'), false);
    show($('#auth'));
    $('#characterSelectError').textContent = entryErrorMessage(error);
    return;
  }
  await import('./world-tree-return.mjs?v=g197-v5');
  document.querySelector('[data-tab="quests"]')?.dispatchEvent(
    new CustomEvent('click', { detail: { preservePendingTeleport: true } }),
  );
}
const initialEntryTrace = beginLatencyInteraction('initial_entry', {
  startedAt: 0,
});
enter(initialEntryTrace).then(
  () => {
    void completeLatencyInteraction(initialEntryTrace, {
      visibleTarget: authenticated ? 'character-select' : 'login',
    });
    if (worldTreeReturnRequested && authenticated) return returnToWorldTreePage();
  },
).catch((error) => {
  setAuthLoading(false);
  // Only network / timeout / 5xx mean "server down"; any other failure keeps its own message.
  const serverDown = error?.code === 'SERVER_UNREACHABLE' || error?.status >= 500 || error?.name === 'TypeError';
  if (serverDown) paintLoginServerStatus(false);
  $('#authError').textContent = serverDown ? LOGIN_DOWN_MESSAGE : (error?.message || LOGIN_DOWN_MESSAGE);
  $('#loginSubmit').disabled = false;
});
function setItemActionNotice(message) {
  $('#itemNotice').textContent = message;
  $('#equipmentItemNotice').textContent = message;
}
async function confirmItemAction(action, trackedIdentity, before, experienceTrace = null, optimisticKey = null, commandId = null) {
  const charId = Number(lastState?.character?.charId), scope = appCommandScope(charId);
  // Only this commandId's Native result settles; the deadline changes feedback, not the outcome.
  const settled = await globalThis.StateDelta.settleItemCommand({
    commandId,
    charId,
    isCurrent: scope.isCurrent, signal: scope.signal,
    onStatus: (status) => {
      if (scope.isCurrent())
        setItemActionNotice(globalThis.StateDelta.COMMAND_OUTCOME_TEXT[status] ?? globalThis.StateDelta.COMMAND_OUTCOME_TEXT.CHECKING);
    },
  });
  // Scope cancellation is not a refusal; the caller only releases its locks.
  if (settled.cancelled || !scope.isCurrent()) return null;
  const refusal = settled.rejected ?? null;
  const confirmed = Boolean(settled.confirmed);
  if (confirmed) {
    markExperienceAuthoritative(experienceTrace);
    if (action === 'use' && Number(before?.itemId) === 601)
      playCombatSound('flyWing', 0, '', 0, 0.72);
    // G8L-211 R3: the projection ends with the result and the bag shows the latest push as it stands; nothing is written back.
    optimisticItemActions.delete(optimisticKey);
    setInventory(lastState?.inventory ?? []);
    setEquipment(lastState?.character, optimisticItemActions.size ? equippedItemEntries() : lastState?.equipment ?? []);
  }
  setItemActionNotice(
    refusal
      ? globalThis.StateDelta.itemRefusalText(refusal)
      : action === 'card'
        ? '伺服器已確認卡片插入裝備'
        : action === 'use'
          ? '伺服器已確認使用道具'
          : action === 'equip'
            ? '伺服器已確認穿上裝備'
            : '伺服器已確認卸下裝備',
  );
  if (action === 'card'
    && inventoryIdentityKey(selectedCardIdentity()) === inventoryIdentityKey(trackedIdentity)) {
    closeCardMergeDialog({restoreFocus: false});
  }
  if (!confirmed && optimisticKey) optimisticItemActions.delete(optimisticKey);
  return confirmed;
}
document.addEventListener('dblclick', async (event) => {
  const item = event.target.closest('.inventory-item, .equip-slot.equipped');
  if (!item) return;
  if (inventoryLoading) return;
  clearTimeout(inventoryItemClickTimer);
  closeCardArtPreview({ restoreFocus: false });
  const blockedReason = item.dataset.blockedReason || '';
  if (blockedReason) {
    setItemActionNotice(blockedReason);
    return;
  }
  const identity = nodeInventoryIdentity(item);
  if (!hasInventoryIdentity(identity)) {
    setItemActionNotice('遊戲伺服器尚未同步此道具');
    return;
  }
  item.classList.add('pending');
  setItemActionNotice('正在送出操作');
  let action = item.dataset.action;
  if (action === 'card') {
    item.classList.remove('pending');
    if (pendingItemCommands.has(inventoryIdentityKey(identity))) {
      setItemActionNotice('此道具操作仍在伺服器確認中');
      return;
    }
    openCardMergeDialog(item);
    setItemActionNotice('請選擇要插入卡片的裝備');
    return;
  }
  const cardIdentity = selectedCardIdentity();
  if (action !== 'card'
    && hasInventoryIdentity(cardIdentity)
    && item.dataset.category === 'equipment')
    action = 'card';
  if (!globalThis.GhostIslandItemActions?.includes(action)) {
    item.classList.remove('pending');
    setItemActionNotice('此道具目前沒有可用操作');
    return;
  }
  const cardIntent = action === 'card' ? $('#cardMergeDialog')?.cardIntent : null;
  const trackedIdentity = cardIntent?.source ?? (action === 'card' ? cardIdentity : identity);
  if (action === 'card' && (!cardIntent || !cardPickerCurrent(cardIntent.frozen))) {
    closeCardMergeDialog({restoreFocus: false});
    item.classList.remove('pending');
    setItemActionNotice('道具資料已更新，請重新選擇卡片');
    return;
  }
  const pendingKey = inventoryIdentityKey(trackedIdentity);
  appCommandScope(Number(lastState?.character?.charId));
  if (pendingItemCommands.has(pendingKey) || appCommandLaneFull()) {
    setItemActionNotice('此道具操作仍在伺服器確認中');
    item.classList.remove('pending');
    return;
  }
  const experience = ['equip', 'unequip', 'use'].includes(action)
    ? beginExperienceTrace(
        action === 'equip'
          ? 'equip_item'
          : action === 'unequip'
            ? 'unequip_item'
            : 'use_item',
      )
    : null;
  markExperienceRequest(experience);
  const before = inventoryItems.find((entry) => inventoryMatchesIdentity(entry, trackedIdentity));
  // W2 fix5 (審查 MAJOR-2): a refused or failed action withdraws only its own projection. Every slot shows the pushed state
  // (lastState.inventory, which may have moved on while it waited) with the other pending actions still projected on top; no
  // click-time snapshot is restored and nothing is read.
  const withdraw = () => {
    optimisticItemActions.delete(pendingKey);
    setInventory(lastState?.inventory ?? []);
    setEquipment(lastState?.character, optimisticItemActions.size ? equippedItemEntries() : lastState?.equipment ?? []);
  };
  pendingItemCommands.add(pendingKey);
  if (action !== 'card') {
    // G8L-201: show the expected result now; withdraw() above drops it on a refusal or failure.
    optimisticItemActions.set(pendingKey, { action, matches: (entry) => inventoryMatchesIdentity(entry, trackedIdentity),
      beforeAmount: Number(before?.amount ?? 0), keepAmount: nonConsumableTravelItemIds.has(Number(before?.itemId)) });
    setInventory(inventoryItems);
    setEquipment(lastState?.character, equippedItemEntries());
    if (experience) experience.visibleAt = performance.now();
  }
  const itemCommand = characterCommandMeta('inventory'), scope = appCommandScope(Number(lastState?.character?.charId));
  const charId = Number(lastState?.character?.charId);
  const observer = {charId, pendingKey, resume: null}; itemCommandObservers.set(itemCommand.commandId, observer);
  let released = false;
  const release = () => {
    if (released) return;
    released = true;
    itemCommandObservers.delete(itemCommand.commandId);
    optimisticItemActions.delete(pendingKey);
    pendingItemCommands.delete(pendingKey);
    item.classList.remove('pending');
  };
  const waiting = confirmItemAction(action, trackedIdentity, before, experience, pendingKey, itemCommand.commandId);
  void api('/api/item-action', {
      method: 'POST', command: true, ...scope,
      headers: { 'content-type': 'application/json' },
      latencyTrace: experience,
      body: JSON.stringify({
        action,
        itemId: cardIntent?.source.itemId,
        binId: trackedIdentity.binId,
        itemKey: trackedIdentity.itemKey,
        inventoryIndex: trackedIdentity.inventoryIndex ?? undefined,
        inventoryGeneration: Number.isInteger(before?.inventoryGeneration)
          ? before.inventoryGeneration
          : undefined,
        targetItemId: cardIntent?.target.itemId,
        targetBinId: cardIntent?.target.binId,
        targetItemKey: cardIntent?.target.itemKey,
        targetInventoryIndex: action === 'card'
          ? (cardIntent?.target.inventoryIndex ?? undefined)
          : undefined,
        targetRefine: cardIntent?.targetSeen.refine,
        targetCardIds: cardIntent?.targetSeen.cardIds,
        targetInventoryGeneration: cardIntent?.targetSeen.inventoryGeneration,
        ...itemCommand,
      }),
    }).then(posted => {
      if (!scope.isCurrent() || globalThis.StateDelta.commands.isTerminal(globalThis.StateDelta.commands.latest(itemCommand.commandId, charId))) return;
      deliverAppCommand(posted, itemCommand.commandId, charId);
    }).catch(error => {
      if (!scope.isCurrent()) return;
      if (!rejectAppCommand(error, itemCommand.commandId, charId)) {
        item.classList.remove('pending');
        setItemActionNotice('結果未定，繼續等候伺服器推送');
      }
    });
  try {
    let confirmed = await waiting;
    while (confirmed === null && appCommandPageHidden && scope.isCurrent()) {
      await new Promise(resolve => {
        const resume = () => { scope.signal.removeEventListener('abort', resume); observer.resume = null; resolve(); };
        observer.resume = resume; scope.signal.addEventListener('abort', resume, {once: true}); if (scope.signal.aborted) resume();
      });
      if (!scope.isCurrent()) return;
      confirmed = await confirmItemAction(action, trackedIdentity, before, experience, pendingKey, itemCommand.commandId);
    }
    if (!scope.isCurrent()) return;
    item.classList.remove('pending');
    // Only a REJECTED / closed result rolls back (null: the character changed meanwhile, nothing to show).
    if (confirmed === false) withdraw();
    // A result unlocks the source at once, not after the trace below; a null result is released by finally.
    if (confirmed !== null) release();
    await settleExperienceTrace(experience, {
      success: confirmed === true,
      errorCode: confirmed === true ? null : 'VISIBLE_NOT_CONFIRMED',
    });
  } catch (error) {
    if (!scope.isCurrent()) return;
    setItemActionNotice('結果未定，繼續等候伺服器推送');
  } finally {
    if (scope.isCurrent()) release();
  }
});
