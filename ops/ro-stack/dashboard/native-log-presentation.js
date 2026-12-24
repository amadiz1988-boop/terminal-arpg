(function (global) {
  'use strict';
  function createPresentation(deps) {
    const { state } = deps;
    // Gap reasons stay in data-why for diagnostics; the tooltip says in Chinese who skipped the rows.
    const gapTitle = why => [...new Set(why.map(code => code === 'SLOW_VIEWER' ? '連線忙碌，部分戰鬥紀錄略過' : '伺服器未送出部分戰鬥紀錄'))].join('；');
    const validCursor = value => typeof value === 'string' && /^[1-9][0-9]{0,19}$/.test(value) && BigInt(value) <= 18446744073709551615n;
    // g211-fps-main: Date.prototype.toLocale*String with options makes a formatter for each call, twice a row; these are the same two (ECMA-402: all fields numeric), made once.
    const TAIPEI = { hour12: false, timeZone: 'Asia/Taipei', hour: 'numeric', minute: 'numeric', second: 'numeric' };
    const clock = new Intl.DateTimeFormat('zh-TW', TAIPEI), stamp = new Intl.DateTimeFormat('zh-TW', { ...TAIPEI, year: 'numeric', month: 'numeric', day: 'numeric' });
    const stampOf = at => { const date = new Date(at); return Number.isFinite(date.getTime()) ? stamp.format(date) : String(date); };
    // Under the eye's full screen nobody sees the list and its rows take no layout (odin-eye.css): asking for its scroll would lay the whole page out for each batch of rows.
    // app.js pageUncovered goes to the end on the way out.
    const covered = () => deps.document?.documentElement?.classList?.contains('odin-fs') === true;
    // g211-fps-covered: and the rows are kept in a list that is not on the page (the ChatBox.js:1338 buffer, one step earlier), by the same code; the first look after the full
    // screen puts them back. Not while a beam still holds letters of a row (odin-eye-text.js): the eye gives those back in its first covered frame.
    let parked = null;
    function logRows() {
      const log = deps.$('#log');
      if (!covered()) {
        if (parked) { log.append(...parked.childNodes); parked = null; }
        return log;
      }
      if (!parked && !log.querySelector('.odin-eye-taken')) {
        parked = deps.document.createElement('div');
        parked.append(...log.childNodes);
        deps.logParked?.(parked);
      }
      return parked ?? log;
    }
    function formatLogTime(sourceAt) {
      if (sourceAt === undefined) return clock.format(new Date());
      if (/Z$/.test(String(sourceAt))) {
        const date = new Date(sourceAt);
        return Number.isFinite(date.getTime()) ? clock.format(date) : '';
      }
      // Command receipts already use the server's Taipei wall-clock contract.
      return String(sourceAt ?? '').match(/\b(\d{2}:\d{2}:\d{2})\b/)?.[1] ?? '';
    }
    function eventNode(line, sourceAt) {
      const row = deps.document.createElement('div');
      row.className = `event ${deps.eventClass(line)}`;
      const time = deps.document.createElement('small');
      time.textContent = formatLogTime(sourceAt);
      time.title = /Z$/.test(String(sourceAt)) ? stampOf(sourceAt) : String(sourceAt ?? '');
      const message = deps.document.createElement('span');
      message.textContent = deps.localize(line);
      const got = /^拾取 .+ \((\d+)\) × \d+$/.exec(line), kind = got && globalThis.roAssetResolver?.cardKindMark?.({ itemId: Number(got[1]) });
      if (kind) message.append(' ', kind);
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
      if (state.nativeLogMap) {
        const log = logRows();
        const follow = shouldFollowLog(log);
        log.append(deps.eventNode('位置切換：' + deps.mapDisplayName(map)));
        followLogBottom(log, follow);
      }
      state.nativeLogMap = map;
      state.nativeLogGroup = '';
    }
    // 12/06 R-版面2 (user): the age of the last combat frame is not the link's health - idle on 待機中 it only grows (1115 秒前 read as a lost
    // link). A live link says 已同步; a broken one 重新連線中; the tooltip keeps the latest combat row's time.
    function renderNativeLogFreshness() {
      if (!state.nativeLogSyncedAt || covered()) return;
      const label = deps.$('#logLatency'), text = state.eventPollFailures ? '重新連線中' : '已同步'; // g211-fps-main: each second; the same words are not written again
      if (label.textContent !== text) label.textContent = text;
      if (state.eventPollFailures) return;
      const title = state.nativeLogOccurredAt
        ? '最新戰鬥紀錄：' + stampOf(state.nativeLogOccurredAt) + '（事件時間，非網路延遲）'
        : '目前沒有戰鬥紀錄';
      if (label.title !== title) label.title = title;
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
      const log = logRows();
      const follow = shouldFollowLog(log);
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
        // g211-fps-main: every row of the list passed here, so a cursor over all of them goes to the end: no scan of up to 220 rows.
        const newest = BigInt(event.cursor) > BigInt(state.nativeCombatEventId);
        if (newest) state.nativeCombatEventId = event.cursor;
        if (deps.nativeCombatEventIds.has(event.eventId)) continue;
        deps.nativeCombatEventIds.add(event.eventId);
        while (deps.nativeCombatEventIds.size > 5000) deps.nativeCombatEventIds.delete(deps.nativeCombatEventIds.values().next().value);
        if (!deps.shouldRenderPlayerLog(event.line)) continue;
        deps.eventLines.push(event.line);
        const occurredAt = Date.parse(event.occurredAt);
        // A timed row (combat-timeline logRow cue) was judged on the corrected server clock; others on the page clock as before.
        const late = entry.timed ? entry.historical === true : !Number.isFinite(occurredAt) || Date.now() - occurredAt > 5000;
        const historical = reset || event.replay === true || late || event.map !== state.nativeLogMap;
        const group = [historical ? '歷史紀錄' : '戰鬥紀錄', event.map, event.executionEpoch].join('|');
        const before = newest ? undefined : Array.from(log.children).find(node => node.dataset?.combatCursor && BigInt(node.dataset.combatCursor) > BigInt(event.cursor));
        if (!before && group !== state.nativeLogGroup) {
          log.append(deps.eventNode((historical ? '歷史紀錄' : '戰鬥紀錄') + ' · ' + deps.mapDisplayName(event.map), event.occurredAt));
          state.nativeLogGroup = group;
        }
        const row = deps.eventNode(event.line, event.occurredAt);
        row.dataset.combatCursor = event.cursor;
        row.dataset.combatEventId = event.eventId;
        if (entry.timed) row.dataset.combatSegments = String(entry.segments ?? 0); // from div / type, not from the text
        if (before) log.insertBefore(row, before);
        else log.append(row);
        state.nativeLogOccurredAt = Math.max(state.nativeLogOccurredAt, Number.isFinite(occurredAt) ? occurredAt : 0);
        appended = true;
        if (!historical) {
          deps.playInterfaceEventSound(event.line);
          // A timed row's numbers are drawn by its own hit cues, when their sounds play.
          if (!entry.timed) deps.requestAnimationFrame(() => deps.presentCombatEvent(row, event.line));
        }
      }
      while (deps.eventLines.length > 1000) deps.eventLines.shift();
      while (log.childElementCount > 220) log.firstElementChild.remove();
      if (appended) {
        followLogBottom(log, follow);
        state.lastEventAt = deps.performance.now();
      }
    }
    // roBrowser ChatBox.shouldScrollDownBeforeAdd: read the layout once before the new
    // rows, then scroll only if the reader was already at the bottom (content shorter
    // than the window, or within 5px). Reading after the append would count the new
    // row as "left the bottom". The text log (renderEventDelta) calls the same two.
    function shouldFollowLog(log) {
      if (covered()) return true;
      const height = log.clientHeight;
      // clientHeight 0 means #log has no layout: its combat-window sits in the
      // "monitor" subtab group and is hidden while another subtab is shown. A hidden
      // log cannot have been scrolled up, so keep following (the pre-change behavior).
      if (!(height > 0)) return true;
      return height >= log.scrollHeight || log.scrollTop + height >= log.scrollHeight - 5;
    }
    function followLogBottom(log, follow) {
      if (follow && !covered()) log.scrollTop = log.scrollHeight;
    }
    return { formatLogTime, eventNode, logRows, resetNativeLog, updateNativeLogMap,
      renderNativeLogFreshness, renderNativeCombatDelta, renderNativeCombatBatch,
      shouldFollowLog, followLogBottom };
  }
  global.GhostIslandNativeLog = Object.freeze({ createPresentation });
})(globalThis);
