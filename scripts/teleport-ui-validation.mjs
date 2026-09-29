#!/usr/bin/env node
// Headless real-browser assertions for one TEST_PLAYER world-map destination.
// Observation is the default; submitting a teleport requires --execute.
import { spawn } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { setTimeout as sleep } from 'node:timers/promises';
import { ScenarioApi } from './player-scenario-runner.mjs';
import { assertTeleportIdentity, readTeleportSnapshot } from './lib/player-scenario/teleport-scenarios.mjs';

const CHROME = 'C:/Program Files/Google/Chrome/Application/chrome.exe';

function optionsFrom(argv) {
  const result = { origin: 'http://127.0.0.1:8788',
    credentials: '.local/ro-stack/fresh-e2e-credentials.json',
    destination: null, execute: false, expectCooldown: false,
    json: null, durationMs: 75_000 };
  const values = { '--origin': 'origin', '--credentials': 'credentials',
    '--destination': 'destination', '--json': 'json', '--duration': 'durationMs' };
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === '--execute') { result.execute = true; continue; }
    if (argv[i] === '--expect-cooldown') { result.expectCooldown = true; continue; }
    if (!(argv[i] in values) || !argv[i + 1]) throw new Error(`INVALID_OPTION:${argv[i]}`);
    result[values[argv[i]]] = argv[++i];
  }
  result.durationMs = Number(result.durationMs);
  if (!/^[a-z0-9_]{1,31}$/.test(result.destination ?? ''))
    throw new Error('DESTINATION_REQUIRED');
  if (!Number.isSafeInteger(result.durationMs) || result.durationMs < 3000 || result.durationMs > 300000)
    throw new Error('INVALID_DURATION');
  if (result.execute && !result.json) throw new Error('LIVE_JSON_EVIDENCE_REQUIRED');
  return result;
}

async function openCdp(origin, cookie) {
  const profile = await mkdtemp(join(tmpdir(), 'g8l89-teleport-ui-'));
  const port = 20000 + Math.floor(Math.random() * 30000);
  const process = spawn(CHROME, [
    '--headless=new', '--disable-gpu', '--no-sandbox',
    `--remote-debugging-port=${port}`, `--user-data-dir=${profile}`, 'about:blank',
  ], { windowsHide: true, stdio: 'ignore' });
  let target;
  for (let attempt = 0; attempt < 80 && !target; attempt += 1) {
    try {
      const response = await fetch(`http://127.0.0.1:${port}/json/new?about:blank`,
        { method: 'PUT' });
      if (response.ok) target = await response.json();
    } catch { await sleep(100); }
  }
  if (!target) throw new Error('CHROME_DEBUG_ENDPOINT_UNAVAILABLE');
  const socket = new WebSocket(target.webSocketDebuggerUrl);
  const pending = new Map();
  const requests = [];
  const exceptions = [];
  let nextId = 0;
  socket.onmessage = (message) => {
    const event = JSON.parse(message.data);
    if (event.id && pending.has(event.id)) {
      pending.get(event.id)(event); pending.delete(event.id);
    }
    if (event.method === 'Network.requestWillBeSent') {
      const url = event.params?.request?.url ?? '';
      if (/heimdall|warp|flywing|teleport|\.mp4(?:\?|$)/i.test(url))
        requests.push({ url: new URL(url).pathname, at: Date.now() });
    }
    if (event.method === 'Runtime.exceptionThrown')
      exceptions.push(event.params?.exceptionDetails?.text ?? 'BROWSER_EXCEPTION');
  };
  await new Promise((ok, fail) => {
    socket.onopen = ok; socket.onerror = fail;
  });
  async function call(method, params = {}) {
    const id = ++nextId;
    return new Promise((ok, fail) => {
      const timer = setTimeout(() => { pending.delete(id); fail(new Error(`CDP_TIMEOUT:${method}`)); }, 15000);
      pending.set(id, (reply) => {
        clearTimeout(timer);
        if (reply.error) fail(new Error(`CDP_ERROR:${method}:${reply.error.message}`));
        else ok(reply.result);
      });
      socket.send(JSON.stringify({ id, method, params }));
    });
  }
  async function evaluate(expression) {
    const result = await call('Runtime.evaluate', { expression, awaitPromise: true,
      returnByValue: true });
    if (result.exceptionDetails) throw new Error(`BROWSER_EVALUATE:${result.exceptionDetails.text}`);
    return result.result.value;
  }
  await call('Page.enable'); await call('Runtime.enable'); await call('Network.enable');
  const [name, value] = cookie.split('=');
  if (!name || !value) throw new Error('SESSION_COOKIE_UNAVAILABLE');
  await call('Network.setCookie', { name, value, url: origin });
  await call('Page.navigate', { url: origin });
  return { evaluate, requests, exceptions,
    async close() {
      socket.close(); process.kill();
      const absolute = resolve(profile);
      if (!absolute.startsWith(resolve(tmpdir()) + sep))
        throw new Error('PROFILE_CLEANUP_TARGET_INVALID');
      await rm(absolute, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
    } };
}

async function until(fn, timeoutMs, intervalMs = 200) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const result = await fn();
    if (result) return result;
    await sleep(intervalMs);
  }
  throw new Error('BROWSER_STATE_TIMEOUT');
}

const snapshotExpression = `(() => {
  const overlay=document.querySelector('#worldMapOverlay');
  const action=document.querySelector('#worldMapDetail .primary');
  const video=[...document.querySelectorAll('video')].map(v=>({
    src:new URL(v.currentSrc||v.src||location.href).pathname,
    paused:v.paused,currentTime:v.currentTime,readyState:v.readyState}));
  return {overlayVisible:!!overlay&&!overlay.classList.contains('hidden'),
    travelState:overlay?.dataset.travelState??null,
    busy:overlay?.getAttribute('aria-busy')??null,
    buttonExists:!!action,disabled:action?.disabled??null,
    label:action?.textContent??null,
    info:document.querySelector('#worldMapDetail .world-map-teleport-info,#worldMapDetail .world-map-meta')?.textContent??null,
    status:document.querySelector('#worldMapStatus')?.textContent??null,
    confirmVisible:!!document.querySelector('#worldMapConfirm')&&!document.querySelector('#worldMapConfirm').classList.contains('hidden'),
    mapPosition:document.querySelector('#mapPosition')?.textContent??null,
    arrivalToast:document.querySelector('#worldMapArrivalToast')?.textContent??null,
    closeDisabled:document.querySelector('#closeWorldMap')?.disabled??null,
    video};
})()`;

export function assertCooldownProjection(samples, authority) {
  if (!samples.length) return { result: 'BLOCKED', reason: 'NO_UI_SAMPLES' };
  if (authority.buttonState !== 'WORLD_MAP_TELEPORT_COOLDOWN')
    return { result: 'NOT_RUN', reason: `AUTHORITY_${authority.buttonState}` };
  const remaining = samples.map((row) => Number(row.label?.match(/^(\d+) 秒後/)?.[1]));
  if (samples.some((row) => !row.buttonExists || !row.disabled) ||
    remaining.some((n) => !Number.isFinite(n) || n <= 0))
    return { result: 'FAIL', firstBrokenTransition: 'COOLDOWN_PROJECTION',
      reason: 'BUTTON_OR_VISIBLE_COUNTDOWN_MISSING' };
  if (Math.abs(remaining[0] - authority.cooldownRemaining) > 2)
    return { result: 'FAIL', firstBrokenTransition: 'COOLDOWN_PROJECTION',
      reason: 'AUTHORITY_COUNTDOWN_MISMATCH' };
  if (remaining.slice(1).some((n, i) => n >= remaining[i]))
    return { result: 'FAIL', firstBrokenTransition: 'COOLDOWN_PROJECTION',
      reason: 'COUNTDOWN_NOT_DECREASING' };
  return { result: 'PASS', remaining };
}

export function assertCooldownCompletion(sample, authority) {
  if (authority.buttonState !== 'AVAILABLE')
    return { result: 'NOT_RUN', reason: `AUTHORITY_${authority.buttonState}` };
  if (!sample.buttonExists || sample.disabled || /^\d+ 秒後/.test(sample.label ?? ''))
    return { result: 'FAIL', firstBrokenTransition: 'COOLDOWN_PROJECTION',
      reason: 'BUTTON_NOT_AUTOMATICALLY_ENABLED' };
  return { result: 'PASS' };
}

export function assertAnimationAutomation(samples, requests, finalAuthority, destination,
  stageHistory = []) {
  const stages = [...stageHistory, ...samples.map((item) => item.travelState)];
  const assetRequested = requests.some((request) => /warp|flywing|heimdall|\.mp4/i.test(request.url));
  const videoStarted = samples.some((item) => item.video.some((video) =>
    video.readyState >= 2 && !video.paused && video.currentTime > 0));
  const stateEntered = stages.includes('TELEPORT_CONFIRMED') &&
    stages.some((stage) => ['FINAL_TELEPORT', 'WAIT_FOR_ARRIVAL'].includes(stage));
  const loadingHeld = samples.filter((item) => item.authorityMap !== destination.map &&
    ['TELEPORT_CONFIRMED', 'FINAL_TELEPORT', 'WAIT_FOR_ARRIVAL'].includes(item.travelState))
    .every((item) => item.busy === 'true' && item.closeDisabled === true);
  const completed = stages.includes('ARRIVED') && finalAuthority.map === destination.map &&
    samples.at(-1)?.busy !== 'true' && samples.at(-1)?.closeDisabled !== true &&
    !samples.at(-1)?.overlayVisible &&
    (samples.at(-1)?.mapPosition?.includes(destination.name) ||
      samples.at(-1)?.arrivalToast?.includes(destination.name));
  const result = stateEntered && assetRequested && videoStarted && loadingHeld && completed
    ? 'PASS' : 'FAIL';
  return { result, firstBrokenTransition: result === 'FAIL' ? 'ANIMATION' : null,
    stateEntered, assetRequested, videoStarted, loadingHeld, completed,
    stages: [...new Set(stages)] };
}

export async function runTeleportUi(options) {
  const api = new ScenarioApi({ ...options, supportSession: false, charId: 150105 }, 'teleport-ui');
  const identity = await assertTeleportIdentity(api, 150105, 2000163);
  const availability = await api.request('/api/farm-map-availability');
  let row = [...(availability.body?.towns ?? []), ...(availability.body?.maps ?? [])]
    .find((item) => item.map === options.destination);
  if (!row) throw new Error('DESTINATION_NOT_IN_AUTHORITY_CATALOG');
  let cdp;
  const output = { destination: options.destination,
    identity: { charId: identity.charId, accountId: identity.accountId },
    authority: { buttonState: row.buttonState, cooldownRemaining: row.cooldownRemaining,
      cost: row.cost, minLevel: row.minLevel }, samples: [], requests: [] };
  try {
    cdp = await openCdp(options.origin, api.cookie);
    await until(() => cdp.evaluate("!!document.querySelector('#openWorldMap')"), 30000);
    await cdp.evaluate("document.querySelector('#openWorldMap').click();true");
    await until(() => cdp.evaluate("document.querySelector('#worldMapOverlay')?.dataset.travelState==='MAP_PORTAL_OPEN'"), 30000);
    const selector = JSON.stringify(options.destination);
    const selected = await cdp.evaluate(`(() => {
      const id=${selector};
      const town=[...document.querySelectorAll('#worldMapTownLabels [data-map-id],#worldMapTowns [data-map-id]')]
        .find(x=>x.dataset.mapId===id);
      const region=[...document.querySelectorAll('#worldMapNodes [data-map-ids]')]
        .find(x=>x.dataset.mapIds.split(' ').includes(id));
      const button=town||region;if(!button)return false;button.click();return true;
    })()`);
    if (!selected) throw new Error('DESTINATION_BUTTON_NOT_RENDERED');
    const floor = await cdp.evaluate(`(() => {
      const id=${selector};
      const button=[...document.querySelectorAll('#worldMapDetail .world-map-floor-button')]
        .find(x=>x.dataset.mapId===id);
      if(button&&!button.classList.contains('selected'))button.click();return !!button;
    })()`);
    output.floorPickerUsed = floor;
    await until(() => cdp.evaluate(snapshotExpression).then((s) => s.buttonExists), 30000);
    const freshAvailability = await api.request('/api/farm-map-availability');
    row = [...(freshAvailability.body?.towns ?? []), ...(freshAvailability.body?.maps ?? [])]
      .find((item) => item.map === options.destination) ?? row;
    output.authority = { buttonState: row.buttonState,
      cooldownRemaining: row.cooldownRemaining, cost: row.cost, minLevel: row.minLevel };
    output.samples.push(await cdp.evaluate(snapshotExpression));
    const first = output.samples[0];
    if (first.disabled !== (row.buttonState !== 'AVAILABLE'))
      output.projection = { result: 'FAIL', firstBrokenTransition: 'WEB_PROJECTION',
        reason: 'BUTTON_STATE_MISMATCH' };
    else if (row.cost != null && !first.info?.includes(row.cost === 0 ? '免費' : `${row.cost} Zeny`))
      output.projection = { result: 'FAIL', firstBrokenTransition: 'WEB_PROJECTION',
        reason: 'ZENY_PRICE_TEXT_MISMATCH' };
    else output.projection = { result: 'PASS' };
    if (options.expectCooldown || row.buttonState === 'WORLD_MAP_TELEPORT_COOLDOWN') {
      await sleep(1100); output.samples.push(await cdp.evaluate(snapshotExpression));
      await sleep(1100); output.samples.push(await cdp.evaluate(snapshotExpression));
      output.cooldown = assertCooldownProjection(output.samples, row);
      if (row.buttonState === 'WORLD_MAP_TELEPORT_COOLDOWN') {
        const untilExpiry = Date.now() + options.durationMs;
        let finalAuthority = row;
        while (Date.now() < untilExpiry &&
          finalAuthority.buttonState === 'WORLD_MAP_TELEPORT_COOLDOWN') {
          await sleep(1000);
          const current = await api.request('/api/farm-map-availability');
          finalAuthority = [...(current.body?.towns ?? []), ...(current.body?.maps ?? [])]
            .find((item) => item.map === options.destination) ?? finalAuthority;
        }
        output.cooldownFinalAuthority = { buttonState: finalAuthority.buttonState,
          cooldownRemaining: finalAuthority.cooldownRemaining };
        output.cooldownCompletion = assertCooldownCompletion(
          await cdp.evaluate(snapshotExpression), finalAuthority);
      }
    }
    if (options.execute) {
      if (row.buttonState !== 'AVAILABLE') throw new Error(`BUTTON_NOT_AVAILABLE:${row.buttonState}`);
      await cdp.evaluate(`(() => {
        const overlay=document.querySelector('#worldMapOverlay');
        window.__teleportStageHistory=[overlay?.dataset.travelState];
        new MutationObserver(() => window.__teleportStageHistory.push(overlay.dataset.travelState))
          .observe(overlay,{attributes:true,attributeFilter:['data-travel-state']});
        return true;
      })()`);
      await cdp.evaluate("document.querySelector('#worldMapDetail .primary').click();true");
      await until(() => cdp.evaluate("!document.querySelector('#worldMapConfirm')?.classList.contains('hidden')"), 5000);
      await cdp.evaluate("document.querySelector('#worldMapConfirmSubmit').click();true");
      const deadline = Date.now() + options.durationMs;
      while (Date.now() < deadline) {
        const sample = await cdp.evaluate(snapshotExpression);
        const authority = await readTeleportSnapshot(api, 150105);
        sample.authorityMap = authority.map;
        output.samples.push(sample);
        if (sample.travelState === 'ARRIVED' ||
          (sample.travelState === 'IDLE' && !sample.overlayVisible)) break;
        await sleep(250);
      }
      const finalAuthority = await readTeleportSnapshot(api, 150105);
      output.stageHistory = await cdp.evaluate('window.__teleportStageHistory');
      output.animation = assertAnimationAutomation(output.samples, cdp.requests,
        finalAuthority, { map: options.destination, name: row.name ?? options.destination },
        output.stageHistory);
    }
    output.requests = cdp.requests;
    output.browserExceptions = cdp.exceptions;
    output.result = output.projection.result === 'PASS' &&
      (!output.cooldown || output.cooldown.result === 'PASS') &&
      (!output.cooldownCompletion || output.cooldownCompletion.result === 'PASS') &&
      (!options.execute || output.animation.result === 'PASS') &&
      cdp.exceptions.length === 0 ? 'PASS' : 'FAIL';
    return output;
  } finally {
    if (cdp) await cdp.close();
    if (options.json) await writeFile(resolve(options.json), JSON.stringify(output, null, 2), 'utf8');
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const options = optionsFrom(process.argv.slice(2));
    const result = await runTeleportUi(options);
    console.log(JSON.stringify({ result: result.result, destination: result.destination,
      projection: result.projection, cooldown: result.cooldown,
      animation: result.animation, json: options.json }));
    process.exitCode = result.result === 'PASS' ? 0 : 1;
  } catch (error) {
    console.error(JSON.stringify({ result: 'BLOCKED', reason: error.message }));
    process.exitCode = 2;
  }
}
