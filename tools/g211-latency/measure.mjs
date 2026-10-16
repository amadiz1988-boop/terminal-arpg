// G8L-211 read-only measurement: server load at N viewers, client request accounting, screen latency.
// Usage: node measure.mjs --pid 41480 --base http://127.0.0.1:8788 --levels 0,1,10 --duration 60
//          --latency-seconds 100 --widths 1280,390 --out <local-output-dir>
//          [--latency-account "test-accounts-20261015.json[1]"] [--warmup 10] [--skip-load] [--skip-latency]
// Never prints secrets. Only GET/observe (login + 進入遊戲 view switch); DB access is SELECT-only.
import { spawn } from 'node:child_process';
import { mkdir, readFile, writeFile, stat, open } from 'node:fs/promises';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs, loadCandidateAccounts, openDb, select, inspectAccount, FORBIDDEN_CHAR_IDS, RUNTIME_DIR, pct, avg, round } from './lib-common.mjs';
import { readOnlyGuard, launchBrowser, loginStorageState, waitForGame, Accounting, attachAccounting } from './lib-viewer.mjs';

import { createHash } from 'node:crypto';
import { writeReport } from './report.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const a = parseArgs();
if (a.multi) { await import('./measure-multi.mjs'); process.exit(process.exitCode ?? 0); }
const PID = Number(a.pid ?? 41480);
const BASE = (a.base ?? 'http://127.0.0.1:8788').replace(/\/$/, '');
const LEVELS = String(a.levels ?? '0,1,10').split(',').map(Number);
const DURATION = Number(a.duration ?? 60);
const WARMUP = Number(a.warmup ?? 10);
const LAT_SECONDS = Number(a['latency-seconds'] ?? 100);
const WIDTHS = String(a.widths ?? '1280,390').split(',').map(Number);
const OUT = resolve(a.out ?? join(here, 'run-' + new Date().toISOString().replace(/[:.]/g, '-')));
const LAT_LABEL = a['latency-account'] ?? 'test-accounts-20261015.json[1]';
const LABELS = a.accounts ? String(a.accounts).split(';') : null;
await mkdir(OUT, { recursive: true });
const log = (...m) => console.log(new Date().toISOString().slice(11, 19), ...m);

// ---------- accounts: verify is_test=1 (SELECT only) ----------
const db = await openDb();
const children = new Set();
const verified = [];
for (const c of await loadCandidateAccounts()) {
  if (LABELS && !LABELS.includes(c.label)) continue;
  const info = await inspectAccount(db, c.username);
  if (!info || info.isTest !== 1) { log(`skip ${c.label}: is_test=${info?.isTest}`); continue; }
  if (info.chars.some((ch) => FORBIDDEN_CHAR_IDS.has(ch.char_id))) { log(`skip ${c.label}: forbidden char`); continue; }
  verified.push({ ...c, accountId: info.accountId, charId: info.chars[0]?.char_id, map: info.chars[0]?.last_map });
}
if (!verified.length) throw new Error('no verified is_test=1 account');
log('verified test accounts:', verified.map((v) => `${v.label}(acct ${v.accountId}, char ${v.charId})`).join(', '));
const pub = (v) => ({ label: v.label, accountId: v.accountId, charId: v.charId });

// ---------- access log check ----------
async function accessLogInfo() {
  const dir = join(RUNTIME_DIR, 'dashboard');
  try {
    const st = JSON.parse((await readFile(join(dir, 'state.json'), 'utf8')).replace(/^\uFEFF/, ''));
    const files = Object.values(st).filter((v) => typeof v === 'string' && /\.log$/.test(v));
    const out = [];
    for (const f of files) { try { out.push({ file: f, bytes: (await stat(f)).size }); } catch {} }
    return { stateJsonLogs: out };
  } catch (e) { return { error: String(e.message) }; }
}

// ---------- load sampler ----------
function sampleLoad(seconds, outFile) {
  return new Promise((res, rej) => {
    const p = spawn('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', join(here, 'sample-load.ps1'),
      '-ProcessId', String(PID), '-Seconds', String(seconds), '-Out', outFile], { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    children.add(p); p.once('exit', () => children.delete(p));
    let err = ''; p.stderr.on('data', (d) => (err += d));
    p.on('exit', async (code) => {
      if (code !== 0) return rej(new Error('sampler failed: ' + err.slice(0, 400)));
      const rows = (await readFile(outFile, 'utf8')).replace(/^\uFEFF/, '').trim().split(/\r?\n/).map((l) => JSON.parse(l));
      res(rows);
    });
  });
}
function loadStats(rows) {
  const n = rows.map((r) => r.cpuNormPct), raw = rows.map((r) => r.cpuRawPct), ws = rows.map((r) => r.workingSetMB), pv = rows.map((r) => r.privateMB);
  return {
    samples: rows.length, cores: rows[0]?.cores,
    cpuNormPct: { avg: round(avg(n)), p95: round(pct(n, 95)), max: round(Math.max(...n)) },
    cpuRawPct: { avg: round(avg(raw)), p95: round(pct(raw, 95)), max: round(Math.max(...raw)) },
    workingSetMB: { avg: round(avg(ws)), max: round(Math.max(...ws)), first: ws[0], last: ws.at(-1) },
    privateMB: { avg: round(avg(pv)), max: round(Math.max(...pv)), first: pv[0], last: pv.at(-1) },
    handles: { first: rows[0]?.handles, last: rows.at(-1)?.handles }, threads: { first: rows[0]?.threads, last: rows.at(-1)?.threads },
  };
}

const sourcePath = join(RUNTIME_DIR, '..', '..', 'ops', 'ro-stack', 'dashboard.mjs');
const sourceBytes = await readFile(sourcePath);
const result = {
  meta: { startedAt: new Date().toISOString(), pid: PID, base: BASE, levels: LEVELS, durationSec: DURATION, warmupSec: WARMUP,
    latencySeconds: LAT_SECONDS, widths: WIDTHS, outDir: OUT, accounts: verified.map(pub), node: process.version },
  source: { path: sourcePath, sha256: createHash('sha256').update(sourceBytes).digest('hex'), gitUserSupplied: 'origin/main 1ec2bd36, no #211 changes', gitVerified: false, reason: 'Production deployment directory has no .git; recorded file hash is the comparison evidence.' },
  accessLog: null, load: {}, latency: {}, screenshots: {}, notes: [],
};
if (a['resume-load']) {
  const prior=JSON.parse(await readFile(join(OUT,'RESULT.json'),'utf8'));
  if(prior.meta.pid!==PID || prior.meta.base!==BASE || LEVELS.some(l=>prior.load[l]?.server.samples!==DURATION))throw new Error('resume-load requires completed matching load stages');
  result.load=prior.load;result.meta.startedAt=prior.meta.startedAt;result.meta.resumedAt=new Date().toISOString();result.notes.push('Load phases retained from uninterrupted completed measurement; latency instrument corrected after source revealed reconstructed authoritative timestamps.');
}
result.accessLog = { ...(await accessLogInfo()), note: 'dashboard.mjs has no HTTP access log; stdout/stderr only carry startup/errors' };

let browser;
const closeAll = async () => { try { await browser?.close(); } catch {} browser = null; };
async function logDelta(before) {
  const rows = [];
  for (const f of before.stateJsonLogs ?? []) {
    const end = (await stat(f.file)).size, bytes = Math.max(0, end-f.bytes);
    let httpAccessLines = 0;
    if (bytes) { const h = await open(f.file, 'r'); try { const b=Buffer.alloc(Math.min(bytes, 1048576)); await h.read(b,0,b.length,f.bytes); httpAccessLines=b.toString().split(/\r?\n/).filter(x=>/\b(GET|POST|PUT|DELETE|PATCH) \/[^ ]*.*\b[1-5][0-9]{2}\b/.test(x)).length; } finally {await h.close();} }
    rows.push({file:f.file,startBytes:f.bytes,endBytes:end,addedBytes:bytes,httpAccessLines});
  }
  return rows;
}
for (const signal of ['SIGINT','SIGTERM']) process.on(signal, async () => {
  for (const child of children) child.kill();
  await closeAll(); await db.end(); process.exit(signal === 'SIGINT' ? 130 : 143);
});

// ---------- load levels ----------
try {
if (!a['skip-load']) {
  for (const level of LEVELS) {
    log(`level ${level}: preparing`);
    const accts = []; const pages = [];
    if (level > 0) {
      browser = await launchBrowser();
      const states = {};
      for (const v of verified.slice(0, level)) states[v.label] = await loginStorageState(browser, BASE, v);
      const users = verified.slice(0, Math.min(level, verified.length));
      await Promise.all(Array.from({ length: level }, async (_, i) => {
        const v = users[i % users.length];
        const ctx = await browser.newContext({ storageState: states[v.label], viewport: { width: 1280, height: 800 } });
        const blocked = await readOnlyGuard(ctx);
        const page = await ctx.newPage();
        const acct = new Accounting(); acct.active = false;
        await attachAccounting(page, acct);
        await page.goto(BASE + '/', { waitUntil: 'domcontentloaded', timeout: 45000 });
        await waitForGame(page, 45000);
        accts.push({ acct, blocked, viewer: i, account: v.label, inGame: await page.evaluate(() => !!document.querySelector('#game')?.offsetParent) });
        pages.push(page);
      }));
      log(`level ${level}: ${accts.filter((x) => x.inGame).length}/${level} viewers in game; warmup ${WARMUP}s`);
      await new Promise((r) => setTimeout(r, WARMUP * 1000));
    }
    const logsBefore = await accessLogInfo();
    const t0 = Date.now();
    for (const x of accts) x.acct.reset(t0);
    const rows = await sampleLoad(DURATION, join(OUT, `load-${level}.jsonl`));
    const t1 = Date.now();
    for (const x of accts) x.acct.stop(t1);
    await Promise.all(accts.flatMap(x => [...x.acct.pending]));
    const per = accts.map((x) => ({ viewer: x.viewer, account: x.account, inGame: x.inGame, blockedWrites: x.blocked, ...x.acct.summary() }));
    const agg = { requests: 0, bytes: 0, sseMessages: 0, sseBytes: 0, wsFrames: 0, wsBytes: 0, endpoints: {} };
    for (const p of per) {
      agg.requests += p.requests; agg.bytes += p.totalBytes; agg.sseMessages += p.sse.messages; agg.sseBytes += p.sse.bytes;
      agg.wsFrames += p.ws.framesIn + p.ws.framesOut; agg.wsBytes += p.ws.bytesIn + p.ws.bytesOut;
      for (const [k, e] of Object.entries(p.endpoints)) {
        const t = (agg.endpoints[k] ??= { count: 0, bytes: 0, failed: 0 }); t.count += e.count; t.bytes += e.bodyBytes + e.headerBytes; t.failed += e.failed;
      }
    }
    const secs = (t1 - t0) / 1000;
    agg.endpoints = Object.fromEntries(Object.entries(agg.endpoints).sort((x, y) => y[1].count - x[1].count)
      .map(([k, v]) => [k, { ...v, perSec: round(v.count / secs, 3) }]));
    result.load[level] = {
      viewers: level, windowStart: new Date(t0).toISOString(), windowEnd: new Date(t1).toISOString(),
      server: loadStats(rows), processLogWindow: await logDelta(logsBefore),
      browserStateAtEnd: await Promise.all(pages.map(async (p,i)=>({viewer:accts[i].viewer,inGame:await p.locator('#game').isVisible(),visible:await p.evaluate(()=>document.visibilityState),taken:await p.evaluate(()=>typeof stateStreamSession !== 'undefined' && stateStreamSession.isTaken()),blockedWrites:accts[i]?.blocked}))),
      client: { seconds: round(secs), requests: agg.requests, reqPerSec: round(agg.requests / secs, 3), bytes: agg.bytes,
        bytesPerSec: round(agg.bytes / secs), sseMessages: agg.sseMessages, sseBytes: agg.sseBytes, wsFrames: agg.wsFrames, wsBytes: agg.wsBytes,
        endpoints: agg.endpoints, perViewer: per.map((p) => ({ viewer: p.viewer, account: p.account, inGame: p.inGame, requests: p.requests, reqPerSec: round(p.reqPerSec, 3), totalBytes: p.totalBytes, failed: p.failed, responseBodyBytes:p.responseBodyBytes,responseHeaderBytes:p.responseHeaderBytes,streamBytes:p.streamBytes,ws:p.ws,blockedWrites:p.blockedWrites,sse: { messages: p.sse.messages, bytes: p.sse.bytes } })) },
    };
    log(`level ${level}: cpuNorm avg ${result.load[level].server.cpuNormPct.avg}% p95 ${result.load[level].server.cpuNormPct.p95}% ws ${result.load[level].server.workingSetMB.avg}MB req/s ${result.load[level].client.reqPerSec}`);
    await writeFile(join(OUT, 'RESULT.json'), JSON.stringify(result,null,1));
    await closeAll();
    await new Promise((r) => setTimeout(r, 3000));
  }
}

// ---------- latency: exact authoritative timestamp -> related DOM mutation ----------
const PAGE_PROBE = () => {
  const report = d => { try { window.__g211report(d); } catch {} };
  const start = () => {
    const mo = new MutationObserver(ms => {
      // Only actual header/minimap render mutations; exclude the local freshness timer.
      const ids = [...new Set(ms.map(m => m.target.id || m.target.parentElement?.id).filter(Boolean))];
      if (!ids.some(id => ['mapPosition','hpText','spText','location'].includes(id))) return;
      let live = null;
      try { live = typeof minimapLive === 'undefined' ? null : minimapLive; } catch {}
      report({ t: Date.now(), at: Number(live?.freshness?.authoritativeAt ?? live?.updatedAt ?? 0),
        x:live?.playerX,y:live?.playerY,hp: document.querySelector('#hpText')?.textContent, phase: live?.runtimePhase ?? null, targets: ids });
    });
    mo.observe(document.documentElement, {subtree:true,childList:true,characterData:true});
  };
  if (document.documentElement) start(); else document.addEventListener('DOMContentLoaded',start);
};
const stats = arr => ({n:arr.length,p50:pct(arr,50),p95:pct(arr,95),max:arr.length?Math.max(...arr):null,min:arr.length?Math.min(...arr):null});
async function latencyRun(width) {
  const v = verified.find(x=>x.label===LAT_LABEL) ?? verified.at(-1);
  log(`latency ${width}: observing test char ${v.charId} for ${LAT_SECONDS}s`);
  browser = await launchBrowser();
  const state = await loginStorageState(browser, BASE, v);
  const height = width <= 480 ? 844 : 800;
  const ctx = await browser.newContext({storageState:state,viewport:{width,height},deviceScaleFactor:1,isMobile:width<=480,hasTouch:width<=480});
  const blocked = await readOnlyGuard(ctx), dom=[];
  await ctx.exposeBinding('__g211report', (_src,d)=>dom.push(d));
  await ctx.addInitScript(PAGE_PROBE);
  const page = await ctx.newPage(), acct = new Accounting(); acct.active=false;
  await attachAccounting(page,acct);
  await page.goto(BASE+'/',{waitUntil:'domcontentloaded',timeout:45000});
  await waitForGame(page,45000);
  await page.waitForTimeout(5000);
  // Clock observations use a request midpoint; clocks stay on this Windows host.
  const clocks=[];
  for(let i=0;i<8;i++){const lo=Date.now();const bt=await page.evaluate(()=>Date.now());const hi=Date.now();clocks.push({offsetMs:bt-(lo+hi)/2,roundTripMs:hi-lo});}
  const dq0=Date.now();const dr=(await select(db,'SELECT ROUND(UNIX_TIMESTAMP(CURRENT_TIMESTAMP(3))*1000) AS now_ms'))[0];const dq1=Date.now();
  const dbClock={offsetMs:Number(dr.now_ms)-(dq0+dq1)/2,roundTripMs:dq1-dq0};
  const browserOffset=clocks.sort((x,y)=>x.roundTripMs-y.roundTripMs)[0].offsetMs;
  const changes=[], gaps=[];let previous=null,lastPoll=0,polls=0;dom.length=0;
  acct.reset();const started=Date.now(),until=started+LAT_SECONDS*1000;
  while(Date.now()<until){
    const q0=Date.now();
    const row=(await select(db,'SELECT char_id,hp,sp,runtime_phase,x,y,ROUND(UNIX_TIMESTAMP(updated_at)*1000) AS epoch_ms FROM persistent_agent_live_status WHERE char_id=?',[v.charId]))[0];
    const q1=Date.now();polls++;if(lastPoll)gaps.push(q1-lastPoll);lastPoll=q1;
    if(row){row.epoch_ms=Number(row.epoch_ms);if(previous&&row.epoch_ms!==previous.epoch_ms)changes.push({tServer:row.epoch_ms,tDetected:q1,q0,q1,hp:row.hp,phase:row.runtime_phase,x:row.x,y:row.y,selfChanged:row.hp!==previous.hp||row.sp!==previous.sp||row.runtime_phase!==previous.runtime_phase,positionChanged:row.x!==previous.x||row.y!==previous.y});previous=row;}
    await new Promise(r=>setTimeout(r,Math.max(0,100-(Date.now()-q0))));
  }
  await page.waitForTimeout(2500);acct.stop();await Promise.all([...acct.pending]);
  const samples=changes.map(c=>{
    const e=dom.find(e=>Math.abs(e.at-c.tServer)<=50 && e.t-browserOffset>=c.tServer && Number(e.hp?.split('/')[0].trim())===c.hp && Number(e.x)===c.x && Number(e.y)===c.y && changes.filter(other=>Math.abs(e.at-other.tServer)<=50).length===1);
    return {...c,tServerShared:c.tServer-dbClock.offsetMs,matched:!!e,tDom:e?e.t-browserOffset:null,domMs:e?round(e.t-browserOffset-c.tServer+dbClock.offsetMs,1):null,reconstructedAt:e?.at??null,timestampDeltaMs:e?e.at-c.tServer:null,targets:e?.targets??[],domHp:e?.hp??null};
  });
  const matched=samples.filter(s=>s.matched),self=matched.filter(s=>s.selfChanged);
  const screenshot=join(OUT,`screenshot-${width}.png`);
  if(!await page.locator('#game').isVisible() || await page.locator('#password').isVisible())throw new Error('screenshot safety: game not visible');
  await page.screenshot({path:screenshot});result.screenshots[width]=screenshot;
  result.latency[width]={viewport:{width,height},account:pub(v),seconds:LAT_SECONDS,windowStart:new Date(started).toISOString(),windowEnd:new Date(Date.now()).toISOString(),dbPolls:polls,dbPollIntervalMs:stats(gaps),serverChanges:changes.length,selfChanges:changes.filter(c=>c.selfChanged).length,matchedSamples:matched.length,serverToDomMutationMs:stats(matched.map(s=>s.domMs)),selfStateToDomMutationMs:stats(self.map(s=>s.domMs)),method:'DB updated_at epoch is uniquely within 50ms of minimapLive reconstructed freshness.authoritativeAt; HP and player X/Y must equal DB. MutationObserver only mapPosition/hpText/spText/location. Server reconstructs at Date.now()-SQL ageMs, hence exact epoch equality is invalid. Timer-only mutations excluded; repeated snapshot updates separate from actual HP/SP/phase changes.',clock:{browser:clocks,appliedBrowserOffsetMs:browserOffset,appliedDbOffsetMs:dbClock.offsetMs,db:dbClock},blockedWrites:blocked,client:acct.summary(),domEvents:dom.length,unmatched:changes.length-matched.length};
  await writeFile(join(OUT,`latency-${width}-samples.json`),JSON.stringify(samples,null,1));
  await writeFile(join(OUT,'RESULT.json'),JSON.stringify(result,null,1));
  log(`latency ${width}: ${matched.length}/${changes.length} bounded unique snapshot matches, p50 ${result.latency[width].serverToDomMutationMs.p50}ms p95 ${result.latency[width].serverToDomMutationMs.p95}ms; HP/SP/phase changes ${result.latency[width].selfChanges}`);
  await closeAll();
}

  if (!a['skip-latency']) for (const w of WIDTHS) await latencyRun(w);
} catch (error) {
  result.failure = {code:error.code??error.name,stage:'measurement',message:'Measurement interrupted; inspect completed stages. No credential values recorded.'};
  log('measurement failed:',error.code??error.name);process.exitCode=1;
} finally {
  for(const child of children) child.kill();
  await closeAll();
  await db.end();
  result.meta.finishedAt = new Date().toISOString();
  result.source.sha256After=createHash('sha256').update(await readFile(sourcePath)).digest('hex');
  result.meta.durationTotalSec=round((Date.parse(result.meta.finishedAt)-Date.parse(result.meta.startedAt))/1000);
  result.cleanup={browserClosed:browser===null,samplerChildren:children.size};
  await writeFile(join(OUT, 'RESULT.json'), JSON.stringify(result, null, 1));
  await writeReport(result,here,OUT);
  log('wrote', join(OUT, 'RESULT.json'));
}
