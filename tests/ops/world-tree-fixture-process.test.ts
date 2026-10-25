import { it, expect } from 'vitest';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { get, type ClientRequest } from 'node:http';
import type { AddressInfo } from 'node:net';
import vm from 'node:vm';
import { createFixture } from '../../scripts/world-tree-browser-fixture.mjs';

// The JavaScript fixture's inferred realPage option is null-only; runtime real-page mode is required here.
type Frame = { type: string; data: { command: { commandId: string; status: string; resultingRevision: number;
  receipt: { resultingJobId: number } }; state: { character: { classId: number } } } };
type Predicate = (frame: Frame) => boolean;
type Stream = { request: ClientRequest; frames: Frame[]; next: (predicate: Predicate) => Promise<Frame> };
type Delta = { createDeltaClient: (options: { apply: () => void; fullState: () => void; reconnect: () => void }) =>
  { handle: (event: string, data: Frame['data']) => string } };

it('fixture admits queued commands, pushes each result once and reconnects the same client with a fresh full', async () => {
  const fixture = createFixture({ realPage: { index: '<html></html>', registry: '' }, services: [] } as unknown as Parameters<typeof createFixture>[0]);
  fixture.state.delayMs = 300;
  fixture.state.job = { classId: 0, baseLevel: 10, jobLevel: 10 };
  await new Promise<void>(resolve => fixture.server.listen(0, '127.0.0.1', resolve));
  const origin = `http://127.0.0.1:${(fixture.server.address() as AddressInfo).port}`;
  const streams: Stream[] = [];
  const stream = () => {
    const frames: Frame[] = [], waiters: { predicate: Predicate; resolve: (frame: Frame) => void }[] = [];
    const request = get(origin + '/api/state-stream', response => {
      let buffer = '';
      response.on('data', bytes => {
        buffer += bytes;
        for (let i; (i = buffer.indexOf('\n\n')) >= 0;) {
          const block = buffer.slice(0, i); buffer = buffer.slice(i + 2);
          const type = /^event: (.+)$/m.exec(block)?.[1], data = /^data: (.+)$/m.exec(block)?.[1];
          if (!type || !data) continue;
          const frame = { type, data: JSON.parse(data) }; frames.push(frame);
          for (const waiter of waiters.slice()) if (waiter.predicate(frame)) {
            waiters.splice(waiters.indexOf(waiter), 1); waiter.resolve(frame);
          }
        }
      });
    });
    const next = (predicate: Predicate): Promise<Frame> => {
      const found = frames.find(predicate);
      return found ? Promise.resolve(found) : new Promise(resolve => waiters.push({ predicate, resolve }));
    };
    const value = { request, frames, next }; streams.push(value); return value;
  };
  const post = async (body: Record<string, unknown>) => {
    const response = await fetch(origin + '/api/ro/agents/9/ownership/commands', {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
    });
    expect(response.status).toBe(202);
    return await response.json() as { command: { status: string } };
  };
  try {
    const first = stream(), second = stream();
    await Promise.all([first.next(f => f.type === 'full'), second.next(f => f.type === 'full')]);
    const entry = { action: 'service_enter', commandId: randomUUID(), serviceKind: 'JOB_CHANGE' };
    expect((await post(entry)).command.status).toBe('QUEUED');
    const entered = await first.next(f => f.type === 'command' && f.data.command.commandId === entry.commandId);
    expect(entered.data.command.status).toBe('CONFIRMED');
    const change = { action: 'service_job_change', commandId: randomUUID(),
      expectedRevision: entered.data.command.resultingRevision, currentJob: 0, nextJob: 1 };
    expect((await post(change)).command.status).toBe('QUEUED');
    expect((await post(change)).command.status).toBe('QUEUED');
    const changed = await first.next(f => f.type === 'command' && f.data.command.commandId === change.commandId);
    await second.next(f => f.type === 'command' && f.data.command.commandId === change.commandId);
    expect(changed.data.command.receipt.resultingJobId).toBe(1);
    await post(change);
    expect((fixture.metrics.executions as Record<string, number>)[change.commandId]).toBe(1);
    expect(first.frames.filter(f => f.type === 'command' && f.data.command.commandId === change.commandId)).toHaveLength(1);
    expect(fixture.metrics.pollIds).toEqual([]);

    const context = { setTimeout, clearTimeout, AbortController };
    vm.runInNewContext(readFileSync(new URL('../../ops/ro-stack/dashboard/state-delta.js', import.meta.url), 'utf8'), context);
    const client = (context as typeof context & { StateDelta: Delta }).StateDelta.createDeltaClient({ apply() {}, fullState() {}, reconnect() {} });
    for (const frame of first.frames.filter(f => f.type === 'full')) client.handle('full', frame.data);
    first.request.destroy();
    const reconnected = stream(), full = await reconnected.next(f => f.type === 'full');
    expect(client.handle('full', full.data)).toBe('full');
    expect(full.data.state.character.classId).toBe(1);

    // A response lost after admission cannot prevent the server's result from reaching either viewer.
    fixture.state.mode = 'DROP_POST';
    const lost = { action: 'service_enter', commandId: randomUUID(), serviceKind: 'JOB_CHANGE' };
    const response = await fetch(origin + '/api/ro/agents/9/ownership/commands', {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(lost),
    });
    expect(response.status).toBe(502);
    const delivered = await reconnected.next(f => f.type === 'command' && f.data.command.commandId === lost.commandId);
    expect(delivered.data.command.status).toBe('CONFIRMED');
    expect((fixture.metrics.executions as Record<string, number>)[lost.commandId]).toBe(1);
    expect(fixture.metrics.pollIds).toEqual([]);
  } finally {
    for (const value of streams) value.request.destroy();
    fixture.server.closeAllConnections();
    await new Promise<void>(resolve => fixture.server.close(() => resolve()));
  }
}, 120_000);

it('missing required or unknown audio fails HTTP instead of being replaced by decodable silence', async () => {
  const fixture = createFixture({ realPage: { index: '<html></html>', registry: '' }, services: [] } as unknown as Parameters<typeof createFixture>[0]);
  await new Promise<void>(resolve => fixture.server.listen(0, '127.0.0.1', resolve));
  const origin = `http://127.0.0.1:${(fixture.server.address() as AddressInfo).port}`;
  try {
    for (const url of ['/ro/client/sfx/official/level_up.wav', '/ro/client/bgm/unknown-required.mp3']) {
      const response = await fetch(origin + url);
      expect(response.status, url).toBe(404);
      expect(fixture.metrics.missingAssets).toContain(url);
    }
  } finally {
    fixture.server.closeAllConnections();
    await new Promise<void>(resolve => fixture.server.close(() => resolve()));
  }
}, 120_000);
