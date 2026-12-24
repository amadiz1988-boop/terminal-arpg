/* G8L-236 Rainbow Bridge item search. Presentation only: rows come from the generated
 * rAthena drop index (/ro/data/rainbow-item-drops.json[.gz]); teleport stays the existing
 * selectWorldMap → /api/grind-target flow. */
(function(root) {
  'use strict';
  const INDEX_URL = '/ro/data/rainbow-item-drops.json?v=g236-v5';
  // The static handler sends files as-is, so the 552 KB JSON ships pre-gzipped (~121 KB) and is
  // decoded here; browsers without DecompressionStream (before iOS Safari 16.4) get the JSON.
  const GZIP_URL = '/ro/data/rainbow-item-drops.json.gz?v=g236-v5';
  // Rates are 1/10000, as in rAthena mob_db. Only cards show a rate (the server-wide fixed
  // 5.00%, MVP reward cards included); other items only say 會掉 (decision 2026-10-15 11:11).
  const rateText = rate => `${(rate / 100).toFixed(2)}%`;
  const MVP_REWARD = 'MVP 獎勵', DROPS = '會掉';
  const dropText = (card, rates, mvpReward) => [mvpReward ? MVP_REWARD : null,
    card ? rates.map(rateText).join('／') : mvpReward ? null : DROPS].filter(Boolean).join(' ');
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
  const fetchJson = async (fetcher, url, signal) => {
    const response = await fetcher(url, {signal});
    signal.throwIfAborted();
    if (!response.ok) throw Error(`RAINBOW_ITEM_INDEX_${response.status}`);
    return url === GZIP_URL
      ? new Response(response.body.pipeThrough(new root.DecompressionStream('gzip'))).json()
      : response.json();
  };
  const load = (fetcher = root.fetch?.bind(root)) => loading ||= root.CommandTracking.boundedAsset(async signal => {
    let index;
    if (typeof root.DecompressionStream === 'function') {
      try {index = await fetchJson(fetcher, GZIP_URL, signal);}
      catch (error) {signal.throwIfAborted(); index = await fetchJson(fetcher, INDEX_URL, signal);}
    } else index = await fetchJson(fetcher, INDEX_URL, signal);
    signal.throwIfAborted();
    return api.index = index;
  }).catch(error => { loading = null; throw error; });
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
      // A TW monster card shows its picture; a tap opens the item window with the big one (player-items.js armDetailItem).
      const own = root.roAssetResolver?.resolveItemAsset?.({itemId: hit.item.id});
      if (own?.cardSet === 'tw' && own.tileArt) {
        const picture = el('span', null, 'rainbow-item-art'), image = el('img');
        picture.dataset.detailItem = String(hit.item.id);
        Object.assign(image, {src: own.tileArt, alt: `${hit.name}說明`, loading: 'lazy', decoding: 'async', width: 240, height: 320});
        picture.append(image); title.prepend(picture);
      }
      if (hit.card) title.append(' ', el('span', '卡片', 'rainbow-item-card'));
      const kind = root.roAssetResolver?.cardKindMark?.({itemId: hit.item.id}); if (kind) title.append(kind);
      if (hit.item.zh && hit.item.en && hit.item.en !== hit.item.zh) title.append(' ', el('small', hit.item.en));
      group.append(title);
      // A single matching item lists every map; several items keep the list short.
      const rows = shown.length === 1 ? hit.rows : hit.rows.slice(0, ROW_LIMIT);
      for (const row of rows) {
        const button = el('button', null, 'rainbow-item-drop');
        button.type = 'button';
        button.dataset.mapId = row.map;
        button.append(el('span', `${row.mapName} ${row.map}`, 'rainbow-item-map'));
        const spoken = row.droppers.map(dropper => {
          const mob = `${dropper.mobName}${dropper.mobLevel ? ` Lv.${dropper.mobLevel}` : ''}${dropper.mvp ? ' MVP' : ''}`;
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
  // A query may return to the same text after its original window has departed.
  const mounts = new WeakMap();
  function mount({list, query, data, current = () => query, select}) {
    const ticket = {}; mounts.set(list, ticket);
    const active = () => mounts.get(list) === ticket && list.isConnected !== false && list.dataset.mode === 'items' && current() === query;
    list.dataset.mode = 'items';
    if (api.index) { draw(list, api.index, query, data, select); return; }
    list.replaceChildren(el('p', '正在載入掉落資料…', 'rainbow-item-note'));
    load().then(index => { if (active()) draw(list, index, query, data, select); },
      () => { if (active()) list.replaceChildren(el('p', '掉落資料載入失敗，請稍後再試', 'rainbow-item-note')); });
  }
  // app.js renderWorldMapDestinationList hook: a non-empty search box shows item results
  // (true) and the tab list stays the map browser otherwise (false). An item result keeps
  // its results behind the map detail, since selectWorldMap only redraws an empty box.
  function mountQuery(list, input, data, select) {
    input.onfocus = () => { void load().catch(() => {}); };
    if (!input.value.trim()) { mounts.delete(list); delete list.dataset.mode; return false; }
    mount({list, query: input.value, data, current: () => input.value, select});
    return true;
  }
  const api = {INDEX_URL, GZIP_URL, MVP_REWARD, DROPS, index: null, rateText, dropText, itemName, search,
    destinationMaps, load, mount, mountQuery};
  root.RainbowItemSearch = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(globalThis);
