import {registerHooks, syncBuiltinESMExports} from 'node:module';
import fs from 'node:fs';
import {execFileSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';

const kind = process.env.G211_ISOLATION_MUTANT;
const root = fileURLToPath(new URL('../../', import.meta.url));
const workflowChanges = {
  'p1-temp': ['TEMP = $temp;', 'TEMP = $env:TEMP;'],
  'p1-cache': ['npm_config_cache = $cache', 'npm_config_cache = $env:TEMP'],
  'p1-volume': ['[IO.Path]::GetPathRoot($env:SystemRoot)', '$env:RUNNER_TEMP'],
  'p1-cleanup': ['.rmSync(process.env.G211_CI_JOB_ROOT, {recursive:true, force:true})', '.existsSync(process.env.G211_CI_JOB_ROOT)'],
};
if (workflowChanges[kind]) {
  const read = fs.readFileSync;
  const [anchor, replacement] = workflowChanges[kind];
  fs.readFileSync = function(path, ...args) {
    const value = read(path, ...args);
    if (String(path).replaceAll('\\\\', '/').endsWith('/.github/workflows/ci.yml') && typeof value === 'string') {
      if (value.split(anchor).length !== 2) throw Error('isolation mutation anchor drift: ' + kind);
      return value.replace(anchor, replacement);
    }
    return value;
  };
  syncBuiltinESMExports();
}
const progress = 'scripts/lib/progress-child.mjs';
const browser = 'ops/ro-stack/krm-browser-process-tree.mjs';
const snapback = 'scripts/test-g211-snapback-r14b.mjs';
const changes = {
  'p5-identity': [progress,
    "if ($p.StartTime.ToUniversalTime().ToString('yyyyMMddHHmmssffffff') -ne $created.ToString('yyyyMMddHHmmssffffff')) { continue }", ''],
  'p5-edge': [progress, '$created -lt $ids[$parent]', '($parent -eq $root -and $created -lt $start)'],
  'p2-empty': [browser, '  const current=ownedRows(', '  if(!captured.length)return;\n  const current=ownedRows('],
  'p2-owned': [browser,
    "if($p.StartTime.ToUniversalTime().ToString('yyyyMMddHHmmssffffff') -ne $expected) { $p.Dispose(); continue }", ''],
  'p2-bare-pid': [snapback, 'chrome.kill();',
    "(await import('node:child_process')).spawnSync('taskkill', ['/PID', String(chrome.pid), '/T', '/F'], {windowsHide:true,stdio:'ignore'});"],
};
registerHooks({load(url, context, next) {
  const loaded = next(url, context);
  if (kind === 'baseline' && [progress, snapback].some(file => url === new URL('../../' + file, import.meta.url).href)) {
    const file = url.endsWith('/progress-child.mjs') ? progress : snapback;
    return {...loaded, source: execFileSync('git', ['-C', root, 'show', '5a8be8a8263b87140379df096ae14fbb91fa7ad1:' + file],
      {encoding: 'utf8', windowsHide: true, timeout: 30_000})};
  }
  if (kind === 'p5-root-order' && url === new URL('../../' + progress, import.meta.url).href) {
    const source = String(loaded.source);
    const before = 'child.kill();\n        stopDone = exited.then(';
    const callback = '        }, killError => {';
    if (source.split(before).length !== 2 || source.split(callback).length !== 2) throw Error('isolation mutation anchor drift: ' + kind);
    return {...loaded, source: source.replace(before, 'stopDone = Promise.resolve().then(')
      .replace(callback, callback + '\n          child.kill();')};
  }
  const change = changes[kind];
  if (!change || url !== new URL('../../' + change[0], import.meta.url).href) return loaded;
  const source = String(loaded.source);
  if (source.split(change[1]).length !== 2) throw Error('isolation mutation anchor drift: ' + kind);
  return {...loaded, source: source.replace(change[1], change[2])};
}});
