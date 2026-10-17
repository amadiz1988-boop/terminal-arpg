// Read-only: verify which candidate accounts are is_test=1 and list their characters (no secrets printed).
import { loadCandidateAccounts, openDb, inspectAccount, FORBIDDEN_CHAR_IDS } from './lib-common.mjs';

const db = await openDb();
try {
  for (const c of await loadCandidateAccounts()) {
    const info = await inspectAccount(db, c.username);
    if (!info) { console.log(`${c.label}: not found`); continue; }
    console.log(`${c.label}: account_id=${info.accountId} is_test=${info.isTest}`);
    for (const ch of info.chars)
      console.log(`   char_id=${ch.char_id}${FORBIDDEN_CHAR_IDS.has(ch.char_id) ? ' FORBIDDEN' : ''} online=${ch.online} hp=${ch.hp}/${ch.max_hp} map=${ch.last_map}`);
  }
} finally { await db.end(); }
