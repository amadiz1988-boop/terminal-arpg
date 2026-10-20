// G8L-211 TT: in-memory stand-in for the command table + a statement log. It models the one DB semantic the admission path
// depends on (INSERT IGNORE keyed by command_id returns affected rows '1', then '0' for a duplicate; the real call is
// `INSERT IGNORE ...; SELECT ROW_COUNT();` = ONE statement) and it is never looser than the database: nothing it does not
// model succeeds silently. Statements are classified so a check can say "exactly 1 write, 0 world reads".
const COMMAND_TABLE = 'persistent_agent_command';
const tableOf = text => /\b(?:FROM|INTO|UPDATE|JOIN)\s+`?([a-z_][a-z0-9_]*)`?/i.exec(text)?.[1]?.toLowerCase() ?? null;

export function createMemoryDb() {
  const rows = new Map();
  const log = [];
  return {
    rows, log,
    // Same shape as dashboard.mjs sql(): resolves to the text of the last result.
    async sql(statement, params = []) {
      const text = String(statement);
      const table = tableOf(text);
      if (/^\s*(INSERT|UPDATE|DELETE|REPLACE|ALTER|CREATE)\b/i.test(text)) {
        let result = '1', action = null, commandId = null;
        if (table === COMMAND_TABLE && /^\s*INSERT\s+IGNORE\b/i.test(text)) {
          const values = /VALUES\s*\(\s*'([^']*)'\s*,\s*(\d+)\s*,\s*'([^']*)'/i.exec(text);
          commandId = values?.[1] ?? null; action = values?.[3] ?? null;
          if (rows.has(commandId)) result = '0'; else rows.set(commandId, { commandId, charId: Number(values?.[2]), action });
        }
        log.push({ kind: 'write', table, action, commandId, text, params, result });
        return result;
      }
      log.push({ kind: table === COMMAND_TABLE ? 'commandRead' : 'worldRead', table, text, params });
      return '';
    },
    reset() { rows.clear(); log.length = 0; },
    writes: () => log.filter(entry => entry.kind === 'write'),
    reads: () => log.filter(entry => entry.kind !== 'write'),
    worldReads: () => log.filter(entry => entry.kind === 'worldRead'),
  };
}
