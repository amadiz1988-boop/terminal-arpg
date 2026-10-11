// Hunt Settings V3 player UI. Presentation and intent only: the server's
// /api/config admission, Native policy and rAthena remain authoritative.
import { clone } from './config-schema.mjs';
import { ATTACK_STYLES, BUFF_POTIONS, DEATH_GUARD_WINDOWS, HEAL_POTIONS, LIMITS, ammoForClass, applyViewToConfig,
  changedSettingCount, defaultHuntView, viewFromConfig } from './hunt-settings-model.mjs';

const ITEM = (name) => '/ro/client/items/' + name + '.png';
const SKILL = (handle) => '/ro/client/skills/' + handle + '.png';
const esc = (value) => String(value ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const B = 'ro-ui-primitive'; // Opts out of the generic glass button skin; hs-* supplies the look.
let skillTreePromise;
const loadSkillTree = () => (skillTreePromise ??= fetch('/ro/data/skill-trees.json', { cache: 'force-cache' })
  .then((response) => (response.ok ? response.json() : null)).catch(() => null));

function itemIconPath(itemId) {
  const indexed = window.roAssetResolver?.resolveItemAsset?.({ itemId: Number(itemId) });
  if (indexed?.assetStatus === 'ready' && indexed.asset?.webPath) return indexed.asset.webPath;
  const known = [...HEAL_POTIONS, ...BUFF_POTIONS].find((item) => item.id === Number(itemId));
  if (known) return known.icon ? ITEM(known.icon) : null;
  if (Number(itemId) === 601) return ITEM('Wing_Of_Fly');
  if (Number(itemId) === 602) return ITEM('Wing_Of_Butterfly');
  return window.roAssetResolver?.resolveItemAsset?.({ itemId: Number(itemId) })?.asset?.webPath ?? null;
}
const ico = (src, sym) => src
  ? '<span class="hs-ico"><img src="' + esc(src) + '" alt="" onerror="this.parentNode.classList.add(\'is-empty\');this.remove()"></span>'
  : sym ? '<span class="hs-ico is-sym">' + sym + '</span>' : '<span class="hs-ico is-empty"></span>';

function create(root, getContext) {
  const ui = { tab: 'combat', open: { combat: false, supply: false }, sheet: null };
  let config = null; let execution = null; let view = null; let saved = null;
  let status = '正在讀取角色設定…'; let tone = ''; let busy = true; let tree = null;
  // backdrop-filter on the glass window becomes the containing block for
  // position:fixed, so the bottom sheet lives on <body> to cover the viewport.
  const sheetHost = document.createElement('div');
  sheetHost.className = 'hunt-settings hs-sheet-host';
  document.body.append(sheetHost);

  const ctx = () => { try { return getContext?.() ?? {}; } catch { return {}; } };
  // Mirrors configCapability(): config-capabilities.mjs reaches node:fs through
  // attack-skill-profile.mjs and cannot load in the browser. The server re-checks.
  const editable = () => execution?.capabilities?.['supply.enabled'] === 'SUPPORTED' &&
    (execution?.applied === true || execution?.editable === true);
  // HUNT_SETTINGS_V3 Native safety is attested separately by the server.
  const safety = () => editable() && execution?.capabilities?.['combat.huntSafety'] === 'SUPPORTED';
  const get = (path) => path.split('.').reduce((node, key) => node?.[key], view);
  const set = (path, value) => { const keys = path.split('.'); const last = keys.pop(); keys.reduce((node, key) => node[key], view)[last] = value; };
  const jobSkills = () => {
    const { classId, skills = [] } = ctx();
    const job = tree?.jobs?.[String(Number(classId))];
    const learned = new Map(skills.map((skill) => [String(skill.handle), Number(skill.level) || 0]));
    return (job?.skills ?? []).map((skill) => ({ ...skill, learned: learned.get(skill.handle) ?? 0 }));
  };
  const skillInfo = (id) => {
    for (const job of Object.values(tree?.jobs ?? {})) {
      const skill = job.skills?.find((entry) => Number(entry.id) === Number(id));
      if (skill) return skill;
    }
    return { id, handle: '', name: '技能 #' + id, maxLevel: 10 };
  };

  // Controls --------------------------------------------------------------
  const row = ({ icon, sym, title, sub = '', ctl = '', below = '', cls = '' }) =>
    '<div class="hs-row' + (below ? ' is-stack' : '') + (cls ? ' ' + cls : '') + '">' + ico(icon, sym) +
    '<div class="hs-txt"><b>' + title + '</b>' + (sub ? '<small>' + sub + '</small>' : '') + '</div>' +
    '<div class="hs-ctl">' + ctl + '</div>' + (below ? '<div class="hs-below">' + below + '</div>' : '') + '</div>';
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

  function combatPanel() {
    const c = view.combat;
    const general = [
      group('戰鬥方式'),
      row({ sym: '⚔', title: '攻擊方式', sub: c.style === 'MELEE_DAMAGE' ? '只用武器普攻' : '依進階設定的攻擊技能施放', below: seg('combat.style', ATTACK_STYLES) }),
      group('回復'),
      row({ icon: ITEM('Red_Potion'), title: 'HP 低於時喝藥水', sub: '背包中能喝的回復藥水都會使用', below: slider('combat.potionHp', LIMITS.potionHp, '%') }),
      row({ sym: '⇅', title: '藥水使用順序', below: seg('combat.potionOrder', [['cheap', '先喝便宜的'], ['strong', '先喝回復多的']]) }),
      group('找怪'),
      row({ icon: ITEM('Wing_Of_Fly'), title: '用蒼蠅翅膀找怪', sub: '附近沒有怪物時瞬移', ctl: sw('combat.flySearch') }),
      ...(safety() ? [
        group('脫離與保護'),
        row({ icon: ITEM('Wing_Of_Butterfly'), title: 'HP 危急時用蝴蝶翅膀', sub: '回世界樹補給後自動返回', ctl: sw('combat.butterfly.on'),
          below: c.butterfly.on ? slider('combat.butterfly.hp', LIMITS.butterflyHp, '%') : '' }),
        row({ icon: ITEM('Wing_Of_Fly'), title: '被圍攻時用蒼蠅翅膀', sub: '同時攻擊我的怪物達到數量', ctl: sw('combat.flyMob.on'),
          below: c.flyMob.on ? stepper('combat.flyMob.count', LIMITS.mobCount, ' 隻') : '' }),
        row({ sym: '☠', title: '遇到 MVP 自動避開', sub: '不攻擊 MVP，被 MVP 盯上時瞬移', ctl: sw('combat.mvpAvoid') }),
      ] : []),
      group('死亡處理'),
      row({ sym: '✝', title: '死亡後自動回補', sub: '回世界樹補給後返回掛機地圖', cls: 'is-locked', ctl: '固定' }),
      ...(safety() ? [
        row({ sym: '⏸', title: '頻繁死亡時停止掛機', ctl: sw('combat.deathGuard.on'),
          sub: c.deathGuard.on ? c.deathGuard.window + ' 分鐘內死亡 ' + c.deathGuard.count + ' 次，留在世界樹待機' : '關閉後會一直回補再出發',
          below: c.deathGuard.on ? stepper('combat.deathGuard.count', LIMITS.deathCount, ' 次') +
            chips('combat.deathGuard.window', DEATH_GUARD_WINDOWS.map((value) => [value, value + ' 分'])) : '' }),
        group('輔助藥水'),
        ...BUFF_POTIONS.map((potion) => row({ icon: itemIconPath(potion.id), title: potion.name,
          sub: view.supply.buy[potion.id] > 0 ? '效果消失時自動補喝' : '補給清單數量為 0，請在補給頁設定購買',
          ctl: sw('combat.buffs.' + potion.id) })),
      ] : []),
      '<p class="hs-note">' + (safety() ? '職業能否使用輔助藥水由伺服器判定。' : '') + '戰利品由全伺服器自動拾取，不需設定。</p>',
    ].join('');
    const candidates = jobSkills();
    const attackRows = c.attackSkills.map((skill, index) => {
      const info = skillInfo(skill.skillId);
      const max = Math.max(1, candidates.find((entry) => Number(entry.id) === skill.skillId)?.learned || info.maxLevel || 10);
      return row({ icon: info.handle ? SKILL(info.handle) : null, sym: '✦', title: esc(info.name) + ' Lv ' + skill.level, sub: 'SP 高於 ' + skill.sp + '% 時施放',
        ctl: sw('combat.attackSkills.' + index + '.enabled'),
        below: stepper('combat.attackSkills.' + index + '.level', [1, max, 1]) +
          chips('combat.attackSkills.' + index + '.sp', LIMITS.skillSp.map((value, i) => [value, (i ? '' : 'SP ') + value + '%'])) +
          '<button type="button" class="hs-chip is-remove ' + B + '" data-remove="attackSkills" data-index="' + index + '">移除</button>' });
    }).join('');
    const recoveryRows = c.recoverySkills.map((skill, index) => {
      const info = skillInfo(skill.skillId);
      return row({ icon: info.handle ? SKILL(info.handle) : null, sym: '✚', title: esc(info.name), sub: 'HP 低於 ' + skill.hp + '% 時施放',
        ctl: sw('combat.recoverySkills.' + index + '.enabled'),
        below: chips('combat.recoverySkills.' + index + '.hp', LIMITS.recoveryHp.map((value, i) => [value, (i ? '' : 'HP ') + value + '%'])) +
          '<button type="button" class="hs-chip is-remove ' + B + '" data-remove="recoverySkills" data-index="' + index + '">移除</button>' });
    }).join('');
    const canAttack = candidates.some((skill) => skill.learned > 0 && ['attack', 'attackSelf'].includes(skill.automationMode) && !c.attackSkills.some((row) => row.skillId === Number(skill.id)));
    const canRecover = candidates.some((skill) => skill.learned > 0 && skill.automationMode === 'selfRecovery' && !c.recoverySkills.some((row) => row.skillId === Number(skill.id)));
    const adv = [
      group('攻擊技能（由上往下優先）'),
      attackRows || '<p class="hs-note">尚未設定攻擊技能，會使用普攻。</p>',
      canAttack && c.attackSkills.length < 8 ? '<div class="hs-add"><button type="button" class="hs-pill ' + B + '" data-sheet="attack">＋ 加入攻擊技能</button></div>' : '',
      group('自身回復技能'),
      recoveryRows || '<p class="hs-note">尚未設定回復技能。</p>',
      canRecover && c.recoverySkills.length < 8 ? '<div class="hs-add"><button type="button" class="hs-pill ' + B + '" data-sheet="recovery">＋ 加入回復技能</button></div>' : '',
    ].join('');
    return card('一般設定', '', general) + advanced('combat', '技能', adv);
  }

  function keepChips() {
    const { classId } = ctx(); const ammo = ammoForClass(classId); const list = [];
    list.push([ITEM('Wing_Of_Fly'), '蒼蠅翅膀'], [ITEM('Wing_Of_Butterfly'), '蝴蝶翅膀']);
    if (ammo) list.push([ITEM(ammo.icon), ammo.name]);
    for (const potion of HEAL_POTIONS) list.push([itemIconPath(potion.id), potion.name]);
    if (safety()) for (const potion of BUFF_POTIONS)
      if (view.combat.buffs[potion.id] || view.supply.buy[potion.id] > 0) list.push([itemIconPath(potion.id), potion.name]);
    return list.map(([src, name]) => '<span class="hs-chip is-lock">' + (src ? '<img src="' + src + '" alt="">' : '') + esc(name) + '</span>').join('');
  }
  const inventoryName = (id) => ctx().inventory?.find((item) => Number(item.itemId) === Number(id))?.name ?? '道具 #' + id;

  function supplyPanel() {
    const s = view.supply; const ammo = ammoForClass(ctx().classId);
    const buyRows = [...HEAL_POTIONS, ...(safety() ? BUFF_POTIONS : [])].map((potion) => row({ icon: itemIconPath(potion.id),
      title: potion.name, sub: HEAL_POTIONS.includes(potion) ? '回復類：補到這個數量' : '輔助類：回世界樹時順便補',
      ctl: stepper('supply.buy.' + potion.id, LIMITS.buy) })).join('');
    const extra = s.keepExtra.map((id) => '<button type="button" class="hs-chip ' + B + '" data-unkeep="' + id + '" aria-pressed="true">' +
      (itemIconPath(id) ? '<img src="' + esc(itemIconPath(id)) + '" alt="">' : '') + esc(inventoryName(id)) + ' ✕</button>').join('');
    const general = [
      row({ sym: '⟳', title: '自動回世界樹補給', sub: '條件達成就補給，完成後回到掛機地圖', ctl: sw('supply.enabled') }),
      group('何時補給'),
      row({ icon: ITEM('Red_Potion'), title: '回復藥水少於', below: stepper('supply.potionBelow', LIMITS.potionBelow, ' 瓶'),
        sub: safety() ? '紅、橙、黃、白等所有回復藥水合計' : '有購買的回復藥水任一種低於此數量' }),
      row({ sym: '⚖', title: '負重達到', sub: '70% 以上 HP／SP 不會自然回復・90% 以上無法攻擊', below: slider('supply.weight', LIMITS.weight, '%') }),
      group('補給清單 · 世界樹商店'),
      buyRows,
      '<p class="hs-note">數量是「補到幾瓶」。價格與 Zeny 以商店結算為準。</p>',
      safety() ? row({ sym: 'Z', title: 'Zeny 不足時', sub: '買不起補給品就停止掛機，留在世界樹待機', cls: 'is-locked', ctl: '待機' }) : '',
      group('固定持有 · 不需購買'),
      row({ icon: ITEM('Wing_Of_Fly'), title: '蒼蠅翅膀', sub: '伺服器配發・不消耗・0 重量', cls: 'is-locked', ctl: '持有 ✓' }),
      row({ icon: ITEM('Wing_Of_Butterfly'), title: '蝴蝶翅膀', sub: '伺服器配發・不消耗・0 重量', cls: 'is-locked', ctl: '持有 ✓' }),
      ammo ? row({ icon: ITEM(ammo.icon), title: ammo.name, sub: '不消耗・0 重量・至少持有 1 個並裝備', cls: 'is-locked', ctl: '需裝備' }) : '',
      group('戰利品'),
      row({ sym: '▣', title: '其他戰利品自動存倉', sub: '回世界樹時一併存入倉庫', ctl: sw('supply.storeLoot') }),
      '<div class="hs-row is-stack"><span class="hs-ico is-sym">✓</span><div class="hs-txt"><b>不存倉（自動保留）</b><small>補給品與戰鬥用品</small></div><div></div><div class="hs-below"><div class="hs-chips">' + keepChips() + '</div></div></div>',
    ].join('');
    const adv = [
      group('另外不存倉的物品'),
      '<div class="hs-row' + (extra ? ' is-stack' : '') + '"><span class="hs-ico is-sym">＋</span><div class="hs-txt"><b>指定保留</b><small>' + (s.keepExtra.length ? '以下物品留在身上' : '尚未指定') +
        '</small></div><div class="hs-ctl"><button type="button" class="hs-pill ' + B + '" data-sheet="keep">選擇</button></div>' + (extra ? '<div class="hs-below"><div class="hs-chips">' + extra + '</div></div>' : '') + '</div>',
      group('其他補給條件'),
      row({ sym: '▦', title: '背包物品格數達到', sub: '背包上限 100 格', ctl: sw('supply.slotOn'), below: s.slotOn ? slider('supply.slots', LIMITS.slots, ' 格') : '' }),
      '<p class="hs-note">自動補給只存倉、不販售。要賣東西請自行到商店。</p>',
    ].join('');
    return card('一般設定', '', general) + advanced('supply', '存倉・背包', adv);
  }

  function summary() {
    const c = view.combat; const s = view.supply;
    const parts = ['HP&lt;<b>' + c.potionHp + '%</b> 喝水'];
    parts.push(s.enabled ? '藥水&lt;<b>' + s.potionBelow + '</b> 瓶或負重 <b>' + s.weight + '%</b> 回世界樹補給' : '<b>不自動補給</b>');
    return parts.join('・');
  }

  function sheet() {
    if (!ui.sheet) return '';
    let title = ''; let items = [];
    if (ui.sheet === 'attack' || ui.sheet === 'recovery') {
      const recovery = ui.sheet === 'recovery';
      const taken = new Set((recovery ? view.combat.recoverySkills : view.combat.attackSkills).map((row) => row.skillId));
      title = recovery ? '加入回復技能' : '加入攻擊技能';
      items = jobSkills().filter((skill) => skill.learned > 0 && !taken.has(Number(skill.id)) &&
        (recovery ? skill.automationMode === 'selfRecovery' : ['attack', 'attackSelf'].includes(skill.automationMode)))
        .map((skill) => '<button type="button" class="hs-pick ' + B + '" data-pick="' + ui.sheet + '" data-id="' + skill.id + '" data-level="' + skill.learned + '">' +
          row({ icon: SKILL(skill.handle), title: esc(skill.name), sub: '已學 Lv ' + skill.learned, ctl: '<span class="hs-check"></span>' }) + '</button>');
      if (!items.length) items = ['<p class="hs-note">沒有可加入的技能。</p>'];
    } else {
      title = '選擇不存倉物品';
      const fixed = new Set([...HEAL_POTIONS.map((potion) => potion.id), 601, 602]);
      const seen = new Map();
      for (const item of ctx().inventory ?? []) {
        const id = Number(item.itemId);
        if (!Number.isSafeInteger(id) || id <= 0 || fixed.has(id) || item.equipped) continue;
        seen.set(id, item.name ?? '道具 #' + id);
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
    if (!view) { root.innerHTML = '<div class="hunt-settings"><p class="hs-status ' + tone + '">' + esc(status) + '</p></div>'; return; }
    const dirty = changedSettingCount(saved, view);
    const locked = !editable();
    root.innerHTML = '<div class="hunt-settings' + (locked ? ' is-readonly' : '') + '">' +
      '<p class="hs-summary">' + summary() + '</p>' +
      '<div class="hs-seg is-main" role="radiogroup">' + [['combat', '戰鬥'], ['supply', '補給']].map(([key, label]) =>
        '<button type="button" class="' + B + '" role="radio" data-tab="' + key + '" aria-checked="' + (ui.tab === key) + '">' + label + '</button>').join('') + '</div>' +
      (ui.tab === 'combat' ? combatPanel() : supplyPanel()) +
      '<div class="hs-savebar"><span class="hs-status ' + (dirty ? 'is-dirty' : tone) + '">' + esc(dirty ? '已變更 ' + dirty + ' 項，尚未儲存' : status) + '</span>' +
      '<button type="button" class="hs-pill ' + B + '" data-reset' + (locked || busy ? ' disabled' : '') + '>恢復預設</button>' +
      '<button type="button" class="hs-pill is-blue ' + B + '" data-save' + (locked || busy || !dirty ? ' disabled' : '') + '>儲存設定</button></div></div>';
    sheetHost.innerHTML = sheet();
    // The page CSP drops inline style attributes, so the slider fill is set through CSSOM.
    root.querySelectorAll('input[type="range"]').forEach(paintRange);
  }

  async function load() {
    busy = true; render();
    try {
      const [response, skillTree] = await Promise.all([fetch('/api/config', { credentials: 'same-origin' }), loadSkillTree()]);
      tree = skillTree;
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(payload?.error || 'HTTP ' + response.status);
      config = payload.config; execution = payload.execution;
      view = viewFromConfig(config); saved = clone(view);
      status = editable() ? '設定在下次開始掛機時生效' : '角色由伺服器代理控制時才能修改設定'; tone = editable() ? '' : 'is-warn';
    } catch (error) {
      status = '設定讀取失敗：' + error.message; tone = 'is-error';
    }
    busy = false; render();
  }

  async function save() {
    const { config: next, notices } = applyViewToConfig(config, view, { huntSafety: safety() });
    busy = true; status = '正在儲存…'; tone = ''; render();
    try {
      const response = await fetch('/api/config', { method: 'PUT', credentials: 'same-origin', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ config: next, expectedRevision: config.revision }) });
      const body = await response.json().catch(() => ({}));
      if (!response.ok) {
        const paths = (body?.details ?? []).map((entry) => entry.path).filter(Boolean);
        throw new Error((body?.error || 'HTTP ' + response.status) + (paths.length ? '（' + paths.join('、') + '）' : ''));
      }
      config = body.config; execution = body.execution ?? execution;
      view = viewFromConfig(config); saved = clone(view);
      status = body.execution?.applied ? '已儲存並套用到目前掛機' : '已儲存，下次開始掛機時生效';
      if (notices.includes('NO_ATTACK_SKILL_FALLBACK_MELEE')) status += '；沒有啟用的攻擊技能，已改為只用普攻';
      tone = 'is-ok';
    } catch (error) {
      status = '設定未儲存：' + error.message; tone = 'is-error';
    }
    busy = false; render();
  }

  root.addEventListener('input', (event) => {
    const target = event.target;
    if (target.type !== 'range' || !view) return;
    const value = Number(target.value); set(target.dataset.k, value);
    paintRange(target);
    target.nextElementSibling.textContent = value + target.dataset.unit;
  });
  root.addEventListener('change', (event) => {
    const target = event.target;
    if (target.type === 'range') { render(); return; }
    if (target.type === 'checkbox' && target.dataset.k) { set(target.dataset.k, target.checked); render(); }
  });
  root.addEventListener('toggle', (event) => { const node = event.target; if (node.dataset?.adv) ui.open[node.dataset.adv] = node.open; }, true);
  const onClick = (event) => {
    if (event.target.matches?.('[data-sheet-backdrop]')) { ui.sheet = null; render(); return; }
    const button = event.target.closest('button'); if (!button || !view || button.disabled) return;
    const d = button.dataset;
    if (d.tab) ui.tab = d.tab;
    else if (d.step) set(d.k, Math.min(Number(d.max), Math.max(Number(d.min), get(d.k) + Number(d.step))));
    else if (d.v !== undefined && d.k) set(d.k, d.n === '1' ? Number(d.v) : d.v);
    else if (d.sheet) ui.sheet = d.sheet;
    else if (d.closeSheet !== undefined) ui.sheet = null;
    else if (d.remove) view.combat[d.remove].splice(Number(d.index), 1);
    else if (d.unkeep) view.supply.keepExtra = view.supply.keepExtra.filter((id) => id !== Number(d.unkeep));
    else if (d.pick === 'attack') { view.combat.attackSkills.push({ skillId: Number(d.id), level: Number(d.level) || 1, enabled: true, sp: 30 }); ui.sheet = null; }
    else if (d.pick === 'recovery') { view.combat.recoverySkills.push({ skillId: Number(d.id), level: Number(d.level) || 1, enabled: true, hp: 60 }); ui.sheet = null; }
    else if (d.pick === 'keep') { const id = Number(d.id); const list = view.supply.keepExtra; const at = list.indexOf(id); if (at >= 0) list.splice(at, 1); else list.push(id); }
    else if (d.reset !== undefined) view = defaultHuntView();
    else if (d.save !== undefined) { void save(); return; }
    else return;
    render();
  };
  root.addEventListener('click', onClick);
  sheetHost.addEventListener('click', onClick);
  return { load };
}

async function mount(root, options = {}) {
  if (!root) return;
  const instance = create(root, options.getContext);
  root.dataset.huntSettingsMounted = 'true';
  await instance.load();
}

window.GhostIslandHuntSettings = Object.freeze({ mount });
window.dispatchEvent(new Event('ghost-island-hunt-settings-ready'));
