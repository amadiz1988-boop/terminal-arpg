// node --test scripts/test-mob-zeny-drop.mjs
// CI-824 monster normal-drop -> Zeny batch tool. Synthetic rAthena trees are
// created under os.tmpdir() and removed in finally blocks.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { buildPlan, emit, verifyOutput, restore } from './mob-zeny-drop/engine.mjs';
import { sha256 } from './mob-zeny-drop/effective-db.mjs';

const ITEM_HEAD = 'Header:\n  Type: ITEM_DB\n  Version: 3\n';
const MOB_HEAD = 'Header:\n  Type: MOB_DB\n  Version: 5\n';
const item = (id, aegis, type, extra = '') => '  - Id: ' + id + '\n    AegisName: ' + aegis + '\n    Name: ' + aegis + '\n' + (type ? '    Type: ' + type + '\n' : '') + extra;
const drop = (itemName, rate, extra = '') => '      - Item: ' + itemName + '\n' + extra + '        Rate: ' + rate + '\n';
const mob = (id, aegis, drops, extra = '') => '  - Id: ' + id + '\n    AegisName: ' + aegis + '\n    Name: ' + aegis + '\n' + extra + '    Drops:\n' + drops;

const ITEMS = ITEM_HEAD + '\nBody:\n'
  + item(501, 'Red_Potion', 'Healing', '    Buy: 10\n')
  + item(909, 'Jellopy', 'Etc', '    Buy: 6\n')
  + item(911, 'Odd_Stone', 'Etc', '    Buy: 7\n')
  + item(912, 'Sell_Zero', 'Etc', '    Buy: 100\n    Sell: 0\n')
  + item(913, 'NoSell_Box', 'Usable', '    Buy: 10000\n    Trade:\n      NoSell: true\n')
  + item(914, 'Override_Target', 'Etc', '    Buy: 100\n')
  + item(915, 'Import_Weight_Only', 'Etc', '    Buy: 100\n')
  + item(916, 'Import_NoSell', 'Etc', '    Buy: 100\n')
  + item(917, 'Weird_Type', 'Bogus', '    Buy: 100\n')
  + item(918, 'Delay_Item', 'Delayconsume', '    Buy: 20\n')
  + item(919, 'Import_Sell_Only', 'Etc', '    Buy: 100\n')
  + item(8001, 'Pet_Armor', 'PetArmor', '    Buy: 100\n')
  + item(24001, 'Shadow_Gear', 'Shadowgear', '    Buy: 100\n')
  + item(1101, 'Sword', 'Weapon', '    Buy: 100\n')
  + item(2101, 'Guard', 'Armor', '    Buy: 100\n')
  + item(2601, 'Ring', 'Armor', '    Buy: 100\n    Locations:\n      Right_Accessory: true\n      Left_Accessory: true\n')
  + item(4001, 'Poring_Card', 'Card', '    Buy: 20\n')
  + item(4002, 'Ghost_Card', 'Card', '    Buy: 20\n    Trade:\n      NoSell: true\n')
  + item(756, 'Oridecon_Stone', 'Etc', '    Buy: 550\n')
  + item(757, 'Elunium_Stone', 'Etc', '    Buy: 650\n')
  + item(984, 'Oridecon', 'Etc', '    Buy: 1100\n')
  + item(985, 'Elunium', 'Etc', '    Buy: 1100\n')
  + item(5001, 'Scripted_Hat', 'Armor', '    Buy: 400\n    Script: |\n      bonus bStr,1;\n      # not a yaml comment for the block\n');

const MOBS = MOB_HEAD + '\nBody:\n'
  + mob(1002, 'PORING', drop('Jellopy', 7000, '        Index: 0\n') + drop('Sword', 100) + drop('Red_Potion', 1000) + drop('Red_Potion', 150) + drop('Poring_Card', 20, '        StealProtected: true\n') + drop('Odd_Stone', 500))
  + mob(1003, 'RARE_EQ', drop('Sword', 99) + drop('Guard', 100) + drop('Ring', 101) + drop('Ring', 99))
  + mob(1004, 'EXCEPTIONS', drop('NoSell_Box', 23) + drop('Sell_Zero', 500) + drop('Override_Target', 300) + drop('Import_Weight_Only', 300) + drop('Import_NoSell', 300) + drop('Oridecon_Stone', 135) + drop('Elunium', 10) + drop('Weird_Type', 300) + drop('Missing_Item', 300) + drop('Ghost_Card', 1))
  + mob(1005, 'RATE_ZERO', drop('Jellopy', 0) + drop('Jellopy', 50) + drop('Delay_Item', 40), '    Class: Boss\n')
  + mob(1006, 'TREASURE_BOX', drop('Jellopy', 9000) + drop('Import_Sell_Only', 300), '    RaceGroups:\n      Treasure: true\n')
  + mob(1007, 'PET_SHADOW', drop('Pet_Armor', 99) + drop('Pet_Armor', 100) + drop('Shadow_Gear', 99) + drop('Shadow_Gear', 101));

const IMPORT_ITEMS = ITEM_HEAD + '\nBody:\n  - Id: 914\n    Buy: 100\n    Sell: 80\n  - Id: 915\n    Weight: 5\n  - Id: 916\n    Trade:\n      NoSell: true\n  - Id: 919\n    Sell: 30\n';

function makeTree(overrides = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ci824-fixture-'));
  const files = {
    'src/config/renewal.hpp': '#define RENEWAL\n',
    'db/item_db.yml': ITEM_HEAD + '\nFooter:\n  Imports:\n  - Path: db/pre-re/item_db.yml\n    Mode: Prerenewal\n  - Path: db/re/item_db.yml\n    Mode: Renewal\n  - Path: db/import/item_db.yml\n',
    'db/re/item_db.yml': ITEMS,
    'db/import/item_db.yml': IMPORT_ITEMS,
    'db/mob_db.yml': MOB_HEAD + '\nFooter:\n  Imports:\n  - Path: db/re/mob_db.yml\n    Mode: Renewal\n  - Path: db/import/mob_db.yml\n',
    'db/re/mob_db.yml': MOBS,
    'db/import/mob_db.yml': MOB_HEAD,
    'db/mob_item_ratio.yml': 'Header:\n  Type: MOB_ITEM_RATIO_DB\n  Version: 1\n\nFooter:\n  Imports:\n  - Path: db/import/mob_item_ratio.yml\n',
    'db/import/mob_item_ratio.yml': 'Header:\n  Type: MOB_ITEM_RATIO_DB\n  Version: 1\n',
    ...overrides,
  };
  for (const [rel, text] of Object.entries(files)) { const p = path.join(root, rel); fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, text); }
  return root;
}

function withTree(overrides, fn) {
  const root = makeTree(overrides);
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'ci824-out-'));
  try { return fn(root, scratch); } finally {
    fs.rmSync(root, { recursive: true, force: true });
    fs.rmSync(scratch, { recursive: true, force: true });
  }
}

const rowsOf = (plan, mobId) => plan.decisions.filter((d) => d.mobId === mobId);
const hashTree = (root) => Object.fromEntries(['db/re/mob_db.yml', 'db/re/item_db.yml', 'db/import/item_db.yml'].map((r) => [r, sha256(fs.readFileSync(path.join(root, r)))]));

test('retention rules, multiple simultaneous exceptions and unresolved data', () => withTree({}, (root) => {
  const plan = buildPlan({ root, sampleMobs: [] });
  assert.equal(plan.blockers.length, 0);
  const r = Object.fromEntries(rowsOf(plan, 1004).map((d) => [d.itemAegis, d]));
  assert.deepEqual(r.NoSell_Box.reasons, ['NO_SELL']);
  assert.deepEqual(r.Sell_Zero.reasons, ['SELL_ZERO']);
  assert.deepEqual(r.Oridecon_Stone.reasons, ['PROTECTED_REFINE_MATERIAL']);
  assert.deepEqual(r.Elunium.reasons, ['PROTECTED_REFINE_MATERIAL']);
  assert.deepEqual(r.Ghost_Card.reasons, ['CARD', 'NO_SELL']);
  assert.equal(r.Ghost_Card.primaryReason, 'CARD');
  assert.match(r.Weird_Type.reasons[0], /^UNRESOLVED_ITEM:ITEM_TYPE_UNKNOWN/);
  assert.equal(r.Missing_Item.decision, 'RETAIN');
  assert.equal(r.Missing_Item.primaryReason, 'NOT_LOADED_BY_NATIVE:SKIPPED_UNKNOWN_ITEM');
  for (const d of rowsOf(plan, 1004)) if (d.decision === 'RETAIN') assert.equal(d.zenyId, undefined);
}));

test('weapon/armor/accessory boundary: Rate 99 retained, 100 and 101 converted', () => withTree({}, (root) => {
  const plan = buildPlan({ root, sampleMobs: [] });
  const rows = rowsOf(plan, 1003).map((d) => [d.itemAegis, d.rate, d.decision]);
  assert.deepEqual(rows, [['Sword', 99, 'RETAIN'], ['Guard', 100, 'CONVERT'], ['Ring', 101, 'CONVERT'], ['Ring', 99, 'RETAIN']]);
  const poringSword = rowsOf(plan, 1002).find((d) => d.itemAegis === 'Sword');
  assert.equal(poringSword.decision, 'CONVERT');
  assert.equal(poringSword.amount, 50);
}));

test('PetArmor and ShadowGear count as equipment: Rate 99 retained, 100 and 101 converted', () => withTree({}, (root) => {
  const rows = rowsOf(buildPlan({ root, sampleMobs: [] }), 1007).map((d) => [d.itemAegis, d.rate, d.decision, d.reasons.join('|')]);
  assert.deepEqual(rows, [['Pet_Armor', 99, 'RETAIN', 'RARE_EQUIPMENT'], ['Pet_Armor', 100, 'CONVERT', ''], ['Shadow_Gear', 99, 'RETAIN', 'RARE_EQUIPMENT'], ['Shadow_Gear', 101, 'CONVERT', '']]);
}));

test('cards stay retained even with a positive sell price', () => withTree({}, (root) => {
  const d = rowsOf(buildPlan({ root, sampleMobs: [] }), 1002).find((x) => x.itemAegis === 'Poring_Card');
  assert.equal(d.sell, 10);
  assert.deepEqual(d.reasons, ['CARD']);
}));

test('NoSell with a Buy price is retained', () => withTree({}, (root) => {
  const d = rowsOf(buildPlan({ root, sampleMobs: [] }), 1004).find((x) => x.itemAegis === 'NoSell_Box');
  assert.equal(d.buy, 10000);
  assert.equal(d.sell, 5000);
  assert.equal(d.decision, 'RETAIN');
}));

test('explicit Sell 0 never falls back to Buy/2; odd Buy truncates', () => withTree({}, (root) => {
  const plan = buildPlan({ root, sampleMobs: [] });
  assert.equal(plan.db.itemsByAegis.get('sell_zero').sell, 0);
  const odd = rowsOf(plan, 1002).find((x) => x.itemAegis === 'Odd_Stone');
  assert.equal(odd.amount, 3);
  assert.equal(odd.priceDerivation, 'BUY_DIV_2');
}));

test('import override and native anti-arbitrage correction produce the effective price', () => withTree({}, (root) => {
  const plan = buildPlan({ root, sampleMobs: [] });
  const r = Object.fromEntries(rowsOf(plan, 1004).map((d) => [d.itemAegis, d]));
  assert.equal(r.Override_Target.decision, 'CONVERT');
  assert.equal(r.Override_Target.amount, 1);
  assert.equal(r.Override_Target.antiExploit, true);
  assert.deepEqual(r.Import_Weight_Only.reasons, ['SELL_ZERO']);
  assert.equal(r.Import_Weight_Only.priceDerivation, 'NO_PRICE_FIELD_IN_LAST_PARSE');
  // Trade-only override resets hasPriceValue, so native Sell also becomes 0 (same as Production 601/602).
  assert.deepEqual(r.Import_NoSell.reasons, ['NO_SELL', 'SELL_ZERO']);
  const sellOnly = rowsOf(plan, 1006).find((d) => d.itemAegis === 'Import_Sell_Only');
  assert.deepEqual([sellOnly.buy, sellOnly.amount, sellOnly.antiExploit], [60, 30, false]);
  const sep = makeTree();
  try {
    fs.rmSync(path.join(sep, 'db/import/item_db.yml'));
    const overlay = fs.mkdtempSync(path.join(os.tmpdir(), 'ci824-overlay-'));
    try {
      fs.writeFileSync(path.join(overlay, 'item_db.yml'), IMPORT_ITEMS);
      fs.writeFileSync(path.join(overlay, 'mob_db.yml'), MOB_HEAD);
      fs.writeFileSync(path.join(overlay, 'mob_item_ratio.yml'), 'Header:\n  Type: MOB_ITEM_RATIO_DB\n  Version: 1\n');
      const p2 = buildPlan({ root: sep, importDir: overlay, sampleMobs: [] });
      assert.equal(p2.planSha256 === plan.planSha256, false);
      assert.equal(rowsOf(p2, 1004).find((d) => d.itemAegis === 'Override_Target').amount, 1);
      assert.ok(p2.sources.some((s) => s.overlay && s.rel === 'db/import/item_db.yml'));
    } finally { fs.rmSync(overlay, { recursive: true, force: true }); }
  } finally { fs.rmSync(sep, { recursive: true, force: true }); }
}));

test('source Rate 0 produces no Zeny and is not re-enabled', () => withTree({}, (root, scratch) => {
  const plan = buildPlan({ root, sampleMobs: [] });
  const rows = rowsOf(plan, 1005);
  assert.deepEqual(rows[0].reasons, ['DISABLED_RATE_ZERO']);
  assert.equal(plan.zeny.filter((z) => z.mobId === 1005 && z.sourceItem === 'Jellopy').length, 1);
  assert.equal(plan.zeny.find((z) => z.mobId === 1005 && z.sourceItem === 'Jellopy').rate, 50);
  assert.ok(!plan.edits.some((e) => e.key === '1005:0'));
  const delay = plan.zeny.find((z) => z.sourceItem === 'Delay_Item');
  assert.equal(delay.itemRateClass, 'Use');
  assert.equal(delay.mobTier, 'Boss');
  assert.equal(plan.zeny.find((z) => z.mobId === 1006).mobTier, 'Treasure');
}));

test('duplicate items in one monster stay independent entries', () => withTree({}, (root) => {
  const plan = buildPlan({ root, sampleMobs: [] });
  const z = plan.zeny.filter((x) => x.mobId === 1002 && x.sourceItem === 'Red_Potion');
  assert.deepEqual(z.map((x) => [x.id, x.rate, x.amount]), [['CI824-1002-2', 1000, 5], ['CI824-1002-3', 150, 5]]);
}));

test('unparseable or inconsistent data blocks the run', () => {
  withTree({ 'db/re/mob_db.yml': MOBS.replace('        Rate: 7000\n', '        Rate: [7000]\n') }, (root) => {
    assert.throws(() => buildPlan({ root }), /UNSUPPORTED_YAML/);
  });
  withTree({ 'db/re/item_db.yml': ITEMS.replace('AegisName: Elunium\n', 'AegisName: Elunium_X\n') }, (root) => {
    const plan = buildPlan({ root, sampleMobs: [] });
    assert.ok(plan.blockers.some((b) => b.code === 'PROTECTED_ITEM_IDENTITY_MISMATCH' && b.id === 985));
    assert.throws(() => emit(plan, path.join(os.tmpdir(), 'ci824-never-' + process.pid)), /PLAN_BLOCKED/);
  });
  withTree({ 'db/import/mob_db.yml': MOB_HEAD + '\nBody:\n' + mob(1002, 'PORING', drop('Jellopy', 10, '        Index: 0\n')) }, (root) => {
    assert.ok(buildPlan({ root, sampleMobs: [] }).blockers.some((b) => b.code === 'IMPORT_OVERLAY_DROPS_UNSUPPORTED_V1'));
  });
  withTree({ 'db/re/item_db.yml': ITEMS.replace('  Version: 3', '  Version: 4') }, (root) => {
    assert.throws(() => buildPlan({ root }), /DB_VERSION_UNSUPPORTED/);
  });
});

test('dry-run and emit leave the source untouched; rerun is idempotent; restore is exact', () => withTree({}, (root, scratch) => {
  const before = hashTree(root);
  const plan = buildPlan({ root, sampleMobs: [] });
  assert.deepEqual(hashTree(root), before);
  const out = path.join(scratch, 'run');
  assert.equal(emit(plan, out).result, 'EMITTED');
  assert.deepEqual(hashTree(root), before);
  const again = buildPlan({ root, sampleMobs: [] });
  assert.equal(again.planSha256, plan.planSha256);
  assert.equal(emit(again, out).result, 'UP_TO_DATE');
  const zenyFile = path.join(out, 'rathena/db/re/mob_zeny_drop.yml');
  const zenyIds = fs.readFileSync(zenyFile, 'utf8').match(/- Id: /g).length;
  assert.equal(zenyIds, plan.zeny.length);
  // Re-feeding a converted tree is refused.
  const conv = makeTree({ 'db/re/mob_db.yml': fs.readFileSync(path.join(out, 'rathena/db/re/mob_db.yml'), 'utf8') });
  try { assert.ok(buildPlan({ root: conv, sampleMobs: [] }).blockers.some((b) => b.code === 'INPUT_ALREADY_CONVERTED')); }
  finally { fs.rmSync(conv, { recursive: true, force: true }); }
  // Restore: dry-run writes nothing, execute reproduces source bytes.
  const manifest = path.join(out, 'manifest.json');
  const candidate = path.join(out, 'rathena/db/re/mob_db.yml');
  const candHash = sha256(fs.readFileSync(candidate));
  assert.equal(restore({ manifestPath: manifest }).result, 'DRY_RUN');
  assert.equal(sha256(fs.readFileSync(candidate)), candHash);
  assert.equal(restore({ manifestPath: manifest, execute: true }).result, 'RESTORED');
  assert.equal(sha256(fs.readFileSync(candidate)), before['db/re/mob_db.yml']);
  assert.equal(fs.existsSync(zenyFile), false);
}));

test('later edits are detected and never overwritten', () => withTree({}, (root, scratch) => {
  const out = path.join(scratch, 'run');
  emit(buildPlan({ root, sampleMobs: [] }), out);
  const candidate = path.join(out, 'rathena/db/re/mob_db.yml');
  const tampered = fs.readFileSync(candidate, 'utf8').replace('Rate: 0 # CI824-ZENY CI824-1002-0', 'Rate: 1 # CI824-ZENY CI824-1002-0');
  fs.writeFileSync(candidate, tampered);
  const r = restore({ manifestPath: path.join(out, 'manifest.json'), execute: true });
  assert.equal(r.result, 'CONFLICT');
  assert.equal(fs.readFileSync(candidate, 'utf8'), tampered);
  assert.equal(verifyOutput(out).result, 'FAIL');
  assert.throws(() => emit(buildPlan({ root, sampleMobs: [] }), out), /OUTPUT_MODIFIED_AFTER_EMIT/);
  fs.appendFileSync(path.join(root, 'db/re/item_db.yml'), '\n');
  assert.throws(() => emit(buildPlan({ root, sampleMobs: [] }), out), /OUTPUT_EXISTS_FOR_DIFFERENT_PLAN/);
}));

test('full before/after comparison: only converted Rate lines change, 1:1 with Zeny entries', () => withTree({}, (root, scratch) => {
  const plan = buildPlan({ root, sampleMobs: [] });
  const out = path.join(scratch, 'run');
  emit(plan, out);
  const v = verifyOutput(out);
  assert.equal(v.result, 'PASS', JSON.stringify(v.failures));
  assert.equal(v.zenyEntries, plan.edits.length);
  const a = fs.readFileSync(path.join(root, 'db/re/mob_db.yml'), 'utf8').split('\n');
  const b = fs.readFileSync(path.join(out, 'rathena/db/re/mob_db.yml'), 'utf8').split('\n');
  const changed = a.map((l, i) => (l !== b[i] ? i + 1 : 0)).filter(Boolean);
  assert.deepEqual(changed, plan.edits.map((e) => e.line).sort((x, y) => x - y));
  for (const d of plan.decisions) if (d.decision === 'RETAIN' && d.rate !== null) assert.ok(!plan.edits.some((e) => e.key === d.key));
}));

const NATIVE = 'C:/Users/Administrator/source/ghost-island-rathena';
test('real dataset regression: Poring and Mimic', { skip: !fs.existsSync(NATIVE + '/db/re/mob_db.yml') }, () => {
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'ci824-real-'));
  try {
    const plan = buildPlan({ root: NATIVE, sampleMobs: [1002, 1191] });
    assert.equal(plan.blockers.length, 0);
    const p = Object.fromEntries(plan.samples[1002].map((d) => [d.position, d]));
    assert.equal(p[1].itemAegis, 'Knife_'); assert.equal(p[1].rate, 100); assert.equal(p[1].decision, 'CONVERT');
    assert.equal(p[3].itemAegis, 'Apple'); assert.equal(p[5].itemAegis, 'Apple');
    assert.notEqual(p[3].zenyId, p[5].zenyId); assert.deepEqual([p[3].rate, p[5].rate], [1000, 150]);
    assert.equal(p[6].itemAegis, 'Unripe_Apple'); assert.equal(p[6].decision, 'CONVERT');
    const m = Object.fromEntries(plan.samples[1191].map((d) => [d.itemAegis, d]));
    assert.ok(m.Old_Violet_Box.reasons.includes('NO_SELL'));
    assert.ok(m.Old_Blue_Box.reasons.includes('NO_SELL'));
    const out = path.join(scratch, 'run');
    emit(plan, out);
    assert.equal(verifyOutput(out).result, 'PASS');
  } finally { fs.rmSync(scratch, { recursive: true, force: true }); }
});
