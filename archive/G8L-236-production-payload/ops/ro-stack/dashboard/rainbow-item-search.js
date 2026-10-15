/* G8L-236 Rainbow Bridge item search. Presentation only: rows come from the generated
 * rAthena drop index (/ro/data/rainbow-item-drops.json[.gz]); teleport stays the existing
 * selectWorldMap → /api/grind-target flow. */
(function(root) {
  'use strict';
  const INDEX_URL = '/ro/data/rainbow-item-drops.json?v=g236-v5';
  // The static handler sends files as-is, so the 261 KB JSON ships pre-gzipped (~66 KB) and is
  // decoded here; browsers without DecompressionStream (before iOS Safari 16.4) get the JSON.
  const GZIP_URL = '/ro/data/rainbow-item-drops.json.gz?v=g236-v5';
  // Rates are 1/10000 after the live battle config (tools/g236/build-prod-drop-index.mjs).
  // Every row shows its chance, e.g. 12.5% (decision 2026-10-15 12:45); normal card drops are
  // the server-wide fixed 5%. Rows the live server turned into Zeny are not in the index.
  const rateText = rate => `${Number((rate / 100).toFixed(2))}%`;
  const MVP_REWARD = 'MVP 獎勵', MVP_BOSS = 'MVP Boss';
  const dropText = (card, rates, mvpReward) => [mvpReward ? MVP_REWARD : null,
    rates.map(rateText).join('／')].filter(Boolean).join(' ');
  const itemName = item => item.zh ?? item.en;
  const fold = text => String(text ?? '').toLocaleLowerCase().replace(/[_\s]+/g, ' ').trim();
  // Lower is better: exact id, exact display name (zh/en), exact Aegis name, prefix, contains.
  function rank(item, query, folded) {
    if (/^\d+$/.test(query) && Number(query) === item.id) return 0;
    if ([item.zh, item.en].filter(Boolean).map(fold).includes(folded)) return 1;
    const names = [item.zh, item.en, item.aegis].filter(Boolean).map(fold);
    if (names.includes(folded)) return 2;
    if (names.some(name => name.startsWith(folded))) return 3;
    if (names.some(name => name.includes(folded))) return 4;
    return null;
  }
  // allowedMaps: Set of Rainbow Bridge destinations (null = every indexed map).
  // mapNames: player-facing names from the server projection, falling back to the index.
  function search(index, query, {allowedMaps = null, mapNames = {}} = {}) {
    const text = String(query ?? '').trim(), folded = fold(text);
    if (!index || !folded) return [];
    const hits = [];
    for (const item of index.items) {
      const score = rank(item, text, folded);
      if (score === null) continue;
      const card = item.card === true;
      // One row per map; each lists every monster there that drops the item, and MvpDrops
      // (the reward to the top MVP damager) as a separate MVP 獎勵 line.
      const rows = new Map();
      for (const [entries, mvpReward] of [[item.drops, false], [item.mvpDrops ?? [], true]])
        for (const [map, mob, rate] of entries) {
          if (allowedMaps && !allowedMaps.has(map)) continue;
          const row = rows.get(map) ?? {map, mapName: mapNames[map] ?? index.maps[map] ?? map, droppers: new Map()};
          const [mobName = String(mob), mobLevel = null, mvp] = index.mobs[mob] ?? [];
          const key = `${mob}:${mvpReward}`;
          const dropper = row.droppers.get(key) ?? {mobId: mob, mobName, mobLevel, mvp: mvp === 1, mvpReward, rates: []};
          dropper.rates.push(rate);
          row.droppers.set(key, dropper);
          rows.set(map, row);
        }
      if (!rows.size) continue;
      // Maps sort by their lowest-level dropper (rAthena Level), then map name and ID;
      // a missing or 0 Level is unknown and sorts last.
      const level = dropper => dropper.mobLevel > 0 ? dropper.mobLevel : Infinity;
      const list = [...rows.values()].map(row => {
        const droppers = [...row.droppers.values()].map(dropper => ({...dropper,
          rateText: dropText(card, dropper.rates, dropper.mvpReward)}))
          .sort((a, b) => (level(a) - level(b) || 0) || a.mobId - b.mobId || a.mvpReward - b.mvpReward);
        return {...row, droppers, level: level(droppers[0])};
      }).sort((a, b) => (a.level - b.level || 0) || a.mapName.localeCompare(b.mapName, 'zh-Hant') ||
        a.map.localeCompare(b.map));
      hits.push({score, item, name: itemName(item), card, rows: list});
    }
    return hits.sort((a, b) => a.score - b.score || a.item.id - b.item.id);
  }
  // One fetch per page; api.index holds the loaded index so redraws stay synchronous.
  let loading = null;
  const fetchJson = (fetcher, url) => fetcher(url).then(response => {
    if (!response.ok) throw Error(`RAINBOW_ITEM_INDEX_${response.status}`);
    return url === GZIP_URL
      ? new Response(response.body.pipeThrough(new root.DecompressionStream('gzip'))).json()
      : response.json();
  });
  const load = (fetcher = root.fetch?.bind(root)) => loading ||= (typeof root.DecompressionStream === 'function'
    ? fetchJson(fetcher, GZIP_URL).catch(() => fetchJson(fetcher, INDEX_URL))
    : fetchJson(fetcher, INDEX_URL))
    .then(index => (api.index = index))
    .catch(error => { loading = null; throw error; });
  // Open maps = farm destinations the Rainbow Bridge offers (server projection destinationList
  // wild = NORMAL_FIELD, caves = NORMAL_DUNGEON, incl. MVP maps) minus RainbowWorldMap.hidden;
  // closed maps are not shown.
  function destinationMaps(data) {
    const worldMaps = data?.worldMap?.maps ?? {}, hidden = root.RainbowWorldMap?.hidden ?? (() => false);
    const selectable = new Set((data?.maps ?? []).filter(row => row.farmSelectionAvailable).map(row => row.map));
    return new Set(['wild', 'caves'].flatMap(category => data?.destinationList?.[category] ?? [])
      .map(row => row.map).filter(map => selectable.has(map) && worldMaps[map] && !hidden(map)));
  }
  const RESULT_LIMIT = 20, ROW_LIMIT = 12;
  const el = (tag, text, cls) => {
    const node = root.document.createElement(tag);
    if (text != null) node.textContent = text;
    if (cls) node.className = cls;
    return node;
  };
  function draw(list, index, query, data, select) {
    const mapNames = Object.fromEntries(Object.entries(data?.worldMap?.maps ?? {}).map(([id, map]) => [id, map.name]));
    const hits = search(index, query, {allowedMaps: destinationMaps(data), mapNames});
    if (!hits.length) { list.replaceChildren(el('p', '找不到可傳送地圖上的怪物掉落此道具', 'rainbow-item-note')); return; }
    const shown = hits.slice(0, RESULT_LIMIT);
    list.replaceChildren(...shown.map(hit => {
      const group = el('section', null, 'rainbow-item-result'), title = el('h4', `${hit.name} #${hit.item.id}`);
      group.dataset.itemId = String(hit.item.id);
      if (hit.card) title.append(' ', el('span', '卡片', 'rainbow-item-card'));
      if (hit.item.zh && hit.item.en) title.append(' ', el('small', hit.item.en));
      group.append(title);
      // A single matching item lists every map; several items keep the list short.
      const rows = shown.length === 1 ? hit.rows : hit.rows.slice(0, ROW_LIMIT);
      for (const row of rows) {
        const button = el('button', null, 'rainbow-item-drop');
        button.type = 'button';
        button.dataset.mapId = row.map;
        button.append(el('span', `${row.mapName} ${row.map}`, 'rainbow-item-map'));
        const spoken = row.droppers.map(dropper => {
          const mob = `${dropper.mobName}${dropper.mobLevel ? ` Lv.${dropper.mobLevel}` : ''}${dropper.mvp ? ` ${MVP_BOSS}` : ''}`;
          const line = el('span', null, 'rainbow-item-mob');
          line.dataset.mobId = String(dropper.mobId);
          line.append(el('span', mob), el('b', dropper.rateText,
            dropper.mvpReward ? 'rainbow-item-rate rainbow-item-reward' : 'rainbow-item-rate'));
          button.append(line);
          return `${mob} ${dropper.rateText}`;
        });
        button.setAttribute('aria-label', `${row.mapName} ${row.map}，${hit.name}：${spoken.join('、')}`);
        button.onclick = () => select(row.map);
        group.append(button);
      }
      if (rows.length < hit.rows.length)
        group.append(el('p', `另有 ${hit.rows.length - rows.length} 張地圖，輸入完整名稱或編號查看全部`, 'rainbow-item-note'));
      return group;
    }));
    if (hits.length > shown.length)
      list.append(el('p', `另有 ${hits.length - shown.length} 項道具符合，請輸入更精確的關鍵字`, 'rainbow-item-note'));
  }
  // current() returns the live query so a late index load never draws a stale search.
  function mount({list, query, data, current = () => query, select}) {
    list.dataset.mode = 'items';
    if (api.index) { draw(list, api.index, query, data, select); return; }
    list.replaceChildren(el('p', '正在載入掉落資料…', 'rainbow-item-note'));
    load().then(index => { if (current() === query) draw(list, index, query, data, select); },
      () => { if (current() === query) list.replaceChildren(el('p', '掉落資料載入失敗，請稍後再試', 'rainbow-item-note')); });
  }
  // app.js renderWorldMapDestinationList hook: a non-empty search box shows item results
  // (true) and the tab list stays the map browser otherwise (false). An item result keeps
  // its results behind the map detail, since selectWorldMap only redraws an empty box.
  function mountQuery(list, input, data, select) {
    input.onfocus = () => { void load().catch(() => {}); };
    if (!input.value.trim()) { delete list.dataset.mode; return false; }
    mount({list, query: input.value, data, current: () => input.value, select});
    return true;
  }
  const api = {INDEX_URL, GZIP_URL, MVP_REWARD, MVP_BOSS, index: null, rateText, dropText, itemName, search,
    destinationMaps, load, mount, mountQuery};
  root.RainbowItemSearch = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(globalThis);
