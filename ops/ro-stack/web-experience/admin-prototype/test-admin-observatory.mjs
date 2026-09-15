import { createServer } from "node:http";
import { spawn } from "node:child_process";
import { mkdtempSync, readFileSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve, extname } from "node:path";
import { WebSocket } from "ws";

const root = resolve("ops/ro-stack/web-experience/admin-prototype");
const screenshotRoot = resolve("ops/ro-stack/web-experience/admin-prototype/screenshots");
mkdirSync(screenshotRoot, { recursive: true });
const mime = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
};

function startStaticServer() {
  const server = createServer((request, response) => {
    const requestPath = decodeURIComponent((request.url || "/").split("?")[0]);
    if (requestPath === "/favicon.ico") {
      response.writeHead(204);
      response.end();
      return;
    }
    const relative = requestPath === "/" ? "index.html" : requestPath.replace(/^\/+/, "");
    const file = resolve(root, relative);
    if (!file.startsWith(root)) {
      response.writeHead(403);
      response.end();
      return;
    }
    try {
      const contents = readFileSync(file);
      response.writeHead(200, { "content-type": mime[extname(file)] || "application/octet-stream", "cache-control": "no-store" });
      response.end(contents);
    } catch {
      response.writeHead(404);
      response.end("not found");
    }
  });
  return new Promise((resolveServer) => {
    server.listen(0, "127.0.0.1", () => resolveServer(server));
  });
}

async function waitForDebugPort(port) {
  for (let attempt = 0; attempt < 50; attempt += 1) {
    try {
      if ((await fetch("http://127.0.0.1:" + port + "/json/version")).ok) return;
    } catch {}
    await new Promise((resolvePromise) => setTimeout(resolvePromise, 100));
  }
  throw new Error("Chrome debugging endpoint unavailable");
}

async function openPage(port) {
  return fetch("http://127.0.0.1:" + port + "/json/new?about:blank", { method: "PUT" }).then((response) => response.json());
}

async function createCdpClient(target) {
  const socket = new WebSocket(target.webSocketDebuggerUrl);
  let commandId = 0;
  const pending = new Map();
  const errors = [];
  socket.on("message", (raw) => {
    const message = JSON.parse(raw.toString());
    if (message.id && pending.has(message.id)) {
      pending.get(message.id)(message);
      pending.delete(message.id);
    }
    if (message.method === "Runtime.exceptionThrown")
      errors.push(message.params?.exceptionDetails?.text || "runtime exception");
    if (message.method === "Log.entryAdded" && message.params?.entry?.level === "error")
      errors.push(message.params.entry.text);
  });
  await new Promise((resolvePromise, reject) => {
    socket.once("open", resolvePromise);
    socket.once("error", reject);
  });
  const call = (method, params = {}) =>
    new Promise((resolvePromise) => {
      const id = ++commandId;
      pending.set(id, resolvePromise);
      socket.send(JSON.stringify({ id, method, params }));
    });
  const evaluate = async (expression) =>
    (await call("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true })).result?.result?.value;
  return { socket, call, evaluate, errors };
}

async function waitForReady(evaluate) {
  for (let attempt = 0; attempt < 50; attempt += 1) {
    if ((await evaluate("document.querySelector('#actionBody')?.children.length >= 8")) === true) return;
    await new Promise((resolvePromise) => setTimeout(resolvePromise, 100));
  }
  throw new Error("prototype did not become ready");
}

async function capture(call, file) {
  const screenshot = await call("Page.captureScreenshot", { format: "png", captureBeyondViewport: false });
  writeFileSync(file, Buffer.from(screenshot.result.data, "base64"));
}

function pngDimensions(file) {
  const bytes = readFileSync(file);
  return [bytes.readUInt32BE(16), bytes.readUInt32BE(20)];
}

async function main() {
  const server = await startStaticServer();
  const address = server.address();
  const port = 19781;
  const profile = mkdtempSync(join(tmpdir(), "web-experience-admin-"));
  const chrome = spawn("C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe", [
    "--headless=new",
    "--disable-gpu",
    "--no-sandbox",
    "--hide-scrollbars",
    "--remote-debugging-port=" + port,
    "--user-data-dir=" + profile,
    "about:blank",
  ], { windowsHide: true });
  try {
    await waitForDebugPort(port);
    const target = await openPage(port);
    const cdp = await createCdpClient(target);
    await cdp.call("Runtime.enable");
    await cdp.call("Log.enable");
    await cdp.call("Page.enable");

    await cdp.call("Emulation.setDeviceMetricsOverride", {
      width: 1440,
      height: 900,
      deviceScaleFactor: 1,
      mobile: false,
    });
    await cdp.call("Page.navigate", { url: "http://127.0.0.1:" + address.port + "/" });
    await waitForReady(cdp.evaluate);
    const desktop = await cdp.evaluate(`(() => {
      const rows = [...document.querySelectorAll('#actionBody tr')];
      const statuses = rows.map((row) => row.querySelector('.status-pill')?.textContent.trim());
      const before = document.querySelector('#actionBody tr[data-row-action="minimap_marker_update"]');
      const categoryCount = document.querySelectorAll('.category-card').length;
      const retentionCount = document.querySelectorAll('.retention-card').length;
      const width = document.documentElement.scrollWidth;
      const priorityIds = ['overallHealthPanel', 'topProblemsPanel', 'categoryPanel', 'freshnessPanel', 'deploymentPanel'];
      const priorityIndex = priorityIds.map((id) => [...document.querySelectorAll('main > section, main > aside')].findIndex((node) => node.id === id));
      const priorityBottoms = priorityIds.map((id) => Math.round(document.getElementById(id)?.getBoundingClientRect().bottom || -1));
      const priorityRects = priorityIds.map((id) => { const rect = document.getElementById(id)?.getBoundingClientRect(); return rect ? { top: Math.round(rect.top), height: Math.round(rect.height) } : null; });
      const requiredFirstScreen = priorityIds.slice(0, 4).every((id) => document.getElementById(id)?.getBoundingClientRect().bottom <= innerHeight);
      const deploymentVisible = document.getElementById('deploymentPanel')?.getBoundingClientRect().top <= innerHeight;
      const retentionBelowFirstScreen = document.getElementById('retentionPanel')?.getBoundingClientRect().top >= innerHeight;
      return {
        viewport: [innerWidth, innerHeight],
        documentWidth: width,
        horizontalOverflow: width - innerWidth,
        rowCount: rows.length,
        categoryCount,
        retentionCount,
        redFirst: statuses[0] === 'RED',
        rowsAreStatusSorted: statuses.every((value, index) => !index || ({RED:1,YELLOW:2,GREEN:3,GRAY:4}[value] || 4) >= ({RED:1,YELLOW:2,GREEN:3,GRAY:4}[statuses[index - 1]] || 4)),
        painScoreSorted: (() => {
          const values = rows.map((row) => Number((row.querySelector('[data-label="Pain"]')?.textContent || '').trim()) || -1);
          return values.every((value, index) => !index || statuses[index] !== statuses[index - 1] || value <= values[index - 1]);
        })(),
        minimapPresent: Boolean(before),
        topProblemCount: document.querySelectorAll('#topProblems li').length,
        topProblemHints: document.querySelectorAll('#topProblems .problem-hint').length,
        freshnessEmptyCount: [...document.querySelectorAll('#freshnessGrid .freshness-card')].filter((card) => card.textContent.includes('尚無資料')).length,
        deploymentBadge: document.querySelector('#deploymentBadge')?.textContent.includes('惡化'),
        priorityIndex,
        priorityBottoms,
        priorityRects,
        firstScreen: requiredFirstScreen && deploymentVisible,
        requiredFirstScreen,
        deploymentVisible,
        retentionBelowFirstScreen,
      };
    })()`);
    await capture(cdp.call, join(screenshotRoot, "admin-observatory-desktop-1440x900.png"));
    await cdp.evaluate("document.querySelector('#actionBody tr[data-row-action=\"minimap_marker_update\"]')?.click()");
    const detail = await cdp.evaluate(`(() => ({
      title: document.querySelector('#detailTitle')?.textContent.trim(),
      status: document.querySelector('#detailStatus')?.textContent.trim(),
      hasFreshness: document.querySelector('#detailBody')?.textContent.includes('狀態新鮮度'),
      hasHint: document.querySelector('#detailBody')?.textContent.includes('STALE_PROJECTION'),
      hasDeployment: document.querySelector('#detailBody')?.textContent.includes('mock-deployment-2026-09-15'),
      hasStageBreakdown: document.querySelector('#detailBody')?.textContent.includes('階段拆解')
    }))()`);
    await cdp.evaluate("document.querySelector('#sortSelect').value='p95'; document.querySelector('#sortSelect').dispatchEvent(new Event('change',{bubbles:true}))");
    const p95Sort = await cdp.evaluate(`(() => {
      const rows = [...document.querySelectorAll('#actionBody tr')];
      const values = rows.map((row) => Number((row.querySelector('[data-label="p95"]')?.textContent || '').replace('ms','').trim()) || -1);
      const statuses = rows.map((row) => row.querySelector('.status-pill')?.textContent.trim());
      return statuses.every((value, index) => !index || ({RED:1,YELLOW:2,GREEN:3,GRAY:4}[value] || 4) >= ({RED:1,YELLOW:2,GREEN:3,GRAY:4}[statuses[index - 1]] || 4)) && values.slice(0, 3).every((value, index, list) => index === 0 || value <= list[index - 1]);
    })()`);
    await cdp.evaluate("document.querySelector('#dependencySelect').value='OPENKORE_FREE'; document.querySelector('#dependencySelect').dispatchEvent(new Event('change',{bubbles:true}))");
    const dependencyFilter = await cdp.evaluate(`(() => [...document.querySelectorAll('#actionBody tr')].every((row) => row.querySelector('[data-label="Dependency"]')?.textContent.trim() === 'OPENKORE_FREE'))()`);
    await capture(cdp.call, join(screenshotRoot, "admin-observatory-desktop-1440x900-detail.png"));

    await cdp.call("Emulation.setDeviceMetricsOverride", {
      width: 390,
      height: 844,
      deviceScaleFactor: 1,
      mobile: true,
    });
    await cdp.call("Page.reload", { ignoreCache: true });
    await waitForReady(cdp.evaluate);
    await cdp.evaluate("window.scrollTo(0, 0)");
    const mobile = await cdp.evaluate(`(() => {
      const rows = [...document.querySelectorAll('#actionBody tr')];
      const first = rows[0]?.querySelector('.status-pill')?.textContent.trim();
      return {
        requestedViewport: [390, 844],
        layoutViewport: [innerWidth, innerHeight],
        documentWidth: document.documentElement.scrollWidth,
        horizontalOverflow: document.documentElement.scrollWidth - innerWidth,
        categoryCount: document.querySelectorAll('.category-card').length,
        retentionCount: document.querySelectorAll('.retention-card').length,
        redFirst: first === 'RED',
        mobileCards: getComputedStyle(document.querySelector('#actionBody tr')).display === 'block',
        detailWidth: document.querySelector('#detailPanel')?.getBoundingClientRect().width
      };
    })()`);
    const mobileScreenshot = join(screenshotRoot, "admin-observatory-mobile-390x844.png");
    await capture(cdp.call, mobileScreenshot);
    mobile.screenshotViewport = pngDimensions(mobileScreenshot);
    const output = {
      overview: desktop,
      detail,
      categoryGrouping: desktop.categoryCount === 7,
      redFirstSort: desktop.redFirst && desktop.rowsAreStatusSorted,
      painScoreSort: desktop.painScoreSorted,
      p95Sort,
      freshnessView: detail.hasFreshness,
      openKoreFilter: dependencyFilter,
      deploymentOverlay: detail.hasDeployment,
      mobile,
      browserErrors: cdp.errors,
      screenshots: [
        "ops/ro-stack/web-experience/admin-prototype/screenshots/admin-observatory-desktop-1440x900.png",
        "ops/ro-stack/web-experience/admin-prototype/screenshots/admin-observatory-desktop-1440x900-detail.png",
        "ops/ro-stack/web-experience/admin-prototype/screenshots/admin-observatory-mobile-390x844.png",
      ],
    };
    assert(output.overview.horizontalOverflow === 0, "desktop horizontal overflow");
    assert(output.overview.categoryCount === 7, "category grouping");
    assert(output.overview.retentionCount === 3, "retention policy cards");
    assert(output.overview.topProblemHints === 5, "top problem hints");
    assert(output.overview.freshnessEmptyCount === 6, "freshness empty state");
    assert(output.overview.deploymentBadge, "deployment regression indicator");
    assert(output.overview.priorityIndex.every((value, index) => value >= 0 && (!index || value > output.overview.priorityIndex[index - 1])), "priority order");
    assert(output.overview.firstScreen, "desktop first-screen priority panels");
    assert(output.overview.retentionBelowFirstScreen, "retention moved below first screen");
    assert(output.overview.redFirst, "desktop red first");
    assert(output.overview.painScoreSorted, "pain score sort");
    assert(output.p95Sort, "p95 sort");
    assert(output.detail.title === "小地圖角色標記更新", "detail action");
    assert(output.detail.status === "RED", "detail status");
    assert(output.detail.hasFreshness, "detail freshness");
    assert(output.detail.hasHint, "detail root cause hint");
    assert(output.detail.hasDeployment, "detail deployment marker");
    assert(output.detail.hasStageBreakdown, "detail stage breakdown");
    assert(output.mobile.horizontalOverflow === 0, "mobile horizontal overflow");
    assert(output.mobile.screenshotViewport[0] === 390 && output.mobile.screenshotViewport[1] === 844, "mobile screenshot viewport");
    assert(output.mobile.redFirst, "mobile red first");
    assert(output.browserErrors.length === 0, "browser errors: " + output.browserErrors.join("; "));
    console.log(JSON.stringify(output, null, 2));
  } finally {
    chrome.kill();
    server.close();
  }
}

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

main().catch((error) => {
  console.error("ADMIN_OBSERVATORY_TEST_FAIL", error.stack || error.message);
  process.exitCode = 1;
});
