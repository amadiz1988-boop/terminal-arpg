import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import vm from 'node:vm';
import { expect, test } from 'vitest';
import { getItemNames, getRoAssetPublicSnapshot } from '../../ops/ro-stack/ro-asset-resolver.mjs';
import { locateName } from '../../scripts/build-ro-item-icons.mjs';

const SIX = [18730, 1264, 15038, 2577, 2477, 2886];
const dashboard = new URL('../../ops/ro-stack/dashboard/', import.meta.url);
type Row = { itemId: number; name?: string; nameSource?: string; nameReason?: string };
type Resolver = { load(): Promise<void>; bindItemName(node: unknown, item: unknown, format?: (name: string) => string): unknown;
  ensureItemNames(ids: number[]): Promise<void>; itemLabel(item: unknown): string; resolveItemName(item: unknown, aliases?: object): string };
const index = JSON.parse(readFileSync(new URL('../../docs/ro-asset-index/item-icons.json', import.meta.url), 'utf8'));

async function browser(answer?: (ids: string[]) => unknown) {
  const requests: string[] = [];
  const window: { roAssetResolver?: Resolver } = {};
  const runtime = vm.createContext({ window, console, setTimeout, clearTimeout,
    CommandTracking: { boundedAsset: (read: (signal: AbortSignal) => unknown) => read(new AbortController().signal) },
    fetch: async (url: string) => {
      requests.push(url);
      if (url === '/api/ro-assets') return Response.json(getRoAssetPublicSnapshot());
      const ids = new URL(url, 'http://x').searchParams.get('ids')!.split(',');
      return Response.json(answer ? answer(ids) : getItemNames(ids));
    } });
  vm.runInContext(readFileSync(new URL('ro-asset-resolver.js', dashboard), 'utf8'), runtime);
  await window.roAssetResolver!.load();
  return { resolver: window.roAssetResolver!, requests };
}
const node = () => ({ textContent: '', dataset: {} as Record<string, string>, isConnected: true });

test('裝備欄六件缺名裝備：先出「道具 #編號」，名稱到手後換成繁中，絕不出 undefined', async () => {
  const { resolver } = await browser();
  const nodes = SIX.map(itemId => {
    const n = node();
    resolver.bindItemName(n, { itemId, refine: 10 }, (name: string) => `+10 ${name}`);
    return n;
  });
  for (const n of nodes) expect(n.textContent).not.toMatch(/undefined/u);
  await resolver.ensureItemNames(SIX);
  const shown = nodes.map(n => n.textContent);
  expect(shown).toEqual(['+10 克里圖拉學院帽', '+10 多變拳刃', '+10 沙巴赫風衣', '+10 沙巴赫披風', '+10 沙巴赫戰靴', '+10 沙巴赫魔戒']);
  expect(resolver.itemLabel({ itemId: 1264, refine: 10 })).toBe('+10 多變拳刃');
});

test('壞輸入與英文伺服器名不會變成 undefined 或英文，最後退回同一格式', async () => {
  const { resolver } = await browser();
  for (const bad of [null, undefined, 0, '', false, 'toString', '__proto__', 'constructor', {}, { itemId: 'toString' }, { itemId: null, name: undefined }]) {
    const name = resolver.resolveItemName(bad);
    expect(typeof name).toBe('string');
    expect(name).not.toMatch(/undefined|null|\[object/u);
  }
  for (const none of [0, -5, '0', { itemId: 0 }, { itemId: -1, name: 'x' }]) expect(resolver.resolveItemName(none)).toBe('道具 #?');
  expect(resolver.resolveItemName({ itemId: 99999999, name: 'Some English Name' })).toBe('道具 #99999999');
  expect(resolver.resolveItemName({ itemId: 1264, name: 'Jur' })).not.toMatch(/[A-Za-z]/u);
  expect(resolver.resolveItemName({ itemId: 1264, name: '自訂中文名' })).toBe('自訂中文名');
  expect(resolver.resolveItemName({ itemId: 1264, name: 'Jur' }, {})).not.toMatch(/Jur/u);
  expect(resolver.resolveItemName({ itemId: 5, name: 'Odd' }, { Odd: '別名' })).toBe('別名');
});

test('同一批只送一次請求，且只帶畫面缺的編號', async () => {
  const { resolver, requests } = await browser();
  for (const itemId of [...SIX, ...SIX]) resolver.bindItemName(node(), { itemId });
  await resolver.ensureItemNames(SIX);
  const asked = requests.filter(url => url.startsWith('/api/ro-item-names'));
  expect(asked).toHaveLength(1);
  const ids = new URL(asked[0], 'http://x').searchParams.get('ids')!.split(',').map(Number);
  expect(ids.sort((a, b) => a - b)).toEqual(SIX.filter(id => id !== 18730).sort((a, b) => a - b)); // 18730 目錄已有繁中名，不必問
  expect(ids).not.toContain(0);
});

test('產生器：台服優先、韓版只補缺並標記、非名稱文字不算名稱、缺名有原因', () => {
  const row = (name: string | undefined, label: string) => ({ decode: new TextDecoder(label),
    table: new Map([[7, new Map(name === undefined ? [] : [['identifiedDisplayName', Buffer.from(name, 'utf8').toString('latin1')]])]]) });
  const korean = (text: string) => ({ decode: new TextDecoder('utf-8'), table: new Map([[7, new Map([['identifiedDisplayName', Buffer.from(text, 'utf8').toString('latin1')]])]]) });
  expect(locateName(7, [row('多變拳刃', 'utf-8'), korean('바리어스')])).toEqual({ name: '多變拳刃', nameSource: 'tw' });
  expect(locateName(7, [row(undefined, 'utf-8'), korean('바리어스')])).toEqual({ name: '바리어스', nameSource: 'kr' });
  expect(locateName(7, [row('HP+400', 'utf-8'), korean('Rand Test')])).toEqual({ nameReason: 'name-not-localized' });
  expect(locateName(7, [row('(null)', 'utf-8'), row(undefined, 'utf-8')])).toEqual({ nameReason: 'name-not-localized' });
  expect(locateName(8, [row('多變拳刃', 'utf-8')])).toEqual({ nameReason: 'iteminfo-missing' });
});

test('ID 索引：每筆不是有名（台服／韓版標記）就是有缺名原因；六件皆為台服名；統計與內容一致', () => {
  const entries = index.entries as Row[];
  for (const e of entries) expect(Boolean(e.name) !== Boolean(e.nameReason)).toBe(true);
  for (const e of entries.filter(e => e.name)) {
    expect(['tw', 'kr']).toContain(e.nameSource);
    expect(e.name).toMatch(/[\u3400-\u9fff\uac00-\ud7af]/u);
  }
  for (const e of entries.filter(e => e.nameSource === 'tw')) expect(e.name).toMatch(/[\u3400-\u9fff]/u);
  expect(index.stats).toMatchObject({
    namesTw: entries.filter(e => e.nameSource === 'tw').length,
    namesKr: entries.filter(e => e.nameSource === 'kr').length,
    namesMissing: entries.filter(e => e.nameReason).length,
  });
  for (const id of SIX) expect(entries.find(e => e.itemId === id)).toMatchObject({ nameSource: 'tw' });
});

test('名稱端點：只回請求的編號、上限 200、韓版另列', () => {
  const sample = (index.entries as Row[]).filter(e => e.nameSource === 'kr').slice(0, 1).map(e => e.itemId);
  const hit = getItemNames([...SIX, ...sample, 'toString', '__proto__', 'x', -1]);
  expect(Object.keys(hit.names).map(Number).sort((a, b) => a - b)).toEqual([...SIX, ...sample].sort((a, b) => a - b));
  expect(hit.kr).toEqual(sample);
  expect(Object.keys(getItemNames(Array.from({ length: 500 }, (_, i) => 500 + i)).names).length).toBeLessThanOrEqual(200);
});

// 單一來源守衛：畫面碼不得自己拼「道具 #／物品 #」或直接輸出 item.name 後備，一律走 roAssetResolver.resolveItemName。
test('畫面碼沒有自己的名稱後備格式', () => {
  const files: string[] = [];
  const walk = (dir: string) => { for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) { if (name !== 'poc' || path.endsWith('poc')) walk(path); } else if (/\.(js|mjs)$/u.test(name)) files.push(path);
  } };
  walk(new URL('.', dashboard).pathname.slice(1));
  // 兩個例外：管理員救援頁（伺服器端 HTML，非玩家畫面）與 auction-v1 離線預覽的假資料。
  const skip = /ro-asset-resolver\.js$|item-name\.mjs$|[\\/]admin[\\/]|[\\/]poc[\\/]auction-v1[\\/]/u;
  const offenders = files.filter(file => !skip.test(file) && /(道具|物品) #(\$\{|' \+)/u.test(readFileSync(file, 'utf8')));
  expect(offenders.map(f => f.replace(/.*dashboard[\\/]/u, ''))).toEqual([]);
});

test('兩處備援格式相同（瀏覽器解析器與純模組）', async () => {
  const { itemNameFallback } = await import('../../ops/ro-stack/dashboard/item-name.mjs');
  const { resolver } = await browser();
  await resolver.ensureItemNames([1264, 99999999]);
  for (const id of [1, 1264, 99999999]) expect(resolver.resolveItemName({ itemId: id, name: 'English' })).toBe(id === 1264 ? '多變拳刃' : itemNameFallback(id));
  expect(itemNameFallback(undefined)).toBe('道具 #?');
  expect(itemNameFallback('toString')).toBe('道具 #?');
});

test('目錄只有英文名的道具不顯示英文；端點回英文名也不收', async () => {
  const snapshot = getRoAssetPublicSnapshot() as { indexes: Record<string, Array<Record<string, unknown>>> };
  const english = [...snapshot.indexes.items, ...snapshot.indexes.equipment].find(e =>
    typeof e.enName === 'string' && !e.canonicalZhHant && !e.zhHantName && Number.isInteger(e.itemId) && (e.itemId as number) > 0)!;
  expect(english).toBeTruthy();
  const { resolver } = await browser(ids => ({ names: Object.fromEntries(ids.map(id => [id, 'Plain English'])), kr: [] }));
  await resolver.ensureItemNames([english.itemId as number]);
  expect(resolver.resolveItemName({ itemId: english.itemId })).toBe(`道具 #${String(english.itemId)}`);
});

test('韓版補名在畫面節點上標記 kr，台服名不標記', async () => {
  const kr = (index.entries as Row[]).find(e => e.nameSource === 'kr' && !/^(?:1264)$/u.test(String(e.itemId)))!;
  const { resolver } = await browser();
  const korean = node(), taiwan = node();
  resolver.bindItemName(korean, { itemId: kr.itemId });
  resolver.bindItemName(taiwan, { itemId: 1264 });
  await resolver.ensureItemNames([kr.itemId, 1264]);
  expect(korean.dataset.nameSource).toBe('kr');
  expect(taiwan.dataset.nameSource).toBeUndefined();
  expect(korean.textContent).toBe(kr.name);
});

test('沒有瀏覽器解析器時（預覽、node 測試）同樣不出英文也不出 undefined', async () => {
  const { itemNameOf, itemNameFallback, zhOrItemName } = await import('../../ops/ro-stack/dashboard/item-name.mjs');
  const { combatEventLine } = await import('../../ops/ro-stack/dashboard/combat-log-push.mjs');
  expect(itemNameOf({ itemId: 7, name: 'English' })).toBe('道具 #7');
  expect(itemNameOf({ itemId: 7, name: '中文名' })).toBe('中文名');
  expect(zhOrItemName('English', 7)).toBe('道具 #7');
  expect(zhOrItemName('中文', 7)).toBe('中文');
  for (const bad of [0, -3, '', null, undefined, 'toString', NaN]) expect(itemNameFallback(bad)).toBe('道具 #?');
  expect(combatEventLine({ eventType: 'LOOT_ACQUIRED', facts: { itemId: 501, amount: 2 } } as never)).toBe('拾取 道具 #501 (501) × 2');
});
