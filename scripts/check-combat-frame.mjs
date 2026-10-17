#!/usr/bin/env node
// Offline only. JSON: {frames:[...], logs:[{cid,eventId,logAtMs}],
// sameClock:true}. JSONL: each row {frame} or {log} plus {sameClock:true}.
// sameClock is explicit evidence that LOG and Native timestamps share UTC ms.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { applyCombatFrame, createCombatFrameState, parseCombatFrame } from '../ops/ro-stack/dashboard/combat-frame.mjs';

export function readCombatFixture(text) {
  try {
    const parsed = JSON.parse(text);
    if (Array.isArray(parsed)) return readRows(parsed);
    return parsed;
  } catch {
    return readRows(text.trim().split(/\r?\n/).filter(Boolean).map(line => JSON.parse(line)));
  }
}

function readRows(rows) {
  const result = { frames: [], logs: [], sameClock: false };
  for (const row of rows) {
    if (row.frame) result.frames.push(row.frame);
    else if (row.log) result.logs.push(row.log);
    else if (row.sameClock === true) result.sameClock = true;
    else throw new Error('Expected {frame}, {log}, or {sameClock:true}');
  }
  return result;
}

export function checkCombatFrames(fixture) {
  if (!fixture || !Array.isArray(fixture.frames) || !Array.isArray(fixture.logs))
    throw new Error('Expected {frames:[], logs:[], sameClock:true}');
  let state = createCombatFrameState();
  const errors = [], applied = new Map(), logCounts = new Map();
  let gaps = 0, replayReceived = 0, replayApplied = 0, replayDedup = 0;
  const keyFor = (cid, eventId) => `${cid}/${eventId}`;
  const checkReplay = (cid, character) => {
    if (character && character.last < character.replay) errors.push(`INCOMPLETE_REPLAY:${cid}`);
  };
  for (const frame of fixture.frames) {
    const parsed = parseCombatFrame(frame).frame;
    const previous = parsed && state.characters[parsed.cid];
    if (parsed?.k === 'base') checkReplay(parsed.cid, previous);
    const result = applyCombatFrame(state, frame);
    state = result.state;
    if (result.error) errors.push(result.error);
    for (const entry of result.entries) {
      if (entry.kind === 'missing') gaps += entry.count;
      if (entry.kind !== 'event') continue;
      const event = entry.event;
      applied.set(keyFor(event.charId, event.eventId), event);
      if (event.replay) replayApplied += 1;
    }
    if (parsed?.k === 'ev') {
      replayReceived += parsed.ev.filter(event => event.replay === true).length;
      if (!result.error) {
        let last = previous.last;
        const seen = new Set(previous.events.map(event => event.eventId));
        for (const event of parsed.ev) {
          if (event.cs <= last) continue;
          last = event.cs;
          if (event.replay && seen.has(event.eventId)) replayDedup += 1;
          seen.add(event.eventId);
        }
      }
    }
  }
  for (const [cid, character] of Object.entries(state.characters)) checkReplay(cid, character);
  const delays = [];
  if (fixture.sameClock !== true) errors.push('LOG_CLOCK_UNKNOWN');
  for (const log of fixture.logs) {
    const key = keyFor(log.cid, log.eventId), event = applied.get(key);
    logCounts.set(key, (logCounts.get(key) ?? 0) + 1);
    if (!event || !Number.isSafeInteger(log.logAtMs) || log.logAtMs < event.atMs) {
      errors.push(`INVALID_LOG:${key}`);
      continue;
    }
    // Ring residence of replay items is not a live latency measurement.
    if (!event.replay && fixture.sameClock === true) delays.push({ cid: event.charId, eventId: event.eventId,
      atMs: event.atMs, logAtMs: log.logAtMs, latencyMs: log.logAtMs - event.atMs });
  }
  let missingLogs = 0, duplicateLogs = 0;
  for (const key of applied.keys()) {
    const count = logCounts.get(key) ?? 0;
    if (count === 0) missingLogs += 1;
    if (count > 1) duplicateLogs += count - 1;
  }
  if (applied.size === 0) errors.push('NO_EVENTS');
  if (missingLogs) errors.push('MISSING_LOG');
  if (duplicateLogs) errors.push('DUPLICATE_LOG');
  if (gaps || state.counters.missed) errors.push('MISSED_PUSH');
  const values = delays.map(delay => delay.latencyMs).sort((a, b) => a - b);
  if (values.length === 0) errors.push('NO_LIVE_LATENCY');
  // The contract's <1000 ms target is Native ts-atMs, not browser LOG latency.
  // Report LOG latency without inventing a browser clock offset or threshold.
  return { status: errors.length ? 'FAIL' : 'PASS', evidence: 'OFFLINE_CONSUMER_ONLY', errors,
    counters: state.counters, missed: gaps + missingLogs, missingLogs, duplicateLogs,
    replay: { received: replayReceived, applied: replayApplied, dedup: replayDedup }, delays,
    latency: values.length ? { samples: values.length, p50Ms: values[Math.ceil(values.length * .5) - 1],
      p95Ms: values[Math.ceil(values.length * .95) - 1], maxMs: values.at(-1) } : null };
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  try {
    if (!process.argv[2]) throw new Error('Usage: node scripts/check-combat-frame.mjs <fixture.json|fixture.jsonl|->');
    const text = readFileSync(process.argv[2] === '-' ? 0 : process.argv[2], 'utf8');
    const report = checkCombatFrames(readCombatFixture(text));
    process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
    process.exitCode = report.status === 'PASS' ? 0 : 1;
  } catch (error) {
    process.stderr.write(`check-combat-frame: FAIL ${error.message}\n`);
    process.exitCode = 1;
  }
}
