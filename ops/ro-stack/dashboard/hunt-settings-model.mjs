// Hunt Settings V3: player-facing combat/supply settings over the canonical
// character config. Pure and browser-safe. Only executor-admitted paths are
// written; rAthena/PA remain the execution authority.
import { AVOID_MOB_LIMIT, HUNT_SAFETY_BUFF_ITEMS, clone, defaultConfigRow, getConfigPath, resolveHuntSafety } from './config-schema.mjs';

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
export const DEATH_GUARD_WINDOWS = Object.freeze([5, 10, 30]);
export const ATTACK_STYLES = Object.freeze([
  ['MELEE_DAMAGE', '只用普攻'], ['HYBRID_DAMAGE', '普攻＋技能'], ['SKILL_CAST', '只用技能'],
]);
export const KEEP_ALL = 30000;
export { AVOID_MOB_LIMIT };
export const SLOT_TRIGGER_OFF = 1000;
export const LIMITS = Object.freeze({
  potionHp: [10, 90, 5], potionBelow: [0, 100, 5], weight: [40, 88, 1], slots: [50, 100, 5],
  buy: [0, 500, 10], skillSp: [10, 30, 50], recoveryHp: [40, 60, 80],
  butterflyHp: [5, 50, 5], mobCount: [2, 8, 1], deathCount: [2, 5, 1],
});
// Archer and Gunslinger families need equipped ammunition to hunt.
const AMMO_CLASSES = new Map([
  ...[3, 11, 19, 20, 4004, 4012, 4020, 4021, 4026, 4044, 4045, 4046].map((id) => [id, { itemId: 1750, name: '箭矢' }]),
  ...[24, 4215].map((id) => [id, { itemId: 13200, name: '子彈' }]),
]);
export const ammoForClass = (classId) => AMMO_CLASSES.get(Number(classId)) ?? null;

export function defaultHuntView() {
  return {
    combat: { style: 'MELEE_DAMAGE', potionHp: 50, potionOrder: 'cheap', flySearch: true,
      attackSkills: [], recoverySkills: [],
      butterfly: { on: true, hp: 20 }, flyMob: { on: true, count: 3 }, mvpAvoid: true, avoid: [], priority: [],
      deathGuard: { on: true, count: 3, window: 10 }, buffs: { 645: false, 656: false, 657: false } },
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

export function viewFromConfig(config) {
  const view = defaultHuntView();
  const combat = config?.combat ?? {};
  const supply = config?.supply ?? {};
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
      sp: nearest(percent(row.conditions?.sp, '>') ?? 30, LIMITS.skillSp) }));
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
export function applyViewToConfig(config, view, { huntSafety = false } = {}) {
  const next = clone(config);
  const notices = [];
  const combat = next.combat;
  const supply = next.supply;
  const attackSkills = (view.combat.attackSkills ?? []).slice(0, 8);
  const hasSkill = attackSkills.some((row) => row.enabled);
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
