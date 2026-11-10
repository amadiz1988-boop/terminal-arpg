import { afterEach, describe, expect, test } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { progressChild } from '../../scripts/lib/progress-child.mjs';

// Expectations: g211-ops-place-design DESIGN.md §2.2 items 1-4/6 (ops_lifecycle item, OPS_ITEM_MIXED,
// OPS_BASE_MANIFEST_REQUIRED, PROD line endings, dry-run (a) syntax (b) OPS_SCRIPT_RUNNING (c) LIFECYCLE_BUSY,
// worker lifecycle.lock -> FAILED_NOTHING_CHANGED, rollback same checks), §2.3 (resident launcher is uncertain, not
// blocked). ENTRY is the seven DESIGN §2.2 3(b) names (the registry also makes map-launcher one: R2 describe). Lock opening is the one restart-map.ps1:48 /
// restart-group.ps1:163 / cutover:227 use (FileShare None).
// Only the public CLI in -FixtureRoot mode is driven; every process started here is killed by its own PID.
const CRLF = (lines: string[]) => lines.join('\r\n') + '\r\n';
const ENTRY = ['ro-stack', 'restart-map', 'restart-group', 'cutover-login-char-boot-tasks', 'register-boot-tasks', 'login-launcher', 'char-launcher']
  .map(name => `ops/ro-stack/${name}.ps1`);
// Every fixture script is runnable: a sleeper, or with G211_CHILD a parent that waits on one child (a resident launcher).
const runnable = (header: string) => CRLF([`# ${header}`,
  "if($env:G211_CHILD){$c=Start-Process powershell.exe -ArgumentList '-NoProfile','-Command','Start-Sleep -Seconds 600' -WindowStyle Hidden -PassThru;Set-Content -LiteralPath $env:G211_READY -Value $c.Id;Wait-Process -Id $c.Id}elseif($env:G211_READY){Set-Content -LiteralPath $env:G211_READY -Value $PID;Start-Sleep -Seconds 600}"]);
const PREVIOUS: Record<string, string> = Object.fromEntries([...ENTRY, 'ops/ro-stack/restart-map.lib.ps1', 'ops/ro-stack/runtime-guard.ps1']
  .map(rel => [rel, runnable(`previous ${rel}`)]));
const ADDED = 'ops/ro-stack/restart-map-conf.lib.ps1';
const ITEM = [ADDED, 'ops/ro-stack/restart-map.lib.ps1', 'ops/ro-stack/restart-map.ps1'];
const candidateBytes = (rel: string) => runnable(`candidate ${rel}`);
const sha = (bytes: string | Buffer) => createHash('sha256').update(bytes).digest('hex').toUpperCase();
const ps = ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass'];
const win = (rel: string) => rel.replaceAll('/', '\\');
const byText = (a: string, b: string) => a < b ? -1 : a > b ? 1 : 0;

const roots: string[] = [];
const children: ChildProcess[] = [];
afterEach(async () => {
  for (const child of children.splice(0)) {
    if (child.exitCode !== null || child.signalCode !== null) continue;
    const exited = new Promise(resolve => child.once('exit', resolve));
    spawnSync('taskkill.exe', ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true });
    await exited;
  }
  for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
});
function put(file: string, bytes: string) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, bytes);
}
function fixture(item = ITEM) {
  const root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'g211-ops-lifecycle-')));
  roots.push(root);
  // Disposable tool copy at the same relative place as the real one, so runtime-scope.mjs stays byte-identical.
  const tool = path.join(root, 'ops/ro-stack/deploy-211');
  fs.cpSync('ops/ro-stack/deploy-211', tool, { recursive: true });
  for (const name of ['gacha-media.mjs', 'web-runtime-source-policy.mjs']) {
    put(path.join(root, 'ops/ro-stack', name), `export * from ${JSON.stringify(pathToFileURL(path.resolve('ops/ro-stack', name)).href)};\n`);
  }
  fs.mkdirSync(path.join(root, 'ops/ro-stack/dashboard'));
  fs.copyFileSync('ops/ro-stack/dashboard/service-media-list.mjs', path.join(root, 'ops/ro-stack/dashboard/service-media-list.mjs'));
  // PS has no registerHooks: mutate only this disposable copy, never the checkout.
  if (process.env.DEPLOY_211_OPS_MUTATION) {
    const m = JSON.parse(process.env.DEPLOY_211_OPS_MUTATION);
    const file = path.join(tool, m.file), text = fs.readFileSync(file, 'utf8');
    if (text.split(m.from).length !== 2) throw Error('MUTATION_TARGET_NOT_UNIQUE');
    fs.writeFileSync(file, text.replace(m.from, m.to));
    fs.appendFileSync(process.env.DEPLOY_211_MUTATION_APPLIED!, 'applied\n');
  }
  const target = path.join(root, 'target'), candidate = path.join(root, 'candidate'), runs = path.join(root, 'runs');
  for (const [rel, bytes] of Object.entries(PREVIOUS)) put(path.join(target, rel), bytes);
  fs.mkdirSync(path.join(target, '.local/ro-stack'), { recursive: true });
  fs.mkdirSync(candidate);
  for (const rel of item) put(path.join(candidate, rel), candidateBytes(rel));
  const base = path.join(root, 'base.json');
  put(base, JSON.stringify({ ...Object.fromEntries(Object.keys(PREVIOUS).map(rel => [rel, sha(PREVIOUS[rel])])), [ADDED]: 'ABSENT' }));
  return { root, tool, target, candidate, runs, base, lock: path.join(target, '.local/ro-stack/lifecycle.lock') };
}
type Fixture = ReturnType<typeof fixture>;
async function cli(f: Fixture, script: 'deploy' | 'rollback', args: string[], base = true) {
  const deployArgs = ['-CandidateDir', f.candidate, '-SourceCommit', 'a'.repeat(40), ...(base ? ['-BaseManifest', f.base] : [])];
  return progressChild('powershell.exe', [...ps, '-File', path.join(f.tool, `${script}-211.ps1`), '-DeployId', 'ops',
    '-ProductionRoot', f.target, '-RunRoot', f.runs, '-FixtureRoot', f.root, ...(script === 'deploy' ? deployArgs : []), ...args,
  ], { cwd: path.parse(f.root).root, encoding: 'utf8', windowsHide: true });
}
const read = (f: Fixture, name: string) => JSON.parse(fs.readFileSync(path.join(f.runs, 'ops', name), 'utf8').replace(/^﻿/, ''));
const bytesAt = (f: Fixture, rel: string) => fs.existsSync(path.join(f.target, rel)) ? fs.readFileSync(path.join(f.target, rel), 'utf8') : 'ABSENT';
const previousOf = (rel: string) => PREVIOUS[rel] ?? 'ABSENT';
// The helper may still be writing the file (Set-Content holds it): busy or missing = not ready yet, keep waiting.
function readyText(file: string) {
  try { return fs.readFileSync(file, 'utf8').trim(); } catch (error) {
    if (['ENOENT', 'EBUSY', 'EPERM'].includes((error as NodeJS.ErrnoException).code ?? '')) return '';
    throw error;
  }
}
async function waitForFile(file: string, child: ChildProcess, readyMs = 60_000) {
  const deadline = Date.now() + readyMs;
  while (!readyText(file)) {
    if (child.exitCode !== null) throw Error(`helper exited ${child.exitCode} before ${file}`);
    if (Date.now() > deadline) throw Error(`READY_TIMEOUT ${file}`);
    await new Promise(resolve => setTimeout(resolve, 50));
  }
}
async function start(f: Fixture, command: string, args: string[], env: Record<string, string> = {}, windowsVerbatimArguments = false, readyMs?: number) {
  const ready = path.join(f.root, `ready-${children.length}.txt`);
  const child = spawn(command, args, { windowsHide: true, stdio: 'ignore', windowsVerbatimArguments, env: { ...process.env, ...env, G211_READY: ready } });
  children.push(child);
  await waitForFile(ready, child, readyMs);
  return child;
}
// Holds a file the way restart-map.ps1:48 holds lifecycle.lock (or, with share ReadWrite, any other open handle).
const hold = (f: Fixture, file: string, share = 'None') => start(f, 'powershell.exe', [...ps, '-Command',
  `$h=[IO.File]::Open('${file.replaceAll("'", "''")}','OpenOrCreate','ReadWrite','${share}');Set-Content -LiteralPath $env:G211_READY -Value $PID;Start-Sleep -Seconds 600`]);
const SHARES = ['None', 'ReadWrite'];
// A real PowerShell process running PROD's own copy of the script (or another spelling of that path).
const running = (f: Fixture, rel: string, spell = (p: string) => p, env: Record<string, string> = {}) =>
  start(f, 'powershell.exe', [...ps, '-File', spell(path.join(f.target, rel))], env);
function expectExit(result: Awaited<ReturnType<typeof progressChild>>, code: number) {
  expect(result.status, result.stdout + result.stderr).toBe(code);
}
const blockers = (plan: { blockers: string[] }) => plan.blockers.join('\n');
const runningBlocker = (rel: string, pid?: number) => new RegExp(`^OPS_SCRIPT_RUNNING\\(${path.basename(rel).replaceAll('.', '\\.')} pid=${pid}\\)`, 'm');
const quote = (text: string) => text.replaceAll("'", "''");
// A PowerShell job whose command line is exactly `powershell.exe <tail>`, the way a PROD caller spells it.
const job = (f: Fixture, tail: string) => start(f, 'powershell.exe', [tail], {}, true);
// A process that only sleeps (not one of PROD's scripts): a live pid for ro-stack's lock content, or an unreadable job.
const sleeper = (f: Fixture) => start(f, 'powershell.exe', [...ps, '-Command', 'Set-Content -LiteralPath $env:G211_READY -Value $PID;Start-Sleep -Seconds 600']);
// ro-stack.ps1:296-300 Enter-LifecycleLock: ConvertTo-Json {mode,pid,startedAt} | Set-Content -Encoding utf8 (BOM), no handle kept.
const roStackLock = (f: Fixture, content: string) => put(f.lock, '﻿' + content);
const roStackOwner = (pid: number) => JSON.stringify({ mode: 'STOPPING', pid, startedAt: Date.now() });
const DEAD_PID = 999_999; // Windows process ids are multiples of 4: never alive.
// Pads a script with comment lines so copying, hashing and parsing it keeps the worker busy for a moment.
const padded = (bytes: string) => bytes + CRLF(Array.from({ length: 60_000 }, (_, i) => `# padding ${i} ${'x'.repeat(60)}`));
function setProd(f: Fixture, rel: string, bytes: string) {
  put(path.join(f.target, rel), bytes);
  put(f.base, JSON.stringify({ ...JSON.parse(fs.readFileSync(f.base, 'utf8')), [rel]: sha(bytes) }));
}
// Waits until `rel` has `size` bytes (or is gone: -1), then opens lifecycle.lock the way restart-map.ps1:48 does. Sizes, not
// hashes: reading the file could stop the worker replacing it. The worker writes its result file before it lets the lock go,
// so a free lock with no result file yet means the lock was let go during the swap.
async function lockDuringSwap(f: Fixture, rel: string, size: number, resultFile: string, act: () => ReturnType<typeof cli>) {
  const watcher = path.join(f.root, 'watch.ps1'), log = path.join(f.root, 'watch.txt');
  put(watcher, CRLF([
    `$t='${quote(path.join(f.target, rel))}';$res='NOT_SEEN';$deadline=(Get-Date).AddSeconds(300)`,
    'Set-Content -LiteralPath $env:G211_READY -Value $PID',
    `while((Get-Date) -lt $deadline -and -not (Test-Path -LiteralPath '${quote(resultFile)}')){`,
    '  $item=Get-Item -LiteralPath $t -ErrorAction SilentlyContinue;$now=if($item){$item.Length}else{-1}',
    `  if($now -eq ${size}){try{([IO.File]::Open('${quote(f.lock)}','OpenOrCreate','ReadWrite','None')).Dispose();$res=if(Test-Path -LiteralPath '${quote(resultFile)}'){'FREE_AFTER_RESULT'}else{'FREE_DURING_SWAP'}}catch{$res='HELD'};break}`,
    '}',
    `Set-Content -LiteralPath '${quote(log)}' -Value $res`]));
  const watching = await start(f, 'powershell.exe', [...ps, '-File', watcher]);
  const result = await act();
  if (watching.exitCode === null) await new Promise(resolve => watching.once('exit', resolve));
  return { result, watch: fs.readFileSync(log, 'utf8').trim() };
}
// Runs the deploy CLI with a Basic User token (what `runas /trustlevel:0x20000` builds: Safer NORMALUSER, Medium integrity), like
// an operator without admin rights: it cannot read the command line of the admin PowerShell processes this test starts.
const BASIC_USER = CRLF(['Add-Type @"', 'using System;using System.Runtime.InteropServices;', 'public static class BasicUser{',
  ' [StructLayout(LayoutKind.Sequential,CharSet=CharSet.Unicode)] public struct SI{public int cb;public string r,d,t;public int x,y,xs,ys,xc,yc,fa,fl;public short sw,cb2;public IntPtr r2,i,o,e;}',
  ' [StructLayout(LayoutKind.Sequential)] public struct PI{public IntPtr hp,ht;public int pid,tid;}',
  ' [StructLayout(LayoutKind.Sequential)] public struct SAA{public IntPtr Sid;public int Attr;}',
  ' [DllImport("advapi32.dll",SetLastError=true)] static extern bool SaferCreateLevel(uint scope,uint level,uint open,out IntPtr h,IntPtr r);',
  ' [DllImport("advapi32.dll",SetLastError=true)] static extern bool SaferComputeTokenFromLevel(IntPtr l,IntPtr inTok,out IntPtr outTok,uint flags,IntPtr r);',
  ' [DllImport("advapi32.dll",SetLastError=true)] static extern bool ConvertStringSidToSid(string s,out IntPtr sid);',
  ' [DllImport("advapi32.dll")] static extern int GetLengthSid(IntPtr s);',
  ' [DllImport("advapi32.dll",SetLastError=true)] static extern bool SetTokenInformation(IntPtr t,int c,ref SAA v,int l);',
  ' [DllImport("advapi32.dll",SetLastError=true,CharSet=CharSet.Unicode)] static extern bool CreateProcessAsUser(IntPtr t,string app,string cmd,IntPtr pa,IntPtr ta,bool inh,uint fl,IntPtr env,string dir,ref SI si,out PI pi);',
  ' [DllImport("kernel32.dll")] static extern uint WaitForSingleObject(IntPtr h,uint ms);',
  ' [DllImport("kernel32.dll")] static extern bool GetExitCodeProcess(IntPtr h,out uint c);',
  ' public static int Run(string app,string cmd){',
  '  IntPtr l,t,sid;',
  '  if(!SaferCreateLevel(2,0x20000,1,out l,IntPtr.Zero))throw new Exception("SaferCreateLevel "+Marshal.GetLastWin32Error());',
  '  if(!SaferComputeTokenFromLevel(l,IntPtr.Zero,out t,0,IntPtr.Zero))throw new Exception("SaferComputeTokenFromLevel "+Marshal.GetLastWin32Error());',
  '  ConvertStringSidToSid("S-1-16-8192",out sid);SAA a=new SAA();a.Sid=sid;a.Attr=0x20;',
  '  if(!SetTokenInformation(t,25,ref a,Marshal.SizeOf(typeof(SAA))+GetLengthSid(sid)))throw new Exception("TokenIntegrityLevel "+Marshal.GetLastWin32Error());',
  '  SI si=new SI();si.cb=Marshal.SizeOf(typeof(SI));PI pi;',
  '  if(!CreateProcessAsUser(t,app,cmd,IntPtr.Zero,IntPtr.Zero,false,0x08000000,IntPtr.Zero,null,ref si,out pi))throw new Exception("CreateProcessAsUser "+Marshal.GetLastWin32Error());',
  '  WaitForSingleObject(pi.hp,0xFFFFFFFF);uint c;GetExitCodeProcess(pi.hp,out c);return (int)c;', ' }', '}', '"@',
  'exit [BasicUser]::Run($env:G211_BASIC_USER_EXE,$env:G211_BASIC_USER_COMMAND)']);
async function cliBasicUser(f: Fixture) {
  const launcher = path.join(f.root, 'basic-user.ps1'), log = path.join(f.root, 'basic-user.log');
  put(launcher, BASIC_USER);
  const exe = path.join(process.env.SystemRoot ?? 'C:/Windows', 'System32/WindowsPowerShell/v1.0/powershell.exe');
  const deploy = [path.join(f.tool, 'deploy-211.ps1'), '-DeployId', 'ops', '-ProductionRoot', f.target, '-RunRoot', f.runs, '-FixtureRoot', f.root,
    '-CandidateDir', f.candidate, '-SourceCommit', 'a'.repeat(40), '-BaseManifest', f.base].map(arg => arg.startsWith('-') ? arg : `'${quote(arg)}'`).join(' ');
  const command = `"${exe}" ${ps.join(' ')} -Command "& ${deploy} *>&1 | Out-File -LiteralPath '${quote(log)}' -Encoding utf8; exit $LASTEXITCODE"`;
  const result = await progressChild('powershell.exe', [...ps, '-File', launcher], { cwd: path.parse(f.root).root, encoding: 'utf8', windowsHide: true,
    env: { ...process.env, G211_BASIC_USER_EXE: exe, G211_BASIC_USER_COMMAND: command } });
  return { ...result, stdout: result.stdout + (fs.existsSync(log) ? fs.readFileSync(log, 'utf8') : `(no basic-user.log) ${result.error ?? ''}`) };
}
// R3 (REVIEW-r1 MAJOR-1): makes a launcher whose pid is one a still-living older process names as its parent, without luck.
// 256 suspended parents each get a suspended child that names them (PROC_THREAD_ATTRIBUTE_PARENT_PROCESS); the parents are
// killed, so 256 pids are poisoned the way a dead launcher's server pid is. Suspended launchers (killed again when they miss)
// (with a hidden console: PowerShell needs one) are then created until Windows hands one a poisoned pid; that one is resumed
// and runs PROD's script. Everything sits in a
// kill-on-close job, so killing this helper by its PID takes all of it down. Exit 3: no poisoned pid within the bound
// (never seen: 467-1585 tries, logs/r3-pid-reuse-probe.log); 4: Win32_Process does not show the older orphan as its child.
const PID_REUSE = CRLF(['Add-Type @"', 'using System;using System.Runtime.InteropServices;', 'public static class Reuse{',
  ' [StructLayout(LayoutKind.Sequential,CharSet=CharSet.Unicode)] public struct SI{public int cb;public string r,d,t;public int x,y,xs,ys,xc,yc,fa,fl;public short sw,cb2;public IntPtr r2,i,o,e;}',
  ' [StructLayout(LayoutKind.Sequential)] public struct SIX{public SI si;public IntPtr attr;}',
  ' [StructLayout(LayoutKind.Sequential)] public struct PI{public IntPtr hp,ht;public int pid,tid;}',
  ' [StructLayout(LayoutKind.Sequential)] public struct BLI{public long a,b;public int flags;public UIntPtr c,d;public int e;public UIntPtr f;public int g,h;}',
  ' [StructLayout(LayoutKind.Sequential)] public struct IOC{public ulong a,b,c,d,e,f;}',
  ' [StructLayout(LayoutKind.Sequential)] public struct ELI{public BLI b;public IOC io;public UIntPtr pm,jm,ppm,pjm;}',
  ' [DllImport("kernel32.dll",SetLastError=true,CharSet=CharSet.Unicode)] static extern bool CreateProcess(string app,string cmd,IntPtr pa,IntPtr ta,bool inh,uint fl,IntPtr env,string dir,ref SIX si,out PI pi);',
  ' [DllImport("kernel32.dll",SetLastError=true)] static extern bool InitializeProcThreadAttributeList(IntPtr l,int n,int f,ref IntPtr size);',
  ' [DllImport("kernel32.dll",SetLastError=true)] static extern bool UpdateProcThreadAttribute(IntPtr l,uint f,IntPtr a,IntPtr v,IntPtr s,IntPtr p,IntPtr r);',
  ' [DllImport("kernel32.dll",SetLastError=true)] static extern IntPtr CreateJobObject(IntPtr a,string n);',
  ' [DllImport("kernel32.dll",SetLastError=true)] static extern bool SetInformationJobObject(IntPtr j,int c,ref ELI i,int l);',
  ' [DllImport("kernel32.dll",SetLastError=true)] static extern bool AssignProcessToJobObject(IntPtr j,IntPtr p);',
  ' [DllImport("kernel32.dll")] static extern bool TerminateProcess(IntPtr p,uint c);',
  ' [DllImport("kernel32.dll")] static extern uint WaitForSingleObject(IntPtr h,uint ms);',
  ' [DllImport("kernel32.dll")] static extern bool CloseHandle(IntPtr h);',
  ' [DllImport("kernel32.dll")] public static extern uint ResumeThread(IntPtr t);',
  ' static IntPtr Job;',
  ' public static void MakeJob(){Job=CreateJobObject(IntPtr.Zero,null);ELI i=new ELI();i.b.flags=0x2000;',
  '  if(!SetInformationJobObject(Job,9,ref i,Marshal.SizeOf(typeof(ELI))))throw new Exception("job "+Marshal.GetLastWin32Error());}',
  ' public static PI Spawn(string cmd,IntPtr parent,uint console){',
  '  SIX s=new SIX();s.si.cb=Marshal.SizeOf(typeof(SIX));',
  '  if(parent!=IntPtr.Zero){IntPtr size=IntPtr.Zero;InitializeProcThreadAttributeList(IntPtr.Zero,1,0,ref size);s.attr=Marshal.AllocHGlobal(size);',
  '   if(!InitializeProcThreadAttributeList(s.attr,1,0,ref size))throw new Exception("attr "+Marshal.GetLastWin32Error());',
  '   IntPtr v=Marshal.AllocHGlobal(IntPtr.Size);Marshal.WriteIntPtr(v,parent);',
  '   if(!UpdateProcThreadAttribute(s.attr,0,(IntPtr)0x20000,v,(IntPtr)IntPtr.Size,IntPtr.Zero,IntPtr.Zero))throw new Exception("parent "+Marshal.GetLastWin32Error());}',
  '  PI pi;if(!CreateProcess(null,cmd,IntPtr.Zero,IntPtr.Zero,false,0x80000|console|0x4,IntPtr.Zero,null,ref s,out pi))throw new Exception("create "+Marshal.GetLastWin32Error());',
  '  if(!AssignProcessToJobObject(Job,pi.hp)){TerminateProcess(pi.hp,1);throw new Exception("assign "+Marshal.GetLastWin32Error());}',
  '  return pi;}',
  ' public static void Kill(PI pi){TerminateProcess(pi.hp,1);WaitForSingleObject(pi.hp,0xFFFFFFFF);CloseHandle(pi.ht);CloseHandle(pi.hp);}',
  '}', '"@',
  '[Reuse]::MakeJob()',
  '$ready=$env:G211_READY;$env:G211_READY=$env:G211_LAUNCHER_READY',
  '$launcher="powershell.exe -NoProfile -NonInteractive -ExecutionPolicy Bypass -File `"$env:G211_LAUNCHER`""',
  '$poison=@{}',
  'for($i=0;$i -lt 256;$i++){$p=[Reuse]::Spawn(\'cmd.exe\',[IntPtr]::Zero,8);$c=[Reuse]::Spawn(\'cmd.exe\',$p.hp,8);[Reuse]::Kill($p);$poison[$p.pid]=$c.pid}',
  '$hit=$null',
  'for($n=0;$n -lt 20000 -and -not $hit;$n++){$l=[Reuse]::Spawn($launcher,[IntPtr]::Zero,0x08000000);if($poison.ContainsKey($l.pid)){$hit=$l}else{[Reuse]::Kill($l)}}',
  'if(-not $hit){exit 3}',
  '$orphan=$poison[$hit.pid]',
  '$self=Get-CimInstance Win32_Process -Filter "ProcessId=$($hit.pid)"',
  '$seen=@(Get-CimInstance Win32_Process -Filter "ParentProcessId=$($hit.pid)"|Where-Object{$_.ProcessId -eq $orphan -and $_.CreationDate -lt $self.CreationDate})',
  'if(-not $seen.Count){exit 4}',
  '[void][Reuse]::ResumeThread($hit.ht)',
  '$deadline=(Get-Date).AddSeconds(60)',
  'while(-not (Get-Content -LiteralPath $env:G211_READY -ErrorAction SilentlyContinue)){if((Get-Date) -gt $deadline){exit 5};Start-Sleep -Milliseconds 50}',
  'Set-Content -LiteralPath $env:G211_REUSE_OUT -Value "$($hit.pid) $orphan $n"',
  'Set-Content -LiteralPath $ready -Value $PID',
  'Start-Sleep -Seconds 600']);
// Placed first: a mutant that lets an older process count as a launcher's child is killed here, by name (the FLAKE rule in
// scripts/mutate-deploy-211-ops-lifecycle.mjs keys on "reused pid").
describe.runIf(process.platform === 'win32')('deploy-211 ops_lifecycle: a reused pid is no parent (public CLI, -FixtureRoot)', () => {
  test('a launcher waiting for its server on a reused pid (an older orphan names it) blocks the dry run: OPS_SCRIPT_RUNNING', async () => {
    const f = fixture();
    const rel = 'ops/ro-stack/char-launcher.ps1', out = path.join(f.root, 'reuse.txt');
    put(path.join(f.root, 'pid-reuse.ps1'), PID_REUSE);
    await start(f, 'powershell.exe', [...ps, '-File', path.join(f.root, 'pid-reuse.ps1')],
      { G211_LAUNCHER: path.join(f.target, rel), G211_LAUNCHER_READY: path.join(f.root, 'launcher-ready.txt'), G211_REUSE_OUT: out }, false, 280_000);
    const [launcher, orphan, tries] = fs.readFileSync(out, 'utf8').trim().split(' ').map(Number);
    console.log(`REUSED_PID launcher=${launcher} older-orphan=${orphan} tries=${tries}`);
    expect(fs.readFileSync(path.join(f.root, 'launcher-ready.txt'), 'utf8').trim()).toBe(String(launcher));
    expectExit(await cli(f, 'deploy', []), 2);
    const plan = read(f, 'plan.json');
    expect(blockers(plan), `launcher ${launcher} older orphan ${orphan} after ${tries} tries`).toMatch(runningBlocker(rel, launcher));
    expect(plan.uncertain.join('\n')).not.toMatch(new RegExp(`pid=${launcher} child=`));
  }, 360_000);
});

describe.runIf(process.platform === 'win32')('deploy-211 ops_lifecycle item (public CLI, -FixtureRoot)', () => {
  test('places a registered ops group (modify + add) without a Dashboard restart and rolls it back by hash', async () => {
    const f = fixture();
    expectExit(await cli(f, 'deploy', []), 0);
    expect(fs.existsSync(f.lock), 'a dry run writes nothing to PROD, not even the lock file').toBe(false);
    const plan = read(f, 'plan.json');
    expect(plan.blockers).toEqual([]);
    expect(plan.restart_dashboard).toBe(false);
    expect(plan.uncertain).toContain('ops_lifecycle: no Dashboard restart; each script takes effect at its next start');
    expect(plan.files.map((row: { rel: string; scope: string; action: string }) => [row.rel, row.scope, row.action].join('|')).sort(byText))
      .toEqual(ITEM.map(rel => [win(rel), 'ops_lifecycle', rel === ADDED ? 'add' : 'modify'].join('|')).sort(byText));
    expectExit(await cli(f, 'deploy', ['-Execute']), 0);
    expect(read(f, 'result.json').status).toBe('DEPLOYED_FILESYSTEM_VERIFIED');
    for (const rel of ITEM) expect(bytesAt(f, rel)).toBe(candidateBytes(rel));
    expect(read(f, 'record.json').files.map((row: { scope: string }) => row.scope)).toEqual(ITEM.map(() => 'ops_lifecycle'));
    expectExit(await cli(f, 'rollback', ['-CheckRollback']), 0);
    expect(read(f, 'rollback-plan.json').restart_dashboard).toBe(false);
    expectExit(await cli(f, 'rollback', ['-Execute']), 0);
    expect(read(f, 'rollback-result.json').status).toBe('ROLLED_BACK_FILESYSTEM_VERIFIED');
    for (const rel of ITEM) expect(bytesAt(f, rel)).toBe(previousOf(rel));
  }, 180_000);

  test('an ops item may retire a registered script and the rollback puts it back', async () => {
    const f = fixture([]);
    const retired = 'ops/ro-stack/restart-map.lib.ps1';
    expectExit(await cli(f, 'deploy', ['-RemovePaths', retired]), 0);
    expect(read(f, 'plan.json').files.map((row: { rel: string; scope: string; action: string }) => [row.rel, row.scope, row.action]))
      .toEqual([[win(retired), 'ops_lifecycle', 'delete']]);
    expectExit(await cli(f, 'deploy', ['-RemovePaths', retired, '-Execute']), 0);
    expect(bytesAt(f, retired)).toBe('ABSENT');
    expectExit(await cli(f, 'rollback', ['-CheckRollback']), 0);
    expectExit(await cli(f, 'rollback', ['-Execute']), 0);
    expect(bytesAt(f, retired)).toBe(PREVIOUS[retired]);
  }, 180_000);

  test('a scripts-only item may not carry Dashboard files: OPS_ITEM_MIXED', async () => {
    const f = fixture();
    put(path.join(f.candidate, 'public/ro/mixed.txt'), 'static');
    expectExit(await cli(f, 'deploy', []), 2);
    expect(blockers(read(f, 'plan.json'))).toMatch(/^OPS_ITEM_MIXED\(public\\ro\\mixed\.txt\)/m);
  }, 120_000);

  test('an ops item without -BaseManifest is refused: OPS_BASE_MANIFEST_REQUIRED', async () => {
    const f = fixture();
    expectExit(await cli(f, 'deploy', [], false), 2);
    expect(blockers(read(f, 'plan.json'))).toMatch(/^OPS_BASE_MANIFEST_REQUIRED/m);
  }, 120_000);

  test.each([
    ['CRLF PROD, LF candidate', 'ops/ro-stack/restart-map.ps1', 'lf'],
    ['LF PROD, CRLF candidate', 'ops/ro-stack/restart-map.ps1', 'prod-lf'],
    ['new file must be CRLF', ADDED, 'lf'],
  ])('candidate line endings must match PROD: %s', async (_name, rel, kind) => {
    const f = fixture();
    if (kind === 'lf') put(path.join(f.candidate, rel), candidateBytes(rel).replaceAll('\r\n', '\n'));
    else {
      const lf = PREVIOUS[rel].replaceAll('\r\n', '\n');
      put(path.join(f.target, rel), lf);
      put(f.base, JSON.stringify({ ...JSON.parse(fs.readFileSync(f.base, 'utf8')), [rel]: sha(lf) }));
    }
    expectExit(await cli(f, 'deploy', []), 2);
    expect(read(f, 'plan.json').blockers).toEqual([`OPS_LINE_ENDINGS_DIFFER(${win(rel)}) - keep PROD's line endings (PROD and new ops scripts are CRLF)`]);
  }, 120_000);

  test('a candidate that does not parse is refused in the dry run', async () => {
    const f = fixture();
    put(path.join(f.candidate, ITEM[2]), CRLF(['function Broken {', '  if(']));
    expectExit(await cli(f, 'deploy', []), 2);
    expect(blockers(read(f, 'plan.json'))).toMatch(/^OPS_SCRIPT_SYNTAX\(ops\\ro-stack\\restart-map\.ps1 line \d+: /m);
  }, 120_000);

  test('an unregistered .ps1 (KEEP runtime-guard) stays outside the item', async () => {
    const f = fixture(['ops/ro-stack/runtime-guard.ps1']);
    expectExit(await cli(f, 'deploy', []), 2);
    expect(blockers(read(f, 'plan.json'))).toMatch(/^FILE_TYPE_NOT_IN_211_SCOPE\(ops\\ro-stack\\runtime-guard\.ps1\)/m);
  }, 120_000);

  test.each(ENTRY)('a lifecycle job running PROD\'s %s blocks the dry run: OPS_SCRIPT_RUNNING', async rel => {
    const f = fixture();
    const child = await running(f, rel);
    expectExit(await cli(f, 'deploy', []), 2);
    expect(blockers(read(f, 'plan.json'))).toMatch(runningBlocker(rel, child.pid));
  }, 120_000);

  test.each([
    ['forward slashes', (p: string) => p.replaceAll('\\', '/')],
    ['upper case', (p: string) => p.toUpperCase()],
  ])('the job is found whatever the path spelling: %s', async (_name, spell) => {
    const f = fixture();
    const child = await running(f, ITEM[2], spell);
    expectExit(await cli(f, 'deploy', []), 2);
    expect(blockers(read(f, 'plan.json'))).toMatch(new RegExp(`^OPS_SCRIPT_RUNNING\\(restart-map\\.ps1 pid=${child.pid}\\)`, 'mi'));
  }, 120_000);

  test('a job that has a child but is not a launcher still blocks', async () => {
    const f = fixture();
    const child = await running(f, 'ops/ro-stack/ro-stack.ps1', undefined, { G211_CHILD: '1' });
    expectExit(await cli(f, 'deploy', []), 2);
    expect(blockers(read(f, 'plan.json'))).toMatch(runningBlocker('ro-stack.ps1', child.pid));
  }, 120_000);

  test('the same script name running from another tree is not PROD\'s job', async () => {
    const f = fixture();
    put(path.join(f.root, 'elsewhere/ops/ro-stack/restart-map.ps1'), PREVIOUS['ops/ro-stack/restart-map.ps1']);
    await start(f, 'powershell.exe', [...ps, '-File', path.join(f.root, 'elsewhere/ops/ro-stack/restart-map.ps1')]);
    expectExit(await cli(f, 'deploy', []), 0);
  }, 120_000);

  test('a process that is not PowerShell (it only names the script) is not a job', async () => {
    const f = fixture();
    const script = path.join(f.target, ITEM[2]);
    await start(f, process.execPath, ['-e', "require('fs').writeFileSync(process.env.G211_READY,'1');setTimeout(()=>{},600000)", script]);
    expectExit(await cli(f, 'deploy', []), 0);
  }, 120_000);

  test('a resident launcher (live server child) is reported, not blocked', async () => {
    const f = fixture();
    const child = await running(f, 'ops/ro-stack/login-launcher.ps1', undefined, { G211_CHILD: '1' });
    expectExit(await cli(f, 'deploy', []), 0);
    const plan = read(f, 'plan.json');
    expect(plan.blockers).toEqual([]);
    expect(plan.uncertain.join('\n')).toMatch(new RegExp(`resident launcher.*login-launcher\\.ps1 pid=${child.pid} child=\\d+`));
  }, 120_000);

  test.each(SHARES)('a held lifecycle.lock (holder share %s) blocks the dry run: LIFECYCLE_BUSY', async share => {
    const f = fixture();
    await hold(f, f.lock, share);
    expectExit(await cli(f, 'deploy', []), 2);
    expect(blockers(read(f, 'plan.json'))).toMatch(/^LIFECYCLE_BUSY\(/m);
  }, 120_000);

  test('a held lifecycle.lock does not concern a Dashboard-only item', async () => {
    const f = fixture([]);
    put(path.join(f.candidate, 'public/ro/static.txt'), 'static');
    await hold(f, f.lock);
    expectExit(await cli(f, 'deploy', [], false), 0);
  }, 120_000);

  test.each(SHARES)('the worker cannot take lifecycle.lock (holder share %s): FAILED_NOTHING_CHANGED', async share => {
    const f = fixture();
    expectExit(await cli(f, 'deploy', []), 0);
    await hold(f, f.lock, share);
    expectExit(await cli(f, 'deploy', ['-Execute']), 2);
    const result = read(f, 'result.json');
    expect(result.status).toBe('FAILED_NOTHING_CHANGED');
    expect(result.error).toMatch(/^LIFECYCLE_BUSY\(/);
    for (const rel of ITEM) expect(bytesAt(f, rel)).toBe(previousOf(rel));
    expect(fs.existsSync(path.join(f.target, 'deploy-backups/ops'))).toBe(false);
  }, 120_000);

  test('a job started after the dry run stops the worker under the lock: FAILED_NOTHING_CHANGED', async () => {
    const f = fixture();
    expectExit(await cli(f, 'deploy', []), 0);
    const child = await running(f, ITEM[2]);
    expectExit(await cli(f, 'deploy', ['-Execute']), 2);
    const result = read(f, 'result.json');
    expect(result.status).toBe('FAILED_NOTHING_CHANGED');
    expect(result.error).toBe(`OPS_SCRIPT_RUNNING(restart-map.ps1 pid=${child.pid})`);
    for (const rel of ITEM) expect(bytesAt(f, rel)).toBe(previousOf(rel));
    expect(fs.existsSync(path.join(f.target, 'deploy-backups/ops'))).toBe(false);
  }, 120_000);

  test('a swap failure on a later member puts the whole ops group back by hash', async () => {
    const f = fixture();
    expectExit(await cli(f, 'deploy', []), 0);
    // A reader holding the last member's temp copy: earlier members are already swapped when it fails.
    await hold(f, path.join(f.target, `${ITEM[2]}.g211deploy.tmp`));
    expectExit(await cli(f, 'deploy', ['-Execute']), 2);
    const result = read(f, 'result.json');
    expect(result.status).toBe('FAILED_SWAP_RESTORED');
    expect([...result.stages.partial_restore].sort(byText)).toEqual(ITEM.map(rel => `${win(rel)}=${rel === ADDED ? 'removed' : 'restored'}`).sort(byText));
    for (const rel of ITEM) expect(bytesAt(f, rel) === 'ABSENT' ? 'ABSENT' : sha(bytesAt(f, rel))).toBe(rel === ADDED ? 'ABSENT' : sha(PREVIOUS[rel]));
  }, 120_000);
});

describe.runIf(process.platform === 'win32')('rollback-211 of an ops_lifecycle item (public CLI, -FixtureRoot)', () => {
  async function deployed() {
    const f = fixture();
    expectExit(await cli(f, 'deploy', []), 0);
    expectExit(await cli(f, 'deploy', ['-Execute']), 0);
    return f;
  }

  test('a lifecycle job running PROD\'s copy blocks the rollback dry run: OPS_SCRIPT_RUNNING', async () => {
    const f = await deployed();
    const child = await running(f, ITEM[2]);
    expectExit(await cli(f, 'rollback', ['-CheckRollback']), 2);
    expect(blockers(read(f, 'rollback-plan.json'))).toMatch(runningBlocker(ITEM[2], child.pid));
  }, 180_000);

  test('a resident launcher is reported, not blocked, on rollback', async () => {
    const f = await deployed();
    await running(f, 'ops/ro-stack/login-launcher.ps1', undefined, { G211_CHILD: '1' });
    expectExit(await cli(f, 'rollback', ['-CheckRollback']), 0);
    expect(read(f, 'rollback-plan.json').uncertain.join('\n')).toMatch(/resident launcher.*login-launcher\.ps1/);
  }, 180_000);

  test('a held lifecycle.lock blocks the rollback dry run: LIFECYCLE_BUSY', async () => {
    const f = await deployed();
    await hold(f, f.lock);
    expectExit(await cli(f, 'rollback', ['-CheckRollback']), 2);
    expect(blockers(read(f, 'rollback-plan.json'))).toMatch(/^LIFECYCLE_BUSY\(/m);
  }, 180_000);

  test('the rollback worker cannot take lifecycle.lock: FAILED_NOTHING_CHANGED', async () => {
    const f = await deployed();
    expectExit(await cli(f, 'rollback', ['-CheckRollback']), 0);
    await hold(f, f.lock);
    expectExit(await cli(f, 'rollback', ['-Execute']), 2);
    const result = read(f, 'rollback-result.json');
    expect(result.status).toBe('FAILED_NOTHING_CHANGED');
    expect(result.error).toMatch(/^LIFECYCLE_BUSY\(/);
    for (const rel of ITEM) expect(bytesAt(f, rel)).toBe(candidateBytes(rel));
  }, 180_000);

  test('a job started after the rollback dry run stops the worker under the lock: FAILED_NOTHING_CHANGED', async () => {
    const f = await deployed();
    expectExit(await cli(f, 'rollback', ['-CheckRollback']), 0);
    const child = await running(f, ITEM[2]);
    expectExit(await cli(f, 'rollback', ['-Execute']), 2);
    const result = read(f, 'rollback-result.json');
    expect(result.status).toBe('FAILED_NOTHING_CHANGED');
    expect(result.error).toBe(`OPS_SCRIPT_RUNNING(restart-map.ps1 pid=${child.pid})`);
    for (const rel of ITEM) expect(bytesAt(f, rel)).toBe(candidateBytes(rel));
  }, 180_000);
});

// PR #611 review R1 (g211-pr611-review REVIEW.md MAJOR-1/2/3, MINOR-1/2/3). Command-line forms are the PROD callers':
// dashboard.mjs:5360 (-File <path> start, unquoted), restart-group.ps1:49 (-File "<path>" -Action), boot-tasks.lib.ps1:105
// (-File "<path>"), RoServerManager.Core.psm1:588 (-File "<path>" start), and -Command "& '<path>'".
describe.runIf(process.platform === 'win32')('deploy-211 / rollback-211 ops_lifecycle: PROD caller forms, lock held, item shape (public CLI, -FixtureRoot)', () => {
  async function deployed() {
    const f = fixture();
    expectExit(await cli(f, 'deploy', []), 0);
    expectExit(await cli(f, 'deploy', ['-Execute']), 0);
    return f;
  }

  test.each([
    ['restart-group self-relaunch: -File "<path>" -Action restart', 'ops/ro-stack/restart-group.ps1', (p: string) => `${ps.join(' ')} -File "${p}" -Action restart`],
    ['Dashboard: -File <path> start (unquoted)', 'ops/ro-stack/ro-stack.ps1', (p: string) => `-NoProfile -ExecutionPolicy Bypass -File ${p} start`],
    ["-Command \"& '<path>' start\"", 'ops/ro-stack/ro-stack.ps1', (p: string) => `-NoProfile -Command "& '${p}' start"`],
    ['doubled backslashes', 'ops/ro-stack/restart-map.ps1', (p: string) => `-NoProfile -File "${p.replaceAll('\\', '\\\\')}"`],
    ['mixed case, forward slashes, quoted', 'ops/ro-stack/char-launcher.ps1', (p: string) => `-NoProfile -WindowStyle Hidden -File "${p.replace('char-launcher.ps1', 'Char-Launcher.PS1').replaceAll('\\', '/')}"`],
  ])('a PROD caller form is found by the dry run: %s', async (_name, rel, tail) => {
    const f = fixture();
    const child = await job(f, tail(path.join(f.target, rel)));
    expectExit(await cli(f, 'deploy', []), 2);
    expect(blockers(read(f, 'plan.json'))).toMatch(new RegExp(`^OPS_SCRIPT_RUNNING\\(${path.basename(rel).replaceAll('.', '\\.')} pid=${child.pid}\\)`, 'mi'));
  }, 120_000);

  test('a rollback from a half-swapped state still checks for running jobs', async () => {
    const f = await deployed();
    put(path.join(f.target, ITEM[2]), PREVIOUS[ITEM[2]]); // as if the worker had died before this member
    const child = await job(f, `-NoProfile -File "${path.join(f.target, 'ops/ro-stack/ro-stack.ps1')}" start`);
    expectExit(await cli(f, 'rollback', ['-CheckRollback']), 2);
    expect(blockers(read(f, 'rollback-plan.json'))).toMatch(runningBlocker('ro-stack.ps1', child.pid));
  }, 180_000);

  test('the deploy worker still holds lifecycle.lock after a member is swapped', async () => {
    const f = fixture();
    put(path.join(f.candidate, ITEM[2]), padded(candidateBytes(ITEM[2])));
    expectExit(await cli(f, 'deploy', []), 0);
    const { result, watch } = await lockDuringSwap(f, ITEM[1], Buffer.byteLength(candidateBytes(ITEM[1])), path.join(f.runs, 'ops/result.json'), () => cli(f, 'deploy', ['-Execute']));
    expectExit(result, 0);
    expect(watch).toBe('HELD');
  }, 180_000);

  test('the rollback worker still holds lifecycle.lock after a member is put back', async () => {
    const f = fixture();
    setProd(f, ITEM[2], padded(PREVIOUS[ITEM[2]]));
    expectExit(await cli(f, 'deploy', []), 0);
    expectExit(await cli(f, 'deploy', ['-Execute']), 0);
    expectExit(await cli(f, 'rollback', ['-CheckRollback']), 0);
    const { result, watch } = await lockDuringSwap(f, ITEM[1], Buffer.byteLength(PREVIOUS[ITEM[1]]), path.join(f.runs, 'ops/rollback-result.json'), () => cli(f, 'rollback', ['-Execute']));
    expectExit(result, 0);
    expect(watch).toBe('HELD');
  }, 240_000);

  test('a delete-only ops item takes lifecycle.lock too: FAILED_NOTHING_CHANGED', async () => {
    const f = fixture([]);
    const retired = 'ops/ro-stack/restart-map.lib.ps1';
    expectExit(await cli(f, 'deploy', ['-RemovePaths', retired]), 0);
    await hold(f, f.lock);
    expectExit(await cli(f, 'deploy', ['-RemovePaths', retired, '-Execute']), 2);
    const result = read(f, 'result.json');
    expect(result.status).toBe('FAILED_NOTHING_CHANGED');
    expect(result.error).toMatch(/^LIFECYCLE_BUSY\(/);
    expect(bytesAt(f, retired)).toBe(PREVIOUS[retired]);
  }, 120_000);

  test('a single-file delete item needs -BaseManifest too: OPS_BASE_MANIFEST_REQUIRED', async () => {
    const f = fixture([]);
    expectExit(await cli(f, 'deploy', ['-RemovePaths', 'ops/ro-stack/restart-map.lib.ps1'], false), 2);
    expect(blockers(read(f, 'plan.json'))).toMatch(/^OPS_BASE_MANIFEST_REQUIRED/m);
  }, 120_000);

  test('the Dashboard launcher cannot ride along in an ops item: OPS_ITEM_MIXED', async () => {
    const f = fixture();
    const launcher = 'ops/ro-stack/dashboard-service.ps1';
    setProd(f, launcher, CRLF(['# old launcher']));
    put(path.join(f.candidate, launcher), CRLF(['# launcher']));
    expectExit(await cli(f, 'deploy', []), 2);
    expect(blockers(read(f, 'plan.json'))).toMatch(/^OPS_ITEM_MIXED\(ops\\ro-stack\\dashboard-service\.ps1\)/m);
  }, 120_000);

  test('a new script that does not parse is refused in the dry run', async () => {
    const f = fixture();
    put(path.join(f.candidate, ADDED), CRLF(['function Broken {', '  if(']));
    expectExit(await cli(f, 'deploy', []), 2);
    expect(blockers(read(f, 'plan.json'))).toMatch(/^OPS_SCRIPT_SYNTAX\(ops\\ro-stack\\restart-map-conf\.lib\.ps1 line \d+: /m);
  }, 120_000);

  test('an ops item refuses -RestartDashboard: OPS_RESTART_DASHBOARD_REFUSED', async () => {
    const f = fixture();
    expectExit(await cli(f, 'deploy', ['-RestartDashboard']), 2);
    expect(read(f, 'plan.json').blockers).toEqual(['OPS_RESTART_DASHBOARD_REFUSED - an ops item never restarts the Dashboard; drop -RestartDashboard']);
  }, 120_000);

  test('a live ro-stack owner written in lifecycle.lock blocks the dry run: LIFECYCLE_BUSY', async () => {
    const f = fixture();
    const owner = await sleeper(f);
    roStackLock(f, roStackOwner(owner.pid!));
    expectExit(await cli(f, 'deploy', []), 2);
    expect(read(f, 'plan.json').blockers).toEqual([`LIFECYCLE_BUSY(ro-stack STOPPING pid=${owner.pid})`]);
  }, 120_000);

  test('a live ro-stack owner written in lifecycle.lock stops the worker: FAILED_NOTHING_CHANGED', async () => {
    const f = fixture();
    expectExit(await cli(f, 'deploy', []), 0);
    const owner = await sleeper(f);
    roStackLock(f, roStackOwner(owner.pid!));
    expectExit(await cli(f, 'deploy', ['-Execute']), 2);
    const result = read(f, 'result.json');
    expect(result.status).toBe('FAILED_NOTHING_CHANGED');
    expect(result.error).toBe(`LIFECYCLE_BUSY(ro-stack STOPPING pid=${owner.pid})`);
    for (const rel of ITEM) expect(bytesAt(f, rel)).toBe(previousOf(rel));
    expect(fs.existsSync(path.join(f.target, 'deploy-backups/ops'))).toBe(false);
  }, 120_000);

  test('a live ro-stack owner written in lifecycle.lock blocks the rollback dry run: LIFECYCLE_BUSY', async () => {
    const f = await deployed();
    const owner = await sleeper(f);
    roStackLock(f, roStackOwner(owner.pid!));
    expectExit(await cli(f, 'rollback', ['-CheckRollback']), 2);
    expect(read(f, 'rollback-plan.json').blockers).toEqual([`LIFECYCLE_BUSY(ro-stack STOPPING pid=${owner.pid})`]);
  }, 180_000);

  test.each([
    ['owner pid not alive', roStackOwner(DEAD_PID)],
    ['not JSON', '{"mode":"STOPPING","pid":'],
  ])('stale ro-stack content in lifecycle.lock (%s) does not block, as ro-stack itself takes it over', async (_name, content) => {
    const f = fixture();
    roStackLock(f, content);
    expectExit(await cli(f, 'deploy', []), 0);
    expectExit(await cli(f, 'deploy', ['-Execute']), 0);
    expect(read(f, 'result.json').status).toBe('DEPLOYED_FILESYSTEM_VERIFIED');
  }, 180_000);

  test('a PowerShell whose command line cannot be read blocks the dry run (fail closed)', async () => {
    const f = fixture();
    const unreadable = await sleeper(f);
    expectExit(await cliBasicUser(f), 2);
    // R3 MINOR-A: the blocker also names the process (path, creation time, parent) for the next look.
    expect(blockers(read(f, 'plan.json'))).toMatch(new RegExp(`^OPS_SCRIPT_RUNNING\\(powershell\\.exe pid=${unreadable.pid} command line unreadable path=[^)]* created=\\d{4}-\\d\\d-\\d\\dT[\\d:.]+[+-]\\d\\d:\\d\\d parent=${process.pid}\\)`, 'm'));
  }, 120_000);
});

// R2 (Grok #337 red flag 7): the (b) entry scripts are ops-lifecycle-scripts.json minus the scripts marked notEntry there.
// Expectations: every *.lib.ps1 in the registry is only dot-sourced (git grep, REPORT R2); map-launcher.ps1 is started with -File
// by restart-map.ps1:16 / register-boot-tasks.ps1:15 / restart-group.ps1:39, so it is an entry (launcher rule, REPORT:24).
describe.runIf(process.platform === 'win32')('deploy-211 ops_lifecycle: entry scripts come from the registry (public CLI, -FixtureRoot)', () => {
  const REGISTRY = 'ops-lifecycle-scripts.json';
  const editRegistry = (f: Fixture, edit: (registry: { scripts: string[]; notEntry: Record<string, string> }) => void) => {
    const file = path.join(f.tool, REGISTRY), registry = JSON.parse(fs.readFileSync(file, 'utf8'));
    edit(registry);
    fs.writeFileSync(file, JSON.stringify(registry, null, 2) + '\n');
  };
  const FAKE = 'ops/ro-stack/fake-entry.ps1';
  const MAP_LAUNCHER = 'ops/ro-stack/map-launcher.ps1';

  test('the registry marks exactly the dot-sourced libraries notEntry, each with a reason', () => {
    const registry = JSON.parse(fs.readFileSync(`ops/ro-stack/deploy-211/${REGISTRY}`, 'utf8'));
    expect(Object.keys(registry.notEntry).sort(byText)).toEqual(
      ['boot-tasks.lib.ps1', 'char-lifecycle.lib.ps1', 'restart-map-conf.lib.ps1', 'restart-map.lib.ps1']);
    for (const [name, reason] of Object.entries(registry.notEntry)) {
      expect(registry.scripts).toContain(name);
      expect(String(reason)).toMatch(/dot-sourced/);
    }
  });

  test('a script added to the registry is a job the dry run finds, with no other change', async () => {
    const f = fixture();
    editRegistry(f, registry => { registry.scripts.push(path.basename(FAKE)); });
    put(path.join(f.target, FAKE), runnable(`previous ${FAKE}`));
    const child = await running(f, FAKE);
    expectExit(await cli(f, 'deploy', []), 2);
    expect(blockers(read(f, 'plan.json'))).toMatch(runningBlocker(FAKE, child.pid));
  }, 120_000);

  test('the same added script marked notEntry is not taken for a job', async () => {
    const f = fixture();
    editRegistry(f, registry => { registry.scripts.push(path.basename(FAKE)); registry.notEntry[path.basename(FAKE)] = 'dot-sourced (test)'; });
    put(path.join(f.target, FAKE), runnable(`previous ${FAKE}`));
    await running(f, FAKE);
    expectExit(await cli(f, 'deploy', []), 0);
    expect(read(f, 'plan.json').blockers).toEqual([]);
  }, 120_000);

  test('a registered library (notEntry) running under PowerShell is not taken for a job', async () => {
    const f = fixture();
    await running(f, 'ops/ro-stack/restart-map.lib.ps1');
    expectExit(await cli(f, 'deploy', []), 0);
    expect(read(f, 'plan.json').blockers).toEqual([]);
  }, 120_000);

  test('PROD\'s map-launcher.ps1 waiting for its server (no child) blocks the dry run: OPS_SCRIPT_RUNNING', async () => {
    const f = fixture();
    put(path.join(f.target, MAP_LAUNCHER), runnable(`previous ${MAP_LAUNCHER}`));
    const child = await running(f, MAP_LAUNCHER);
    expectExit(await cli(f, 'deploy', []), 2);
    expect(blockers(read(f, 'plan.json'))).toMatch(runningBlocker(MAP_LAUNCHER, child.pid));
  }, 120_000);

  test('PROD\'s resident map-launcher.ps1 (live server child) is reported, not blocked', async () => {
    const f = fixture();
    put(path.join(f.target, MAP_LAUNCHER), runnable(`previous ${MAP_LAUNCHER}`));
    const child = await running(f, MAP_LAUNCHER, undefined, { G211_CHILD: '1' });
    expectExit(await cli(f, 'deploy', []), 0);
    const plan = read(f, 'plan.json');
    expect(plan.blockers).toEqual([]);
    expect(plan.uncertain.join('\n')).toMatch(new RegExp(`resident launcher.*map-launcher\\.ps1 pid=${child.pid} child=\\d+`));
  }, 120_000);
});
