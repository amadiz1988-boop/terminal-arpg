// G8L-211 iPhone home-screen bottom gap, WebKit against the iOS 26 model in lobby-fullbleed-check.mjs. Mutants edit only the served bytes.
import assert from 'node:assert/strict';
import test from 'node:test';
import path from 'node:path';
import {
  STANDALONE_SCREENS, STANDALONE_SURFACES, STANDALONE_MODELS, measureStandaloneBottom, assertStandaloneBottom,
} from './lib/lobby-fullbleed-check.mjs';

const RULE = 'html { min-height: min(100lvh, calc(100% + env(safe-area-inset-top))); }';
const SHOTS = process.env.LOBBY_BOTTOM_SHOT_DIR || null;
const shot = (model, surface, screen) => SHOTS && surface === 'lobby' ? path.join(SHOTS, `${model}-${screen.name}.png`) : null;

for (const screen of STANDALONE_SCREENS) for (const model of Object.keys(STANDALONE_MODELS)) for (const surface of STANDALONE_SURFACES) {
  await test(`${screen.name} ${model} ${surface}: page reaches the screen bottom without extra scroll`, {timeout: 120000}, async () => {
    const m = await measureStandaloneBottom({screen, model, surface, shotPath: shot(model, surface, screen)});
    console.log('MEASURE', screen.name, model, surface, JSON.stringify({start: m.start, tall: m.tall, innerHeight: m.innerHeight, scrollHeight: m.scrollHeight, root: m.root, stage: m.stage, tabs: m.tabs}));
    assertStandaloneBottom(m, {model, surface});
  });
}

const MUTANTS = [
  {name: 'delete the rule', from: RULE, to: '', model: 'translucent-short', code: 'VIEWPORT_STAYS_SHORT'},
  {name: 'drop the status bar term', from: 'calc(100% + env(safe-area-inset-top))', to: '100%', model: 'translucent-short', code: 'VIEWPORT_STAYS_SHORT'},
  {name: 'add the bottom inset instead of the top', from: 'env(safe-area-inset-top))); }', to: 'env(safe-area-inset-bottom))); }', model: 'translucent-short', code: 'PAGE_GAINED_SCROLL'},
  {name: 'subtract the status bar', from: '100% + env', to: '100% - env', model: 'translucent-short', code: 'VIEWPORT_STAYS_SHORT'},
  {name: 'cap at the dynamic height', from: 'min(100lvh,', to: 'min(100dvh,', model: 'translucent-short', code: 'VIEWPORT_STAYS_SHORT'},
  {name: 'gate on display-mode standalone (manifest says browser)', from: RULE, to: `@media (display-mode: standalone) { ${RULE} }`, model: 'translucent-short', code: 'VIEWPORT_STAYS_SHORT'},
  {name: 'drop the screen cap', from: 'min(100lvh, calc(100% + env(safe-area-inset-top)))', to: 'calc(100% + env(safe-area-inset-top))', model: 'translucent-short', code: 'PAGE_GAINED_SCROLL'},
  {name: 'drop the screen cap once WebKit is fixed', from: 'min(100lvh, calc(100% + env(safe-area-inset-top)))', to: 'calc(100% + env(safe-area-inset-top))', model: 'translucent-fixed-webkit', code: 'PAGE_GAINED_SCROLL'},
  {name: 'unconditional screen height with an opaque bar (WebKit 316008)', from: 'min(100lvh, calc(100% + env(safe-area-inset-top)))', to: '100lvh', model: 'opaque-status-bar', code: 'PAGE_GAINED_SCROLL'},
  {name: 'stage stops above the screen bottom', from: '.lobby-stage { position: fixed; inset: 0;', to: '.lobby-stage { position: fixed; inset: 0 0 34px;', file: '/lobby-stage.css', model: 'translucent-short', code: 'STAGE_NOT_FULL_SCREEN'},
  {name: 'bottom bar lifted by the home indicator', from: 'bottom: 0 !important;', to: 'bottom: 34px !important;', file: '/mobile-nav.css', model: 'translucent-short', code: 'BOTTOM_BAR_NOT_AT_SCREEN_BOTTOM'},
  {name: 'stage starts below the status bar', from: '.lobby-stage { position: fixed; inset: 0;', to: '.lobby-stage { position: fixed; inset: 59px 0 0;', file: '/lobby-stage.css', model: 'translucent-short', code: 'STAGE_NOT_FULL_SCREEN'},
  {name: 'painted black band over the last rows', from: '.lobby-stage { position: fixed; inset: 0;', to: 'body::after { content: ""; position: fixed; left: 0; right: 0; bottom: 0; height: 34px; background: #000; z-index: 2147483647; } .lobby-stage { position: fixed; inset: 0;', file: '/lobby-stage.css', model: 'translucent-short', code: 'BOTTOM_BAND'},
  {name: 'top bar back under the status bar', from: '--top-edge: max(5px, env(safe-area-inset-top));', to: '--top-edge: 5px;', file: '/game-glass.css', model: 'translucent-short', code: 'TOP_HUD_UNDER_STATUS_BAR'},
];
for (const mutant of MUTANTS) await test(`mutant killed: ${mutant.name}`, {timeout: 120000}, async () => {
  const file = mutant.file ?? '/styles.css';
  let applied = 0;
  const m = await measureStandaloneBottom({screen: STANDALONE_SCREENS[0], model: mutant.model, surface: 'lobby', transform: (pathname, text) => {
    if (pathname !== file) return text;
    assert.ok(text.includes(mutant.from), `MUTATION_ANCHOR_NOT_FOUND ${mutant.name}`);
    applied++;
    return text.replace(mutant.from, mutant.to);
  }});
  assert.equal(applied, 1, 'mutant applied once');
  assert.throws(() => assertStandaloneBottom(m, {model: mutant.model, surface: 'lobby'}), error => error.message.includes(mutant.code));
  console.log('KILLED', mutant.name, mutant.code);
});
