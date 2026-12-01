// G0 server debts may only shrink unless a PR declares one source/action increase.
export function checkServerSources(current, base, today, body = '') {
  const failures = [], ids = new Set();
  const lines = body.split(/\r?\n/).filter(line => line.trim().startsWith('Server-Source-Increase:'));
  // Like Native pa_baseline.declaration: validate shape, not the controller's decision.
  const declaration = lines.length === 1 && /^Server-Source-Increase: (\S+) DECISIONS\.md:[1-9]\d*$/.exec(lines[0]);
  const declaredId = declaration ? declaration[1] : null;
  if (lines.length && !declaration) failures.push('SERVER_SOURCE_DECLARATION_INVALID');
  let increased = false;
  for (const row of current) {
    const old = base.find(entry => entry.id === row.id);
    if (ids.has(row.id)) failures.push(`SERVER_SOURCE_DUPLICATE:${row.id}`);
    ids.add(row.id);
    const allowed = row.id === declaredId;
    if (!old) {
      if (allowed) increased = true;
      else failures.push(`SERVER_SOURCE_ADDED:${row.id}`);
    } else {
      // 11/28 control lean: a row may move its deadline once, to 2027-01-31 at most, when it carries that extendedBy card.
      const controlled = row.extendedBy === '11/28 中控 lean' && old.extendedBy !== row.extendedBy && row.until <= '2027-01-31';
      if (row.until > old.until && !controlled) failures.push(`SERVER_SOURCE_DEADLINE:${row.id}`);
      for (const action of row.actions) if (!old.actions.includes(action)) {
        if (allowed) increased = true;
        else failures.push(`SERVER_SOURCE_ACTION:${row.id}:${action}`);
      }
    }
    if (!row.why || !row.owner || !row.source || !/^\d{4}-\d{2}-\d{2}$/.test(row.until) || row.until < today)
      failures.push(`SERVER_SOURCE_EXPIRED:${row.id}`);
  }
  if (declaredId && !increased) failures.push(`SERVER_SOURCE_DECLARATION_UNUSED:${declaredId}`);
  return failures;
}
