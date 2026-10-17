// G8L-211 W6-A: BEFORE baseline (replaced by the table in the next commit). It states what main does today, so the
// W6-A tests fail for the real reason: every push repaints the whole page synchronously (app.js applyStateBody),
// a stat command frame re-runs setCharacter (reconcilePendingStatCommands), there is no field table and nothing is
// known-not-drawn. Classic script, exposes globalThis.StateApply; nothing loads it.
(function (root) {
  const ALL = 'all';
  const STAT_KEYS = Object.freeze(['str', 'agi', 'vit', 'int', 'dex', 'luk']);
  const createOnceLog = () => () => true;
  root.StateApply = Object.freeze({ALL, STAT_KEYS, CELLS: {}, MODEL_CELLS: {}, NATIVE_FIELDS: {}, KNOWN_NOT_DRAWN: {}, CELL_LIMIT: 0,
    classifyNativeField: () => 'unknown',
    uncoveredNativeFields: names => [...new Set(names)],
    dirtyCells: () => ALL,
    commandCells: () => ALL,
    createApplyScheduler({paintAll = () => {}} = {}) {
      const stats = {frames: 0, flushes: 0, cells: 0, dropped: 0, wholePage: 0, overflow: 0};
      const flushAll = () => { stats.wholePage += 1; paintAll(); return true; };
      return {mark: () => flushAll(), flushAll, cancel() {}, pending: () => [], scheduled: () => false, stats};
    },
    createOnceLog});
})(globalThis);
