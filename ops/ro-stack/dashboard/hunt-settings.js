// Hunt Settings V3 player UI. Presentation and intent only: the server's
// /api/config admission, Native policy and rAthena remain authoritative.
import { AVOID_MOB_LIMIT, clone } from './config-schema.mjs';
import { itemNameOf } from './item-name.mjs';
import { ATTACK_MODES, ATTACK_STYLES, BUFF_POTIONS, DEATH_GUARD_WINDOWS, HEAL_POTIONS, LIMITS, backupChoices, setBackupSkill, addAttackSkill, ammoForClass, applyViewToConfig,
  buildHuntSkillCatalog, learnedAttacks, changedSettingCount, defaultHuntView, POTIONS, potionCopy, supplyCopy, viewFromConfig } from './hunt-settings-model.mjs';
import { allocate, budgetBp, carriedBpFrom, fitToBudget, migrationSeed, potionWeightsBlock, purchasePlan, toBp, weightsFromConfig } from './supply-weight-alloc.mjs';
import { createFetchAdapter, supplyFacts } from './supply-weight-api.mjs';
import { syncWeightDom, weightSection } from './supply-weight-ui.mjs';
import {readJson} from './http-read.mjs';
import { ReasonText } from './reason-text.generated.mjs';

const SKILL = (handle) => '/ro/client/skills/' + handle + '.png';
const esc = (value) => String(value ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const B = 'ro-ui-primitive'; // Opts out of the generic glass button skin; hs-* supplies the look.
let skillTreePromise;
// Standalone Hunt previews do not have the classic shell; the player page shares its catalog loader.
const loadSkillTree = () => (skillTreePromise ??= (globalThis.CommandTracking?.readClassicAsset('/ro/data/skill-trees.json') ??
  readJson(fetch, '/ro/data/skill-trees.json', {cache: 'default'})).catch(() => null));
// Avoid list (G8L-211): monsters of the farm map come from the map-info detail the map page already serves; names and icons
// from the shared asset resolver. Resource monsters and plants are listed too (Native farms them unless avoided).
const MAP_ID = /^[a-z0-9_]{1,31}$/;
const loadMapMonsters = (map) => (globalThis.CommandTracking?.readClassicAsset('/ro/data/map-info/' + map + '.json', {cache: 'no-cache'}) ??
  readJson(fetch, '/ro/data/map-info/' + map + '.json', {cache: 'no-cache'}))
  .then((detail) => [...new Map((detail?.monsters ?? []).filter((m) => Number.isSafeInteger(Number(m?.id)) && Number(m.id) > 0)
    .map((m) => [Number(m.id), { id: Number(m.id), name: m.name, level: Number(m.level) || 0, count: Number(m.count) || 0,
      isMvp: m.isMvp === true, isBoss: m.isBoss === true, isResource: m.isResource === true }])).values()]
    .sort((a, b) => a.level - b.level || a.id - b.id));
const monsterIconPath = (id) => window.roAssetResolver?.resolveMonsterAsset?.({ mobId: id })?.asset?.webPath ?? null;
const monsterName = (id, name) => window.roAssetResolver?.resolveMonsterDisplayName?.({ mobId: id, name: name ?? undefined }) ?? name ?? '怪物 #' + id;
// Own sentences for codes the shared table words for other screens; anything else goes through the shared table.
const avoidReasonText = (code) => ReasonText.known(code, 'huntAvoid') ?? '避開清單尚未套用，請稍後再試';
// G8L-287: a mob sits in at most one list; picking it in the other one moves it and says so (CONTRACT.md).
const MOB_LISTS = {
  avoid: { other: 'priority', title: '選擇避開的怪物', note: '避開＝不主動攻擊；被怪物鎖定時仍會還手。', keep: '已避開的怪物', name: '避開的怪物',
    inOther: '目前在優先攻擊，選了會移到避開' },
  priority: { other: 'avoid', title: '選擇優先攻擊的怪物', note: '優先攻擊＝同時有好幾隻怪時先打清單上的，越早加入越優先；正在攻擊你的怪物仍會先處理。',
    keep: '已選的怪物', name: '優先攻擊', inOther: '目前在避開清單，選了會移到優先攻擊' },
};
const mounts = new WeakMap();
const executionScopeText = (execution) => '戰鬥設定下次開始掛機時生效；' +
  (execution?.applied === true ? '補給設定已由伺服器確認' : '補給設定尚未經伺服器確認');

// Legacy InventoryCommon.js:796: use the item ID, not the Aegis name.
const itemIconPath = itemId => window.roAssetResolver?.resolveItemIcon?.(itemId) ?? null;
const ico = (src, sym, tip = '') => src
  ? '<span class="hs-ico"><img src="' + esc(src) + '" alt=""' + (tip ? ' title="' + esc(tip) + '"' : '') + ' data-hs-ico></span>'
  : sym ? '<span class="hs-ico is-sym">' + sym + '</span>' : '<span class="hs-ico is-empty"></span>';

const POTION_TONES = { 501: 1, 502: 2, 503: 3, 504: 4 };

function create(root, getContext, api = createFetchAdapter(), account = {}) {
  const lifetime = new AbortController(), writer = globalThis.stateWriter, token = writer?.token();
  const ctx = () => { try { return getContext?.() ?? {}; } catch { return {}; } };
  const characterId = ctx().characterId;
  let serial = 0, pendingSave = null;
  const current = () => !lifetime.signal.aborted && root.isConnected !== false && !account.signal?.aborted &&
    account.isCurrent?.() !== false && ctx().characterId === characterId && globalThis.stateWriter === writer &&
    (!writer || writer.token() === token && writer.isCurrent?.() !== false);
  const requestScope = () => { const at = serial; return {signal: lifetime.signal, isCurrent: () => current() && serial === at}; };
  const ui = { tab: 'combat', open: { supply: false }, sheet: null, mobs: { map: '', rows: null, failed: false } };
  const mobInfo = new Map(); // id -> row of the monsters already read, for names and icons of the chips
  let farmWarnings = [], needsAttack = false;
  function readFarmWarnings(body) {
    farmWarnings = Array.isArray(body.farmWarnings) ? body.farmWarnings : [];
    needsAttack = body.needsAttack === true;
  }
  let config = null; let execution = null; let view = null; let saved = null; let facts = supplyFacts(null);
  let status = '正在讀取角色設定…'; let tone = ''; let busy = true;
  // backdrop-filter on the glass window becomes the containing block for
  // position:fixed, so the bottom sheet lives on <body> to cover the viewport.
  const sheetHost = document.createElement('div');
  sheetHost.className = 'hunt-settings hs-sheet-host';
  document.body.append(sheetHost);
  const dispose = () => {
    if (lifetime.signal.aborted) return;
    lifetime.abort();
    account.signal?.removeEventListener('abort', dispose);
    sheetHost.remove();
  };
  account.signal?.addEventListener('abort', dispose, {once: true});
  window.addEventListener('pagehide', dispose, {once: true, signal: lifetime.signal});

  // Mirrors configCapability(): config-capabilities.mjs reaches node:fs through
  // attack-skill-profile.mjs and cannot load in the browser. The server re-checks.
  const editable = () => execution?.capabilities?.['supply.weightTriggerPercent'] === 'SUPPORTED' &&
    (execution?.applied === true || execution?.editable === true);
  // HUNT_SETTINGS_V3 Native safety is attested separately by the server.
  const safety = () => editable() && execution?.capabilities?.['combat.huntSafety'] === 'SUPPORTED';
  const huntBackup = () => editable() && execution?.capabilities?.['combat.skills.backupId'] === 'SUPPORTED';
  // G8L-287 priority list: shown (inside the safety() block) only once the server attests the Native that reads it.
  const ranked = () => execution?.capabilities?.['combat.huntSafety.priorityMobIds'] === 'SUPPORTED';
  // G8L-211: the weight system is retired (Native MaxWeight 100M); the potion-% sliders are weight based, so the bottle stepper is the only UI.
  const weightsEnabled = () => false;
  // G8L-211 the three endless potions: shown once Native pushes them; their choice travels in huntSafety.
  const endless = () => safety() && Boolean(ctx().potion);
  let painted = '', drawn = ''; // the last push painted; which page render() drew: old, free (level 66 and below) or paid
  const pageKind = () => !endless() ? 'old' : potionState().showLeft ? 'paid' : 'free';
  const potionState = () => potionCopy(ctx().potion, view.combat.potions, ctx().zeny);
  const get = (path) => path.split('.').reduce((node, key) => node?.[key], view);
  const set = (path, value) => { const keys = path.split('.'); const last = keys.pop(); keys.reduce((node, key) => node[key], view)[last] = value; };
  let catalog = buildHuntSkillCatalog();
  const attackCandidates = () => learnedAttacks(catalog, ctx().skills);
  const skillInfo = (id) => catalog.all.get(Number(id)) ??
    { id, handle: '', name: '技能 #' + id, maxLevel: 1 };
  const jobSkills = () => (ctx().skills ?? []).filter(row => Number(row.level) > 0)
    .map(row => ({ ...skillInfo(row.id), learned: Number(row.level) }));
  let renderedSkills = '';
  const skillSignature = () => JSON.stringify([(ctx().skills ?? []).map(({id, level}) => [id, level]), ctx().passiveBuffs]);
  function paintSkills() {
    if (current() && view && skillSignature() !== renderedSkills) render();
  }
  // G8L-222 supply weights: % of max weight per potion; sliders + carried weight stay strictly below the return threshold.
  const KNOWN_POTIONS = [...HEAL_POTIONS, ...BUFF_POTIONS];
  const withWeights = (next, weights) => {
    const ids = new Set([...KNOWN_POTIONS.map((p) => p.id), ...Object.keys(weights ?? {}).map(Number)]);
    next.supplyWeights = Object.fromEntries([...ids].sort((a, b) => a - b).map((id) => [id, weights?.[id] ?? 0]));
    return next;
  };
  const weightPotions = () => Object.keys(view.supplyWeights).map(Number)
    .filter((id) => safety() || !BUFF_POTIONS.some((p) => p.id === id) || view.supplyWeights[id] > 0)
    .map((id) => ({ id, icon: itemIconPath(id), tone: POTION_TONES[id] ?? 5,
      name: facts.supplyShop[id]?.name ?? KNOWN_POTIONS.find((p) => p.id === id)?.name ?? inventoryName(id) }));
  const weightState = () => {
    const carriedBp = carriedBpFrom(facts);
    const plan = purchasePlan(view.supplyWeights, { maxWeight: facts.maxWeight, shop: facts.supplyShop, zeny: facts.zeny });
    return { weights: view.supplyWeights, cap: view.supply.weight, carriedBp, budget: budgetBp(view.supply.weight, carriedBp ?? 0), plan };
  };

  // Controls --------------------------------------------------------------
  const row = ({ icon, sym, title, sub = '', ctl = '', below = '', cls = '', tip = '' }) =>
    '<div class="hs-row' + (below ? ' is-stack' : '') + (cls ? ' ' + cls : '') + '">' + ico(icon, sym, tip) +
    '<div class="hs-txt"><b' + (tip ? ' title="' + esc(tip) + '"' : '') + '>' + title + '</b>' + (sub ? '<small>' + sub + '</small>' : '') + '</div>' +
    '<div class="hs-ctl">' + ctl + '</div>' + (below ? '<div class="hs-below">' + below + '</div>' : '') + '</div>';
  // Avoid and priority lists share the row, chips and picker; data-un<kind> removes a chip.
  const mobListRow = (kind, sym, title, sub) => { const list = view.combat[kind];
    return row({ sym, title, sub: '已選 ' + list.length + ' / ' + AVOID_MOB_LIMIT + ' 種・' + sub,
      ctl: '<button type="button" class="hs-pill ' + B + '" data-sheet="' + kind + '">選擇</button>',
      below: list.length ? '<div class="hs-chips">' + list.map((id) => '<button type="button" class="hs-chip ' + B + '" data-un' + kind + '="' + id + '" aria-pressed="true">' +
        (monsterIconPath(id) ? '<img src="' + esc(monsterIconPath(id)) + '" alt="" data-hs-ico>' : '') + esc(monsterName(id, mobInfo.get(id)?.name)) + ' ✕</button>').join('') + '</div>' : '' }); };
  const sw = (path) => '<label class="hs-switch"><input type="checkbox" data-k="' + path + '"' + (get(path) ? ' checked' : '') + '><span></span></label>';
  const paintRange = (input) => input.style.setProperty('--p', ((Number(input.value) - Number(input.min)) / (Number(input.max) - Number(input.min))) * 100 + '%');
  const slider = (path, [min, max, step], unit) => {
    const value = get(path);
    return '<div class="hs-slider"><input type="range" data-k="' + path + '" data-unit="' + unit + '" min="' + min + '" max="' + max + '" step="' + step + '" value="' + value + '" aria-label="' + esc(path) + '"><span class="hs-val">' + value + unit + '</span></div>';
  };
  const stepper = (path, [min, max, step], unit = '') =>
    '<div class="hs-step"><button type="button" class="' + B + '" data-step="-' + step + '" data-k="' + path + '" data-min="' + min + '" data-max="' + max + '" aria-label="減少">−</button><output>' + get(path) + unit +
    '</output><button type="button" class="' + B + '" data-step="' + step + '" data-k="' + path + '" data-min="' + min + '" data-max="' + max + '" aria-label="增加">＋</button></div>';
  const seg = (path, options) => '<div class="hs-seg" role="radiogroup">' + options.map(([value, label]) =>
    '<button type="button" class="' + B + '" role="radio" data-k="' + path + '" data-v="' + value + '" data-n="' + (typeof value === 'number' ? 1 : 0) + '" aria-checked="' + (get(path) === value) + '">' + label + '</button>').join('') + '</div>';
  const chips = (path, options) => '<div class="hs-chips">' + options.map(([value, label]) =>
    '<button type="button" class="hs-chip ' + B + '" data-k="' + path + '" data-v="' + value + '" data-n="1" aria-pressed="' + (get(path) === value) + '">' + label + '</button>').join('') + '</div>';
  const group = (label) => '<div class="hs-group">' + label + '</div>';
  const card = (title, small, body) => '<section class="hs-card"><div class="hs-card-head"><span>' + title + '</span>' + (small ? '<small>' + small + '</small>' : '') + '</div><div class="hs-card-list">' + body + '</div></section>';
  const advanced = (tab, small, body) => '<details class="hs-card" data-adv="' + tab + '"' + (ui.open[tab] ? ' open' : '') + '><summary class="hs-card-head"><span>進階設定 <small>' + small + '</small></span></summary><div class="hs-card-list">' + body + '</div></details>';

  function potionRows() {
    const copy = potionState(), c = view.combat;
    return [group('藥水・永遠帶在身上'), ...POTIONS.map(({ key, id, name, effect }) => row({ icon: itemIconPath(id), title: name,
      sub: (key === 'blue' ? '<span data-potion-blue>' + copy.blueEffect + '</span>' : effect) + '<br><span data-potion-line="' + key + '">' + copy.lines[key] + '</span>', ctl: sw('combat.potions.' + key),
      below: key === 'red' && c.potions.red ? slider('combat.potionHp', LIMITS.potionHp, '%') + (copy.showLeft
        ? '<label class="hs-left"><small>這瓶還剩 <span data-potion-left>' + copy.left + '</span>%，喝完才扣下一瓶</small><progress max="100" value="' + copy.left + '"></progress></label>' : '') : '' })),
      '<p class="hs-note" data-potion-note>' + copy.note + '</p>'];
  }
  // A push while the page is open: only what it says, never the controls the player may be holding.
  function paintPotions() {
    if (!current() || !view) return;
    const key = JSON.stringify([ctx().potion, ctx().zeny]);
    if (key === painted) return;
    painted = key;
    if (pageKind() !== drawn) { render(); return; } // the first push came after the page, or the character passed level 66
    if (drawn === 'old') return;
    const copy = potionState(), left = root.querySelector('[data-potion-left]'), bar = root.querySelector('.hs-left progress');
    for (const node of root.querySelectorAll('[data-potion-line]')) node.textContent = copy.lines[node.dataset.potionLine];
    const blue = root.querySelector('[data-potion-blue]');
    if (blue) blue.textContent = copy.blueEffect;
    const note = root.querySelector('[data-potion-note]'), head = root.querySelector('.hs-summary');
    if (note) note.textContent = copy.note;
    if (left) left.textContent = copy.left;
    if (bar) bar.value = copy.left;
    if (head) head.innerHTML = summary();
  }

  const attackStyle = (c) => row({ sym: '⚔', title: '攻擊方式', sub: c.style === 'MELEE_DAMAGE' ? '只用武器普攻' : '依技能頁的排列順序施放', below: seg('combat.style', ATTACK_STYLES) });
  function combatPanel() {
    const c = view.combat, three = endless();
    const general = [
      ...(three ? potionRows() : []),
      group('戰鬥方式'),
      attackStyle(c),
      ...(three ? [] : [group('回復'),
      row({ icon: itemIconPath(501), title: 'HP 低於時喝藥水', sub: '背包中能喝的回復藥水都會使用', below: slider('combat.potionHp', LIMITS.potionHp, '%') }),
      row({ sym: '⇅', title: '藥水使用順序', below: seg('combat.potionOrder', [['cheap', '先喝便宜的'], ['strong', '先喝回復多的']]) })]),
      group('找怪'),
      row({ icon: itemIconPath(601), title: '用蒼蠅翅膀找怪', sub: '附近走一段仍沒怪物才瞬移', ctl: sw('combat.flySearch') }),
      ...(safety() ? [
        group('脫離與保護'),
        row({ icon: itemIconPath(602), title: 'HP 危急時用蝴蝶翅膀', sub: '回世界樹補給後自動返回', ctl: sw('combat.butterfly.on'),
          below: c.butterfly.on ? slider('combat.butterfly.hp', LIMITS.butterflyHp, '%') : '' }),
        row({ icon: itemIconPath(601), title: '被圍攻時用蒼蠅翅膀', sub: '同時攻擊我的怪物達到數量', ctl: sw('combat.flyMob.on'),
          below: c.flyMob.on ? stepper('combat.flyMob.count', LIMITS.mobCount, ' 隻') : '' }),
        row({ sym: '☠', title: '遇到 MVP 自動避開', sub: '不攻擊 MVP，被 MVP 盯上時瞬移', ctl: sw('combat.mvpAvoid') }),
        mobListRow('avoid', '⛔', '避開的怪物', '不主動攻擊，被怪物鎖定時仍會還手'),
        ...(ranked() ? [mobListRow('priority', '🎯', '優先攻擊的怪物', '先打清單上的怪，越前面越優先；正在攻擊你的怪物仍會先處理')] : []),
      ] : []),
      group('死亡處理'),
      row({ sym: '✝', title: '死亡後自動回補', sub: '回世界樹補給後返回掛機地圖', cls: 'is-locked', ctl: '固定' }),
      ...(safety() ? [
        row({ sym: '⏸', title: '頻繁死亡時停止掛機', ctl: sw('combat.deathGuard.on'),
          sub: c.deathGuard.on ? c.deathGuard.window + ' 分鐘內死亡 ' + c.deathGuard.count + ' 次，留在世界樹待機' : '關閉後會一直回補再出發',
          below: c.deathGuard.on ? stepper('combat.deathGuard.count', LIMITS.deathCount, ' 次') +
            chips('combat.deathGuard.window', DEATH_GUARD_WINDOWS.map((value) => [value, value + ' 分'])) : '' }),
        ...(three ? [] : [group('輔助藥水'),
        ...BUFF_POTIONS.map((potion) => row({ icon: itemIconPath(potion.id), title: potion.name,
          sub: view.supply.buy[potion.id] > 0 ? '效果消失時自動補喝' : '補給清單數量為 0，請在補給頁設定購買',
          ctl: sw('combat.buffs.' + potion.id) }))]),
      ] : []),
      '<p class="hs-note">' + (safety() && !three ? '職業能否使用輔助藥水由伺服器判定。' : '') + '戰利品由全伺服器自動拾取，不需設定。</p>',
    ].join('');
    return card('一般設定', '', general);
  }

  function spLabel(skill, level) {
    const costs = skill.resources?.spCostByLevel;
    const cost = Array.isArray(costs) && Number.isInteger(level) && level > 0 ? costs[level - 1] : undefined;
    return ' <small style="display:inline-block">SP 消耗：' +
      (Number.isSafeInteger(cost) && cost >= 0 ? cost + '（基礎值）' : '資料不足') + '</small>';
  }

  function skillPanel() {
    const c = view.combat;
    const candidates = jobSkills();
    const backup = huntBackup() ? backupChoices(ctx().classId, candidates) : [];
    const hasBackup = backup.some(skill => Number(skill.id) === c.backupId);
    const attacks = attackCandidates();
    const attackRows = c.attackSkills.map((skill, index) => {
      const info = skillInfo(skill.skillId);
      const max = attacks.find(entry => entry.id === skill.skillId)?.learned;
      return row({ icon: info.handle ? SKILL(info.handle) : null, sym: '✦', title: esc(info.name) + ' Lv ' + skill.level + spLabel(info, skill.level), sub: 'SP 高於 ' + skill.sp + '%' + (skill.mobs > 1 ? '、範圍內有 ' + skill.mobs + ' 隻怪以上' : '') + '時施放',
        ctl: sw('combat.attackSkills.' + index + '.enabled'),
        below: (max ? stepper('combat.attackSkills.' + index + '.level', [1, max, 1]) : '') +
          chips('combat.attackSkills.' + index + '.sp', LIMITS.skillSp.map((value, i) => [value, (i ? '' : 'SP ') + value + '%'])) +
          (info.area ? chips('combat.attackSkills.' + index + '.mobs', LIMITS.skillMobs.map((value) => [value, value === 1 ? '不限隻數' : value + ' 隻'])) : '') +
          '<button type="button" class="hs-chip is-remove ' + B + '" data-remove="attackSkills" data-index="' + index + '">移除</button>' });
    }).join('');
    const recoveryRows = c.recoverySkills.map((skill, index) => {
      const info = skillInfo(skill.skillId);
      return row({ icon: info.handle ? SKILL(info.handle) : null, sym: '✚', title: esc(info.name) + ' Lv ' + skill.level + spLabel(info, skill.level), sub: 'HP 低於 ' + skill.hp + '% 時施放',
        ctl: sw('combat.recoverySkills.' + index + '.enabled'),
        below: chips('combat.recoverySkills.' + index + '.hp', LIMITS.recoveryHp.map((value, i) => [value, (i ? '' : 'HP ') + value + '%'])) +
          '<button type="button" class="hs-chip is-remove ' + B + '" data-remove="recoverySkills" data-index="' + index + '">移除</button>' });
    }).join('');
    const canAttack = attacks.some(skill => !c.attackSkills.some(row => row.skillId === skill.id));
    const canRecover = candidates.some((skill) => skill.learned > 0 && skill.automationMode === 'selfRecovery' && !c.recoverySkills.some((row) => row.skillId === Number(skill.id)));
    const enabled = c.attackSkills.filter((skill) => skill.enabled);
    const {passiveBuffs: effects, characterId, buffIcons = {}} = ctx();
    const sharedRows = Object.entries(buffIcons).map(([key, [asset, name, handle]]) => {
      const id = Number(key);
      if (id === 60 || id === 258) return '';
      const active = effects?.find(([skill]) => skill === id);
      if (handle === 'GI_CASTFOCUS') return active ? row({
        icon: '/ro/client/status/' + asset + '.png', title: esc(name) + ' Lv 1',
        tip: name, sub: '詠唱時間不會被中斷',
      }) : '';
      const level = active?.[1] ?? candidates.find(skill => Number(skill.id) === id)?.learned;
      if (!level) return '';
      const status = active ? '生效中・' + (active[2] === characterId ? '自身提供' : '他人提供')
        : Array.isArray(effects) ? '未生效' : '等候伺服器確認';
      return row({icon: active ? SKILL(handle) : null,
        title: esc(name) + ' Lv ' + esc(level), sub: status});
    }).join('');
    const passiveRow = [
      [60, 'KN_TWOHANDQUICKEN', '雙手劍加速', '雙手劍'],
      [258, 'CR_SPEARQUICKEN', '長矛加速術', '單手矛或雙手矛'],
    ].map(([id, handle, name, weapon]) => {
      const effect = effects?.find(([skill,, source]) => skill === id && source === characterId);
      const learned = candidates.find(skill => Number(skill.id) === id)?.learned;
      return effect || learned ? row({
        icon: effect ? SKILL(handle) : null,
        title: name + ' Lv ' + (effect?.[1] ?? learned),
        sub: '僅自身・需' + weapon + '・' + (effect ? '生效中' : Array.isArray(effects) ? '未生效' : '等候伺服器確認'),
      }) : '';
    }).join('');
    const adv = [
      attackStyle(c),
      group('攻擊技能（由上往下優先）'),
      canAttack && c.attackSkills.length < 8 ? '<div class="hs-add"><button type="button" class="hs-pill ' + B + '" data-sheet="attack">＋ 加入攻擊技能</button></div>' : '',
      c.attackSkills.length >= 8 ? '<p class="hs-note">已設定 8 招，請先移除一招再加入。</p>' : '',
      c.style === 'MELEE_DAMAGE' && hasBackup
        ? '<p class="hs-note">目前只用普攻。選擇「普攻＋技能」或「只用技能」即可施放下列技能。</p>' : '',
      attackRows || (hasBackup ? '<p class="hs-note">尚未設定主力技能。</p>' : '<p class="hs-note">尚未設定攻擊技能，會使用普攻。</p>'),
      c.style === 'SKILL_CAST' && !hasBackup && enabled.length && enabled.every((skill) => skill.mobs > 1)
        ? '<p class="hs-note">怪不夠多時沒有技能可放，建議再加一招不限隻數的技能。</p>' : '',
      backup.length || (c.backupId && huntBackup())
        ? group('無消耗備用技') + row({ sym: '✦', title: '一轉傷害技能・限選一招',
            sub: c.backupId && !hasBackup ? '原備用技已不可用，請重新選擇。'
              : '主力都放不出來時才補位，只有備用格免耗 SP。同一招會自動移到最後選的位置。只用普攻時停用。',
            below: chips('combat.backupId', [[0, '不使用'], ...backup.map(skill =>
              [Number(skill.id), esc(skill.name) + ' Lv ' + skill.learned + '・SP 消耗：0' +
                (c.attackSkills.some(row => row.skillId === Number(skill.id)) ? '・移至備用' : '')])]) }) : '',
      group('自身回復技能'),
      recoveryRows || '<p class="hs-note">尚未設定回復技能。</p>',
      canRecover && c.recoverySkills.length < 8 ? '<div class="hs-add"><button type="button" class="hs-pill ' + B + '" data-sheet="recovery">＋ 加入回復技能</button></div>' : '',
      (passiveRow || sharedRows) ? group('目前的被動增益') + '<div data-passive-buffs>' + passiveRow + sharedRows + '</div>' : '',
    ].join('');
    return card('技能設定', '', adv);
  }

  function keepChips() {
    const { classId } = ctx(); const ammo = ammoForClass(classId); const list = [];
    list.push([itemIconPath(601), '蒼蠅翅膀'], [itemIconPath(602), '蝴蝶翅膀']);
    if (ammo) list.push([itemIconPath(ammo.itemId), ammo.name]);
    if (endless()) list.push(...POTIONS.map(({ id, name }) => [itemIconPath(id), name]));
    else for (const potion of HEAL_POTIONS) list.push([itemIconPath(potion.id), potion.name]);
    if (safety() && !endless()) for (const potion of BUFF_POTIONS)
      if (view.combat.buffs[potion.id] || view.supply.buy[potion.id] > 0) list.push([itemIconPath(potion.id), potion.name]);
    return list.map(([src, name]) => '<span class="hs-chip is-lock">' + (src ? '<img src="' + src + '" alt="">' : '') + esc(name) + '</span>').join('');
  }
  const inventoryName = (id) => itemNameOf(ctx().inventory?.find((item) => Number(item.itemId) === Number(id)) ?? { itemId: id });

  function supplyPanel() {
    const s = view.supply; const ammo = ammoForClass(ctx().classId); const three = endless();
    const copy = { ...supplyCopy(ctx().fieldSupply), ...(three ? { note: '自動存倉只存不賣。要賣東西請自行到商店。' } : {}) };
    const buyRows = weightsEnabled() ? weightSection(weightState(), weightPotions(), { ico, esc })
      : [...HEAL_POTIONS, ...(safety() ? BUFF_POTIONS : [])].map((potion) => row({
        icon: itemIconPath(potion.id), title: potion.name,
        below: stepper('supply.buy.' + potion.id, LIMITS.buy, ' 瓶'),
      })).join('');
    const extra = s.keepExtra.map((id) => '<button type="button" class="hs-chip ' + B + '" data-unkeep="' + id + '" aria-pressed="true">' +
      (itemIconPath(id) ? '<img src="' + esc(itemIconPath(id)) + '" alt="">' : '') + esc(inventoryName(id)) + ' ✕</button>').join('');
    const general = [
      ...(three ? [group('固定持有'),
        row({ icon: itemIconPath(60201), title: '三瓶藥水', sub: '喝不完・不佔背包格・不能丟、賣', cls: 'is-locked', ctl: '持有 ✓' })] : [group('何時補給'),
      row({ icon: itemIconPath(501), title: '回復藥水少於', below: stepper('supply.potionBelow', LIMITS.potionBelow, ' 瓶'),
        sub: safety() ? '紅、橙、黃、白等所有回復藥水合計' : '有購買的回復藥水任一種低於此數量' }),
      group('補給清單 · 瓶數'),
      buyRows,
      '<p class="hs-note">' + '依瓶數補給。' + '</p>',
      safety() ? row({ sym: 'Z', title: 'Zeny 不足時', sub: copy.zenySub, cls: 'is-locked', ctl: copy.zenyCtl }) : '',
      group('固定持有 · 不需購買')]),
      row({ icon: itemIconPath(601), title: '蒼蠅翅膀', sub: '伺服器配發・不消耗', cls: 'is-locked', ctl: '持有 ✓' }),
      row({ icon: itemIconPath(602), title: '蝴蝶翅膀', sub: '伺服器配發・不消耗', cls: 'is-locked', ctl: '持有 ✓' }),
      ammo ? row({ icon: itemIconPath(ammo.itemId), title: ammo.name, sub: '不消耗・至少持有 1 個並裝備', cls: 'is-locked', ctl: '需裝備' }) : '',
      group('戰利品'),
      row({ sym: '▣', title: '其他戰利品自動存倉', sub: copy.storeLootSub, ctl: sw('supply.storeLoot') }),
      '<div class="hs-row is-stack"><span class="hs-ico is-sym">✓</span><div class="hs-txt"><b>不存倉（自動保留）</b><small>補給品與戰鬥用品</small></div><div></div><div class="hs-below"><div class="hs-chips">' + keepChips() + '</div></div></div>',
    ].join('');
    const adv = [
      group('另外不存倉的物品'),
      '<div class="hs-row' + (extra ? ' is-stack' : '') + '"><span class="hs-ico is-sym">＋</span><div class="hs-txt"><b>指定保留</b><small>' + (s.keepExtra.length ? '以下物品留在身上' : '尚未指定') +
        '</small></div><div class="hs-ctl"><button type="button" class="hs-pill ' + B + '" data-sheet="keep">選擇</button></div>' + (extra ? '<div class="hs-below"><div class="hs-chips">' + extra + '</div></div>' : '') + '</div>',
      group(three ? '背包' : '其他補給條件'),
      row({ sym: '▦', title: '背包物品格數達到', sub: '背包上限 100 格', ctl: sw('supply.slotOn'), below: s.slotOn ? slider('supply.slots', LIMITS.slots, ' 格') : '' }),
      '<p class="hs-note">' + copy.note + '</p>',
    ].join('');
    return card('一般設定', '', general) + advanced('supply', '存倉・背包', adv);
  }

  function summary() {
    if (endless()) return potionState().summary;
    const c = view.combat; const s = view.supply;
    const parts = ['HP&lt;<b>' + c.potionHp + '%</b> 喝水'];
    parts.push('藥水&lt;<b>' + s.potionBelow + '</b> ' + supplyCopy(ctx().fieldSupply).summaryTail);
    return parts.join('・');
  }

  function sheet() {
    if (!ui.sheet) return '';
    let title = ''; let items = [];
    if (ui.sheet === 'attack' || ui.sheet === 'recovery') {
      const recovery = ui.sheet === 'recovery';
      const taken = new Set((recovery ? view.combat.recoverySkills : view.combat.attackSkills).map((row) => row.skillId));
      title = recovery ? '加入回復技能' : '加入攻擊技能';
      items = (recovery ? jobSkills() : attackCandidates()).filter((skill) => skill.learned > 0 && !taken.has(Number(skill.id)) &&
        (recovery ? skill.automationMode === 'selfRecovery' : ATTACK_MODES.includes(skill.automationMode)))
        .map((skill) => '<button type="button" class="hs-pick ' + B + '" data-pick="' + ui.sheet + '" data-id="' + skill.id + '" data-level="' + skill.learned + '">' +
          row({ icon: SKILL(skill.handle), title: esc(skill.name), sub: '已學 Lv ' + skill.learned + spLabel(skill, skill.learned) +
            (!recovery && huntBackup() && view.combat.backupId === Number(skill.id) ? '・移至主力' : ''), ctl: '<span class="hs-check"></span>' }) + '</button>');
      if (!items.length) items = ['<p class="hs-note">沒有可加入的技能。</p>'];
    } else if (MOB_LISTS[ui.sheet]) {
      const kind = ui.sheet, other = MOB_LISTS[kind].other;
      title = MOB_LISTS[kind].title;
      const picked = new Set(view.combat[kind]); const full = picked.size >= AVOID_MOB_LIMIT;
      const { map, rows, failed } = ui.mobs;
      items = ['<p class="hs-note">' + MOB_LISTS[kind].note + 'MVP 由「遇到 MVP 自動避開」開關控制。已選 ' + picked.size + ' / ' + AVOID_MOB_LIMIT + ' 種，清單所有地圖共用。</p>'];
      if (ui.moved) items.push('<p class="hs-note">' + esc(ui.moved) + '</p>');
      if (!map) items.push('<p class="hs-note">尚未選定掛機地圖，選好地圖後這裡會列出該地圖的怪物；' + MOB_LISTS[kind].keep + '仍可在設定頁移除。</p>');
      else if (failed) items.push('<p class="hs-note">怪物資料讀取失敗，請關閉後再開一次。</p>');
      else if (!rows) items.push('<p class="hs-note">正在讀取怪物資料…</p>');
      else if (!rows.length) items.push('<p class="hs-note">這張地圖沒有怪物資料。</p>');
      for (const mob of rows ?? []) {
        const on = picked.has(mob.id); const locked = mob.isMvp; const blocked = !on && full;
        const tags = [mob.isMvp ? 'MVP・由「遇到 MVP 自動避開」控制' : '', mob.isBoss && !mob.isMvp ? 'Boss' : '', mob.isResource ? '植物／資源怪' : '', blocked ? '已達上限' : '',
          !locked && view.combat[other].includes(mob.id) ? MOB_LISTS[kind].inOther : ''].filter(Boolean);
        items.push('<button type="button" class="hs-pick ' + B + '" data-pick="' + kind + '" data-id="' + mob.id + '"' + (locked || blocked ? ' disabled' : '') + '>' +
          row({ icon: monsterIconPath(mob.id), sym: '•', title: esc(monsterName(mob.id, mob.name)), sub: 'Lv ' + mob.level + '・' + mob.count + ' 隻' + (tags.length ? '・' + tags.map(esc).join('・') : ''),
            ctl: '<span class="hs-check' + (on ? ' is-on' : '') + '">' + (on ? '✓' : locked ? '🔒' : '') + '</span>' }) + '</button>');
      }
    } else {
      title = '選擇不存倉物品';
      const fixed = new Set([...HEAL_POTIONS, ...POTIONS].map((potion) => potion.id).concat(601, 602));
      const seen = new Map();
      for (const item of ctx().inventory ?? []) {
        const id = Number(item.itemId);
        if (!Number.isSafeInteger(id) || id <= 0 || fixed.has(id) || item.equipped) continue;
        seen.set(id, itemNameOf(item));
      }
      for (const id of view.supply.keepExtra) if (!seen.has(id)) seen.set(id, inventoryName(id));
      items = [...seen].map(([id, name]) => { const on = view.supply.keepExtra.includes(id);
        return '<button type="button" class="hs-pick ' + B + '" data-pick="keep" data-id="' + id + '">' +
          row({ icon: itemIconPath(id), sym: '•', title: esc(name), sub: '留在身上，不存倉', ctl: '<span class="hs-check' + (on ? ' is-on' : '') + '">' + (on ? '✓' : '') + '</span>' }) + '</button>'; });
      if (!items.length) items = ['<p class="hs-note">背包裡沒有可選的物品。</p>'];
    }
    return '<div class="hs-sheet" data-sheet-backdrop><div class="hs-sheet-card"><header><b>' + title + '</b><button type="button" class="hs-pill is-blue ' + B + '" data-close-sheet>完成</button></header><div class="hs-sheet-list">' + items.join('') + '</div></div></div>';
  }

  function render() {
    if (!current()) return;
    if (!view) { root.innerHTML = '<div class="hunt-settings"><p class="hs-status ' + tone + '">' + esc(status) + '</p></div>'; return; }
    drawn = pageKind();
    renderedSkills = skillSignature();
    const dirty = changedSettingCount(saved, view);
    const locked = !editable();
    const alert = tone === 'is-error' || tone === 'is-warn'; // Save errors stay visible while edits are pending.
    root.innerHTML = '<div class="hunt-settings' + (locked ? ' is-readonly' : '') + '">' +
      '<p class="hs-summary">' + summary() + '</p>' +
      (farmWarnings.length ? '<div class="hs-note" role="status">已存設定：' + esc(farmWarnings.join(' ')) +
        (needsAttack && !dirty && !locked && !busy ? '<button type="button" class="hs-pill ' + B +
          '" data-basic-save>改用普攻並儲存</button>' : '') + '</div>' : '') +
      '<div class="hs-seg is-main" role="radiogroup">' + [['combat', '一般'], ['huntSkills', '技能'], ['supply', '存倉']].map(([key, label]) =>
        '<button type="button" class="' + B + '" role="radio" data-tab="' + key + '" aria-checked="' + (ui.tab === key) + '">' + label + '</button>').join('') + '</div>' +
      (ui.tab === 'combat' ? combatPanel() : ui.tab === 'huntSkills' ? skillPanel() : supplyPanel()) +
      '<div class="hs-savebar"><span class="hs-status ' + (dirty && !alert ? 'is-dirty' : tone) + '">' +
        esc(dirty ? (alert ? status + '・' : '') + '已變更 ' + dirty + ' 項，尚未儲存' : status) + '</span>' +
      '<button type="button" class="hs-pill ' + B + '" data-reset' + (locked || busy ? ' disabled' : '') + '>恢復預設</button>' +
      '<button type="button" class="hs-pill is-blue ' + B + '" data-save' + (locked || busy || !dirty ? ' disabled' : '') + '>儲存設定</button></div></div>';
    sheetHost.innerHTML = sheet();
    // The page CSP drops inline style attributes, so the slider fill is set through CSSOM.
    root.querySelectorAll('input[type="range"]:not([data-sw])').forEach(paintRange);
    if (ui.tab === 'supply') syncWeightDom(root, weightState());
  }

  // Monsters of the current farm map; the answer is dropped when the page moved on (current()) or the map changed meanwhile.
  async function loadAvoidRows() {
    const map = String(ctx().grindMap ?? '');
    if (!MAP_ID.test(map)) { ui.mobs = { map: '', rows: null, failed: false }; return; }
    if (ui.mobs.map === map && (ui.mobs.rows || !ui.mobs.failed)) return;
    ui.mobs = { map, rows: null, failed: false };
    try {
      const rows = await loadMapMonsters(map);
      if (!current() || ui.mobs.map !== map) return;
      for (const mob of rows) mobInfo.set(mob.id, mob);
      ui.mobs = { map, rows, failed: false };
    } catch {
      if (!current() || ui.mobs.map !== map) return;
      ui.mobs = { map, rows: null, failed: true };
    }
    render();
  }

  let retryOnReenter = false, reenteredDuringRead = false;
  window.addEventListener('native:reenter', () => {
    if (serial === 1 && busy && !config && !view && current()) reenteredDuringRead = true;
    if (!retryOnReenter || config || view || busy || pendingSave ||
        !Number.isSafeInteger(characterId) || characterId <= 0 || !current()) return;
    retryOnReenter = false;
    status = '正在讀取角色設定…'; tone = '';
    void load();
  }, {signal: lifetime.signal});

  async function load() {
    if (!current() || pendingSave) return;
    serial++;
    const scope = requestScope();
    busy = true; render();
    try {
      const [payload, skillTree] = await Promise.all([api.getConfig(scope), loadSkillTree()]);
      if (!scope.isCurrent()) return;
      catalog = buildHuntSkillCatalog(skillTree);
      readFarmWarnings(payload);
      config = payload.config; execution = payload.execution; facts = supplyFacts(payload);
      view = withWeights(viewFromConfig(config, { huntBackup: huntBackup() }), weightsFromConfig(config)); saved = clone(view);
      const seed = weightsEnabled() ? migrationSeed(config, execution) : null;
      if (seed?.weights) view = withWeights(view, seed.weights); // unsaved, so the panel is dirty until the player saves
      status = editable() ? executionScopeText(execution) : '角色由伺服器代理控制時才能修改設定'; tone = editable() ? '' : 'is-warn';
      // Carried items heavier than at the last save: shrink proportionally so the total stays below the threshold.
      const fitted = fitToBudget(view.supplyWeights, weightState().budget);
      if (weightsEnabled() && JSON.stringify(fitted) !== JSON.stringify(view.supplyWeights)) {
        view.supplyWeights = fitted; status = '身上物品目前較重，藥水百分比已按比例縮減，請確認後儲存'; tone = 'is-warn';
      } else if (seed?.weights) {
        status = seed.reduced ? '已由舊瓶數換算為百分比，總量超過上限已按比例縮減，請確認後儲存' : '已由舊瓶數換算為百分比，請確認後儲存'; tone = 'is-warn';
      } else if (seed?.unavailable) {
        status = '舊瓶數暫時無法換算為百分比，請手動設定'; tone = 'is-warn';
      }
    } catch (error) {
      if (!scope.isCurrent()) return;
      retryOnReenter = serial === 1 && !config && !view;
      if (retryOnReenter && reenteredDuringRead && Number.isSafeInteger(characterId) && characterId > 0) {
        retryOnReenter = false;
        return load();
      }
      status = '設定讀取失敗，請稍後再開啟'; tone = 'is-error';
    }
    if (scope.isCurrent()) { busy = false; render(); }
  }

  // Saved while farming: the server queued the minimal start_farm; its result comes on the command push (no polling).
  // lists: which list the player changed (G8L-287 priority list rides on the same command).
  async function followAvoidApply(apply, scope, lists = '避開清單') {
    const say = (text, next) => { status = text.replaceAll('避開清單', lists); tone = next; };
    if (!apply.commandId) { say('已儲存，但' + avoidReasonText(apply.error), 'is-warn'); return; }
    say('已儲存；正在套用避開清單…', tone); render();
    const pending = () => say('已儲存；避開清單已送出，尚未收到確認', 'is-warn');
    // The deadline only ends the spinner (this promise); the same command is still followed and a late result is shown.
    await new Promise((released) => {
      void import('./command-wait.mjs').then(({ commandResults, commandOutcome, waitPastDeadline }) =>
        waitPastDeadline(commandResults(), apply.commandId, { charId: apply.charId, signal: scope.signal, isCurrent: scope.isCurrent,
          timeoutMs: 30000, onDeadline: () => { pending(); released(); } }).then((row) => {
          if (!scope.isCurrent()) return;
          const outcome = row ? commandOutcome(row) : 'PENDING';
          if (outcome === 'CONFIRMED') say('已儲存；避開清單已立即生效（其餘戰鬥設定下次開始掛機時生效）', 'is-ok');
          else if (outcome === 'REJECTED') say('已儲存，但' + avoidReasonText(row.reasonCode), 'is-warn');
          else pending();
          render();
        })).catch(() => { if (scope.isCurrent()) { pending(); render(); } }).finally(released);
    });
  }

  async function save(basicOnly = false) {
    if (!current() || busy || pendingSave || !config || !editable()) return;
    serial++;
    const scope = requestScope();
    const { config: next, notices } = basicOnly ? { config: clone(config), notices: [] } : applyViewToConfig(config, view, { huntSafety: safety(), potions: endless(), huntBackup: huntBackup() });
    if (basicOnly) { next.combat.profile = 'MELEE_DAMAGE'; next.combat.attack.useWeapon = true; }
    // Editing supplies or choosing normal attacks must not rewrite hidden legacy conditions.
    if (JSON.stringify(view.combat.attackSkills) === JSON.stringify(saved.combat.attackSkills))
      next.combat.skills.attackSlots = clone(config.combat.skills.attackSlots);
    if (JSON.stringify(view.combat.recoverySkills) === JSON.stringify(saved.combat.recoverySkills))
      next.combat.skills.selfSkills = clone(config.combat.skills.selfSkills);
    const lists = JSON.stringify(view.combat.priority) === JSON.stringify(saved.combat.priority) ? '避開清單'
      : JSON.stringify(view.combat.avoid) === JSON.stringify(saved.combat.avoid) ? '優先攻擊清單' : '避開與優先攻擊清單';
    // Legacy bottle-count settings stay as stored until the player sets a percentage.
    const writeWeights = weightsEnabled() && (Boolean(config.supply?.potionWeights) || JSON.stringify(view.supplyWeights) !== JSON.stringify(saved.supplyWeights));
    if (!basicOnly && writeWeights) next.supply.potionWeights = potionWeightsBlock(view.supplyWeights);
    pendingSave = {config: next, expectedRevision: config.revision};
    busy = true; status = '正在儲存…'; tone = ''; render();
    try {
      const body = await api.putConfig(pendingSave, scope);
      if (!scope.isCurrent()) return;
      if (!body?.config || body.accepted === true || body.status === 'PENDING')
        throw new Error('CONFIG_RESULT_UNKNOWN');
      pendingSave = null;
      readFarmWarnings(body);
      config = body.config; execution = body.execution ?? execution;
      view = withWeights(viewFromConfig(config, { huntBackup: huntBackup() }), weightsFromConfig(config)); saved = clone(view);
      // configure_supply_policy confirms supply only, never the saved combat intent.
      status = '已儲存；' + executionScopeText(body.execution);
      if (notices.includes('NO_ATTACK_SKILL_FALLBACK_MELEE')) status += '；沒有啟用的攻擊技能，已改為只用普攻';
      tone = 'is-ok';
      if (body.avoidApply) await followAvoidApply(body.avoidApply, scope, lists);
    } catch (error) {
      if (!scope.isCurrent()) return;
      const unknown = !error.status || error.status >= 500;
      if (!unknown) pendingSave = null;
      status = unknown ? '設定結果未定，請勿重複送出' : '設定未儲存：' + error.message; tone = unknown ? 'is-warn' : 'is-error';
      // 409 revision conflict: rebase onto the server's current config, keep the player's edits for another save.
      if (error.conflict) {
        try {
          const latest = Number.isSafeInteger(error.body?.config?.revision) ? error.body.config : (await api.getConfig(scope)).config;
          if (!scope.isCurrent()) return;
          readFarmWarnings({});
          config = latest;
          saved = withWeights(viewFromConfig(config, { huntBackup: huntBackup() }), weightsFromConfig(config)); tone = 'is-warn';
        } catch { /* keep the error status */ }
      }
    }
    if (scope.isCurrent()) { busy = Boolean(pendingSave); render(); }
  }

  root.addEventListener('input', (event) => {
    if (!current()) return;
    const target = event.target;
    if (target.type !== 'range' || !view) return;
    if (target.dataset.sw) {
      if (!weightsEnabled()) return;
      // G8L-222 (22:08): step from the current weights so other sliders only stay or shrink within a gesture.
      view.supplyWeights = allocate(view.supplyWeights, target.dataset.sw, toBp(target.value), weightState().budget);
      syncWeightDom(root, weightState()); return;
    }
    const value = Number(target.value); set(target.dataset.k, value);
    if (target.dataset.k === 'supply.weight' && weightsEnabled()) {
      view.supplyWeights = fitToBudget(view.supplyWeights, weightState().budget);
      syncWeightDom(root, weightState());
    }
    paintRange(target);
    target.nextElementSibling.textContent = value + target.dataset.unit;
  }, {signal: lifetime.signal});
  root.addEventListener('change', (event) => {
    if (!current()) return;
    const target = event.target;
    if (target.type === 'range') { render(); return; }
    if (target.dataset.swn && view) {
      if (!weightsEnabled()) return;
      view.supplyWeights = allocate(view.supplyWeights, target.dataset.swn, toBp(target.value), weightState().budget); render(); return;
    }
    if (target.type === 'checkbox' && target.dataset.k) { set(target.dataset.k, target.checked); render(); }
  }, {signal: lifetime.signal});
  root.addEventListener('toggle', (event) => { const node = event.target; if (current() && node.dataset?.adv) ui.open[node.dataset.adv] = node.open; }, {capture: true, signal: lifetime.signal});
  const onClick = (event) => {
    if (!current()) return;
    if (event.target.matches?.('[data-sheet-backdrop]')) { ui.sheet = null; render(); return; }
    const button = event.target.closest('button'); if (!button || !view || button.disabled) return;
    const d = button.dataset;
    if (d.basicSave !== undefined && needsAttack && editable() && !busy && !changedSettingCount(saved, view)) {
      void save(true); return;
    }
    if (d.tab) ui.tab = d.tab;
    else if (d.step) set(d.k, Math.min(Number(d.max), Math.max(Number(d.min), get(d.k) + Number(d.step))));
    else if (d.v !== undefined && d.k) {
      if (d.k === 'combat.backupId') {
        if (!huntBackup()) return;
        setBackupSkill(view.combat, d.v);
      } else set(d.k, d.n === '1' ? Number(d.v) : d.v);
    }
    else if (d.sheet) { ui.sheet = d.sheet; ui.moved = ''; if (MOB_LISTS[d.sheet]) void loadAvoidRows(); }
    else if (d.closeSheet !== undefined) ui.sheet = null;
    else if (d.remove) view.combat[d.remove].splice(Number(d.index), 1);
    else if (d.unkeep) view.supply.keepExtra = view.supply.keepExtra.filter((id) => id !== Number(d.unkeep));
    else if (d.pick === 'attack') {
      const skill = attackCandidates().find(entry => entry.id === Number(d.id));
      if (!skill) return;
      addAttackSkill(view.combat, skill, skill.learned, ctx().classId);
      ui.sheet = null;
    }
    else if (d.pick === 'recovery') { view.combat.recoverySkills.push({ skillId: Number(d.id), level: Number(d.level) || 1, enabled: true, hp: 60 }); ui.sheet = null; }
    else if (d.unavoid) view.combat.avoid = view.combat.avoid.filter((id) => id !== Number(d.unavoid));
    else if (d.unpriority) view.combat.priority = view.combat.priority.filter((id) => id !== Number(d.unpriority));
    else if (MOB_LISTS[d.pick]) { const id = Number(d.id); const list = view.combat[d.pick]; const at = list.indexOf(id);
      const other = MOB_LISTS[d.pick].other; ui.moved = '';
      if (at >= 0) list.splice(at, 1);
      else if (list.length < AVOID_MOB_LIMIT && !mobInfo.get(id)?.isMvp) {
        list.push(id);
        if (view.combat[other].includes(id)) {
          view.combat[other] = view.combat[other].filter((entry) => entry !== id);
          ui.moved = '「' + monsterName(id, mobInfo.get(id)?.name) + '」已從' + MOB_LISTS[other].name + '移到' + MOB_LISTS[d.pick].name + '（同一隻怪只能在其中一邊）';
        }
      } }
    else if (d.pick === 'keep') { const id = Number(d.id); const list = view.supply.keepExtra; const at = list.indexOf(id); if (at >= 0) list.splice(at, 1); else list.push(id); }
    else if (d.reset !== undefined) view = withWeights(defaultHuntView(), {});
    else if (d.save !== undefined) { void save(); return; }
    else return;
    render();
  };
  root.addEventListener('click', onClick, {signal: lifetime.signal});
  // CSP forbids inline handlers; image errors do not bubble, so listen in capture.
  const onIconError = (event) => {
    if (!current()) return;
    const img = event.target;
    if (!(img instanceof HTMLImageElement) || !img.hasAttribute('data-hs-ico')) return;
    img.parentNode?.classList.add('is-empty');
    img.remove();
  };
  root.addEventListener('error', onIconError, {capture: true, signal: lifetime.signal});
  sheetHost.addEventListener('error', onIconError, {capture: true, signal: lifetime.signal});
  sheetHost.addEventListener('click', onClick, {signal: lifetime.signal});
  if (account.signal?.aborted) dispose();
  // Keep edits with their original revision. Never reuse a stale request or resubmit a save.
  function draft(id) {
    if (!Number.isSafeInteger(id) || id <= 0 || id !== characterId || !view || !saved ||
        (!pendingSave && !changedSettingCount(saved, view))) return null;
    return { config, execution, view, saved, facts, catalog, farmWarnings, needsAttack, pendingSave, tab: ui.tab };
  }
  function restore(data) {
    ({ config, execution, view, saved, facts, catalog, farmWarnings, needsAttack, pendingSave } = data);
    ui.tab = data.tab;
    busy = Boolean(pendingSave);
    status = busy ? '設定結果未定，請勿重複送出' : '已保留尚未儲存的設定';
    tone = 'is-warn';
    render();
  }
  return { load, dispose, paintPotions, paintSkills, characterId, draft, restore };
}

async function mount(root, options = {}) {
  if (!root || options.scope?.isCurrent?.() === false) return;
  const previous = mounts.get(root);
  previous?.dispose();
  const instance = create(root, options.getContext, options.adapter, options.scope);
  mounts.set(root, instance);
  root.dataset.huntSettingsMounted = 'true';
  const draft = previous?.draft(instance.characterId);
  if (draft) instance.restore(draft);
  else await instance.load();
}

function unmount(root) {
  mounts.get(root)?.dispose();
  mounts.delete(root);
}
window.GhostIslandHuntSettings = Object.freeze({ mount, unmount, potions: (root) => mounts.get(root)?.paintPotions(), skills: (root) => mounts.get(root)?.paintSkills() });
window.dispatchEvent(new Event('ghost-island-hunt-settings-ready'));
