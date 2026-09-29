#!/usr/bin/env node
// G8L-89 headless real-browser World Map assertions for the dedicated teleport
// identity. Observation is the default; submitting a teleport needs --execute.
import { spawn } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { setTimeout as sleep } from 'node:timers/promises';
import { ScenarioApi } from './player-scenario-runner.mjs';
import { assertTeleportIdentity, readTeleportSnapshot } from './lib/player-scenario/teleport-scenarios.mjs';
import { loadIdentity } from './teleport-validation.mjs';

const CHROME = 'C:/Program Files/Google/Chrome/Application/chrome.exe';

export function optionsFrom(argv) {
  const result = { origin: 'http://127.0.0.1:8788', credentials: '.local/ro-stack/ci824-teleport-credentials.json',
    destination: null, kind: null, execute: false, expectCooldown: false, json: null, durationMs: 90_000,
    slowArrivalMs: 0, viewport: 'desktop', screenshot: null };
  const values = { '--origin': 'origin', '--credentials': 'credentials', '--destination': 'destination',
    '--kind': 'kind', '--json': 'json', '--duration': 'durationMs', '--slow-arrival': 'slowArrivalMs',
    '--viewport': 'viewport', '--screenshot': 'screenshot' };
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === '--execute') { result.execute = true; continue; }
    if (argv[i] === '--expect-cooldown') { result.expectCooldown = true; continue; }
    if (!(argv[i] in values) || argv[i + 1] === undefined) throw new Error(`INVALID_OPTION:${argv[i]}`);
    result[values[argv[i]]] = argv[++i];
  }
  result.durationMs = Number(result.durationMs);
  result.slowArrivalMs = Number(result.slowArrivalMs);
  if (!/^[a-z0-9_]{1,31}$/.test(result.destination ?? '')) throw new Error('DESTINATION_REQUIRED');
  if (!['town', 'farm'].includes(result.kind)) throw new Error('KIND_REQUIRED');
  if (!['desktop', 'mobile'].includes(result.viewport)) throw new Error('INVALID_VIEWPORT');
  if (!Number.isSafeInteger(result.durationMs) || result.durationMs < 3000 || result.durationMs > 300000)
    throw new Error('INVALID_DURATION');
  if (!Number.isSafeInteger(result.slowArrivalMs) || result.slowArrivalMs < 0 || result.slowArrivalMs > 60000)
    throw new Error('INVALID_SLOW_ARRIVAL');
  if (result.execute && !result.json) throw new Error('LIVE_JSON_EVIDENCE_REQUIRED');
  return result;
}

export async function openCdp(origin, cookie, viewport) {
  const profile = await mkdtemp(join(tmpdir(), 'g8l89-teleport-ui-'));
  const port = 20000 + Math.floor(Math.random() * 30000);
  const child = spawn(CHROME, ['--headless=new', '--disable-gpu', '--no-sandbox', '--autoplay-policy=no-user-gesture-required',
    `--remote-debugging-port=${port}`, `--user-data-dir=${profile}`, 'about:blank'], { windowsHide: true, stdio: 'ignore' });
  let target;
  for (let attempt = 0; attempt < 80 && !target; attempt += 1) {
    try {
      const response = await fetch(`http://127.0.0.1:${port}/json/new?about:blank`, { method: 'PUT' });
      if (response.ok) target = await response.json();
    } catch { await sleep(100); }
  }
  if (!target) throw new Error('CHROME_DEBUG_ENDPOINT_UNAVAILABLE');
  const socket = new WebSocket(target.webSocketDebuggerUrl);
  const pending = new Map(), requests = [], exceptions = [], consoleErrors = [];
  let nextId = 0, delayArrival = null;
  socket.onmessage = (message) => {
    const event = JSON.parse(message.data);
    if (event.id && pending.has(event.id)) { pending.get(event.id)(event); pending.delete(event.id); }
    if (event.method === 'Network.requestWillBeSent') {
      const url = event.params?.request?.url ?? '';
      if (/heimdall|warp|\.mp4|\.webm|world-map-teleport|grind-target|farm-map-availability/i.test(url))
        requests.push({ url: new URL(url).pathname, at: Date.now() });
    }
    if (event.method === 'Fetch.requestPaused') {
      const id = event.params.requestId;
      const release = () => socket.send(JSON.stringify({ id: ++nextId, method: 'Fetch.continueRequest', params: { requestId: id } }));
      if (delayArrival) setTimeout(release, delayArrival); else release();
    }
    if (event.method === 'Runtime.exceptionThrown') exceptions.push(event.params?.exceptionDetails?.text ?? 'BROWSER_EXCEPTION');
    if (event.method === 'Runtime.consoleAPICalled' && event.params?.type === 'error')
      consoleErrors.push(String(event.params.args?.[0]?.value ?? 'console.error').slice(0, 200));
  };
  await new Promise((ok, failure) => { socket.onopen = ok; socket.onerror = failure; });
  const call = (method, params = {}) => new Promise((ok, failure) => {
    const id = ++nextId;
    const timer = setTimeout(() => { pending.delete(id); failure(new Error(`CDP_TIMEOUT:${method}`)); }, 15000);
    pending.set(id, (reply) => { clearTimeout(timer);
      if (reply.error) failure(new Error(`CDP_ERROR:${method}:${reply.error.message}`)); else ok(reply.result); });
    socket.send(JSON.stringify({ id, method, params }));
  });
  const evaluate = async (expression) => {
    const result = await call('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    if (result.exceptionDetails) throw new Error(`BROWSER_EVALUATE:${result.exceptionDetails.text}`);
    return result.result.value;
  };
  await call('Page.enable'); await call('Runtime.enable'); await call('Network.enable');
  if (viewport === 'mobile')
    await call('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 3, mobile: true });
  const [name, value] = String(cookie).split('=');
  if (!name || !value) throw new Error('SESSION_COOKIE_UNAVAILABLE');
  await call('Network.setCookie', { name, value, url: origin });
  await call('Page.navigate', { url: origin });
  return { evaluate, call, requests, exceptions, consoleErrors,
    async delayControllerReads(ms) {
      delayArrival = ms;
      if (ms > 0) await call('Fetch.enable', { patterns: [{ urlPattern: '*/api/state*' },
        { urlPattern: '*/controller*' }, { urlPattern: '*/api/farm-map-availability*' }] });
    },
    async screenshot(path) {
      const shot = await call('Page.captureScreenshot', { format: 'png' });
      await writeFile(path, Buffer.from(shot.data, 'base64'));
    },
    async close() {
      socket.close(); child.kill();
      const absolute = resolve(profile);
      if (!absolute.startsWith(resolve(tmpdir()) + sep)) throw new Error('PROFILE_CLEANUP_TARGET_INVALID');
      await rm(absolute, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
    } };
}

export async function until(fn, timeoutMs, intervalMs = 200) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const result = await fn();
    if (result) return result;
    await sleep(intervalMs);
  }
  throw new Error('BROWSER_STATE_TIMEOUT');
}

export const snapshotExpression = `(() => {
  const overlay=document.querySelector('#worldMapOverlay');
  const action=document.querySelector('#worldMapDetail .primary');
  const notice=document.querySelector('#worldMapNotice');
  const confirm=document.querySelector('#worldMapConfirm');
  const video=document.querySelector('#worldMapTravelVideo');
  const cinematic=document.querySelector('#worldMapTravelCinematic');
  return {overlayVisible:!!overlay&&!overlay.classList.contains('hidden'),
    travelState:overlay?.dataset.travelState??null, busy:overlay?.getAttribute('aria-busy')??null,
    buttonExists:!!action, disabled:action?.disabled??null, label:action?.textContent??null,
    buttonCooldownRemaining:action?.dataset.cooldownRemaining??null,
    info:document.querySelector('#worldMapDetail .world-map-teleport-info')?.textContent??null,
    noticeVisible:!!notice&&!notice.classList.contains('hidden'), notice:notice?.textContent??null,
    noticeCooldownRemaining:notice?.dataset.cooldownRemaining??null,
    confirmVisible:!!confirm&&!confirm.classList.contains('hidden'),
    confirmCost:document.querySelector('#worldMapConfirmCost')?.textContent??null,
    closeDisabled:document.querySelector('#closeWorldMap')?.disabled??null,
    cinematicVisible:!!cinematic&&!cinematic.classList.contains('hidden'),
    video:video?{src:video.currentSrc||video.getAttribute('src')||'',paused:video.paused,
      currentTime:video.currentTime,readyState:video.readyState,ended:video.ended}:null,
    mapPosition:document.querySelector('#mapPosition')?.textContent??null,
    arrivalToast:document.querySelector('#worldMapArrivalToast')?.textContent??null,
    at:Date.now()};
})()`;

function countdownValue(sample) {
  const text = sample.noticeVisible ? sample.notice : sample.label;
  return Number(String(text ?? '').match(/^(\d+) 秒後/)?.[1]);
}

export function assertCooldownProjection(samples, authority) {
  if (!samples.length) return { result: 'BLOCKED', reason: 'NO_UI_SAMPLES' };
  if (authority.buttonState !== 'WORLD_MAP_TELEPORT_COOLDOWN')
    return { result: 'NOT_RUN', reason: `AUTHORITY_${authority.buttonState}` };
  const remaining = samples.map(countdownValue);
  if (samples.some((row) => row.confirmVisible || (row.buttonExists && !row.disabled)) ||
      remaining.some((n) => !Number.isFinite(n) || n <= 0))
    return { result: 'FAIL', firstBrokenTransition: 'WEB_PROJECTION', reason: 'BUTTON_OR_VISIBLE_COUNTDOWN_MISSING' };
  if (Math.abs(remaining[0] - authority.cooldownRemaining) > 2)
    return { result: 'FAIL', firstBrokenTransition: 'WEB_PROJECTION', reason: 'AUTHORITY_COUNTDOWN_MISMATCH' };
  if (remaining.slice(1).some((n, i) => n >= remaining[i]))
    return { result: 'FAIL', firstBrokenTransition: 'WEB_PROJECTION', reason: 'COUNTDOWN_NOT_DECREASING' };
  return { result: 'PASS', remaining };
}

export function assertCooldownCompletion(sample, authority) {
  if (authority.buttonState !== 'AVAILABLE') return { result: 'NOT_RUN', reason: `AUTHORITY_${authority.buttonState}` };
  if ((sample.buttonExists && (sample.disabled || /^\d+ 秒後/.test(sample.label ?? ''))) ||
      (sample.noticeVisible && /^\d+ 秒後/.test(sample.notice ?? '')))
    return { result: 'FAIL', firstBrokenTransition: 'WEB_PROJECTION', reason: 'COUNTDOWN_NOT_CLEARED_AT_ZERO' };
  return { result: 'PASS' };
}

export function assertAnimationAutomation(samples, requests, finalAuthority, destination, stageHistory = []) {
  const stages = [...stageHistory, ...samples.map((item) => item.travelState)];
  const assetRequested = requests.some((request) => /heimdall|\.mp4|\.webm/i.test(request.url)) ||
    samples.some((item) => /heimdall|\.mp4|\.webm/i.test(item.video?.src ?? ''));
  const videoStarted = samples.some((item) => item.video && item.video.readyState >= 2 &&
    (!item.video.paused || item.video.ended) && item.video.currentTime > 0);
  const stateEntered = stages.includes('TELEPORT_CONFIRMED');
  const loadingHeld = samples.filter((item) => item.authorityMap !== destination.map &&
    ['TELEPORT_CONFIRMED', 'FINAL_TELEPORT', 'WAIT_FOR_ARRIVAL'].includes(item.travelState))
    .every((item) => item.busy === 'true' && item.closeDisabled === true);
  const neverUnlockedEarly = !samples.some((item) => item.authorityMap !== destination.map &&
    item.busy !== 'true' && stages.includes('TELEPORT_CONFIRMED') && item.travelState === 'ARRIVED');
  const last = samples.at(-1) ?? {};
  const completed = stages.includes('ARRIVED') && finalAuthority.map === destination.map &&
    last.busy !== 'true' && !last.overlayVisible &&
    ((last.mapPosition ?? '').includes(destination.name) || (last.arrivalToast ?? '').includes(destination.name));
  const result = stateEntered && assetRequested && videoStarted && loadingHeld && neverUnlockedEarly && completed
    ? 'PASS' : 'FAIL';
  return { result, firstBrokenTransition: result === 'FAIL' ? 'ANIMATION' : null, stateEntered, assetRequested,
    videoStarted, loadingHeld, neverUnlockedEarly, completed, stages: [...new Set(stages)] };
}

async function selectDestination(cdp, options) {
  const category = options.kind === 'town' ? 'towns' : null;
  const target = JSON.stringify(options.destination);
  return cdp.evaluate(`(async () => {
    const want=${JSON.stringify(category)}, id=${target};
    const tabs=[...document.querySelectorAll('#worldMapCategoryTabs [data-category]')];
    const order=want?[want]:['wild','caves'];
    for (const name of order) {
      const tab=tabs.find(t=>t.dataset.category===name); if(!tab) continue; tab.click();
      await new Promise(r=>setTimeout(r,100));
      const button=[...document.querySelectorAll('#worldMapRegionIndex .world-map-destination')].find(b=>b.dataset.mapId===id);
      if(button){button.click();return name;}
    }
    return null;
  })()`);
}

async function sampleFor(cdp, api, charId, count, gapMs) {
  const samples = [];
  for (let i = 0; i < count; i += 1) {
    if (i) await sleep(gapMs);
    samples.push(await cdp.evaluate(snapshotExpression));
  }
  return samples;
}

export async function runTeleportUi(options) {
  const identity = await loadIdentity(options.credentials);
  const api = new ScenarioApi({ ...options, charId: identity.charId, username: identity.username,
    supportSession: false }, 'teleport-ui');
  await assertTeleportIdentity(api, identity);
  const before = await readTeleportSnapshot(api, identity.charId);
  const rows = options.kind === 'town' ? before.availability?.towns : before.availability?.maps;
  const row = rows?.find((item) => item.map === options.destination);
  if (!row) throw new Error('DESTINATION_NOT_IN_WEB_LIST');
  const output = { destination: options.destination, kind: options.kind, viewport: options.viewport,
    identity: { charId: identity.charId, accountId: identity.accountId },
    authority: { buttonState: row.buttonState, cooldownRemaining: row.cooldownRemaining, cost: row.cost,
      minLevel: row.minLevel, availableAt: before.cooldownAvailableAt }, pre: { map: before.map, mode: before.mode },
    samples: [] };
  let cdp;
  try {
    cdp = await openCdp(options.origin, api.cookie, options.viewport);
    await until(() => cdp.evaluate("!!document.querySelector('#openWorldMap')"), 30000);
    await cdp.evaluate("document.querySelector('#openWorldMap').click();true");
    await until(() => cdp.evaluate("document.querySelector('#worldMapOverlay')?.dataset.travelState==='MAP_PORTAL_OPEN'"), 30000);
    await until(() => cdp.evaluate("document.querySelectorAll('#worldMapRegionIndex .world-map-destination').length>0"), 30000);
    output.selectedCategory = await selectDestination(cdp, options);
    if (!output.selectedCategory) throw new Error('DESTINATION_BUTTON_NOT_RENDERED');
    await sleep(400);
    output.samples.push(await cdp.evaluate(snapshotExpression));
    const first = output.samples[0];
    const available = row.buttonState === 'AVAILABLE';
    if (options.kind === 'town')
      output.projection = available === first.confirmVisible && (available || first.noticeVisible)
        ? { result: 'PASS' } : { result: 'FAIL', firstBrokenTransition: 'WEB_PROJECTION', reason: 'TOWN_CONFIRM_OR_NOTICE_MISMATCH' };
    else if (first.disabled !== !available)
      output.projection = { result: 'FAIL', firstBrokenTransition: 'WEB_PROJECTION', reason: 'BUTTON_STATE_MISMATCH' };
    else if (row.cost != null && !first.info?.includes(row.cost === 0 ? '免費' : `${row.cost} Zeny`))
      output.projection = { result: 'FAIL', firstBrokenTransition: 'WEB_PROJECTION', reason: 'ZENY_PRICE_TEXT_MISMATCH' };
    else if (row.buttonState === 'LEVEL_TOO_LOW' && !first.label?.includes(`Base Lv.${row.minLevel}`))
      output.projection = { result: 'FAIL', firstBrokenTransition: 'WEB_PROJECTION', reason: 'LEVEL_LOCK_TEXT_MISMATCH' };
    else output.projection = { result: 'PASS' };
    if (options.expectCooldown || row.buttonState === 'WORLD_MAP_TELEPORT_COOLDOWN') {
      output.samples.push(...await sampleFor(cdp, api, identity.charId, 3, 1100));
      output.cooldown = assertCooldownProjection(output.samples, row);
      const expiry = Math.max(0, before.cooldownAvailableAt * 1000 - Date.now()) + 3500;
      if (expiry <= options.durationMs) {
        await sleep(expiry);
        const after = await readTeleportSnapshot(api, identity.charId);
        const fresh = (options.kind === 'town' ? after.availability?.towns : after.availability?.maps)
          ?.find((item) => item.map === options.destination);
        output.cooldownFinalAuthority = { buttonState: fresh?.buttonState ?? 'MISSING' };
        output.cooldownCompletion = assertCooldownCompletion(await cdp.evaluate(snapshotExpression), fresh ?? {});
      }
    }
    if (options.execute) {
      if (row.buttonState !== 'AVAILABLE') throw new Error(`BUTTON_NOT_AVAILABLE:${row.buttonState}`);
      await cdp.evaluate(`(() => { const overlay=document.querySelector('#worldMapOverlay');
        window.__g8l89Stages=[overlay?.dataset.travelState];
        new MutationObserver(()=>window.__g8l89Stages.push(overlay.dataset.travelState))
          .observe(overlay,{attributes:true,attributeFilter:['data-travel-state']}); return true; })()`);
      if (options.kind === 'farm') {
        await cdp.evaluate("document.querySelector('#worldMapDetail .primary').click();true");
        await until(() => cdp.evaluate("!document.querySelector('#worldMapConfirm')?.classList.contains('hidden')"), 5000);
      }
      if (options.slowArrivalMs) await cdp.delayControllerReads(options.slowArrivalMs);
      await cdp.evaluate("document.querySelector('#worldMapConfirmSubmit').click();true");
      const deadline = Date.now() + options.durationMs;
      while (Date.now() < deadline) {
        const sample = await cdp.evaluate(snapshotExpression);
        sample.authorityMap = (await readTeleportSnapshot(api, identity.charId)).map;
        output.samples.push(sample);
        if (sample.travelState === 'ARRIVED' || (sample.travelState === 'IDLE' && !sample.overlayVisible)) break;
        await sleep(250);
      }
      if (options.slowArrivalMs) await cdp.delayControllerReads(0);
      await sleep(1500);
      output.samples.push(await cdp.evaluate(snapshotExpression));
      const finalAuthority = await readTeleportSnapshot(api, identity.charId);
      output.stageHistory = await cdp.evaluate('window.__g8l89Stages');
      output.animation = assertAnimationAutomation(output.samples, cdp.requests, finalAuthority,
        { map: options.destination, name: row.name ?? options.destination }, output.stageHistory);
      output.post = { map: finalAuthority.map, mode: finalAuthority.mode };
    }
    if (options.screenshot) await cdp.screenshot(resolve(options.screenshot));
    output.requests = cdp.requests;
    output.browserExceptions = cdp.exceptions;
    output.consoleErrors = cdp.consoleErrors;
    output.result = output.projection.result === 'PASS' &&
      (!output.cooldown || output.cooldown.result === 'PASS') &&
      (!output.cooldownCompletion || output.cooldownCompletion.result === 'PASS') &&
      (!options.execute || output.animation.result === 'PASS') && cdp.exceptions.length === 0 ? 'PASS' : 'FAIL';
    return output;
  } catch (error) {
    output.result = 'FAIL';
    output.error = error.message;
    if (cdp && options.screenshot) await cdp.screenshot(resolve(options.screenshot)).catch(() => {});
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
    console.log(JSON.stringify({ result: result.result, destination: result.destination, kind: result.kind,
      viewport: result.viewport, projection: result.projection, cooldown: result.cooldown,
      cooldownCompletion: result.cooldownCompletion, animation: result.animation, error: result.error,
      exceptions: result.browserExceptions?.length ?? null, json: options.json }));
    process.exitCode = result.result === 'PASS' ? 0 : 1;
  } catch (error) {
    console.error(JSON.stringify({ result: 'BLOCKED', reason: error.message }));
    process.exitCode = 2;
  }
}
