// G8L-211 W2-B: command replay (C8) and the hunt/stop settle, split out of state-delta.js (R5 800-line limit). Classic script
// loaded right after state-delta.js; it adds createCommandReplay, followResult, settleAutomationCommand, raceItemCommand and
// itemRefusalText to globalThis.StateDelta.
(function (root) {
  const {COMMAND_OUTCOME_TEXT, automationReasonText, knownReasonText} = root.StateDelta;
  // C8 (§9.2): one read of every pending command when results may have been lost: (1) the first accepted full after each open(),
  // (2) an accepted full with a new epoch (once per connection generation and epoch), (3) a full marked cr:1 (an older server's
  // mark for command frames it dropped while congested; since G8L-211 P0 it closes that viewer instead, so this is case (1)), and a command frame with lost>0 (C9). read(charId, commandId) is one GET whose row
  // goes to deliver. A 503 waits its Retry-After once while its durable identity or observer is current; no periodic reads.
  function createCommandReplay({ bus, read, abandon = null, charId, setTimer = setTimeout, clearTimer = clearTimeout, maxRetryMs = 10_000 }) {
    let generation = 0, firstFull = false, lastEpoch = null, replayedFor = null;
    const timers = new Set(), jobs = new Map();
    const nextScope = () => {
      const active = root.CommandTracking.scope();
      active.signal.addEventListener('abort', () => {
        for (const timer of timers) clearTimer(timer);
        timers.clear();
      }, {once: true});
      return active;
    };
    let lifecycle = nextScope();
    const closed = () => {
      lifecycle.abort();
      for (const timer of timers) clearTimer(timer);
      timers.clear();
      jobs.clear();
    };
    async function readOne(id, retried = false, active = lifecycle, reconnect = false, recovery = null) {
      if (active.signal.aborted) return;
      const cid = bus.charOf(id) ?? charId(), writer = root.stateWriter, token = writer?.token();
      const current = () => active === lifecycle && !active.signal.aborted && (!recovery || recovery.isCurrent()) && (!writer ||
        root.stateWriter === writer && writer.token() === token && writer.isCurrent?.() !== false);
      if (!Number.isSafeInteger(cid) || cid <= 0 || recovery && recovery.owner.charId !== cid || !current()) return;
      const matches = command => command?.commandId === id && Number(command.charId) === cid &&
        (!recovery || command.accountId === undefined || Number(command.accountId) === recovery.owner.accountId);
      const cached = bus.latest?.(id);
      if (bus.isTerminal?.(cached) && matches(cached)) {root.CommandTracking.completeRecovery(cached); return;}
      const deliver = command => {if (current() && matches(command)) bus.deliver({command});};
      let canAbandon = reconnect;
      try {
        if (recovery && reconnect) canAbandon = await recovery.journal.recover(recovery.owner, id, {signal: active.signal, isCurrent: current});
        if (!current()) return;
        const command = await read(cid, id, {signal: active.signal});
        deliver(command);
      } catch (error) {
        if (current() && canAbandon && error?.status === 404 && typeof abandon === 'function') {
          try {
            const claimed = recovery ? await recovery.journal.claim(recovery.owner, id, {signal: active.signal, isCurrent: current})
              : bus.pending().includes(id) && root.CommandTracking.takeAbandon(id, cid);
            if (!claimed || !current()) return;
            const command = await abandon(cid, id, {signal: active.signal});
            deliver(command);
          } catch {} // A lost abandon reply is still unknown: only another real re-entry may read this ID again.
          return;
        }
        const wait = Number(error?.retryAfterMs);
        if (!current() || retried || error?.status !== 503 || !Number.isFinite(wait) || wait < 0 || wait > maxRetryMs) return;
        await new Promise(resolve => {
          let timer, done = false;
          const finish = () => {
            done = true; clearTimer(timer); timers.delete(timer);
            active.signal.removeEventListener('abort', finish); resolve();
          };
          active.signal.addEventListener('abort', finish, {once: true});
          timer = setTimer(finish, Math.max(1, wait));
          if (!done) timers.add(timer);
        });
        if (current() && (recovery || bus.pending().includes(id))) await readOne(id, true, active, reconnect, recovery);
      }
    }
    const pump = () => {
      let running = [...jobs.values()].filter(job => job.running).length;
      for (const [id, job] of jobs) {
        if (running >= 8) break;
        if (job.running) continue;
        job.running = true; running++;
        void readOne(id, false, job.active, job.reconnect, job.recovery).finally(() => {
          if (jobs.get(id) !== job) return;
          jobs.delete(id); pump();
        });
      }
    };
    const replay = (reconnect = false, fresh = false) => {
      if (lifecycle.signal.aborted) return 0;
      const active = lifecycle, ids = bus.pending();
      let recovery;
      try {recovery = root.CommandTracking.captureRecovery(charId());}
      catch {root.console?.warn('COMMAND_RECOVERY_READ_UNKNOWN'); return 0;}
      if (!recovery) {for (const id of ids) void readOne(id, false, active, reconnect); return ids.length;}
      void recovery.journal.pending(recovery.owner, {signal: active.signal, isCurrent: recovery.isCurrent}).then(rows => {
        if (active !== lifecycle || active.signal.aborted || !recovery.isCurrent() || !rows) return;
        const merged = new Map(rows.map(row => [row.commandId, reconnect || fresh && row.restored]));
        for (const id of bus.pending()) if (!merged.has(id)) merged.set(id, reconnect);
        for (const [id, job] of jobs) if (!job.running && !merged.has(id)) jobs.delete(id);
        for (const [id, eligible] of merged) if (!jobs.has(id)) jobs.set(id, {active, recovery, reconnect: eligible, running: false});
        pump();
      }).catch(() => root.console?.warn('COMMAND_RECOVERY_READ_UNKNOWN'));
      return ids.length;
    };
    return {
      closed,
      opened() { closed(); lifecycle = nextScope(); generation += 1; firstFull = true; },
      full(data) { // accepted full; returns the synchronous observer count (durable IDs are loaded asynchronously)
        const epoch = typeof data?.epoch === 'string' ? data.epoch : null, key = `${generation}:${epoch}`;
        const epochChanged = lastEpoch !== null && epoch !== null && epoch !== lastEpoch, first = firstFull;
        firstFull = false;
        if (epochChanged) {closed(); lifecycle = nextScope();}
        if (epoch !== null) lastEpoch = epoch;
        if ((first || epochChanged) && replayedFor !== key) { replayedFor = key; return replay(first && generation > 1, first && generation === 1); }
        if (data?.cr === 1) return replay();
        return 0;
      },
      lost: () => replay(),
    };
  }
  // W2 fix4 (連線鐵律 8, 中控決定): a deadline is not a failure. The first wait has the flow's deadline; when it passes without a
  // result, onDeadline shows 結果確認中 (nothing is rolled back) and the same command keeps one observer with no timer until its
  // result is pushed. The contract (v0.4.1) gives every row a closer. No reads. A caller whose scope is gone at the deadline
  // (isCurrent false: taken, logged out, another character) stops observing (null) instead.
  function followResult(commandId, {charId = null, deadlineMs, until, onUpdate = null, onDeadline = () => {}, isCurrent = () => true,
    signal = null, bus = root.StateDelta.commands}) {
    const options = {charId, onUpdate, ...(until ? {until} : {})};
    return root.CommandTracking.pastDeadline((timeoutMs, active) => bus.wait(commandId, {...options, timeoutMs, signal: active}),
      {timeoutMs: deadlineMs, onDeadline, isCurrent, signal});
  }
  // W1 hotfix v2 (DECISIONS 2026-10-21「拿掉網頁的『傳送中』守門，交給 Native」): like the original client, the page keeps only a screen lock
  // and Native says busy. `press` is the latest press of this page {commandId, charId, locked, standby}: #start/#stop stay locked until
  // that commandId's first result (pushed row or HTTP refusal) or its deadline (結果確認中; the observer keeps listening). Its refusal is
  // held on #automationNotice while the character stays in standby (smoke 150128: a stream event used to wipe it after 9 ms). A result
  // of an older press, a restored wait (resumed: bfcache) of an older press, and a result after the character left standby since the
  // press draw and hold nothing. `standby` counts the changes between standby and away (running / task / offline) the redraws saw.
  let press = null, held = null, standby = 0, away = null;
  function pressLocked(state) { return press?.locked === true && Number(state?.character?.charId) === press.charId; }
  function heldPressNotice(state, leaving) {
    const now = Boolean(leaving || state?.running);
    if (away !== null && now !== away) standby += 1;
    away = now;
    if (now || (held && Number(state?.character?.charId) !== held.charId)) held = null;
    return held?.text;
  }
  // Follow only the original command bus entry; a result may precede its POST response. C4: the pushed row carries no
  // controller; the pushed live fields settle the controls. UNCERTAIN stops waiting but keeps an observer for a later result.
  async function settleAutomationCommand(command, {isCurrent, applyController, sync, query, resumed = false}) {
    if (!command?.commandId) return true;
    const bus = root.StateDelta.commands;
    if (!resumed) { held = null; press = {commandId: command.commandId, charId: Number(command.charId), locked: true, standby}; }
    const own = press?.commandId === command.commandId ? press : null;
    const latest = () => own !== null && press === own && standby === own.standby;
    const unlock = () => { if (own) own.locked = false; };
    if (latest()) query('#automationNotice').textContent = '已送出，等待遊戲伺服器確認';
    let settled;
    try {
      settled = bus.isSettled(command) ? command
        : await followResult(command.commandId, {bus, until: bus.isSettled, charId: command.charId, deadlineMs: 60_000, isCurrent,
          onDeadline: () => { unlock(); if (!latest()) return; sync(); query('#automationNotice').textContent = COMMAND_OUTCOME_TEXT.CHECKING; }});
    } finally { unlock(); }
    // unlocked: redraw the controls, but a press that is no longer current or no longer the latest draws nothing else
    if (!isCurrent() || !settled || !latest()) { sync(); return false; }
    applyController(settled?.controller);
    sync();
    const outcome = bus.outcome(settled);
    if (outcome === 'UNCERTAIN') {
      void followResult(command.commandId, {deadlineMs: null, charId: command.charId, isCurrent}).then(final => {
        if (!final || !isCurrent() || !latest()) return;
        sync(); const later = bus.outcome(final);
        const text = later === 'CONFIRMED' ? '遊戲伺服器已確認掛機指令' : COMMAND_OUTCOME_TEXT[later] ?? automationReasonText(final.reasonCode ?? final.status);
        if (later === 'REJECTED') held = {charId: own.charId, text}; // a refusal after UNCERTAIN is a refusal too
        query('#automationNotice').textContent = text;
      });
      throw Object.assign(new Error(COMMAND_OUTCOME_TEXT.UNCERTAIN), {status: 409});
    }
    if (outcome === 'UNKNOWN_CLOSED') throw Object.assign(new Error(COMMAND_OUTCOME_TEXT.UNKNOWN_CLOSED), {status: 409});
    if (outcome !== 'CONFIRMED') {
      const text = automationReasonText(settled.reasonCode || settled.status);
      held = {charId: own.charId, text}; // a refusal is a result: it stays while the character is still in standby
      throw Object.assign(new Error(text), {status: 409, reasonCode: settled.reasonCode || settled.status});
    }
    query('#automationNotice').textContent = '遊戲伺服器已確認掛機指令';
    return true;
  }
  // W2 fix3 (整合預演 r2 §3, 鐵律 8): an item action (use / equip / unequip / card) also follows its pushed command row. A REJECTED or
  // closed row ends the wait at once with its plain reason; the pushed inventory still confirms. W2 fix4 (中控決定): pushed(signal,
  // limitMs) is the state wait; its limit passing is neither a refusal nor a rollback: onStatus('CHECKING') (or 'UNCERTAIN' when the
  // row says so), then the state wait continues with no timer, and a CONFIRMED row now ends it too ({confirmed}). The command
  // observer is released either way.
  async function raceItemCommand({ commandId, charId, pushed, onStatus = () => {}, isCurrent = () => true, limitMs = 7000,
    bus = root.StateDelta.commands, signal = null }) {
    if (signal?.aborted) return {cancelled: true};
    if (!commandId) return { hit: await pushed(signal, limitMs) };
    const stop = root.CommandTracking.scope(signal);
    let late = false, uncertain = false, confirmedRow = null, settleRow;
    const row = new Promise((resolve) => { settleRow = resolve; });
    const decide = (command) => {
      const outcome = bus.outcome(command);
      if (outcome === 'REJECTED' || outcome === 'UNKNOWN_CLOSED') settleRow({ rejected: command });
      else if (outcome === 'CONFIRMED') { confirmedRow = command; if (late) settleRow({ confirmed: command }); }
      else if (outcome === 'UNCERTAIN' && !uncertain) { uncertain = true; onStatus('UNCERTAIN'); }
    };
    void followResult(commandId, {bus, deadlineMs: null, charId, signal: stop.signal, isCurrent, onUpdate: decide, until: bus.isTerminal});
    const state = root.CommandTracking.pastDeadline(async (ms, active) => {
      if (late && confirmedRow) return {confirmed: confirmedRow};
      const hit = await pushed(active, ms);
      return hit ? {hit} : null;
    }, {timeoutMs: limitMs, signal: stop.signal, isCurrent, onDeadline: () => {
      late = true;
      if (!uncertain) onStatus('CHECKING');
    }});
    const cancelled = new Promise(resolve => stop.signal.addEventListener('abort', () => resolve({cancelled: true}), {once: true}));
    try {
      return await Promise.race([state.then((result) => result ?? (stop.signal.aborted ? {cancelled: true} : !isCurrent() ? {} : new Promise(() => {}))), row, cancelled]);
    } finally { stop.abort(); }
  }
  // Native equipment_outcome_reason / player_mutation_outcome_reason (persistent_agent.cpp); other codes use the shared table.
  const ITEM_REASON_TEXT = Object.freeze({
    slot_conflict: '這個部位已穿著其他裝備，請先卸下原本的裝備', class_restricted: '目前的職業不能穿這件裝備',
    not_equippable: '這個道具目前無法穿上', already_equipped: '這件裝備已經穿在身上', not_equipped: '這件裝備目前沒有穿著',
    invalid_item: '找不到這個道具，背包可能已變動', item_not_found: '找不到這個道具，背包可能已變動',
    stale_inventory: '背包剛更新，請再操作一次', STALE_INVENTORY_GENERATION: '背包剛更新，請再操作一次',
    item_not_usable: '角色目前無法使用這個道具', card_not_card: '選擇的道具不是卡片', target_not_cardable: '這件裝備沒有可插卡的孔',
    target_not_identified: '裝備尚未鑑定，不能插卡', target_equipped: '裝備穿著中，請先卸下再插卡', no_free_card_slot: '這件裝備的卡片孔已滿',
    card_incompatible: '這張卡片不能插在這件裝備上', native_rejected: '伺服器拒絕了這次道具操作',
  });
  // W2 fix11 (review10 M4): a refusal the server answered over HTTP carries its own player sentence (reasonText). It is shown
  // only when the shared code table has nothing, and only if it is a short Chinese sentence: never an English code.
  function serverReasonText(command) {
    const text = String(command?.reasonText ?? '').trim();
    return text.length > 0 && text.length <= 80 && /[\u4e00-\u9fff]/.test(text) ? text : null;
  }
  function itemRefusalText(command) {
    if (root.StateDelta.commandOutcome(command) === 'UNKNOWN_CLOSED') return COMMAND_OUTCOME_TEXT.UNKNOWN_CLOSED;
    const code = String(command?.reasonCode ?? '').trim();
    return Object.hasOwn(ITEM_REASON_TEXT, code) ? ITEM_REASON_TEXT[code] : knownReasonText(code) ?? serverReasonText(command) ?? '伺服器拒絕了這次道具操作';
  }
  Object.assign(root.StateDelta, { pressLocked, heldPressNotice, createCommandReplay, followResult, settleAutomationCommand, raceItemCommand, itemRefusalText, serverReasonText });
})(globalThis);
