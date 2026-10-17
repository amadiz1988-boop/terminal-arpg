(function (global) {
  'use strict';
  function createPresentation(deps) {
    const { state } = deps;
    // Gap reasons stay in data-why for diagnostics; the tooltip says in Chinese who skipped the rows.
    const gapTitle = why => [...new Set(why.map(code => code === 'SLOW_VIEWER' ? '連線忙碌，部分戰鬥紀錄略過' : '伺服器未送出部分戰鬥紀錄'))].join('；');
    const validCursor = value => typeof value === 'string' && /^[1-9][0-9]{0,19}$/.test(value) && BigInt(value) <= 18446744073709551615n;
    // P-LOGVIEW: like OpenKore's console the newest row stays in view. Scrolling up pauses that (rows keep
    // arriving and the oldest are still dropped); scrolling back to the bottom resumes it. Only scroll events
    // decide, so a new row costs one layout read and no timer.
    let following = true, watchedLog = null;
    function followLog(log) {
      if (watchedLog !== log && typeof log.addEventListener === 'function') {
        watchedLog = log;
        log.addEventListener('scroll', () => { following = log.scrollHeight - log.scrollTop - log.clientHeight <= 24; }, { passive: true });
      }
      if (following) log.scrollTop = log.scrollHeight;
    }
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
      const ordered = events.filter(event => validCursor(event?.cursor))
        .sort((a, b) => BigInt(a.cursor) < BigInt(b.cursor) ? -1 : BigInt(a.cursor) > BigInt(b.cursor) ? 1 : 0);
      renderNativeCombatBatch(ordered.map(row => ({ kind: 'event', row })), reset);
    }
    function renderNativeCombatBatch(entries, reset = false) {
      if (reset) {
        state.nativeCombatEventId = '0';
        deps.nativeCombatEventIds.clear();
        state.nativeLogGroup = '';
        deps.renderEventDelta([], true);
      }
      const log = deps.$('#log');
      let appended = false;
      for (const entry of entries) {
        if (entry.kind !== 'event') {
          const before = entry.cursor && Array.from(log.children).find(node =>
            node.dataset?.combatCursor && BigInt(node.dataset.combatCursor) >= BigInt(entry.cursor));
          const previous = before ? log.children[Array.from(log.children).indexOf(before) - 1] : log.lastElementChild;
          let row;
          if (entry.kind === 'missing' && !entry.unexplained && previous?.dataset.combatGap === String(entry.replay) &&
              previous.dataset.mergeKey === entry.mergeKey && previous.dataset.unexplained === 'false') {
            row = previous;
            row.dataset.count = String(Number(row.dataset.count) + entry.count);
            row.dataset.why = JSON.stringify([...new Set([...JSON.parse(row.dataset.why), ...entry.why])]);
            row.querySelector('span').textContent = `略過 ${row.dataset.count} 筆`;
          } else {
            row = deps.eventNode(entry.line);
            if (entry.kind === 'missing') {
              row.dataset.combatGap = String(entry.replay);
              row.dataset.count = String(entry.count);
              row.dataset.mergeKey = entry.mergeKey;
              row.dataset.unexplained = String(entry.unexplained);
              row.dataset.why = JSON.stringify(entry.why);
            }
            if (entry.replay) row.classList.add('combat-replay');
            if (before) log.insertBefore(row, before);
            else log.append(row);
          }
          if (entry.kind === 'missing') row.title = gapTitle(JSON.parse(row.dataset.why));
          appended = true;
          continue;
        }
        const event = entry.row;
        if (!validCursor(event?.cursor)) continue;
        if (Number(event.charId) !== state.nativeLogCharacterId) continue;
        if (!/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}:[1-9][0-9]{0,19}$/i.test(event.eventId ?? '') ||
            event.id !== `combat:${event.eventId}` || !event.at || !event.line) continue;
        if (BigInt(event.cursor) > BigInt(state.nativeCombatEventId)) state.nativeCombatEventId = event.cursor;
        if (deps.nativeCombatEventIds.has(event.eventId)) continue;
        deps.nativeCombatEventIds.add(event.eventId);
        while (deps.nativeCombatEventIds.size > 5000) deps.nativeCombatEventIds.delete(deps.nativeCombatEventIds.values().next().value);
        if (!deps.shouldRenderPlayerLog(event.line)) continue;
        deps.eventLines.push(event.line);
        const occurredAt = Date.parse(event.occurredAt);
        const historical = reset || event.replay === true || !Number.isFinite(occurredAt) || Date.now() - occurredAt > 5000 || event.map !== state.nativeLogMap;
        const group = [historical ? '歷史紀錄' : '戰鬥紀錄', event.map, event.executionEpoch].join('|');
        const before = Array.from(log.children).find(node => node.dataset?.combatCursor && BigInt(node.dataset.combatCursor) > BigInt(event.cursor));
        if (!before && group !== state.nativeLogGroup) {
          log.append(deps.eventNode((historical ? '歷史紀錄' : '戰鬥紀錄') + ' · ' + deps.mapDisplayName(event.map), event.occurredAt));
          state.nativeLogGroup = group;
        }
        const row = deps.eventNode(event.line, event.occurredAt);
        row.dataset.combatCursor = event.cursor;
        row.dataset.combatEventId = event.eventId;
        if (before) log.insertBefore(row, before);
        else log.append(row);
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
        followLog(log);
        state.lastEventAt = deps.performance.now();
      }
    }
    return { formatLogTime, eventNode, resetNativeLog, updateNativeLogMap,
      renderNativeLogFreshness, renderNativeCombatDelta, renderNativeCombatBatch, followLog };
  }
  global.GhostIslandNativeLog = Object.freeze({ createPresentation });
})(globalThis);
