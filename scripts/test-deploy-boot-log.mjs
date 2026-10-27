// deploy-211 boot-log check: a fail-soft startup warning in the map log boot segment is reported (WARN in deploy).
// Line shapes are copied from the recorded production log (g211-combat-push REPORT 1':
// 20261024-190255-...-map.out.log:229 "[Warning]: PersistentAgent: COMBAT_OUTLET_SCHEMA_UNAVAILABLE; ...").
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';

const tool = fileURLToPath(new URL('../ops/ro-stack/deploy-211/boot-log-check.mjs', import.meta.url));
const boot = "[Info]: SVN Revision: 'git_f798607a_dirty0_20261016'";
const init = '[Status]: PersistentAgent: command contract v4 loaded from x (30 actions).';
const outlet = '[Warning]: PersistentAgent: COMBAT_OUTLET_SCHEMA_UNAVAILABLE; gameplay and Life unchanged.';
const active = '[Status]: PersistentAgent: AUTO_FARM_STARTED aid=2000186 cid=150124 map=prt_fild08.';
const runtime = '[Warning]: PersistentAgent: SUPPLY_SERVICE_UNAVAILABLE cid=1 npc=x reason=NPC_NOT_FOUND entity=1.';

function check(lines) {
  const root = mkdtempSync(join(tmpdir(), 'boot-log-'));
  try {
    mkdirSync(join(root, '.local/ro-stack'), { recursive: true });
    const log = join(root, 'map.out.log');
    writeFileSync(log, lines.join('\n') + '\n');
    writeFileSync(join(root, '.local/ro-stack/state.json'), JSON.stringify({ processes: [{ name: 'map', stdout: log }] }));
    const run = spawnSync(process.execPath, [tool, root], { encoding: 'utf8', timeout: 20000 });
    assert.equal(run.status, 0, run.stderr);
    return JSON.parse(run.stdout);
  } finally { rmSync(root, { recursive: true, force: true }); }
}

test('boot segment verdicts', { timeout: 60000 }, () => {
  const cases = [
    ['clean boot', [boot, init, active], true],
    ['COMBAT_OUTLET_SCHEMA_UNAVAILABLE at boot (10/24 prod)', [boot, init, outlet, active], false],
    ['SYSTEM_MESSAGE_SCHEMA_UNAVAILABLE', [boot, init, '[Warning]: PersistentAgent: SYSTEM_MESSAGE_SCHEMA_UNAVAILABLE; broadcasts are not copied to Web.'], false],
    ['same-class warning, prose form', [boot, init, '[Warning]: PersistentAgent: authoritative read model unavailable; Web read model disabled.'], false],
    ['COMMAND_SEQ_UNAVAILABLE', [boot, init, '[Warning]: PersistentAgent: COMMAND_SEQ_UNAVAILABLE; commands are picked up by requested_at,command_id.'], false],
    ['lower-case unavailable only', [boot, init, '[Warning]: PersistentAgent: live status columns unavailable.'], false],
    ['_FAILED token', [boot, init, '[Warning]: PersistentAgent: LIVE_STATUS_BOOT_RESET_FAILED; stale rows.'], false],
    ['disabled only', [boot, init, '[Warning]: PersistentAgent: dialog projection disabled.'], false],
    ['rAthena warning from another module is not ours', [boot, init, '[Warning]: npc script disabled for map x'], true],
    ['plain info mentioning unavailable is not a warning', [boot, init, '[Info]: PersistentAgent: feature unavailable note'], true],
    ['error-level schema unavailable', [boot, init, '[Error]: PersistentAgent: schema unavailable; module disabled.'], false],
    ['per-character restore block (10/27 prod log) is not a boot finding', [boot, init, '[Warning]: PersistentAgent: M1_FARM_SWITCH_BLOCKED cid=150116 target=prt_fild08 stage=BLOCKED reason=SUPPLY_INVENTORY_WEIGHT_BLOCKED cause=SUPPLY_INVENTORY_WEIGHT_BLOCKED revision=274.'], true],
    ['runtime warning after activity is not a boot finding', [boot, init, active, runtime], true],
    ['warning from an earlier boot of the same file', [boot, init, outlet, boot, init, active], true],
    ['PersistentAgent init not seen yet: clean proves nothing', [boot, '[Info]: other'], false],
    ['no boot marker', ['[Info]: x'], false],
  ];
  for (const [name, lines, ok] of cases) assert.equal(check(lines).ok, ok, name);
  assert.equal(check([boot, init, outlet]).findings[0].line, 3);
  assert.equal(check([boot, '[Info]: other']).reason, 'PA_INIT_NOT_SEEN');
});
