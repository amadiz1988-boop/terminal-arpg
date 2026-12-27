import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { runInNewContext } from 'node:vm';

const [web, native] = process.argv.slice(2);
const stack = join(web,'ops/ro-stack');
const hashes = {};
const read = async (root, path) => {
  const data = await readFile(join(root,path));
  hashes[(root === native ? 'native/' : 'web/') + path] = createHash('sha256').update(data).digest('hex');
  return data;
};
const text = async (root,path) => (await read(root,path)).toString('utf8').replace(/^\uFEFF/,'');
const load = async path => {
  await read(web,'ops/ro-stack/'+path);
  return import(pathToFileURL(join(stack,path)).href);
};
const [{ parseRathenaMapCache }, { buildWorldMapTeleportCatalog, parseTownMapFlags, parseBlockedWorldMapFlags },
       { buildPlayerWorldMapProjection }, { loadWarpGraph }] = await Promise.all([
  load('dashboard/map-field-format.mjs'), load('persistent-agent/world-map-teleport-catalog.mjs'),
  load('persistent-agent/player-world-map-projection.mjs'), load('persistent-agent/map-route.mjs'),
]);
const json = async path => JSON.parse(await text(web,path));
const mapInfo = await json('public/ro/data/map-info.json');
const mapNames = (await json('public/ro/data/map-names.json')).entries;
const sourceIndex = await json('ops/ro-stack/persistent-agent/world-map-teleport-source.json');
const mapCache = new Map();
for (const file of ['db/import/map_cache.dat','db/re/map_cache.dat','db/map_cache.dat']) {
  const data = await read(native,file).catch(error => {
    if (error.code !== 'ENOENT') throw error;
    return null;
  });
  if (data) for (const [map,row] of parseRathenaMapCache(data)) if (!mapCache.has(map)) mapCache.set(map,row);
}
const flags = async (paths,parse) =>
  new Set((await Promise.all(paths.map(async path => [...parse(await text(native,path))]))).flat());
const townFlagMaps = await flags(['npc/mapflag/town.txt','npc/re/mapflag/town.txt'],parseTownMapFlags);
const blockedFlagMaps = await flags(['npc/mapflag/nowarpto.txt','npc/re/mapflag/nowarpto.txt','npc/mapflag/gvg.txt',
  'npc/re/mapflag/gvg.txt','npc/mapflag/battleground.txt'],parseBlockedWorldMapFlags);
const graph = await loadWarpGraph(native);
const catalog = await buildWorldMapTeleportCatalog({mapInfo,mapNames,sourceIndex,mapCache,townFlagMaps,blockedFlagMaps,
  graph,publicRoot:join(web,'public')});
const savedPointSources = await Promise.all(['npc/kafras/kafras.txt','npc/re/kafras/kafras.txt']
  .map(async path => ({path,text:await text(native,path)})));
const projected = buildPlayerWorldMapProjection({mapInfo,mapNames,sourceIndex,mapCache,townFlagMaps,
  graph,catalog,savedPointSources});
const script = await text(web,'ops/ro-stack/dashboard/player-rainbow-bridge.js');
const match = script.match(/^function rainbowRows\([\s\S]*?^\}/m);
if (!match) throw Error('彩虹橋城鎮清單函式找不到');
const rainbowRows = runInNewContext(match[0]+'\nrainbowRows',{RainbowWorldMap:{range:()=>null}});
const tabs = rainbowRows({worldMap:projected.worldMap,destinationList:projected.destinationList,
  maps:[],towns:[...projected.townRows.values()]},{},[]);
const visible = tabs.filter(row=>row.kind==='towns').map(({map,name})=>{
  const row = projected.townRows.get(map);
  return {map,name,location_class:row.locationClass,landing:row.landing};
}).sort((a,b)=>a.map.localeCompare(b.map));
console.log(JSON.stringify({visible_town_destinations:visible,source_sha256:hashes},null,2));
