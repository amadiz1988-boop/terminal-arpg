import { writeFile } from 'node:fs/promises';
import path from 'node:path';
import { launchChrome, BROWSER_PERFORMANCE_PROBE } from '../../../krm-test-player-browser.mjs';
import { testIdentity, LEASE_OWNER } from './account-pool.mjs';
import { percentiles } from './latency.mjs';

export const EXPERIENCE_VIEWPORTS = Object.freeze([
  { name: 'desktop', width: 1440, height: 1000, mobile: false },
  { name: 'mobile', width: 390, height: 844, mobile: true },
]);

export function browserLastGate({ protocol, latency, lease, now = Date.now() }) {
  if (!protocol?.results?.length) return 'HEADLESS_PROTOCOL_INCOMPLETE';
  const full = protocol?.result === 'PROTOCOL_PASS' && protocol.coverage?.result === 'COVERED';
  const priority = protocol?.priorityGate;
  const scoped = priority?.result === 'PRIORITY_COVERED' && priority.minimumSamples >= 20 &&
    priority.sourceDigest === protocol.sourceDigest && priority.scenarios?.length && !priority.gaps?.length &&
    priority.scenarios.every(s => s.result === 'PASS' && s.sampleCount >= 20 && s.sourceHash && protocol.results?.filter(r =>
      r.actionId === s.actionId && r.name === s.name && r.sourceHash === s.sourceHash && ['SOURCE_PROTOCOL_PASS', 'READONLY_PROTOCOL_PASS'].includes(r.result) &&
      r.assertions?.state > 0).length >= 20);
  if ((!full && !scoped) || protocol.results?.some(r => !['SOURCE_PROTOCOL_PASS', 'READONLY_PROTOCOL_PASS'].includes(r.result)))
    return 'HEADLESS_PROTOCOL_INCOMPLETE';
  if (!latency || latency.result !== 'MEASURED' || latency.warnings?.length || latency.actions?.some(a => a.failures.length))
    return 'HEADLESS_LATENCY_NOT_PASSED';
  if (!latency.actions?.length || latency.actions.some(a => !a.sampleCount || !Number.isFinite(a.segments?.total?.p95Ms)))
    return 'HEADLESS_LATENCY_NOT_MEASURED';
  if (latency.sourceDigest !== protocol.sourceDigest) return 'HEADLESS_LATENCY_NOT_MEASURED';
  if (scoped && (priority.scenarios.some(s =>
    !latency.actions.some(a => a.actionId === s.actionId && a.name === s.name && a.sampleCount >= 20))))
    return 'HEADLESS_LATENCY_NOT_MEASURED';
  if (!testIdentity(lease) || lease.owner !== LEASE_OWNER || lease.role !== 'TEST_PLAYER' || !lease.token || !Number.isSafeInteger(lease.expiresAt) || lease.expiresAt <= now)
    return 'C_TEST_PLAYER_LEASE_REQUIRED';
  return null;
}

function validateBrowserScenario(scenario) {
  if (!scenario || !Array.isArray(scenario.actions) || !scenario.actions.length || scenario.actions.length > 50)
    throw new Error('BROWSER_SCENARIO_REQUIRED');
  for (const action of scenario.actions) {
    if (!action.actionId || !action.name || typeof action.selector !== 'string' || !action.visibleCondition)
      throw new Error('BROWSER_ACTION_ASSERTION_REQUIRED');
  }
}

// Experience only: protocol/world correctness was already checked by A/B.
// Reuses the existing hidden Chrome/CDP transport, never launches rAthena.
/** @param {{protocol: any, latency: any, lease: any, scenario?: any, origin?: string, execute?: boolean,
 * chrome?: string, output?: string, cookie?: string|null, now?: () => number, sampleMs?: number,
 * launch?: (executable?: string, onEvent?: Function) => Promise<any>, beforeOperation?: Function|null,
 * verifyLease?: Function|null}} options */
export async function runBrowserLast({ protocol, latency, lease, scenario, origin,
  execute = false, chrome = 'C:/Program Files/Google/Chrome/Application/chrome.exe', output, cookie = null, now = Date.now, sampleMs = 5000,
  launch = launchChrome, beforeOperation = null, verifyLease = null } = {}) {
  const blocked = browserLastGate({ protocol, latency, lease, now: now() });
  if (blocked) {
    if (!blocked.startsWith('HEADLESS_LATENCY_')) return { result: 'BLOCKED', reason: blocked, browser: 'NOT_RUN' };
    const latencyDiagnostics = { thresholds: latency?.thresholds ?? null,
      actions: (latency?.actions ?? []).map(({ actionId, name, sampleCount, segments, requests }) => ({ actionId, name, sampleCount, segments,
        requests: (requests ?? []).map(({ index, segments }) => ({ index, segments })) })),
      warnings: latency?.warnings ?? [] };
    const message = `${blocked}: ${JSON.stringify(latencyDiagnostics)}`;
    console.error(message);
    return { result: 'BLOCKED', reasonCode: blocked, reason: message, browser: 'NOT_RUN', latencyDiagnostics };
  }
  validateBrowserScenario(scenario);
  const target = new URL(origin);
  if (!['http:', 'https:'].includes(target.protocol) || target.username || target.password)
    throw new Error('BROWSER_ORIGIN_INVALID');
  if (scenario.actions.some(a => !protocol.results.some(r => r.actionId === a.actionId &&
      ['SOURCE_PROTOCOL_PASS', 'READONLY_PROTOCOL_PASS'].includes(r.result))))
    return { result: 'BLOCKED', reason: 'BROWSER_ACTION_NOT_HEADLESS_VERIFIED', browser: 'NOT_RUN' };
  if (!execute) return { result: 'DRY_RUN', browser: 'NOT_RUN', viewports: EXPERIENCE_VIEWPORTS,
    actions: scenario.actions.map(({ actionId, name }) => ({ actionId, name })) };
  if (!verifyLease || !await verifyLease(lease))
    return { result: 'BLOCKED', reason: 'C_ACTIVE_TEST_PLAYER_LEASE_REQUIRED', browser: 'NOT_RUN' };
  if (!output) throw new Error('BROWSER_OUTPUT_REQUIRED');
  const destination = path.resolve(output);
  if (destination.toLowerCase().split(path.sep).includes('ghost-island-production')) throw new Error('NON_PRODUCTION_OUTPUT_REQUIRED');
  if (!Number.isSafeInteger(sampleMs) || sampleMs < 1000 || sampleMs > 60000) throw new Error('BROWSER_SAMPLE_BOUND');
  const views = [], consoleErrors = [], requestStarts = new Map(), apiTimings = [];
  let instance, cleanup, settlement;
  const onEvent = message => {
    const p = message.params ?? {};
    if (message.method === 'Runtime.exceptionThrown') consoleErrors.push(p.exceptionDetails?.text ?? 'exception');
    if (message.method === 'Runtime.consoleAPICalled' && p.type === 'error') consoleErrors.push('console.error');
    if (message.method === 'Network.requestWillBeSent') requestStarts.set(p.requestId, { at: p.timestamp, url: p.request?.url });
    if (message.method === 'Network.loadingFinished') {
      const start = requestStarts.get(p.requestId);
      if (start?.url && new URL(start.url).pathname.startsWith('/api/'))
        apiTimings.push((p.timestamp - start.at) * 1000);
      requestStarts.delete(p.requestId);
    }
  };
  try {
    instance = await launch(chrome, onEvent);
    const cdp = instance.cdp;
    await cdp.call('Page.enable'); await cdp.call('Runtime.enable'); await cdp.call('Network.enable');
    await cdp.call('Page.addScriptToEvaluateOnNewDocument', { source: BROWSER_PERFORMANCE_PROBE });
    if (cookie) {
      const first = cookie.split(';')[0], separator = first.indexOf('=');
      if (separator < 1) throw new Error('BROWSER_COOKIE_INVALID');
      await cdp.call('Network.setCookie', { name: first.slice(0, separator), value: first.slice(separator + 1), url: target.origin, path: '/' });
    }
    for (const viewport of EXPERIENCE_VIEWPORTS) {
      requestStarts.clear(); apiTimings.length = 0;
      if (!await verifyLease(lease)) throw new Error('C_ACTIVE_TEST_PLAYER_LEASE_REQUIRED');
      await cdp.call('Emulation.setDeviceMetricsOverride', { width: viewport.width, height: viewport.height,
        deviceScaleFactor: 1, mobile: viewport.mobile });
      if (beforeOperation) await beforeOperation('navigate', lease);
      await cdp.call('Page.navigate', { url: target.href });
      const readyDeadline = now() + 10000;
      let identity;
      do {
        identity = await cdp.evaluate('window.getServiceEntryIdentity?.() ?? null');
        if (Number(identity) === lease.charId) break;
        await cdp.evaluate('new Promise(resolve => setTimeout(resolve,50))');
      } while (now() < readyDeadline);
      if (Number(identity) !== lease.charId) throw new Error('C_LEASE_BROWSER_IDENTITY_MISMATCH');
      const interactions = [];
      for (const action of scenario.actions) {
        if (!await verifyLease(lease)) throw new Error('C_ACTIVE_TEST_PLAYER_LEASE_REQUIRED');
        if (beforeOperation) await beforeOperation(action, lease);
        if (action.mutatesWorld && !beforeOperation) throw new Error('PRODUCTION_OPERATION_AUDIT_REQUIRED');
        const selector = JSON.stringify(action.selector);
        if (await cdp.evaluate(`Boolean(${action.visibleCondition})`))
          throw new Error(`BROWSER_EXPECTATION_ALREADY_TRUE:${action.name}`);
        const started = await cdp.evaluate(`(()=>{const button=document.querySelector(${selector});
          if(!button||button.disabled)throw new Error('BUTTON_NOT_READY');const at=performance.now();button.click();return at;})()`);
        const deadline = now() + (action.timeoutMs ?? 5000); let seen = false;
        do {
          seen = Boolean(await cdp.evaluate(`Boolean(${action.visibleCondition})`));
          if (seen) break;
          await cdp.evaluate('new Promise(resolve => setTimeout(resolve,20))');
        } while (now() < deadline);
        const elapsed = await cdp.evaluate(`performance.now()-${Number(started)}`);
        if (!seen) throw new Error(`BUTTON_VISIBLE_UPDATE_TIMEOUT:${action.name}`);
        if (elapsed > (action.responseThresholdMs ?? 150)) throw new Error(`BUTTON_RESPONSE_TOO_SLOW:${action.name}:${elapsed}`);
        interactions.push({ name: action.name, actionId: action.actionId, visibleResponseMs: elapsed });
      }
      await cdp.evaluate(`new Promise(resolve=>setTimeout(resolve,${sampleMs}))`);
      const metrics = await cdp.evaluate(`(()=>{const n=performance.getEntriesByType('navigation')[0],p=window.__krmBrowserMeasure;
        return {loadMs:n?.loadEventEnd>0?n.loadEventEnd-n.startTime:null,longTasks:p?.tasks??[],fps:p?.fps??[],
          overflow:document.documentElement.scrollWidth>document.documentElement.clientWidth,
          identity:window.getServiceEntryIdentity?.()??null};})()`);
      if (metrics.identity !== lease.charId || metrics.overflow) throw new Error('BROWSER_IDENTITY_OR_VIEWPORT_FAILED');
      if (!await verifyLease(lease)) throw new Error('C_ACTIVE_TEST_PLAYER_LEASE_REQUIRED');
      if (metrics.loadMs == null || !metrics.fps?.length || !Array.isArray(metrics.longTasks)) throw new Error('BROWSER_PERFORMANCE_NOT_MEASURED');
      const minimumFps = Math.min(...metrics.fps);
      if (minimumFps < (scenario.minimumFps ?? 30)) throw new Error('BROWSER_FRAME_RATE_REGRESSION');
      if (metrics.longTasks.some(t => t.duration > (scenario.maximumLongTaskMs ?? 200))) throw new Error('BROWSER_LONG_TASK_REGRESSION');
      const screenshot = await cdp.call('Page.captureScreenshot', { format: 'png' });
      const screenshotPath = path.join(destination, `${viewport.name}.png`);
      await writeFile(screenshotPath, Buffer.from(screenshot.data, 'base64'));
      views.push({ viewport, interactions, metrics, minimumFps, droppedFrameEstimate: metrics.fps.reduce((n, fps) => n + Math.max(0, 60 - fps), 0),
        apiLatency: percentiles(apiTimings), screenshot: screenshotPath });
    }
    if (consoleErrors.length) throw new Error('BROWSER_CONSOLE_ERRORS');
  } catch (error) {
    return { result: 'FAIL', reason: error.message, views, consoleErrors, browser: 'EXECUTED', get cleanup() { return cleanup; }, get settlement() { return settlement; } };
  } finally {
    if (instance) {
      cleanup = await instance.cleanup();
      // Second bounded stage releases owned resources after a deadline miss; the first-stage result is not rewritten.
      settlement = await instance.settleCleanup?.();
    }
  }
  if (!cleanup?.browser || !cleanup?.listener || !cleanup?.profile_removed)
    return { result: 'FAIL', reason: 'BROWSER_CLEANUP_FAILED', views, cleanup, settlement };
  return { result: 'BROWSER_UI_PASS', views, consoleErrors, apiLatency: percentiles(apiTimings), cleanup,
    evidence: 'ACTUAL_BROWSER_EXPERIENCE; gameplay authority remains separate' };
}
