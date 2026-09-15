const state = {
  data: null,
  retention: null,
  sortKey: "painScore",
  status: "ALL",
  dependency: "ALL",
  selectedActionId: null,
  source: "synthetic",
};

const statusOrder = { RED: 1, YELLOW: 2, GREEN: 3, GRAY: 4 };
const categoryLabels = {
  CHARACTER: "角色",
  AUTOMATION: "自動化",
  MAP: "地圖",
  QUEST: "任務",
  INVENTORY: "道具欄",
  SYSTEM: "系統",
  COMBAT: "戰鬥",
  UNKNOWN: "未知",
};
const actionMeta = {
  automation_start: {
    immediacyClass: "INTERACTIVE",
    authoritySource: "FILE_BASED · OPENKORE_BRIDGE",
    isPlayerBlocking: true,
  },
  minimap_marker_update: {
    immediacyClass: "IMMEDIATE",
    authoritySource: "RATHENA_NATIVE · OPENKORE_BRIDGE · SSE",
    isPlayerBlocking: false,
  },
  quest_open: {
    immediacyClass: "NAVIGATION",
    authoritySource: "DATABASE · CACHE · FILE_BASED",
    isPlayerBlocking: false,
  },
  inventory_open: {
    immediacyClass: "NAVIGATION",
    authoritySource: "OPENKORE_BRIDGE · CACHE",
    isPlayerBlocking: false,
  },
  stat_allocate: {
    immediacyClass: "INTERACTIVE",
    authoritySource: "RATHENA_NATIVE · OPENKORE_BRIDGE",
    isPlayerBlocking: false,
  },
  minimap_marker_update_after: {
    immediacyClass: "IMMEDIATE",
    authoritySource: "RATHENA_NATIVE · SSE",
    isPlayerBlocking: false,
  },
  enter_game: {
    immediacyClass: "NAVIGATION",
    authoritySource: "DATABASE · CACHE · OPENKORE_BRIDGE",
    isPlayerBlocking: true,
  },
};

function escapeHtml(value) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function displayNumber(value, suffix = "") {
  return value === null || value === undefined ? "UNKNOWN" : String(value) + suffix;
}

function displayPercent(value) {
  return value === null || value === undefined
    ? "UNKNOWN"
    : (Number(value) * 100).toFixed(1) + "%";
}

function displayDuration(value) {
  if (value === null || value === undefined || !Number.isFinite(Number(value))) return "尚無資料";
  const numeric = Number(value);
  return numeric >= 1000 ? (numeric / 1000).toFixed(2) + " 秒" : Math.round(numeric) + " ms";
}

function categoryLabel(value) {
  return categoryLabels[value] || value || "未知";
}

function displayTrend(trend) {
  const labels = { IMPROVING: "改善", STABLE: "穩定", REGRESSING: "惡化", UNKNOWN: "UNKNOWN" };
  return labels[trend] || "UNKNOWN";
}

function displayHint(hint) {
  return typeof hint === "string" ? hint : hint?.hint || "尚無資料";
}

function dependencyLabel(value) {
  if (value === true || value === "mixed") return "OPENKORE_DEPENDENT";
  if (value === false) return "OPENKORE_FREE";
  return "UNKNOWN";
}

function sortActions(actions) {
  return [...actions].sort((left, right) => {
    const statusDelta = (statusOrder[left.status] || 4) - (statusOrder[right.status] || 4);
    if (statusDelta) return statusDelta;
    const key = state.sortKey;
    const leftValue = key === "painScore" ? left.painScore : left.metrics?.[key];
    const rightValue = key === "painScore" ? right.painScore : right.metrics?.[key];
    const numericDelta = (rightValue ?? -1) - (leftValue ?? -1);
    if (numericDelta) return numericDelta;
    return String(left.actionId).localeCompare(String(right.actionId));
  });
}

function filteredActions() {
  return sortActions(
    state.data.actions.filter((action) => {
      const statusOk = state.status === "ALL" || action.status === state.status;
      const dependencyOk =
        state.dependency === "ALL" ||
        (state.dependency === "OPENKORE_DEPENDENT" &&
          (action.openKoreDependent === true || action.openKoreDependent === "mixed")) ||
        (state.dependency === "OPENKORE_FREE" && action.openKoreDependent === false);
      return statusOk && dependencyOk;
    }),
  );
}

function statusPill(status) {
  return '<span class="status-pill status-' + escapeHtml(status) + '">' + escapeHtml(status) + "</span>";
}

function renderDeployment() {
  const deployment = state.data.deployment;
  const regressing = state.data.actions.filter((action) => action.trend?.trend === "REGRESSING").length;
  const source = state.data.dataSource === "LIVE_CANARY" ? "LIVE CANARY" : "SYNTHETIC";
  document.getElementById("dataSourceLabel").textContent =
    source === "LIVE CANARY"
      ? "LIVE CANARY · REAL PRODUCTION TELEMETRY"
      : "ISOLATED PROTOTYPE · SYNTHETIC DATA";
  document.getElementById("deploymentBadge").textContent =
    source + " · 目前版本 · " + (deployment?.deploymentId || "尚無資料") + " · " + (deployment?.provenanceType || "UNKNOWN") + " · 惡化 " + regressing + " 筆";
  document.getElementById("overallStatus").className =
    "status-pill status-" + escapeHtml(state.data.overallStatus);
  document.getElementById("overallStatus").textContent = state.data.overallStatus;
}

function renderHealthSummary() {
  const counts = { RED: 0, YELLOW: 0, GREEN: 0, GRAY: 0 };
  let affectedPlayers = 0;
  let regressing = 0;
  let worstP95 = null;
  let worstFreshness = null;
  for (const action of state.data.actions) {
    counts[action.status] = (counts[action.status] || 0) + 1;
    if (Number.isFinite(action.metrics?.affectedUsers)) affectedPlayers = Math.max(affectedPlayers, action.metrics.affectedUsers);
    if (action.trend?.trend === "REGRESSING") regressing += 1;
    if (Number.isFinite(action.metrics?.p95)) worstP95 = Math.max(worstP95 ?? 0, action.metrics.p95);
    if (Number.isFinite(action.metrics?.freshness?.p95)) worstFreshness = Math.max(worstFreshness ?? 0, action.metrics.freshness.p95);
  }
  const metrics = [
    ["RED 問題", counts.RED, "RED"],
    ["YELLOW 問題", counts.YELLOW, "YELLOW"],
    ["GREEN 操作", counts.GREEN, "GREEN"],
    ["GRAY 尚無資料", counts.GRAY, "GRAY"],
    ["受影響玩家", affectedPlayers, "neutral"],
    ["惡化操作", regressing, "neutral"],
    ["最差 p95", displayDuration(worstP95), "neutral"],
    ["最差新鮮度", displayDuration(worstFreshness), "neutral"],
  ];
  document.getElementById("healthMetrics").innerHTML = metrics.map(([label, value, tone]) =>
    '<div class="health-metric health-' + tone + '"><span>' + escapeHtml(label) + '</span><strong>' + escapeHtml(value) + '</strong></div>',
  ).join("");
}

function renderDeploymentSummary() {
  const deployment = state.data.deployment || {};
  const regressing = state.data.actions.filter((action) => action.trend?.trend === "REGRESSING").length;
  const correlated = state.data.actions.filter((action) => action.status === "RED" && action.lastDeployment).length;
  const rows = [
    ["目前版本", deployment.deploymentId || "尚無資料"],
    ["最近部署", deployment.deployedAt || "尚無資料"],
    ["來源類型", deployment.provenanceType || "尚無資料"],
    ["惡化操作", regressing + " 筆"],
    ["部署關聯回歸", correlated ? "DEPLOYMENT_CORRELATED_REGRESSION" : "尚無資料"],
  ];
  document.getElementById("deploymentSummary").innerHTML = rows.map(([label, value]) =>
    '<div><dt>' + escapeHtml(label) + '</dt><dd>' + escapeHtml(value) + '</dd></div>',
  ).join("");
}

function renderTopProblems() {
  const list = document.getElementById("topProblems");
  const problems = sortActions(state.data.actions)
    .filter((action) => action.status === "RED" || action.status === "YELLOW")
    .slice(0, 5);
  list.innerHTML = problems.length
    ? problems
        .map(
          (action) =>
            '<li class="problem-card"><div class="problem-main">' +
            statusPill(action.status) +
            '<button type="button" data-action="' +
            escapeHtml(action.actionId) +
            '">' +
            escapeHtml(action.displayName) +
            "</button></div><div class=\"problem-meta-grid\"><span><small>類別</small>" +
            escapeHtml(categoryLabel(action.category)) +
            "</span><span><small>Pain Score</small>" +
            displayNumber(action.painScore) +
            "</span><span><small>p95</small>" +
            displayDuration(action.metrics?.p95) +
            "</span><span><small>影響</small>" +
            displayNumber(action.metrics?.affectedUsers, " 人") +
            "</span><span><small>趨勢</small>" +
            escapeHtml(displayTrend(action.trend?.trend)) +
            "</span></div><div class=\"problem-hint\"><small>主要提示</small>" +
            escapeHtml(displayHint(action.rootCauseHints?.[0])) +
            "</div></li>",
        )
        .join("")
    : '<li class="muted">目前沒有 RED／YELLOW action。</li>';
  list.querySelectorAll("[data-action]").forEach((button) => {
    button.addEventListener("click", () => selectAction(button.dataset.action));
  });
}

function renderFreshness() {
  const domains = state.data.freshnessDomains || [
    "minimap",
    "automation",
    "combat",
    "quest",
    "inventory",
    "supply_recovery",
  ];
  document.getElementById("freshnessGrid").innerHTML = domains
    .map((domain) => {
      const freshness = domain.freshness || {};
      const hasData = [freshness.p50, freshness.p95, freshness.p99].some((value) => Number.isFinite(Number(value)));
      const detail = hasData
        ? "p50／p95／p99：" + [freshness.p50, freshness.p95, freshness.p99].map(displayDuration).join("／")
        : "⚪ 尚無資料";
      return '<div class="freshness-card"><strong>' +
        escapeHtml(domain.displayName || domain.domain || domain) +
        '</strong><span>Authority → Visible<br>' + detail + '</span></div>';
    })
    .join("");
}

function renderRetention() {
  const policy = state.retention;
  if (!policy) return;
  const storage = policy.storageModel;
  const cards = state.data.dataSource === "LIVE_CANARY"
    ? [["HOT", "最近 24 小時 · rolling NDJSON", "LIVE CANARY 只保留 24 小時；檔案大小與 rotated 數量受上限控制"]]
    : [
        ["HOT", "最近 24 小時 · 高解析", "100／300／1000：" + [100, 300, 1000].map((key) => (storage.hotBytesPerDay[String(key)] / 1000000).toFixed(2) + " MB／日").join(" · ")],
        ["WARM", "最近 7 天 · 5 分鐘彙總", "100／300／1000：" + [100, 300, 1000].map((key) => (storage.warmBytesRetained[String(key)] / 1000000).toFixed(2) + " MB").join(" · ")],
        ["COLD", "30 天 · 每小時／每日摘要", "穩態保留 " + (storage.coldBytesRetainedAtSteadyState / 1000000).toFixed(2) + " MB · 月寫入 " + (storage.coldBytesWrittenPer30DayMonth / 1000000).toFixed(2) + " MB"],
      ];
  document.getElementById("retentionGrid").innerHTML = cards.map((card) =>
    '<div class="retention-card"><strong>' + escapeHtml(card[0]) + '</strong><span>' + escapeHtml(card[1]) + '</span><small>' + escapeHtml(card[2]) + '</small></div>',
  ).join("");
}

function renderCategories() {
  document.getElementById("categoryGrid").innerHTML = state.data.categories
    .map(
      (category) =>
        '<article class="category-card"><h3>' +
        escapeHtml(categoryLabel(category.category)) +
        '</h3><div class="category-status">' +
        statusPill(category.status) +
        '</div><div class="category-counts"><span>RED ' +
        displayNumber(category.redCount) +
        '</span><span>YELLOW ' +
        displayNumber(category.yellowCount) +
        '</span><span>GREEN ' +
        displayNumber(category.greenCount) +
        '</span><span>GRAY ' +
        displayNumber(category.grayCount) +
        '</span></div><div class="category-top">Top issue：' +
        escapeHtml(category.highestPainAction || "UNKNOWN") +
        (category.highestPain === null ? "" : " · Pain " + category.highestPain) +
        "</div></article>",
    )
    .join("");
}

function renderActions() {
  const actions = filteredActions();
  document.getElementById("actionCount").textContent =
    actions.length + " / " + state.data.actions.length + " actions";
  document.getElementById("filterSummary").textContent =
    "目前顯示 " + actions.length + " 筆 · window " + state.data.window;
  document.getElementById("actionBody").innerHTML = actions
    .map(
      (action) =>
        '<tr data-row-action="' +
        escapeHtml(action.actionId) +
        '" aria-selected="' +
        String(state.selectedActionId === action.actionId) +
        '"><td data-label="Status">' +
        statusPill(action.status) +
        '</td><td data-label="Category">' +
        escapeHtml(categoryLabel(action.category)) +
        '</td><td data-label="Action" class="action-name">' +
        escapeHtml(action.displayName) +
        '</td><td data-label="Pain" class="metric">' +
        displayNumber(action.painScore) +
        '</td><td data-label="p50" class="metric">' +
        displayNumber(action.metrics?.p50, "ms") +
        '</td><td data-label="p95" class="metric">' +
        displayNumber(action.metrics?.p95, "ms") +
        '</td><td data-label="p99" class="metric">' +
        displayNumber(action.metrics?.p99, "ms") +
        '</td><td data-label="Error" class="metric">' +
        displayPercent(action.metrics?.errorRate) +
        '</td><td data-label="Stale" class="metric">' +
        displayPercent(action.metrics?.staleRate) +
        '</td><td data-label="Affected" class="metric">' +
        displayNumber(action.metrics?.affectedUsers) +
        '</td><td data-label="Trend" class="trend-' +
        escapeHtml(action.trend?.trend || "UNKNOWN") +
        '">' +
        escapeHtml(displayTrend(action.trend?.trend)) +
        '</td><td data-label="Dependency" class="optional-mobile">' +
        escapeHtml(dependencyLabel(action.openKoreDependent)) +
        '</td><td data-label="Last deployment" class="optional-mobile">' +
        escapeHtml(action.lastDeployment || "UNKNOWN") +
        "</td></tr>",
    )
    .join("");
  document.querySelectorAll("[data-row-action]").forEach((row) => {
    row.addEventListener("click", () => selectAction(row.dataset.rowAction));
  });
}

function renderStageBreakdown(stageBreakdown) {
  if (!stageBreakdown) return "";
  const labels = { browser: "瀏覽器", network: "網路", dashboard: "Dashboard", projection: "Projection", bridge: "Bridge", authority: "Authority", render: "畫面繪製" };
  return '<div class="detail-section"><h3>階段拆解</h3><dl class="kv-list">' +
    Object.entries(labels).map(([key, label]) =>
      '<div><dt>' + label + '</dt><dd>' + displayNumber(stageBreakdown[key], "ms") + '</dd></div>',
    ).join("") +
    "</dl></div>";
}

function renderDetail() {
  const action = state.data.actions.find((candidate) => candidate.actionId === state.selectedActionId);
  const title = document.getElementById("detailTitle");
  const badge = document.getElementById("detailStatus");
  const body = document.getElementById("detailBody");
  if (!action) {
    title.textContent = "選取一個 action";
    badge.className = "status-pill status-GRAY";
    badge.textContent = "GRAY";
    body.className = "detail-empty";
    body.textContent = "點選上方 action 查看 latency、freshness、deployment 與 root-cause hint。";
    return;
  }
  const metadata = { ...(actionMeta[action.actionId] || {}), ...action };
  title.textContent = metadata.displayName;
  badge.className = "status-pill status-" + escapeHtml(metadata.status);
  badge.textContent = metadata.status;
  body.className = "";
  const metrics = metadata.metrics || {};
  const freshness = metrics.freshness || {};
  const cards = [
    ["即時性", metadata.immediacyClass || "UNKNOWN"],
    ["權威來源", metadata.authoritySource || "UNKNOWN"],
    ["OpenKore 依賴", dependencyLabel(metadata.openKoreDependent)],
    ["建議決策", metadata.decisionClass || "UNKNOWN"],
    ["Pain Score", displayNumber(metadata.painScore)],
    ["受影響玩家", displayNumber(metrics.affectedUsers)],
    ["p50 / p95 / p99", [displayNumber(metrics.p50, "ms"), displayNumber(metrics.p95, "ms"), displayNumber(metrics.p99, "ms")].join(" / ")],
    ["趨勢 1 小時／24 小時", displayTrend(metadata.trend?.trend) + " / 尚無資料"],
  ];
  body.innerHTML =
    '<div class="detail-grid">' +
    cards
      .map(
        (card) =>
          '<dl class="detail-card"><dt>' +
          escapeHtml(card[0]) +
          "</dt><dd>" +
          escapeHtml(card[1]) +
          "</dd></dl>",
      )
      .join("") +
    '</div>' + renderStageBreakdown(metadata.stageBreakdown) + '<div class="detail-section"><h3>狀態新鮮度</h3><dl class="kv-list"><div><dt>p50</dt><dd>' +
    displayNumber(freshness.p50, "ms") +
    '</dd></div><div><dt>p95</dt><dd>' +
    displayNumber(freshness.p95, "ms") +
    '</dd></div><div><dt>p99</dt><dd>' +
    displayNumber(freshness.p99, "ms") +
    '</dd></div><div><dt>過期 &gt;500 / &gt;1000 / &gt;2000</dt><dd>' +
    [metrics.staleOver500, metrics.staleOver1000, metrics.staleOver2000].map((value) => displayNumber(value)).join(" / ") +
    '</dd></div><div><dt>Error / Reject / Timeout</dt><dd>' +
    [metrics.errorRate, metrics.rejectRate, metrics.timeoutRate].map(displayPercent).join(" / ") +
    '</dd></div><div><dt>最近部署</dt><dd>' +
    escapeHtml(metadata.lastDeployment || "UNKNOWN") +
    '</dd></div></dl></div><div class="detail-section"><h3>部署標記</h3><dl class="kv-list"><div><dt>Deployment ID</dt><dd>' +
    escapeHtml(state.data.deployment?.deploymentId || "UNKNOWN") +
    '</dd></div><div><dt>Timestamp</dt><dd>' +
    escapeHtml(state.data.deployment?.deployedAt || "UNKNOWN") +
    '</dd></div><div><dt>Provenance</dt><dd>' +
    escapeHtml(state.data.deployment?.provenanceType || "UNKNOWN") +
    '</dd></div></dl></div><div class="detail-section"><h3>根因提示</h3><ul class="hint-list">' +
    ((metadata.rootCauseHints || []).length
      ? metadata.rootCauseHints.map((hint) => "<li>" + escapeHtml(displayHint(hint)) + "</li>").join("")
      : '<li class="muted">無 evidence hint</li>') +
    "</ul></div>";
}

function render() {
  if (!state.data) return;
  renderDeployment();
  renderHealthSummary();
  renderTopProblems();
  renderDeploymentSummary();
  renderFreshness();
  renderRetention();
  renderCategories();
  renderActions();
  renderDetail();
}

function selectAction(actionId) {
  state.selectedActionId = actionId;
  renderActions();
  renderDetail();
  document.getElementById("detailPanel").scrollIntoView({ behavior: "smooth", block: "start" });
}

async function boot() {
  const retentionResponse = await fetch("./retention-policy.json", { cache: "no-store" });
  if (!retentionResponse.ok) throw new Error("retention policy unavailable");
  const loadData = async (source) => {
    const endpoint = source === "live"
      ? "/api/admin/web-experience/summary?window=1h"
      : "./mock-data.json";
    const response = await fetch(endpoint, { cache: "no-store" });
    if (!response.ok) throw new Error(source === "live" ? "live canary unavailable" : "prototype data unavailable");
    const data = await response.json();
    if (source === "live") data.dataSource = "LIVE_CANARY";
    else data.dataSource = "SYNTHETIC";
    return data;
  };
  const [data, retention] = await Promise.all([
    loadData(state.source),
    retentionResponse.json(),
  ]);
  state.data = data;
  state.retention = retention;
  document.getElementById("dataSourceSelect").addEventListener("change", async (event) => {
    const next = event.target.value;
    const previous = state.source;
    try {
      state.source = next;
      state.data = await loadData(next);
      state.selectedActionId = null;
      render();
    } catch (error) {
      state.source = previous;
      event.target.value = previous;
      document.getElementById("detailBody").textContent = "資料來源載入失敗：" + error.message;
    }
  });
  document.getElementById("sortSelect").addEventListener("change", (event) => {
    state.sortKey = event.target.value;
    renderActions();
  });
  document.getElementById("statusSelect").addEventListener("change", (event) => {
    state.status = event.target.value;
    renderActions();
  });
  document.getElementById("dependencySelect").addEventListener("change", (event) => {
    state.dependency = event.target.value;
    renderActions();
  });
  render();
}

boot().catch((error) => {
  document.getElementById("detailBody").textContent = "Prototype data load failed: " + error.message;
});
