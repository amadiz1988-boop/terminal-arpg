// G8L-211 南門外的草原（odin-meadow.mjs，只有手機測試頁 ?ab=meadow 會載）：假顯示卡把載入走一遍、著色器接點都在、素材清單對得上、遊戲本體沒有人用
import { STACK } from '../ops/ro-stack/dashboard/odin-map-stacks.mjs';
import assert from 'node:assert/strict'; import { readFileSync, readdirSync } from 'node:fs'; import { test } from 'node:test';
const DASH = new URL('../ops/ro-stack/dashboard/', import.meta.url), read = name => readFileSync(new URL(name, DASH), 'utf8');
const miss = [], { replace } = String.prototype; String.prototype.replace = function (a, b) { const out = replace.call(this, a, b); if (out === String(this) && typeof a === 'string' && a.length > 12 && String(this).length > 1500) miss.push(String(a).slice(0, 80)); return out; }; // oxlint-disable-line no-extend-native -- 只在載入那一下看著色器有沒有換到（整段文字的才算；規則式的有些著色器本來就沒有那段），下一行就還原
const meadow = await import('../ops/ro-stack/dashboard/odin-meadow.mjs'); String.prototype.replace = replace; // oxlint-disable-line no-extend-native
void test('著色器改字：每一處都換到了（換不到＝畫面悄悄變回沒改的樣子）', () => { assert.deepEqual(miss, []); });
void test('私有素材清單和網址上的版本是同一批；圖檔不在公開庫裡', () => {
  const list = JSON.parse(readFileSync(new URL('../docs/project-control/odin-meadow-v1-private-assets.json', import.meta.url), 'utf8')); assert.equal(list.runtimeDir, 'public/ro/client/meadow'); assert.equal(list.fileCount, list.files.length); assert.equal(list.totalBytes, list.files.reduce((n, f) => n + f.bytes, 0));
  assert.deepEqual(Object.fromEntries(list.files.map(f => [f.path, f.sha256.slice(0, 12)])), { ...meadow.FILES }); assert.ok(!readdirSync(new URL('assets/', DASH)).includes('meadow')); assert.ok(readFileSync(new URL('../.gitignore', import.meta.url), 'utf8').includes('/public/ro/client/meadow/'));
});
void test('自己的五張貼圖各有一格，不和遊戲綁著的或彼此撞格', () => { const own = ['uPlace', 'uLand', 'uHigh', 'uLeaves', 'uCards'].map(n => meadow.UNIT[n]), all = Object.values(meadow.UNIT); assert.equal(new Set(all).size, all.length); for (const u of own) assert.ok(u >= 17 && u < 32);
  const table = STACK.unit + STACK.most, { uLand, ...flat } = meadow.UNIT; assert.ok(uLand < STACK.unit || uLand >= table, '疊圖蓋到房子的貼圖'); assert.ok(!Object.values(flat).includes(table), '一般圖蓋到房子的小表'); }); // 房子貼圖綁一次就一直在，蓋掉整棟變黑（12/30 測試頁拍到）
void test('★預設關：遊戲本體沒有任何檔案載入它，只有手機測試頁', () => { const users = readdirSync(DASH).filter(n => n.endsWith('.mjs') || n.endsWith('.js')).filter(n => /import\([^)]*odin-meadow|from '\.\/odin-meadow/.test(read(n))); assert.deepEqual(users.toSorted(), ['odin-meadow-hook.mjs', 'phone-lab.mjs']); });
