// G8L-211 deploy skill v2.2: the deploy-211 tool family lives in the repo and writes its run records outside it.
// Static checks only (PowerShell parser + source text); nothing here touches production or starts a service.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const DIR = fileURLToPath(new URL('../deploy-211/', import.meta.url));
const FAMILY = ['deploy-211', 'rollback-211', 'deploy-55', 'rollback-55', 'verify', 'record-version'];
const WORKERS = ['deploy-211', 'rollback-211', 'deploy-55', 'rollback-55'];
const RUN_ROOT_DEFAULT = String.raw`E:\codex-task-data\g211-tools\i3-runbooks\runs`;
const read = (name) => fs.readFileSync(`${DIR}${name}.ps1`, 'utf8');

test('the six deploy tools are in ops/ro-stack/deploy-211', () => {
  for (const name of FAMILY) assert.ok(fs.existsSync(`${DIR}${name}.ps1`), `${name}.ps1 missing`);
});

test('every tool parses as PowerShell', (t) => {
  const probe = spawnSync('powershell.exe', ['-NoProfile', '-Command', '$PSVersionTable.PSVersion.Major'], { encoding: 'utf8' });
  if (probe.error || probe.status !== 0) return t.skip('powershell.exe unavailable');
  for (const name of FAMILY) {
    const script = `$e=$null;[void][Management.Automation.Language.Parser]::ParseFile('${DIR}${name}.ps1',[ref]$null,[ref]$e);if($e){$e|ForEach-Object{$_.Message};exit 1}`;
    const r = spawnSync('powershell.exe', ['-NoProfile', '-Command', script], { encoding: 'utf8' });
    assert.equal(r.status, 0, `${name}.ps1 parse errors: ${r.stdout}`);
  }
});

test('deploy/rollback scripts keep run records out of the repo through -RunRoot and hand it to the detached worker', () => {
  for (const name of WORKERS) {
    const src = read(name);
    assert.ok(src.includes(`[string]$RunRoot='${RUN_ROOT_DEFAULT}'`), `${name}: -RunRoot default`);
    assert.ok(/\$run=Join-Path \$RunRoot \$DeployId/.test(src), `${name}: $run must come from $RunRoot`);
    assert.ok(src.includes(`'-RunRoot',"\`"$RunRoot\`""`), `${name}: worker must receive -RunRoot`);
    assert.ok(!src.includes('"runs\$DeployId"'), `${name}: no run folder next to the script`);
  }
});

test('no tool in the family depends on the old i3-runbooks folder except the run-record default', () => {
  for (const name of FAMILY) {
    const left = read(name).split(RUN_ROOT_DEFAULT).join('').match(/i3-runbooks/g) ?? [];
    assert.equal(left.length, 0, `${name}: stray i3-runbooks reference`);
  }
});

// D-URL (G8L-211): the served-bytes check asks the dashboard for the URL Get-Url derives from the repo-relative path.
// The server maps /ro/<x> to <root>\public\ro\<x> (dashboard.mjs serveFile: publicRoot + pathname.slice(1)), so
// public/ro/<x> is served at /ro/<x>; the old '/ro/' + <path after public/> asked for /ro/ro/<x> (404 recorded in
// `served` only, never in status). Anything else under public/ is not served from publicRoot at all.
const GET_URL_CASES = [
  [String.raw`public\ro\client\costume\a.0123456789abcdef.png`, '/ro/client/costume/a.0123456789abcdef.png'],
  ['public/ro/data/index.json', '/ro/data/index.json'],
  [String.raw`ops\ro-stack\dashboard\app.js`, '/app.js'],
  ['ops/ro-stack/dashboard/sub/x.css', '/sub/x.css'],
  [String.raw`public\favicon.svg`, null],
  [String.raw`public\other\x.txt`, null],
  [String.raw`public\rofoo\x.png`, null],
  [String.raw`ops\ro-stack\state-sse.mjs`, null],
];

function getUrlBody() {
  const m = read('deploy-211').match(/^function Get-Url\(\[string\]\$rel\)\{\r?\n([\s\S]*?)\r?\n\}\r?$/m);
  assert.ok(m, 'Get-Url function not found in deploy-211.ps1');
  return m[1];
}

test('Get-Url source: public/ro/* keeps its /ro/ prefix, other public/* is not served, no /ro/ is prepended', () => {
  const body = getUrlBody();
  assert.ok(!body.includes("'/ro/'+"), "Get-Url must not prepend '/ro/' (public/ro/x would become /ro/ro/x)");
  assert.ok(/-like 'public\/ro\/\*'\)\{return '\/'\+\$r\.Substring\('public\/'\.Length\)\}/.test(body), 'public/ro/* must map to /ro/<rest> by dropping only "public/"');
  assert.ok(!/-like 'public\/\*'/.test(body), 'a catch-all public/* branch would serve public/other/x at a URL the server does not route');
  assert.ok(/return \$null\s*$/.test(body.trim()), 'unmapped paths must fall through to $null');
  assert.ok(body.includes("-like 'ops/ro-stack/dashboard/*'"), 'dashboard branch must stay');
});

test('Get-Url maps repo-relative paths to the URL the dashboard serves (PowerShell AST, no production contact)', (t) => {
  const probe = spawnSync('powershell.exe', ['-NoProfile', '-Command', '$PSVersionTable.PSVersion.Major'], { encoding: 'utf8' });
  if (probe.error || probe.status !== 0) return t.skip('powershell.exe unavailable');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'd-url-'));
  try {
    const casesFile = `${dir}/cases.txt`;
    fs.writeFileSync(casesFile, GET_URL_CASES.map(([rel]) => rel).join('\n'));
    const driver = `${dir}/drive.ps1`;
    fs.writeFileSync(driver, [
      'param([string]$Script,[string]$Cases)',
      '$ast=[Management.Automation.Language.Parser]::ParseFile($Script,[ref]$null,[ref]$null)',
      "$fn=$ast.FindAll({param($n)$n -is [Management.Automation.Language.FunctionDefinitionAst] -and $n.Name -eq 'Get-Url'},$true)|Select-Object -First 1",
      "if(-not $fn){Write-Error 'Get-Url not found';exit 3}",
      'Invoke-Expression $fn.Extent.Text',
      'foreach($c in (Get-Content -LiteralPath $Cases)){$u=Get-Url $c;if($null -eq $u){"NULL"}else{"URL:$u"}}',
    ].join('\n'));
    const r = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', driver, `${DIR}deploy-211.ps1`, casesFile], { encoding: 'utf8' });
    assert.equal(r.status, 0, `driver failed: ${r.stdout}${r.stderr}`);
    const got = r.stdout.trim().split(/\r?\n/).map((l) => (l === 'NULL' ? null : l.replace(/^URL:/, '')));
    assert.deepEqual(got, GET_URL_CASES.map(([, url]) => url));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
