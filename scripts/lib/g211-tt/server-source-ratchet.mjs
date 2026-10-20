// G0 server debts may only shrink: no new source/action or later removal date.
export function checkServerSources(current, base, today) {
  const failures = [], ids = new Set();
  for (const row of current) {
    const old = base.find(entry => entry.id === row.id);
    if (ids.has(row.id)) failures.push(`SERVER_SOURCE_DUPLICATE:${row.id}`);
    ids.add(row.id);
    if (!old) failures.push(`SERVER_SOURCE_ADDED:${row.id}`);
    else {
      if (row.until > old.until) failures.push(`SERVER_SOURCE_DEADLINE:${row.id}`);
      for (const action of row.actions) if (!old.actions.includes(action)) failures.push(`SERVER_SOURCE_ACTION:${row.id}:${action}`);
    }
    if (!row.why || !row.owner || !row.source || !/^\d{4}-\d{2}-\d{2}$/.test(row.until) || row.until < today)
      failures.push(`SERVER_SOURCE_EXPIRED:${row.id}`);
  }
  return failures;
}
