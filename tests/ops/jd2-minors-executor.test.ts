import {it} from 'vitest';
import {cleanupLast, kickDuringCleanup} from './fixtures/jd2-minors-scenarios.mjs';

it('publishes every queued batch before a blocked cleanup query', cleanupLast);
it('a kick arriving during cleanup is drained before idle without another external event', kickDuringCleanup);
