// G8L-211 M12: hunting map availability, map info, moved verbatim from app.js (declarations only).
// Classic script loaded right before app.js and listed before it in scripts/lib/player-page-source.mjs; every top-level
// statement (wiring, timers, boot) stays in app.js, so nothing runs in a new order. Functions read app.js state when called.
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
        farmMapAvailabilityData = globalThis.RainbowWorldMap?.nameMaps?.(data, RainbowWorldMapConfig) ?? data;
        farmMapAvailabilityLoadedAt = Date.now();
        paintHuntBuffIcons(lastState);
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
    '點一下怪物看重生時間與掉落。';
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
        portrait.loading = 'lazy'; // G8L-211 R8: a page lists up to 30+ monsters; decode only what scrolls into view
        portrait.decoding = 'async';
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
      level.textContent = `等級 ${monster.level}`;
      const count = document.createElement('span');
      count.textContent = `${monster.count} 隻`;
      name.append(level);
      summary.append(name, count);
      const stats = document.createElement('div');
      stats.className = 'monster-stats';
      for (const [label, value] of [
        ['HP', monster.hp.toLocaleString()],
        ['屬性', monster.element],
        ['體型', monster.size],
        ['種族', monster.race === 'Demihuman' ? '人形' : monster.race], // the data file keeps this one key in English (build-ro-map-info.mjs:141 expects DemiHuman)
        ['人物經驗', monster.baseExp.toLocaleString()],
        ['攻擊力', `${monster.attackMin}～${monster.attackMax}`],
        [
          '重生',
          monster.respawnMinMs === monster.respawnMaxMs
            ? `${monster.respawnMinMs / 1000} 秒`
            : `${monster.respawnMinMs / 1000}～${monster.respawnMaxMs / 1000} 秒`,
        ],
      ]) {
        const cell = document.createElement('span');
        const figure = document.createElement('b');
        figure.textContent = value;
        cell.append(label, figure);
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
            `查看${localizedItemDisplayName(drop)}${resolvedDrop?.cardSet === 'tw' ? '' : '原廠'}卡片美術`,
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
        dropName.append(...[window.roAssetResolver?.cardKindMark?.(drop)].filter(Boolean));
        dropSummary.append(dropName, rate);
        const description = document.createElement('div');
        description.className = 'drop-description';
        const copy = document.createElement('p');
        copy.textContent = drop.description;
        const meta = document.createElement('small');
        meta.textContent = `${drop.type === 'Petarmor' ? '寵物裝備' : drop.type}${drop.attack ? `　攻擊力 ${drop.attack}` : ''}${drop.defense ? `　防禦力 ${drop.defense}` : ''}${drop.slots ? `　插槽 ${drop.slots}` : ''}`;
        description.append(copy, meta);
        dropDetails.append(dropSummary, description);
        drops.append(dropDetails);
      }
      // G8L-211 R8: every monster's Zeny rows (map-info zeny, scripts/build-ro-map-info.mjs) follow its items as one line: the largest amount,
      // opened for every row with its rate (the server rolls each row by itself).
      const zeny = [...(monster.zeny ?? [])].sort((a, b) => b.ratePerTenThousand - a.ratePerTenThousand);
      if (zeny.length) {
        const zenyEntry = document.createElement('details');
        zenyEntry.className = 'drop-entry drop-zeny';
        const zenyDisclosureKey = `${monsterDisclosureKey}:zeny`;
        zenyEntry.open = openMapDrops.has(zenyDisclosureKey);
        zenyEntry.addEventListener('toggle', () => {
          if (zenyEntry.open) openMapDrops.add(zenyDisclosureKey);
          else openMapDrops.delete(zenyDisclosureKey);
        });
        const zenySummary = document.createElement('summary');
        const zenyName = document.createElement('b');
        zenyName.textContent = `掉 Zeny：最多 ${Math.max(...zeny.map((row) => row.amount)).toLocaleString()}`;
        zenySummary.append(document.createElement('span'), zenyName);
        const rows = document.createElement('div');
        rows.className = 'drop-description';
        for (const row of zeny) {
          const line = document.createElement('p');
          const rate = document.createElement('span');
          rate.className = 'drop-rate';
          rate.textContent = percentage(row.ratePerTenThousand);
          line.append(`${row.amount.toLocaleString()} Zeny`, rate);
          rows.append(line);
        }
        zenyEntry.append(zenySummary, rows);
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
      kind.textContent = '服務人員';
      const role = document.createElement('span');
      role.textContent = npc.function ?? '地圖服務角色';
      name.append(kind);
      summary.append(portraitSlot, name, role);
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
    const map = await readClassicAsset(summary.detail, { cache: 'no-cache' });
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
// 目標 shows only Native's farm target (derived.grindMap, from the pushed grind.map). The Web-saved grindTarget is never shown, and
// without a Native value the line says 尚未設定 instead of falling back to another map.
function syncGrindTargetSummary(state = lastState) {
  if (globalThis.hallOwed?.('target', () => syncGrindTargetSummary(state))) return;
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
