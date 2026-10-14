// Stat-point helpers for app.js (classic script, loaded before it).
// Cap: rAthena conf/battle/player.conf:114 max_parameter=99 covers novice, 1st/2nd,
// non-trans and non-baby jobs (job ids 0..25). Trans, baby, 3rd and extended
// classes use other caps (80/117/130), so an unknown job returns null and Native
// stays the only authority; 130 is the highest configured cap.
const statCapHighest = 130;
const statStaleRetryLimit = 8;
const statRejectionTexts = {
  insufficient_points: '能力點數不足',
  stat_cap_reached: '能力值已達上限',
};
function statCapForJob(jobId) {
  return jobId !== null && jobId !== undefined && jobId !== '' &&
    Number.isInteger(Number(jobId)) && Number(jobId) >= 0 && Number(jobId) <= 25
    ? 99
    : statCapHighest;
}
// Rapid clicks race the live revision. A stale_revision outcome is resent with a
// fresh commandId (the server re-reads the revision) instead of reaching the player.
async function statStaleBackoff(intent) {
  intent.staleRetries = (intent.staleRetries ?? 0) + 1;
  if (intent.staleRetries > statStaleRetryLimit) return false;
  intent.commandId = crypto.randomUUID();
  await new Promise((resolve) => setTimeout(resolve, 60 * intent.staleRetries));
  return true;
}
// Follows the Native command to a terminal state. Returns 'retry' for a stale
// revision, throws for any other rejection, and otherwise lets the live readback decide.
async function settleStatCommand(command, intent, timeoutMs = 4000) {
  const deadline = Date.now() + timeoutMs;
  let receipt = command;
  while (!['CONFIRMED', 'REJECTED', 'FAILED', 'CANCELLED'].includes(receipt.status)) {
    if (Date.now() >= deadline) return null;
    await new Promise((resolve) => setTimeout(resolve, 80));
    try {
      receipt = (await api(
        `/api/ro/agents/${command.charId}/ownership/commands/${command.commandId}`,
      )).command ?? receipt;
    } catch {
      // Keep polling until the deadline; the live readback still decides.
    }
  }
  if (receipt.status === 'CONFIRMED') return null;
  if (receipt.reasonCode === 'stale_revision' && (await statStaleBackoff(intent)))
    return 'retry';
  const rejection = new Error(
    statRejectionTexts[receipt.reasonCode] ?? '伺服器未接受此次配點',
  );
  rejection.payload = { reason: receipt.reasonCode };
  throw rejection;
}
