// G8L-211 M7: localization, combat log, damage numbers, moved verbatim from app.js (declarations only).
// Classic script loaded right before app.js and listed before it in scripts/lib/player-page-source.mjs; every top-level
// statement (wiring, timers, boot) stays in app.js, so nothing runs in a new order. Functions read app.js state when called.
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
    .replace(/^技能 (.+?) Lv\.(-?\d+) 攻擊 (.+?)(?:\s+\(\d+\))? 造成 (.+) 傷害$/, (_, skill, level, name, damage) =>
      `[主動技能] ${skill}${level > 0 ? ` Lv.${level}` : ''} · 攻擊 ${monsterDisplayName(name)} 造成 ${damage} 傷害`)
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
      '[經驗] 人物 +$1',
    )
    .replace(/You are now level (\d+)/, '[升級] 人物等級 $1')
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
  if (/You use |^技能 /.test(line)) return 'active-skill';
  if (/Item |inventory|^拾取 |^\[拾取\]/.test(line)) return 'drop-event';
  if (/gained|level/.test(line)) return 'exp';
  if (/attacks you|died|^擊倒 /.test(line)) return 'hurt';
  if (/You attack|attacking|^(?:攻擊|鎖定) /.test(line)) return 'hit';
  if (/route|Moving|Map Change|^切換地圖：/.test(line)) return 'route';
  return 'system';
}
function damageEvent(line) {
  if (!/You (?:attack|use)|^(?:技能 .+? Lv\.-?\d+ )?攻擊 /.test(line)) return null;
  const target = line.match(/(?:Monster |^(?:技能 .+? Lv\.-?\d+ )?攻擊 )(.+?) \((\d+)\)/),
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
function playInterfaceEventSound(line) {
  if (/^(?:蒼蠅翅膀傳送完成|Fly Wing relocated)$/.test(line)) {
    if (worldMapTravelPresentation?.isTransitionActive()) return;
    playCombatSound('flyWing', 0, '', 0, 0.72);
    return;
  }
  if (/Base (?:Level|Lv).*?(?:up|提升)|等級提升|level up/i.test(line)) {
    playCombatSound('levelUp', 0, '', 0, 0.65);
    return;
  }
  if (/heal|healed|恢復|治癒/i.test(line))
    playCombatSound('heal', 0, '', 0, 0.52);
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
function renderEventDelta(lines, reset = false) {
  const log = typeof logRows === 'function' ? logRows() : $('#log'); // tests lift this function alone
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
