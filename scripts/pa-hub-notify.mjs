#!/usr/bin/env node
// G8L-211 PK-N1 operator CLI: after a manual SQL change tell the Native notify hub to re-read the DB truth once.
//   node scripts/pa-hub-notify.mjs [--port 39112] POLICY      (persistent_agent_rollout_policy / rollout_allowlist)
//   node scripts/pa-hub-notify.mjs [--port 39112] AUTH <cid>  (persistent_agent_state of that character)
// Exit 0 only when the line was written and the connection closed cleanly. The hub never replies to these lines.
import { connect } from 'node:net';
import { pathToFileURL } from 'node:url';

const USAGE = 'usage: node scripts/pa-hub-notify.mjs [--port <1..65535>] POLICY | AUTH <cid 1..4294967295>';

export function parseArgs(argv) {
  const args = [...argv];
  let port = 39112; // stack.config.psd1 PersistentAgentNotifyPort
  if (args[0] === '--port') {
    if (!/^[1-9][0-9]{0,4}$/.test(args[1] ?? '') || Number(args[1]) > 65535) throw Error(USAGE);
    port = Number(args[1]);
    args.splice(0, 2);
  }
  if (args.length === 1 && args[0] === 'POLICY') return { port, line: 'POLICY' };
  if (args.length === 2 && args[0] === 'AUTH' && /^[1-9][0-9]{0,9}$/.test(args[1]) && Number(args[1]) <= 4294967295)
    return { port, line: `AUTH ${args[1]}` };
  throw Error(USAGE);
}

export function send({ port, line, host = '127.0.0.1' }) {
  return new Promise((resolve, reject) => {
    let written = false, failure = null;
    // The hub never answers, so do not wait for its FIN: close once the line is flushed to the kernel.
    const socket = connect({ host, port }, () => socket.end(line + '\n', () => { written = true; socket.destroy(); }));
    socket.setTimeout(5000, () => socket.destroy(Error('timeout')));
    socket.on('error', (error) => { failure = error; });
    socket.on('close', () => (written && !failure ? resolve() : reject(failure ?? Error('connection closed before the line was written'))));
  });
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  try {
    const target = parseArgs(process.argv.slice(2));
    await send(target);
    console.log(`PA_HUB_NOTIFY_SENT ${target.line} port=${target.port}`);
  } catch (error) {
    console.error(`PA_HUB_NOTIFY_FAILED ${error.message}`);
    process.exitCode = 1;
  }
}
