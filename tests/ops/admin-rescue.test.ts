import { describe, it, expect } from 'vitest';
import { randomUUID } from 'node:crypto';
import { mkdtemp, readFile, writeFile, mkdir, rename, rm } from 'node:fs/promises';
import { join, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { runInNewContext } from 'node:vm';
import { assertHandlerNativeWaitAllowed, withLegacyHandlerNativeWaitPermit } from '../../ops/ro-stack/persistent-agent/handler-native-wait-context.mjs';
import { createAdminRescueTransport, createAdminRescueRoute, createRescueStorage } from '../../ops/ro-stack/dashboard/admin-rescue.mjs';
import { kafraItemStorable } from '../../ops/ro-stack/dashboard/kafra-contract.mjs';
import { createAdminQuarantineRecoveryTransport } from '../../ops/ro-stack/dashboard/admin-quarantine-recovery.mjs';
import { defaultCanonicalConfig } from '../../ops/ro-stack/dashboard/config-schema.mjs';
import { createFarmOperationLifecycle } from '../../ops/ro-stack/dashboard/farm-operation-lifecycle.mjs';

const adminContext = { actorAdminId: 'fixture-admin', authMethod: 'LOCAL_ADMIN_TOKEN' };
const identity = { charId: 150035, accountId: 2000170, online: false };
const itemIdentity = { internalId: 1, itemId: 501, equip: 0, identify: 1, refine: 0,
  attribute: 0, expireTime: 0, favorite: 0, bound: 0, equipSwitch: 0, enchantGrade: 0,
  uniqueId: '0', cards: [0,0,0,0], options: Array.from({length:5}, () => ({ id:0, value:0, param:0 })) };

type CanonicalConfig = { version:number; revision:number; supply: {
  services: { buy: {rules: Array<{maxAmount:number}>} }; [key:string]:unknown;
}; [key:string]:unknown };
type State = typeof identity & { revision:number; agentEnabled:boolean; controlOwner:string;
  ownershipState:string; runtimeState:string; agentMode:string; taskType:string|null; targetMap:string|null };
type Live = typeof identity & {fresh:boolean;resident:boolean;revision:number;map:string};
type CommandIntent = {commandId:string;action:string;expectedRevision:number;[key:string]:unknown};
type Command = CommandIntent & {charId:number;status:string;resultingRevision?:number;payload?:unknown};
type Receipt = {charId:number;requestId:string;[key:string]:unknown};
type AuditEvent = {result:string;[key:string]:unknown};
type Store = {read:(cid:number,id:string)=>Promise<Receipt|null>;write:(r:Receipt)=>Promise<void>;backup:()=>Promise<string>};
type Kafra = typeof identity & {consistent:boolean;available:boolean;revision:number;inventoryGeneration:number;
  storageGeneration:number;service:{npc:string;map:string;storageMenuIndex:number};
  inventory:Array<{inventoryIndex:number;inventoryGeneration:number;itemId:number;amount:number;itemIdentity:typeof itemIdentity}>;storage:unknown[]};
type FixtureDeps = {
  readIdentity:()=>Promise<typeof identity>;readState:()=>Promise<State>;readLive:()=>Promise<Live>;
  readConfig:()=>Promise<{config:CanonicalConfig}>;readKafra:()=>Promise<Kafra>;
  queueCommand:(account:unknown,cid:number,body:CommandIntent,payload?:unknown)=>Promise<Command>;
  readCommand:(account:unknown,cid:number,id:string)=>Promise<Command|undefined>;
  saveConfig:(account:unknown,body:{config:CanonicalConfig;expectedRevision:number})=>Promise<{config:CanonicalConfig}>;
  selectMap:(account:unknown,mapId:string,kind:string)=>Promise<{targetMap:string;kind:string;command:Command|null}>;
  supplyEnabled:()=>boolean;store:Store;audit:(event:AuditEvent)=>Promise<void>;locks?:Map<number,string>;
  farm:{operations:ReturnType<typeof createFarmOperationLifecycle>;
    writeMarker:()=>Promise<void>;waitCommand:()=>Promise<{status:string}>};
};
type FixtureOverrides = Partial<Omit<FixtureDeps,'store'>> & {store?:Partial<Store>};
const configFixture = () => defaultCanonicalConfig(4) as CanonicalConfig;

function fixture(overrides: FixtureOverrides = {}) {
  const {store:storeOverrides, ...dependencyOverrides}=overrides;
  let config = configFixture();
  let state: State = { ...identity, revision: 106, agentEnabled: true, controlOwner: 'SERVER_AGENT',
    ownershipState: 'SERVER_AGENT', runtimeState: 'ACTIVE', agentMode: 'SERVICE_FAILED', taskType: 'SERVICE', targetMap: 'g8l_hub' };
  let live: Live = { ...identity, fresh: true, resident: true, revision: 106, map: 'g8l_hub' };
  const order: string[] = [], receipts = new Map<string,Receipt>(), commands = new Map<string,Command>(), events: AuditEvent[] = [];
  const operations = createFarmOperationLifecycle(), cancel = operations.cancel;
  operations.cancel = (...args) => { order.push('fence'); return cancel(...args); };
  const kafra: Kafra = { ...identity, consistent: true, available: true, revision: 106,
    inventoryGeneration: 21, storageGeneration: 7, service: {npc: '#G8L_HubStorage', map:'g8l_hub', storageMenuIndex:1},
    inventory: [{ inventoryIndex:0, inventoryGeneration:21, itemId:501, amount:100, itemIdentity }], storage: [] };
  const store = { read: async (cid: number, id: string) => receipts.get(`${cid}:${id}`) ?? null,
    write: async (r: Receipt) => { order.push('journal'); receipts.set(`${r.charId}:${r.requestId}`, structuredClone(r)); },
    backup: async () => { order.push('backup'); return 'backup-id'; }, ...storeOverrides };
  const deps: FixtureDeps = { readIdentity: async () => identity, readState: async () => state,
    readLive: async () => live, readConfig: async () => ({config}), readKafra: async () => kafra,
    queueCommand: async (_a, cid, body, payload) => {
      order.push('native'); const command = { charId:cid, ...body, status:'QUEUED', payload };
      commands.set(body.commandId, command); return command;
    }, readCommand: async (_a, _cid, id) => commands.get(id),
    saveConfig: async (_a, body) => {
      order.push('config'); config = {...body.config, revision: body.expectedRevision+1}; return {config};
    }, selectMap: async (_a, mapId, kind) => {
      order.push('map'); return { targetMap:mapId, kind, command: null };
    }, supplyEnabled: () => true, store, audit: async (event) => { order.push(`audit:${event.result}`); events.push(event); },
    farm: { operations,
      writeMarker: async () => { order.push('marker'); }, waitCommand: async () => ({status:'CONFIRMED'}) }, ...dependencyOverrides };
  deps.store = store;
  const transport = createAdminRescueTransport(deps);
  const request = (action='stop', extra:Record<string,unknown>={}) => transport.submit({charId:String(identity.charId), action,
    adminContext, originAllowed:true, body:{requestId:randomUUID(),expectedRevision:106,...extra}});
  return {deps, transport, request, order, receipts, commands, events, kafra,
    updateState: (patch:Partial<State>) => { state = {...state,...patch}; }, updateLive:(patch:Partial<Live>) => {live={...live,...patch};} };
}

describe('G8L-220 administrator rescue', () => {
  it('stops SERVICE_FAILED through Native after backup/audit and the real farm cancellation fence', async () => {
    const f=fixture(); const result=await f.request();
    expect(result.status).toBe(202); expect(result.body.command.action).toBe('stop_farm');
    expect(f.order.indexOf('backup')).toBeLessThan(f.order.indexOf('marker'));
    expect(f.order.indexOf('audit:ADMITTED')).toBeLessThan(f.order.indexOf('native'));
    expect(f.order.filter(x=>x==='fence')).toHaveLength(1);
    expect(f.order.indexOf('fence')).toBeLessThan(f.order.indexOf('marker'));
    expect(f.order.indexOf('marker')).toBeLessThan(f.order.indexOf('native'));
    expect(result.body.state).toBe('QUEUED');
  });
  it('keeps stop available when unrelated config or Kafra read models are unavailable', async () => {
    const f=fixture({readConfig:async()=>{throw new Error('config');},readKafra:async()=>{throw new Error('kafra');}});
    expect((await f.request()).status).toBe(202);
  });
  it('denies support, missing admin and origin before player reads or writes', async () => {
    for(const context of [{adminContext:null},{supportSession:true},{originAllowed:false}]) {
      const f=fixture({readIdentity:async()=>{throw new Error('must not read');}});
      const result=await f.transport.submit({charId:'150035',action:'stop',adminContext,originAllowed:true,
        body:{requestId:randomUUID(),expectedRevision:106},...context});
      expect(result.status).toBe(403); expect(f.order).toEqual([expect.stringMatching(/^audit:/)]);
    }
  });
  it('fails backup or admission audit without command/config writes', async () => {
    const backup=fixture({store:{backup:async()=>{throw new Error('disk');}}});
    expect((await backup.request()).body.error).toBe('BACKUP_FAILED'); expect(backup.commands.size).toBe(0);
    const audit=fixture({audit:async()=>{throw new Error('audit unavailable');}});
    expect((await audit.request()).body.error).toBe('AUDIT_FAILED'); expect(audit.commands.size).toBe(0);
  });
  it('rejects stale PA revisions and unknown fields without backups', async () => {
    const f=fixture(); expect((await f.request('stop',{expectedRevision:105})).body.error).toBe('stale_revision');
    expect((await f.request('stop',{accountId:1})).status).toBe(422); expect(f.order).not.toContain('backup');
  });
  it('replays identical requests and rejects changed intent across transport recreation', async () => {
    const f=fixture(); const body={requestId:randomUUID(),expectedRevision:106};
    const input={charId:'150035',action:'stop',adminContext,originAllowed:true,body};
    const first=await f.transport.submit(input);
    const restarted=createAdminRescueTransport(f.deps);
    expect(await restarted.submit(input)).toEqual(first); expect(f.order.filter(x=>x==='native')).toHaveLength(1);
    expect((await restarted.submit({...input,body:{...body,expectedRevision:107}})).body.error).toBe('idempotency_conflict');
  });
  it('preserves unknown admissions after a lost Native response and does not dispatch again', async () => {
    let calls=0; const f=fixture({queueCommand:async()=>{calls++;throw new Error('connection lost');}});
    const input={charId:'150035',action:'stop',adminContext,originAllowed:true,
      body:{requestId:randomUUID(),expectedRevision:106}};
    expect((await f.transport.submit(input)).status).toBe(503);
    expect((await createAdminRescueTransport(f.deps).submit(input)).status).toBe(503); expect(calls).toBe(1);
  });
  it('saves only supplied canonical supply through CAS and Native configure_supply_policy', async () => {
    const f=fixture(); const supply=structuredClone(configFixture().supply);
    f.updateState({agentMode:'PERSISTENT_IDLE'});
    supply.services.buy.rules[0].maxAmount=80;
    const result=await f.request('supply-rules',{configRevision:4,supply});
    expect(result.status).toBe(202); expect(result.body.configRevision).toBe(5);
    expect(result.body.command.action).toBe('configure_supply_policy');
    expect(result.body.command.payload.supplyPolicy.buyRules[0].maxAmount).toBe(80);
    expect(f.order.indexOf('backup')).toBeLessThan(f.order.indexOf('config'));
    const stale=fixture(); stale.updateState({agentMode:'PERSISTENT_IDLE'});
    expect((await stale.request('supply-rules',{configRevision:3,supply})).body.error).toBe('CONFIG_REVISION_CONFLICT');
    const disabled=fixture({supplyEnabled:()=>false});
    expect((await disabled.request('supply-rules',{configRevision:4,supply})).status).toBe(501);
  });
  it('delegates map selection and keeps its workflow pending', async () => {
    const f=fixture(); const result=await f.request('grind-target',{mapId:'prt_fild08'});
    expect(result.status).toBe(202); expect(result.body.operation.targetMap).toBe('prt_fild08');
    expect(f.order.indexOf('backup')).toBeLessThan(f.order.indexOf('map'));
  });
  it('uses exact Kafra row identity and both generations and rejects stale selections', async () => {
    const input={itemId:501, inventoryIndex:0,inventoryGeneration:21,storageGeneration:7,quantity:50,itemIdentity};
    const f=fixture(); const result=await f.request('storage-deposit',input);
    expect(result.status).toBe(202); expect(result.body.command.npcName).toBe('#G8L_HubStorage');
    expect(result.body.command.action).toBe('service_storage_deposit');
    expect((await fixture().request('storage-deposit',{...input,storageGeneration:6})).body.error).toBe('KAFRA_SELECTION_STALE');
    expect((await fixture().request('storage-deposit',{...input,itemIdentity:{...itemIdentity,refine:1}})).body.error).toBe('KAFRA_SELECTION_STALE');
  });
  it('marks kafra inventory rows storable by item class', () => {
    const row=(itemId:number,equip=0)=>({itemId,itemIdentity:{equip}});
    expect(kafraItemStorable(row(601),{type:'DelayConsume',category:'consumable'})).toBe(false);
    expect(kafraItemStorable(row(602),{type:'DelayConsume',category:'consumable'})).toBe(false);
    expect(kafraItemStorable(row(1750),{type:'Ammo',category:'equipment',equipment:true})).toBe(false);
    expect(kafraItemStorable(row(1201),{type:'Weapon',category:'equipment',equipment:true})).toBe(false);
    expect(kafraItemStorable(row(2301),{type:'Armor',category:'equipment',equipment:true})).toBe(false);
    expect(kafraItemStorable(row(501),{type:'Healing',category:'consumable'})).toBe(false);
    expect(kafraItemStorable(row(909),{type:'Etc',category:'etc'})).toBe(true);
    expect(kafraItemStorable(row(4001),{type:'Card',category:'card'})).toBe(true);
    expect(kafraItemStorable(row(909,2),{type:'Etc',category:'etc'})).toBe(false);
    expect(kafraItemStorable(row(99999),undefined)).toBe(true);
  });
  it('wires storable into the readKafraSnapshot inventory rows', async () => {
    const source=await readFile(new URL('../../ops/ro-stack/dashboard.mjs',import.meta.url),'utf8')+'\n'+await readFile(new URL('../../ops/ro-stack/player-settings.mjs',import.meta.url),'utf8');
    expect(source).toContain('row.storable = kafraItemStorable(row, resolveItemAsset(row.itemId))');
  });
  it('requires confirmed revision and authoritative idle readback for a stop result', async () => {
    const f=fixture();const queued=await f.request();const id=queued.body.requestId;
    const input={charId:'150035',requestId:id,adminContext,originAllowed:true};
    expect((await f.transport.result(input)).body.ok).toBe(false);
    const command=f.commands.get(id);
    if(!command) throw new Error('fixture command missing');
    command.status='CONFIRMED';command.resultingRevision=107;
    expect((await f.transport.result(input)).body.ok).toBe(false);
    f.updateState({revision:107,agentMode:'PERSISTENT_IDLE',taskType:null,targetMap:null});f.updateLive({revision:107});
    expect((await f.transport.result(input)).body.state).toBe('CONFIRMED');
    f.updateLive({fresh:false});expect((await f.transport.result(input)).body.ok).toBe(false);
  });
  it('confirms supply-rules from a JSON string targetRules readback', async () => {
    const f=fixture(); const supply=structuredClone(configFixture().supply);
    f.updateState({agentMode:'PERSISTENT_IDLE'}); supply.services.buy.rules[0].maxAmount=80;
    const queued=await f.request('supply-rules',{configRevision:4,supply}); const id=queued.body.requestId;
    const input={charId:'150035',requestId:id,adminContext,originAllowed:true};
    const command=f.commands.get(id); if(!command) throw new Error('missing');
    command.status='CONFIRMED'; command.resultingRevision=107;
    f.updateState({revision:107,targetRules:JSON.stringify({supplyPolicy:(command.payload as {supplyPolicy:unknown}).supplyPolicy})} as Partial<State>);
    f.updateLive({revision:107});
    const done=await f.transport.result(input); expect(done.body.state).toBe('CONFIRMED'); expect(done.body.ok).toBe(true);
  });
  it('confirms grind-target and storage-deposit and fails them on a later rejected coordinator command', async () => {
    const g=fixture(); const queued=await g.request('grind-target',{mapId:'prt_fild08'});
    const input={charId:'150035',requestId:queued.body.requestId,adminContext,originAllowed:true};
    expect((await g.transport.result(input)).body.state).toBe('PENDING');
    g.updateState({revision:106,agentMode:'AUTO_FARM',targetMap:'prt_fild08'}); g.updateLive({map:'prt_fild08'});
    const ok=await g.transport.result(input); expect(ok.body.state).toBe('CONFIRMED');
    const s=fixture(); const dep=await s.request('storage-deposit',{itemId:501,inventoryIndex:0,inventoryGeneration:21,storageGeneration:7,quantity:50,itemIdentity});
    const sin={charId:'150035',requestId:dep.body.requestId,adminContext,originAllowed:true};
    expect((await s.transport.result(sin)).body.state).toBe('PENDING');
    const cmd=s.commands.get(dep.body.requestId); if(!cmd) throw new Error('missing'); cmd.status='REJECTED';
    expect((await s.transport.result(sin)).body.state).toBe('FAILED');
  });
  it('records FAILED for explicit Native rejection after admission and 409 for config conflicts', async () => {
    const err=Object.assign(new Error('stale_revision'),{statusCode:409});
    const f=fixture({queueCommand:async()=>{throw err;}}); const r=await f.request();
    expect(r.status).toBe(409);
    const input={charId:'150035',requestId:r.body.requestId,adminContext,originAllowed:true};
    expect((await f.transport.result(input)).body.state).toBe('FAILED');
    const conflict=Object.assign(new Error('config_revision_conflict'),{code:'CONFIG_REVISION_CONFLICT'});
    const c=fixture({saveConfig:async()=>{throw conflict;}}); c.updateState({agentMode:'PERSISTENT_IDLE'});
    const res=await c.request('supply-rules',{configRevision:4,supply:configFixture().supply});
    expect(res.status).toBe(409); expect(res.body.error).toBe('CONFIG_REVISION_CONFLICT');
  });
  it('audits result polling only when the state changes', async () => {
    const f=fixture(); const queued=await f.request(); const input={charId:'150035',requestId:queued.body.requestId,adminContext,originAllowed:true};
    const before=f.events.length;
    await f.transport.result(input); await f.transport.result(input);
    expect(f.events.length).toBe(before);
  });
  it('denies at route level and rejects null or malformed bodies with 422', async () => {
    const f=fixture(); let output={status:0,body:{} as Record<string,unknown>};
    const make=(resolveContext:()=>unknown,requestBody:()=>Promise<unknown>)=>createAdminRescueRoute({...f.deps,resolveContext,originAllowed:()=>true,
      requestBody,json:(_r:unknown,status:number,body:Record<string,unknown>)=>{output={status,body};},
      sql:async()=>'',escapeSql:(v:unknown)=>String(v),issueGrant:async()=>{},instancesRoot:'fixture/instances',outputRoot:'fixture/rescue',maxLiveAgeMs:15000});
    const req={method:'POST',headers:{}};
    await make(()=>null,async()=>({}))(new URL('http://fixture/api/admin/characters/150035/agent/stop'),req,{});
    expect(output.status).toBe(403);
    for(const path of ['agent/stop','quarantine-recovery']) {
      await make(()=>adminContext,async()=>null)(new URL(`http://fixture/api/admin/characters/150035/${path}`),req,{});
      expect(output.status).toBe(422); expect(output.body.error).toBe('invalid_payload');
      await make(()=>adminContext,async()=>{throw new Error('bad json');})(new URL(`http://fixture/api/admin/characters/150035/${path}`),req,{});
      expect(output.status).toBe(422);
    }
  });
  it('shares per-character exclusion with other admin actions', async () => {
    const f=fixture({locks:new Map([[150035,'farm']])});
    expect((await f.request()).body.error).toBe('operation_in_progress');expect(f.commands.size).toBe(0);
  });
  it('handles actual route paths, GET snapshot, result polling and method denial', async () => {
    const f=fixture();let output={status:0,body:{config:{revision:0}}};
    const route=createAdminRescueRoute({...f.deps,resolveContext:()=>adminContext,originAllowed:()=>true,
      requestBody:async()=>({requestId:randomUUID(),expectedRevision:106}),json:(_r:unknown,status:number,body:typeof output.body)=>{output={status,body};},
      sql:async()=>'',escapeSql:(v:unknown)=>String(v),issueGrant:async()=>{},
      instancesRoot:'fixture/instances',outputRoot:'fixture/rescue',maxLiveAgeMs:15000});
    const req={method:'POST',headers:{}};
    expect(await route(new URL('http://fixture/api/admin/characters/150035/agent/stop'),req,{})).toBe(true);
    expect(output.status).toBe(202);
    await route(new URL('http://fixture/api/admin/characters/150035/rescue-state'),{...req,method:'GET'},{});
    expect(output.body.config.revision).toBe(4);
    await route(new URL('http://fixture/api/admin/characters/150035/agent/stop'),{...req,method:'GET'},{});
    expect(output.status).toBe(405);
  });
});

describe('offline quarantine Native boundary', () => {
  function recovery(options:{accepted?:number}={}) {
    let prior='';const order:string[]=[];
    const row=['2000170','106','SERVER_AGENT','QUARANTINED','QUARANTINED','1','0','0','g8l_hub','100',
      'AUTO_FARM','FARM','prt_fild08','AUTH_SESSION_LOST',String(options.accepted??0)].join('\t'); // PK-N5 #11: resident comes from the push
    const transport=createAdminQuarantineRecoveryTransport({
      sql:async(query:string)=>{
        if(query.includes('SELECT char_id,action'))return prior;
        if(query.includes('SELECT s.account_id'))return row;
        if(query.includes('INSERT IGNORE INTO persistent_agent_command')) {order.push('native');prior=`150103\trecover_quarantined_to_idle\t106\tQUEUED`;return '1';}
        throw new Error('unexpected query');
      },audit:async(e:{result:string})=>{order.push(`audit:${e.result}`);},issueGrant:async()=>{order.push('grant');},
      backup:async()=>{order.push('backup');return 'backup-id';},readLiveRow:async()=>null,
    });
    const input={charId:'150103',requestId:randomUUID(),expectedRevision:106,adminContext,originAllowed:true,supportSession:false};
    return {transport,input,order};
  }
  it('queues dormant offline recovery and reuses the original command ID after retry',async()=>{
    const f=recovery();const first=await f.transport.submit(f.input);
    expect(first.status).toBe(202);expect(first.body.commandId).toBe(f.input.requestId);
    expect(f.order.indexOf('backup')).toBeLessThan(f.order.indexOf('native'));
    expect((await f.transport.submit(f.input)).body.commandId).toBe(first.body.commandId);
    expect(f.order.filter(x=>x==='native')).toHaveLength(1);
    expect((await f.transport.submit({...f.input,expectedRevision:107})).body.error).toBe('idempotency_conflict');
  });
  it('blocks outstanding accepted Native mutations without backup, grants or enqueue',async()=>{
    const f=recovery({accepted:1});expect((await f.transport.submit(f.input)).body.error).toBe('RECOVERY_NATIVE_COMMAND_PENDING');
    expect(f.order).toEqual(['audit:RECOVERY_NATIVE_COMMAND_PENDING']);
  });
});

describe('rescue files and missing player instance', () => {
  it('rejects an admin map revision race before clearing or writing pending travel',async()=>{
    const source=await readFile(new URL('../../ops/ro-stack/dashboard.mjs',import.meta.url),'utf8')+'\n'+await readFile(new URL('../../ops/ro-stack/player-settings.mjs',import.meta.url),'utf8');
    const start=source.indexOf('async function queueManualRainbowIntentOnce(');
    const end=source.indexOf('\nasync function queuePlayerWorldMapTeleport',start);
    let writes=0, cancellations=0;
    const select=runInNewContext(source.slice(start,end)+'\nqueueManualRainbowIntentOnce',{
      assertHandlerNativeWaitAllowed, withLegacyHandlerNativeWaitPermit,
      manualRainbowAdmissions:new Map(),
      playerWorldMapProjection:{farmRows:new Map([['prt_fild08',{kind:'farm',farmSelectionAvailable:true}]] )},
      farmOperations:{cancel:async(_id:number,work:()=>Promise<unknown>)=>{cancellations++;return work();}},randomUUID,
      readAgentStateRow:async()=>({revision:107}),
      HttpError:class extends Error {constructor(public statusCode:number,message:string){super(message);}},
      writeJsonAtomic:async()=>{writes++;},
    });
    await expect(select({accountId:2000170,characterId:150035},'prt_fild08','farm',null,106)).rejects.toThrow('stale_revision');
    expect(writes).toBe(0);
    expect(cancellations).toBe(0);
  });
  it('creates nested instance folders for the shared atomic writer used by both farm paths',async()=>{
    const source=await readFile(new URL('../../ops/ro-stack/dashboard.mjs',import.meta.url),'utf8')+'\n'+await readFile(new URL('../../ops/ro-stack/player-settings.mjs',import.meta.url),'utf8');
    const start=source.indexOf('async function writeJsonAtomic('),end=source.indexOf('\nfunction applySupplyHub',start);
    const writer=runInNewContext(source.slice(start,end)+'\nwriteJsonAtomic',{writeFile,rename,mkdir,dirname,randomUUID});
    const root=await mkdtemp(join(tmpdir(),'g8l220-instance-'));
    try {
      const path=join(root,'instances','player_2000170','world-map-relocation.json');
      await writer(path,{cancelled:true});expect(JSON.parse(await readFile(path,'utf8')).cancelled).toBe(true);
      await writer(path,{targetMap:'prt_fild08'});expect(JSON.parse(await readFile(path,'utf8')).targetMap).toBe('prt_fild08');
    } finally {expect(root.startsWith(join(tmpdir(),'g8l220-instance-'))).toBe(true);await rm(root,{recursive:true,force:true});}
  });
  it('writes fsynced backups and survives a new store instance without replacing the backup',async()=>{
    const root=await mkdtemp(join(tmpdir(),'g8l220-storage-'));const id=randomUUID();
    const sql=async(query:string)=>query.includes('COLUMN_NAME')?'id\nvalue':'1\toriginal';
    try {
      const deps={sql,instancesRoot:join(root,'instances'),outputRoot:join(root,'rescue')};
      const store=createRescueStorage(deps);
      await store.backup({charId:150035,requestId:id,beforeState:{accountId:2000170}});
      await store.write({charId:150035,requestId:id,phase:'ADMITTED'});
      expect((await createRescueStorage(deps).read(150035,id)).phase).toBe('ADMITTED');
      const path=join(root,'rescue','backups','150035',`${id}.json`);
      const before=await readFile(path,'utf8');expect(JSON.parse(before).tables.inventory.rowsTsv).toBe('1\toriginal');
      expect(await store.backup({charId:150035,requestId:id,beforeState:{accountId:2000170}})).toBe(id);
      expect(await readFile(path,'utf8')).toBe(before);
    }finally{expect(root.startsWith(join(tmpdir(),'g8l220-storage-'))).toBe(true);await rm(root,{recursive:true,force:true});}
  });
  it('persists FAILED from its own command so it survives removal of the command row', async () => {
    const command:Command={charId:150035,commandId:randomUUID(),action:'world_map_teleport',expectedRevision:106,status:'REJECTED'};
    const g=fixture({selectMap:async(_a,mapId,kind)=>({targetMap:mapId,kind,command})});
    const queued=await g.request('grind-target',{mapId:'prt_fild08'});
    const input={charId:'150035',requestId:queued.body.requestId,adminContext,originAllowed:true};
    g.commands.set(command.commandId,command);
    expect((await g.transport.result(input)).body.state).toBe('FAILED');
    g.commands.delete(command.commandId);
    expect((await g.transport.result(input)).body.state).toBe('FAILED');
    expect(g.receipts.get(`150035:${queued.body.requestId}`)?.phase).toBe('FAILED');
  });
  it('keeps UNKNOWN for non-rejection 4xx such as 403 and 429 after admission', async () => {
    for (const statusCode of [403, 429]) {
      const f=fixture({queueCommand:async()=>{throw Object.assign(new Error('blocked'),{statusCode});}}); const r=await f.request();
      expect(r.status).toBe(statusCode);
      const input={charId:'150035',requestId:r.body.requestId,adminContext,originAllowed:true};
      expect((await f.transport.result(input)).body.state).toBe('UNKNOWN');
    }
  });
  it('confirms storage-deposit through the Kafra readback', async () => {
    const s=fixture(); const dep=await s.request('storage-deposit',{itemId:501,inventoryIndex:0,inventoryGeneration:21,storageGeneration:7,quantity:50,itemIdentity});
    const id=dep.body.requestId as string; const sin={charId:'150035',requestId:id,adminContext,originAllowed:true};
    const cmd=s.commands.get(id); if(!cmd) throw new Error('missing');
    const slot=(amount:number)=>({amount,itemIdentity});
    cmd.status='CONFIRMED'; cmd.resultingRevision=107;
    (cmd as Record<string,unknown>).receipt={commandId:id,operation:'DEPOSIT',accountId:identity.accountId,charId:identity.charId,storId:0,
      outcome:'CONFIRMED',reason:'ok',sourceIndex:0,destinationIndex:0,itemId:501,amount:50,itemIdentity,
      inventoryGenerationBefore:21,inventoryGenerationAfter:22,storageGenerationBefore:7,storageGenerationAfter:8,
      resultingRevision:107,capacityBefore:1,capacityAfter:1,sourceAmountBefore:100,sourceAmountAfter:50,
      destinationAmountBefore:0,destinationAmountAfter:50,zenyBefore:0,zenyAfter:0,storageTicketsBefore:0,storageTicketsAfter:0,
      inventoryBefore:[slot(100)],inventoryAfter:[slot(50)],storageBefore:[null],storageAfter:[slot(50)]};
    s.updateState({revision:107}); s.updateLive({revision:107});
    expect((await s.transport.result(sin)).body.state).toBe('PENDING');
    Object.assign(s.kafra,{revision:107,inventoryGeneration:22,storageGeneration:8,
      inventory:[{inventoryIndex:0,inventoryGeneration:22,itemId:501,amount:50,itemIdentity}],
      storage:[{storageIndex:0,itemId:501,amount:50,itemIdentity}]});
    const done=await s.transport.result(sin); expect(done.body.state).toBe('CONFIRMED'); expect(done.body.ok).toBe(true);
  });
  it('refuses to reuse an incomplete or mismatched backup file',async()=>{
    const root=await mkdtemp(join(tmpdir(),'g8l220-storage-'));const id=randomUUID();
    const sql=async(query:string)=>query.includes('COLUMN_NAME')?'id\nvalue':'1\toriginal';
    try {
      const store=createRescueStorage({sql,instancesRoot:join(root,'instances'),outputRoot:join(root,'rescue')});
      const dir=join(root,'rescue','backups','150035');await mkdir(dir,{recursive:true});
      const path=join(dir,`${id}.json`);
      await writeFile(path,'{"schema":"admin-rescue-backup-v1","requestId"','utf8');
      await expect(store.backup({charId:150035,requestId:id,beforeState:{accountId:2000170}})).rejects.toThrow();
      await writeFile(path,JSON.stringify({schema:'admin-rescue-backup-v1',requestId:randomUUID()}),'utf8');
      await expect(store.backup({charId:150035,requestId:id,beforeState:{accountId:2000170}})).rejects.toThrow();
      const f=fixture({store:{backup:async()=>{throw new Error('x');}}});
      expect((await f.request()).body.error).toBe('BACKUP_FAILED');
    }finally{expect(root.startsWith(join(tmpdir(),'g8l220-storage-'))).toBe(true);await rm(root,{recursive:true,force:true});}
  });
});
