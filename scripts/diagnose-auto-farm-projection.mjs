#!/usr/bin/env node
// Read-only AUTO_FARM Player Web projection diagnosis (G8L-93).
// Compares authoritative map / target / mode / HP with the rendered page in a
// headless browser, checks combat-log time source and stale history, and keeps
// console, network and screenshot evidence. It never clicks a control.
import { mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { setTimeout as sleep } from 'node:timers/promises';
import { FarmApi } from './lib/player-scenario/farm/api.mjs';
import { normalizeFarmState } from './lib/player-scenario/farm/normalize.mjs';
import { canonicalMapName, diagnoseProjection, projectionSummary } from './lib/player-scenario/farm/projection.mjs';
import { openBrowser, DOM_FACTS } from './lib/player-scenario/farm/browser.mjs';
import { DEDICATED_CHARACTER } from './lib/player-scenario/farm/fixture.mjs';

const ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)));
const VIEWPORTS = Object.freeze({
  desktop: { width: 1366, height: 900, mobile: false },
  mobile: { width: 390, height: 844, mobile: true },
});

function parse(argv) {
  const options = { origin: process.env.RO_DEMO_ORIGIN ?? 'http://127.0.0.1:8788',
    credentials: DEDICATED_CHARACTER.credentialsPath, viewport: 'desktop', settleMs: 12_000,
    out: '.local/ro-stack/auto-farm-validation', timezone: 'Asia/Taipei', json: false };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === '--json') { options.json = true; continue; }
    const key = { '--origin': 'origin', '--credentials': 'credentials', '--viewport': 'viewport',
      '--settle-ms': 'settleMs', '--out': 'out', '--timezone': 'timezone' }[arg];
    if (!key || argv[index + 1] === undefined) throw new Error('INVALID_OPTION:' + arg);
    options[key] = argv[++index];
  }
  options.settleMs = Number(options.settleMs);
  if (!VIEWPORTS[options.viewport]) throw new Error('INVALID_VIEWPORT');
  return options;
}

async function authoritySnapshot(api) {
  const [state, controller] = await Promise.all([api.state(), api.controller()]);
  const normalized = normalizeFarmState(state.body ?? {}, controller.ok ? controller.body : null);
  return { ...normalized, maxSp: Number(state.body?.character?.maxSp ?? controller.body?.liveStatus?.maxSp ?? NaN) };
}

export async function diagnose(options) {
  const api = new FarmApi({ origin: options.origin, credentialsPath: resolve(ROOT, options.credentials) });
  const login = await api.login();
  if (!login.ok) return { result: 'BLOCKED', reason: 'LOGIN_FAILED_HTTP_' + login.status };
  const before = await authoritySnapshot(api);
  const browser = await openBrowser({ origin: options.origin, cookie: api.cookie, viewport: VIEWPORTS[options.viewport],
    timezone: options.timezone });
  const dir = resolve(ROOT, options.out, new Date().toISOString().replace(/[:.]/g, '-') + '-projection-' + options.viewport);
  mkdirSync(dir, { recursive: true });
  try {
    const loadedAt = Date.now();
    await browser.navigate(options.origin + '/');
    let first = null;
    for (let attempt = 0; attempt < 60; attempt += 1) {
      first = await browser.evaluate(DOM_FACTS).catch(() => null);
      if (first && first.mapPosition && !/等待角色位置/.test(first.mapPosition) && first.logRows) break;
      await sleep(500);
    }
    await sleep(Math.max(0, options.settleMs));
    const settled = await browser.evaluate(DOM_FACTS);
    const after = await authoritySnapshot(api);
    const names = Object.fromEntries([after.map, after.farmTarget, before.map, before.farmTarget].filter(Boolean)
      .map((map) => [map, canonicalMapName(map, ROOT) ?? map]));
    const checks = diagnoseProjection({
      authority: after,
      dom: { ...settled, expectedTimezone: options.timezone },
      names,
      history: { initialRows: first?.logRows?.length ?? 0,
        sessionStartedBeforeLoad: before.runtimeMode === 'AUTO_FARM' },
    });
    const summary = projectionSummary(checks);
    const failed = checks.some((entry) => entry.status === 'FAIL');
    const screenshot = await browser.screenshot(join(dir, 'page-' + options.viewport + '.png'));
    const artifact = {
      tool: 'AUTO_FARM_VALIDATION_SYSTEM_V1/projection',
      viewport: options.viewport,
      loadedAt: new Date(loadedAt).toISOString(),
      authority: { before: { map: before.map, farmTarget: before.farmTarget, runtimeMode: before.runtimeMode, modeSource: before.modeSource },
        after: { map: after.map, farmTarget: after.farmTarget, runtimeMode: after.runtimeMode, hp: after.hp, maxHp: after.maxHp } },
      names,
      dom: { first: first && { ...first, logRows: first.logRows?.slice(-10) }, settled: { ...settled, logRows: settled.logRows?.slice(-15) } },
      checks,
      summary,
      consoleErrors: browser.consoleErrors.slice(0, 20),
      networkFailures: browser.networkFailures.slice(0, 20),
      screenshot,
      result: failed || browser.consoleErrors.length ? 'FAIL' : 'PASS',
    };
    writeFileSync(join(dir, 'projection.json'), JSON.stringify(artifact, null, 2));
    artifact.artifact = join(dir, 'projection.json');
    return artifact;
  } finally {
    await browser.close();
  }
}

const invoked = process.argv[1] ? resolve(process.argv[1]) : null;
if (invoked && invoked === fileURLToPath(import.meta.url)) {
  const options = parse(process.argv.slice(2));
  diagnose(options).then((artifact) => {
    if (options.json) console.log(JSON.stringify(artifact, null, 2));
    else {
      console.log('RESULT = ' + artifact.result);
      for (const entry of artifact.checks ?? []) console.log(entry.status.padEnd(4) + ' ' + entry.layer + ':' + entry.id + ' expected=' +
        JSON.stringify(entry.expected) + ' actual=' + JSON.stringify(entry.actual) + (entry.note ? ' note=' + entry.note : ''));
      console.log('CONSOLE_ERRORS = ' + (artifact.consoleErrors?.length ?? 0) + ' NETWORK_FAILURES = ' + (artifact.networkFailures?.length ?? 0));
      console.log('ARTIFACT = ' + (artifact.artifact ?? ''));
    }
    process.exitCode = artifact.result === 'PASS' ? 0 : artifact.result === 'FAIL' ? 1 : 2;
  }).catch((error) => {
    console.error('RESULT = BLOCKED ' + (error?.message ?? String(error)));
    process.exitCode = 2;
  });
}
