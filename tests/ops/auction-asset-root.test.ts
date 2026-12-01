// R8: private media checks follow the admitted stack pin without an environment override.
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
import {pathToFileURL} from 'node:url';
import {join, resolve} from 'node:path';
import {it} from 'vitest';

const REPO = resolve(import.meta.dirname, '../..');
const FALLBACK = 'C:/Users/Administrator/Pictures/ROIMG/auction-sins';
const HELPER = pathToFileURL(join(REPO, 'scripts/lib/auction-asset-root.mjs')).href;
function fixture() {
  const temp = mkdtempSync(resolve('..', 'auction-root-'));
  const configFile = join(temp, 'stack.config.psd1'), privateAssetsRoot = join(temp, 'auction');
  const trees = ['1'.repeat(64), '2'.repeat(64)].map(sha => join(privateAssetsRoot, sha));
  const pin = (index: number, key = 'AuctionAssetRootRelative') => writeFileSync(configFile, `@{\n  ${key} = '.local/ro-stack/private-assets/auction/${index === 0 ? '1'.repeat(64) : '2'.repeat(64)}'\n}\n`);
  const options = {env: {}, configFile, privateAssetsRoot};
  return {temp, options, trees, pin, close: () => rmSync(temp, {recursive: true, force: true})};
}

it('an explicit auction asset root wins even without a config or an existing directory', async () => {
  const temp = mkdtempSync(resolve('..', 'auction-root-'));
  try {
    const {resolveAuctionAssetRoot} = await import('../../scripts/lib/auction-asset-root.mjs');
    assert.equal(resolveAuctionAssetRoot({env: {G8L_AUCTION_ASSET_ROOT: 'explicit-root'}, configFile: join(temp, 'absent.psd1'), privateAssetsRoot: temp}), 'explicit-root');
  } finally { rmSync(temp, {recursive: true, force: true}); }
});

it('without an override the existing pinned directory wins, and changing only the pin selects the other tree', async () => {
  const f = fixture();
  try {
    const {resolveAuctionAssetRoot} = await import('../../scripts/lib/auction-asset-root.mjs');
    for (const tree of f.trees) mkdirSync(tree, {recursive: true});
    for (const index of [0, 1]) {
      f.pin(index);
      assert.equal(resolveAuctionAssetRoot(f.options), f.trees[index]);
      assert.equal(resolveAuctionAssetRoot({...f.options, env: {G8L_AUCTION_ASSET_ROOT: ''}}), f.trees[index]);
    }
  } finally { f.close(); }
});

it.each(['missing config', 'missing tree', 'file instead of directory', 'wrong config key', 'invalid sha'])('falls back to ROIMG for %s', async reason => {
  const f = fixture();
  try {
    const {resolveAuctionAssetRoot} = await import('../../scripts/lib/auction-asset-root.mjs');
    if (reason !== 'missing config') f.pin(0);
    if (reason === 'file instead of directory') {
      mkdirSync(f.options.privateAssetsRoot, {recursive: true}); writeFileSync(f.trees[0], 'not a directory');
    }
    if (reason === 'wrong config key') { mkdirSync(f.trees[0], {recursive: true}); f.pin(0, 'OtherAssetRootRelative'); }
    if (reason === 'invalid sha') writeFileSync(f.options.configFile, "@{\n  AuctionAssetRootRelative = '.local/ro-stack/private-assets/auction/not-a-tree'\n}\n");
    assert.equal(resolveAuctionAssetRoot(f.options), FALLBACK);
  } finally { f.close(); }
});

it('the default call follows the real admitted tree with no environment override', async () => {
  const {resolveAuctionAssetRoot} = await import('../../scripts/lib/auction-asset-root.mjs');
  const record = JSON.parse(readFileSync(join(REPO, 'docs/project-control/world-tree-auction-v1-private-assets.json'), 'utf8'));
  assert.equal(resolveAuctionAssetRoot({env: {}}), join('C:/Users/Administrator/.codex/private-assets/auction', record.assetTreeSha256));
});

// Node's load hook mutates only memory; the same assertion must pass before each negative control.
it.each([
  ['ignores pin', 'return tree;', 'return FALLBACK_ROOT;'],
  ['reads wrong key', 'AuctionAssetRootRelative', 'AuctionAssetRootWrong'],
])('kills helper mutation: %s', (_name, from, to) => {
  const f = fixture();
  try {
    mkdirSync(f.trees[0], {recursive: true}); f.pin(0);
    const hook = `import {registerHooks} from 'node:module';
      registerHooks({load(url, context, next) {
        const loaded = next(url, context);
        if (url !== ${JSON.stringify(HELPER)}) return loaded;
        const source = String(loaded.source), from = ${JSON.stringify(from)};
        if (source.split(from).length !== 2) throw Error('mutation anchor drift');
        return {...loaded, source: source.replace(from, () => ${JSON.stringify(to)})};
      }});`;
    const script = `import assert from 'node:assert/strict';
      import {resolveAuctionAssetRoot} from ${JSON.stringify(HELPER)};
      assert.equal(resolveAuctionAssetRoot(${JSON.stringify(f.options)}), ${JSON.stringify(f.trees[0])});`;
    const run = (mutant: boolean) => spawnSync(process.execPath, [
      '--max-old-space-size=512', ...(mutant ? ['--import', 'data:text/javascript,' + encodeURIComponent(hook)] : []), '--input-type=module', '-e', script,
    ], {cwd: REPO, encoding: 'utf8', timeout: 30_000, windowsHide: true});
    const original = run(false); assert.equal(original.status, 0, original.stderr);
    const mutant = run(true); assert.equal(mutant.status, 1, mutant.stdout + mutant.stderr);
    assert.match(mutant.stderr, /AssertionError/);
  } finally { f.close(); }
}, 60_000);

// Vite owns TS loading, so its transform hook supplies the in-memory call-site mutation (M36).
it('kills consumer mutation: lobby-thumbs drops the helper call and hardcodes ROIMG', () => {
  const temp = mkdtempSync(resolve('..', 'auction-root-consumer-'));
  try {
    const config = join(temp, 'vitest.config.mjs');
    const env = {...process.env}; delete env.G8L_AUCTION_ASSET_ROOT;
    const run = (mutant: boolean) => {
      writeFileSync(config, `export default {
        root: ${JSON.stringify(REPO)},
        plugins: [{name: 'auction-root-negative-control', enforce: 'pre', transform(source, id) {
          if (!${mutant} || id.split('?')[0].replaceAll('\\\\', '/').endsWith('/tests/ops/lobby-thumbs.test.ts') === false) return;
          const from = "(await import('../../scripts/lib/auction-asset-root.mjs')).resolveAuctionAssetRoot()";
          if (source.split(from).length !== 2) throw Error('consumer mutation anchor drift');
          return source.replace(from, () => ${JSON.stringify(JSON.stringify(FALLBACK))});
        }}],
        test: {environment: 'node', include: ['tests/ops/lobby-thumbs.test.ts']}
      };`);
      return spawnSync(process.execPath, ['--max-old-space-size=1024', join(REPO, 'node_modules/vitest/vitest.mjs'), 'run', '--config', config], {cwd: REPO, env, encoding: 'utf8', timeout: 90_000, windowsHide: true});
    };
    const original = run(false); assert.equal(original.status, 0, original.stdout + original.stderr);
    const mutant = run(true); assert.equal(mutant.status, 1, mutant.stdout + mutant.stderr);
    assert.match(mutant.stdout + mutant.stderr, /ENOENT[^\n]*[\\/]thumbs[\\/]/);
    assert.match(mutant.stdout + mutant.stderr, /4 failed/);
  } finally { rmSync(temp, {recursive: true, force: true}); }
}, 180_000);
