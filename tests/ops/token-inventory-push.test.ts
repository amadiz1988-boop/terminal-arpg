import {expect, it} from 'vitest';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {fileURLToPath} from 'node:url';

const exec = promisify(execFile);
const root = fileURLToPath(new URL('../../', import.meta.url));
const fixture = new URL('../../scripts/lib/dashboard-browser-fixture.mjs', import.meta.url).href;
// Execute the complete dashboard. The actual app owns the merge and setCharacterHeader -> TopBar rendering.
const scenario = `
import assert from 'node:assert/strict';
import {createDashboardFixture} from ${JSON.stringify(fixture)};
const h = await createDashboardFixture();
try {
  const page = await h.browser.newPage({viewport: {width: 390, height: 844}});
  await page.goto('http://127.0.0.1:' + h.server.address().port + '/', {waitUntil: 'load'});
  await page.waitForFunction(() => typeof StateDelta?.createDeltaClient === 'function' && globalThis.TopBar && typeof applyPushed === 'function');
  await page.addScriptTag({url: 'http://127.0.0.1:' + h.server.address().port + '/state-apply.js'});
  const value = () => page.evaluate(() => ({hidden: document.getElementById('topBarTokens').hidden,
    text: document.getElementById('topBarTokenCount').textContent, zeny: document.getElementById('topBarZeny').textContent}));
  // Public StateDelta client entry, with the real application's state consumer (no project()/renderer shortcuts).
  await page.evaluate(() => {
    document.getElementById('game').classList.remove('hidden');
    globalThis.tokenClient = StateDelta.createDeltaClient({getState: () => lastState,
      apply: body => {const previous = lastState; applyPushed(body);
        globalThis.tokenDirtyCells = StateApply.dirtyCells(body, previous, lastState);},
      fullState: body => applyPushed(body), reconnect() {throw Error('unexpected reconnect');}});
  });
  const send = (type, seq, f = {}, extra = {}) => page.evaluate(({type, seq, f, extra}) =>
    globalThis.tokenClient.handle(type, {v: 1, cid: 7, epoch: 'tokens', seq, f, ...extra}), {type, seq, f, extra});
  await send('full', 1, {name: '測試角色', phase: 'IDLE', hp: [10, 10], sp: [5, 5], zeny: 20053});
  assert.equal((await value()).hidden, true, 'unknown inventory does not invent a zero token balance');
  await send('full', 2, {inv: {gen: 1, d: [{i: 0, id: 60000, n: 20053, eq: 0}, {i: 1, id: 501, n: 30, eq: 0}]}});
  assert.equal((await value()).text, '20K', 'Native bag reaches the top bar with the existing compact format');
  assert.equal((await value()).hidden, false, 'a known token balance is visible');
  assert.equal((await value()).zeny, '20K', 'Zeny keeps its existing integer-zero abbreviation');
  const requests = [];
  page.on('request', req => {if (/\\/api\\/(state|ro\\/agents)/.test(req.url())) requests.push(req.url());});
  await send('delta', 3, {inv: {gen: 2, d: [{i: 0, id: 60000, n: 1050, eq: 0}, {i: 2, id: 60000, n: 1000, eq: 0}]}});
  assert.equal((await value()).text, '2K', 'all token stacks are summed after slot replacement');
  assert.deepEqual(await page.evaluate(() => [...globalThis.tokenDirtyCells].sort()), ['inv:0', 'inv:2', 'invTotal'],
    'token projection keeps the existing inventory cell diff instead of triggering a full repaint');
  await send('delta', 4, {hp: [9, 10], wallet: 999999});
  assert.equal((await value()).text, '2K', 'unrelated fields and wallet are not inventory token authority');
  await send('delta', 3, {inv: {gen: 3, d: [{i: 0, id: 60000, n: 9999}]}});
  await send('delta', 5, {inv: {gen: 3, d: []}}, {cid: 99});
  assert.equal((await value()).text, '2K', 'old and foreign inventory frames cannot overwrite tokens');
  await page.evaluate(() => StateDelta.commands.deliver({command: {commandId: 'tokens-result', charId: 7,
    action: 'use', status: 'CONFIRMED', receipt: {amount: 99999}}}));
  assert.equal((await value()).text, '2K', 'a result row does not invent an inventory balance');
  await send('patch', 5, {}, {s: {derived: {gachaTokens: 99999}, inventory: []}});
  assert.equal((await value()).text, '2K', 'read-model result patch cannot overwrite Native inventory tokens');
  await send('delta', 5, {inv: {gen: 3, d: [{i: 0, id: 501, n: 2, eq: 0}, {i: 2, id: 0, n: 0}]}});
  assert.equal((await value()).text, '0', 'replacement and deletion remove every token stack');
  assert.equal((await value()).hidden, false, 'an authoritative zero is visible');
  await send('delta', 6, {inv: {gen: 4, d: [{i: 4, id: 60000, n: 20053, eq: 0}]}});
  await send('full', 7, {inv: {gen: 4, n: 2}});
  assert.equal((await value()).text, '20K', 'summary-only map full preserves inventory tokens');
  await send('full', 8, {inv: {gen: 5, d: []}});
  assert.equal((await value()).text, '0', 'authoritative empty full clears prior tokens');
  await send('delta', 9, {inv: {gen: 6, d: [{i: 3, id: 60000, n: 999, eq: 0}]}});
  assert.equal((await value()).text, '999', 'unabbreviated tokens remain integers');
  await page.evaluate(() => globalThis.tokenClient.release());
  await send('full', 1, {name: '另一位測試角色', phase: 'IDLE'}, {cid: 8, epoch: 'other-character'});
  assert.equal((await value()).hidden, true, 'released character token balance cannot leak into a different character');
  await send('delta', 2, {inv: {gen: 7, d: [{i: 0, id: 60000, n: 20053}]}}, {cid: 7, epoch: 'tokens'});
  assert.equal((await value()).hidden, true, 'late inventory from the previous character remains ignored');
  await send('full', 2, {inv: {gen: 1, d: []}}, {cid: 8, epoch: 'other-character'});
  assert.equal((await value()).text, '0', 'the new character owns its own known empty balance');
  assert.deepEqual(requests, [], 'inventory pushes add no state or command reads');
  console.log('TOKEN_INVENTORY_PUBLIC_UI_PASS');
} finally {await h.close();}
`;

const mutations = [
  {name: 'derived inventory connection removed', file: '/state-delta.js',
    from: 'derived.gachaTokens = out.inventory.reduce((total, item) => total + (Number(item.itemId) === 60000 ? Number(item.amount) : 0), 0);', to: '',
    assertion: 'Native bag reaches the top bar with the existing compact format'},
  {name: 'derived inventory cell registration removed', file: '/state-apply.js',
    from: "    'derived.gachaTokens': {cells: []}, // setCharacterHeader paints the top bar outside this cell scheduler", to: '',
    assertion: 'token projection keeps the existing inventory cell diff instead of triggering a full repaint'},
];
function hook(mutation: typeof mutations[number]) {
  // The static fixture reads browser assets through fs; registerHooks changes those bytes only in this child.
  return 'data:text/javascript;base64,' + Buffer.from(`import fs from 'node:fs'; import {registerHooks,syncBuiltinESMExports} from 'node:module';
    const m=${JSON.stringify(mutation)};
    const change=(path,text)=>{if(!String(path).replaceAll('\\\\','/').endsWith(m.file))return text;
      text=String(text);if(text.split(m.from).length!==2)throw Error('MUTATION_TARGET_NOT_UNIQUE');return text.replace(m.from,m.to);};
    const read=fs.readFileSync;fs.readFileSync=function(path,...args){return change(path,read.call(this,path,...args));};syncBuiltinESMExports();
    registerHooks({load(url,context,next){const result=next(url,context);return result.source?{...result,source:change(url,result.source)}:result;}});`).toString('base64');
}
async function run(mutation?: typeof mutations[number]) {
  return exec(process.execPath, ['--max-old-space-size=512', ...(mutation ? ['--import=' + hook(mutation)] : []), '--input-type=module', '-e', scenario],
    {cwd: root, timeout: 90000, windowsHide: true, maxBuffer: 1024 * 1024});
}
it('Native inventory full/delta/result paths reach the actual token chip without reads', async () => {
  const {stdout} = await run();
  expect(stdout).toContain('TOKEN_INVENTORY_PUBLIC_UI_PASS');
}, 100000);
for (const mutation of mutations) it(`token mutation killed: ${mutation.name}`, async () => {
  const result = await run(mutation).then(r => ({code: 0, stderr: r.stderr}), e => ({code: e.code, stderr: String(e.stderr)}));
  expect(result.code).toBe(1);
  expect(result.stderr).toContain('AssertionError');
  expect(result.stderr).toContain(mutation.assertion);
  expect(result.stderr).not.toMatch(/SyntaxError|ReferenceError|TypeError|MUTATION_TARGET_NOT_UNIQUE/);
}, 100000);
