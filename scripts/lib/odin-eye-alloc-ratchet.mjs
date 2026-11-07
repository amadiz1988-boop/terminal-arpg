// G8L-211 B0 ratchet ledger: pure functions behind scripts/fixtures/odin-eye-alloc-baseline.json.
// The baseline only goes down for free. A rise needs ODIN_ALLOC_WRITE=1 plus ODIN_ALLOC_INCREASE_REASON="<one sentence, PR #n>";
// the reason, key, old value, new value and date are recorded in baseline.increases, and baseline.ceiling follows the new value.
// ceiling must always equal max(main measurement, every recorded increase), so an edit of the ceiling or of the ledger alone is red.
export const REASON_MIN = 12;
export const KEY_SEPARATOR = ':';
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const PR_NUMBER = /(?:#|\bPR\s*)\d+/i;

// null when the reason is acceptable, otherwise the first thing wrong with it.
export function reasonProblem(reason) {
  if (typeof reason !== 'string') return 'missing';
  const text = reason.trim();
  if (text.length === 0) return 'empty';
  if (text.length < REASON_MIN) return 'shorter than ' + REASON_MIN + ' characters';
  if (!PR_NUMBER.test(text)) return 'no PR number (write "#123" or "PR 123")';
  return null;
}

export const keyOf = (name, counter) => name + KEY_SEPARATOR + counter;
const zero = () => ({ counts: {}, bytes: 0 });
const valueOf = (entry, counter) => counter === 'bytes' ? entry.bytes ?? 0 : entry.counts?.[counter] ?? 0;
const countersOf = (...entries) => ['bytes', ...new Set(entries.flatMap(entry => Object.keys(entry?.counts ?? {})))];

// Measured vs recorded: `rose` is a new allocation (red), `fell` is an improvement that must be locked in (red until the baseline is lowered).
export function compare(now, base, ceiling) {
  const rose = [], fell = [];
  for (const k of new Set([...Object.keys(now.counts), ...Object.keys(base.counts)])) {
    const a = now.counts[k] ?? 0, b = base.counts[k] ?? 0, top = ceiling.counts[k] ?? 0;
    if (b > top) rose.push(`${k}: baseline ${b} is above the ceiling ${top}`);
    if (a > b) rose.push(`${k}: ${a} > baseline ${b}`);
    if (a < b) fell.push(`${k}: ${a} < baseline ${b}`);
  }
  if (base.bytes > ceiling.bytes) rose.push(`bytes: baseline ${base.bytes} is above the ceiling ${ceiling.bytes}`);
  if (now.bytes > base.bytes) rose.push(`bytes: ${now.bytes} > baseline ${base.bytes}`);
  if (now.bytes < base.bytes) fell.push(`bytes: ${now.bytes} < baseline ${base.bytes}`);
  return { rose, fell };
}

// Everything wrong with the ledger of a stored baseline; [] means every raised ceiling has a recorded, reasoned increase.
export function ledgerProblems(stored) {
  const problems = [];
  const { main = {}, baseline = {}, ceiling = {}, increases } = stored;
  if (!Array.isArray(increases)) return ['increases: not an array'];
  const reached = new Map();
  for (const [at, entry] of increases.entries()) {
    const id = `increases[${at}]`;
    const reason = reasonProblem(entry?.reason);
    if (reason) problems.push(`${id} ${entry?.key}: reason ${reason}`);
    if (typeof entry?.key !== 'string' || !entry.key.includes(KEY_SEPARATOR)) problems.push(`${id}: key is not "<case>${KEY_SEPARATOR}<counter>"`);
    if (!Number.isInteger(entry?.from) || !Number.isInteger(entry?.to) || !(entry.to > entry.from)) problems.push(`${id} ${entry?.key}: ${entry?.from} -> ${entry?.to} is not a rise`);
    if (!DATE.test(entry?.date ?? '')) problems.push(`${id} ${entry?.key}: date is not YYYY-MM-DD`);
    reached.set(entry?.key, Math.max(reached.get(entry?.key) ?? 0, entry?.to ?? 0));
  }
  for (const name of new Set([...Object.keys(baseline), ...Object.keys(ceiling), ...Object.keys(main)])) {
    if (!ceiling[name]) { problems.push(`${name}: no ceiling recorded`); continue; }
    for (const k of countersOf(main[name], baseline[name], ceiling[name])) {
      const origin = valueOf(main[name] ?? zero(), k), top = valueOf(ceiling[name], k);
      const expected = Math.max(origin, reached.get(keyOf(name, k)) ?? 0);
      if (top !== expected) problems.push(`${keyOf(name, k)}: ceiling ${top} but the main measurement ${origin} plus the recorded increases give ${expected}`);
    }
  }
  return problems;
}

// The baseline file after ODIN_ALLOC_WRITE=1. Lower values are taken as they are; every rise over the baseline throws unless it has a valid reason.
export function planWrite(stored, results, { reason, date }) {
  const next = { ...stored, baseline: { ...stored.baseline }, ceiling: JSON.parse(JSON.stringify(stored.ceiling ?? stored.main)), increases: [...(stored.increases ?? [])] };
  for (const [name, now] of Object.entries(results)) {
    const base = stored.baseline[name] ?? zero();
    const top = next.ceiling[name] = { counts: { ...next.ceiling[name]?.counts }, bytes: next.ceiling[name]?.bytes ?? 0 };
    for (const k of countersOf(now, base)) {
      const a = valueOf(now, k), b = valueOf(base, k);
      if (a <= b) continue;
      const problem = reasonProblem(reason);
      if (problem) throw new Error(`${keyOf(name, k)} rose ${b} -> ${a}: set ODIN_ALLOC_INCREASE_REASON="<one sentence, PR #n>" to raise the baseline (${problem})`);
      next.increases.push({ key: keyOf(name, k), from: b, to: a, reason: reason.trim(), date });
      if (k === 'bytes') top.bytes = Math.max(top.bytes, a); else top.counts[k] = Math.max(top.counts[k] ?? 0, a);
    }
    next.baseline[name] = now;
  }
  return next;
}
