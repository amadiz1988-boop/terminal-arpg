import {expect, it, vi} from 'vitest';
import {EventEmitter} from 'node:events';
import {StateSseBroker} from '../../ops/ro-stack/state-sse.mjs';
import {PaNotifyRelay} from '../../ops/ro-stack/pa-notify-relay.mjs';
import {FakeTransport, full} from '../../scripts/g211-notify-fixtures.mjs';

// PLAN 包2:208–214: waiting/hub loss cannot manufacture a world event or result.
// The transport boundary is fake; relay, broker and wire encoding are production.
it('F008 healthy/down/down-up: zero synthetic degraded or world reads; late Native full and command survive', async () => {
  vi.useFakeTimers();
  vi.setSystemTime(1_000_000);
  try {
    for (const scenario of ['healthy', 'down', 'down-up']) {
      const transport = new FakeTransport();
      const relay = new PaNotifyRelay({transport, clock: Date.now});
      transport.up(scenario === 'healthy');
      const loadState = vi.fn(async () => {throw Error('world read forbidden');});
      // The JS API's null defaults narrow its inferred types, not its supported relay/token inputs.
      const broker = new StateSseBroker({relay, clock: Date.now, loadState, log() {}} as unknown as ConstructorParameters<typeof StateSseBroker>[0]);
      broker.applySettings({delta: true, commandSource: 'native'});
      const events: {type: string; data: {f?: {hp: number[]}; command?: unknown}}[] = [];
      const response = Object.assign(new EventEmitter(), {
        writableEnded: false,
        writeHead() {},
        write(frame: string) {
          const type = frame.match(/^event: (.+)$/m)?.[1];
          const data = frame.match(/^data: (.+)$/m)?.[1];
          if (type && data) events.push({type, data: JSON.parse(data)});
          return true;
        },
        end() {this.writableEnded = true;},
      });
      try {
        expect(broker.subscribe({response, accountId: 8, characterId: 7, optIn: true, token: 'f008-token'} as unknown as Parameters<typeof broker.subscribe>[0])).toBe(true);
        const timerCount = vi.getTimerCount();
        const snapshots = transport.snapshots.length;
        const calls = transport.calls.length;
        await vi.advanceTimersByTimeAsync(120_000);
        expect(events.filter(event => event.type === 'degraded'), scenario + ': server must never manufacture degraded').toEqual([]);
        expect(events.filter(event => event.type === 'full')).toEqual([]);
        expect(events.filter(event => event.type === 'command')).toEqual([]);
        expect(loadState).not.toHaveBeenCalled();
        expect(vi.getTimerCount()).toBe(timerCount);
        expect(transport.snapshots).toHaveLength(snapshots);
        expect(transport.calls).toHaveLength(calls);
        expect(events.filter(event => event.type === 'heartbeat').length > 0).toBe(scenario === 'healthy');
        if (scenario !== 'healthy') transport.up();
        if (scenario === 'down-up') {
          await vi.advanceTimersByTimeAsync(20_000);
          expect(events.filter(event => event.type === 'degraded')).toEqual([]);
          expect(events.filter(event => event.type === 'full')).toEqual([]);
        }
        transport.emit(full(1, {hp: [4, 10]}));
        expect(events.filter(event => event.type === 'full')).toHaveLength(1);
        expect(events.find(event => event.type === 'full')?.data.f?.hp).toEqual([4, 10]);
        const commandId = '923e4567-e89b-42d3-a456-426614174000';
        transport.emit({v: 1, t: 'command', cid: 7, epoch: 'e1', command: {commandId, charId: 7, status: 'CONFIRMED', result: {value: 42}}});
        expect(events.filter(event => event.type === 'command').map(event => event.data.command)).toEqual([
          {commandId, charId: 7, status: 'CONFIRMED', result: {value: 42}},
        ]);
        expect(loadState).not.toHaveBeenCalled();
      } finally {
        response.emit('close');
        relay.stop();
      }
      expect(broker.stats().viewers).toBe(0);
      expect(relay.channels.size).toBe(0);
      expect(vi.getTimerCount()).toBe(0);
    }
  } finally {vi.useRealTimers();}
}, 15_000);
