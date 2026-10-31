import {expect, it, vi} from 'vitest';
import {cleanupLast, kickDuringCleanup, inactiveReceipts, errorPolicy} from './fixtures/jd2-minors-scenarios.mjs';
import {retentionGuards} from './fixtures/jd2-minors-retention.mjs';

it('publishes every queued batch before a blocked cleanup query', cleanupLast);
it('a kick arriving during cleanup is drained before idle without another external event', kickDuringCleanup);
it('retention independently protects unfinished, Native, recent and other-character receipts', retentionGuards);

it('inactive receipts wait for that character event, with no timer or global cleanup', async () => {
  vi.useFakeTimers();
  try { await inactiveReceipts(); expect(vi.getTimerCount()).toBe(0); }
  finally { vi.useRealTimers(); }
});
// A conservative allowlist, not a claim to recognize every transient MariaDB error.
// Only lock conflicts retry inline; transport/capacity/offline failures await an event.
it.each(['ER_LOCK_DEADLOCK', 'ER_LOCK_WAIT_TIMEOUT', 'ECONNRESET', 'ECONNREFUSED', 'ECONNABORTED', 'ETIMEDOUT', 'EPIPE',
  'EHOSTUNREACH', 'ENETUNREACH', 'EAI_AGAIN', 'PROTOCOL_CONNECTION_LOST', 'PROTOCOL_SEQUENCE_TIMEOUT',
  'ER_CON_COUNT_ERROR', 'ER_TOO_MANY_USER_CONNECTIONS', 'ER_SERVER_SHUTDOWN', 'ER_SERVER_OFFLINE_MODE'])('%s rolls back and waits for the next explicit event', code => errorPolicy(code, true));
it.each(['ER_OPTION_PREVENTS_STATEMENT', 'ER_QUERY_INTERRUPTED', 'ER_BAD_FIELD_ERROR', 'UNLISTED_ERROR', undefined])('%s is an honest permanent failure, not an indefinitely queued guess', code => errorPolicy(code, false));
