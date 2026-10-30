import {it} from 'vitest';
import {cleanupLast, kickDuringCleanup} from './fixtures/jd2-minors-scenarios.mjs';
import {retentionGuards} from './fixtures/jd2-minors-retention.mjs';

it('publishes every queued batch before a blocked cleanup query', cleanupLast);
it('a kick arriving during cleanup is drained before idle without another external event', kickDuringCleanup);
it('retention independently protects unfinished, Native, recent and other-character receipts', retentionGuards);
