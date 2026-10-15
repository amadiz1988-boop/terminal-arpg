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
