// G8L-211 move direct W1 (g211-move-direct-plan PLAN A′ §3): explore_move goes to Native over the notify hub (MOVE line + UDP
// PA_HUB_V1 read hint), 0 SQL, like rAthena clif_parse_WalkToXY (clif.cpp:11407-11453: memory checks, unit_walktoxy, no SQL, no
// per-request answer). Only when this Dashboard's switch is on AND the hub of the current connection declared MOVE (CAPS MOVE,
// Native PERSISTENT_AGENT_MOVE_DIRECT=1); otherwise the incumbent DB path runs unchanged and the fallback is logged on each change.
// route(): 'db' = take the DB path, 'sent' = written to the hub (answer 202), 'busy' = declared but the node is blocked (answer 503).
// Memory counters only (12/05 ruling §6-1: no DB record).
const TOKEN = /^[A-Za-z0-9._:-]{1,64}$/; // the hub's valid_token (notify_tcp.hpp), as SUB
export const MOVE_N_MAX = 4294967295;

export function createMoveDirect({ enabled = process.env.PERSISTENT_AGENT_MOVE_DIRECT === '1', relay = () => null, log = console.warn } = {}) {
  const counts = { sent: 0, busy: 0, undeclared: 0, unfit: 0 };
  let declared = null;
  function route(charId, body) {
    if (!enabled) return 'db';
    const hub = relay();
    const on = hub?.moveDirect === true;
    if (on !== declared) {
      declared = on;
      log(on ? 'PA_MOVE_DIRECT on: the Native hub declared MOVE' : 'PA_MOVE_DIRECT fallback to DB: the Native hub has not declared MOVE (CAPS)');
    }
    if (!on) { counts.undeclared += 1; return 'db'; }
    // A page without n (an older cached script) or a token the hub would not parse keeps the DB path. The caller already refused (422) a
    // viewerToken that is not a 1..128 string and a dir outside 0..7 (dashboard.mjs explore_move payload).
    const n = body.n, dir = body.dir, token = body.viewerToken;
    if (!(Number.isSafeInteger(n) && n >= 1 && n <= MOVE_N_MAX) || !TOKEN.test(token)) { counts.unfit += 1; return 'db'; }
    if (!hub.sendMove(charId, token, n, dir === undefined ? '-' : dir)) { counts.busy += 1; return 'busy'; }
    counts.sent += 1;
    return 'sent';
  }
  return { route, stats: () => ({ enabled, declared: declared === true, ...counts }) };
}
