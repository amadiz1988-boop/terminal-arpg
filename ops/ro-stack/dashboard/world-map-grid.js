/* G8L-111 presentation only. Server-projected destinations retain all authority.
 * Relationship config is ported from preview efdb163, without its data snapshot. */
(function(root) {
  'use strict';
  const hidden = id => /^(jor_|icecastle$|prt_mk$)/i.test(id);
  const range = (maps, ids) => {
    // The main monsters' levels: one high boss would stretch the full range to say nothing (50～141).
    const rows = ids.map(id => maps[id]?.levelRange ?? maps[id]?.fullLevelRange).filter(r =>
      Number.isFinite(r?.min) && Number.isFinite(r?.max) && r.min > 0 && r.max >= r.min);
    return rows.length ? {min: Math.min(...rows.map(r => r.min)), max: Math.max(...rows.map(r => r.max))} : null;
  };
  const idsOf = g => [...g.mapIds, ...g.extensions.flatMap(idsOf)];
  // One name per map on every surface (pin list, confirm, film, arrival): the names come once from the server projection,
  // a shared name takes its own number (蘇克拉特沙漠 16 號), a code name the config's Chinese one. Written into the payload in place.
  function nameMaps(data, config) {
    const maps = data?.worldMap?.maps ?? {}, count = new Map();
    for (const map of Object.values(maps)) count.set(map.name, (count.get(map.name) ?? 0) + 1);
    const names = new Map(Object.entries(maps).map(([id, map]) => [id, config.mapNames[id] ??
      (count.get(map.name) > 1 && /\d+$/.test(id) ? `${map.name} ${Number(/\d+$/.exec(id)[0])} 號` : map.name)]));
    for (const [id, map] of Object.entries(maps)) map.name = names.get(id);
    for (const row of [data.maps, data.towns, ...Object.values(data.destinationList ?? {})].flat())
      if (names.has(row?.map)) row.name = names.get(row.map);
    return data;
  }
  // 適合你: rAthena db/re/level_penalty.yml, Type Exp (monster level minus player level): the experience the map's main
  // monsters really give, weighted by how many there are. 100 or more is a fit.
  const expRate = (config, gap) => config.expRate.find(([least]) => gap >= least)[1];
  function mapFit(map, level, config) {
    const mobs = map?.primaryMonsters ?? [], count = mobs.reduce((sum, mob) => sum + mob.count, 0);
    if (!count) return {average: null, rate: 0};
    const weigh = value => mobs.reduce((sum, mob) => sum + value(mob) * mob.count, 0) / count;
    return {average: weigh(mob => mob.level), rate: weigh(mob => expRate(config, mob.level - level))};
  }
  function grid(view, config) {
    const groups = new Map(), cells = new Map(), unmapped = [];
    for (const [family, p] of Object.entries(config.placements))
      cells.set(family, {...p, family, groups: []});
    for (const region of view.regions ?? []) {
      const id = config.rootByRegion[region.regionId] ?? region.mapId;
      const mapIds = region.mapIds.filter(map => !hidden(map) && view.maps[map]);
      if (!mapIds.length) continue;
      if (!cells.has(config.membership[id])) { unmapped.push(...mapIds); continue; }
      groups.set(id, {id, name: region.name, mapIds, extensions: []});
    }
    for (const [id, group] of groups) {
      let parent = config.parents[id];
      const seen = new Set([id]);
      while (parent && !groups.has(parent)) {
        if (seen.has(parent)) throw Error('WORLD_MAP_RELATION_CYCLE');
        seen.add(parent); parent = config.parents[parent];
      }
      if (parent) groups.get(parent).extensions.push(group);
      else cells.get(config.membership[id]).groups.push(group);
    }
    return {cells: [...cells.values()].filter(c => c.groups.length).map(c => ({...c,
      mapIds: [...new Set(c.groups.flatMap(idsOf))]})), unmapped};
  }
  // G8L-212: one deferred single-tap panel open at a time; close, reopen, redraw, drag and a
  // MapZoom double tap cancel it so it never opens a region later.
  let pendingTap=null;
  const cancelPendingTap = () => { clearTimeout(pendingTap?.timer); pendingTap=null; };
  // One pin per region at its own hand-placed point (config placements x/y, in pixels of the map picture). The pins are written
  // once per opening; dragging and zooming only move the canvas above them (map-zoom.js).
  function mount({view, config, nodes, pick, fits = () => false, current = ''}) {
    cancelPendingTap();
    const model = grid(view, config), {width, height, minWidth} = config.map;
    nodes.parentElement?.style.setProperty('--map-min', `${minWidth}px`);
    nodes.replaceChildren();
    for (const c of model.cells) {
      if (!c.name) continue;
      const b = root.document.createElement('button'), name = root.document.createElement('span'), here = c.mapIds.includes(current);
      b.type = 'button';
      b.className = ['rainbow-cell world-map-region', c.city === 2 ? 'capital' : c.city ? 'city' : '',
        c.mapIds.some(fits) ? 'fits' : '', here ? 'here' : ''].filter(Boolean).join(' ');
      b.dataset.family = c.family; b.dataset.mapIds = c.mapIds.join(' ');
      b.style.left = `${c.x / width * 100}%`; b.style.top = `${c.y / height * 100}%`;
      b.setAttribute('aria-label', `${c.name}，${c.mapIds.length} 張地圖${here ? '，你在這裡' : ''}`);
      name.textContent = c.name; b.append(name);
      // G8L-212: a single tap opens the region after MapZoom's double-tap window; a double tap
      // (MapZoom onGesture, or the same rule here) cancels it.
      b.onclick=event=>{
        const zoom=root.MapZoom,last=pendingTap;cancelPendingTap();
        if(!zoom||!event?.detail){pick(c);return;}
        if(zoom.isDoubleTap(last,event))return;
        pendingTap={t:event.timeStamp,x:event.clientX,y:event.clientY,timer:setTimeout(()=>{pendingTap=null;pick(c);},zoom.TAP_MS)};
      };nodes.append(b);
    }
    return model;
  }
  const api={hidden,range,nameMaps,mapFit,grid,mount,cancelPendingTap};
  root.RainbowWorldMap=api;
  if(typeof module!=='undefined'&&module.exports)module.exports=api;
})(globalThis);
