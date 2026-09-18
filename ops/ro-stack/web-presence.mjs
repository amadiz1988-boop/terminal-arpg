// Web presence model for the player Web entrypoint.
//
// These are intentionally separate concepts and must never collapse into a
// single "online" boolean:
//   WEB_LOGGED_IN : a valid web session exists (login event)
//   WEB_ACTIVE    : a Web request/heartbeat happened recently
//   WEB_VIEWING   : browser page open and sending a fresh heartbeat
//                   (VISIBLE / BACKGROUND)
//   GAME_ACTIVE   : character is active in the game (owned elsewhere)
//
// A valid session does NOT mean the player is currently viewing the Web.
// Presence is derived only from an explicit presentation heartbeat plus its
// age, so a leftover session can never masquerade as live viewing.

export const WEB_PRESENCE_FRESH_MS = 75_000;
export const WEB_PRESENCE_RECENT_MS = 600_000;

export function deriveWebPresence(options = {}) {
  const now = Number(options.now ?? Date.now());
  const lastPresenceState = String(options.lastPresenceState ?? '');
  const presenceUpdatedAt = Number(options.presenceUpdatedAt) || 0;
  const lastWebActivityAt = Number(options.lastWebActivityAt) || 0;
  const freshMs = Number(options.freshMs ?? WEB_PRESENCE_FRESH_MS);
  const recentMs = Number(options.recentMs ?? WEB_PRESENCE_RECENT_MS);
  if (
    (lastPresenceState === 'VISIBLE' || lastPresenceState === 'BACKGROUND') &&
    presenceUpdatedAt > 0 &&
    now - presenceUpdatedAt <= freshMs
  )
    return lastPresenceState;
  if (lastWebActivityAt > 0 && now - lastWebActivityAt <= recentMs)
    return 'RECENT';
  return 'OFFLINE';
}

// Multi-tab / multi-device precedence: any fresh VISIBLE heartbeat wins over
// fresh BACKGROUND heartbeats. Stale heartbeats are ignored here and degrade
// to RECENT / OFFLINE through deriveWebPresence.
export function aggregateWebPresence(viewers, now = Date.now(), options = {}) {
  const freshMs = Number(options.freshMs ?? WEB_PRESENCE_FRESH_MS);
  const recentMs = Number(options.recentMs ?? WEB_PRESENCE_RECENT_MS);
  let state = '';
  let at = 0;
  for (const entry of viewers) {
    if (!entry) continue;
    const entryState = String(entry.state ?? '');
    const entryAt = Number(entry.at) || 0;
    if (entryState !== 'VISIBLE' && entryState !== 'BACKGROUND') continue;
    if (entryAt <= 0 || now - entryAt > recentMs) continue;
    if (now - entryAt > freshMs) continue;
    if (entryState === 'VISIBLE') {
      state = 'VISIBLE';
      at = Math.max(at, entryAt);
    } else if (state !== 'VISIBLE') {
      state = 'BACKGROUND';
      at = Math.max(at, entryAt);
    }
  }
  return { state, at };
}
