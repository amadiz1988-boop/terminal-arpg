import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import { expect, test } from 'vitest';
import { getItemNames, getRoAssetPublicSnapshot } from '../../ops/ro-stack/ro-asset-resolver.mjs';
import { locateName, nameRow } from '../../scripts/build-ro-item-icons.mjs';

const SIX = [18730, 1264, 15038, 2577, 2477, 2886];
const dashboard = new URL('../../ops/ro-stack/dashboard/', import.meta.url);
type Row = { itemId: number; name?: string; nameKr?: string; nameSource?: string; nameReason?: string };
const HANGUL = /[가-힯ᄀ-ᇿ㄰-㆏]/u;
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

test('產生器：台服優先；韓版只留 nameKr 待譯、不當名稱；非名稱文字不算；缺名有原因', () => {
  const row = (name: string | undefined) => ({ decode: new TextDecoder('utf-8'),
    table: new Map([[7, new Map(name === undefined ? [] : [['identifiedDisplayName', Buffer.from(name, 'utf8').toString('latin1')]])]]) });
  expect(locateName(7, [row('多變拳刃'), row('바리어스')])).toEqual({ name: '多變拳刃', nameSource: 'tw' });
  expect(locateName(7, [row(undefined), row('바리어스')])).toEqual({ nameKr: '바리어스', nameReason: 'kr-pending-translation' });
  expect(locateName(7, [row('HP+400'), row('Rand Test')])).toEqual({ nameReason: 'name-not-localized' });
  expect(locateName(7, [row('바리어스'), row(undefined)])).toEqual({ nameReason: 'name-not-localized' }); // 台服欄出現韓文不是台服名
  expect(locateName(7, [row(undefined), row('多變拳刃')])).toEqual({ nameReason: 'name-not-localized' }); // 韓版欄的漢字不算台服名
  expect(locateName(7, [row('(null)'), row(undefined)])).toEqual({ nameReason: 'name-not-localized' });
  expect(locateName(8, [row('多變拳刃')])).toEqual({ nameReason: 'iteminfo-missing' });
  expect(nameRow({ nameKr: '바리어스', nameReason: 'kr-pending-translation' }, true)).toEqual({ nameKr: '바리어스', nameSource: 'catalog' });
  expect(nameRow({ nameKr: '바리어스', nameReason: 'kr-pending-translation' }, false)).toEqual({ nameKr: '바리어스', nameReason: 'kr-pending-translation' });
  expect(nameRow({ name: '多變拳刃', nameSource: 'tw' }, true)).toEqual({ name: '多變拳刃', nameSource: 'tw' });
});

test('ID 索引：每筆是台服名／目錄繁中／韓版待譯／缺名四選一；索引的 name 欄不含韓文；統計與內容一致；六件皆台服名', () => {
  const entries = index.entries as Row[];
  for (const e of entries) {
    const kinds = [e.nameSource === 'tw', e.nameSource === 'catalog', e.nameReason === 'kr-pending-translation', Boolean(e.nameReason) && e.nameReason !== 'kr-pending-translation'];
    expect(kinds.filter(Boolean)).toHaveLength(1);
    expect(Boolean(e.name)).toBe(e.nameSource === 'tw');
    if (e.name) { expect(e.name).toMatch(/[㐀-鿿]/u); expect(e.name).not.toMatch(HANGUL); }
    if (e.nameKr) expect(e.nameKr).toMatch(HANGUL);
    if (e.nameReason === 'kr-pending-translation') expect(e.nameKr).toBeTruthy();
  }
  expect(index.stats).toMatchObject({
    namesTw: entries.filter(e => e.nameSource === 'tw').length,
    namesCatalog: entries.filter(e => e.nameSource === 'catalog').length,
    namesKrPending: entries.filter(e => e.nameReason === 'kr-pending-translation').length,
    namesMissing: entries.filter(e => e.nameReason && e.nameReason !== 'kr-pending-translation').length,
  });
  for (const id of SIX) expect(entries.find(e => e.itemId === id)).toMatchObject({ nameSource: 'tw' });
});

test('待譯清單：只列韓版待譯件（ID＋韓文名），與索引逐筆一致', () => {
  const pending = JSON.parse(readFileSync(new URL('../../docs/ro-asset-index/item-names-pending-translation.json', import.meta.url), 'utf8')) as Array<{ itemId: number; nameKr: string }>;
  const expected = (index.entries as Row[]).filter(e => e.nameReason === 'kr-pending-translation').map(e => ({ itemId: e.itemId, nameKr: e.nameKr }));
  expect(pending).toEqual(expected);
  expect(pending.length).toBe(index.stats.namesKrPending);
  for (const p of pending) expect(p.nameKr).toMatch(HANGUL);
});

test('名稱端點：只回請求的編號、上限 200、韓版待譯件不回', () => {
  const pending = (index.entries as Row[]).filter(e => e.nameReason === 'kr-pending-translation').slice(0, 3).map(e => e.itemId);
  const hit = getItemNames([...SIX, ...pending, 'toString', '__proto__', 'x', -1]);
  expect(Object.keys(hit.names).map(Number).sort((a, b) => a - b)).toEqual([...SIX].sort((a, b) => a - b));
  expect(JSON.stringify(hit)).not.toMatch(HANGUL);
  expect(Object.keys(getItemNames(Array.from({ length: 500 }, (_, i) => 500 + i)).names).length).toBeLessThanOrEqual(200);
});

// 單一來源守衛：畫面碼不得自己拼「道具 #／物品 #」或直接輸出 item.name 後備，一律走 roAssetResolver.resolveItemName。
test('畫面碼沒有自己的名稱後備格式', () => {
  const files: string[] = [];
  const walk = (dir: string) => { for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) { if (name !== 'poc' || path.endsWith('poc')) walk(path); } else if (/\.(js|mjs)$/u.test(name)) files.push(path);
  } };
  walk(fileURLToPath(dashboard));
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
  const { resolver } = await browser(ids => ({ names: Object.fromEntries(ids.map(id => [id, 'Plain English'])) }));
  await resolver.ensureItemNames([english.itemId as number]);
  expect(resolver.resolveItemName({ itemId: english.itemId })).toBe(`道具 #${String(english.itemId)}`);
});

test('韓版名不顯示：任何輸入的回傳值都不含韓文、不是英文開頭的純英文名', async () => {
  const entries = index.entries as Row[];
  // 韓文待譯件已全數自譯（U8）；改用「仍無名」的道具，並對每筆塞韓文名驗證仍不顯示。
  const pending = entries.filter(e => e.nameReason && !e.name).map(e => ({ ...e, nameKr: e.nameKr ?? '초코 강정' }));
  expect(pending.length).toBeGreaterThan(1000);
  // 伺服器端點即使被塞韓文名也不收；執行期名是韓文也不收。
  const { resolver } = await browser(ids => ({ names: Object.fromEntries(ids.map(id => [id, '초코 강정'])) }));
  const noCatalog = pending.filter(e => resolver.resolveItemName({ itemId: e.itemId }) === `道具 #${e.itemId}`).slice(0, 60);
  await resolver.ensureItemNames(noCatalog.map(e => e.itemId));
  const shown: string[] = [];
  for (const e of [...pending, ...entries.filter(e => e.nameReason !== 'kr-pending-translation').slice(0, 1500)]) for (const input of [{ itemId: e.itemId }, { itemId: e.itemId, name: e.nameKr ?? '초코 강정' }, { itemId: e.itemId, name: 'Plain English' }, e.itemId, String(e.itemId)])
    shown.push(resolver.resolveItemName(input, {}));
  for (const name of shown) { expect(name).not.toMatch(HANGUL); expect(name).not.toMatch(/^[A-Za-z]+(?:[ _'-][A-Za-z]+)*$/u); expect(name).not.toMatch(/undefined/u); }
  for (const e of noCatalog) expect(resolver.resolveItemName({ itemId: e.itemId, name: e.nameKr })).toBe(`道具 #${e.itemId}`);
  const sample = noCatalog[0], n = node();
  resolver.bindItemName(n, { itemId: sample.itemId, name: sample.nameKr });
  expect(n.textContent).toBe(`道具 #${sample.itemId}`);
  expect(n.dataset.nameSource).toBeUndefined();
  const { itemNameOf, zhOrItemName } = await import('../../ops/ro-stack/dashboard/item-name.mjs');
  expect(itemNameOf({ itemId: 7, name: '초코 강정' })).toBe('道具 #7');
  expect(zhOrItemName('액서큐서너', 7)).toBe('道具 #7');
  expect(itemLabelOf(resolver, sample)).toBe(`道具 #${sample.itemId}`);
}, 60_000);
const itemLabelOf = (resolver: Resolver, e: Row) => resolver.itemLabel({ itemId: e.itemId, name: e.nameKr });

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

test('譯名檔：台服 iteminfo > 本包查到的台服譯名 > 目錄繁中 > 道具 #編號；每筆有來源、且已併入索引', () => {
  const extra = JSON.parse(readFileSync(new URL('../../docs/ro-asset-index/item-names-tw-extra.json', import.meta.url), 'utf8')).entries as Array<{ itemId: number; name: string; source: string }>;
  const kr = { nameKr: '바리어스', nameReason: 'kr-pending-translation' };
  expect(nameRow(kr, true, '愚人鑰匙')).toEqual({ name: '愚人鑰匙', nameSource: 'tw', nameFrom: 'tw-extra' });
  expect(nameRow(kr, false, undefined)).toEqual(kr);
  expect(nameRow({ name: '多變拳刃', nameSource: 'tw' }, false, '愚人鑰匙')).toEqual({ name: '多變拳刃', nameSource: 'tw' });
  expect(extra.length).toBeGreaterThan(0);
  for (const e of extra) {
    expect(e.source).toBeTruthy(); expect(e.name).toMatch(/[㐀-鿿]/u); expect(e.name).not.toMatch(HANGUL);
    expect((index.entries as Row[]).find(r => r.itemId === e.itemId)).toMatchObject({ name: e.name, nameSource: 'tw' });
  }
  expect(index.stats.namesTwExtra).toBe(extra.length);
});

test('自譯名稱：旗標／來源／無韓文無英文詞、照 glossary、同系列字首一致', () => {
  const read = (f: string) => JSON.parse(readFileSync(new URL(`../../docs/ro-asset-index/${f}`, import.meta.url), 'utf8'));
  type Self = { itemId: number; nameKr: string; name: string; source: string; selfTranslated?: boolean };
  const self = (read('item-names-tw-extra.json').entries as Self[]).filter(e => e.selfTranslated);
  const glossary = read('item-names-glossary.json') as { entries: Array<{ kr: string; tw: string; alt?: string[]; category: string; ids: number[] }>; seriesCheck: { exempt: string[] } };
  expect(self.length).toBeGreaterThan(5000);
  expect(index.stats.namesKrPending).toBe(0);
  for (const e of self) {
    expect(e.source).toBe('self-translated（對照 glossary）');
    expect(e.nameKr).toMatch(HANGUL); expect(e.name).toMatch(/[㐀-鿿]/u); expect(e.name).not.toMatch(HANGUL);
    for (const w of e.name.match(/[A-Za-z]+/g) ?? []) expect(w).toMatch(/^(Lv|No|[A-Z]{1,6}|[IVX]+)$/);
  }
  // glossary terms are binding (alt = other official spellings of the same term)
  const tokens = (s: string): string[] => s.match(/[가-힯]+/gu) ?? [];
  const bad = glossary.entries.filter(g => g.category !== 'name' && g.category !== 'self-term').flatMap(g => self
    .filter(e => tokens(e.nameKr).includes(g.kr) && ![g.tw, ...(g.alt ?? [])].some(t => e.name.includes(t))).map(e => `${g.kr}=${g.tw} ${e.itemId} ${e.name}`));
  expect(bad).toEqual([]);
  for (const g of glossary.entries) expect(g.ids.length).toBeGreaterThan(0);
  // same leading Korean word (>=3 items) -> same leading 2 chars of the name
  const strip = (s: string) => s.replace(/^[[(][^\])]*[\])]/, '').replace(/^[\d+\s]+/, '');
  const stripT = (s: string) => s.replace(/^[[(（][^\])）]*[\])）]/, '').replace(/^[\d+\s-]+/, '').replace(/^[[(（][^\])）]*[\])）]/, '');
  const groups = new Map<string, Self[]>();
  for (const e of self) { const k = strip(e.nameKr).match(/^[가-힯]+/u)?.[0]; if (k && !glossary.seriesCheck.exempt.includes(k)) groups.set(k, [...(groups.get(k) ?? []), e]); }
  const inconsistent: string[] = [];
  for (const [k, list] of groups) {
    if (list.length < 3) continue;
    const count = new Map<string, number>();
    for (const e of list) { const p = stripT(e.name).slice(0, 2); count.set(p, (count.get(p) ?? 0) + 1); }
    const top = [...count].sort((a, b) => b[1] - a[1])[0][0];
    for (const e of list) if (!e.name.includes(top)) inconsistent.push(`${k} ${e.itemId} ${e.name}`);
  }
  expect(inconsistent).toEqual([]);
});
