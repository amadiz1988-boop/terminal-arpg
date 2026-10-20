// G8L-211 W-NEXTDEST page half (PLAN g211-supply-next-dest §3.2, §4.1; DECISIONS 2026-10-20 補給中按彩虹橋 / PLAN §8 裁定 4).
// Classic script loaded before app.js. A rainbow-bridge press during a supply is ONE accepted command; Native decides and its terminal comes back as a
// push (the command bus). Nothing here fetches, polls or keeps a timer of its own: the only deadline is followResult's (結果確認中, then it keeps listening).
//  - predicts(state, availability): the page's prediction that a press during a supply is Native-decided (the server switch from /api/farm-map-availability AND
//    Native's pushed journey, derived.nextDestination = PHASE dest, the same signal the server routes by); it only words the confirm box and picks the early
//    wait's deadline, the answer of the server decides the flow.
//  - settle(): follows the command to its terminal: CONFIRMED -> "補給完成後會前往 X"; REJECTED -> throws Error(reasonCode) for the normal refusal text.
//  - stageText(): the supply window line, with the sentence while the player's destination is set (by:"player" only).
(function (root) {
  const SET_REASONS = new Set(['NEXT_DESTINATION_SET', 'NEXT_DESTINATION_UNCHANGED']);
  const ARRIVAL_DEADLINE_MS = 30000;
  const hasHan = (value) => /[㐀-鿿]/u.test(String(value ?? ''));
  const sentence = (name) => `補給完成後會前往 ${name}`;
  // A map name the player can read; an unknown map never shows its code.
  const named = (map, nameOf) => { const name = nameOf?.(map); return hasHan(name) ? name : '指定的地圖'; };
  // The codes whose wording for a Native-decided press differs from the route-blocker table of app.js (that table is the old flow's: "the chosen map was
  // kept"). Native's R0 for a press keeps nothing (the journey ended before the press, so Native took its farm_interrupt branch), so these say "press again".
  // Only a Native-decided press uses this (settle() marks the error); the old path keeps its table (review m2/m3).
  const OWN_TEXT = Object.freeze({
    SUPPLY_REQUIRED: '現在需要先補給，請再按一次傳送。',
    SUPPLY_PREFLIGHT_UNAVAILABLE: '補給狀態暫時無法確認，請稍後再按一次傳送。',
    SUPPLY_HOME_REQUIRED: '請先設定有效的儲存主城，再按一次傳送。',
    SUPPLY_SERVICE_UNAVAILABLE: '城內服務暫時無法使用，請稍後再按一次傳送。',
    SUPPLY_POLICY_UNAVAILABLE: '補給規則暫時無法確認，請稍後再按一次傳送。',
  });

  // Same shape test as the server's route (next-destination.mjs journeyPending): Native pushed a pending journey's destination.
  const journeyPending = (state) => { const dest = state?.derived?.nextDestination; return Boolean(dest) && typeof dest === 'object' && !Array.isArray(dest) && typeof dest.map === 'string' && dest.map.length > 0; };
  const predicts = (state, availability) => availability?.nativeNextDestination === true && journeyPending(state);
  // A press during a supply may wait minutes for the arrival (no 30-second 結果確認中 for that wait); the command's own wait (settle) keeps its deadline.
  const arrivalDeadline = (predicted) => (predicted ? null : ARRIVAL_DEADLINE_MS);
  const accepted = (result) => result?.reason === 'WORLD_MAP_NEXT_DESTINATION_QUEUED';
  const confirmText = (name) => `目前正在補給，不會中斷。補給完成後會前往 ${name} 掛機。`;
  const townConfirmText = (name) => `會中斷目前的補給，立刻前往 ${name}。`;
  const derivedSentence = (derived, nameOf) => {
    const dest = derived?.nextDestination;
    return dest && dest.by === 'player' && typeof dest.map === 'string' ? sentence(named(dest.map, nameOf)) : null;
  };
  const stageText = (base, derived, nameOf) => {
    const text = derivedSentence(derived, nameOf);
    return text ? `${base}　${text}` : base;
  };
  const resultSentence = (row, nameOf) => {
    const map = row?.receipt?.nextMap;
    return row?.status === 'CONFIRMED' && SET_REASONS.has(row.reasonCode) && typeof map === 'string' ? sentence(named(map, nameOf)) : null;
  };
  // A promise nobody awaits any more must not become an unhandled rejection.
  const quiet = (promise) => { promise.catch(() => {}); return promise; };
  const reasonText = (code) => (Object.hasOwn(OWN_TEXT, code) ? OWN_TEXT[code] : undefined);

  async function settle({ commandId, charId, map = null, nameOf, show, isCurrent = () => true, signal = null }) {
    const bus = root.StateDelta.commands;
    const row = await root.StateDelta.followResult(commandId, { charId, deadlineMs: ARRIVAL_DEADLINE_MS, isCurrent, signal,
      onDeadline: () => show(root.StateDelta.COMMAND_OUTCOME_TEXT.CHECKING), until: (candidate) => bus.isTerminal(candidate) });
    if (!row) return null; // the screen moved on (another character, logged out)
    if (row.status === 'CONFIRMED') {
      // Only Native's "next destination set" says the sentence; any other CONFIRMED row (a plain teleport Native decided) is a move that the pushed
      // map / phase show by themselves.
      if (SET_REASONS.has(row.reasonCode)) show(resultSentence(row, nameOf) ?? sentence(named(map, nameOf)));
      return row;
    }
    throw Object.assign(new Error(row.reasonCode || 'WORLD_MAP_TELEPORT_REJECTED'), { code: row.reasonCode || null, nativeDecided: true });
  }
  // The POST answer was lost: a press predicted to be Native-decided still has its command to follow (the pushed terminal closes it); any other press keeps
  // waiting for the arrival, as before.
  const afterLostPost = (predicted, arrivalPromise) => (predicted ? { reason: 'WORLD_MAP_NEXT_DESTINATION_QUEUED' } : arrivalPromise.then((arrival) => ({ arrival })));
  // The farm-map press after the POST answered: a Native-decided answer plays no teleport film and waits for no arrival (it can take minutes).
  async function finishPress({ result, arrivalWait, confirm, presentation, ...rest }) {
    if (!accepted(result)) return false;
    arrivalWait.abort();
    confirm.classList.add('hidden');
    presentation.preflightRejected();
    await settle(rest);
    return true;
  }
  root.NextDestinationUi = { journeyPending, predicts, afterLostPost, arrivalDeadline, accepted, confirmText, townConfirmText, derivedSentence, stageText, resultSentence, quiet,
    reasonText, settle, finishPress, SUBMIT_TEXT: '設定為下一個掛機地圖' };
})(globalThis);
