#!/usr/bin/env node
import {createInterface} from 'node:readline';
import {Transform} from 'node:stream';
import {pathToFileURL} from 'node:url';
import {GameClient} from './lib/game-client.mjs';

const publicErrors = new Set(['ORIGIN_REQUIRED', 'CREDENTIALS_REQUIRED', 'ALREADY_CONNECTED', 'TEST_PLAYER_REQUIRED',
  'SESSION_REQUIRED', 'LOGIN_REFUSED', 'NATIVE_BASELINE_UNAVAILABLE', 'NOT_CONNECTED', 'UNKNOWN_ACTION',
  'MANUAL_SUPPLY_UNAVAILABLE', 'COMMAND_PENDING', 'WATCH_SECONDS_INVALID']);
export async function runGameCli({input = process.stdin, output = process.stdout, env = process.env} = {}) {
  let client, stopped = false;
  const emit = row => {
    if (stopped) return;
    const text = JSON.stringify(row) + '\n';
    if (output.writableLength + Buffer.byteLength(text) > 256 * 1024) {
      stopped = true;
      client?.close();
      output.end(JSON.stringify({event: 'disconnected', code: 'OUTPUT_BACKPRESSURE', lost: 1}) + '\n');
      return;
    }
    output.write(text);
  };
  let lineBytes = 0;
  const bounded = new Transform({transform(chunk, encoding, callback) {
    for (const byte of chunk) {
      lineBytes = byte === 10 ? 0 : lineBytes + 1;
      if (lineBytes > 4096) {callback(Error('INPUT_TOO_LARGE')); return;}
    }
    callback(null, chunk);
  }});
  const lines = createInterface({input: input.pipe(bounded), crlfDelay: Infinity, terminal: false});
  const shutdown = () => {client?.close(); lines.close(); input.unpipe(bounded);};
  bounded.on('error', () => {emit({event: 'error', code: 'INPUT_TOO_LARGE'}); stopped = true; shutdown();});
  const interrupt = () => shutdown();
  process.once('SIGINT', interrupt);
  process.once('SIGTERM', interrupt);
  try {
    if (!env.G211_GAME_ORIGIN) throw Error('ORIGIN_REQUIRED');
    client = new GameClient({origin: env.G211_GAME_ORIGIN, emit});
    for await (const line of lines) {
      if (stopped) break;
      const [command, ...args] = line.trim().split(/\s+/);
      if (!command) continue;
      try {
        if (command === 'login' && args.length === 1) await client.login(args[0], env.G211_TEST_PASSWORD);
        else if (command === 'status' && !args.length) emit({event: 'status', ...client.status()});
        else if (command === 'cmd' && args.length === 1) await client.command(args[0]);
        else if (command === 'watch' && args.length <= 1) await client.watch(args.length ? Number(args[0]) : 30);
        else if (command === 'quit' && !args.length) break;
        else if (command === 'help') emit({event: 'help', commands: ['login <is_test username>', 'status',
          'cmd start|stop|tree', 'watch [0..3600 seconds]', 'quit'], credentials: 'G211_TEST_PASSWORD', origin: 'G211_GAME_ORIGIN'});
        else throw Error('UNKNOWN_ACTION');
      } catch (error) {emit({event: 'error', code: publicErrors.has(error.message) ? error.message : 'CLI_ERROR'});}
    }
  } catch (error) {emit({event: 'error', code: publicErrors.has(error.message) ? error.message : 'CLI_ERROR'});}
  finally {
    shutdown();
    process.removeListener('SIGINT', interrupt);
    process.removeListener('SIGTERM', interrupt);
  }
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await runGameCli();
