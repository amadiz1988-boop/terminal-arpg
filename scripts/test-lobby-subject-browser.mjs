// G8L-211 lobby character framing in a real browser: the subject point held in the middle through idle and shock (film camera
// compensated, no push-in), the body clear of every chrome rectangle, blurred poster fill, desktop stays cover, old manifest falls back.
// Seven sins x idle/shock x iPhone 393x852 (safe area 59/34), Android 360x640 and desktop 1440x900. Needs Playwright, sharp and
// Playwright's ffmpeg (synthetic films, see scripts/lib/lobby-subject-fixture.mjs). Films are cached in LOBBY_OUT or .local/lobby-subject.
import fs from 'node:fs/promises';
import path from 'node:path';
import {runSubjectChecks} from './lib/lobby-subject-check.mjs';
const out = process.env.LOBBY_OUT || path.resolve(import.meta.dirname, '../.local/lobby-subject');
await fs.mkdir(out, {recursive: true});
setTimeout(() => { console.error('test-lobby-subject-browser: watchdog 900 s'); process.exit(2); }, 900000).unref();
const {evidence} = await runSubjectChecks({mediaDir: out});
console.log(JSON.stringify(evidence));
console.log('lobby subject browser: PASS');
