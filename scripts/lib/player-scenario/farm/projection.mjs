// Player Web projection checks for AUTO_FARM. Authority values come from the
// Player API / Native; displayed values come from the rendered DOM. Every check
// names its failure layer so backend truth and presentation stay separate.
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

export function canonicalMapName(mapId, root = process.cwd()) {
  if (!/^[a-z0-9_@]{1,31}$/i.test(String(mapId ?? ''))) return null;
  const path = join(root, 'public', 'ro', 'data', 'map-info', mapId + '.json');
  if (!existsSync(path)) return null;
  try { return JSON.parse(readFileSync(path, 'utf8')).name ?? null; } catch { return null; }
}

function check(id, layer, ok, expected, actual, note = null) {
  return { id, layer, status: ok === null ? 'N/A' : ok ? 'PASS' : 'FAIL', expected, actual, note };
}

function hpPair(text) {
  const match = String(text ?? '').match(/(\d+)\s*\/\s*(\d+)/);
  return match ? [Number(match[1]), Number(match[2])] : null;
}

// authority: { map, farmTarget, runtimeMode, hp, maxHp, sp, maxSp }
// dom: { mapPosition, mapInfoTitle, grindTargetSummary, hpText, spText, startDisabled,
//        stopDisabled, logRows: [{ time, text }], loadedAtText, timezone }
// names: mapId -> display name (canonical).
export function diagnoseProjection({ authority = {}, dom = {}, names = {}, history = {} } = {}) {
  const nameOf = (map) => names[map] ?? map;
  const out = [];
  const currentName = nameOf(authority.map);
  const targetName = nameOf(authority.farmTarget);
  out.push(check('MAP_POSITION', 'WEB_PROJECTION',
    authority.map ? String(dom.mapPosition ?? '').includes(currentName) || String(dom.mapPosition ?? '').includes(authority.map) : null,
    currentName + ' (' + authority.map + ')', dom.mapPosition ?? null));
  const title = String(dom.mapInfoTitle ?? '');
  const titleMatches = title && (title === currentName || title === targetName);
  out.push(check('MAP_INFO_TITLE', 'MAP_TITLE', authority.map ? Boolean(titleMatches) : null,
    currentName + ' or farm target ' + targetName, title || null,
    titleMatches && title !== currentName ? 'title shows farm target while character is on ' + authority.map : null));
  out.push(check('FARM_TARGET_SUMMARY', 'WEB_PROJECTION',
    authority.farmTarget ? String(dom.grindTargetSummary ?? '').includes('(' + authority.farmTarget + ')') ||
      String(dom.grindTargetSummary ?? '').includes('（' + authority.farmTarget + '）') : null,
    '掛機目標：' + targetName + '（' + authority.farmTarget + '）', dom.grindTargetSummary ?? null));
  const hp = hpPair(dom.hpText);
  out.push(check('HP_TEXT', 'WEB_PROJECTION', hp && Number.isFinite(authority.maxHp) ? hp[1] === authority.maxHp : null,
    'max ' + authority.maxHp, dom.hpText ?? null));
  const active = authority.runtimeMode === 'AUTO_FARM';
  if (dom.startDisabled !== undefined && dom.stopDisabled !== undefined)
    out.push(check('CONTROL_BUTTONS', 'BROWSER_RENDER', active ? dom.stopDisabled === false : dom.startDisabled === false,
      active ? 'stop enabled while AUTO_FARM' : 'start enabled while idle',
      { startDisabled: dom.startDisabled, stopDisabled: dom.stopDisabled }));
  const rows = Array.isArray(dom.logRows) ? dom.logRows : [];
  // The combat line contract carries no event time; the renderer stamps the
  // browser clock at render. Rows restored at page load therefore all show the
  // load time even when the facts are older.
  if (rows.length && history.initialRows !== undefined) {
    const loadTimes = rows.slice(0, history.initialRows).map((row) => row.time);
    const distinct = new Set(loadTimes);
    const renderStamped = history.initialRows >= 2 && distinct.size <= 2;
    out.push(check('LOG_TIME_SOURCE', 'TIME_DISPLAY', history.initialRows >= 2 ? !renderStamped : null,
      'each row shows its authoritative event time', { initialRows: history.initialRows, distinctTimes: [...distinct].slice(0, 5) },
      renderStamped ? 'rows restored at load show the load time, not the event time' : null));
  }
  if (history.initialRows !== undefined && history.sessionStartedBeforeLoad !== undefined)
    out.push(check('STALE_HISTORY', 'WEB_PROJECTION',
      history.initialRows === 0 || history.sessionStartedBeforeLoad === true,
      'no rows older than the current farm session', { initialRows: history.initialRows,
        currentSessionActive: history.sessionStartedBeforeLoad }));
  if (dom.timezone && dom.expectedTimezone)
    out.push(check('BROWSER_TIMEZONE', 'TIME_DISPLAY', dom.timezone === dom.expectedTimezone,
      dom.expectedTimezone, dom.timezone));
  const attackIntent = rows.filter((row) => /^You attack Monster .*\(Dmg: 0\)/.test(row.text) || /正在攻擊|attacking/i.test(row.text));
  out.push(check('LOG_FACTUAL_ONLY', 'WEB_PROJECTION', rows.length ? attackIntent.length === 0 : null,
    'only factual hit/kill/loot lines', { intentRows: attackIntent.length }));
  return out;
}

export function projectionSummary(checks = []) {
  return {
    authoritativeMap: checks.find((entry) => entry.id === 'MAP_POSITION')?.expected ?? null,
    webMapProjection: checks.filter((entry) => ['MAP_POSITION', 'MAP_INFO_TITLE', 'FARM_TARGET_SUMMARY'].includes(entry.id))
      .every((entry) => entry.status !== 'FAIL') ? 'PASS' : 'FAIL',
    webTimePresentation: checks.filter((entry) => entry.layer === 'TIME_DISPLAY').some((entry) => entry.status === 'FAIL') ? 'FAIL'
      : checks.some((entry) => entry.layer === 'TIME_DISPLAY' && entry.status === 'PASS') ? 'PASS' : 'N/A',
    failures: checks.filter((entry) => entry.status === 'FAIL').map((entry) => entry.layer + ':' + entry.id),
  };
}
