// Boot-segment check of the map-server stdout log. Read-only.
//   node boot-log-check.mjs <productionRoot>   (map stdout path comes from .local/ro-stack/state.json)
// Fail-soft startup warnings keep the server up with a feature off (10/16-10/27:
// COMBAT_OUTLET_SCHEMA_UNAVAILABLE went unnoticed for 11 days because nothing read the boot segment).
// Boot segment = from the LAST "SVN Revision:" line (process start) to the first gameplay/connection
// line (capped), so runtime warnings such as SUPPLY_SERVICE_UNAVAILABLE are not boot findings.
// Finding = [Warning]/[Error] PersistentAgent line saying unavailable/disabled/failed/skipped/blocked.
// Lines naming one character (cid=) are per-character runtime state during restore (e.g. M1_FARM_SWITCH_BLOCKED
// ... SUPPLY_INVENTORY_WEIGHT_BLOCKED, 10/27 prod log), not a module turned off at startup.
// ok also needs the PersistentAgent init line: without it the checks have not run yet.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const START = /SVN Revision: '/;
const END = /PersistentAgent: (?:HUNT_ADMITTED|AUTO_FARM_STARTED|MAP_REATTACH|WORLD_MAP_TELEPORT_CONFIRMED)\b|Connection from|Closed connection from|PA_DECISION_TRACE/;
const INIT = /PersistentAgent: (?:command contract v\d+ loaded|disabled\.)/;
const LEVEL = /^\s*(?:\x1b\[[0-9;]*m)*\[(Warning|Error)\](?:\x1b\[[0-9;]*m)*:\s*(.*)$/;
const FAIL_SOFT = /_UNAVAILABLE\b|\bunavailable\b|\bdisabled\b|_FAILED\b|_SKIPPED\b|_BLOCKED\b/;
const CAP = 3000;

export function checkBootLog(text) {
  const lines = text.split(/\r?\n/);
  let start = -1;
  lines.forEach((line, i) => { if (START.test(line)) start = i; });
  if (start < 0) return { ok: false, reason: 'NO_BOOT_MARKER', findings: [] };
  let end = Math.min(lines.length, start + CAP);
  for (let i = start + 1; i < end; i++) if (END.test(lines[i])) { end = i; break; }
  const segment = lines.slice(start, end);
  const findings = [];
  segment.forEach((line, i) => {
    const m = line.match(LEVEL);
    if (m && /PersistentAgent:/.test(m[2]) && FAIL_SOFT.test(m[2]) && !/\bcid=/.test(m[2])) findings.push({ line: start + i + 1, text: m[2].slice(0, 240) });
  });
  const init = segment.some(line => INIT.test(line));
  return { ok: findings.length === 0 && init, reason: init ? undefined : 'PA_INIT_NOT_SEEN', findings };
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  let result;
  try {
    const state = JSON.parse(readFileSync(join(process.argv[2], '.local/ro-stack/state.json'), 'utf8').replace(/^﻿/, ''));
    const log = state.processes.find(p => p.name === 'map').stdout;
    result = checkBootLog(readFileSync(log, 'utf8'));
  } catch (error) { result = { ok: false, reason: `LOG_UNREADABLE:${error.code ?? error.name}`, findings: [] }; }
  // ASCII only: Windows PowerShell 5.1 decodes piped stdout with the console code page.
  process.stdout.write(JSON.stringify(result).replace(/[\u0080-￿]/g, c => '\\u' + c.charCodeAt(0).toString(16).padStart(4, '0')) + '\n');
}
