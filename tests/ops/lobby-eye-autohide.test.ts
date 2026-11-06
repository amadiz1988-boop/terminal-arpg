// User 2026-11-04 15:3x: hidden HUD has a three-second return key, never interrupts the animation.
import assert from 'node:assert/strict';
import {it} from 'vitest';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {checkLobbyEye, checkLobbyEyeRecovery, checkLobbyEyeKeyboard} from '../../scripts/lib/lobby-eye-check.mjs';
import {withFolderLobby} from '../../scripts/lib/lobby-folder-check.mjs';
import {checkStatusBarMeta, checkLobbyFullBleed, checkLobbyFullscreen} from '../../scripts/lib/lobby-fullbleed-check.mjs';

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
    await page.clock.pauseAt(new Date(await page.evaluate(() => Date.now() + 1000)));
    await page.locator('.lobby-eye').click();
    const selectors = ['.lobby-hint', '.side-rail-hint', '#worldMapArrivalToast', '#supportDebugBanner', '#petCompanion', '#chatDock', '#chatDockToggle'];
    for (const selector of selectors) {
      await page.locator(selector).evaluateAll(nodes => nodes.forEach(node => { node.removeAttribute('hidden'); node.classList.remove('hidden'); node.classList.add('show'); }));
      assert.equal(await page.locator(selector).first().isVisible(), false, 'HIDDEN_LATE_UI: ' + selector);
    }
    assert.equal(await page.locator('.lobby-stage video').first().isVisible(), true, 'ANIMATION_REMAINS_VISIBLE');
    await page.clock.runFor(3001);
    await page.keyboard.press('Escape');
    await page.locator('.lobby-eye').click();
    assert.equal(await page.locator('.lobby-show').isVisible(), true, 'OTHER_STATES_KEEP_CHROME');
  }, {configure: async (context: import('playwright').BrowserContext) => { await context.clock.install(); }});
}, 120000);

it('restores hidden HUD by real Tab, Enter and Escape after the deadline', async () => {
  await checkLobbyEyeKeyboard();
}, 120000);

it('kills registerHooks memory mutation: delete keyboard recovery', () => {
  const target = new URL('../../ops/ro-stack/dashboard/lobby-eye.mjs', import.meta.url).href;
  const script = `
    import assert from 'node:assert/strict';
    import {readFileSync} from 'node:fs';
    import {registerHooks} from 'node:module';
    const target = ${JSON.stringify(target)};
    registerHooks({load(url, context, next) {
      if (url !== target) return next(url, context);
      const source = readFileSync(new URL(url), 'utf8');
      const from = "button.ownerDocument.addEventListener('keydown', onKeyDown);";
      assert.equal(source.split(from).length - 1, 1, 'MUTATION_ANCHOR_NOT_FOUND');
      console.log('MUTATION_APPLIED delete keyboard recovery');
      return {format: 'module', shortCircuit: true, source: 'export default ' + JSON.stringify(source.replace(from, ''))};
    }});
    const {default: source} = await import(target);
    const {checkLobbyEyeKeyboard} = await import(${JSON.stringify(new URL('../../scripts/lib/lobby-eye-check.mjs', import.meta.url).href)});
    await checkLobbyEyeKeyboard({transform: (p, text) => p === '/lobby-eye.mjs' ? source : text});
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
  assert.ok(result.stderr.includes('KEYBOARD_CAN_RESTORE_RETURN_KEY'), 'keyboard behavior kills mutation');
}, 120000);

it.each(['chat', 'taken', 'empty'])('recovers hidden HUD through the public lobby with %s', async mode => {
  await checkLobbyEyeRecovery({mode});
}, 120000);

const mutants = [
  {name: 'delete three-second deadline', file: 'lobby-eye.mjs', from: 'timer = setTimeout(hide, 3000);', to: '', reason: 'RETURN_KEY_HIDDEN'},
  {name: 'cooldown click starts shock', file: 'lobby-npc-registry.mjs', from: 'active || Date.now() - lastShockEnd < SHOCK_CLICK_COOLDOWN_MS', to: 'active', reason: 'COOLDOWN_NEVER_STARTS_SHOCK'},
  {name: 'delete lobby outcome wiring', file: 'lobby-stage.mjs', from: 'onClickOutcome: outcome => eye?.onClickOutcome(outcome), ', to: '', reason: 'RETURN_KEY_HIDDEN'},
  {name: 'let revealed key steal original click', file: 'lobby-eye.mjs', from: "if (button.classList.contains('is-autohidden')) event.target.setPointerCapture(event.pointerId);", to: '', reason: 'HIDDEN_STAGE_STARTS_SHOCK'},
  ...['chat', 'empty'].map(mode => ({name: 'delete independent pointerdown with ' + mode, file: 'lobby-eye.mjs', from: "panel.addEventListener('pointerdown', onPointerDown, true);", to: '', reason: 'USER_CAN_RESTORE_RETURN_KEY', mode})),
  {name: 'hide system dialogs again', file: 'lobby-stage.css', from: '/* Hidden mode suppresses asynchronous chrome, never system dialogs or their actions. */', to: 'body.lobby-live.lobby-eye-off :is([role="dialog"], [role="alertdialog"], #stateStreamTakenDialog), body.lobby-live.lobby-eye-off :is([role="dialog"], [role="alertdialog"], #stateStreamTakenDialog) * { visibility: hidden !important; pointer-events: none !important; }', reason: 'SESSION_TAKEOVER_ACTION_REACHABLE', mode: 'taken'},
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
    const {checkLobbyEye, checkLobbyEyeRecovery} = await import(${JSON.stringify(new URL('../../scripts/lib/lobby-eye-check.mjs', import.meta.url).href)});
    const transform = (p, text) => p === '/' + mutation.file ? source : text;
    if (mutation.mode) await checkLobbyEyeRecovery({mode: mutation.mode, transform});
    else await checkLobbyEye({transform});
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

// G8L-211 full-bleed: the page is drawn behind the iPhone status bar (black-translucent), so the stage starts at y=0 in both HUD states.
it('declares the black-translucent status bar style in index.html', () => {
  checkStatusBarMeta();
});

it('fills the lobby stage to y=0 in portrait and landscape, normal and hidden, while the top HUD clears the safe area', async () => {
  await checkLobbyFullBleed();
}, 180000);

it('enters full screen once when the HUD hides, leaves once on restore, and tolerates missing or refused full screen', async () => {
  await checkLobbyFullscreen();
}, 180000);
