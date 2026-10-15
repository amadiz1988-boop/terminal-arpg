/* G8L-236 Rainbow Bridge item search. Presentation only: rows come from the generated
 * rAthena drop index (/ro/data/rainbow-item-drops.json); teleport stays the existing
 * selectWorldMap → /api/grind-target flow. */
(function(root) {
  'use strict';
  const INDEX_URL = '/ro/data/rainbow-item-drops.json?v=g236-v1';
  // Rates are 1/10000, as in rAthena mob_db.
  const rateText = rate => `${(rate / 100).toFixed(2)}%`;
  const itemName = item => item.zh ?? item.en;
  const fold = text => String(text ?? '').toLocaleLowerCase().replace(/[_\s]+/g, ' ').trim();
  // Lower is better: exact id, exact name, name prefix, name contains.
  function rank(item, query, folded) {
    if (/^\d+$/.test(query) && Number(query) === item.id) return 0;
    const names = [item.zh, item.en, item.aegis].filter(Boolean).map(fold);
    if (names.includes(folded)) return 1;
    if (names.some(name => name.startsWith(folded))) return 2;
    if (names.some(name => name.includes(folded))) return 3;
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
      const rows = new Map();
      for (const [map, mob, rate] of item.drops) {
        if (allowedMaps && !allowedMaps.has(map)) continue;
        const key = `${map}:${mob}`;
        const row = rows.get(key) ?? {map, mapName: mapNames[map] ?? index.maps[map] ?? map,
          mobId: mob, mobName: index.mobs[mob]?.[0] ?? String(mob), mobLevel: index.mobs[mob]?.[1] ?? null, rates: []};
        row.rates.push(rate);
        rows.set(key, row);
      }
      if (!rows.size) continue;
      const list = [...rows.values()].map(row => ({...row, rate: Math.max(...row.rates),
        rateText: row.rates.map(rateText).join('／')}))
        .sort((a, b) => b.rate - a.rate || a.mapName.localeCompare(b.mapName, 'zh-Hant') ||
          a.map.localeCompare(b.map) || a.mobId - b.mobId);
      hits.push({score, item, name: itemName(item), card: item.card === true, rows: list});
    }
    return hits.sort((a, b) => a.score - b.score || a.item.id - b.item.id);
  }
  // One fetch per page; api.index holds the loaded index so redraws stay synchronous.
  let loading = null;
  const load = (fetcher = root.fetch?.bind(root)) => loading ||= fetcher(INDEX_URL)
    .then(response => { if (!response.ok) throw Error(`RAINBOW_ITEM_INDEX_${response.status}`); return response.json(); })
    .then(index => (api.index = index))
    .catch(error => { loading = null; throw error; });
  // Farm destinations the Rainbow Bridge already offers (server projection); other maps are not shown.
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
        const button = el('button', null, 'rainbow-item-drop'), mob = `${row.mobName}${row.mobLevel ? ` Lv.${row.mobLevel}` : ''}`;
        button.type = 'button';
        button.dataset.mapId = row.map;
        button.dataset.mobId = String(row.mobId);
        button.append(el('span', `${row.mapName} ${row.map}`, 'rainbow-item-map'),
          el('b', row.rateText, 'rainbow-item-rate'), el('span', mob, 'rainbow-item-mob'));
        button.setAttribute('aria-label', `${row.mapName} ${row.map}，${mob} 掉落 ${hit.name}，機率 ${row.rateText}`);
        button.onclick = () => select(row.map);
        group.append(button);
      }
      if (rows.length < hit.rows.length)
        group.append(el('p', `另有 ${hit.rows.length - rows.length} 筆，輸入完整名稱或編號查看全部`, 'rainbow-item-note'));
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
  const api = {INDEX_URL, index: null, rateText, itemName, search, destinationMaps, load, mount};
  root.RainbowItemSearch = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(globalThis);
