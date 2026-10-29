// G8L-211 W3：ACT 聲音事件抽取的純函式（產生器 scripts/generate-ro-act-sounds.mjs 與測試共用）。
// 原廠依據（roBrowserLegacy b6ee6af5，下稱 RBL）：
//   每格聲音索引 Loaders/Action.js:144、聲音表 Action.js:48-55、每動作 delay＝float×25 ms Action.js:58-60。
//   動作編號：怪物 IDLE0/WALK1/ATTACK2/HURT3/DIE4 Renderer/Entity/EntityAction.js:222-230；
//   玩家 ATTACK1=5/ATTACK2=10/ATTACK3=11 EntityAction.js:159-174；每動作 8 個方向（action×8+dir）。
export const DIRECTIONS = 8;
export const MONSTER_MOTIONS = Object.freeze({ attack: 2, hurt: 3, die: 4 });
export const BODY_ATTACK_MOTIONS = Object.freeze({ attack1: 5, attack2: 10, attack3: 11 });

// 一個方向的聲音事件：frame＝格號，ms＝frame×每格毫秒（RBL delay），file＝ACT 聲音表原字串（含 'atk'）。
function directionEvents(act, actionIndex) {
  const action = act.actions[actionIndex];
  if (!action) return null;
  // ACT < 2.2 沒有每動作速度：RBL 預設 150 ms（Action.js:80）＝interval 6。
  const frameMs = (action.interval ?? 6) * 25;
  const events = [];
  action.frames.forEach((frame, index) => {
    if (frame.sound < 0) return;
    const file = act.sounds[frame.sound];
    if (file === undefined) throw new Error(`ACT 音效索引 ${frame.sound} 超出聲音表 ${act.sounds.length}`);
    events.push({ frame: index, ms: index * frameMs, file });
  });
  return { frames: action.frames.length, frameMs, events };
}

// 一個動作（8 方向）：events＝方向 0；與方向 0 不同的方向放 dirDiff（鍵為方向編號）。
export function motionEvents(act, motion) {
  const dirs = [];
  for (let dir = 0; dir < DIRECTIONS; dir += 1) dirs.push(directionEvents(act, motion * DIRECTIONS + dir));
  if (dirs.some((value) => value === null)) return null;
  const base = dirs[0];
  const dirDiff = {};
  dirs.forEach((value, dir) => {
    if (dir > 0 && JSON.stringify(value) !== JSON.stringify(base)) dirDiff[dir] = value;
  });
  return { ...base, ...(Object.keys(dirDiff).length ? { dirDiff } : {}) };
}

export function motionsOf(act, table) {
  const result = {};
  for (const [name, motion] of Object.entries(table)) result[name] = motionEvents(act, motion);
  return result;
}

// R23 人聲普查：ACT 聲音名看起來是人聲（damage_*／die_*／*_male／*_female，排除 player_* 打擊音）。
export const isVoiceSound = (name) => !/^player_/.test(name)
  && (/^(damage|die)_/.test(name) || /_(male|female)(\.wav)?$/.test(name));

// 普查分類（依客戶端路徑 data\sprite\<第一層>\...）：目的是證明 'atk' 佔位與揮擊檔名各出現在哪一類 ACT。
export function actCategory(path) {
  const parts = path.split('\\');
  if (parts[1] !== 'sprite') return 'other';
  const top = parts[2];
  if (top === '인간족') return parts[3] === '몸통' ? 'body' : 'job-dir';
  return { 로브: 'robe', 아이템: 'item', 방패: 'shield', 몬스터: 'monster', npc: 'npc', homun: 'homun', 이팩트: 'effect' }[top] ?? 'other';
}

// RBL 表（逐字取檔名；來源行號見 WAV_TABLES.source）。
export const WAV_TABLES = Object.freeze({
  R6: {
    source: 'RBL src/DB/Items/WeaponSoundTable.js:15-46',
    files: ['attack_fist.wav', 'attack_short_sword.wav', 'attack_short_sword_.wav', 'attack_sword.wav',
      'attack_twohand_sword.wav', 'attack_spear.wav', 'attack_axe.wav', 'attack_mace.wav', 'attack_rod.wav',
      'attack_bow1.wav', 'attack_bow2.wav', 'attack_whip.wav', 'attack_book.wav', 'attack_katar.wav'],
  },
  R9: {
    source: 'RBL src/DB/Items/WeaponHitSoundTable.js:15-46',
    files: ['_hit_fist1.wav', '_hit_fist2.wav', '_hit_fist3.wav', '_hit_fist4.wav', '_hit_sword.wav',
      '_hit_spear.wav', '_hit_axe.wav', '_hit_mace.wav', '_hit_rod.wav', '_hit_arrow.wav', '_HIT_FIST2.wav'],
    // 槍類打擊音：RBL 檔內是 CP949 位元組（:32-36），解碼後為韓文檔名。
    cp949Hex: ['b1c7c3d1', 'b6f3c0ccc7c3', 'b0b3c6b2b8b5c7d1b9df', 'bca6b0c7', 'b1d7b7b9b3d7c0ccb5e5b7b1c3c4'],
  },
  R8: {
    source: 'RBL src/DB/Jobs/JobHitSoundTable.js:15-183（全表只用三個檔名）',
    files: ['player_clothes.wav', 'player_metal.wav', 'player_wooden_male.wav'],
  },
  R10: {
    source: 'RBL src/Renderer/Effects/Damage.js:29,617-619（EndureSound）',
    files: ['player_metal.wav'],
  },
});

export function wavNames() {
  const rows = [];
  for (const [table, def] of Object.entries(WAV_TABLES)) {
    for (const file of def.files) rows.push({ table, file });
    for (const hex of def.cp949Hex ?? []) {
      const stem = new TextDecoder('euc-kr').decode(Buffer.from(hex, 'hex'));
      rows.push({ table, file: `_hit_${stem}.wav` });
    }
  }
  return rows;
}

// ── r2：RBL 每個被畫的圖層都播 ACT 格上的 sound（EntityRender.js:778-780 → EntitySound.play）──
// 圖層分類（客戶端路徑）：body／head＝인간족\몸통／머리통，weapon＝인간족\<職業>\（含武器與劍光 trail），
// shield＝방패，robe＝로브，accessory＝악세사리（頭飾）。
export const LAYER_CATEGORIES = Object.freeze(['body', 'head', 'weapon', 'shield', 'robe', 'accessory']);
export function layerCategory(path) {
  const parts = path.split('\\');
  if (parts[1] !== 'sprite') return null;
  if (parts[2] === '인간족') return parts[3] === '몸통' ? 'body' : parts[3] === '머리통' ? 'head' : 'weapon';
  return { 방패: 'shield', 로브: 'robe', 악세사리: 'accessory' }[parts[2]] ?? null;
}

// 一個 ACT 的全部聲音事件，依 (每格毫秒, 事件) 相同的動作索引分組。action＝動作索引（＝motion×8＋方向，EntityRender.js:752）。
// 聲音索引超出聲音表時 RBL 取到 undefined 不會播；這裡視為資料錯誤直接丟出，不靜默吞掉。
export function groupedActionEvents(act) {
  const byKey = new Map();
  act.actions.forEach((action, actionIndex) => {
    const events = [];
    action.frames.forEach((frame, index) => {
      if (frame.sound < 0) return;
      const file = act.sounds[frame.sound];
      if (file === undefined) throw new Error(`ACT 音效索引 ${frame.sound} 超出聲音表 ${act.sounds.length}`);
      events.push([index, file]);
    });
    if (!events.length) return;
    const frameMs = (action.interval ?? 6) * 25;
    const key = JSON.stringify([frameMs, action.frames.length, events]);
    if (!byKey.has(key)) byKey.set(key, { actions: [], frameMs, frames: action.frames.length, events });
    byKey.get(key).actions.push(actionIndex);
  });
  return [...byKey.values()].sort((a, b) => a.actions[0] - b.actions[0]);
}
