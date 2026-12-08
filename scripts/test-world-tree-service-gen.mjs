// CI-824-TW World Tree generator test + isolated example. Runs in a temporary sandbox
// (finally-cleaned); reads the Native source read-only and never touches a runtime.
// Usage: node scripts/test-world-tree-service-gen.mjs [--native-root <native>] [--keep <dir>]
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
import {run, apply, WEB_PATHS, NATIVE_PATHS} from './world-tree-service-gen.mjs';
const repo = path.resolve(import.meta.dirname, '..');
const args = Object.fromEntries(process.argv.slice(2).flatMap((v, i, a) => v.startsWith('--') ? [[v.slice(2), a[i + 1]]] : []));
const nativeRoot = args['native-root'] ? path.resolve(args['native-root']) : process.env.WORLD_TREE_NATIVE_ROOT ?? null;
const examples = path.join(repo, 'ops/ro-stack/world-tree-services/examples');
let checks = 0;
const t = async (name, fn) => { await fn(); checks++; console.log('PASS', name); };
const sandbox = fs.mkdtempSync(path.join(os.tmpdir(), 'world-tree-gen-'));
const web = path.join(sandbox, 'web'), nativeOut = path.join(sandbox, 'native'), extra = path.join(sandbox, 'extra');
const copy = r => { fs.mkdirSync(path.dirname(path.join(web, r)), {recursive: true}); fs.cpSync(path.join(repo, r), path.join(web, r), {recursive: true}); };
const read = (root, r) => fs.readFileSync(path.join(root, r), 'utf8').replace(/\r\n/g, '\n');
const exampleDir = (...names) => {
  const dir = fs.mkdtempSync(path.join(sandbox, 'cfg-'));
  for (const n of names) fs.copyFileSync(path.join(examples, n + '.json'), path.join(dir, n + '.json'));
  return dir;
};
const codes = r => r.errors.map(e => e.code);
const opts = (dirs, more = {}) => ({webRoot: web, nativeRoot, nativeOut: nativeRoot ? nativeOut : undefined, profile: 'test', extraDirs: dirs, ...more});
try {
  for (const r of [WEB_PATHS.index, WEB_PATHS.dashboard, 'ops/ro-stack/dashboard/world-tree', 'ops/ro-stack/dashboard/refine-contract.mjs',
    'ops/ro-stack/world-tree-services/services', 'ops/ro-stack/world-tree-services/templates']) copy(r);
  fs.mkdirSync(path.join(web, 'scripts'));
  fs.rmSync(path.join(web, WEB_PATHS.registry));
  const all = exampleDir('exchange_test_a', 'exchange_test_b', 'card_removal_pending');

  await t('dry-run plans skeleton, registry, index blocks and Native outputs without writing', async () => {
    const before = read(web, WEB_PATHS.index);
    const cli = spawnSync(process.execPath, [path.join(repo, 'scripts/world-tree-service-gen.mjs'), '--web-root', web,
      '--profile', 'test', '--services', all, ...(nativeRoot ? ['--native-root', nativeRoot, '--native-out', nativeOut] : [])], {encoding: 'utf8'});
    assert.equal(cli.status, 0, cli.stdout + cli.stderr);
    assert.match(cli.stdout, /DRY_RUN no files written/);
    assert.match(cli.stdout, /CREATE\s+CREATE_ONCE\s+web:ops\/ro-stack\/dashboard\/world-tree\/handlers\/card_removal\.mjs/);
    assert.match(cli.stdout, /^\s*SKIP_EXISTS\s+CREATE_ONCE\s+web:.*handlers\/item_exchange\.mjs/m);
    assert.doesNotMatch(cli.stdout, /^\s*CREATE\s+CREATE_ONCE\s+web:.*handlers\/item_exchange/m);
    assert.equal(read(web, WEB_PATHS.index), before);
    assert.equal(fs.existsSync(path.join(web, WEB_PATHS.registry)), false);
  });

  let first;
  await t('execute writes registry, two open tabs, one shared handler and pending service closed', async () => {
    first = await run(opts([all]));
    assert.deepEqual(first.errors, []);
    apply(first);
    const registry = await import(path.join(web, WEB_PATHS.registry).replace(/\\/g, '/').replace(/^/, 'file:///') + '?a');
    const byId = Object.fromEntries(registry.WORLD_TREE_SERVICES.map(s => [s.serviceId, s]));
    assert.deepEqual(Object.keys(registry.WORLD_TREE_HANDLERS).sort(), ['card_removal', 'item_exchange']);
    assert.equal(byId.exchange_test_a.handlerId, byId.exchange_test_b.handlerId);
    assert.equal(byId.card_removal.availability, 'DISABLED');
    assert.deepEqual(byId.card_removal.fee, {status: 'PENDING'});
    assert.deepEqual([...registry.WORLD_TREE_ENTRY_KINDS], ['EXCHANGE_TEST_A', 'EXCHANGE_TEST_B']);
    const index = read(web, WEB_PATHS.index);
    assert.match(index, /<button data-tab="exchange_test_a">測試兌換 A<\/button><button data-tab="exchange_test_b">測試兌換 B<\/button>/);
    assert.match(index, /<section id="exchange_test_b" class="panel"/);
    assert.match(index, /src="\/world-tree\/loader\.mjs\?v=[0-9a-f]{16}"/);
    assert.doesNotMatch(index, /card_removal/);
    const skeleton = read(web, WEB_PATHS.handlers + '/card_removal.mjs');
    assert.match(skeleton, /status: 'SKELETON'/);
    assert.match(skeleton, /from template web-handler@1 for config card_removal \([0-9a-f]{16}\)/);
    assert.ok(fs.existsSync(path.join(web, 'scripts/test-world-tree-handler-card-removal.mjs')));
    if (nativeRoot) {
      const header = read(nativeOut, NATIVE_PATHS.header), npc = read(nativeOut, NATIVE_PATHS.npc);
      assert.match(header, /std::array<Endpoint, 3> endpoints/);
      assert.match(header, /"card_removal".*\n\t\t29, 24, 29, 23, -1, false/);
      assert.match(header, /"exchange_test_a".*"service_item_exchange".*\n\t\t10, 12, 10, 13, 500, true/);
      assert.match(npc, /g8l_hub,10,12,4\tscript\tExchange Clerk A::G8L_WtExchangeA\t4_M_ALCHE_A,\{/);
      assert.match(npc, /Card Remover::G8L_HubCardRemoval[\s\S]*?此服務目前未開放/);
      assert.ok(fs.existsSync(path.join(nativeOut, 'src/map/persistent_agent_service_card_removal.hpp')));
      assert.ok(first.manual.some(m => m.kind === 'NATIVE_HANDLER' && m.handler === 'item_exchange'));
      if (args.keep) { fs.mkdirSync(args.keep, {recursive: true}); fs.copyFileSync(path.join(nativeOut, NATIVE_PATHS.header), path.join(args.keep, 'world_tree_fixture_registry.hpp')); fs.copyFileSync(path.join(nativeOut, NATIVE_PATHS.npc), path.join(args.keep, 'g8l_hub_services.generated.txt')); }
    }
  });

  await t('rerun is idempotent: every output NOOP or SKIP_EXISTS', async () => {
    const again = await run(opts([all]));
    assert.deepEqual(again.errors, []);
    assert.deepEqual([...new Set(again.plan.map(i => i.action))].sort(), ['NOOP', 'SKIP_EXISTS']);
  });

  await t('second NPC of the same handler adds config only: no new code file', async () => {
    const onlyA = await run(opts([exampleDir('exchange_test_a', 'card_removal_pending')]));
    assert.deepEqual(onlyA.errors, []); apply(onlyA);
    const plusB = await run(opts([all]));
    const changed = plusB.plan.filter(i => !['NOOP', 'SKIP_EXISTS'].includes(i.action));
    assert.ok(changed.length > 0);
    assert.deepEqual([...new Set(changed.map(i => i.mode))].sort(), nativeRoot ? ['BLOCK', 'FULL'] : ['BLOCK', 'FULL']);
    assert.ok(changed.every(i => /registry\.generated|index\.html|hub_registry\.generated|hub_services\.generated/.test(i.path)));
    if (args.keep) fs.writeFileSync(path.join(args.keep, 'same-type-second-npc.json'), JSON.stringify({
      result: 'PASS', addedConfig: 'exchange_test_b.json', handler: 'item_exchange',
      changedFiles: [...new Set(changed.map(i => `${i.root}:${i.path}`))],
      newCoreFiles: changed.filter(i => i.mode === 'CREATE_ONCE').map(i => i.path)}, null, 2));
    apply(plusB);
  });

  await t('hand edit of a generated file or block is a conflict; nothing is overwritten', async () => {
    const file = path.join(web, WEB_PATHS.registry), original = fs.readFileSync(file, 'utf8');
    fs.appendFileSync(file, '// hand edit\n');
    const r = await run(opts([all]));
    assert.ok(codes(r).includes('CONFLICT_MANUAL_EDIT'));
    assert.throws(() => apply(r), /REFUSED_WITH_ERRORS/);
    assert.match(fs.readFileSync(file, 'utf8'), /hand edit/);
    fs.writeFileSync(file, original);
    const index = path.join(web, WEB_PATHS.index), html = fs.readFileSync(index, 'utf8');
    fs.writeFileSync(index, html.replace('測試兌換 A</button>', '手改 A</button>'));
    assert.ok(codes(await run(opts([all]))).includes('CONFLICT_MANUAL_EDIT'));
    fs.writeFileSync(index, html);
  });

  await t('duplicate service id, NPC id and tile are rejected', async () => {
    const dup = exampleDir('exchange_test_a', 'exchange_test_b');
    const b = JSON.parse(fs.readFileSync(path.join(dup, 'exchange_test_b.json'), 'utf8'));
    fs.writeFileSync(path.join(dup, 'exchange_test_b.json'), JSON.stringify({...b, npcId: 'G8L_WtExchangeA', position: {x: 10, y: 12, approachX: 11, approachY: 12}}));
    fs.writeFileSync(path.join(dup, 'exchange_test_a2.json'), fs.readFileSync(path.join(dup, 'exchange_test_a.json')));
    const c = codes(await run(opts([dup])));
    for (const code of ['NPC_ID_DUPLICATE', 'TILE_COLLISION', 'SERVICE_ID_DUPLICATE']) assert.ok(c.includes(code), code + ' in ' + c);
  });

  await t('legacy NPC id, hub arrival tile and existing tab id collide', async () => {
    const dir = fs.mkdtempSync(path.join(sandbox, 'cfg-'));
    const a = JSON.parse(fs.readFileSync(path.join(examples, 'exchange_test_a.json'), 'utf8'));
    fs.writeFileSync(path.join(dir, 'inventory.json'), JSON.stringify({...a, serviceId: 'inventory', npcId: 'G8L_HubRefine', position: {x: 200, y: 170, approachX: 200, approachY: 171}}));
    const c = codes(await run(opts([dir])));
    for (const code of ['NPC_ID_DUPLICATE', 'TILE_COLLISION', 'TAB_ID_COLLISION']) assert.ok(c.includes(code), code + ' in ' + c);
  });

  await t('fee rules: zero forbidden, ENABLED needs a SET fee, skeleton handler cannot open', async () => {
    const dir = fs.mkdtempSync(path.join(sandbox, 'cfg-'));
    const p = JSON.parse(fs.readFileSync(path.join(examples, 'card_removal_pending.json'), 'utf8'));
    fs.writeFileSync(path.join(dir, 'card_removal.json'), JSON.stringify({...p, open: 'ENABLED'}));
    assert.ok(codes(await run(opts([dir]))).includes('FEE_REQUIRED_TO_OPEN'));
    fs.writeFileSync(path.join(dir, 'card_removal.json'), JSON.stringify({...p, fee: {status: 'SET', zeny: 0}}));
    assert.ok(codes(await run(opts([dir]))).includes('FEE_ZERO_FORBIDDEN'));
    fs.writeFileSync(path.join(dir, 'card_removal.json'), JSON.stringify({...p, open: 'ENABLED', fee: {status: 'SET', zeny: 3000}}));
    assert.ok(codes(await run(opts([dir]))).includes('HANDLER_NOT_READY'));
  });

  await t('TEST_ONLY services are refused by the production profile', async () => {
    const r = await run(opts([exampleDir('exchange_test_a')], {profile: 'production'}));
    assert.ok(codes(r).includes('TEST_ONLY_IN_PRODUCTION_PROFILE'));
    assert.equal(r.plan.length, 0);
  });

  await t('TEST_ONLY cannot be placed in the formal config directory even with test profile', async () => {
    const file = path.join(web, 'ops/ro-stack/world-tree-services/services/exchange_test_a.json');
    fs.copyFileSync(path.join(examples, 'exchange_test_a.json'), file);
    try {
      const r = await run(opts([]));
      assert.ok(codes(r).includes('TEST_ONLY_IN_FORMAL_CONFIG')); assert.equal(r.plan.length, 0);
    } finally { fs.unlinkSync(file); }
  });

  await t('API route conflicts and unknown appearance constants are rejected', async () => {
    const dir = exampleDir('exchange_test_a');
    const file = path.join(web, WEB_PATHS.dashboard), original = fs.readFileSync(file, 'utf8');
    try {
      for (const quote of ["'", '"']) {
        fs.writeFileSync(file, original + `\nconst conflict = ${quote}/api/exchange_test_a${quote};\n`);
        assert.ok(codes(await run(opts([dir]))).includes('API_ROUTE_COLLISION'));
      }
    } finally { fs.writeFileSync(file, original); }
    if (nativeRoot) {
      const config = path.join(dir, 'exchange_test_a.json'), a = JSON.parse(fs.readFileSync(config, 'utf8'));
      fs.writeFileSync(config, JSON.stringify({...a, sprite: '4_M_G107_UNKNOWN'}));
      assert.ok(codes(await run(opts([dir]))).includes('SPRITE_UNKNOWN'));
    }
  });

  await t('--check is read-only; stale state fails and --execute is required for CLI writes', async () => {
    const argv = [path.join(repo, 'scripts/world-tree-service-gen.mjs'), '--web-root', web, '--profile', 'test', '--services', all,
      ...(nativeRoot ? ['--native-root', nativeRoot, '--native-out', nativeOut] : [])];
    const file = path.join(web, WEB_PATHS.registry), original = fs.readFileSync(file);
    fs.unlinkSync(file);
    const stale = spawnSync(process.execPath, [...argv, '--check'], {encoding: 'utf8'});
    assert.equal(stale.status, 1, stale.stdout + stale.stderr); assert.equal(fs.existsSync(file), false);
    const execute = spawnSync(process.execPath, [...argv, '--execute'], {encoding: 'utf8'});
    assert.equal(execute.status, 0, execute.stdout + execute.stderr); assert.deepEqual(fs.readFileSync(file), original);
    const before = fs.statSync(file).mtimeMs;
    const current = spawnSync(process.execPath, [...argv, '--check'], {encoding: 'utf8'});
    assert.equal(current.status, 0, current.stdout + current.stderr); assert.match(current.stdout, /CHECK CURRENT/);
    assert.equal(fs.statSync(file).mtimeMs, before);
  });

  await t('canonical production configs generate no template service and no fixture data', async () => {
    const r = await run({webRoot: repo, nativeRoot, profile: 'production'});
    assert.deepEqual(r.errors, []);
    assert.equal(r.ctx.out.length, 0);
    const registry = read(repo, WEB_PATHS.registry);
    assert.doesNotMatch(registry, /TEST_ONLY|exchange_test|item_exchange/);
    if (nativeRoot) {
      assert.match(read(nativeRoot, NATIVE_PATHS.header), /std::array<Endpoint, 0> endpoints\{\}/);
      assert.doesNotMatch(read(nativeRoot, NATIVE_PATHS.npc), /\tscript\t/);
      assert.deepEqual([...new Set(r.plan.map(i => i.action))], ['NOOP']);
    }
  });

  await t('invalid config shapes fail with named codes', async () => {
    const dir = fs.mkdtempSync(path.join(sandbox, 'cfg-'));
    const a = JSON.parse(fs.readFileSync(path.join(examples, 'exchange_test_a.json'), 'utf8'));
    fs.writeFileSync(path.join(dir, 'exchange_test_a.json'), JSON.stringify({...a, rewardItemId: 607, dialogue: ['say "hi"'],
      position: {x: 10, y: 12, approachX: 12, approachY: 12}, params: {inputItemId: 909}}));
    const c = codes(await run(opts([dir])));
    for (const code of ['CONFIG_FIELD_UNKNOWN', 'DIALOGUE_INVALID', 'APPROACH_NOT_ADJACENT']) assert.ok(c.includes(code), code + ' in ' + c);
    fs.writeFileSync(path.join(dir, 'exchange_test_a.json'), JSON.stringify({...a, params: {inputItemId: 909}}));
    assert.ok(codes(await run(opts([dir]))).includes('PARAMS_INVALID'));
  });

  await t('existing skeleton is never overwritten', async () => {
    const file = path.join(web, WEB_PATHS.handlers, 'card_removal.mjs');
    fs.appendFileSync(file, '// developer work in progress\n');
    const r = await run(opts([all]));
    assert.equal(r.plan.find(i => i.path.endsWith('handlers/card_removal.mjs')).action, 'SKIP_EXISTS');
    apply(r);
    assert.match(fs.readFileSync(file, 'utf8'), /developer work in progress/);
  });

  await t('CLI refuses Production roots', async () => {
    const cli = spawnSync(process.execPath, [path.join(repo, 'scripts/world-tree-service-gen.mjs'), '--native-root',
      'C:/Users/Administrator/ghost-island-production/ro-stack'], {encoding: 'utf8'});
    assert.equal(cli.status, 2); assert.match(cli.stderr, /PRODUCTION_ROOT_FORBIDDEN/);
  });
} finally {
  fs.rmSync(sandbox, {recursive: true, force: true});
  if (fs.existsSync(sandbox)) console.error('CLEANUP_FAILED ' + sandbox);
}
console.log(`WORLD_TREE_GEN PASS checks=${checks} native=${nativeRoot ? 'CHECKED' : 'SKIPPED'}`);
