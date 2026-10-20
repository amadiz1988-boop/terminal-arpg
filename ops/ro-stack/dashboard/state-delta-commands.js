// G8L-211 W2-B: command replay (C8) and the hunt/stop settle, split out of state-delta.js (R5 800-line limit). Classic script
// loaded right after state-delta.js; it adds createCommandReplay, followResult, settleAutomationCommand, raceItemCommand and
// itemRefusalText to globalThis.StateDelta.
(function (root) {
  const {COMMAND_OUTCOME_TEXT, automationReasonText, knownReasonText} = root.StateDelta;
  // C8 (§9.2): one read of every pending command when results may have been lost: (1) the first accepted full after each open(),
  // (2) an accepted full with a new epoch (once per connection generation and epoch), (3) a full marked cr:1 (an older server's
  // mark for command frames it dropped while congested; since G8L-211 P0 it closes that viewer instead, so this is case (1)), and a command frame with lost>0 (C9). read(charId, commandId) is one GET whose row
  // goes to deliver. A 503 waits its Retry-After once, and only if the id still has an observer (inside the waiter's deadline).
  function createCommandReplay({ bus, read, charId, setTimer = setTimeout, clearTimer = clearTimeout, maxRetryMs = 10_000 }) {
    let generation = 0, firstFull = false, lastEpoch = null, replayedFor = null;
    const timers = new Set();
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
    };
    async function readOne(id, retried = false, active = lifecycle) {
      if (active.signal.aborted) return;
      const cid = bus.charOf(id) ?? charId(), writer = root.stateWriter, token = writer?.token();
      const current = () => active === lifecycle && !active.signal.aborted && (!writer ||
        root.stateWriter === writer && writer.token() === token && writer.isCurrent?.() !== false);
      if (!Number.isSafeInteger(cid) || cid <= 0) return;
      try {
        const command = await read(cid, id, {signal: active.signal});
        if (current() && command) bus.deliver({ command });
      } catch (error) {
        const wait = Number(error?.retryAfterMs);
        if (!current() || retried || error?.status !== 503 || !Number.isFinite(wait) || wait < 0 || wait > maxRetryMs) return;
        let timer, fired = false;
        timer = setTimer(() => {
          fired = true; timers.delete(timer);
          if (current() && bus.pending().includes(id)) void readOne(id, true, active);
        }, Math.max(1, wait));
        if (!fired) timers.add(timer);
      }
    }
    const replay = () => { if (lifecycle.signal.aborted) return 0; const ids = bus.pending(); for (const id of ids) void readOne(id); return ids.length; };
    return {
      closed,
      opened() { closed(); lifecycle = nextScope(); generation += 1; firstFull = true; },
      full(data) { // an accepted full; returns the number of reads started
        const epoch = typeof data?.epoch === 'string' ? data.epoch : null, key = `${generation}:${epoch}`;
        const epochChanged = lastEpoch !== null && epoch !== null && epoch !== lastEpoch, first = firstFull;
        firstFull = false;
        if (epochChanged) {closed(); lifecycle = nextScope();}
        if (epoch !== null) lastEpoch = epoch;
        if ((first || epochChanged) && replayedFor !== key) { replayedFor = key; return replay(); }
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
  // W1 hotfix (smoke 150128): the refusal a hunt press just got (the plain text of Native's REJECTED push) stays on #automationNotice while the
  // character is still in standby. Only leaving standby (farming, supply, a task, offline, another character) or the next press clears it; a
  // stream event alone must not (it used to wipe the text 9 ms after it was drawn). One character's text, in memory, never read back.
  // W1 fix4 (中控裁定, review2 MINOR): latestPress is the commandId of the latest press; a result of any older press (late or not) draws
  // nothing on #automationNotice, holds nothing and throws nothing to the caller that would draw it.
  // W1 fix5 (review R4/R5): leaving standby (left counts it) also retires a press still observing after UNCERTAIN; a page restore that
  // re-enters an older press's wait is not a new press (pressed: the last 32 press ids, oldest dropped) and takes nothing back.
  let held = null, latestPress = null, left = 0;
  const pressed = new Set();
  function holdPressNotice(charId, text) { held = text ? {charId: Number(charId), text: String(text)} : null; }
  function heldPressNotice(state, leaving) {
    if (leaving || state?.running) { held = null; left += 1; }
    else if (held && Number(state?.character?.charId) !== held.charId) held = null;
    return held?.text;
  }
  // Follow only the original command bus entry; a result may precede its POST response. C4: the pushed row carries no
  // controller; the pushed live fields settle the controls. UNCERTAIN stops waiting but keeps an observer for a later result.
  async function settleAutomationCommand(command, {isCurrent, applyController, sync, query}) {
    if (!command?.commandId) return true;
    const bus = root.StateDelta.commands;
    if (!pressed.has(command.commandId)) { // a new press: the last refusal is history
      holdPressNotice(null); latestPress = command.commandId; pressed.add(command.commandId);
      if (pressed.size > 32) pressed.delete(pressed.values().next().value);
    }
    const latest = () => latestPress === command.commandId;
    query('#automationNotice').textContent = '已送出，等待遊戲伺服器確認';
    const settled = bus.isSettled(command) ? command
      : await followResult(command.commandId, {bus, until: bus.isSettled, charId: command.charId, deadlineMs: 60_000, isCurrent,
        onDeadline: () => { if (!latest()) return; query('#automationNotice').textContent = COMMAND_OUTCOME_TEXT.CHECKING; sync(); }});
    if (!isCurrent() || !settled) return false;
    if (!latest()) return true; // settled, but a newer press owns the notice now
    applyController(settled?.controller);
    sync();
    const outcome = bus.outcome(settled);
    if (outcome === 'UNCERTAIN') {
      const standby = left;
      void followResult(command.commandId, {deadlineMs: null, charId: command.charId, isCurrent}).then(final => {
        if (!final || !isCurrent() || !latest() || left !== standby) return;
        sync(); const later = bus.outcome(final);
        const text = later === 'CONFIRMED' ? '遊戲伺服器已確認掛機指令' : COMMAND_OUTCOME_TEXT[later] ?? automationReasonText(final.reasonCode ?? final.status);
        // W1 fix3 (review m-5): a refusal that follows UNCERTAIN is a refusal too (this is still the latest press).
        if (later === 'REJECTED') holdPressNotice(final.charId ?? command.charId, text);
        query('#automationNotice').textContent = text;
      });
      throw Object.assign(new Error(COMMAND_OUTCOME_TEXT.UNCERTAIN), {status: 409});
    }
    if (outcome === 'UNKNOWN_CLOSED') throw Object.assign(new Error(COMMAND_OUTCOME_TEXT.UNKNOWN_CLOSED), {status: 409});
    if (outcome !== 'CONFIRMED') {
      const text = automationReasonText(settled.reasonCode || settled.status);
      holdPressNotice(settled.charId ?? command.charId, text); // a refusal is a result: it stays while the character is still in standby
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
  Object.assign(root.StateDelta, { holdPressNotice, heldPressNotice, createCommandReplay, followResult, settleAutomationCommand, raceItemCommand, itemRefusalText, serverReasonText });
})(globalThis);
