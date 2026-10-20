// After merging main: node --max-old-space-size=2048 scripts/resolve-app-pin.mjs [repo] [--check]
// Only derived pins change; unresolved merge markers must be resolved by the caller.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';

const args = process.argv.slice(2);
const check = args.includes('--check');
const roots = args.filter(arg => arg !== '--check');
if (roots.length > 1 || roots.some(arg => arg.startsWith('-'))) throw Error('USAGE: resolve-app-pin.mjs [repo] [--check]');
const root = path.resolve(roots[0] || fileURLToPath(new URL('..', import.meta.url)));
const app = fs.readFileSync(path.join(root, 'ops/ro-stack/dashboard/app.js'), 'utf8');
const pinPath = path.join(root, 'scripts/lib/g95-app-pin.mjs');
const htmlPath = path.join(root, 'ops/ro-stack/dashboard/index.html');
const pin = fs.readFileSync(pinPath, 'utf8');
const html = fs.readFileSync(htmlPath, 'utf8');
if ([app, pin, html].some(text => /^(?:<<<<<<<|=======|>>>>>>>|\|\|\|\|\|\|\|)(?: |\r?$)/m.test(text))) throw Error('UNRESOLVED_MERGE');
// Same identity as assertG95AppIdentity: CRLF -> LF, no semantic masking.
const sha = createHash('sha256').update(app.replaceAll('\r\n', '\n')).digest('hex');
const pinPattern = /export const G95_APP_SHA256 = '[a-f0-9]{64}';/g;
const srcPattern = /\bsrc\s*=\s*(["'])\/app\.js\?v=[^"'\s<>]+\1/g;
if ([...pin.matchAll(pinPattern)].length !== 1) throw Error('EXPECTED_ONE_G95_PIN');
if ([...html.matchAll(srcPattern)].length !== 1) throw Error('EXPECTED_ONE_APP_SRC');
const nextPin = pin.replace(pinPattern, `export const G95_APP_SHA256 = '${sha}';`);
const nextHtml = html.replace(srcPattern, match => match.replace(/(\/app\.js\?v=)[^"'\s<>]+/, `$1g211-app-${sha}`));
const changed = nextPin !== pin || nextHtml !== html;
if (check) {
  console.log(`${changed ? 'STALE_APP_PIN' : 'APP_PIN_OK'} sha256=${sha}`);
  process.exitCode = changed ? 1 : 0;
} else {
  if (nextPin !== pin) fs.writeFileSync(pinPath, nextPin);
  if (nextHtml !== html) fs.writeFileSync(htmlPath, nextHtml);
  console.log(`${changed ? 'APP_PIN_UPDATED' : 'APP_PIN_OK'} sha256=${sha}`);
}
