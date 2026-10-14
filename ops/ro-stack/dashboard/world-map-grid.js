/* G8L-111 presentation only. Server-projected destinations retain all authority.
 * Relationship config is ported from preview efdb163, without its data snapshot. */
(function(root) {
  'use strict';
  const hidden = id => /^(jor_|icecastle$|prt_mk$)/i.test(id);
  const range = (maps, ids) => {
    const rows = ids.map(id => maps[id]?.fullLevelRange).filter(r =>
      Number.isFinite(r?.min) && Number.isFinite(r?.max) && r.min > 0 && r.max >= r.min);
    return rows.length ? {min: Math.min(...rows.map(r => r.min)), max: Math.max(...rows.map(r => r.max))} : null;
  };
  const rangeText = r => r ? `${r.min}～${r.max}` : '等級資料未提供';
  const idsOf = g => [...g.mapIds, ...g.extensions.flatMap(idsOf)];
  // Player-facing map identity: the same name and id the server receives.
  const mapLabel = (maps, id) => `${maps[id]?.name ?? id} ${id}`;
  const mapsText = (maps, ids) => {
    const shown = ids.slice(0, 3).map(id => mapLabel(maps, id)).join('、');
    return ids.length > 3 ? `${shown} 等 ${ids.length} 張` : shown;
  };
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
  function listRows(rows, maps, query = '') {
    return rows.filter(r => !hidden(r.map) && (!query ||
      `${r.name} ${r.map}`.toLocaleLowerCase().includes(query.toLocaleLowerCase())))
      .map(r => ({...r, range: range(maps, [r.map])}))
      .sort((a,b) => (a.range?.min ?? Infinity) - (b.range?.min ?? Infinity) ||
        (a.range?.max ?? Infinity) - (b.range?.max ?? Infinity) ||
        a.name.localeCompare(b.name, 'zh-Hant') || a.map.localeCompare(b.map));
  }
  // G8L-212: one deferred single-tap panel open at a time; close, reopen, redraw, drag and a
  // MapZoom double tap cancel it so it never opens the panel or makes the stage inert later.
  let pendingTap=null;
  const cancelPendingTap = () => { clearTimeout(pendingTap?.timer); pendingTap=null; };
  function mount({view, config, nodes, image, detail, select, show, close}) {
    cancelPendingTap();
    const model = grid(view, config);
    const el = (tag, text, cls) => {const e=document.createElement(tag); if(text!=null)e.textContent=text; if(cls)e.className=cls; return e;};
    // extensionIds lists the extension maps reached through this choice.
    const choice = (name, ids, action, extensionIds=null) => {
      const b=el('button', null, 'rainbow-choice'); b.type='button';
      b.dataset.mapIds=ids.join(' ');
      b.append(el('strong',ids.length===1&&!extensionIds?mapLabel(view.maps,ids[0]):name),el('span',rangeText(range(view.maps,ids))));
      if(extensionIds)b.append(el('small','含延伸區域：'+mapsText(view.maps,extensionIds),'rainbow-maps'));
      else if(ids.length>1)b.append(el('small','實際地圖：'+mapsText(view.maps,ids),'rainbow-maps'));
      b.onclick=action; return b;
    };
    const panel = (name, back) => {
      const h=el('div',null,'world-map-detail-heading'), title=el('h3',name);
      title.id='worldMapDetailTitle'; h.append(title);
      if(back){const b=el('button','返回');b.onclick=back;h.append(b);}
      const end=el('button','關閉');end.onclick=close;h.append(end);
      detail.replaceChildren(h);show();
    };
    const selectWithBack = (id, back) => {
      Promise.resolve(select(id)).then(() => {
        if (detail.classList.contains('hidden')) return;
        if(config.pendingMapIds.includes(id))detail.append(el('p','此樓層沿用既有索引，入口關係仍待來源核對。','rainbow-pending'));
        const b=el('button','返回地圖選單','rainbow-back');b.onclick=back;
        detail.querySelector('.world-map-detail-heading')?.append(b);
      });
    };
    const floors = (g, back) => {
      const rows = g.mapIds.map(id=>view.maps[id]).sort((a,b)=>
        (a.dungeon?.order??999)-(b.dungeon?.order??999)||a.id.localeCompare(b.id,undefined,{numeric:true}));
      if(rows.length===1){selectWithBack(rows[0].id,back);return;}
      panel(g.name,back);
      for(const row of rows)detail.append(choice(row.name,[row.id],()=>selectWithBack(row.id,()=>floors(g,back))));
    };
    const group = (g, back) => {
      if(!g.extensions.length){floors(g,back);return;}
      panel(g.name,back);
      detail.append(choice('主區域 · '+g.name,g.mapIds,()=>floors(g,()=>group(g,back))));
      for(const child of g.extensions)detail.append(choice(child.name,idsOf(child),()=>group(child,()=>group(g,back)),
        child.extensions.length?child.extensions.flatMap(idsOf):null));
    };
    const cellPanel = c => {
      panel(c.label);
      if(c.verified===false)detail.append(el('p','入口關係待核對，此區域獨立保留。'));
      for(const g of c.groups)detail.append(choice(g.name,g.mapIds,()=>group(g,()=>cellPanel(c)),
        g.extensions.length?g.extensions.flatMap(idsOf):null));
    };
    nodes.replaceChildren();
    for(const c of model.cells){
      const b=el('button',null,'rainbow-cell world-map-region');b.type='button';b.dataset.mapIds=c.mapIds.join(' ');
      b.style.cssText=`left:${c.col*10}%;top:${c.row*12.5}%;width:10%;height:12.5%`;
      const r=range(view.maps,c.mapIds);
      b.setAttribute('aria-label',`${c.label} ${rangeText(r)}`);
      b.title=`${c.label}：${mapsText(view.maps,c.mapIds)}`;
      b.append(el('span',c.label,'rainbow-name'),el('span',rangeText(r),'rainbow-level'));
      if(c.groups.some(g=>g.extensions.length))b.append(el('span','含延伸區域','rainbow-extension'));
      // G8L-212: a single tap opens the panel after MapZoom's double-tap window; a double tap
      // (MapZoom onGesture, or the same rule here) cancels it, since the open panel makes the stage inert.
      b.onclick=event=>{
        if(!(image.complete&&image.naturalWidth))return;
        const zoom=root.MapZoom,last=pendingTap;cancelPendingTap();
        if(!zoom||!event?.detail){cellPanel(c);return;}
        if(zoom.isDoubleTap(last,event))return;
        pendingTap={t:event.timeStamp,x:event.clientX,y:event.clientY,timer:setTimeout(()=>{pendingTap=null;cellPanel(c);},zoom.TAP_MS)};
      };nodes.append(b);
    }
    const ready=()=>{nodes.inert=!(image.complete&&image.naturalWidth);nodes.dataset.ready=String(!nodes.inert);};
    image.onload=ready;image.onerror=ready;ready();
    return model;
  }
  const api={hidden,range,rangeText,mapLabel,mapsText,grid,listRows,mount,cancelPendingTap};
  root.RainbowWorldMap=api;
  if(typeof module!=='undefined'&&module.exports)module.exports=api;
})(globalThis);
