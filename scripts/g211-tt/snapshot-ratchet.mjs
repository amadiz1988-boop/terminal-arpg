// G8L-211 TT-W: write scripts/g211-tt/pins/initial-ratchet.json from the CURRENT table + registers. Used once (the first merge, when
// origin/main has no command table to compare with); afterwards the ratchet reads origin/main and this file is ignored.
import { writeFileSync } from 'node:fs';
import { COMMAND_TABLE, PACKAGE_DUE, REASON_OWNER } from '../../ops/ro-stack/command-table.mjs';
import { FIELD_GROUPS, CODE_GROUPS, PENDING, SERVER_ONLY, NOT_COMMAND_ROUTES } from './registers.mjs';
import { snapshotOf } from '../lib/g211-tt/ratchet.mjs';

const snapshot = snapshotOf(COMMAND_TABLE, { fields: FIELD_GROUPS, codes: CODE_GROUPS, pending: PENDING, serverOnly: SERVER_ONLY, queued: NOT_COMMAND_ROUTES.filter(entry => entry.queues === true) }, { packageDue: PACKAGE_DUE, reasonOwner: REASON_OWNER });
writeFileSync(new URL('./pins/initial-ratchet.json', import.meta.url), JSON.stringify(snapshot, null, 1) + '\n');
console.log(`legacy ${snapshot.commands.filter(row => row.status === 'legacy').length}/${snapshot.commands.length} rows`);
