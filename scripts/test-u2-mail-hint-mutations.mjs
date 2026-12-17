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
  {name: 'stale trailing summary sequence guard removed', file: 'mail-panel.mjs', before: "hintSeq === startedHintSeq && typeof window !== 'undefined'", after: "typeof window !== 'undefined'", pattern: 'U2 PK-W2 a hint received', marker: 'R2_PROBE_TRAILING_STALE_CLEARS_BADGE'},
  {name: 'authority summary is not published', file: 'mail-panel.mjs', before: "window.dispatchEvent(new CustomEvent('auction:mail-loaded', {detail: client.raw.mailSummary?.[0]}));", after: 'void 0;', pattern: 'U2 authoritative', marker: 'U2_AUTHORITY_BADGE_CLEAR'},
  {name: 'lost is ignored', file: 'auction-client.mjs', before: '(Number.isSafeInteger(detail?.lost) && detail.lost > 0)', after: 'false', pattern: 'U2 lost hint', marker: 'U2_LOST_BADGE'},
  {name: 'malformed mid accepted', file: 'auction-client.mjs', before: "typeof detail?.mid === 'string' && /^\\d{1,20}$/.test(detail.mid)", after: "typeof detail?.mid === 'string'", pattern: 'U2 ignores malformed', marker: 'AssertionError'},
  {name: 'repeated hints increment counts', file: 'auction-client.mjs', before: 'value > 0 ? value : 1', after: 'value > 0 ? value + 1 : 1', pattern: 'U2 mid hint', marker: 'AssertionError'},
  {name: 'auction consumes snapshot only', file: 'poc/auction-v1/live-bootstrap.mjs', before: 'client.acceptMailEvent(data)', after: 'data.snapshot && client.acceptPush(data.snapshot)', pattern: 'U2 auction live', marker: 'U2_AUCTION_MID'},
  // PK-W2 (W-C-12): a hint never reads; the pushed row is applied once, only for this character, and an in-flight read cannot erase it.
  {name: 'hint reads the mailbox again', file: 'mail-panel.mjs', before: 'if (lifetime.signal.aborted || !lifetimeOwner() || !client.acceptMailEvent(detail)) return false;', after: 'void load(); if (lifetime.signal.aborted || !lifetimeOwner() || !client.acceptMailEvent(detail)) return false;', pattern: 'U2 PK-W2 hints never read', marker: 'U2_CLOSED_ZERO_GET'},
  {name: 'row of another character applied', file: 'mail-panel.mjs', before: "if (Number(detail?.cid ?? detail?.characterId) !== Number(window.getServiceEntryIdentity?.())) return;", after: '', pattern: 'U2 open panel ignores', marker: 'U2_OTHER_CHARACTER_ROW'},
  {name: 'row applied twice', file: 'auction-contract.mjs', before: "if (Array.isArray(raw.mail) && !raw.mail.some((m) => String(m.id) === mail.id)) {", after: "if (Array.isArray(raw.mail)) {", pattern: 'U2 PK-W2 a new-mail push', marker: 'U2_ROW_ONCE'},
  {name: 'row not applied (bare hint behaviour)', file: 'auction-client.mjs', before: 'if (detail?.values !== undefined) {', after: 'if (false) {', pattern: 'U2 PK-W2 a new-mail push', marker: 'U2_ROW_APPLIED'},
];
// PK-W2 (W-C-12): the mail panel no longer registers any timer (the O5(b) hint debounce is retired with its allowlist row).
test('U2 mail panel registers no timer', () => {
  const file = 'ops/ro-stack/dashboard/mail-panel.mjs';
  const source = readFileSync(new URL('../' + file, import.meta.url), 'utf8');
  assert.deepEqual(findTimerPolls(source, file), []);
  assert.ok(!TIMER_ALLOWLIST.some(entry => String(entry.key ?? entry).includes('mail-panel.mjs')), 'no allowlist row left for it');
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
