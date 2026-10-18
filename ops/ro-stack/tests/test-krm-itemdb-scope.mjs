// G8L-211 I-41 (design 3.7, T17b): deriveScope sends every path that can change the item_db chain, the N1 settings graph or the
// live rathena db/conf trees to the registered data-deploy flow instead of the single-item deploy. Pure function, no IO.
// Named test-krm-* so the CI KRM glob runs it. ITEMDB_SCOPE_MODULE lets the mutation runner point at a mutated copy of scope.mjs.
import test from 'node:test';
import assert from 'node:assert/strict';
import { pathToFileURL } from 'node:url';

const mod = await import(process.env.ITEMDB_SCOPE_MODULE ? pathToFileURL(process.env.ITEMDB_SCOPE_MODULE).href : new URL('../deploy/scope.mjs', import.meta.url).href);
const { deriveScope } = mod;
const CODE = 'ITEMDB_PATH_REQUIRES_MAPDATA_DEPLOY';

const src = { sha: '0123456789abcdef0123456789abcdef01234567', has: () => true, text: () => 'x', load() {} };
const scopeOf = (item) => deriveScope(src, item);
const guarded = (scope) => scope.prereqs.filter((p) => p.code === CODE);

for (const [label, p] of [
  ['live item_db main file (T17b)', '.local/ro-stack/rathena/db/re/item_db_etc.yml'],
  ['live battle conf (T17b)', '.local/ro-stack/rathena/conf/battle/monster.conf'],
  ['live item_db root', '.local/ro-stack/rathena/db/item_db.yml'],
  ['live import item_db', '.local/ro-stack/rathena/db/import/item_db.yml'],
  ['live db tree, any file', '.local/ro-stack/rathena/db/re/mob_db.yml'],
  ['live conf tree, any file', '.local/ro-stack/rathena/conf/import/battle_conf.txt'],
  ['live battle_athena.conf', '.local/ro-stack/rathena/conf/battle_athena.conf'],
  ['live conf tree, other conf', '.local/ro-stack/rathena/conf/map_athena.conf'],
  ['backslashes', '.local\\ro-stack\\rathena\\db\\re\\item_db_usable.yml'],
  ['case differences (Windows paths are case-insensitive)', '.Local/RO-Stack/Rathena/DB/re/Item_DB_equip.yml'],
  ['doubled slashes', '.local/ro-stack/rathena//db//re/item_db_etc.yml'],
  ['bare item_db root', 'db/item_db.yml'],
  ['bare main item_db file', 'db/re/item_db_usable.yml'],
  ['bare import item_db', 'db/import/item_db.yml'],
  ['bare battle_athena.conf', 'conf/battle_athena.conf'],
  ['bare import battle_conf.txt', 'conf/import/battle_conf.txt'],
]) {
  for (const category of ['config', 'web']) {
    test(`${label}: category ${category} write -> ${CODE}`, () => {
      const s = scopeOf({ category, fileList: [{ path: p, op: 'write' }] });
      const g = guarded(s);
      assert.equal(g.length, 1, JSON.stringify(s.prereqs));
      assert.equal(g[0].path.toLowerCase().replace(/\\/g, '/').replace(/\/{2,}/g, '/'), p.toLowerCase().replace(/\\/g, '/').replace(/\/{2,}/g, '/'));
      assert.equal(s.entries.length, 0, 'a guarded path must not become a deploy entry');
    });
  }
}

test('a delete of a guarded path is guarded as well', () => {
  const s = scopeOf({ category: 'config', fileList: [{ path: '.local/ro-stack/rathena/db/re/item_db_etc.yml', op: 'delete' }] });
  assert.equal(guarded(s).length, 1, JSON.stringify(s.prereqs));
});

test('a flag item aimed at a guarded file is guarded', () => {
  const s = scopeOf({ category: 'flag', value: '0', flag: { file: '.local/ro-stack/rathena/conf/battle/monster.conf', key: 'item_db_health_mode' } });
  assert.equal(guarded(s).length, 1, JSON.stringify(s.prereqs));
});

test('only the guarded file of a mixed item is rejected; the others keep their normal scope', () => {
  const s = scopeOf({ category: 'web', fileList: [
    { path: 'ops/ro-stack/dashboard/app.js', op: 'write' },
    { path: '.local/ro-stack/rathena/db/re/item_db_etc.yml', op: 'write' },
  ] });
  assert.deepEqual(guarded(s).map((p) => p.path), ['.local/ro-stack/rathena/db/re/item_db_etc.yml']);
  assert.deepEqual(s.entries.map((e) => e.path), ['ops/ro-stack/dashboard/app.js']);
});

test('unrelated paths are not guarded: web code, the map binary item, npc scripts, stack-relative conf (existing config item)', () => {
  for (const p of ['ops/ro-stack/dashboard/app.js', 'ops/ro-stack/stack.config.psd1', 'npc/custom/g8l.txt', 'conf/battle/exp.conf',
    '.local/ro-stack/rathena/npc/custom/x.txt', '.local/ro-stack/rathena/map-server.exe', '.local/ro-stack/dashboard/watchdog.log', 'db/schema.sql',
    'lib/db/item_db_helper.ts']) {
    const s = scopeOf({ category: p.startsWith('npc/') ? 'npc' : p === 'conf/battle/exp.conf' ? 'config' : 'web', fileList: [{ path: p, op: 'write' }] });
    assert.equal(guarded(s).length, 0, `${p}: ${JSON.stringify(s.prereqs)}`);
  }
});

test('the native binary item still targets the live map binary without the guard code', () => {
  const s = scopeOf({ category: 'native', binaryPath: 'C:/x/map-server.exe' });
  assert.equal(guarded(s).length, 0);
  assert.equal(s.entries.length, 1);
});

test('existing prerequisite codes are unchanged for guarded paths that are also outside the repo', () => {
  const s = scopeOf({ category: 'config', fileList: [{ path: '../.local/ro-stack/rathena/db/re/item_db_etc.yml', op: 'write' }] });
  assert.deepEqual(s.prereqs.map((p) => p.code), ['PATH_OUTSIDE_REPO']);
});
