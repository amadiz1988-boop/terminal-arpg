// Bounded source mutations in an explicit scratchpad; never change production files.
import assert from 'node:assert/strict';
import {readFileSync, writeFileSync, mkdirSync} from 'node:fs';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {spawnSync} from 'node:child_process';
import {project, render} from './gen-reason-text.mjs';
const index = process.argv.indexOf('--output');
assert.ok(index >= 0 && process.argv[index + 1], '--output scratchpad required');
const out = resolve(process.argv[index + 1]); mkdirSync(out, {recursive: true});
const base = new URL('../', import.meta.url), dir = 'ops/ro-stack/dashboard/';
const testUrl = new URL('scripts/test-g211-cardsyn-fix2.mjs', base);
const session = dir + 'card-synthesis-session.mjs', ui = dir + 'card-synthesis-ui.mjs';
const variants = [
  ['R1-preflight-guard', session, 'this.inventoryBlocked || this.selection !== intent || freshSnapshot', 'freshSnapshot'],
  ['R1-invalidated-selection', session, 'this.selection !== intent || ', ''],
  ['R2-notice-closer', ui, "    else notice.textContent = '';\n", ''],
  ['R2-preserve-terminal', ui, "    else notice.textContent = '';\n", "    if (!controller.inventoryBlocked && snapshot?.available) notice.textContent = '';\n"],
  ['F1-identity-guard', session, "if (holdings.some(h => h.ineligibilityReason === 'CARD_SYNTHESIS_IDENTITY_UNAVAILABLE'))", 'if (false)'],
  ['F1-material-lock', session, 'this.lockInventory(s, gen - 1, state.automationNative?.revision ?? s.revision, gen);', 'void 0;'],
  ['F2-account-scope', session, 'a?.charId === b?.charId && a?.accountId === b?.accountId', 'a?.charId === b?.charId'],
  ['F2-character-scope', session, 'a?.charId === b?.charId && a?.accountId === b?.accountId', 'a?.accountId === b?.accountId'],
  ['F1-inherited-identity', dir + 'state-delta.js', '.map(({itemIdentity, ...item}) => [item.inventoryIndex, item])', '.map(item => [item.inventoryIndex, item])'],
  ['F2-switch-clears', session, 'const lock = this.inventoryLock(s);', 'this.inventoryLocks = this.inventoryLocks.filter(lock => sameActor(lock.actor, s)); const lock = this.inventoryLock(s);'],
  ['F2-bound', session, 'this.inventoryLocks.length >= 64', 'false'],
  ['F2-overflow', session, 'this.inventoryOverflow || Boolean(lock &&', 'Boolean(lock &&'],
  ['F3-terminal-fence', session, 's.revision >= lock.revision', 'true'],
  ['F3-same-generation', session, 's.inventoryGeneration >= lock.minimum', 's.inventoryGeneration > lock.minimum'],
  ['F3-freshness', session, 'if (!s?.consistent || !(s.expiresInMs > 0))', 'if (!s?.consistent)'],
  ['F3-consistency', session, 'if (!s?.consistent || !(s.expiresInMs > 0))', 'if (!(s.expiresInMs > 0))'],
  ['F3-reuse-valid-old-snapshot', session, 'if (!s?.consistent || !(s.expiresInMs > 0)) { this.snapshot = s; this.loadedAt = this.now(); return s; }', 'if (!s?.consistent || !(s.expiresInMs > 0)) return this.snapshot;'],
  ['F3-submit-fresh-response', session, 'freshSnapshot !== this.snapshot || ', ''],
  ['F4-raw-consumer', ui, 'const reasonText = serviceEntryMessage;', "const reasonText = r => String(r ?? '');"],
  ...['SELECTION_STALE', 'IDENTITY_UNAVAILABLE', 'INPUT_INELIGIBLE'].map(code => ['F4-local-' + code, dir + 'reason-text.json', '   "CARD_SYNTHESIS_' + code + '":', '   "REMOVED_' + code + '":']),
  ['F4-shared-chain', dir + 'reason-text.json', '"serviceEntry": ["serviceEntry","cardSynthesis","base","standby"]', '"serviceEntry": ["serviceEntry","standby"]'],
  ...[
    ['STORAGE_ADMISSION_REJECTED', '此道具目前無法存入倉庫，請確認道具限制與倉庫空間。'],
    ['SUPPLY_STAGE_SAVE_UNAVAILABLE', '補給流程狀態無法保存，請核對角色現況。'],
  ].map(([code, text]) => ['wording-' + code, dir + 'reason-text.json', '   "' + code + '": "' + text + '"', '   "REMOVED_' + code + '": "' + text + '"']),
  ['F2-manual-closer', ui, "else if (controller.inventoryBlocked && ['REJECTED', 'CLOSED', 'CONFIRMED'].includes(state)) notice.textContent += ' 背包資料待確認，請點此核對材料。';", ''],
];
function imports(text, origin, replacements) {
  return text.replace(/(from\s*|import\s*)(['"])(\.[^'"]+)\2/g, (_, prefix, quote, rel) => {
    const url = new URL(rel, origin).href; return prefix + quote + (replacements.get(url) ?? url) + quote;
  });
}
function run(name, target, from, to) {
  const replacement = new Map(); let projection;
  if (target) {
    const origin = new URL(target, base), source = readFileSync(origin, 'utf8');
    assert.equal(source.split(from).length, 2, name + ': unique anchor');
    const url = pathToFileURL(resolve(out, name + '-module.mjs'));
    if (target.endsWith('reason-text.json')) {
      const codes = JSON.parse(readFileSync(new URL('docs/g211/native-contract/reason-codes.json',base),'utf8'));
      const wording = JSON.parse(source.replace(from,to));
      if (name.startsWith('F4-local-')) {
        const code = 'CARD_SYNTHESIS_' + name.slice('F4-local-'.length);
        delete wording.text[code];
        for (const scope of Object.values(wording.scopes)) delete scope[code];
      }
      const general = name.startsWith('wording-') && name.slice('wording-'.length);
      if (general) wording.text[general] = '變異用的另一句。'; // the general text may say the same sentence as the scoped one
      const {data, errors} = project(codes, wording);
      assert.deepEqual(errors, [], 'valid wording mutation');
      writeFileSync(url, render(data).moduleText);
      replacement.set(new URL(dir + 'reason-text.generated.mjs',base).href,url.href);
      const messages = new URL(dir + 'service-entry-messages.mjs',base), messageUrl = pathToFileURL(resolve(out,name + '-messages.mjs'));
      writeFileSync(messageUrl,imports(readFileSync(messages,'utf8'),messages,replacement));
      replacement.set(messages.href,messageUrl.href);
    } else {
      replacement.set(origin.href, url.href);
      writeFileSync(url, imports(source.replace(from,to), origin, replacement));
    }
    if (target.endsWith('state-delta.js')) projection = source.replace(from,to);
    if (target.endsWith('reason-text.json') || target.endsWith('service-entry-messages.mjs')) {
      const consumer = new URL(ui, base), consumerUrl = pathToFileURL(resolve(out, name + '-consumer.mjs'));
      writeFileSync(consumerUrl, imports(readFileSync(consumer,'utf8'), consumer, replacement));
      replacement.set(consumer.href, consumerUrl.href);
    }
  }
  const runner = resolve(out, name + '-test.mjs');
  let tests = readFileSync(testUrl,'utf8');
  if (projection) tests = tests.replace("const source = name => readFileSync", "const source = name => name === 'state-delta.js' ? " + JSON.stringify(projection) + ' : readFileSync');
  const messagesTest = new URL('scripts/test-g211-cardsyn-fix2-messages.mjs',base);
  const messagesRunner = pathToFileURL(resolve(out,name + '-wording-test.mjs'));
  writeFileSync(messagesRunner, imports(readFileSync(messagesTest,'utf8'),messagesTest,replacement));
  writeFileSync(runner, imports(tests, testUrl, replacement).replaceAll('import.meta.url', JSON.stringify(testUrl.href)) + '\nimport ' + JSON.stringify(messagesRunner.href) + ';\n');
  const result = spawnSync(process.execPath, ['--max-old-space-size=2048','--test','--test-concurrency=1','--test-timeout=30000',runner],
    {encoding:'utf8',timeout:40000,maxBuffer:2*1024*1024});
  assert.ifError(result.error);
  const text = result.stdout + result.stderr; writeFileSync(resolve(out,name + '.txt'),text);
  assert.doesNotMatch(text,/SyntaxError|ERR_MODULE_NOT_FOUND|ReferenceError/, 'invalid mutation instrumentation');
  if (!target) assert.equal(result.status,0,text);
  else {assert.notEqual(result.status,0,name + ' SURVIVED'); assert.match(text,/AssertionError/); console.log('KILLED',name);}
}
run('baseline');
for (const variant of variants) run(...variant);
console.log(`CARDSYN_FIX2_MUTATIONS total=${variants.length} killed=${variants.length} survived=0`);
