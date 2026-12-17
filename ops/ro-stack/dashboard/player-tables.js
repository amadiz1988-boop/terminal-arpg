// G8L-211 M1: fixed tables: map names, job names, quality, music and combat sound tables, moved verbatim from app.js (declarations only).
// Classic script loaded right before app.js and listed before it in scripts/lib/player-page-source.mjs; every top-level
// statement (wiring, timers, boot) stays in app.js, so nothing runs in a new order. Functions read app.js state when called.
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
