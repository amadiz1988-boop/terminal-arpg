// Optional real C++ Native transport/Notifier integration, not a map-server/runtime test.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { connect } from 'node:net';
import { createInterface } from 'node:readline';
import { EventEmitter } from 'node:events';
import { TcpHubTransport, PaNotifyRelay } from '../ops/ro-stack/pa-notify-relay.mjs';
import { StateSseBroker } from '../ops/ro-stack/state-sse.mjs';

test('real e5a39304 Native drops RESUME; Web SSE and TCP reconnect still receive full via SUB', {
  skip: !process.env.G211_NATIVE_NOTIFY_HARNESS && 'set G211_NATIVE_NOTIFY_HARNESS to the pinned Native harness exe',
  timeout: 15_000,
}, async () => {
  const child = spawn(process.env.G211_NATIVE_NOTIFY_HARNESS, [], { windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
  const exited = once(child, 'exit');
  const lines = createInterface({ input: child.stdout });
  let transport, relay, broker, raw;
  const wait = async predicate => {
    const until = Date.now() + 3000;
    while (!predicate() && Date.now() < until) await new Promise(resolve => setTimeout(resolve, 5));
    assert.ok(predicate(), 'Native frame arrives within bounded observation');
  };
  try {
    const [line] = await once(lines, 'line');
    const port = Number(line); assert.ok(port > 0 && port < 65536);
    raw = connect({ host: '127.0.0.1', port });
    let data = ''; raw.on('data', chunk => { data += chunk; });
    await once(raw, 'connect'); raw.write('RESUME 700001 native.a 1\nPING\n');
    await wait(() => data.includes('PONG\n'));
    assert.equal(data.trim(), 'PONG', 'real parser ignored RESUME rather than owning the character');
    raw.destroy();
    const commands = [];
    transport = new TcpHubTransport({ port, baseDelayMs: 10, maxDelayMs: 20 });
    const send = transport.send.bind(transport);
    transport.send = line => { commands.push(line); return send(line); };
    relay = new PaNotifyRelay({ transport }); transport.start();
    broker = new StateSseBroker({ relay, loadState: async () => { throw Error('no DB/API reads'); } });
    broker.applySettings({ delta: true });
    const open = (cid, resume = false) => {
      const response = Object.assign(new EventEmitter(), { writes: [], writeHead() {},
        write(frame) { this.writes.push(frame); return true; }, end() {} });
      broker.subscribe({ response, accountId: cid, characterId: cid, token: `native.${cid}`, resume, optIn: true });
      return response;
    };
    const count = r => r.writes.filter(frame => frame.includes('event: full\n')).length;
    const a = open(700001); await wait(() => count(a) === 1);
    broker.close([...broker.viewers][0]);
    const b = open(700001, true); await wait(() => count(b) === 1);
    const c = open(700002); await wait(() => count(c) === 1);
    const before = commands.length;
    transport.socket.destroy();
    await wait(() => count(b) === 2 && count(c) === 2);
    assert.ok(commands.slice(before).includes('SUB 700001 native.700001'));
    assert.ok(commands.slice(before).includes('SUB 700002 native.700002'));
    assert.equal(commands.some(line => line.startsWith('RESUME ')), false);
    console.log(`REAL_NATIVE_NOTIFY_PASS port=${port} fixtureCharacters=700001,700002`);
  } finally {
    raw?.destroy();
    if (broker) for (const viewer of [...broker.viewers]) broker.close(viewer);
    relay?.stop(); transport?.stop();
    child.stdin.end('stop\n');
    const [code] = await exited; lines.close();
    assert.equal(code, 0, 'own harness exits gracefully and releases its test port');
  }
});
