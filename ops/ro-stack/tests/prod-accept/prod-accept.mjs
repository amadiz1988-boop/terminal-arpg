import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';
import { performance } from 'node:perf_hooks';
import { createHash } from 'node:crypto';
import { loadScenario } from './scenario.mjs';
import { loadSecrets, redactor, verifyTestCharacter } from './secrets.mjs';
import { latencyInitScript, runLatencyProbe } from './latency-probe.mjs';

const taiwanTime = () => new Date(Date.now() + 8 * 3600000).toISOString().replace('Z', '+08:00');
const locate = (page, target) => {
  let result = target.selector ? page.locator(target.selector) : page.getByText(target.text, { exact: true });
  if (target.hasText) result = result.filter({ hasText: target.hasText });
  return result.first();
};
const gitHead = cwd => {
  try { return execFileSync('git', ['rev-parse', 'HEAD'], { cwd, encoding: 'utf8', windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] }).trim(); }
  catch { return null; }
};

export function freshOutput(out) {
  const output = path.resolve(out);
  if (fs.existsSync(output)) throw Error('OUTPUT_MUST_BE_NEW');
  const parent = fs.realpathSync(path.dirname(output));
  try {
    execFileSync('git', ['rev-parse', '--show-toplevel'], { cwd: parent, windowsHide: true, stdio: 'ignore' });
  } catch { fs.mkdirSync(output); return output; }
  throw Error('OUTPUT_MUST_BE_OUTSIDE_GIT');
}

function writeReports(out, report, redact) {
  report.updatedAt = taiwanTime();
  report.finishedAt = report.running ? null : report.updatedAt;
  report.status = report.steps.some(s => s.status === 'FAIL') ? 'FAIL' : report.running ? 'RUNNING' : 'PASS';
  const safe = JSON.parse(JSON.stringify(report, (_key, value) => typeof value === 'string' ? redact(value) : value));
  fs.writeFileSync(path.join(out, 'report.json'), JSON.stringify(safe, null, 2) + '\n');
  const cell = value => String(value ?? '').replaceAll('|', '\\|').replace(/\r?\n/g, '<br>');
  const lines = [`# ${safe.scenario ?? 'Production acceptance'}`, '', `狀態：${safe.status}；時間：${safe.startedAt} 至 ${safe.finishedAt}`,
    '', '證據範圍：正式 Player 登入與操作流程。Native 交易、部署正確性與候選版本上線狀態未由本工具證明。',
    '', '| 視窗 | 步驟 | 結果 | 秒 | 錯誤 | console.error / pageerror | 截圖 |', '| --- | --- | --- | ---: | --- | --- | --- |'];
  for (const s of safe.steps) lines.push(`| ${cell(s.viewport)} | ${cell(s.id)} | ${s.status} | ${s.seconds} | ${cell(s.error)} | ${cell(s.consoleErrors.map(e => `${e.type}: ${e.message}`).join('\n'))} | ${s.screenshots.map(p => `[PNG](${p})`).join(', ')} |`);
  const probes = safe.steps.filter(s => s.latency);
  if (probes.length) {
    lines.push('', '## Latency (state change -> screen update, ms)', '', 'frame = first task after the next requestAnimationFrame (frame committed; approximates paint, not a GPU present timestamp).', '', '| viewport | step | stream | samples | changed | state->frame p50/p95/max | server->recv p50/p95 | recv->DOM p50/p95 | DOM->frame p50/p95 |', '| --- | --- | --- | ---: | ---: | --- | --- | --- | --- |');
    for (const s of probes) { const l = s.latency, f = x => `${x.p50Ms}/${x.p95Ms}`;
      lines.push(`| ${cell(s.viewport)} | ${cell(s.id)} | ${l.stream} | ${l.completed} | ${l.screenChanged} | ${l.stateChangeToScreen.p50Ms}/${l.stateChangeToScreen.p95Ms}/${l.stateChangeToScreen.maxMs} | ${f(l.serverToReceive)} | ${f(l.receiveToDom)} | ${f(l.domToPaint)} |`); }
  }
  lines.push('', '## 實際記錄', '', '```json', JSON.stringify(safe.viewports, null, 2), '```', '');
  fs.writeFileSync(path.join(out, 'REPORT.md'), lines.join('\n'));
}

// No tracing, video, HAR, request bodies, cookies, or storage-state files are saved.
function screenshotPolicy(page, credentials) {
  const masks = [page.locator('input, textarea, [contenteditable]')];
  for (const value of [credentials.username, credentials.password]) masks.push(page.getByText(value, { exact: false }));
  return { mask: masks, maskColor: '#202020', fullPage: false, scale: 'css', animations: 'disabled', timeout: 15000 };
}

async function checkpoint(page, out, name, policy, row, target) {
  if (target) await locate(page, target).scrollIntoViewIfNeeded();
  const relative = `${row.viewport}-${name}.png`;
  await page.screenshot({ ...policy, path: path.join(out, relative) });
  row.screenshots.push(relative);
}

async function sessionIdentity(page, identity) {
  const response = await page.request.get('https://play.g8land.com/api/session?view=entry', { timeout: 15000 });
  if (!response.ok()) throw Error('SESSION_IDENTITY_HTTP_FAILED');
  const { account } = await response.json();
  if (Number(account?.characterId) !== identity.characterId || Number(account?.accountId) !== identity.accountId)
    throw Error('SESSION_CHARACTER_MISMATCH');
}

export async function executeStep(page, step, context) {
  const timeout = step.timeout ?? 15000;
  page.setDefaultTimeout(timeout);
  const target = step.target ? locate(page, step.target) : null;
  if (step.wait) await locate(page, step.wait.target).waitFor({ state: step.wait.state ?? 'visible', timeout });
  switch (step.action) {
    case 'goto': await page.goto(new URL(step.url, context.baseUrl).href, { waitUntil: 'domcontentloaded', timeout }); break;
    case 'fill-secret':
      if (!context.policy) throw Error('SCREENSHOT_POLICY_REQUIRED');
      await target.fill(context.credentials[step.secret]); break;
    case 'click':
      if (step.target.selector === '#selectEnter') await sessionIdentity(page, context.identity);
      await target.click(); break;
    case 'press': await target.press(step.key); break;
    case 'wait_for': await target.waitFor({ state: step.state ?? 'visible', timeout }); break;
    case 'navigate_tab':
      if (!(await target.isVisible())) await locate(page, step.more).click();
      await target.click(); break;
    case 'assert_text':
      {
        const start = performance.now();
        for (;;) {
          const actual = (await target.innerText()).trim();
          if (step.contains === true ? actual.includes(step.expected) : actual === step.expected) break;
          if (performance.now() - start >= timeout) throw Error('TEXT_MISMATCH');
          await page.waitForTimeout(50);
        }
      }
      break;
    case 'assert_attr': {
      const start = performance.now();
      while (await target.getAttribute(step.attr) !== step.expected) {
        if (performance.now() - start >= timeout) throw Error(`ATTRIBUTE_MISMATCH:${step.attr}`);
        await page.waitForTimeout(50);
      }
      break;
    }
    case 'assert_number': {
      const start = performance.now();
      for (;;) {
        const raw = step.attr ? await target.getAttribute(step.attr) : await target.innerText();
        const normalized = raw?.trim() ?? '';
        const actual = /^-?(?:\d+|\d{1,3}([, \u00a0\u202f\u3000])\d{3}(?:\1\d{3})*)(?:\.\d+)?$/.test(normalized)
          ? Number(normalized.replace(/[, \u00a0\u202f\u3000]/g, '')) : NaN;
        const pass = Number.isFinite(actual) && (step.compare === 'gte' ? actual >= step.expected : step.compare === 'lte' ? actual <= step.expected : actual === step.expected);
        if (pass) { context.row.actual = actual; break; }
        if (performance.now() - start >= timeout) throw Error('NUMBER_MISMATCH');
        await page.waitForTimeout(50);
      }
      break;
    }
    case 'eval_assert': {
      // Scenarios are reviewed executable test code, not untrusted uploads.
      // Compile on the Node side; poll through DevTools evaluation, without page-side eval.
      const predicate = new Function('identity', `return (${step.expression}) === true`);
      const start = performance.now();
      while (await page.evaluate(predicate, context.identity) !== true) {
        if (performance.now() - start >= timeout) throw Error('EVAL_ASSERT_FALSE');
        await page.waitForTimeout(50);
      }
      break;
    }
    case 'latency_probe':
      try { context.row.latency = await runLatencyProbe(page, step, timeout); }
      catch (error) { if (error.latency) context.row.latency = error.latency; throw error; }
      break;
    case 'screenshot': await checkpoint(page, context.out, step.name, context.policy, context.row, step.target); break;
    default: throw Error('UNSUPPORTED_ACTION');
  }
}

export async function run({ scenarioFile, out }) {
  const output = freshOutput(out);
  const toolRoot = path.dirname(fileURLToPath(import.meta.url));
  const sha256 = value => createHash('sha256').update(value).digest('hex');
  const report = { version: 1, running: true, startedAt: taiwanTime(), evidence: 'NOT_RUN', nativeTransactions: 'NOT_PROVEN',
    toolHashes: Object.fromEntries(['prod-accept.mjs', 'scenario.mjs', 'secrets.mjs', 'latency-probe.mjs', 'package-lock.json'].map(f => [f, sha256(fs.readFileSync(path.join(toolRoot, f)))])),
    sourceHead: gitHead(path.dirname(fileURLToPath(import.meta.url))), steps: [], viewports: [] };
  let redact = value => String(value ?? ''), browser, credentials, current;
  const row = (viewport, id, action) => {
    const item = { viewport, id, action, status: 'PASS', seconds: '0.000', error: null, consoleErrors: [], screenshots: [] };
    report.steps.push(item); return item;
  };
  try {
    current = row('all', '0-admission', 'SELECT');
    const started = performance.now();
    let scenario;
    try {
      scenario = loadScenario(scenarioFile); report.scenario = scenario.name;
      report.scenarioSha256 = sha256(JSON.stringify(scenario));
      credentials = loadSecrets(); redact = redactor(credentials.sensitive);
      report.identity = await verifyTestCharacter(credentials);
      credentials.charId = report.identity.characterId;
      report.admission = { account: 'ro_backup', sql: 'SELECT only; parameterized login/char/web_account_flags join', is_test: 1 };
    } finally { current.seconds = ((performance.now() - started) / 1000).toFixed(3); }
    const { chromium } = await import('playwright');
    browser = await chromium.launch({ headless: true });
    for (const viewport of scenario.viewports) {
      let context, page, policy;
      try {
        current = row(viewport.name, '0-viewport-admission', 'SELECT');
        const gateStart = performance.now();
        try { report.identity = await verifyTestCharacter(credentials); }
        finally { current.seconds = ((performance.now() - gateStart) / 1000).toFixed(3); }
        context = await browser.newContext({ viewport: { width: viewport.width, height: viewport.height },
          isMobile: viewport.is_mobile, hasTouch: viewport.has_touch, deviceScaleFactor: viewport.device_scale_factor,
          serviceWorkers: 'block' });
        // Explicitly keep this entry out of Admin/deployment/KRM/lease surfaces.
        await context.route('**/*', async route => {
          const url = new URL(route.request().url());
          if (/\/(?:admin|krm|deploy(?:ment)?|leases?)(?:\/|$)/i.test(url.pathname)) return route.abort('blockedbyclient');
          return route.continue();
        });
        context.on('page', p => {
          p.on('console', msg => { if (msg.type() === 'error') current.consoleErrors.push({ type: 'console.error', message: redact(msg.text()) }); });
          p.on('pageerror', error => current.consoleErrors.push({ type: 'pageerror', message: redact(error.message) }));
        });
        await context.addInitScript(latencyInitScript);
        page = await context.newPage();
        policy = screenshotPolicy(page, credentials);
        for (const step of scenario.steps) {
          current = row(viewport.name, step.id, step.action);
          const stepStart = performance.now();
          try {
            await executeStep(page, step, { baseUrl: scenario.baseUrl, identity: report.identity, credentials, policy, out: output, row: current });
            if (step.action === 'goto') report.evidence = 'REAL_PLAYER_PATH';
          }
          catch (error) {
            current.status = 'FAIL'; current.error = redact(error.message);
            try { await checkpoint(page, output, `FAIL-${step.id}`, policy, current); }
            catch (shotError) { current.screenshotError = redact(shotError.message); }
          } finally {
            current.seconds = ((performance.now() - stepStart) / 1000).toFixed(3);
            writeReports(output, report, redact);
          }
          if (current.status === 'FAIL') break;
        }
        const state = await page.evaluate(() => ({ uiTheme: document.documentElement.dataset.uiTheme ?? null,
          uiThemeVariant: document.documentElement.dataset.uiThemeVariant ?? null,
          innerWidth, innerHeight, devicePixelRatio, screenWidth: screen.width }));
        report.viewports.push({ ...viewport, ...state });
      } catch (error) {
        current.status = 'FAIL'; current.error = redact(error.message);
        if (page && policy) {
          try { await checkpoint(page, output, `FAIL-${current.id}`, policy, current); }
          catch (shotError) { current.screenshotError = redact(shotError.message); }
        }
        // A failed SELECT is step 0 and aborts the whole run, including later viewports.
        if (current.action === 'SELECT') throw error;
      } finally { if (context) await context.close(); }
    }
  } catch (error) {
    current ??= row('all', '0-setup', 'setup');
    if (current.status !== 'FAIL') { current.status = 'FAIL'; current.error = redact(error.message); }
  } finally {
    if (browser) { try { await browser.close(); } catch { report.steps.push({ viewport: 'all', id: 'browser-close', action: 'cleanup', status: 'FAIL', seconds: '0.000', error: 'BROWSER_CLOSE_FAILED', consoleErrors: [], screenshots: [] }); } }
    report.running = false;
    writeReports(output, report, redact);
    for (const key of Object.keys(process.env).filter(k => k.startsWith('RO_ACCEPT_'))) delete process.env[key];
  }
  return report.status === 'PASS' ? 0 : 1;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const args = process.argv.slice(2);
    if (args.length !== 4 || args[0] !== '--scenario' || args[2] !== '--out') throw Error('Usage: node prod-accept.mjs --scenario <file.json> --out <NEW-non-Git-dir>');
    process.exitCode = await run({ scenarioFile: args[1], out: args[3] });
    console.log(`PROD_ACCEPT_${process.exitCode ? 'FAIL' : 'PASS'}; report.json + REPORT.md written`);
  } catch (error) { console.error(String(error.message).split('\n')[0]); process.exitCode = 1; }
}
