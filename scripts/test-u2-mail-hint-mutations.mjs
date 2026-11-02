import assert from 'node:assert/strict';
import test from 'node:test';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {readFileSync} from 'node:fs';
import {check, findTimerPolls, TIMER_ALLOWLIST} from './check-no-state-polling.mjs';

const cases = [
  {name: 'hint attachment scope reverts to a missed SQL replace', file: '../auction-service.mjs', before: "auctionReadQuery(account, 'attachments', {limit: MAX_AUCTION_READ_ROWS, mailIds})", after: "auctionReadQuery(account, 'attachments', {limit: MAX_AUCTION_READ_ROWS}).replace(`m.dest_char_id=${cid}`, `m.dest_char_id=${cid} AND m.mail_id IN (${mailIds.join(',')})`)", pattern: 'U2 attachment scope', marker: 'U2_ATTACHMENT_PAGE_SCOPE'},
  {name: 'full attachment scope reverts to a missed SQL replace', file: '../auction-service.mjs', before: "auctionReadQuery(account, 'attachments', { limit: MAX_AUCTION_READ_ROWS, mailIds })", after: "auctionReadQuery(account, 'attachments', { limit: MAX_AUCTION_READ_ROWS }).replace(`m.dest_char_id=${cid}`, `m.dest_char_id=${cid} AND m.mail_id IN (${mailIds.join(',')})`)", pattern: 'U2 attachment scope', marker: 'U2_ATTACHMENT_PAGE_SCOPE'},
  {name: 'query ignores explicit mailIds', file: '../auction-read-model.mjs', before: 'if (mailIds !== null) where +=', after: 'if (false) where +=', pattern: 'U2 attachment query', marker: 'U2_QUERY_MAIL_IDS'},
  {name: 'query skips mailIds validation', file: '../auction-read-model.mjs', before: 'if (mailIds !== null && (', after: 'if (false && (', pattern: 'U2 attachment query', marker: 'U2_QUERY_INVALID_MAIL_IDS'},

  {name: 'stale summary sequence guard removed', file: 'mail-panel.mjs', before: "hintSeq === startedHintSeq && typeof window !== 'undefined'", after: "typeof window !== 'undefined'", pattern: 'U2 stale', marker: 'R2_PROBE_STALE_SUMMARY_CLEARS_NEWER_HINT'},
  {name: 'stale trailing summary sequence guard removed', file: 'mail-panel.mjs', before: "hintSeq === startedHintSeq && typeof window !== 'undefined'", after: "typeof window !== 'undefined'", pattern: 'U2 stale trailing', marker: 'R2_PROBE_TRAILING_STALE_CLEARS_BADGE'},
  {name: 'trailing read reverts to full snapshot', file: 'mail-panel.mjs', before: 'if (follow) await load({trailing: true, mailOnly: true});', after: 'if (follow) await load({trailing: true});', pattern: 'U2 in-flight', marker: 'U2_TRAILING_MAIL_SECTIONS'},
  {name: 'hint reconciles saved commands', file: 'mail-panel.mjs', before: 'if (!mailOnly) {', after: 'if (true) {', pattern: 'U2 hint read does not reconcile', marker: 'U2_HINT_NO_COMMAND_RECONCILE'},
  {name: 'hint refresh reverts to full snapshot', file: 'mail-panel.mjs', before: "...(mailOnly ? {sections: ['mail', 'attachments', 'mailSummary']} : {})", after: '...{}', pattern: 'U2 hint read', marker: 'U2_HINT_MAIL_SECTIONS'},
  {name: 'server ignores mail section selection', file: '../auction-service.mjs', before: 'if (filter.sections !== undefined) {', after: 'if (false) {', pattern: 'U2 hint read', marker: 'U2_HINT_THREE_SQL'},
  {name: 'authority summary is not published', file: 'mail-panel.mjs', before: "window.dispatchEvent(new CustomEvent('auction:mail-loaded', {detail: client.raw.mailSummary?.[0]}));", after: 'void 0;', pattern: 'U2 authoritative', marker: 'U2_AUTHORITY_BADGE_CLEAR'},
  {name: 'in-flight hint dirty is dropped', file: 'mail-panel.mjs', before: 'hintDirty = true; return true;', after: 'hintDirty = false; return true;', pattern: 'U2 in-flight', marker: 'U2_INFLIGHT_TRAILING_READ'},
  {name: 'lost is ignored', file: 'auction-client.mjs', before: '(Number.isSafeInteger(detail?.lost) && detail.lost > 0)', after: 'false', pattern: 'U2 lost hint', marker: 'U2_LOST_BADGE'},
  {name: 'open-panel guard removed', file: 'mail-panel.mjs', before: "const isOpen = () => !!document.querySelector('#mail.active') && !document.hidden && !document.querySelector('#game')?.classList.contains('hidden');", after: 'const isOpen = () => true;', pattern: 'U2 open panel debounces', marker: 'U2_CLOSED_ZERO_GET'},
  {name: 'debounce does not cancel previous hint', file: 'mail-panel.mjs', before: 'const owner = lifetimeOwner, started = generation;\n    clearTimeout(hintTimer);', after: 'const owner = lifetimeOwner, started = generation;', pattern: 'U2 open panel debounces', marker: 'U2_DEBOUNCE_NO_EARLY_GET'},
  {name: 'malformed mid accepted', file: 'auction-client.mjs', before: "typeof detail?.mid === 'string' && /^\\d{1,20}$/.test(detail.mid)", after: "typeof detail?.mid === 'string'", pattern: 'U2 ignores malformed', marker: 'AssertionError'},
  {name: 'repeated hints increment counts', file: 'auction-client.mjs', before: 'value > 0 ? value : 1', after: 'value > 0 ? value + 1 : 1', pattern: 'U2 mid hint', marker: 'AssertionError'},
  {name: 'auction consumes snapshot only', file: 'poc/auction-v1/live-bootstrap.mjs', before: 'client.acceptMailEvent(data)', after: 'data.snapshot && client.acceptPush(data.snapshot)', pattern: 'U2 auction live', marker: 'U2_AUCTION_MID'},
];
// O5(b)'s exact timer registration must not admit an interval, even at the same site.
test('U2 timer registration rejects an in-memory interval mutation', () => {
  const file = 'ops/ro-stack/dashboard/mail-panel.mjs';
  const source = readFileSync(new URL('../' + file, import.meta.url), 'utf8');
  const before = 'hintTimer = setTimeout(() => {';
  assert.equal(source.split(before).length, 2);
  assert.deepEqual(check(findTimerPolls(source, file), TIMER_ALLOWLIST), []);
  const mutated = source.replace(before, 'hintTimer = setInterval(() => {');
  assert.deepEqual(check(findTimerPolls(mutated, file), TIMER_ALLOWLIST), [
    'interval::ops/ro-stack/dashboard/mail-panel.mjs::hintTimer = setInterval(() => {',
  ]);
});
const childEnv = {...process.env}; delete childEnv.NODE_TEST_CONTEXT;
const run = (pattern, preload) => spawnSync(process.execPath, ['--max-old-space-size=512', ...(preload ? ['--import', preload] : []),
  '--test', '--test-concurrency=1', '--test-timeout=30000', `--test-name-pattern=${pattern}`, 'scripts/test-u2-mail-hint.mjs'],
{cwd: fileURLToPath(new URL('..', import.meta.url)), env: childEnv, encoding: 'utf8', timeout: 60000, maxBuffer: 2 * 1024 * 1024, windowsHide: true});

test('U2 mutation control passes the same public behavior suite', {timeout: 120000}, () => {
  const result = run('U2 ');
  assert.ifError(result.error); assert.equal(result.status, 0, result.stdout + result.stderr);
  assert.match(result.stdout, /tests 26\b/); assert.match(result.stdout, /pass 26\b/);
});
for (const mutant of cases) test(`U2 kills ${mutant.name}`, {timeout: 120000}, () => {
  const hook = `import {registerHooks} from 'node:module';
const mutation = ${JSON.stringify(mutant)};
registerHooks({load(url, context, nextLoad) {
  const result = nextLoad(url, context);
  if (!new URL(url).pathname.endsWith('/ops/ro-stack/' + (mutation.file.startsWith('../') ? mutation.file.slice(3) : 'dashboard/' + mutation.file))) return result;
  const source = String(result.source);
  if (source.split(mutation.before).length !== 2) throw Error('U2_MUTATION_ANCHOR');
  return {...result, source: source.replace(mutation.before, mutation.after)};
}});`;
  const result = run(mutant.pattern, 'data:text/javascript,' + encodeURIComponent(hook));
  const output = result.stdout + result.stderr;
  assert.ifError(result.error); assert.equal(result.status, 1, output);
  assert.doesNotMatch(output, /U2_MUTATION_ANCHOR|SyntaxError|ReferenceError|timed out|ERR_TEST_FAILURE.*cancelled/);
  assert.match(output, new RegExp(mutant.marker));
});
