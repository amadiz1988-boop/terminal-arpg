// G8L-211 W-NEXTDEST page half (PLAN g211-supply-next-dest §3.2, §4.1; DECISIONS 2026-10-20 補給中按彩虹橋 / PLAN §8 裁定 4).
// Classic script loaded before app.js. A rainbow-bridge press during a supply is ONE accepted command; Native decides and its terminal comes back as a
// push (the command bus). Nothing here fetches, polls or keeps a timer of its own: the only deadline is followResult's (結果確認中, then it keeps listening).
//  - supplying(state): the page's prediction from the pushed phase (confirm text, whether the 30-second arrival wait applies); the answer decides the flow.
//  - settle(): follows the command to its terminal: CONFIRMED -> "補給完成後會前往 X"; REJECTED -> throws Error(reasonCode) for the normal refusal text.
//  - stageText(): the supply window line, with the sentence while the player's destination is set (by:"player" only).
(function (root) {
  const SUPPLY_PHASES = new Set(['SUPPLY', 'INVENTORY_MAINTENANCE', 'RETURN_TO_FARM',
    'DEATH_TOWN_MAINTENANCE', 'DEATH_RETURN_IN_PROGRESS', 'DEATH_RETURN_WAITING_COOLDOWN']);
  const SET_REASONS = new Set(['NEXT_DESTINATION_SET', 'NEXT_DESTINATION_UNCHANGED']);
  const ARRIVAL_DEADLINE_MS = 30000;
  const hasHan = (value) => /[㐀-鿿]/u.test(String(value ?? ''));
  const sentence = (name) => `補給完成後會前往 ${name}`;
  // A map name the player can read; an unknown map never shows its code.
  const named = (map, nameOf) => { const name = nameOf?.(map); return hasHan(name) ? name : '指定的地圖'; };
  // The only code whose press-path wording differs from the route-blocker table of app.js: a REJECTED SUPPLY_REQUIRED is Native's R0 for a press that
  // reached a farm needing supply (nothing was kept), not the blocker that says the chosen map was kept.
  const OWN_TEXT = Object.freeze({ SUPPLY_REQUIRED: '現在需要先補給，請再按一次傳送。' });

  const supplying = (state) => SUPPLY_PHASES.has(state?.derived?.runtimePhase);
  const arrivalDeadline = (state) => (supplying(state) ? null : ARRIVAL_DEADLINE_MS);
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
      show(resultSentence(row, nameOf) ?? (map ? sentence(named(map, nameOf)) : '已設定補給完成後的目的地'));
      return row;
    }
    throw Object.assign(new Error(row.reasonCode || 'WORLD_MAP_TELEPORT_REJECTED'), { code: row.reasonCode || null });
  }
  // The farm-map press after the POST answered: a Native-decided answer plays no teleport film and waits for no arrival (it can take minutes).
  async function finishPress({ result, arrivalWait, confirm, presentation, ...rest }) {
    if (!accepted(result)) return false;
    arrivalWait.abort();
    confirm.classList.add('hidden');
    presentation.preflightRejected();
    await settle(rest);
    return true;
  }
  root.NextDestinationUi = { supplying, arrivalDeadline, accepted, confirmText, townConfirmText, derivedSentence, stageText, resultSentence, quiet,
    reasonText, settle, finishPress, SUBMIT_TEXT: '設定為下一個掛機地圖' };
})(globalThis);
