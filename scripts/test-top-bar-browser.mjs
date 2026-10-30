// G8L-211 P1-A: top bar behaviour in a real browser (every tab, safe-area top 59, push-driven fields, three status labels).
import test from 'node:test';
import {topBarChecks} from './lib/top-bar-browser-checks.mjs';
import {systemMenuChecks} from './lib/system-menu-browser-checks.mjs';
import {topBarFollowChecks} from './lib/top-bar-follow-checks.mjs';

test('top bar', {timeout: 240000}, () => topBarChecks());

// G8L-211 P1-B: 更多 opens the system menu (existing #system page, 登出, server lamp); the bottom bar has no 更多.
test('system menu', {timeout: 240000}, () => systemMenuChecks());

// G8L-211 P1-A: a player who never scrolls opens a function page; once mobile-nav.js has aligned it and its follow has ended, the page title is still in view below the top group.
test('top bar: unscrolled follow alignment', {timeout: 240000}, () => topBarFollowChecks());
