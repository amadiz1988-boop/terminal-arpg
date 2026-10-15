(function (global) {
  'use strict';
  function createPresentation(deps) {
    const { state } = deps;
    function formatLogTime(sourceAt) {
      if (sourceAt === undefined) return new Date().toLocaleTimeString('zh-TW', { hour12: false, timeZone: 'Asia/Taipei' });
      if (/Z$/.test(String(sourceAt))) {
        const date = new Date(sourceAt);
        return Number.isFinite(date.getTime()) ? date.toLocaleTimeString('zh-TW', { hour12: false, timeZone: 'Asia/Taipei' }) : '';
      }
      // Command receipts already use the server's Taipei wall-clock contract.
      return String(sourceAt ?? '').match(/\b(\d{2}:\d{2}:\d{2})\b/)?.[1] ?? '';
    }
    function eventNode(line, sourceAt) {
      const row = deps.document.createElement('div');
      row.className = `event ${deps.eventClass(line)}`;
      row.logAt = sourceAt === undefined ? Date.now() : Date.parse(
        /^\d{4}-\d{2}-\d{2} /.test(String(sourceAt))
          ? String(sourceAt).replace(' ', 'T').slice(0, 23) + '+08:00' : sourceAt);
      const time = deps.document.createElement('small');
      time.textContent = formatLogTime(sourceAt);
      time.title = /Z$/.test(String(sourceAt)) ? new Date(sourceAt).toLocaleString('zh-TW', { hour12: false, timeZone: 'Asia/Taipei' }) : String(sourceAt ?? '');
      const message = deps.document.createElement('span');
      message.textContent = deps.localize(line);
      row.append(time, message);
      return row;
    }
    function resetNativeLog(characterId = 0) {
      state.nativeLogCharacterId = Number(characterId) || 0;
      state.nativeLogGeneration += 1;
      state.nativeLogMap = state.nativeLogGroup = '';
      state.nativeLogSyncedAt = state.nativeLogOccurredAt = 0;
      state.eventCursor = state.gameplayLogCursor = state.gameplayStatusKey = null;
      state.nativeCombatEventId = '0';
      deps.nativeCombatEventIds.clear();
      deps.renderEventDelta([], true);
      deps.$('#logLatency').textContent = '同步紀錄中';
    }
    function updateNativeLogMap(map) {
      if (!map || map === state.nativeLogMap) return;
      if (state.nativeLogMap) deps.$('#log').append(deps.eventNode('位置切換：' + deps.mapDisplayName(map)));
      state.nativeLogMap = map;
      state.nativeLogGroup = '';
    }
    function renderNativeLogFreshness(now = Date.now()) {
      if (!state.nativeLogSyncedAt) return;
      if (state.eventPollFailures) { deps.$('#logLatency').textContent = '重新連線中'; return; }
      const seconds = Math.max(0, Math.floor((now - state.nativeLogSyncedAt) / 1000));
      deps.$('#logLatency').textContent = seconds <= 5 ? '已同步' : '上次同步 ' + seconds + ' 秒前';
      deps.$('#logLatency').title = state.nativeLogOccurredAt
        ? '最新戰鬥紀錄：' + new Date(state.nativeLogOccurredAt).toLocaleString('zh-TW', { timeZone: 'Asia/Taipei', hour12: false }) + '（事件時間，非網路延遲）'
        : '目前沒有戰鬥紀錄';
    }
    function renderNativeCombatDelta(events, reset = false) {
      const log = deps.$('#log');
      if (reset) {
        // Combat replay replaces only combat history, retaining confirmations
        // already received during this LOG session and their cursor baseline.
        const gameplayRows = Array.from(log.children ?? []).filter(row => row.gameplayLogEntry);
        state.nativeCombatEventId = '0';
        deps.nativeCombatEventIds.clear();
        state.nativeLogGroup = '';
        deps.renderEventDelta([], true);
        for (const row of gameplayRows) log.append(row);
      }
      let appended = false;
      const validCursor = value => typeof value === 'string' && /^[1-9][0-9]{0,19}$/.test(value) && BigInt(value) <= 18446744073709551615n;
      const ordered = events.filter(event => validCursor(event?.cursor))
        .sort((a, b) => BigInt(a.cursor) < BigInt(b.cursor) ? -1 : BigInt(a.cursor) > BigInt(b.cursor) ? 1 : 0);
      for (const event of ordered) {
        if (Number(event.charId) !== state.nativeLogCharacterId) continue;
        if (BigInt(event.cursor) <= BigInt(state.nativeCombatEventId) ||
            !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}:[1-9][0-9]{0,19}$/i.test(event.eventId ?? '') ||
            event.id !== `combat:${event.eventId}` || !event.at || !event.line) continue;
        state.nativeCombatEventId = event.cursor;
        if (deps.nativeCombatEventIds.has(event.eventId)) continue;
        deps.nativeCombatEventIds.add(event.eventId);
        while (deps.nativeCombatEventIds.size > 5000) deps.nativeCombatEventIds.delete(deps.nativeCombatEventIds.values().next().value);
        if (!deps.shouldRenderPlayerLog(event.line)) continue;
        deps.eventLines.push(event.line);
        const occurredAt = Date.parse(event.occurredAt);
        const historical = reset || !Number.isFinite(occurredAt) || Date.now() - occurredAt > 5000 || event.map !== state.nativeLogMap;
        const group = [historical ? '歷史紀錄' : '戰鬥紀錄', event.map, event.executionEpoch].join('|');
        if (group !== state.nativeLogGroup) {
          deps.insertLogRow(log, deps.eventNode((historical ? '歷史紀錄' : '戰鬥紀錄') + ' · ' + deps.mapDisplayName(event.map), event.occurredAt));
          state.nativeLogGroup = group;
        }
        const row = deps.eventNode(event.line, event.occurredAt);
        deps.insertLogRow(log, row);
        state.nativeLogOccurredAt = Math.max(state.nativeLogOccurredAt, Number.isFinite(occurredAt) ? occurredAt : 0);
        appended = true;
        if (!historical) {
          deps.playInterfaceEventSound(event.line);
          deps.requestAnimationFrame(() => deps.presentCombatEvent(row, event.line));
        }
      }
      while (deps.eventLines.length > 1000) deps.eventLines.shift();
      while (log.childElementCount > 220) log.firstElementChild.remove();
      if (appended) {
        log.scrollTop = log.scrollHeight;
        state.lastEventAt = deps.performance.now();
      }
    }
    return { formatLogTime, eventNode, resetNativeLog, updateNativeLogMap,
      renderNativeLogFreshness, renderNativeCombatDelta };
  }
  global.GhostIslandNativeLog = Object.freeze({ createPresentation });
})(globalThis);
