// G8L-211 P1-A: top bar behaviour in a real browser (every tab, safe-area top 59, push-driven fields, three status labels).
import test from 'node:test';
import {topBarChecks, topBarTokenChecks} from './lib/top-bar-browser-checks.mjs';
import {systemMenuChecks} from './lib/system-menu-browser-checks.mjs';

test('top bar', {timeout: 240000}, () => topBarChecks());

// G8L-211 P1-B: 更多 opens the system menu (existing #system page, 登出, server lamp); the bottom bar has no 更多.
test('system menu', {timeout: 240000}, () => systemMenuChecks());

// G8L-211 (user 11/03): the gacha token capsule never hides under the sound / mail buttons, at 320-1440px, whatever the numbers.
test('top bar token capsule', {timeout: 240000}, () => topBarTokenChecks());
