// G8L-211 M10: character header, job change, equipment, services, loot, moved verbatim from app.js (declarations only).
// Classic script loaded right before app.js and listed before it in scripts/lib/player-page-source.mjs; every top-level
// statement (wiring, timers, boot) stays in app.js, so nothing runs in a new order. Functions read app.js state when called.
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
// 能力: six rows, made once and only refilled after that, so a held key stays under the finger while its number climbs. The numbers are the server's
// plus the plan (statPlanFor); nothing here is sent before 套用. Legacy WinStats: a bonus of 0 is not shown, a negative one is.
function drawStatRows(list, state, bonuses, plan, valid) {
  if (!list.childElementCount) list.replaceChildren(...Object.entries(statNames).map(([key, name]) => {
    const row = document.createElement('div');
    row.dataset.statRow = key;
    row.innerHTML = `<span>${name} <small>${key.toUpperCase()}</small></span><u><i></i></u><b><output></output><s></s></b><span class="cs-step">` +
      `<button type="button" data-stat-less="${key}" aria-label="${name}減 1">−</button><button type="button" data-stat="${key}" aria-label="${name}加 1">＋</button></span><small></small>`;
    return row;
  }));
  for (const row of list.children) {
    const key = row.dataset.statRow, base = finiteNumber(state[key]) && Number(state[key]) >= 1 ? Number(state[key]) : null,
      planned = plan.count[key] ?? 0, value = base === null ? null : base + planned, cost = value === null ? null : statCost(value),
      bonus = finiteNumber(bonuses[key]) ? Number(bonuses[key]) : 0, [less, more] = row.querySelectorAll('button');
    row.classList.toggle('is-planned', planned > 0);
    row.querySelector('i').style.width = `${Math.min(100, ((value ?? 0) / statCap) * 100)}%`;
    row.querySelector('output').textContent = value ?? '—';
    row.querySelector('s').textContent = !bonus ? '' : bonus > 0 ? `+${bonus}` : `−${-bonus}`;
    row.lastElementChild.textContent = cost === null ? '未同步' : value >= statCap ? '已滿' : `需 ${cost} 點`;
    less.disabled = plan.busy || !planned;
    more.disabled = !valid || plan.busy || cost === null || value >= statCap || !(plan.left >= cost);
  }
  $('#statusPointValue').textContent = plan.left ?? '—';
  $('#points').textContent = plan.used ? `（原本 ${state.statusPoint}）` : '';
  const small = document.createElement('small');
  small.textContent = plan.busy ? '正在套用' : plan.used ? `共用 ${plan.used} 點，還沒生效` : '按「套用」才生效，長按可連續加。';
  $('#statPlanText').replaceChildren(plan.rows.length ? statPlanWords(plan.rows) : '按 ＋ 先排好', small);
  $('#statPlanClear').disabled = $('#statPlanApply').disabled = plan.busy || !plan.rows.length;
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
  if (globalThis.hallOwed?.('character', () => setCharacter(c, derived))) return;
  const statState = { ...Object.fromEntries(characterBaseStatKeys.map(key => [key, derived?.[key] ?? c[key]])), statusPoint: availableStatusPoints },
    plan = statPlanFor(statState),
    bonuses = Object.fromEntries(characterBaseStatKeys.map(key => [key, derived?.[`${key}Bonus`]]));
  // g211-fps-main: the rows are built again only when a number on them changed (a push comes about three times a second while farming).
  const statList = $('#stats'), statRows = JSON.stringify([payloadValid, statState, bonuses, plan]);
  if (statList.rowsDrawn !== statRows) drawStatRows(statList, statState, bonuses, plan, payloadValid);
  statList.rowsDrawn = statRows;
  const statNumber = (field) =>
      finiteNumber(derived?.[field]) ? Number(derived[field]) : null,
    pair = (left, right) =>
      left === null || right === null ? '—' : !right ? left : [left, right > 0 ? `+${right}` : `−${-right}`],
    details = derived
      ? [
          ['attack', '攻擊', pair(statNumber('attack'), statNumber('attackBonus'))],
          ['def', '防禦', pair(statNumber('def'), statNumber('defBonus'))],
          ['matk', '魔攻', pair(statNumber('matk'), statNumber('matkBonus'))],
          ['mdef', '魔防', pair(statNumber('mdef'), statNumber('mdefBonus'))],
          ['hit', '命中', statNumber('hit') ?? '—'],
          ['flee', '迴避', pair(statNumber('flee'), statNumber('fleeBonus'))],
          ['critical', '爆擊', statNumber('critical') ?? '—'],
          ['aspd', '攻速', statNumber('aspd') ?? '—'],
        ].filter(([, , value]) => value !== '—') // a figure the server has not sent is left out, not drawn as a dash
      : null;
  const derivedList = $('#derivedStats'), derivedRows = JSON.stringify(details);
  if (derivedList.rowsDrawn !== derivedRows) derivedList.replaceChildren(
    ...(
      details ?? [
        ['attack', '攻擊', '同步中'],
        ['def', '防禦', '同步中'],
        ['matk', '魔攻', '同步中'],
        ['mdef', '魔防', '同步中'],
        ['hit', '命中', '同步中'],
        ['flee', '迴避', '同步中'],
        ['critical', '爆擊', '同步中'],
        ['aspd', '攻速', '同步中'],
      ]
    ).map(([key, label, value]) => {
      const row = document.createElement('div');
      row.dataset.derivedRow = key;
      const name = document.createElement('span');
      name.textContent = label;
      const amount = document.createElement('b');
      if (Array.isArray(value)) {
        const bonus = document.createElement('s');
        bonus.textContent = value[1];
        amount.append(`${value[0]} `, bonus);
      } else amount.textContent = value;
      row.append(name, amount);
      return row;
    }),
  );
  derivedList.rowsDrawn = derivedRows;
  derivedList.hidden = details?.length === 0;
  $('#skillPoints').textContent =
    `剩餘技能點 ${derived?.skillPoint ?? c.skillPoint ?? '—'}`;
  renderSkillTree(c, derived);
  drawEquipmentStats(statState, bonuses, details, derived);
  renderJobChange(c, derived);
}

// 裝備 page: the same numbers as 能力 and 基本訊息, where the player changes what makes them. Points already planned but not applied are not counted.
function drawEquipmentStats(stats, bonuses, details, derived) {
  const list = $('#equipmentStats');
  if (!list) return;
  const shown = value => finiteNumber(value) ? Number(value) : '—';
  const lead = details?.length ? details.slice(0, 2).map(([, label, value]) => [label, value]) : characterBaseStatKeys.slice(0, 3).map(key => [statNames[key], shown(stats[key])]);
  const rows = JSON.stringify([
    ...characterBaseStatKeys.map(key => [statNames[key], bonuses[key] ? [shown(stats[key]), bonuses[key] > 0 ? `+${bonuses[key]}` : `−${-bonuses[key]}`] : shown(stats[key])]),
    ...(details ?? []).map(([, label, value]) => [label, value]),
    ['生命', `${shown(derived?.hp)}/${shown(derived?.maxHp)}`], ['魔力', `${shown(derived?.sp)}/${shown(derived?.maxSp)}`],
    ['能力點', shown(stats.statusPoint)], ...($('#skills')?.classList.contains('is-complete') ? [] : [['技能點', shown(derived?.skillPoint)]]), // every skill full: 技能 hides them too
  ]);
  if (list.rowsDrawn === rows) return;
  list.rowsDrawn = rows;
  $('#gearStatsToggle > b').textContent = lead.map(([label, value]) => `${label}\u00a0${[value].flat().join('')}`).join('　');
  list.replaceChildren(...JSON.parse(rows).map(([label, value]) => {
    const row = document.createElement('div'), amount = document.createElement('b'), [number, bonus] = [value].flat();
    amount.textContent = number;
    if (bonus) amount.append(Object.assign(document.createElement('s'), { textContent: bonus }));
    row.append(label, amount);
    return row;
  }));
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
// The client's skill text taken apart, every line kept: 系列／類型／對象 are the tags, "[Lv n] : ..." the ranks (a line without a mark goes on with the rank above).
// 習得條件 is left out: the server's own requirement table is shown instead.
function skillText(skill) {
  const tags = [], body = [], ranks = [], lines = String(skill.description ?? '').split('\n').map(line => line.trim()).filter(line => line && line !== '_');
  if (lines[0]?.startsWith(skill.name) || lines[0]?.includes(`(${skill.englishName})`)) lines.shift();
  for (const line of lines) {
    const rank = /^\[Lv\s*(\d+)\]\s*[:：]?\s*(.*)$/.exec(line), tag = /^(?:系列|類型|對象)\s*[:：]\s*(.+)$/.exec(line);
    if (rank) ranks.push([Number(rank[1]), rank[2]]);
    else if (tag) tags.push(tag[1]);
    else if (/^(?:MAX\s*Lv|\d*習得條件)/i.test(line)) continue;
    else if (ranks.length) ranks.at(-1)[1] += `\n${line}`;
    else body.push(line.replace(/^內容\s*[:：]\s*/, ''));
  }
  return { tags, body: body.join('\n'), ranks };
}
// The figures of one rank on one line (ATK 400%・命中 +50%・消耗 SP 15); '' when that rank only names what it unlocks.
function skillEffect(ranks, level) {
  const text = ranks.filter(([rank]) => rank <= level).at(-1)?.[1] ?? '';
  if (!/\d/.test(text.split('\n')[0])) return '';
  return text.split(/[、，\n]|,(?!\d)/).map(part => part.trim().replace(/SP消耗\s*[:：]\s*/, '消耗 SP ').replace(/命中補正\s*[:：]\s*(?=\d)/, '命中 +')
    .replace(/ATK(?=\d)/, 'ATK ').replace(/\s*[:：]\s*/g, ' ')).filter(Boolean).join('・');
}
// 轉職 will give every skill at its top level (12/24). Nothing here waits for that: a skill at its top shows no level and no key, and once every skill
// is (skillsComplete) the points left and the reset go away too.
const skillFull = (skill, level) => Number.isFinite(Number(skill.maxLevel)) ? level >= Number(skill.maxLevel) : level > 0;
const skillsComplete = (skills, liveSkills) => skills.length > 0 && skills.every(skill => skillFull(skill, Number(liveSkills.get(Number(skill.id))?.level ?? 0)));
function fillSkillDetail(target, skill, level, liveSkills, canAdd) {
  const make = (tag, text, name = '') => Object.assign(document.createElement(tag), { textContent: text, className: name });
  const { tags, body, ranks } = skillText(skill), effect = skillEffect(ranks, level || Infinity);
  const heading = make('h3', skill.name);
  if (!skillFull(skill, level)) {
    const add = Object.assign(make('button', '升 1 級', 'lg-key'), { type: 'button', id: 'skillDetailAdd', disabled: !canAdd, title: canAdd ? `提升${skill.name}` : '目前無法提升' });
    add.dataset.skillId = skill.id;
    heading.append(make('small', `${level}／${skill.maxLevel}`), add);
  }
  const read = make('div', '', 'cs-read');
  target.replaceChildren(heading, read);
  if (level > 0 && skill.targetType === 'Passive') tags.push('學會後一直有效');
  if (level > 0 && skill.quest) tags.push('轉職自動取得');
  if (tags.length) read.append(make('small', tags.join('・')));
  read.append(make('p', body || (effect ? '' : '目前沒有此技能說明。')));
  if (effect) read.append(make('strong', `${level ? '效果' : '滿級效果'}　${effect}`));
  for (const required of unmetSkills(skill, liveSkills)) read.append(make('small', `要先學 ${required.name} ${required.level} 級（現在 ${required.owned} 級）`, 'unmet'));
}
function unmetSkills(skill, liveSkills) { // what still keeps it from being learned; nothing once it is
  if (Number(liveSkills.get(Number(skill.id))?.level ?? 0) > 0) return [];
  return (skill.requires ?? []).map(required => {
    const metadata = Object.values(skillTreeData.jobs).flatMap(job => job.skills).find(row => row.handle === required.handle);
    return { ...required, owned: Number(liveSkills.get(Number(metadata?.id))?.level ?? 0) };
  }).filter(required => required.owned < required.level);
}
function closeSkillDetail() {
  shownSkill = null;
  skillTextWhole = false;
  const detail = $('#skillList .cs-detail');
  if (detail) detail.hidden = true;
  for (const node of document.querySelectorAll('#skillList :is(.is-selected, .is-prerequisite)')) node.classList.remove('is-selected', 'is-prerequisite');
}

function canRequestSkillPoint(skill, live, level, availablePoints, derived) {
  const cid = Number(lastState?.character?.charId);
  return Boolean(Number.isInteger(cid) && cid > 0 && !stateStreamSession?.isTaken() &&
    derived?.skillsReady === true && live?.id === Number(skill.id) && live.up === true &&
    Number.isFinite(availablePoints) && availablePoints >= 1 && !appCommandLaneFull() &&
    ![...skillCommandProjections.values()].some(p => p.charId === cid && p.skillId === Number(skill.id)));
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
      ? `角色已完成一轉。`
      : `${targetJob ? `創角志願：${firstJobs[targetJob]?.name ?? targetJob}。` : '舊角色請先選擇一轉志願。'} ${targetNeedsBase45 ? '超級初心者需要 Base Lv.45。' : ''}目前為 Base Lv.${baseLevel}。`;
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
function setEquipment(c, items = [], derived = lastState?.derived, pushed = false) { // pushed: as setInventory (player-items.js), drawn again only when what the slots show changed
  if (!c || globalThis.hallOwed?.('equipment', () => {
    if (lastState?.character?.charId === undefined || Number(c.charId) === Number(lastState.character.charId))
      setEquipment(c, items, derived, pushed);
  })) return;
  const loading = typeof inventoryLoading !== 'undefined' && inventoryLoading;
  const wardrobe = globalThis.roWardrobeGear?.(c.charId);
  c = window.RoPaperdollFit?.liveCharacter(c, derived) ?? c;
  if (c.look) c = {...c, hair:c.look.hair, hairColor:c.look.hairColor, sex:c.look.sex === 0 ? 'F' : 'M'};
  const shown = [items, inventoryItems, wardrobe, loading, c.charId, c.name, c.classId, c.sex, c.hair, c.hairColor, JSON.stringify(c.look)], drawn = setEquipment.drawn;
  if (pushed && drawn && Date.now() - drawn.at < 5000 && shown.every((value, i) => value === drawn.shown[i])) return;
  setEquipment.drawn = { shown, at: Date.now() };
  const normal = loading ? [] : items;
  let occupied = 0;
  for (const item of normal) occupied |= Number(item.equipMask);
  const costumes = [];
  for (let i = 0; i < (wardrobe?.length ?? 0); i++) {
    const mask = 1024 << i, id = wardrobe[i];
    if (!id || (occupied & mask)) continue;
    const item = costumes.find(row => row.itemId === id);
    if (item) item.equipMask |= mask;
    else costumes.push({itemId: id, equipMask: mask, wardrobeOnly: true});
  }
  if (typeof cardArtPreviewAnchor !== 'undefined' && cardArtPreviewAnchor?.matches('.equip-slot') &&
      [0, 1, 2, 3, 4].some(i => drawn?.shown[i] !== shown[i])) closeCardArtPreview({restoreFocus: false});
  const job = jobNames[c.classId] ?? `職業 ${c.classId}`;
  if (!window.RoAppearanceEnabled && !characterShowcase.manifest) window.RoPaperdollFit?.setFallbackBody($('#paperdollBody'), c, noviceFallbackAllowed(c), paperdollAsset);
  characterShowcase.character = c;
  characterShowcase.equipment = normal;
  if (window.RoAppearanceEnabled) renderCharacterShowcase();
  else if (characterShowcase.manifest) void preloadCharacterShowcase(); // Legacy Client.js:115–120: reuse the view's loaded assets on updates.
  for (const [node, text] of [['#paperdollName', c.name], ['#appearanceMeta', `${job}・${c.sex === 'F' ? '女性' : '男性'}`],
    ['#paperdollDetails', `已裝備 ${normal.length + costumes.length} 件 · 髮型 ${c.hair} · 髮色 ${c.hairColor}`]])
    if ($(node)) $(node).textContent = text; // name and hair are on the 服飾 page, which goes to the 時裝圖鑑
  document.querySelectorAll('.equip-slot').forEach((slot) => {
    slot.classList.remove('equipped');
    delete slot.dataset.assetStatus;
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
    (slot.querySelector('.gear-box') ?? slot).querySelectorAll('img, em, u').forEach((node) => node.remove());
  });
  for (const item of [...normal, ...costumes]) {
    // Legacy EquipmentCommon.js getSelectorFromLocation: a worn item shows in every place it takes (a two-handed weapon in both hands).
    const worn = equipmentSlotBits.filter(([bit]) => (Number(item.equipMask) & bit) !== 0).map(([, name]) => name);
    for (const name of worn.length ? worn : [item.slot]) {
      const slot = document.querySelector(`.equip-slot[data-slot="${name}"]`);
      if (!slot) continue;
      slot.classList.add('equipped');
      const live = item.wardrobeOnly ? undefined : inventoryItems.find((candidate) =>
        candidate.itemId === item.itemId && candidate.equipped &&
        (Number.isInteger(item.inventoryIndex)
          ? Number(candidate.inventoryIndex) === Number(item.inventoryIndex)
          : Number.isInteger(item.binId)
            ? candidate.binId === item.binId
            : true) && (!item.equipMask || Number(candidate.equipMask) === Number(item.equipMask)),
      );
      const liveIdentity = inventoryIdentityOf(live);
      const actionable = hasInventoryIdentity(liveIdentity);
      if (actionable) {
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
      const detailItem = actionable ? {...item, ...live} : {...item, inventoryIndex: null, itemKey: null, binId: null, fv: undefined};
      attachItemDetailData(slot, { ...detailItem, category: 'equipment', equipped: true }, resolved);
      if (!actionable) delete slot.dataset.itemAction;
      bindItemName(slot.querySelector('b'), item, (text) => `${item.refine > 0 ? `+${item.refine} ` : ''}${text}`);
      slot.title = `${equipmentTooltip(resolved, item, name)}\n\n點一下看說明`;
      // Legacy EquipmentCommon.js:562 selects the icon independently of descriptive metadata.
      const resolver = window.roAssetResolver;
      const source = resolver?.resolveItemIcon?.(item.itemId);
      const box = slot.querySelector('.gear-box');
      box?.append(...gearMarks(live ?? item, resolved));
      const icon = document.createElement('img');
      icon.alt = slot.querySelector('b').textContent;
      icon.title = equipmentTooltip(resolved, item, item.slot);
      const missing = () => {
        if (!icon.isConnected) return;
        slot.dataset.assetStatus = 'missing';
        icon.replaceWith(Object.assign(document.createElement('em'), { textContent: '?', title: icon.title }));
      };
      icon.onerror = missing;
      icon.onload = () => { if (icon.isConnected) slot.dataset.assetStatus = 'ready'; };
      slot.dataset.assetStatus = 'loading';
      (box ?? slot).prepend(icon);
      if (source) icon.src = source;
      else if (resolver?.load && !resolver.version?.()) {
        // A push can beat the shared icon index. Ignore a late answer after replacing this slot.
        void resolver.load().then(() => {
          if (!icon.isConnected) return;
          const url = resolver.resolveItemIcon(item.itemId);
          if (url) icon.src = url;
          else missing();
        }, missing);
      } else missing();
    }
  }
}
function setServices(s) {
  if (globalThis.hallOwed?.('world', () => setServices(s))) return;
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
  if (globalThis.hallOwed?.('loot', () => setLoot(items))) return;
  if (Number.isFinite(items)) { // farm.pickups counts successful floor pickups, not item kinds/amounts.
    $('#lootTotal').textContent = `${items} 次`;
    const label = document.createElement('span'), row = document.createElement('div');
    label.textContent = `已撿取 ${items} 次`; row.append(label); $('#lootSummary').replaceChildren(row); return;
  }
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
