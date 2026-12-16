import {expect,it} from 'vitest';
import {spawnSync} from 'node:child_process';
import {readFileSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
const root=fileURLToPath(new URL('../../',import.meta.url));
const moduleUrl=(file:string)=>new URL(`../../ops/ro-stack/${file}`,import.meta.url).href;
const executor='web-own-command-executor.mjs', store='auction-web-store.mjs';
// C8: only in-memory registerHooks edits. Every mutant needs an exact unique
// anchor AND the intended public-behavior AssertionError; parse/tool errors
// cannot be counted as a kill. Each process has its own heap and explicit timeout.
const mutations=[
  {name:'F1 GET kicks again',file:'dashboard.mjs',scenario:'c8-recovery',from:"const command = await commandResultPush.readView(account, charId, commandId);",to:"const command = await commandResultPush.readView(account, charId, commandId); if (command?.status === 'QUEUED') void auctionService.kick(charId);",expected:'C8 GET must not kick Web work'},
  {name:'F1 failed drain not healed',file:executor,scenario:'c8-recovery',from:'if (failed.delete(cid)) rows = null;',to:'',expected:'a failed drain must be healed by the next command'},
  {name:'F5 hand-off re-scans',file:executor,scenario:'route',from:'schedule(Number(cid), [[commandId, Number(cid)]])',to:'schedule(Number(cid))',expected:'the inserted row is handed over without a QUEUED scan'},
  {name:'F1 omit permanent failure settlement',file:executor,scenario:'failed-handler',from:"return execute(command, 'WEB_COMMAND_FAILED');",to:'throw error;',expected:'nonretry handler error must settle REJECTED'},
  {name:'F2 recovery blocks listen',file:'dashboard.mjs',scenario:'startup',from:'dashboardServer.listen(port, host, () => {',to:'await auctionService.recover(); dashboardServer.listen(port, host, () => {',expected:'recovery must begin only after listen without blocking it'},
  {name:'F2 remove cleanup character fence',file:executor,scenario:'retention',from:'WHERE char_id=? AND action IN (${actionSql()}) AND command_status IN',to:'WHERE action IN (${actionSql()}) AND command_status IN',expected:'cleanup must not touch another character'},
  {name:'F2 remove cleanup bound',file:executor,scenario:'retention',from:'INTERVAL ? DAY) LIMIT ?`, [cid, retentionDays, recoverMax]',to:'INTERVAL ? DAY)`, [cid, retentionDays, recoverMax]',expected:'character cleanup has a fixed batch bound'},
  {name:'F5 remove POST kick',file:'dashboard.mjs',scenario:'route',from:'void auctionService.submit(account.characterId, reply.data.command.commandId);',to:';',expected:'HTTP response must precede executor work'},
  {name:'F5 kick in inner capture',file:'dashboard.mjs',scenario:'route',from:'const value = await auctionService[method](account, await requestBody(request));',to:'const value = await auctionService[method](account, await requestBody(request)); void auctionService.submit(account.characterId, value.commandId);',expected:'HTTP response must precede executor work'},
  {name:'M1 remove row lock',file:executor,scenario:'row-lock',from:'AND char_id=? FOR UPDATE`, [command[0], command[1]])',to:'AND char_id=?`, [command[0], command[1]])',expected:'row lock permits exactly one handler application across processes'},
  {name:'M1 remove terminal status CAS',file:executor,scenario:'terminal-cas',from:`AND command_status='QUEUED'", [status, reason, raw, command[0], command[1]])`,to:'", [status, reason, raw, command[0], command[1]])',expected:'terminal CAS must fail closed'},
  {name:'M2 terminal update outside transaction',file:executor,scenario:'atomic',from:'const [changed] = await db.query(',to:'await db.commit(); const [changed] = await db.query(',expected:'business and terminal must roll back atomically'},
  {name:'M3 await execution before HTTP response',file:'dashboard.mjs',scenario:'route',from:`const sent = json(response, reply.status, reply.data, reply.headers);
      // G8L-211 PK-W4 W-S-13: hand the inserted row to the executor after the 202 (no QUEUED re-scan; GET never kicks, rule 12).
      if (reply.status === 202 && ['/api/auction/watch', '/api/auction/mail/meta'].includes(url.pathname) && reply.data?.command?.status === 'QUEUED')
        void auctionService.submit(account.characterId, reply.data.command.commandId);`,to:`if (reply.status === 202 && ['/api/auction/watch', '/api/auction/mail/meta'].includes(url.pathname) && reply.data?.command?.status === 'QUEUED')
        await auctionService.submit(account.characterId, reply.data.command.commandId);
      const sent = json(response, reply.status, reply.data, reply.headers);`,expected:'HTTP response must precede executor work'},
  {name:'M4 publish before COMMIT',file:executor,scenario:'publish',from:'await db.commit();\n        metrics.executed++;',to:'publish(rowView(command, status, reason), raw); await db.commit();\n        metrics.executed++;',expected:'published result must already be durable'},
  {name:'M5 unbounded startup recovery',file:executor,scenario:'cap',from:"WHERE command_status='QUEUED' AND action IN (${actionSql()}) ORDER BY command_seq LIMIT ?",to:"WHERE command_status='QUEUED' AND action IN (${actionSql()}) ORDER BY command_seq",expected:'recoverMax caps all execution'},
  {name:'M6 ACCEPTED execution state',file:executor,scenario:'accepted',from:"let status = 'CONFIRMED', reason = null, receipt = null;",to:"let status = 'ACCEPTED', reason = null, receipt = null;",expected:'Web execution must never use ACCEPTED'},
  {name:'M7 introduce periodic recovery',file:executor,scenario:'timer',from:'const chains = new Map(), waiting = [], idleWaiters = [], failed = new Set();',to:'const chains = new Map(), waiting = [], idleWaiters = [], failed = new Set(); setInterval(() => {}, 1000);',expected:'execution must not create polling timers'},
  {name:'M8 remove watch cap',file:store,scenario:'watch-limit',from:"if (rows.length >= 10) fail('WATCH_LIMIT', 409);",to:'',expected:'eleventh watch must be rejected'},
  {name:'M8 remove owner binding',file:store,scenario:'owner',from:"if (!rows.length) fail('ownership_conflict', 403);",to:'',expected:'owner guard must reject'},
  {name:'M8 remove recipient guard',file:store,scenario:'recipient',from:"SELECT mail_id FROM g8l_mail WHERE mail_id=? AND dest_char_id=? FOR UPDATE",to:'SELECT mail_id FROM g8l_mail WHERE mail_id=? FOR UPDATE',expected:'recipient guard must reject'},
  {name:'M8 remove attachment protection',file:store,scenario:'attachment',from:" AND NOT EXISTS (SELECT 1 FROM g8l_mail_attachment a WHERE a.mail_id=g8l_mail.mail_id AND a.state<>'CLAIMED')",to:'',expected:'attachment guard must reject'},
  {name:'M9 synchronous HTTP 200',file:'dashboard.mjs',scenario:'route',from:"method === 'sendText' ? 200 : 202",to:'200',expected:'writes must respond HTTP 202, never synchronous 200'},
  {name:'M10 expiry overwrites terminal state',file:executor,scenario:'expiry-cas',from:`AND command_status='QUEUED'", [status, reason, raw, command[0], command[1]])`,to:'", [status, reason, raw, command[0], command[1]])',expected:'expiry CAS must not overwrite a terminal row'},
  {name:'extra writer stores ACCEPTED',file:'command-queue-writer.mjs',scenario:'accepted',from:"'${payloadHash}',${expectedRevision},'QUEUED'",to:"'${payloadHash}',${expectedRevision},'ACCEPTED'",expected:'Web intent must never be ACCEPTED'},
  {name:'extra claim and apply split transactions',file:executor,scenario:'split',from:"await db.query('SAVEPOINT web_own_apply');",to:"await db.commit(); await db.beginTransaction(); await db.query('SAVEPOINT web_own_apply');",expected:'claim and business cannot be split into separate transactions'},
];

// VM/module slice adapter for two real dashboard blocks. The outer json is the
// actual response send; the inner json is only reply capture. Execute both so
// a test cannot confuse capture with delivery (dashboard's production contract).
const dashboardAdapter=`function dashboardAdapter(source) {
  const start=source.indexOf("        const method = { '/api/auction/watch':");
  const end=source.indexOf("        throw new HttpError(404, 'auction_route_not_found');",start);
  const sendStart=source.indexOf('    if (reply) {',source.indexOf('async function handleDashboardRequest'));
  const sendEnd=source.indexOf('  } catch (error) {',sendStart);
  if(start<0||end<start||sendStart<0||sendEnd<sendStart)throw Error('ANCHOR_TOOL_ERROR dashboard adapter');
  const readStart=source.indexOf('async function getOwnershipCommandView('), readEnd=source.indexOf('async function ownershipCommandReadback(',readStart);
  const bootStart=source.indexOf('// One bounded startup'), bootEnd=source.indexOf(String.fromCharCode(10)+'});',bootStart)+4;
  if(readStart<0||readEnd<readStart||bootStart<0||bootEnd<bootStart)throw Error('ANCHOR_TOOL_ERROR lifecycle adapter');
  return 'import {WEB_OWN_ACTIONS} from "./web-own-command-executor.mjs";'+
    'export async function auctionRoute(ctx){const {url,request,auctionService,account,requestBody,json,response,HttpError}=ctx;'+source.slice(start,end)+'}'+
    'export async function sendReply(ctx){const {reply,response,account,url,auctionService,admissionVerdict,json}=ctx;'+source.slice(sendStart,sendEnd)+'}'+
    'export async function readCommandView(ctx,...args){const {commandResultPush,auctionService,HttpError,ownershipCommandReadback}=ctx;const commandIdPattern=/^[a-f0-9-]{36}$/;'+source.slice(readStart,readEnd)+'return getOwnershipCommandView(...args);}' +
    'export async function startDashboard(ctx){const {auctionService,dashboardServer,port,host,console}=ctx;'+source.slice(bootStart,bootEnd)+'}';
}`;
const fixtureUrl=new URL('./fixtures/jd2-web-own-scenarios.mjs',import.meta.url).href;
function execute(mutation: typeof mutations[number] | null, scenario?: string) {
  const target=mutation?moduleUrl(mutation.file):'';
  const hook=`import {registerHooks} from 'node:module';${dashboardAdapter}
    registerHooks({load(url,context,next){const result=next(url,context);let source=String(result.source??'');
      if(url===${JSON.stringify(target)}){const from=${JSON.stringify(mutation?.from??'')};if(source.split(from).length!==2)throw Error('ANCHOR_TOOL_ERROR mutant');source=source.replace(from,${JSON.stringify(mutation?.to??'')});}
      if(url===${JSON.stringify(moduleUrl('dashboard.mjs'))})source=dashboardAdapter(source);
      return source===String(result.source??'')?result:{...result,source};}});`;
  const exercise=`import {runScenario,scenarioNames} from ${JSON.stringify(fixtureUrl)};for(const name of ${mutation?JSON.stringify([mutation.scenario]):scenario?JSON.stringify([scenario]):'scenarioNames'})await runScenario(name);console.log('SCENARIOS_PASS');`;
  return spawnSync(process.execPath,['--max-old-space-size=512','--import=data:text/javascript;base64,'+Buffer.from(hook).toString('base64'),'--input-type=module','-e',exercise],{cwd:root,encoding:'utf8',timeout:15_000,windowsHide:true});
}
it.each(['c8-recovery','failed-handler','startup','retention'])('r6 public behavior control %s',scenario=>{
  const child=execute(null,scenario),output=(child.stdout??'')+(child.stderr??'');
  expect(child.error).toBeUndefined();expect(child.status,output).toBe(0);expect(output).toContain('SCENARIOS_PASS');
},20_000);
it('mutation control: all real public behavior scenarios pass without edits',()=>{
  const child=execute(null),output=(child.stdout??'')+(child.stderr??'');
  expect(child.error).toBeUndefined();expect(child.status,output).toBe(0);expect(output).toContain('SCENARIOS_PASS');
},20_000);
for(const mutation of mutations)it(`reverse mutation ${mutation.name}`,()=>{
  expect(readFileSync(fileURLToPath(moduleUrl(mutation.file)),'utf8').split(mutation.from),`unique anchor ${mutation.name}`).toHaveLength(2);
  const child=execute(mutation),output=(child.stdout??'')+(child.stderr??'');
  expect(child.error,output).toBeUndefined();
  expect(output).not.toMatch(/ANCHOR_TOOL_ERROR|SyntaxError|ReferenceError|TypeError|Unexpected SQL at fixture boundary/);
  expect(child.status,output).toBe(1);expect(output).toContain('AssertionError');expect(output).toContain(mutation.expected);
},20_000);
