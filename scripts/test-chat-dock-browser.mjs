// G8L-211 P1-E: chat dock behaviour in a real browser (collapsed icon, whisper dot, remembered state, edges).
import test from 'node:test';
import {chatDockChecks} from './lib/chat-dock-browser-checks.mjs';

test('chat dock', {timeout: 240000}, () => chatDockChecks());
