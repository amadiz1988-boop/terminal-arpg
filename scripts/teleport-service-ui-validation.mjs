#!/usr/bin/env node
// G8L-89 headless service entry assertions: cross-map entry plays the service
// film and reaches READY; an in-Hub switch reaches READY without any film.
import { writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { setTimeout as sleep } from 'node:timers/promises';
import { ScenarioApi } from './player-scenario-runner.mjs';
import { assertTeleportIdentity, readTeleportSnapshot } from './lib/player-scenario/teleport-scenarios.mjs';
import { loadIdentity } from './teleport-validation.mjs';
import { openCdp, until } from './teleport-ui-validation.mjs';

const KINDS = ['MERCHANT', 'REFINE', 'KAFRA'];

export function serviceOptions(argv) {
  const result = { origin: 'http://127.0.0.1:8788', credentials: '.local/ro-stack/ci824-teleport-credentials.json',
    services: [], json: null, viewport: 'desktop', durationMs: 90_000, screenshot: null };
  const values = { '--origin': 'origin', '--credentials': 'credentials', '--json': 'json', '--viewport': 'viewport',
    '--duration': 'durationMs', '--screenshot': 'screenshot' };
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === '--service' && argv[i + 1]) { result.services.push(argv[++i].toUpperCase()); continue; }
    if (!(argv[i] in values) || argv[i + 1] === undefined) throw new Error(`INVALID_OPTION:${argv[i]}`);
    result[values[argv[i]]] = argv[++i];
  }
  result.durationMs = Number(result.durationMs);
  if (!result.services.length || result.services.some((kind) => !KINDS.includes(kind))) throw new Error('SERVICE_REQUIRED');
  if (!result.json) throw new Error('LIVE_JSON_EVIDENCE_REQUIRED');
  return result;
}

const sampleExpression = (kind) => `(() => {
  const panel=document.querySelector('#${kind.toLowerCase()}');
  const cinematic=document.querySelector('.service-entry-cinematic');
  const video=document.querySelector('.service-entry-film');
  return {state:panel?.dataset.serviceState??null, error:panel?.dataset.serviceError??null,
    status:panel?.querySelector('.service-entry-status')?.textContent??null,
    filmVisible:!!cinematic&&!cinematic.hidden, filmClass:document.body.classList.contains('service-entry-film-active'),
    video:video?{src:video.currentSrc||'',paused:video.paused,currentTime:video.currentTime,readyState:video.readyState,ended:video.ended}:null,
    tabBusy:document.querySelector('[data-tab="${kind.toLowerCase()}"]')?.getAttribute('aria-busy')??null, at:Date.now()};
})()`;

export function assertServiceEntry(samples, sourceMap, finalMap) {
  const crossMap = sourceMap !== 'g8l_hub';
  const ready = samples.some((row) => row.state === 'READY');
  const filmShown = samples.some((row) => row.filmVisible || row.filmClass);
  const filmPlayed = samples.some((row) => row.video && row.video.readyState >= 2 && row.video.currentTime > 0);
  const readyBeforeFilmEnd = samples.findIndex((row) => row.state === 'READY') <
    samples.findLastIndex((row) => row.filmVisible);
  const ok = ready && finalMap === 'g8l_hub' && (crossMap ? filmShown && filmPlayed && !readyBeforeFilmEnd : !filmShown);
  return { result: ok ? 'PASS' : 'FAIL', firstBrokenTransition: ok ? null : crossMap ? 'ANIMATION' : 'UI_STATE',
    expectation: crossMap ? 'ANIMATION_REQUIRED' : 'ANIMATION_SUPPRESSED', ready, filmShown, filmPlayed,
    readyBeforeFilmEnd, states: [...new Set(samples.map((row) => row.state))] };
}

export async function runServiceUi(options) {
  const identity = await loadIdentity(options.credentials);
  const api = new ScenarioApi({ ...options, charId: identity.charId, username: identity.username,
    supportSession: false }, 'teleport-service-ui');
  await assertTeleportIdentity(api, identity);
  const output = { identity: { charId: identity.charId }, viewport: options.viewport, steps: [] };
  let cdp;
  try {
    cdp = await openCdp(options.origin, api.cookie, options.viewport);
    await until(() => cdp.evaluate("!!document.querySelector('[data-tab=\"kafra\"]')"), 30000);
    for (const kind of options.services) {
      const before = await readTeleportSnapshot(api, identity.charId);
      await cdp.evaluate(`document.querySelector('[data-tab="${kind.toLowerCase()}"]').click();true`);
      const samples = [];
      const deadline = Date.now() + options.durationMs;
      while (Date.now() < deadline) {
        const sample = await cdp.evaluate(sampleExpression(kind));
        samples.push(sample);
        if (sample.state === 'READY' && !sample.filmVisible) break;
        if (sample.state === 'ERROR') break;
        await sleep(250);
      }
      const after = await readTeleportSnapshot(api, identity.charId);
      const check = assertServiceEntry(samples, before.map, after.map);
      output.steps.push({ kind, sourceMap: before.map, finalMap: after.map, check, samples });
      await sleep(800);
    }
    if (options.screenshot) await cdp.screenshot(resolve(options.screenshot));
    output.browserExceptions = cdp.exceptions;
    output.result = output.steps.every((step) => step.check.result === 'PASS') && !cdp.exceptions.length ? 'PASS' : 'FAIL';
    return output;
  } catch (error) {
    output.result = 'FAIL';
    output.error = error.message;
    return output;
  } finally {
    if (cdp) await cdp.close();
    await writeFile(resolve(options.json), JSON.stringify(output, null, 2), 'utf8');
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const options = serviceOptions(process.argv.slice(2));
    const result = await runServiceUi(options);
    console.log(JSON.stringify({ result: result.result, error: result.error,
      steps: result.steps.map((step) => ({ kind: step.kind, from: step.sourceMap, to: step.finalMap, ...step.check })) }));
    process.exitCode = result.result === 'PASS' ? 0 : 1;
  } catch (error) {
    console.error(JSON.stringify({ result: 'BLOCKED', reason: error.message }));
    process.exitCode = 2;
  }
}
