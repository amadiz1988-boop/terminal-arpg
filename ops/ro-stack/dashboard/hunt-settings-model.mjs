// Hunt Settings V3: player-facing combat/supply settings over the canonical
// character config. Pure and browser-safe. Only executor-admitted paths are
// written; rAthena/PA remain the execution authority.
import { ACOLYTE_BACKUP_IDS, MAGE_BACKUP_IDS, AVOID_MOB_LIMIT, HUNT_SAFETY_BUFF_ITEMS, clone, defaultConfigRow, getConfigPath, resolveHuntSafety } from './config-schema.mjs';

export const HEAL_POTIONS = Object.freeze([
  Object.freeze({ id: 501, name: '紅色藥水', icon: 'Red_Potion' }),
  Object.freeze({ id: 502, name: '橙色藥水', icon: 'Orange_Potion' }),
  Object.freeze({ id: 503, name: '黃色藥水', icon: 'Yellow_Potion' }),
  Object.freeze({ id: 504, name: '白色藥水', icon: 'White_Potion' }),
]);
export const HEAL_IDS = Object.freeze(HEAL_POTIONS.map((item) => item.id));
export const BUFF_POTIONS = Object.freeze([
  Object.freeze({ id: 645, name: '集中藥水', icon: 'Center_Potion' }),
  Object.freeze({ id: 656, name: '覺醒藥水', icon: 'Awakening_Potion' }),
  Object.freeze({ id: 657, name: '狂暴藥水', icon: 'Berserk_Potion' }),
]);
// G8L-211 the three endless potions (Native potion.hpp). Native pushes `potion` once they are switched on: {price: [brave, red, blue],
// until: [brave, blue] in epoch seconds, red: % left in the bottle, blue: % of the natural SP recovery with this character's INT}; null or absent = the old potions and their settings.
export const POTIONS = Object.freeze([
  Object.freeze({ key: 'brave', id: 60201, name: '勇敢藥水', effect: '移動、施法、攻擊都快 20%' }),
  Object.freeze({ key: 'red', id: 60202, name: '紅色藥水', effect: '血低於設定就喝・一口補一成以上' }),
  Object.freeze({ key: 'blue', id: 60203, name: '藍色藥水', effect: '魔力恢復變快，智力越高越快（2～3 倍）' }),
]);
const money = (value) => Number(value).toLocaleString('en-US');
// What the page says of them: a line under each, the summary, the note, and whether the red bottle shows what is left.
export function potionCopy(potion, on, zeny, now = Date.now() / 1000) {
  const price = Object.fromEntries(POTIONS.map(({ key }, i) => [key, Number(potion?.price?.[i]) || 0]));
  const until = { brave: Number(potion?.until?.[0]) || 0, blue: Number(potion?.until?.[1]) || 0 };
  const left = Math.max(0, Math.min(100, Number(potion?.red) || 0)), free = POTIONS.every(({ key }) => price[key] === 0);
  const short = (key) => zeny < price[key]; // NaN (not known yet) is never short
  const works = (key) => key === 'red' ? left > 0 : until[key] > now;
  const line = (key) => {
    if (free) return key === 'red' ? '免費・喝不完' : '免費';
    if (on[key] && short(key) && !works(key)) return '已停・差 ' + money(price[key] - zeny) + ' Zeny';
    if (key === 'red') return '一瓶 ' + money(price.red) + ' Zeny';
    if (on[key] && short(key)) return '還有 ' + Math.max(1, Math.ceil((until[key] - now) / 60)) + ' 分鐘';
    return '每 30 分鐘 ' + money(price[key]) + ' Zeny・每小時 ' + money(price[key] * 2);
  };
  const used = POTIONS.filter(({ key }) => on[key]), timed = used.filter(({ key }) => key !== 'red');
  const summary = !used.length ? '藥水都關著' : free ? (used.length === 3 ? '三瓶都開著' : '開著 ' + used.length + ' 瓶') + '・66 級以下<b>免費</b>'
    : used.some(({ key }) => short(key) && !works(key)) ? '<b>Zeny 不夠</b>・藥水先停，掛機繼續'
    : [timed.length ? timed.map(({ name }) => name.slice(0, 2)).join('、') + '每小時 <b>' + money(timed.reduce((sum, { key }) => sum + price[key] * 2, 0)) + '</b> Zeny' : '',
      on.red ? '紅色喝多少算多少' : ''].filter(Boolean).join('・');
  const blue = Number(potion?.blue) || 0; // absent from a Native before it follows INT
  return { blueEffect: blue ? '魔力恢復變 ' + blue / 100 + ' 倍，智力越高越快' : POTIONS[2].effect,
    lines: Object.fromEntries(POTIONS.map(({ key }) => [key, line(key)])), summary, left, showLeft: !free,
    note: free ? '67 級起才開始收費，等級越高越貴。' : '錢不夠時藥水先停，掛機不會停；有錢就自動續上。' };
}
export const DEATH_GUARD_WINDOWS = Object.freeze([5, 10, 30]);
export const ATTACK_STYLES = Object.freeze([
  ['MELEE_DAMAGE', '只用普攻'], ['HYBRID_DAMAGE', '普攻＋技能'], ['SKILL_CAST', '只用技能'],
]);
export const KEEP_ALL = 30000;
export { AVOID_MOB_LIMIT };
export const SLOT_TRIGGER_OFF = 1000;
export const LIMITS = Object.freeze({
  potionHp: [10, 90, 5], potionBelow: [0, 100, 5], weight: [40, 88, 1], slots: [50, 100, 5],
  buy: [0, 500, 10], skillSp: [10, 30, 50, 70, 80], skillMobs: [1, 3, 5, 8], recoveryHp: [40, 60, 80],
  butterflyHp: [5, 50, 5], mobCount: [2, 8, 1], deathCount: [2, 5, 1],
});
// Archer and Gunslinger families need equipped ammunition to hunt.
const AMMO_CLASSES = new Map([
  ...[3, 11, 19, 20, 4004, 4012, 4020, 4021, 4026, 4044, 4045, 4046].map((id) => [id, { itemId: 1750, name: '箭矢' }]),
  ...[24, 4215].map((id) => [id, { itemId: 13200, name: '子彈' }]),
]);
export const ammoForClass = (classId) => AMMO_CLASSES.get(Number(classId)) ?? null;

// The attack skills the hunt menu offers (skill-trees.json automationMode; Native admits the same).
export const ATTACK_MODES = Object.freeze(['attack', 'attackSelf', 'attackGround']);

// One classification for the picker and the departure plan. Keep passive
// metadata for display. 8 and 45 are reserved, not activated here.
const reserved = new Set([29, 33, 34, 60, 66, 75, 111, 155, 258, 8, 45]);
const targets = new Map([['attack', 'Attack'], ['attackSelf', 'Self'], ['attackGround', 'Ground']]);

const enemyStatus = new Set([6, 78]);

// Native-admitted Ground identities, shared with the skill tree generator.
export const HUNT_GROUND_IDENTITIES = Object.freeze([
  [484, "HW_GRAVITATION", 5, "Magic"],
  [2008, "RK_DRAGONBREATH", 10, "Weapon"],
  [2203, "WL_FROSTMISTY", 5, "Magic"],
  [2213, "WL_COMET", 5, "Magic"],
  [2260, "NC_COLDSLOWER", 3, "Weapon"],
  [2418, "WM_SEVERE_RAINSTORM", 5, ""],
  [2426, "WM_GREAT_ECHO", 5, "Weapon"],
  [2446, "SO_EARTHGRAVE", 5, "Magic"],
  [2447, "SO_DIAMONDDUST", 5, "Magic"],
  [2449, "SO_PSYCHIC_WAVE", 5, "Magic"],
  [2450, "SO_CLOUD_KILL", 5, "Magic"],
  [2483, "GN_CRAZYWEED", 10, "Weapon"],
  [2485, "GN_DEMONIC_FIRE", 5, "Magic"],
  [2518, "SR_RIDEINLIGHTNING", 5, "Weapon"],
  [3008, "KO_MUCHANAGE", 10, "Misc"],
  [5004, "RK_DRAGONBREATH_WATER", 10, "Weapon"],
  [5006, "NC_MAGMA_ERUPTION", 5, "Weapon"],
  [5028, "SU_CN_METEOR", 5, "Magic"],
  [5217, "AG_MYSTERY_ILLUSION", 5, "Magic"],
  [5221, "AG_STRANTUM_TREMOR", 5, "Magic"],
  [5227, "AG_TORNADO_STORM", 5, "Magic"],
  [5229, "AG_FLORAL_FLARE_ROAD", 5, "Magic"],
  [5230, "AG_ASTRAL_STRIKE", 10, "Magic"],
  [5267, "IG_CROSS_RAIN", 10, "Magic"],
  [5279, "CD_PNEUMATICUS_PROCELLA", 10, "Magic"],
  [5319, "ABC_ABYSS_STRIKE", 10, "Magic"],
  [5321, "ABC_ABYSS_SQUARE", 5, "Magic"],
  [5369, "EM_DIAMOND_STORM", 5, "Magic"],
  [5370, "EM_LIGHTNING_LAND", 5, "Magic"],
  [5371, "EM_VENOM_SWAMP", 5, "Magic"],
  [5372, "EM_CONFLAGRATION", 5, "Magic"],
  [5373, "EM_TERRA_DRIVE", 5, "Magic"],
  [5409, "NW_WILD_FIRE", 5, "Weapon"],
  [5410, "NW_BASIC_GRENADE", 5, "Weapon"],
  [5411, "NW_HASTY_FIRE_IN_THE_HOLE", 5, "Weapon"],
  [5412, "NW_GRENADES_DROPPING", 5, "Weapon"],
  [5415, "NW_MISSION_BOMBARD", 10, "Weapon"],
  [5429, "SOA_TALISMAN_OF_BLACK_TORTOISE", 5, "Magic"],
  [5445, "SH_HYUN_ROKS_BREEZE", 7, "Magic"],
  [5455, "HN_METEOR_STORM_BUSTER", 10, "Magic"],
  [5457, "HN_JACK_FROST_NOVA", 10, "Magic"],
  [5476, "SS_TOKEDASU", 5, "Magic"],
  [5480, "SS_KAGEGARI", 10, "Weapon"],
  [5483, "SS_FUUMASHOUAKU", 10, "Weapon"],
  [5485, "SS_KUNAIWAIKYOKU", 10, "Weapon"],
  [5489, "SS_REIKETSUHOU", 10, "Magic"],
  [5501, "NW_MIDNIGHT_FALLEN", 5, "Weapon"],
]);
const groundIdentity = new Map(HUNT_GROUND_IDENTITIES.map(([id, ...metadata]) => [id, metadata]));

function legacyGroundAttacks(tree, current) {
  if (!Array.isArray(tree?.huntGround)) return [];
  const rows = new Map(), duplicates = new Set();
  for (const row of tree.huntGround) {
    const identity = groundIdentity.get(row?.id);
    if (!identity || current.has(row.id)) continue;
    if (rows.has(row.id)) duplicates.add(row.id);
    rows.set(row.id, row);
  }
  return [...rows.values()].filter(row => {
    const [handle, maxLevel, type] = groundIdentity.get(row.id);
    return !duplicates.has(row.id) && !row.excluded &&
      row.handle === handle && row.maxLevel === maxLevel && row.type === type &&
      row.targetType === 'Ground' && row.automationMode === 'attackGround';
  });
}

export function buildHuntSkillCatalog(tree) {
  const all = new Map(), attacks = new Map(), conflicts = new Set();
  for (const job of Object.values(tree?.jobs ?? {})) {
    for (const source of job.skills ?? []) {
      const id = Number(source.id);
      if (!Number.isInteger(id) || id < 1 || id > 65535) continue;
      const skill = {...source, id};
      if (skill.excluded ||
          (targets.has(skill.automationMode) && targets.get(skill.automationMode) !== skill.targetType))
        skill.automationMode = null;
      const prev = all.get(id);
      if (prev && ['handle', 'targetType', 'automationMode', 'maxLevel'].some(key => prev[key] !== skill[key]))
        conflicts.add(id);
      all.set(id, skill);
    }
  }
  // These rows are emitted by build-ro-skill-trees.mjs from the pinned Renewal DB.
  const generated = tree?.huntAttacks ?? [];
  const current = new Set(generated.map(row => row.id));
  for (const source of [...generated, ...legacyGroundAttacks(tree, current)]) {
    const {id, handle, maxLevel, automationMode: mode} = source;
    if (reserved.has(id)) continue;
    const skill = all.get(id), targetType = targets.get(mode);
    if (!Number.isInteger(id) || id < 1 || id > 65535 || !targetType ||
        !Number.isInteger(maxLevel) || maxLevel < 1 || maxLevel > 100 ||
        typeof handle !== 'string' || !handle || source.targetType !== targetType ||
        (skill && (skill.excluded || skill.handle !== handle ||
          skill.maxLevel !== maxLevel || skill.targetType !== targetType ||
          (skill.automationMode && skill.automationMode !== mode)))) {
      conflicts.add(id);
      continue;
    }
    all.set(id, {...source, ...skill, automationMode: mode});
  }
  for (const [id, skill] of all) {
    if (conflicts.has(id)) skill.automationMode = null;
    if (!reserved.has(id) && targets.has(skill.automationMode)) attacks.set(id, skill);
  }
  return {all, attacks, conflicts};
}

export function learnedAttacks(catalog, learned) {
  const rows = new Map();
  for (const {id, level} of learned ?? []) {
    const skill = catalog.attacks.get(Number(id));
    if (!skill || !Number.isInteger(Number(level)) || Number(level) < 1) continue;
    const cap = Math.min(Number(level), Number(skill.maxLevel));
    if (Number.isInteger(cap) && cap > 0) rows.set(skill.id, {...skill, learned: cap});
  }
  return [...rows.values()];
}

// Single-target magic that a mage casts all the time; every other attack magic is a big one.
const SMALL_MAGIC = new Set(['MG_NAPALMBEAT', 'MG_SOULSTRIKE', 'MG_COLDBOLT', 'MG_FROSTDIVER', 'MG_FIREBOLT', 'MG_LIGHTNINGBOLT', 'AL_HOLYLIGHT']);
const MAGE_CLASSES = new Set([2, 9, 16, 4003, 4010, 4017, 4025, 4032, 4039]);
// A newly picked skill: big magic waits for a crowd (when it hits an area) and half the SP, and goes above the small ones, so
// the small ones fill in while its conditions are not met. A mage without skills so far starts on skills only.
const ACOLYTE_CLASSES = new Set([4, 8, 15, 4005, 4009, 4016, 4027, 4031, 4038]);
export function backupChoices(classId, learned) {
  const ids = MAGE_CLASSES.has(Number(classId)) ? MAGE_BACKUP_IDS :
    ACOLYTE_CLASSES.has(Number(classId)) ? ACOLYTE_BACKUP_IDS : [];
  return learned.filter(skill => skill.learned > 0 && ids.includes(Number(skill.id)));
}

export function setBackupSkill(combat, id) {
  combat.backupId = Number(id);
  if (!combat.backupId) return;
  combat.attackSkills = combat.attackSkills.filter(row => row.skillId !== combat.backupId);
  if (combat.style === 'MELEE_DAMAGE') combat.style = 'HYBRID_DAMAGE';
}

export function addAttackSkill(combat, skill, level, classId) {
  if (combat.attackSkills.length >= 8 || combat.attackSkills.some(row => row.skillId === Number(skill.id))) return;
  if (enemyStatus.has(Number(skill.id))) {
    combat.attackSkills.push({skillId: Number(skill.id), level, enabled: false, sp: 30, mobs: 1});
    return;
  }
  const fromBackup = combat.backupId === Number(skill.id);
  if (fromBackup) combat.backupId = 0;
  const magic = skill.type === 'Magic', small = SMALL_MAGIC.has(skill.handle), big = magic && !small;
  const row = { skillId: Number(skill.id), level: Number(level) || 1, enabled: true, sp: big ? 50 : magic ? 10 : 30, mobs: big && skill.area ? 5 : 1 };
  const at = big && !fromBackup ? combat.attackSkills.findIndex((entry) => entry.sp < 50) : -1;
  if (MAGE_CLASSES.has(Number(classId)) && !combat.attackSkills.length && combat.style === 'MELEE_DAMAGE') combat.style = 'SKILL_CAST';
  combat.attackSkills.splice(at < 0 ? combat.attackSkills.length : at, 0, row);
}

export function defaultHuntView() {
  return {
    combat: { style: 'MELEE_DAMAGE', potionHp: 50, potionOrder: 'cheap', flySearch: true,
      attackSkills: [], backupId: 0, recoverySkills: [],
      butterfly: { on: true, hp: 20 }, flyMob: { on: true, count: 3 }, mvpAvoid: true, avoid: [], priority: [],
      deathGuard: { on: true, count: 3, window: 10 }, buffs: { 645: false, 656: false, 657: false }, potions: { brave: true, red: true, blue: true } },
    supply: { potionBelow: 10, weight: 80,
      buy: { 501: 100, 502: 0, 503: 0, 504: 0, 645: 0, 656: 0, 657: 0 },
      storeLoot: true, keepExtra: [], slotOn: true, slots: 95 },
  };
}

const percent = (text, operator) => {
  const match = new RegExp('^\\' + operator + '\\s*(\\d{1,3})%$').exec(String(text ?? '').trim());
  return match ? Number(match[1]) : null;
};
const clamp = (value, [min, max]) => Math.min(max, Math.max(min, Math.round(Number(value))));
const nearest = (value, options) => options.reduce((best, option) =>
  Math.abs(option - value) < Math.abs(best - value) ? option : best, options[0]);
const managedKeep = (row) => row && String(row.item) !== 'all' && Number(row.keepAmount) === KEEP_ALL &&
  row.storage === false && row.sell === false;

export function viewFromConfig(config, { huntBackup = true } = {}) {
  const view = defaultHuntView();
  const combat = config?.combat ?? {};
  const supply = config?.supply ?? {};
  if (huntBackup) view.combat.backupId = combat.skills?.backupId ?? 0;
  if (ATTACK_STYLES.some(([key]) => key === combat.profile)) view.combat.style = combat.profile;
  const potions = (combat.itemUse ?? []).filter((row) => row?.disabled !== true && HEAL_IDS.includes(Number(row.item)));
  const hp = percent(potions[0]?.conditions?.hp, '<');
  if (hp !== null) view.combat.potionHp = clamp(hp, LIMITS.potionHp);
  if (Number(potions[0]?.item) === 504) view.combat.potionOrder = 'strong';
  view.combat.flySearch = combat.travel?.flyWing?.enabled !== false;
  const safety = resolveHuntSafety(config);
  view.combat.butterfly = { on: safety.butterflyBelowPercent > 0,
    hp: safety.butterflyBelowPercent > 0 ? safety.butterflyBelowPercent : 20 };
  view.combat.flyMob = { on: safety.mobbedEscapeCount > 0,
    count: safety.mobbedEscapeCount > 0 ? safety.mobbedEscapeCount : 3 };
  view.combat.mvpAvoid = safety.mvpAvoid > 0;
  view.combat.avoid = [...(safety.avoidMobIds ?? [])];
  view.combat.priority = [...(safety.priorityMobIds ?? [])];
  view.combat.deathGuard = safety.deathGuard
    ? { on: true, count: safety.deathGuard.count, window: safety.deathGuard.windowMinutes }
    : { on: false, count: 3, window: 10 };
  view.combat.buffs = Object.fromEntries(HUNT_SAFETY_BUFF_ITEMS.map((id) => [id, safety.buffItems.includes(id)]));
  view.combat.attackSkills = (combat.skills?.attackSlots ?? []).filter((row) => /^\d+$/.test(String(row?.skill ?? '')))
    .map((row) => ({ skillId: Number(row.skill), level: Number(row.level) || 1, enabled: row.disabled !== true,
      sp: nearest(percent(row.conditions?.sp, '>') ?? 30, LIMITS.skillSp),
      mobs: nearest(Number(/^>=\s*(\d+)$/.exec(row.conditions?.monstersCount ?? '')?.[1] ?? 1), LIMITS.skillMobs) }));
  if (view.combat.attackSkills.some(row => row.skillId === view.combat.backupId)) view.combat.backupId = 0;
  view.combat.recoverySkills = (combat.skills?.selfSkills ?? []).filter((row) => /^\d+$/.test(String(row?.skill ?? '')))
    .map((row) => ({ skillId: Number(row.skill), level: Number(row.level) || 1, enabled: row.disabled !== true,
      hp: nearest(percent(row.conditions?.hp, '<') ?? 60, LIMITS.recoveryHp) }));
  if (Number.isInteger(supply.weightTriggerPercent)) view.supply.weight = clamp(supply.weightTriggerPercent, LIMITS.weight);
  const slots = Number(supply.inventorySlotTrigger);
  view.supply.slotOn = Number.isInteger(slots) && slots < SLOT_TRIGGER_OFF;
  if (view.supply.slotOn) view.supply.slots = clamp(slots, LIMITS.slots);
  const buyRows = (supply.services?.buy?.rules ?? []).filter((row) => row?.disabled !== true);
  for (const id of [...HEAL_IDS, ...HUNT_SAFETY_BUFF_ITEMS]) {
    const row = buyRows.find((entry) => Number(entry.item) === id);
    view.supply.buy[id] = row ? clamp(row.maxAmount, LIMITS.buy) : 0;
  }
  // Without a choice of its own (Native persistent_potion_from_old_rules reads old rules the same way): all on, red off for who listed HP potions and bought none.
  const healRows = (supply.services?.buy?.rules ?? []).filter((row) => HEAL_IDS.includes(Number(row?.item))), weights = supply.potionWeights?.rules;
  const bought = (row) => row.disabled !== true && Number(row.maxAmount) > 0 && (!weights || weights.some((w) => w.itemId === Number(row.item) && w.weightPercent > 0));
  const { brave, red, blue } = safety.potions ?? { brave: true, blue: true, red: !healRows.length || healRows.some(bought) };
  view.combat.potions = { brave, red, blue };
  const minimums = buyRows.filter((row) => HEAL_IDS.includes(Number(row.item)) && Number(row.maxAmount) > 0)
    .map((row) => Number(row.minAmount)).filter(Number.isFinite);
  if (minimums.length) view.supply.potionBelow = clamp(Math.max(...minimums), LIMITS.potionBelow);
  const rules = supply.itemRules ?? [];
  const all = rules.find((row) => String(row.item) === 'all');
  view.supply.storeLoot = supply.services?.storage?.enabled !== false && all?.storage !== false;
  view.supply.keepExtra = rules.filter((row) => managedKeep(row) && !HEAL_IDS.includes(Number(row.item)) &&
    !HUNT_SAFETY_BUFF_ITEMS.includes(Number(row.item)))
    .map((row) => Number(row.item)).filter(Number.isSafeInteger);
  return view;
}

function upsertRows(rows, kind, keyOf, entries, write) {
  const remaining = [...rows];
  return entries.map((entry) => {
    const index = remaining.findIndex((row) => keyOf(row) === entry.key);
    const row = index >= 0 ? clone(remaining.splice(index, 1)[0]) : defaultConfigRow(kind);
    write(row, entry);
    return row;
  });
}

// Returns { config, notices }. The caller still runs the canonical validator
// and the server still applies configWriteAdmission before persisting.
// huntSafety: the server attests the matching Native; off leaves those paths as stored.
// potions: Native has the endless potions switched on; the settings of the old ones stay as stored (and work again when it is switched off).
export function applyViewToConfig(config, view, { huntSafety = false, potions = false, huntBackup = true } = {}) {
  const next = clone(config);
  const notices = [];
  const combat = next.combat;
  const supply = next.supply;
  const attackSkills = (view.combat.attackSkills ?? []).slice(0, 8);
  const backupId = huntBackup ? view.combat.backupId ?? 0 : 0;
  if (huntBackup && (combat.skills.backupId ?? 0) !== backupId) combat.skills.backupId = backupId;
  const hasSkill = attackSkills.some((row) => row.enabled) || backupId > 0;
  let style = ATTACK_STYLES.some(([key]) => key === view.combat.style) ? view.combat.style : 'MELEE_DAMAGE';
  if (style !== 'MELEE_DAMAGE' && !hasSkill) { style = 'MELEE_DAMAGE'; notices.push('NO_ATTACK_SKILL_FALLBACK_MELEE'); }
  combat.profile = style;
  combat.attack.useWeapon = style !== 'SKILL_CAST';
  combat.travel.flyWing.enabled = view.combat.flySearch === true;
  const hp = clamp(view.combat.potionHp, LIMITS.potionHp);
  const order = view.combat.potionOrder === 'strong' ? [...HEAL_IDS].reverse() : HEAL_IDS;
  combat.itemUse = [
    ...upsertRows(combat.itemUse ?? [], 'itemUse', (row) => Number(row.item), order.map((id) => ({ key: id })),
      (row, { key }) => { row.item = String(key); row.disabled = false; row.conditions.hp = '<' + hp + '%'; }),
  ];
  combat.skills.attackSlots = upsertRows(combat.skills.attackSlots ?? [], 'attackSkill', (row) => Number(row.skill),
    attackSkills.map((row) => ({ ...row, key: Number(row.skillId) })), (row, entry) => {
      row.skill = String(entry.key); row.level = Math.max(1, Math.trunc(entry.level));
      row.disabled = entry.enabled !== true; row.conditions.sp = '>' + nearest(entry.sp, LIMITS.skillSp) + '%';
      const mobs = nearest(entry.mobs ?? 1, LIMITS.skillMobs);
      if (mobs > 1) row.conditions.monstersCount = '>= ' + mobs; else delete row.conditions.monstersCount;
    });
  combat.skills.selfSkills = upsertRows(combat.skills.selfSkills ?? [], 'selfSkill', (row) => Number(row.skill),
    (view.combat.recoverySkills ?? []).slice(0, 8).map((row) => ({ ...row, key: Number(row.skillId) })), (row, entry) => {
      row.skill = String(entry.key); row.level = Math.max(1, Math.trunc(entry.level));
      row.disabled = entry.enabled !== true; row.conditions.hp = '<' + nearest(entry.hp, LIMITS.recoveryHp) + '%';
    });

  supply.services.buy.enabled = true;
  supply.services.storage.enabled = view.supply.storeLoot === true;
  supply.services.sell.enabled = false; // Product rule: supply stores, players sell manually.
  supply.weightTriggerPercent = clamp(view.supply.weight, LIMITS.weight);
  supply.inventorySlotTrigger = view.supply.slotOn ? clamp(view.supply.slots, LIMITS.slots) : SLOT_TRIGGER_OFF;
  const below = clamp(view.supply.potionBelow, LIMITS.potionBelow);
  const buyTargets = HEAL_IDS.map((id) => ({ key: id, max: clamp(view.supply.buy?.[id] ?? 0, LIMITS.buy) }))
    .filter((entry) => entry.max > 0);
  const managedBuy = huntSafety ? [...HEAL_IDS, ...HUNT_SAFETY_BUFF_ITEMS] : HEAL_IDS;
  const buffTargets = huntSafety ? HUNT_SAFETY_BUFF_ITEMS.map((id) => ({ key: id, max: clamp(view.supply.buy?.[id] ?? 0, LIMITS.buy) }))
    .filter((entry) => entry.max > 0) : [];
  const others = (supply.services.buy.rules ?? []).filter((row) => !managedBuy.includes(Number(row.item)));
  supply.services.buy.rules = [
    ...upsertRows(supply.services.buy.rules ?? [], 'buy', (row) => Number(row.item), buyTargets, (row, entry) => {
      row.item = String(entry.key); row.disabled = false; row.maxAmount = entry.max; row.minAmount = Math.min(below, entry.max);
    }),
    // Buff potions never start Supply; they only top up while already in town.
    ...upsertRows(supply.services.buy.rules ?? [], 'buy', (row) => Number(row.item), buffTargets, (row, entry) => {
      row.item = String(entry.key); row.disabled = false; row.maxAmount = entry.max; row.minAmount = 0;
    }),
    ...others,
  ];
  if (huntSafety) {
    const c = view.combat;
    combat.huntSafety = {
      butterflyBelowPercent: c.butterfly?.on ? clamp(c.butterfly.hp, LIMITS.butterflyHp) : 0,
      mobbedEscapeCount: c.flyMob?.on ? clamp(c.flyMob.count, LIMITS.mobCount) : 0,
      mvpAvoid: c.mvpAvoid ? 2 : 0,
      deathGuard: c.deathGuard?.on ? { count: clamp(c.deathGuard.count, LIMITS.deathCount),
        windowMinutes: nearest(c.deathGuard.window, DEATH_GUARD_WINDOWS) } : null,
      buffItems: HUNT_SAFETY_BUFF_ITEMS.filter((id) => c.buffs?.[id] === true),
    };
    if (potions) combat.huntSafety.potions = { brave: c.potions.brave === true, red: c.potions.red === true, blue: c.potions.blue === true, redBelowPercent: hp };
    else if (config.combat?.huntSafety?.potions) combat.huntSafety.potions = clone(config.combat.huntSafety.potions);
    // Same sanitising as the validator: distinct positive ints, at most AVOID_MOB_LIMIT. Empty leaves the key out.
    const mobIds = (list) => [...new Set((list ?? []).map(Number).filter((id) => Number.isSafeInteger(id) && id >= 1 && id <= 2147483647))]
      .slice(0, AVOID_MOB_LIMIT);
    const avoid = mobIds(c.avoid), priority = mobIds(c.priority);
    if (avoid.length) combat.huntSafety.avoidMobIds = avoid;
    // The page moves a mob between the lists with a notice; an overlap reaching here is refused by the validator, not dropped.
    if (priority.length) combat.huntSafety.priorityMobIds = priority;
  }

  const keepExtra = [...new Set((view.supply.keepExtra ?? []).map(Number).filter((id) => Number.isSafeInteger(id) && id > 0))];
  const keptBuffs = huntSafety ? HUNT_SAFETY_BUFF_ITEMS.filter((id) => view.combat.buffs?.[id] === true ||
    (view.supply.buy?.[id] ?? 0) > 0) : [];
  const fixed = new Map([...HEAL_IDS.map((id) => [id, KEEP_ALL]), [601, 1], [602, 1],
    ...keptBuffs.map((id) => [id, KEEP_ALL]), ...keepExtra.map((id) => [id, KEEP_ALL])]);
  const rules = [];
  for (const row of supply.itemRules ?? []) {
    const item = String(row.item);
    if (item === 'all' || fixed.has(Number(item))) continue;
    // Removed from the player's keep list; buff rows are kept only when huntSafety owns them.
    if (managedKeep(row) && (huntSafety || !HUNT_SAFETY_BUFF_ITEMS.includes(Number(item)))) continue;
    rules.push({ ...clone(row), sell: false });
  }
  const existing = (item) => (supply.itemRules ?? []).find((row) => String(row.item) === String(item));
  const write = (item, keepAmount, storage) => ({ ...(existing(item) ? clone(existing(item)) : defaultConfigRow('itemRule')),
    item: String(item), keepAmount, storage, sell: false });
  supply.itemRules = [write('all', 0, view.supply.storeLoot === true),
    ...[...fixed].map(([id, keep]) => write(id, keep, false)), ...rules];
  return { config: next, notices };
}

export function changedSettingCount(before, after) {
  let count = 0;
  const walk = (a, b) => {
    if (typeof a !== 'object' || a === null || typeof b !== 'object' || b === null) { if (JSON.stringify(a) !== JSON.stringify(b)) count++; return; }
    for (const key of new Set([...Object.keys(a), ...Object.keys(b)])) walk(a[key], b[key]);
  };
  walk(before, after);
  return count;
}

// G8L-287 A: the supply page's wording. Native pa_field_supply on (pushed as supply.field) supplies in the field and only buys
// (user 12/03, 12/16); off, or an older Native that does not push the flag, keeps today's wording.
export function supplyCopy(field) {
  return field === true ? {
    storeLootSub: '在野外原地依序存入主倉與 8 個擴充倉',
    zenySub: '買不起補給品時回世界樹休息回滿，再免費回原地繼續掛機', zenyCtl: '休息',
    note: '補給在野外原地完成，只買不賣。要賣東西請自行到商店。', summaryTail: '瓶就地補給',
  } : {
    storeLootSub: '回世界樹時一併存入倉庫',
    zenySub: '買不起補給品就停止掛機，留在世界樹待機', zenyCtl: '待機',
    note: '自動補給只存倉、不販售。要賣東西請自行到商店。', summaryTail: '瓶回世界樹補給',
  };
}

export { getConfigPath };
