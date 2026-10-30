import {it} from 'vitest';
import {cleanupLast} from './fixtures/jd2-minors-scenarios.mjs';

it('publishes every queued batch before a blocked cleanup query', cleanupLast);
