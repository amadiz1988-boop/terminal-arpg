import { afterEach, describe, expect, test } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { progressChild } from '../../scripts/lib/progress-child.mjs';

// 12/06 R86: the tw.play relay added a netsh portproxy on 10.88.0.2:8788 (iphlpsvc). deploy-211 counted it as the Dashboard's
// port: Dashboard stopped, DASHBOARD_PORT_NOT_RELEASED, never started again. A listener another process holds on a specific
// non-loopback address does not take the Dashboard's 127.0.0.1 bind; a wildcard one does.
const files = [
  'docs/project-control/world-tree-auction-v1-private-assets.json',
  'docs/project-control/world-tree-gacha-v1-private-assets.json',
  'docs/ro-asset-index/equipment.json',
  'docs/ro-asset-index/items.json',
  'ops/ro-stack/dashboard-service.ps1',
];
const roots: string[] = [];
function put(file: string, bytes: string) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, bytes);
}
function fixture() {
  const root = fs.mkdtempSync(path.resolve('../g211-relay-fixture-'));
  roots.push(root);
  for (const rel of files) {
    put(path.join(root, 'target', rel), `previous:${rel}`);
    put(path.join(root, 'candidate', rel), `candidate:${rel}`);
  }
  put(path.join(root, 'fixture.json'), JSON.stringify({ files, remove: [] }));
  return root;
}
async function drive(root: string, action: string, relay: string, plan = false) {
  const result = await progressChild('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File',
    path.resolve('tests/ops/fixtures/deploy-runtime-relay-driver.ps1'), '-Tool', path.resolve('ops/ro-stack/deploy-211'),
    '-Root', root, '-Action', action, '-RelayAddress', relay, ...(plan ? ['-Plan'] : []),
  ], { encoding: 'utf8', windowsHide: true });
  expect(result.status, result.stdout + result.stderr).toBe(0);
  const eventFile = path.join(root, 'events.jsonl');
  const events = fs.existsSync(eventFile) ? fs.readFileSync(eventFile, 'utf8').trim().split('\n').map(line => JSON.parse(line)) : [];
  const name = `runtime/${action === 'deploy' ? '' : 'rollback-'}${plan ? 'plan' : 'result'}.json`;
  return { events, result: JSON.parse(fs.readFileSync(path.join(root, 'runs', name), 'utf8')) };
}
const read = (root: string) => files.map(rel => fs.readFileSync(path.join(root, 'target', rel), 'utf8'));
afterEach(() => { for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true }); });

describe.runIf(process.platform === 'win32')('deploy-211 beside the relay portproxy listener', () => {
  test('deploys and rolls back while another process listens on 10.88.0.2:8788', async () => {
    const root = fixture();
    await drive(root, 'deploy', '10.88.0.2', true);
    const deploy = await drive(root, 'deploy', '10.88.0.2');
    expect(deploy.result.status, JSON.stringify(deploy.result)).toBe('DEPLOYED_VERIFIED');
    expect(read(root)).toEqual(files.map(rel => `candidate:${rel}`));
    await drive(root, 'rollback', '10.88.0.2', true);
    const rollback = await drive(root, 'rollback', '10.88.0.2');
    expect(rollback.result.status, JSON.stringify(rollback.result)).toBe('ROLLED_BACK_VERIFIED');
    expect(read(root)).toEqual(files.map(rel => `previous:${rel}`));
  }, 120_000);

  test('a wildcard listener of another process still holds the port: nothing moved, never started', async () => {
    const root = fixture();
    await drive(root, 'deploy', '0.0.0.0', true);
    fs.rmSync(path.join(root, 'events.jsonl'), { force: true });
    const { events, result } = await drive(root, 'deploy', '0.0.0.0');
    expect(result.error).toBe('DASHBOARD_PORT_NOT_RELEASED');
    expect(events.filter(event => event.kind === 'move' || event.kind === 'start')).toEqual([]);
    expect(read(root)).toEqual(files.map(rel => `previous:${rel}`));
  }, 120_000);

  test('rollback: a wildcard listener of another process still holds the port: nothing restored, never started', async () => {
    const root = fixture();
    await drive(root, 'deploy', '10.88.0.2', true);
    expect((await drive(root, 'deploy', '10.88.0.2')).result.status).toBe('DEPLOYED_VERIFIED');
    await drive(root, 'rollback', '0.0.0.0', true);
    fs.rmSync(path.join(root, 'events.jsonl'), { force: true });
    const { events, result } = await drive(root, 'rollback', '0.0.0.0');
    expect(result.status).not.toBe('ROLLED_BACK_VERIFIED');
    expect(JSON.stringify(result)).toContain('DASHBOARD_PORT_NOT_RELEASED');
    expect(events.filter(event => event.kind === 'restore' || event.kind === 'start')).toEqual([]);
    expect(read(root)).toEqual(files.map(rel => `candidate:${rel}`));
  }, 120_000);
});
