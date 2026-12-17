// G8L-253: shared rAthena YAML reader. mob_db Drops and MvpDrops stay separate.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {parseYamlRecords} from './lib/ro-yaml-records.mjs';

const mobDb = ['Body:', '  - Id: 1039', '    AegisName: BAPHOMET', '    MvpExp: 4500', '    MvpDrops:',
  '      - Item: Baphomet_Doll', '        Rate: 2500', '      - Item: Yggdrasilberry', '        Rate: 5500',
  '    Drops:', '      - Item: Crescent_Scythe', '        Rate: 200', '      - Item: Baphomet_Card',
  '        Rate: 1', '        StealProtected: true', '    Modes:', '      Mvp: true',
  '  - Id: 1002', '    AegisName: PORING', '    Drops:', '#      - Item: Commented', '        Rate: 9',
  '      - Item: Jellopy', '        Rate: 7000', '    MvpDrops:', '      - Item: Apple', '        Rate: 100',
  '    Modes:', '      IgnoreMelee: false', '  - Id: 1003', '    AegisName: NO_DROPS', '    Level: 3'].join('\r\n');

test('includeDrops: Drops and MvpDrops are separate lists, in any order', () => {
  const [baphomet, poring, plain] = parseYamlRecords(mobDb, true);
  assert.deepEqual(baphomet.Drops, [{Item: 'Crescent_Scythe', Rate: 200}, {Item: 'Baphomet_Card', Rate: 1}]);
  assert.deepEqual(baphomet.MvpDrops, [{Item: 'Baphomet_Doll', Rate: 2500}, {Item: 'Yggdrasilberry', Rate: 5500}]);
  assert.deepEqual(baphomet.Modes, {Mvp: true});
  assert.equal(baphomet.MvpExp, 4500);
  assert.deepEqual(poring.Drops, [{Item: 'Jellopy', Rate: 7000}], 'comments and MvpDrops are not Drops');
  assert.deepEqual(poring.MvpDrops, [{Item: 'Apple', Rate: 100}]);
  assert.deepEqual(poring.Modes, {IgnoreMelee: false});
  assert.deepEqual([plain.Drops, plain.MvpDrops, plain.Level], [[], [], 3]);
});

test('without includeDrops both lists stay empty and other fields are unchanged', () => {
  const records = parseYamlRecords(mobDb);
  assert.deepEqual(records.map((r) => [r.Id, r.AegisName, r.Drops, r.MvpDrops]),
    [[1039, 'BAPHOMET', [], []], [1002, 'PORING', [], []], [1003, 'NO_DROPS', [], []]]);
  assert.equal('Rate' in records[0], false);
});

// G8L-105 inline Zeny rows (Native mob.cpp:4972; db/re/mob_db.yml CI824 rows, db/import/mob_db_tw.yml TW monsters).
const zenyDb = ['Body:', '  - Id: 1001', '    AegisName: SCORPION', '    Drops:',
  '      - Zeny: 62 # CI824-ZENY CI824-1001-1', '        Rate: 2750', '        SourceItem: Scorpion\'s_Tail',
  '      - Item: Elunium_Stone', '        Rate: 29', '      - Zeny: 224 # CI824-ZENY CI824-1001-3', '        Index: 3',
  '        Rate: 105', '        SourceItem: Solid_Shell', '      - Item: Scorpion_Card', '        Rate: 1',
  '    MvpDrops:', '      - Zeny: 9', '        Rate: 9', '  - Id: 3931', '    AegisName: TW_GREENLEAF_JELLY', '    Drops:',
  '      - Zeny: 10', '        Rate: 10000', '        SourceItem: Jellopy'].join('\n');

test('includeDrops: Zeny rows go to record.Zeny (Drops only), an item before one keeps its own Rate', () => {
  const [scorpion, tw] = parseYamlRecords(zenyDb, true);
  assert.deepEqual(scorpion.Drops, [{Item: 'Elunium_Stone', Rate: 29}, {Item: 'Scorpion_Card', Rate: 1}]);
  assert.deepEqual(scorpion.Zeny, [{Zeny: 62, Rate: 2750}, {Zeny: 224, Rate: 105}], 'a Zeny row under MvpDrops is not read (Native rejects it)');
  assert.deepEqual(scorpion.MvpDrops, []);
  assert.deepEqual([tw.Drops, tw.Zeny], [[], [{Zeny: 10, Rate: 10000}]]);
  assert.equal('Zeny' in parseYamlRecords(zenyDb)[0], false, 'without includeDrops no Zeny list');
});
