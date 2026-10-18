// G8L-211 W2-B: command replay (C8) and the hunt/stop settle, split out of state-delta.js (R5 800-line limit). Classic script
// loaded right after state-delta.js; it adds createCommandReplay, followResult, settleAutomationCommand, raceItemCommand and
// itemRefusalText to globalThis.StateDelta.
(function (root) {
  const {COMMAND_OUTCOME_TEXT, automationReasonText, knownReasonText} = root.StateDelta;
  // C8 (§9.2): one read of every pending command when results may have been lost: (1) the first accepted full after each open(),
  // (2) an accepted full with a new epoch (once per connection generation and epoch), (3) a full marked cr:1 (command frames were
  // dropped while congested; once per drain), and a command frame with lost>0 (C9). read(charId, commandId) is one GET whose row
  // goes to deliver. A 503 waits its Retry-After once, and only if the id still has an observer (inside the waiter's deadline).
  function createCommandReplay({ bus, read, charId, setTimer = setTimeout, maxRetryMs = 10_000 }) {
    let generation = 0, firstFull = false, lastEpoch = null, replayedFor = null;
    async function readOne(id, retried = false) {
      const cid = bus.charOf(id) ?? charId();
      if (!Number.isSafeInteger(cid) || cid <= 0) return;
      try { const command = await read(cid, id); if (command) bus.deliver({ command }); } catch (error) {
        const wait = Number(error?.retryAfterMs);
        if (retried || error?.status !== 503 || !Number.isFinite(wait) || wait < 0 || wait > maxRetryMs) return;
        setTimer(() => { if (bus.pending().includes(id)) void readOne(id, true); }, wait);
      }
    }
    const replay = () => { const ids = bus.pending(); for (const id of ids) void readOne(id); return ids.length; };
    return {
      opened() { generation += 1; firstFull = true; },
      full(data) { // an accepted full; returns the number of reads started
        const epoch = typeof data?.epoch === 'string' ? data.epoch : null, key = `${generation}:${epoch}`;
        const epochChanged = lastEpoch !== null && epoch !== null && epoch !== lastEpoch, first = firstFull;
        firstFull = false;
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
  async function followResult(commandId, {charId = null, deadlineMs, until, onUpdate = null, onDeadline = () => {}, isCurrent = () => true,
    bus = root.StateDelta.commands}) {
    const options = {charId, onUpdate, ...(until ? {until} : {})};
    const first = await bus.wait(commandId, {...options, timeoutMs: deadlineMs});
    if (first || !isCurrent()) return first;
    onDeadline();
    return bus.wait(commandId, {...options, timeoutMs: null});
  }
  // Follow only the original command bus entry; a result may precede its POST response. C4: the pushed row carries no
  // controller; the pushed live fields settle the controls. UNCERTAIN stops waiting but keeps an observer for a later result.
  async function settleAutomationCommand(command, {isCurrent, applyController, sync, query}) {
    if (!command?.commandId) return true;
    const bus = root.StateDelta.commands;
    query('#automationNotice').textContent = '已送出，等待遊戲伺服器確認';
    const settled = bus.isSettled(command) ? command
      : await followResult(command.commandId, {bus, until: bus.isSettled, charId: command.charId, deadlineMs: 60_000, isCurrent,
        onDeadline: () => { query('#automationNotice').textContent = COMMAND_OUTCOME_TEXT.CHECKING; sync(); }});
    if (!isCurrent() || !settled) return false;
    applyController(settled?.controller);
    sync();
    const outcome = bus.outcome(settled);
    if (outcome === 'UNCERTAIN') {
      void bus.wait(command.commandId, {timeoutMs: null, charId: command.charId}).then(final => {
        if (!final || !isCurrent()) return;
        sync(); const later = bus.outcome(final);
        query('#automationNotice').textContent = later === 'CONFIRMED' ? '遊戲伺服器已確認掛機指令' : COMMAND_OUTCOME_TEXT[later] ?? automationReasonText(final.reasonCode ?? final.status);
      });
      throw Object.assign(new Error(COMMAND_OUTCOME_TEXT.UNCERTAIN), {status: 409});
    }
    if (outcome === 'UNKNOWN_CLOSED') throw Object.assign(new Error(COMMAND_OUTCOME_TEXT.UNKNOWN_CLOSED), {status: 409});
    if (outcome !== 'CONFIRMED') throw Object.assign(new Error(automationReasonText(settled.reasonCode || settled.status)), {status: 409, reasonCode: settled.reasonCode || settled.status});
    query('#automationNotice').textContent = '遊戲伺服器已確認掛機指令';
    return true;
  }
  // W2 fix3 (整合預演 r2 §3, 鐵律 8): an item action (use / equip / unequip / card) also follows its pushed command row. A REJECTED or
  // closed row ends the wait at once with its plain reason; the pushed inventory still confirms. W2 fix4 (中控決定): pushed(signal,
  // limitMs) is the state wait; its limit passing is neither a refusal nor a rollback: onStatus('CHECKING') (or 'UNCERTAIN' when the
  // row says so), then the state wait continues with no timer, and a CONFIRMED row now ends it too ({confirmed}). The command
  // observer is released either way.
  async function raceItemCommand({ commandId, charId, pushed, onStatus = () => {}, isCurrent = () => true, limitMs = 7000,
    bus = root.StateDelta.commands }) {
    if (!commandId) return { hit: await pushed(null, limitMs) };
    const stop = new AbortController();
    let late = false, uncertain = false, confirmedRow = null, settleRow;
    const row = new Promise((resolve) => { settleRow = resolve; });
    const decide = (command) => {
      const outcome = bus.outcome(command);
      if (outcome === 'REJECTED' || outcome === 'UNKNOWN_CLOSED') settleRow({ rejected: command });
      else if (outcome === 'CONFIRMED') { confirmedRow = command; if (late) settleRow({ confirmed: command }); }
      else if (outcome === 'UNCERTAIN' && !uncertain) { uncertain = true; onStatus('UNCERTAIN'); }
    };
    void bus.wait(commandId, { timeoutMs: null, charId, signal: stop.signal, onUpdate: decide, until: bus.isTerminal });
    const state = (async () => {
      const hit = await pushed(stop.signal, limitMs);
      if (hit || stop.signal.aborted) return hit ? { hit } : null;
      late = true;
      if (confirmedRow) return { confirmed: confirmedRow };
      if (!isCurrent()) return {}; // the scope is gone (another character): stop observing
      if (!uncertain) onStatus('CHECKING');
      const later = await pushed(stop.signal, null);
      return later ? { hit: later } : null;
    })();
    try {
      return await Promise.race([state.then((result) => result ?? new Promise(() => {})), row]);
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
  function itemRefusalText(command) {
    if (root.StateDelta.commandOutcome(command) === 'UNKNOWN_CLOSED') return COMMAND_OUTCOME_TEXT.UNKNOWN_CLOSED;
    const code = String(command?.reasonCode ?? '').trim();
    return Object.hasOwn(ITEM_REASON_TEXT, code) ? ITEM_REASON_TEXT[code] : knownReasonText(code) ?? '伺服器拒絕了這次道具操作';
  }
  Object.assign(root.StateDelta, { createCommandReplay, followResult, settleAutomationCommand, raceItemCommand, itemRefusalText });
})(globalThis);
