// G8L-211 I-41 static scanner for tests/test-itemdb-guard-static.mjs (design T17: launch entry coverage, spawn argument list).
// Pure: reads text under a root, so fixture trees can be scanned without touching the real repo.
// A "spawner" is code that creates a map-server.exe process itself. Starting the scheduled task is not a spawn (the task runs
// map-launcher.ps1, which is an allowlisted spawner), so Start-ScheduledTask is out of scope here.
import { listCodeFiles, readText, codeLines } from './itemdb-guard-static.lib.mjs';

const MAP_REF = /map-server\.exe|\$map(?:Spawn)?Exe\b|\bmapExe\b/i;
const ARGS = /-ArgumentList|--battle-config|--[a-z][\w-]*-config|\.Arguments\b|\bargs\s*[:=]/i;
const PS = /\.(ps1|psm1)$/i;
const NODE_SPAWN = /\b(?:spawn|spawnSync|execFile|execFileSync|exec|execSync)\s*\(|\bsubprocess\.|\bPopen\s*\(/;

const window = (lines, i, n = 3) => lines.slice(i, i + n + 1).join(' ');

export function scanMapSpawners(root, files = listCodeFiles(root)) {
  const hits = [];
  for (const rel of files) {
    const lines = codeLines(readText(root, rel), rel);
    lines.forEach((line, i) => {
      if (!line) return;
      const w = window(lines, i);
      const add = (kind) => {
        hits.push({ file: rel, line: i + 1, kind });
        if (ARGS.test(w)) hits.push({ file: rel, line: i + 1, kind: 'args' });
      };
      if (PS.test(rel)) {
        if (/\bNew-MapConsoleProcess\b/.test(line) && !/^\s*function\s/i.test(line)) add('console-call');
        else if (/MapConsoleProcess\]::Start/.test(line)) add('console-class');
        else if (/\bStart-Process\b/i.test(line) && MAP_REF.test(w)) add('start-process');
        else if (/\[(?:System\.)?Diagnostics\.Process\]::Start|\bProcessStartInfo\b/i.test(line) && MAP_REF.test(w)) add('dotnet-process');
      } else if (NODE_SPAWN.test(line) && MAP_REF.test(w)) add('proc');
    });
  }
  return hits;
}

// file + kind, exact strings. `guarded` means the file must also call Invoke-MapGuardedLaunch (the spawn happens inside its -Spawn block).
export const SPAWNER_ALLOWLIST = [
  { file: 'ops/ro-stack/map-launcher.ps1', kind: 'console-call', guarded: true, reason: 'The scheduled-task entry: New-MapConsoleProcess runs only as the -Spawn block of Invoke-MapGuardedLaunch.' },
  { file: 'ops/ro-stack/ro-stack.ps1', kind: 'start-process', guarded: true, reason: 'Start-Stack: the map branch passes Start-Process as the -Spawn block of Invoke-MapGuardedLaunch (no -ArgumentList).' },
  { file: 'ops/ro-stack/map-console.lib.ps1', kind: 'console-class', guarded: false, reason: 'Defines the console wrapper New-MapConsoleProcess; creates a process only when a caller invokes it, and passes no arguments.' },
];

export function checkMapSpawners(root, hits, allow = SPAWNER_ALLOWLIST) {
  const violations = [];
  const ok = new Set(allow.map((a) => `${a.file}|${a.kind}`));
  for (const h of hits) {
    if (h.kind === 'args') violations.push({ ...h, why: 'spawn argument list is not empty (the map starts with no arguments, not even --battle-config)' });
    else if (!ok.has(`${h.file}|${h.kind}`)) violations.push({ ...h, why: 'map-server.exe spawn site is not in the allowlist' });
  }
  for (const a of allow) {
    if (!a.guarded) continue;
    if (!hits.some((h) => h.file === a.file && h.kind === a.kind)) violations.push({ file: a.file, line: 0, kind: a.kind, why: 'allowlisted spawner no longer spawns (stale allowlist entry)' });
    else if (!/\bInvoke-MapGuardedLaunch\b/.test(codeLines(readText(root, a.file), a.file).join('\n'))) violations.push({ file: a.file, line: 0, kind: a.kind, why: 'allowlisted spawner does not call Invoke-MapGuardedLaunch' });
  }
  return violations;
}

// ro-stack.ps1 starts login/char with the same Start-Process helper shape; the map must never reach that generic branch.
// Heuristic structure check: the guarded map spawn sits inside `if ($server.name -eq 'map')`, the generic Start-Process is in its `else`.
export function checkRoStackMapBranch(root, rel = 'ops/ro-stack/ro-stack.ps1') {
  const text = codeLines(readText(root, rel), rel).join('\n');
  const mapIf = text.search(/if\s*\(\s*\$server\.name\s+-eq\s+'map'\s*\)\s*\{/);
  const guarded = text.indexOf('Invoke-MapGuardedLaunch', mapIf < 0 ? 0 : mapIf);
  const generic = text.search(/\}\s*else\s*\{\s*\$process\s*=\s*Start-Process\s+-FilePath\s+\$path\b/);
  const violations = [];
  if (mapIf < 0) violations.push({ file: rel, why: "no `if ($server.name -eq 'map')` branch around the spawn" });
  else if (guarded < 0 || (generic >= 0 && guarded > generic)) violations.push({ file: rel, why: 'the guarded map spawn is not inside the map branch before the generic else' });
  if (generic < 0) violations.push({ file: rel, why: 'the generic Start-Process is not the else of the map branch' });
  return violations;
}
