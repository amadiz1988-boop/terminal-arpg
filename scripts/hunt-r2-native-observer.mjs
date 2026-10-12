#!/usr/bin/env node
// Read-only evidence capture. No action dispatch or gameplay PASS inference.
import fs from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath, pathToFileURL} from 'node:url';
import {nativeCombatContext} from './lib/player-scenario/native-combat-observer.mjs';
import {supplyCycleFlagsForLines} from './lib/player-scenario/supply-cycle-recognizer.mjs';

const ROOT = path.resolve(fileURLToPath(new URL('..', import.meta.url)));
const LIMIT = 1024 * 1024;
const need = (ok, code) => { if (!ok) throw Error(code); };
const validChar = id => Number.isSafeInteger(id) && id > 0;
const identity = s => ({dev: s.dev, ino: s.ino, birthtimeMs: s.birthtimeMs});

export async function beginWindow(file, charId) {
  need(validChar(charId), 'INVALID_CHARACTER');
  const handle = await fs.open(file, 'r');
  try {
    const stat = await handle.stat();
    need(stat.isFile(), 'LOG_NOT_FILE');
    if (stat.size) {
      const byte = Buffer.alloc(1);
      await handle.read(byte, 0, 1, stat.size - 1);
      need(byte[0] === 10, 'LOG_PARTIAL_BASELINE');
    }
    return {schema: 'hunt-native-window-v1', charId, file: path.resolve(file),
      identity: identity(stat), offset: stat.size, startedAt: new Date().toISOString()};
  } finally { await handle.close(); }
}

export async function collectWindow(capture) {
  need(capture?.schema === 'hunt-native-window-v1' && validChar(capture.charId) &&
    Number.isSafeInteger(capture.offset) && capture.offset >= 0, 'INVALID_CAPTURE');
  const handle = await fs.open(capture.file, 'r');
  try {
    const stat = await handle.stat();
    need(JSON.stringify(identity(stat)) === JSON.stringify(capture.identity) &&
      stat.size >= capture.offset, 'NATIVE_LOG_ROTATED');
    const size = stat.size - capture.offset;
    need(size <= LIMIT, 'NATIVE_LOG_WINDOW_OVERFLOW');
    const buffer = Buffer.alloc(size);
    let read = 0;
    while (read < size) {
      const part = await handle.read(buffer, read, size - read, capture.offset + read);
      need(part.bytesRead > 0, 'NATIVE_LOG_CHANGED_DURING_READ');
      read += part.bytesRead;
    }
    // Incomplete final line is deliberately deferred to a later collection.
    const completeBytes = buffer.lastIndexOf(10) + 1;
    const actor = new RegExp('\\bcid=' + capture.charId + '\\b');
    const lines = buffer.subarray(0, completeBytes).toString('utf8').split(/\r?\n/)
      .filter(line => actor.test(line));
    return {schema: 'hunt-native-observation-v1', result: lines.length ? 'CAPTURED' : 'NOT_OBSERVED',
      gameplayPass: 'NOT_EVALUATED', charId: capture.charId, source: capture.file,
      startedAt: capture.startedAt, collectedAt: new Date().toISOString(),
      fromByte: capture.offset, throughByte: capture.offset + completeBytes,
      trailingBytesDeferred: size - completeBytes, lines,
      supplyCycle: supplyCycleFlagsForLines(lines, capture.charId)};
  } finally { await handle.close(); }
}

async function main(argv) {
  const [action, ...args] = argv;
  need(['begin', 'collect'].includes(action) && args.length % 2 === 0, 'INVALID_ARGUMENTS');
  const options = {};
  for (let i = 0; i < args.length; i += 2) {
    need(['--char', '--capture', '--output'].includes(args[i]) && !Object.hasOwn(options, args[i]), 'INVALID_ARGUMENTS');
    options[args[i]] = args[i + 1];
  }
  need(options['--output'], 'OUTPUT_REQUIRED');
  let result;
  if (action === 'begin') {
    need(!options['--capture'] && validChar(Number(options['--char'])), 'INVALID_ARGUMENTS');
    const context = await nativeCombatContext(ROOT, Number(options['--char']));
    need(context, 'CANONICAL_LOG_UNAVAILABLE');
    result = await beginWindow(context.file, Number(options['--char']));
  } else {
    need(options['--capture'] && !options['--char'], 'INVALID_ARGUMENTS');
    result = await collectWindow(JSON.parse(await fs.readFile(options['--capture'], 'utf8')));
  }
  await fs.writeFile(options['--output'], JSON.stringify(result, null, 2) + '\n', {flag: 'wx'});
  console.log(JSON.stringify({result: result.result ?? 'ARMED', charId: result.charId,
    output: path.resolve(options['--output']), gameplayPass: 'NOT_EVALUATED', lines: result.lines?.length}));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  main(process.argv.slice(2)).catch(error => { console.error(error.message); process.exitCode = 1; });
