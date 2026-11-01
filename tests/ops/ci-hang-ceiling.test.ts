import {describe, expect, it} from 'vitest';
import {spawnSync} from 'node:child_process';
import {readdirSync, readFileSync} from 'node:fs';
import {HANG_CEILING_MS} from '../../scripts/lib/hang-ceiling.mjs';

// G8L-211 web-ci-load-timeout. The shared CI host runs Native builds, two Web runners and worker agents at once; wall-clock budgets
// chosen at idle speed went red whenever it slowed down (docs/g211/ci-hang-ceiling.json has the measurements per test).
// What is pinned here: the rule, every converted wait, and that a real hang is still caught. Load is modelled as latency
// (tests/ops/helpers/inject-load.mjs), never as CPU pressure.
const root = new URL('../../', import.meta.url);
const read = (rel: string) => readFileSync(new URL(rel, root), 'utf8');
const inventory = JSON.parse(read('docs/g211/ci-hang-ceiling.json'));
const helper = (name: string) => new URL(`tests/ops/helpers/${name}`, root).href;
const node = (args: string[], env: Record<string, string> = {}, timeout = 60_000) =>
  spawnSync(process.execPath, args, {encoding: 'utf8', timeout, windowsHide: true, env: {...process.env, ...env}});
const count = (text: string, part: string) => text.split(part).length - 1;

type Item = {id: string; file: string; requires: {text: string; count: number}[]; forbids: string[]};
describe('the converted waits stay converted', () => {
  it.each(inventory.items as Item[])('$id keeps its ceiling and loses the old margin', item => {
    const text = read(item.file);
    for (const {text: part, count: expected} of item.requires) expect({part, count: count(text, part)}).toEqual({part, count: expected});
    for (const pattern of item.forbids) expect({pattern, hit: new RegExp(pattern).test(text)}).toEqual({pattern, hit: false});
  });

  it('no krm test bounds real work with a literal of 1-59 s unless an entry with evidence allows it', () => {
    const dir = 'ops/ro-stack/tests/';
    const found: string[] = [];
    for (const name of readdirSync(new URL(dir, root)).filter(n => /^test-krm.*\.mjs$/.test(n))) {
      for (const match of read(dir + name).matchAll(/\btimeout\s*:\s*(\d[\d_]*)/g)) {
        const value = Number(match[1].replace(/_/g, ''));
        if (value >= 1000 && value < 60_000) found.push(`${name}: timeout:${match[1]}`);
      }
    }
    expect(found.filter(entry => !inventory.allowedTightLiterals.includes(entry))).toEqual([]);
  });
});

describe('the ceiling is a hang detector, not a margin', () => {
  it('is the 120 s child-process budget the process project already uses', () => {
    expect(HANG_CEILING_MS).toBe(inventory.ceilingMs);
    expect(HANG_CEILING_MS).toBe(120_000);
  });

  const probe = `import {HANG_CEILING_MS} from ${JSON.stringify(new URL('scripts/lib/hang-ceiling.mjs', root).href)};
    import {spawnSync} from 'node:child_process';
    const started = Date.now();
    const r = spawnSync(process.execPath, ['-e', process.env.CHILD], {timeout: HANG_CEILING_MS, encoding: 'utf8'});
    console.log(JSON.stringify({ceiling: HANG_CEILING_MS, error: r.error?.code ?? null, status: r.status, ms: Date.now() - started}));`;
  const run = (env: Record<string, string>) =>
    JSON.parse(node(['--input-type=module', '--import', helper('inject-load.mjs'), '-e', probe], {G211_HANG_CEILING_MS: '2500', ...env}).stdout.trim());

  it('still kills a child that never answers, at the ceiling', () => {
    const result = run({CHILD: 'setTimeout(()=>{}, 600000)'});
    expect(result).toMatchObject({ceiling: 2500, error: 'ETIMEDOUT', status: null});
    expect(result.ms).toBeGreaterThanOrEqual(2400);
    expect(result.ms).toBeLessThan(15_000);
  });

  it('lets a child that starts 1.5 s late (a loaded host) finish and report its own status', () => {
    const result = run({CHILD: 'process.exit(7)', G211_INJECT_SPAWN_DELAY_MS: '1500', G211_INJECT_SPAWN_MATCH: 'node(\\.exe)?$'});
    expect(result).toMatchObject({error: null, status: 7});
    expect(result.ms).toBeGreaterThanOrEqual(1500);
  });

  it('the old 10 s style margin fails the same slow start (what the converted tests used to do)', () => {
    const margin = `import {spawnSync} from 'node:child_process';
      const r = spawnSync(process.execPath, ['-e', '0'], {timeout: 1000, encoding: 'utf8'});
      console.log(JSON.stringify({error: r.error?.code ?? null}));`;
    const out = node(['--input-type=module', '--import', helper('inject-load.mjs'), '-e', margin],
      {G211_INJECT_SPAWN_DELAY_MS: '2500', G211_INJECT_SPAWN_MATCH: 'node(\\.exe)?$'});
    expect(JSON.parse(out.stdout.trim())).toEqual({error: 'ETIMEDOUT'});
  });
});

describe('the virtual clock used by the browser-cleanup fixtures', () => {
  const clockUrl = helper('auto-clock.mjs');
  it('fires timers in due order, moves Date.now with them, honours clearTimeout, and costs no real time', () => {
    const program = `import {installAutoClock} from ${JSON.stringify(clockUrl)};
      const cleanups = []; const clock = installAutoClock({after: f => cleanups.push(f)});
      const real = process.hrtime.bigint(), order = [], t0 = Date.now();
      const cancelled = setTimeout(() => order.push('cancelled'), 3000); clearTimeout(cancelled);
      await Promise.all([new Promise(r => setTimeout(() => { order.push('late'); r(); }, 5000)),
        new Promise(r => setTimeout(() => { order.push('early'); r(); }, 1000))]);
      const virtual = Date.now() - t0, realMs = Number(process.hrtime.bigint() - real) / 1e6;
      cleanups.forEach(f => f());
      console.log(JSON.stringify({order, virtual, fast: realMs < 1000, restored: Date.now() - t0 < 1000}));`;
    const out = node(['--input-type=module', '-e', program]);
    expect(JSON.parse(out.stdout.trim())).toEqual({order: ['early', 'late'], virtual: 5000, fast: true, restored: true});
  });

  it('waits for an in-flight file-system request instead of beating it with a virtual deadline', () => {
    const program = `import {installAutoClock} from ${JSON.stringify(clockUrl)};
      import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'auto-clock-')); fs.writeFileSync(path.join(dir, 'f'), 'x');
      const cleanups = []; installAutoClock({after: f => cleanups.push(f)});
      const finished = fs.promises.rm(dir, {recursive: true, force: true}).then(() => 'removed');
      const deadline = new Promise(r => setTimeout(() => r('deadline'), 15000));
      console.log(JSON.stringify({winner: await Promise.race([finished, deadline])})); cleanups.forEach(f => f());`;
    expect(JSON.parse(node(['--input-type=module', '-e', program]).stdout.trim())).toEqual({winner: 'removed'});
  });

  it('refuses to run away: a timer that reschedules itself forever ends the test run', () => {
    const program = `import {installAutoClock} from ${JSON.stringify(clockUrl)};
      installAutoClock({after() {}}, {maxVirtualMs: 5000});
      const again = () => setTimeout(again, 1000); again();`;
    const out = node(['--input-type=module', '-e', program]);
    expect(out.status).not.toBe(0);
    expect(out.stderr).toContain('AUTO_CLOCK_RAN_AWAY');
  });
});

describe('the injected load behaves as documented (it is the evidence tool for the red/green runs)', () => {
  it('delays the start of a matching child and the firing of long timers, and leaves other children alone', () => {
    const program = `import {spawnSync} from 'node:child_process';
      const t0 = Date.now();
      spawnSync(process.execPath, ['-e', '0']);
      const nodeMs = Date.now() - t0;
      const t1 = Date.now(); spawnSync('git', ['--version']); const gitMs = Date.now() - t1;
      const t2 = Date.now(); await new Promise(r => setTimeout(r, 200)); const timerMs = Date.now() - t2;
      console.log(JSON.stringify({nodeLate: nodeMs >= 1200, gitOnTime: gitMs < 1200, timerLate: timerMs >= 900}));`;
    const out = node(['--input-type=module', '--import', helper('inject-load.mjs'), '-e', program],
      {G211_INJECT_SPAWN_DELAY_MS: '1200', G211_INJECT_SPAWN_MATCH: 'node(\\.exe)?$', G211_INJECT_TIMER_LATE_MS: '800'});
    expect(JSON.parse(out.stdout.trim())).toEqual({nodeLate: true, gitOnTime: true, timerLate: true});
  });
});

describe('the world-tree hub navigation test survives a stalled process', () => {
  const script = new URL('scripts/test-world-tree-hub-navigation.mjs', root).pathname.replace(/^\/(\w:)/, '$1');
  it('still passes when the host does not schedule the vm script for 1.5 s (the old 1 s watchdog threw ERR_SCRIPT_EXECUTION_TIMEOUT)', () => {
    const out = node(['--import', helper('inject-load.mjs'), script], {G211_INJECT_VM_STALL_MS: '1500'});
    expect(out.stderr).not.toContain('ERR_SCRIPT_EXECUTION_TIMEOUT');
    expect(out.status).toBe(0);
    expect(out.stdout).toContain('"result":"PASS"');
  });

  it('the stall injection really lands inside the vm timeout window (a 1 s watchdog does throw)', () => {
    const program = `import vm from 'node:vm';
      let code = null;
      try { vm.runInNewContext('1', {}, {timeout: 1000}); } catch (e) { code = e.code; }
      console.log(JSON.stringify({code}));`;
    const out = node(['--input-type=module', '--import', helper('inject-load.mjs'), '-e', program], {G211_INJECT_VM_STALL_MS: '1500'});
    expect(JSON.parse(out.stdout.trim())).toEqual({code: 'ERR_SCRIPT_EXECUTION_TIMEOUT'});
  });
});
