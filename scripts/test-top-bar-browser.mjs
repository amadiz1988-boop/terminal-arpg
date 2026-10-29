// G8L-211 P1-A: top bar behaviour in a real browser (every tab, safe-area top 59, push-driven fields, three status labels).
import test from 'node:test';
import {topBarChecks} from './lib/top-bar-browser-checks.mjs';

test('top bar', {timeout: 240000}, () => topBarChecks());
