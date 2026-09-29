// Command terminal-state contract for validation tooling.
//
// Only CONFIRMED is success. QUEUED / ACCEPTED are pending. REJECTED, FAILED and
// ERROR are terminal rejections. UNCERTAIN is terminal and ambiguous: the tool
// keeps the original commandId and never resubmits. A poll timeout is reported
// as TIMEOUT with the same commandId; no command is ever retried automatically.

export const OUTCOME = Object.freeze({
  CONFIRMED: 'CONFIRMED',
  REJECTED: 'REJECTED',
  UNCERTAIN: 'UNCERTAIN',
  PENDING: 'PENDING',
  TIMEOUT: 'TIMEOUT',
  NOT_CREATED: 'NOT_CREATED',
});

const REJECTED_STATUSES = new Set(['REJECTED', 'FAILED', 'ERROR']);

export function findCommandId(value, depth = 0) {
  if (!value || typeof value !== 'object' || depth > 4) return null;
  if (typeof value.commandId === 'string' && value.commandId) return value.commandId;
  for (const child of Object.values(value)) {
    const found = findCommandId(child, depth + 1);
    if (found) return found;
  }
  return null;
}

export function classifyCommand(command) {
  const status = String(command?.status ?? '').toUpperCase();
  let outcome = OUTCOME.PENDING;
  if (status === 'CONFIRMED') outcome = OUTCOME.CONFIRMED;
  else if (REJECTED_STATUSES.has(status)) outcome = OUTCOME.REJECTED;
  else if (status === 'UNCERTAIN') outcome = OUTCOME.UNCERTAIN;
  return {
    commandId: command?.commandId ?? null,
    action: command?.action ?? null,
    status: status || null,
    outcome,
    terminal: outcome !== OUTCOME.PENDING,
    success: outcome === OUTCOME.CONFIRMED,
    reasonCode: command?.reasonCode ?? null,
    expectedRevision: command?.expectedRevision ?? null,
    resultingRevision: command?.resultingRevision ?? null,
    confirmedAt: command?.confirmedAt ?? null,
    receipt: command?.receipt ?? null,
  };
}

// readCommand(commandId) -> command object or null. Clock and sleep are
// injectable so tests stay deterministic.
export async function waitForTerminal(readCommand, commandId, options = {}) {
  const now = options.now ?? (() => Date.now());
  const sleep = options.sleep ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));
  const timeoutMs = options.timeoutMs ?? 30_000;
  const pollMs = options.pollMs ?? 500;
  if (!commandId)
    return { ...classifyCommand(null), commandId: null, outcome: OUTCOME.NOT_CREATED, terminal: true, polls: 0 };
  const started = now();
  let polls = 0;
  let last = null;
  let lastError = null;
  while (now() - started <= timeoutMs) {
    polls += 1;
    try {
      last = await readCommand(commandId);
    } catch (error) {
      lastError = error?.message ?? String(error);
    }
    const classified = classifyCommand(last ? { ...last, commandId } : { commandId });
    if (classified.terminal)
      return { ...classified, commandId, polls, elapsedMs: now() - started, lastError };
    await sleep(pollMs);
  }
  const pending = classifyCommand(last ? { ...last, commandId } : { commandId });
  return { ...pending, commandId, outcome: OUTCOME.TIMEOUT, terminal: false, success: false,
    polls, elapsedMs: now() - started, lastError };
}

// Submission ledger: one logical action maps to exactly one submission. A second
// submission for the same logical key is recorded and flagged, never hidden.
export class CommandLedger {
  constructor() {
    this.entries = [];
  }

  record(entry) {
    const row = { at: entry.at ?? Date.now(), ...entry };
    this.entries.push(row);
    return row;
  }

  duplicateSubmissions() {
    const seen = new Set();
    const duplicates = [];
    for (const entry of this.entries) {
      if (!entry.logicalKey) continue;
      if (seen.has(entry.logicalKey)) duplicates.push(entry);
      else seen.add(entry.logicalKey);
    }
    return duplicates;
  }

  toJSON() {
    return this.entries;
  }
}
