// G8L-211 W2-B: command replay (C8) and the hunt/stop settle, split out of state-delta.js (R5 800-line limit). Classic script
// loaded right after state-delta.js; it adds createCommandReplay and settleAutomationCommand to globalThis.StateDelta.
(function (root) {
  const {COMMAND_OUTCOME_TEXT, automationReasonText} = root.StateDelta;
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
  // Follow only the original command bus entry; a result may precede its POST response. C4: the pushed row carries no
  // controller; the pushed live fields settle the controls. UNCERTAIN stops waiting but keeps an observer for a later result.
  async function settleAutomationCommand(command, {isCurrent, applyController, sync, query}) {
    if (!command?.commandId) return true;
    const bus = root.StateDelta.commands;
    query('#automationNotice').textContent = '已送出，等待遊戲伺服器確認';
    const settled = bus.isSettled(command) ? command
      : await bus.wait(command.commandId, {until: bus.isSettled, charId: command.charId});
    if (!isCurrent()) return false;
    applyController(settled?.controller);
    sync();
    if (!settled) throw new Error('尚未收到遊戲伺服器確認，指令狀態未定');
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
  Object.assign(root.StateDelta, { createCommandReplay, settleAutomationCommand });
})(globalThis);
