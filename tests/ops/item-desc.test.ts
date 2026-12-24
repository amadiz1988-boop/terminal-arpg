import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { gzipSync } from 'node:zlib';
import { expect, test } from 'vitest';
import * as resolverModule from '../../ops/ro-stack/ro-asset-resolver.mjs';
import { locateDescription } from '../../scripts/lib/item-description.mjs';
import { playerPageSource } from '../../scripts/lib/player-page-source.mjs';

// 急救箱 12110：正式機 R57 說明欄顯示「【資料不足，無法確認】」；它不在 items.json／equipment.json，台服 iteminfo 有說明。
const FIRST_AID = 12110;
const RED_POTION = 501;
const dashboard = new URL('../../ops/ro-stack/dashboard/', import.meta.url);
const HANGUL = /[가-힯ᄀ-ᇿ㄰-㆏]/u;
const descriptions = JSON.parse(readFileSync(new URL('../../docs/ro-asset-index/item-descriptions.json', import.meta.url), 'utf8'));
const getItemDescriptions = (ids: unknown[], limit?: number) =>
  (resolverModule as unknown as { getItemDescriptions(ids: unknown[], limit?: number): { descriptions: Record<string, string[]> } }).getItemDescriptions(ids, limit);

type Resolver = { load(): Promise<void>; loadItemDescription(id: unknown): Promise<string[] | null> };
async function browser(answer?: (ids: string[]) => unknown) {
  const requests: string[] = [];
  const window: { roAssetResolver?: Resolver } = {};
  const runtime = vm.createContext({ window, console, setTimeout, clearTimeout,
    CommandTracking: { boundedAsset: (read: (signal: AbortSignal) => unknown) => read(new AbortController().signal) },
    fetch: async (url: string) => {
      requests.push(url);
      if (url === '/api/ro-assets') return Response.json(resolverModule.getRoAssetPublicSnapshot());
      const ids = new URL(url, 'http://x').searchParams.get('ids')!.split(',');
      const body = answer ? answer(ids) : getItemDescriptions(ids);
      return body instanceof Response ? body : Response.json(body);
    } });
  vm.runInContext(readFileSync(new URL('ro-asset-resolver.js', dashboard), 'utf8'), runtime);
  await window.roAssetResolver!.load();
  return { resolver: window.roAssetResolver!, requests };
}

// 詳情窗：用 ro-ui-kit.js 真碼，假 DOM 只記節點。
type FakeText = { tag: string; textContent: string; children?: undefined; style?: undefined };
type FakeEl = { tag: string; children: FakeNode[]; style: Record<string, string>; textContent: string;
  querySelector?: (selector: string) => FakeEl | null;
  append(...n: FakeNode[]): void; appendChild(n: FakeNode): void; replaceChildren(...n: FakeNode[]): void };
type FakeNode = FakeEl | FakeText;
type ItemDetail = {
  buildModel(item: unknown, view: unknown): { description: string };
  loadIndexedDescription(root: FakeEl | null, model: unknown, load: () => Promise<string[] | null>, current: () => boolean): Promise<boolean>;
  renderDescription(root: FakeEl, lines: string[]): void;
  dropShownFields(lines: string[], item: unknown): string[];
};
function kit() {
  const make = (tag: string): FakeEl => ({ tag, children: [] as FakeNode[], style: {} as Record<string, string>, textContent: '',
    append(...n: FakeNode[]) { this.children.push(...n); }, appendChild(n: FakeNode) { this.children.push(n); },
    replaceChildren(...n: FakeNode[]) { this.children = n; this.textContent = ''; } });
  const document = { addEventListener() {}, createElement: make, createTextNode: (text: string) => ({ tag: '#text', textContent: text }) };
  const window: { document: typeof document; location: { search: string }; window?: unknown; RoOriginalUiKit?: { RoItemDetail: ItemDetail } } = { document, location: { search: '' } };
  window.window = window;
  vm.runInContext(readFileSync(new URL('ro-ui-kit.js', dashboard), 'utf8'), vm.createContext({ window, document, console, globalThis: window, self: window }));
  return { detail: window.RoOriginalUiKit!.RoItemDetail, make };
}
const flat = (node: FakeNode): string => node.tag === '#text' ? node.textContent : node.tag === 'br' ? '\n' : (node.children ?? []).map(flat).join('') || node.textContent;

test('詳情窗：台服說明蓋過「資料不足」與目錄文字；沒有台服說明（null）時維持原文；窗已換件或已關就不寫', async () => {
  const { detail, make } = kit();
  const root = make('section'), desc = make('p');
  root.querySelector = (selector: string) => selector === '#cardArtPreviewDescription' ? desc : null;
  const model = detail.buildModel({ itemId: FIRST_AID, name: '急救箱' }, { itemId: FIRST_AID, name: '急救箱', asset: null });
  const cat = (description: string) => detail.buildModel({ itemId: 501, name: 'x', description }, { itemId: 501, name: 'x', asset: null }).description;
  expect(cat('裝備於頭上。\n重量: 0\n※備註')).toBe('裝備於頭上。\n※備註'); // 目錄舊說明（退回用）同樣去重量
  expect(cat('重量: 5')).toBe('【資料不足，無法確認】');
  expect(model.description).toBe('【資料不足，無法確認】'); // 目錄沒有急救箱：main 上這就是畫面（R57）
  const lines = ['恢復HP的急救箱。', '^000088HP恢復^000000'];
  expect(await detail.loadIndexedDescription(root, model, async () => lines, () => true)).toBe(true);
  expect(flat(desc)).toBe('恢復HP的急救箱。\nHP恢復');
  desc.replaceChildren(); desc.textContent = '目錄原文';
  expect(await detail.loadIndexedDescription(root, model, async () => null, () => true)).toBe(false);
  expect(desc.textContent).toBe('目錄原文');
  expect(await detail.loadIndexedDescription(root, model, async () => lines, () => false)).toBe(false); // 已換件／已關
  // 等待中不閃目錄舊說明（可能帶重量行）：先「載入中…」，有台服說明才換成台服；沒有才還原
  desc.textContent = '重量 : 5 目錄舊說明';
  let release!: (v: string[] | null) => void;
  const pending = detail.loadIndexedDescription(root, model, () => new Promise(r => { release = r; }), () => true);
  expect(desc.textContent).toBe('載入中…');
  release(null);
  expect(await pending).toBe(false);
  expect(desc.textContent).toBe('重量 : 5 目錄舊說明');
  desc.textContent = '目錄原文';
  expect(await detail.loadIndexedDescription(root, model, async () => { throw new Error('x'); }, () => true)).toBe(false); // 載入失敗也還原
  expect(desc.textContent).toBe('目錄原文');
  for (const bad of [{}, { itemId: 0 }, { itemId: -3 }, { itemId: 'x' }, { itemId: null }, null, undefined])
    expect(await detail.loadIndexedDescription(root, bad, async () => lines, () => true)).toBe(false);
  expect(await detail.loadIndexedDescription(root, model, async () => [], () => true)).toBe(false);
  expect(await detail.loadIndexedDescription(null, model, async () => lines, () => true)).toBe(false);
});

test('急救箱說明來自台服 iteminfo 的繁中行；伺服器端點只回請求的編號', async () => {
  const { resolver, requests } = await browser();
  const lines = await resolver.loadItemDescription(FIRST_AID);
  expect(lines && lines.length).toBeGreaterThan(0);
  expect(lines!.join('\n')).toMatch(/[㐀-鿿]/u);
  expect(lines!.join('\n')).not.toMatch(HANGUL);
  expect(lines!.join('\n')).not.toMatch(/資料不足/u);
  expect(requests.filter(u => u.startsWith('/api/ro-item-desc'))).toHaveLength(1);
  await resolver.loadItemDescription(FIRST_AID); // 快取，不再問
  expect(requests.filter(u => u.startsWith('/api/ro-item-desc'))).toHaveLength(1);
  const hit = getItemDescriptions([FIRST_AID, RED_POTION, 'toString', '__proto__', 'x', -1, 0, null]);
  expect(Object.keys(hit.descriptions).map(Number).sort((a, b) => a - b)).toEqual([RED_POTION, FIRST_AID]);
});

test('沒有台服說明的件：回 null、不問出韓文／英文（維持原退回文字）', async () => {
  const none = (descriptions.entries as Array<[number, string[]]>).map(e => e[0]);
  const missing = (JSON.parse(readFileSync(new URL('../../docs/ro-asset-index/item-icons.json', import.meta.url), 'utf8')).entries as Array<{ itemId: number }>)
    .map(e => e.itemId).find(id => !none.includes(id))!;
  const { resolver } = await browser();
  expect(await resolver.loadItemDescription(missing)).toBeNull();
  for (const bad of [0, -1, null, undefined, '', 'toString', '__proto__', 'constructor', false, NaN]) expect(await resolver.loadItemDescription(bad)).toBeNull();
  const all = JSON.stringify(getItemDescriptions(none.slice(0, 200)));
  expect(all).not.toMatch(HANGUL);
});

test('端點上限：一次最多 20 個編號（說明比名稱大很多）', () => {
  const ids = (descriptions.entries as Array<[number, string[]]>).slice(0, 100).map(e => e[0]);
  expect(Object.keys(getItemDescriptions(ids).descriptions).length).toBeLessThanOrEqual(20);
});

test('色碼：照 Legacy formatMsgToHtml，^RRGGBB 轉成顏色節點，^000000 回到預設色；原文的角括號不被當標記', () => {
  const { detail, make } = kit();
  const root = make('p');
  detail.renderDescription(root, ['將紅色藥草搗碎製成的體力恢復劑, ^000088HP恢復45^000000。', '<b>系列</b> : ^777777拳刃^000000']);
  const spans = (n: FakeNode): FakeEl[] => (n.children ?? []).flatMap((c): FakeNode[] => [c, ...spans(c)]).filter((c): c is FakeEl => Boolean(c.style?.color));
  expect(spans(root).map(s => [s.style.color, s.textContent || flat(s)])).toEqual([['color-mix(in oklab, #000088 42%, white)', 'HP恢復45'], ['color-mix(in oklab, #777777 42%, white)', '拳刃']]);
  const text = flat(root);
  expect(text).toBe('將紅色藥草搗碎製成的體力恢復劑, HP恢復45。\n<b>系列</b> : 拳刃');
  expect(text).not.toMatch(/\^[0-9a-f]{6}/iu);
  // 非六位十六進位的 ^ 不動
  const odd = make('p'); detail.renderDescription(odd, ['a^12 b^gg']); expect(flat(odd)).toBe('a^12 b^gg');
  const empty = make('p'); detail.renderDescription(empty, []); expect(flat(empty)).toBe('');
});

test('說明不重複上面已經顯示的欄位：值相同才拿掉，沒顯示或不一樣的留著', () => {
  const { detail } = kit();
  const armor = { stats: [{ label: '類型', value: '裝備' }, { label: '防禦', value: '20' }, { label: '裝備部位', value: '鎧甲' }], requirements: ['需求等級：40'] };
  expect(detail.dropShownFields(['專為冒險者製作的衣服。', '系列 : ^777777鎧甲^000000  防禦 :  ^77777720^000000', '裝備 : ^777777全職業^000000'], armor)).toEqual(['專為冒險者製作的衣服。']);
  expect(detail.dropShownFields(['系列: 鎧甲 防禦: 20'], armor)).toEqual([]);
  // 值不同、上面沒有、職業有限制：都留著
  const keep = ['防禦 : ^77777725^000000', '攻擊 : ^77777717^000000', '武器等級 : 1', '裝備 : ^777777初學者以外的全職業^000000', '要求等級 : ^777777無^000000'];
  expect(detail.dropShownFields(keep, armor)).toEqual(keep);
  expect(detail.dropShownFields(['系列 : ^777777鎧甲^000000  防禦 : ^77777725^000000', '要求等級 : ^77777740^000000'], armor)).toEqual(['防禦 : ^77777725^000000']);
  // 防具的系列＝部位，換個說法也拿掉；武器的系列是種類、服飾和影子是另一類裝備，留著。只有底線的分隔行拿掉
  const at = (slot: string) => ({ stats: [{ label: '裝備部位', value: slot }] });
  expect(detail.dropShownFields(['圍巾式的斗篷。', '系列: 披挂用 防禦: 8', '^ffffff_^000000', '__'], at('披肩'))).toEqual(['圍巾式的斗篷。', '防禦: 8']);
  expect(detail.dropShownFields(['系列 : 短劍', '系列 : 盾牌'], at('右手'))).toEqual(['系列 : 短劍', '系列 : 盾牌']);
  expect(detail.dropShownFields(['系列 : 服飾裝備', '系列 : 影子裝備'], at('披肩'))).toEqual(['系列 : 服飾裝備', '系列 : 影子裝備']);
  expect(detail.dropShownFields(['系列 : ^777777鎧甲^000000'], {})).toEqual(['系列 : ^777777鎧甲^000000']);
});

test('產生器：只取台服欄；去掉重量行與「_」分隔行；韓文／英文／無漢字不收', () => {
  const row = (lines: string[] | undefined) => ({ decode: new TextDecoder('utf-8'),
    table: new Map([[7, new Map(lines === undefined ? [] : [['identifiedDescriptionName', new Map(lines.map((l, i) => [i + 1, Buffer.from(l, 'utf8').toString('latin1')]))]])]]) });
  expect(locateDescription(7, [row(['將紅色藥草搗碎製成的體力恢復劑, ^000088HP恢復45^000000。', '^ffffff_^000000', '重量 : ^7777777^000000']), row(['한국어'])]))
    .toEqual(['將紅色藥草搗碎製成的體力恢復劑, ^000088HP恢復45^000000。']);
  expect(locateDescription(7, [row(['重量: 15', '系列 : ^777777拳刃^000000'])])).toEqual(['系列 : ^777777拳刃^000000']);
  expect(locateDescription(7, [row(undefined), row(['한국어 설명 中'])])).toBeNull(); // 只看台服欄
  expect(locateDescription(7, [row(['한국어 설명'])])).toBeNull();
  expect(locateDescription(7, [row(['English only description'])])).toBeNull();
  expect(locateDescription(7, [row(['說明 중 한국어'])])).toBeNull(); // 台服欄混入韓文：整筆不收
  expect(locateDescription(7, [row(['(null)'])])).toBeNull();
  expect(locateDescription(7, [row(['重量 : 5'])])).toBeNull(); // 去掉後沒東西
  // 重量片段在任何位置：行中／行尾／全形冒號／空白變體／色碼夾雜／前綴詞；去掉後行變空就刪行，殘留分隔符號一併清
  const cut = (line: string) => locateDescription(7, [row(['說明', line])]);
  expect(cut('防禦 :  ^77777725^000000      重量 : ^777777100^000000')).toEqual(['說明', '防禦 :  ^77777725']);
  expect(cut('位置 : 頭上 重量 :5  要求 : 3')).toEqual(['說明', '位置 : 頭上   要求 : 3']);
  expect(cut('攻擊 : 5 / 重量: 3')).toEqual(['說明', '攻擊 : 5']);
  expect(cut('重量：^777777 10^000000')).toEqual(['說明']);
  expect(cut('^777777重量 　:　^7777775^000000')).toEqual(['說明']); // 全形空白
  expect(cut('本箱重量 : ^77777710^000000')).toEqual(['說明']);
  expect(cut('位置 : ^777777頭上/中/下^000000 重量 : ^777770^000000')).toEqual(['說明', '位置 : ^777777頭上/中/下']);
  expect(cut('攻擊 : 5 重量 : 1 防禦 : 2 重量 : 3')).toEqual(['說明', '攻擊 : 5  防禦 : 2']); // 同行多處
  expect(cut('重量 : 5 / 攻擊 : 3')).toEqual(['說明', '攻擊 : 3']); // 前導分隔符號
  expect(cut('位置 : A 重量 : ^7777775^000000 要求 : 3')).toEqual(['說明', '位置 : A  要求 : 3']); // 數字後的收尾色碼一併清
  expect(cut('以重量和揮舞速度來制伏敵人')).toEqual(['說明', '以重量和揮舞速度來制伏敵人']); // 散文不動
  expect(locateDescription(8, [row(['說明'])])).toBeNull();
});

test('索引檔：每筆都是繁中、無韓文、無色碼以外的怪字、無重量行；統計與內容一致；不整包下傳（端點不給整表）', () => {
  const entries = descriptions.entries as Array<[number, string[]]>;
  expect(entries.length).toBe(descriptions.stats.withDescription);
  expect(descriptions.stats.withDescription + descriptions.stats.missingDescription).toBe(descriptions.stats.total);
  for (const [id, lines] of entries) {
    expect(Number.isInteger(id)).toBe(true);
    const text = lines.join('\n');
    expect(text).toMatch(/[㐀-鿿]/u);
    expect(text).not.toMatch(HANGUL);
    // 全部 17,945 件：任何位置都不剩「重量 : N」欄位（行首／行中／行尾、半全形冒號、色碼夾雜）。
    // 只有 35 件的說明散文本身含「重量」二字（如「以重量和揮舞速度…」），不是欄位，不動它。
    expect(lines.some(l => /重量\s*[:：]/u.test(l.replace(/\^[0-9a-f]{6}/giu, '')))).toBe(false);
    expect(lines.every(l => l.trim() !== '' && l.trim() !== '_')).toBe(true);
  }
  expect(entries.filter(([, lines]) => lines.join('').includes('重量')).length).toBe(35);
  expect(entries.some(([id]) => id === FIRST_AID)).toBe(true);
  // 端點不提供整表
  expect(Object.keys(getItemDescriptions(entries.map(e => e[0])).descriptions).length).toBeLessThanOrEqual(20);
  console.log('item-descriptions gzip bytes (repo only, not shipped):', gzipSync(readFileSync(new URL('../../docs/ro-asset-index/item-descriptions.json', import.meta.url))).length);
});

test('接線：app.js 開窗呼叫 loadIndexedDescription；dashboard.mjs 有 /api/ro-item-desc 路由並走 getItemDescriptions', () => {
  const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8');
  expect(playerPageSource()).toMatch(/roItemDetail\.loadIndexedDescription\(preview, model, \(id\) => window\.roAssetResolver\.loadItemDescription\(id\)/u);
  expect(read('../../ops/ro-stack/dashboard.mjs')).toMatch(/url\.pathname === '\/api\/ro-item-desc' && request\.method === 'GET'[\s\S]{0,300}getItemDescriptions\(ids\)/u);
});

test('用戶端守衛：伺服器若塞韓文／英文／非字串行或回 500，一律當「沒有說明」；失敗不快取、下次再問；壞編號不發請求', async () => {
  for (const lines of [['한국어 설명'], ['English only'], [1, 2], ['有漢字', 5], [], 'string', null]) {
    const { resolver } = await browser(ids => ({ descriptions: { [ids[0]]: lines } }));
    expect(await resolver.loadItemDescription(FIRST_AID)).toBeNull();
  }
  let fail = true;
  const { resolver, requests } = await browser(ids => fail ? new Response(JSON.stringify({ descriptions: { [ids[0]]: ['錯誤頁也夾帶漢字'] } }), { status: 500 }) : getItemDescriptions(ids));
  expect(await resolver.loadItemDescription(FIRST_AID)).toBeNull();
  fail = false;
  expect(await resolver.loadItemDescription(FIRST_AID)).not.toBeNull();
  expect(requests.filter(u => u.startsWith('/api/ro-item-desc'))).toHaveLength(2);
  const before = requests.length;
  for (const bad of [0, -1, null, '', 'x', NaN, { itemId: 0 }, { itemId: -2 }]) await resolver.loadItemDescription(bad);
  expect(requests.length).toBe(before);
  expect(await resolver.loadItemDescription({ itemId: String(RED_POTION) })).not.toBeNull(); // 物件／字串編號都收
}, 60000);

test('產生器：行依原表編號排序（不依 Map 插入順序）', () => {
  const lines = new Map([[3, '第三行說明'], [1, '第一行說明'], [2, '第二行說明']].map(([k, v]) => [k, Buffer.from(v as string, 'utf8').toString('latin1')]));
  const tables = [{ decode: new TextDecoder('utf-8'), table: new Map([[7, new Map([['identifiedDescriptionName', lines]])]]) }];
  expect(locateDescription(7, tables)).toEqual(['第一行說明', '第二行說明', '第三行說明']);
});

// 服務裡的道具圖示：只有自己是一塊的圖示開說明；在按鈕裡的（選格子）和 data-no-detail 的不攔。
test('a service icon finds its own item, and stays out of buttons', () => {
  const page = playerPageSource(), start = page.indexOf('function descriptionArtOf('), cut = (from: string, to: string) => page.slice(page.indexOf(from), page.indexOf(to));
  const source = page.slice(start, page.indexOf('function attachCardArtPreviewData(')) + cut('function attachItemDetailData(', 'function cardArtTouchMode()');
  const window = { roAssetResolver: { resolveItemIcon: (id: number) => id === 1108 ? '/icon/1108.png' : null,
    resolveItemAsset: (item: { itemId: number }) => item.itemId === 501 ? { itemId: 501, category: 'consumable', name: '紅色藥水', asset: { webPath: '/red.png' } } : { name: null, asset: null } } };
  // oxlint-disable-next-line typescript/no-implied-eval -- 跑產品檔裡切出來的那一段
  const arm = new Function('window', 'localizedItemDisplayName', `${source}; return armDetailItem;`)(window, (item: { itemId: number }) => `道具 #${item.itemId}`);
  const icon = (dataset: Record<string, string>, inside = '', row?: object) => {
    const node = { dataset, __detailItem: row, closest: (selector: string): unknown => selector === '[data-detail-item]' ? node : inside && selector.includes(inside) ? {} : null };
    return node;
  };
  const known = icon({ detailItem: '501' }, '', { itemId: 501, category: 'consumable', usable: true, amount: 3 });
  expect(arm(known)).toBe(known);
  expect(known.dataset.itemAction).toBe(''); // 服務裡只看，不給「使用道具」
  const unknown = icon({ detailItem: '1108', detailName: '厚刃劍' }); // 目錄沒有這件：用圖示和帶來的名字
  expect(arm(unknown).__roItemDetail).toMatchObject({ item: { itemId: 1108, name: '厚刃劍' }, resolved: { asset: { webPath: '/icon/1108.png' } } });
  expect(arm(icon({ detailItem: '9999999' }))).toBe(null); // 連圖示都沒有
  expect(arm(icon({ detailItem: '501' }, 'button'))).toBe(null);
  expect(arm(icon({ detailItem: '501' }, 'data-no-detail'))).toBe(null);
});
