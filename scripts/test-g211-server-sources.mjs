import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { SERVER_SOURCES } from '../ops/ro-stack/command-gate.mjs';
import { baseRefName, gitShow, refExists, today, loadBaseSnapshot } from './lib/g211-tt/base-ref.mjs';
import { checkServerSources } from './lib/g211-tt/server-source-ratchet.mjs';

const pin = JSON.parse(readFileSync(new URL('./g211-tt/pins/initial-server-sources.json', import.meta.url), 'utf8'));
test('SERVER_SOURCES: source/action inventory only shrinks and deadlines only move earlier', async () => {
  const ref = baseRefName();
  assert.ok(refExists(ref), `RATCHET_BASE_MISSING:${ref}`);
  const code = gitShow(ref, 'ops/ro-stack/command-gate.mjs');
  let base = pin;
  if (code !== null) {
    // Like loadBaseSnapshot, execute the actual base module from a base-tree copy, so every
    // relative import (route table, voice contract, ...) is the base version, not the PR's.
    const dir = mkdtempSync(join(tmpdir(), 'g211-source-base-'));
    try {
      // git only (no external tar): read the base subtree into a throwaway index, then check it out under dir.
      const env = { ...process.env, GIT_INDEX_FILE: join(dir, '.base-index') };
      const read = spawnSync('git', ['read-tree', `${ref}:ops/ro-stack`], { env, encoding: 'utf8' });
      assert.equal(read.status, 0, `RATCHET_BASE_ARCHIVE_FAILED:${ref}\n${read.stderr}`);
      const prefix = `${join(dir, 'ops/ro-stack').replace(/\\/g, '/')}/`;
      const out = spawnSync('git', ['checkout-index', '-a', `--prefix=${prefix}`], { env, encoding: 'utf8' });
      assert.equal(out.status, 0, `RATCHET_BASE_EXTRACT_FAILED:${ref}\n${out.stderr}`);
      base = (await import(pathToFileURL(join(dir, 'ops/ro-stack/command-gate.mjs')).href)).SERVER_SOURCES;
    } finally { rmSync(dir, { recursive: true, force: true }); }
  }
  const eventPath = process.env.GITHUB_EVENT_PATH;
  const event = eventPath && existsSync(eventPath) ? JSON.parse(readFileSync(eventPath, 'utf8')) : {};
  const prBody = process.env.GITHUB_EVENT_NAME === 'pull_request' ? event.pull_request?.body ?? '' : '';
  assert.deepEqual(checkServerSources(SERVER_SOURCES, base, today(), prBody), []);
  // Exercise the register re-export loader too when this checkout becomes the base.
  assert.ok((await loadBaseSnapshot()).snapshot.commands.length > 0);
});
test('SERVER_SOURCES: source, action, deadline and expiry mutations fail; deletions pass', () => {
  const base = [{ id: 'test.source', actions: ['a'], why: 'fixture', owner: 'J4', source: 'fixture:1', until: '2026-11-01' }];
  for (const row of [{ ...base[0], id: 'extra' }, { ...base[0], actions: ['a', 'b'] },
    { ...base[0], until: '2026-11-02' }, { ...base[0], owner: '' }])
    assert.ok(checkServerSources([row], base, '2026-10-21').length > 0);
  assert.ok(checkServerSources(base, base, '2026-11-02').length > 0);
  assert.deepEqual(checkServerSources([], base, '2026-10-21'), []);
  assert.deepEqual(checkServerSources([{ ...base[0], actions: [], until: '2026-10-30' }], base, '2026-10-21'), []);
});

// Expected diagnostics come from DECISIONS.md:2091 and the approved declaration contract.
const row = { id: 'test.source', actions: ['a'], why: 'fixture', owner: 'J4', source: 'fixture:1', until: '2026-11-01' };
const added = { ...row, id: 'test.added', actions: ['b'] };
const declaration = 'Server-Source-Increase: test.added DECISIONS.md:2091';
const invalid = ['SERVER_SOURCE_DECLARATION_INVALID'];
const scenarios = [
  { name: 'no declaration', current: [added], body: '', expected: ['SERVER_SOURCE_ADDED:test.added'] },
  { name: 'declared source', current: [added], body: declaration, expected: [] },
  { name: 'wrong id', current: [added], body: declaration.replace('test.added', 'other'), expected: ['SERVER_SOURCE_ADDED:test.added', 'SERVER_SOURCE_DECLARATION_UNUSED:other'] },
  { name: 'two lines', current: [added], body: `${declaration}\n${declaration}`, expected: [...invalid, 'SERVER_SOURCE_ADDED:test.added'] },
  { name: 'empty value', current: [added], body: 'Server-Source-Increase:', expected: [...invalid, 'SERVER_SOURCE_ADDED:test.added'] },
  { name: 'not a decision reference', current: [added], body: declaration.replace('DECISIONS.md:2091', 'REPORT.md:1'), expected: [...invalid, 'SERVER_SOURCE_ADDED:test.added'] },
  { name: 'declared without increase', current: [row], body: declaration, expected: ['SERVER_SOURCE_DECLARATION_UNUSED:test.added'] },
  { name: 'declared deadline extension', current: [{ ...row, actions: ['a', 'b'], until: '2026-11-02' }], body: declaration.replace('test.added', row.id), expected: ['SERVER_SOURCE_DEADLINE:test.source'] },
  { name: 'declared expired source', current: [{ ...added, until: '2026-10-20' }], body: declaration, expected: ['SERVER_SOURCE_EXPIRED:test.added'] },
  { name: 'pure deletion', current: [], body: '', expected: [] },
  { name: 'declared action on existing source', current: [{ ...row, actions: ['a', 'b'] }], body: declaration.replace('test.added', row.id), expected: [] },
  { name: 'other source remains blocked', current: [added, { ...row, id: 'other' }], body: declaration, expected: ['SERVER_SOURCE_ADDED:other'] },
  { name: 'other action remains blocked', current: [added, { ...row, actions: ['a', 'c'] }], body: declaration, expected: ['SERVER_SOURCE_ACTION:test.source:c'] },
  { name: 'declared duplicate remains blocked', current: [added, added], body: declaration, expected: ['SERVER_SOURCE_DUPLICATE:test.added'] },
  { name: 'existing source unused', current: [row], body: declaration.replace('test.added', row.id), expected: ['SERVER_SOURCE_DECLARATION_UNUSED:test.source'] },
  { name: 'deletion with declaration is unused', current: [], body: declaration, expected: ['SERVER_SOURCE_DECLARATION_UNUSED:test.added'] },
  { name: 'body prose and CRLF', current: [added], body: `## Summary\r\n${declaration}\r\nSome text`, expected: [] },
  ...['0', '-1', 'x', '2091 trailing'].map(line => ({ name: `invalid decision line ${line}`, current: [added], body: declaration.replace('2091', line), expected: [...invalid, 'SERVER_SOURCE_ADDED:test.added'] })),
  { name: 'indented declaration rejected', current: [added], body: ` ${declaration}`, expected: [...invalid, 'SERVER_SOURCE_ADDED:test.added'] },
  { name: 'valid plus malformed line', current: [added], body: `${declaration}\nServer-Source-Increase:`, expected: [...invalid, 'SERVER_SOURCE_ADDED:test.added'] },
  { name: 'prefix id does not declare child source', current: [{ ...added, id: 'admin.character' }], body: declaration.replace('test.added', 'admin'), expected: ['SERVER_SOURCE_ADDED:admin.character', 'SERVER_SOURCE_DECLARATION_UNUSED:admin'] },
  { name: 'mid-line mention is not a declaration', current: [added], body: `See the Server-Source-Increase: test.added DECISIONS.md:2091 note\n${declaration}`, expected: [] },
  { name: 'mid-line mention alone declares nothing', current: [added], body: `See the Server-Source-Increase: test.added DECISIONS.md:2091 note`, expected: ['SERVER_SOURCE_ADDED:test.added'] },
  { name: 'DECISIONS dot is literal', current: [added], body: declaration.replace('DECISIONS.md', 'DECISIONSxmd'), expected: [...invalid, 'SERVER_SOURCE_ADDED:test.added'] },
  { name: 'declared source without why', current: [{ ...added, why: '' }], body: declaration, expected: ['SERVER_SOURCE_EXPIRED:test.added'] },
  { name: 'declared source without source', current: [{ ...added, source: '' }], body: declaration, expected: ['SERVER_SOURCE_EXPIRED:test.added'] },
  { name: 'declared source with non-date until', current: [{ ...added, until: 'tomorrow' }], body: declaration, expected: ['SERVER_SOURCE_EXPIRED:test.added'] },
  { name: 'declared source with trailing date text', current: [{ ...added, until: '2099-11-01x' }], body: declaration, expected: ['SERVER_SOURCE_EXPIRED:test.added'] },
  { name: 'declared source with leading date text', current: [{ ...added, until: 'x2099-11-01' }], body: declaration, expected: ['SERVER_SOURCE_EXPIRED:test.added'] },
  // Current semantics: until < today is expired, so a source expiring today is still valid.
  { name: 'declared source expiring today passes', current: [{ ...added, until: '2026-10-21' }], body: declaration, expected: [] },
  { name: 'ordinary body has no declaration', current: [added], body: '## Summary\nNo increase declared.', expected: ['SERVER_SOURCE_ADDED:test.added'] },
];
for (const scenario of scenarios) {
  test(`SERVER_SOURCES declaration: ${scenario.name}`, () => {
    assert.deepEqual(checkServerSources(scenario.current, [row], '2026-10-21', scenario.body), scenario.expected);
  });
}

const mutants = [
  ['no declaration', 'else failures.push(`SERVER_SOURCE_ADDED:${row.id}`);', 'else void 0;'],
  ['declared source', 'const allowed = row.id === declaredId;', 'const allowed = false;'],
  ['wrong id', 'const allowed = row.id === declaredId;', 'const allowed = Boolean(declaredId);'],
  ['two lines', 'lines.length === 1', 'lines.length > 0'],
  ['empty value', "if (lines.length && !declaration) failures.push('SERVER_SOURCE_DECLARATION_INVALID');", ''],
  ['not a decision reference', 'DECISIONS\\.md', '\\S+'],
  ['declared without increase', 'declaredId && !increased', 'false'],
  ['declared deadline extension', 'row.until > old.until', 'false'],
  ['declared expired source', 'failures.push(`SERVER_SOURCE_EXPIRED:${row.id}`);', 'void 0;'],
  ['pure deletion', 'declaredId && !increased', '!current.length || (declaredId && !increased)'],
  ['declared action on existing source', 'else failures.push(`SERVER_SOURCE_ACTION:${row.id}:${action}`);', 'failures.push(`SERVER_SOURCE_ACTION:${row.id}:${action}`);'],
  ['other action remains blocked', 'const allowed = row.id === declaredId;', 'const allowed = Boolean(declaredId);'],
  ['declared duplicate remains blocked', 'ids.has(row.id)', 'false'],
];
for (const [name, from, to] of mutants) {
  test(`SERVER_SOURCES mutation killed: ${name}`, async () => {
    const target = new URL(`./lib/g211-tt/server-source-ratchet.mjs?mutant=${encodeURIComponent(name)}`, import.meta.url).href;
    let applied = 0;
    const hook = registerHooks({ load(url, context, next) {
      const loaded = next(url, context);
      if (url !== target) return loaded;
      const source = String(loaded.source);
      assert.ok(source.includes(from), `mutation anchor drift: ${name}`);
      applied++;
      return { ...loaded, source: source.replace(from, to) };
    } });
    try {
      const { checkServerSources: mutated } = await import(target);
      const scenario = scenarios.find(entry => entry.name === name);
      assert.equal(applied, 1);
      assert.notDeepEqual(mutated(scenario.current, [row], '2026-10-21', scenario.body), scenario.expected, `SURVIVED: ${name}`);
      console.log(`KILLED ${name}`);
    } finally { hook.deregister(); }
  });
}

// Exercise the real inventory test in a child, with a new runtime source+route only in memory.
// The base module must not see that route; otherwise its eager gate construction throws UNKNOWN.
test('SERVER_SOURCES event wiring and baseline route isolation mutations', { timeout: 120000 }, () => {
  const dir = mkdtempSync(join(tmpdir(), 'g211-source-event-'));
  const eventPath = join(dir, 'event.json');
  const gateUrl = new URL('../ops/ro-stack/command-gate.mjs', import.meta.url).href;
  const routeUrl = new URL('../ops/ro-stack/route-table.mjs', import.meta.url).href;
  const testUrl = import.meta.url;
  const voiceUrl = new URL('../ops/ro-stack/dashboard/voice-message-contract.mjs', import.meta.url).href;
  const anchor = 'base = (await import(';
  // Mutant: the base copy of `file` re-exports the PR tree's file, as the old loader did.
  const overwrite = file => `writeFileSync(join(dir, 'ops/ro-stack/${file}'), "export * from '" + new URL('../ops/ro-stack/${file}', import.meta.url).href + "';"); ${anchor}`;
  const voiceEdit = [voiceUrl, "export const VOICE_ACTION = 'social_voice';", "export const VOICE_ACTION = 'social_voice_changed';"];
  const edits = {
    'drop-read': [[testUrl, "const prBody = process.env.GITHUB_EVENT_NAME === 'pull_request' ? event.pull_request?.body ?? '' : '';", "const prBody = '';"]],
    'mixed-base': [[testUrl, anchor, overwrite('route-table.mjs')]],
    'voice-const': [voiceEdit],
    'voice-const-mixed-base': [voiceEdit, [testUrl, anchor, overwrite('dashboard/voice-message-contract.mjs')]],
  };
  const fixtures = [
    ['declared event', 'pull_request', declaration, '', 0],
    ['missing declaration', 'pull_request', '', '', 1],
    ['null body', 'pull_request', null, '', 1],
    ['push ignores PR body', 'push', declaration, '', 1],
    ['missing event file', 'pull_request', declaration, 'missing-event', 1],
    ['drop declaration read', 'pull_request', declaration, 'drop-read', 1],
    ['base reads current routes', 'pull_request', declaration, 'mixed-base', 1],
    ['PR changes a referenced constant', 'pull_request', declaration, 'voice-const', 1],
    ['base reads current referenced constant', 'pull_request', declaration, 'voice-const-mixed-base', 0],
  ];
  try {
    for (const [name, eventName, body, mutation, status] of fixtures) {
      writeFileSync(eventPath, JSON.stringify({ pull_request: { body } }));
      const hook = `import { registerHooks } from 'node:module';
        registerHooks({ load(url, context, next) {
          const loaded = next(url, context);
          let source = String(loaded.source);
          if (url === ${JSON.stringify(gateUrl)}) {
            source = source.replace('export const SERVER_SOURCES = Object.freeze([',
              "export const SERVER_SOURCES = Object.freeze([\\n  source('test.added', ['stop_farm'], 'fixture', 'J4', '2099-11-01', 'fixture:1'),");
          }
          if (url === ${JSON.stringify(routeUrl)}) {
            source = source.replace('export const NON_COMMAND_ROUTES = Object.freeze([',
              "export const NON_COMMAND_ROUTES = Object.freeze([\\n  entry('POST', '/api/source-fixture', 'fixture', 'fixture:1', { serverSource: 'test.added' }),");
          }
          for (const [target, from, to] of ${JSON.stringify(edits[mutation] ?? [])}) if (url === target) {
            if (!source.includes(from)) throw new Error('MUTANT_ANCHOR_DRIFT');
            source = source.replace(from, () => to);
            console.log('MUTANT_APPLIED');
          }
          return { ...loaded, source };
        } });`;
      const child = spawnSync(process.execPath, ['--max-old-space-size=512', '--import',
        'data:text/javascript,' + encodeURIComponent(hook), '--test', '--test-timeout=30000',
        '--test-name-pattern=source/action inventory only shrinks', fileURLToPath(testUrl)],
      { encoding: 'utf8', timeout: 40000, windowsHide: true, maxBuffer: 1024 * 1024,
        // Base = this checkout, so only the injected test.added is new: a PR that itself declares a real source
        // (one declaration per PR) must not turn every fixture into SERVER_SOURCE_ADDED for that source.
        env: { ...process.env, NODE_TEST_CONTEXT: undefined, G211_TT_BASE_REF: 'HEAD', GITHUB_EVENT_NAME: eventName,
          GITHUB_EVENT_PATH: mutation === 'missing-event' ? join(dir, 'missing.json') : eventPath } });
      const output = (child.stdout ?? '') + (child.stderr ?? '');
      assert.equal(child.error, undefined, output);
      assert.doesNotMatch(output, /SyntaxError|ReferenceError|testTimeoutFailure|cancelledByParent/);
      assert.equal(child.status, status, `${name}\n${output}`);
      if (mutation === 'mixed-base') assert.match(output, /SERVER_SOURCE_UNKNOWN/);
      else if (mutation === 'voice-const') assert.match(output, /SERVER_SOURCE_ACTION:social.voice:social_voice_changed/);
      else if (status === 1) assert.match(output, /SERVER_SOURCE_ADDED:test.added/);
      if (edits[mutation]) assert.match(output, /MUTANT_APPLIED/);
      console.log(`${edits[mutation] ? 'KILLED' : 'EVENT'} ${name} rc=${child.status}`);
    }
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
