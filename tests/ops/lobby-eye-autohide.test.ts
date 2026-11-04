// User 2026-11-04 15:3x: hidden HUD has a three-second return key, never interrupts the animation.
import assert from 'node:assert/strict';
import {it} from 'vitest';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {checkLobbyEye, checkLobbyEyeRecovery} from '../../scripts/lib/lobby-eye-check.mjs';
import {withFolderLobby} from '../../scripts/lib/lobby-folder-check.mjs';

it('hides the return key after exactly three seconds through the public lobby entry', async () => {
  await withFolderLobby(async (page: import('playwright').Page) => {
    if (await page.locator('#chatDockMinimize').isVisible()) await page.locator('#chatDockMinimize').click();
    await page.clock.pauseAt(new Date(await page.evaluate(() => Date.now() + 1000)));
    await page.locator('.lobby-eye').click();
    await page.clock.runFor(2999);
    assert.equal(await page.locator('.lobby-eye').isVisible(), true, 'RETURN_KEY_BEFORE_DEADLINE');
    await page.clock.runFor(1);
    assert.equal(await page.locator('.lobby-eye').isVisible(), false, 'RETURN_KEY_DEADLINE');
  }, {configure: async (context: import('playwright').BrowserContext) => { await context.clock.install(); }});
}, 120000);

it('keeps hidden HUD state across shock, cooldown, chest reaction, restore and lobby reentry', async () => {
  await checkLobbyEye();
}, 120000);

it('suppresses late hints, toast, pet and chat UI without hiding the animation', async () => {
  await withFolderLobby(async (page: import('playwright').Page) => {
    await page.locator('.lobby-eye').click();
    const selectors = ['.lobby-hint', '.side-rail-hint', '#worldMapArrivalToast', '#supportDebugBanner', '#petCompanion', '#chatDock', '#chatDockToggle'];
    for (const selector of selectors) {
      await page.locator(selector).evaluateAll(nodes => nodes.forEach(node => { node.removeAttribute('hidden'); node.classList.remove('hidden'); node.classList.add('show'); }));
      assert.equal(await page.locator(selector).first().isVisible(), false, 'HIDDEN_LATE_UI: ' + selector);
    }
    assert.equal(await page.locator('.lobby-stage video').first().isVisible(), true, 'ANIMATION_REMAINS_VISIBLE');
    await page.locator('.lobby-eye').click();
    assert.equal(await page.locator('.lobby-show').isVisible(), true, 'OTHER_STATES_KEEP_CHROME');
  });
}, 120000);

it.each(['chat', 'taken', 'empty'])('recovers hidden HUD through the public lobby with %s', async mode => {
  await checkLobbyEyeRecovery({mode});
}, 120000);

const mutants = [
  {name: 'delete three-second deadline', file: 'lobby-eye.mjs', from: 'timer = setTimeout(hide, 3000);', to: '', reason: 'RETURN_KEY_HIDDEN'},
  {name: 'cooldown click starts shock', file: 'lobby-npc-registry.mjs', from: 'active || Date.now() - lastShockEnd < SHOCK_CLICK_COOLDOWN_MS', to: 'active', reason: 'COOLDOWN_NEVER_STARTS_SHOCK'},
  {name: 'delete lobby outcome wiring', file: 'lobby-stage.mjs', from: 'onClickOutcome: outcome => eye?.onClickOutcome(outcome), ', to: '', reason: 'RETURN_KEY_VISIBLE'},
];
it.each(mutants)('kills registerHooks memory mutation: $name', mutation => {
  const target = new URL('../../ops/ro-stack/dashboard/' + mutation.file, import.meta.url).href;
  const script = `
    import assert from 'node:assert/strict';
    import {readFileSync} from 'node:fs';
    import {registerHooks} from 'node:module';
    const target = ${JSON.stringify(target)}, mutation = ${JSON.stringify(mutation)};
    registerHooks({load(url, context, next) {
      if (url !== target) return next(url, context);
      const source = readFileSync(new URL(url), 'utf8');
      assert.equal(source.split(mutation.from).length - 1, 1, 'MUTATION_ANCHOR_NOT_FOUND');
      console.log('MUTATION_APPLIED', mutation.name);
      return {format: 'module', shortCircuit: true, source: 'export default ' + JSON.stringify(source.replace(mutation.from, mutation.to))};
    }});
    const {default: source} = await import(target);
    const {checkLobbyEye} = await import(${JSON.stringify(new URL('../../scripts/lib/lobby-eye-check.mjs', import.meta.url).href)});
    await checkLobbyEye({transform: (p, text) => p === '/' + mutation.file ? source : text});
  `;
  const result = spawnSync(process.execPath, ['--max-old-space-size=1024', '--input-type=module', '-e', script], {
    cwd: fileURLToPath(new URL('../../', import.meta.url)), encoding: 'utf8', timeout: 90000,
  });
  console.log(result.stdout, result.stderr);
  assert.ifError(result.error);
  assert.equal(result.status, 1);
  assert.match(result.stdout, /MUTATION_APPLIED/);
  assert.doesNotMatch(result.stderr, /SyntaxError|ReferenceError|TypeError|MUTATION_ANCHOR_NOT_FOUND/);
  assert.match(result.stderr, /AssertionError/);
  assert.ok(result.stderr.includes(mutation.reason), 'expected behavior kills mutation: ' + mutation.reason);
}, 120000);
