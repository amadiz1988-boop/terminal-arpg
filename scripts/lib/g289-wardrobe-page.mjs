// G8L-289 時裝圖鑑的瀏覽器測試台：真的 index.html 和模組，假的只有伺服器。回應的形狀和順序照真 Native 錄下來的（fixtures/g289-wardrobe-pushes.json）：
// 指令先回 202，再推 command（帶 receipt），接著推 f.cw 和 f.look。圖示和人物是現畫的占位圖，不放素材。
import fs from 'node:fs';
import path from 'node:path';
import {createRequire} from 'node:module';
import {createFixture} from '../world-tree-browser-fixture.mjs';
import {getRoAssetPublicSnapshot} from '../../ops/ro-stack/ro-asset-resolver.mjs';
import {costumeSlots, costumeIds} from '../../ops/ro-stack/dashboard/wardrobe-slots.generated.mjs';
import {costumeLook} from '../../ops/ro-stack/dashboard/wardrobe-looks.generated.mjs';

const {chromium} = createRequire(import.meta.url)(process.env.PLAYWRIGHT_MODULE || 'playwright');
const read = file => fs.readFileSync(path.resolve(import.meta.dirname, '../..', file), 'utf8');
const LOOK = {job: 0, hair: 3, weapon: 0, shield: 0, headBottom: 0, headTop: 0, headMid: 0, hairColor: 2, clothesColor: 0, robe: 0, sex: 1, body: 0};
// 占位人物：外觀編號換成顏色，看得出換了哪裡。
const DOLL = String.raw`const hue = n => 'hsl(' + (n * 47 % 360) + ' 38% 66%)';
window.dollLooks = [];
export function mountAppearancePaperdoll({stage, canvasSelector}) {
  const c = document.createElement('canvas'); c.className = canvasSelector.slice(1); c.width = 200; c.height = 300; c.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;object-fit:contain'; stage.append(c); const g = c.getContext('2d');
  const box = (x, y, w, h, r, color) => { g.fillStyle = color; g.beginPath(); g.roundRect(x, y, w, h, r); g.fill(); };
  return {status: 'ready', update({look, dir = 0}) {
    window.dollLooks.push({at: performance.now(), stage: stage.className, look: {...look}, dir}); g.clearRect(0, 0, 200, 300); g.save(); if (dir > 4) { g.translate(200, 0); g.scale(-1, 1); }
    if (look.robe) box(46, 120, 108, 130, 30, hue(look.robe)); box(80, 190, 16, 84, 8, '#e9dcd0'); box(104, 190, 16, 84, 8, '#e9dcd0'); box(68, 120, 64, 84, 20, '#b9c0c9'); box(56, 42, 88, 84, 40, '#d6b678'); box(62, 58, 76, 68, 34, '#eee1d5');
    if (dir < 3 || dir > 5) { box(80, 88, 8, 12, 4, '#57525e'); box(112, 88, 8, 12, 4, '#57525e'); }
    if (look.headMid) box(68, 84, 64, 18, 8, hue(look.headMid)); if (look.headBottom) box(84, 108, 34, 12, 6, hue(look.headBottom)); if (look.headTop) box(58, 18, 84, 42, 18, hue(look.headTop)); g.restore(); return Promise.resolve();
  }, destroy() { c.remove(); }};
}
export const appearanceRootUrl = () => null;`;
const svg = id => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 48 48"><rect x="7" y="${10 + id % 7}" width="34" height="${26 - id % 5}" rx="${4 + id % 11}" fill="hsl(${id * 47 % 360} 38% 66%)"/><rect x="12" y="30" width="24" height="7" rx="3" fill="hsl(${id * 47 % 360} 38% 48%)"/></svg>`;
const PAGE = 63, hex = bits => bits.toString(16).padStart(16, '0');
const pagesOf = ids => { const pages = new Map(); for (const id of ids) pages.set(Math.floor(id / PAGE), (pages.get(Math.floor(id / PAGE)) ?? 0n) | 1n << BigInt(id % PAGE)); return pages; };

// 取得先後的寫法照契約自己寫一份：三個字一件，前面的 ~00 是不知道哪一天。
const DIGITS = '0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ!#$()*+-./:;=>?@[]^_{|}', mark = id => DIGITS[Math.floor(id / 7225)] + DIGITS[Math.floor(id / 85) % 85] + DIGITS[id % 85];
export const orderOf = ids => (ids.length ? `~00${ids.map(mark).join('')}` : '');

// 假 Native：規則照契約（docs/contracts/g8l289-wardrobe-commands.md）自己寫一份，不用網頁的程式。
export function fakeWardrobe({owned = [], cabinets = [], stars = [], worn = [], src = 0, forbid = [], off = []} = {}) {
  const w = {owned: new Set(owned), cabinets: new Map(cabinets), stars: new Set(stars), worn: [...worn, ...Array(16 - worn.length).fill(0)], src, show: true, forbid: new Set(forbid), off: [...off]};
  const bag = [];
  const dirty = () => (w.src ? JSON.stringify(w.worn) !== JSON.stringify(w.cabinets.get(w.src)) : w.worn.some(Boolean));
  const put = (slot, id) => { const cells = id ? costumeSlots(id) : [slot]; for (const cell of cells) { const old = w.worn[cell - 1]; if (old) w.worn = w.worn.map(one => (one === old ? 0 : one)); } if (id) for (const cell of cells) w.worn[cell - 1] = id; };
  const changes = before => w.worn.flatMap((id, at) => (id === before[at] ? [] : [[at + 1, id]]));
  const refuse = reasonCode => ({reasonCode});
  const look = () => { const out = {...LOOK}; if (w.show) ['headTop', 'headMid', 'headBottom', 'robe'].forEach((field, at) => { const id = w.worn[at]; if (id) out[field] = w.worn.indexOf(id) < at ? 0 : costumeLook(id); }); return out; };
  return {w, bag, look,
    body: () => ({owned: [...pagesOf(w.owned)].map(([page, bits]) => [page, hex(bits)]), order: orderOf([...w.owned]), worn: [...w.worn], blocked: [], cabinets: [...w.cabinets].map(([n, set]) => [n, [...set]]), src: w.src, dirty: dirty(), stars: [...w.stars], starMax: 99, show: w.show}),
    all: () => ({all: true, w: w.worn.flatMap((id, at) => (id ? [[at + 1, id]] : [])), blocked: [], src: w.src, dirty: dirty(), show: w.show, n: w.owned.size, sn: w.stars.size, ...(w.off.length ? {off: [...w.off]} : {})}),
    run(body) {
      const before = [...w.worn], was = {src: w.src, dirty: dirty()}, flags = () => ({...(was.src === w.src ? {} : {src: w.src}), ...(was.dirty === dirty() ? {} : {dirty: dirty()})}), cells = () => changes(before);
      if (body.action === 'wardrobe_wear') {
        if (body.itemId && !w.owned.has(body.itemId)) return refuse('NOT_UNLOCKED'); if (w.forbid.has(body.itemId)) return refuse('class_restricted');
        put(body.slot, body.itemId); return {receipt: {w: cells(), src: w.src, dirty: dirty()}, cw: {...(cells().length ? {w: cells()} : {}), ...flags()}};
      }
      if (body.action === 'wardrobe_save') { w.cabinets.set(body.cabinet, [...w.worn]); w.src = body.cabinet; return {receipt: {cabinet: body.cabinet, w: [...w.worn], src: w.src, dirty: false}, cw: {...flags(), c: [[body.cabinet, [...w.worn]]]}}; }
      if (body.action === 'wardrobe_apply') {
        const set = w.cabinets.get(body.cabinet); if (!set) return refuse('CABINET_EMPTY'); if (was.dirty && !body.discard) return refuse('WARDROBE_UNSAVED');
        const skipped = []; w.worn = set.map((id, at) => { if (!w.forbid.has(id)) return id; skipped.push([at + 1, id]); return 0; }); w.src = body.cabinet;
        return {receipt: {w: cells(), src: w.src, dirty: dirty(), skipped}, cw: {...(cells().length ? {w: cells()} : {}), ...flags()}};
      }
      if (body.action === 'wardrobe_star') { if (body.star && w.stars.size >= 99) return refuse('WARDROBE_STAR_FULL'); w.stars[body.star ? 'add' : 'delete'](body.itemId); return {receipt: {itemId: body.itemId, star: body.star}, cw: {st: [[body.itemId, Number(body.star)]], sn: w.stars.size}}; }
      if (body.action === 'wardrobe_off_seen') { const some = w.off.length > 0; w.off = []; return {receipt: {off: []}, cw: some ? {off: []} : undefined}; }
      if (body.action === 'costume_display') { w.show = body.show; return {receipt: {show: w.show}, cw: {show: w.show}}; }
      if (body.action === 'costume_register') {
        const row = bag.find(one => one.inventoryIndex === body.inventoryIndex && one.itemId === body.itemId); if (!row) return refuse('item_not_found');
        if (row.fv) return refuse('COSTUME_ITEM_LOCKED'); if (w.owned.has(body.itemId)) return refuse('ALREADY_REGISTERED'); if (row.cardIds?.some(Boolean) && !body.dropEnchant) return refuse('COSTUME_ENCHANTED');
        const had = orderOf([...w.owned]).length; w.owned.add(body.itemId); bag.splice(bag.indexOf(row), 1); const page = Math.floor(body.itemId / PAGE), bits = hex(pagesOf(w.owned).get(page)), listed = w.off.includes(body.itemId); w.off = w.off.filter(id => id !== body.itemId);
        return {receipt: {itemId: body.itemId, page, bits, slot: {inventoryIndex: body.inventoryIndex, amount: 0}}, cw: {n: w.owned.size, u: [[page, bits]], o: [had, orderOf([...w.owned]).slice(had)], ...(listed ? {off: [...w.off]} : {})}};
      }
      return refuse('invalid_payload');
    }};
}

export async function openWardrobePage({late = 0, native = fakeWardrobe(), viewport = {width: 390, height: 844}, delayMs = 25, snapshot = true, transform = (_path, text) => text, scale = 1, storage = {}} = {}) {
  let index = read('ops/ro-stack/dashboard/index.html');
  index = index.replace('</head>', '<link rel="preload" as="fetch" crossorigin href="/ro/client/appearance/root.0123456789abcdef.json"></head>');
  const control = {drop: false, refuse: null, posts: [], reads: [], errors: [], hold: null, delayMs, snapshot};
  const fixture = createFixture({realPage: {index, registry: read('ops/ro-stack/dashboard/world-tree/registry.generated.mjs')}, services: [],
    windows: {WARDROBE: () => (control.snapshot ? {window: {consistent: true, charId: 9, accountId: 3, revision: fixture.state.rev, wardrobe: native.body()}} : null)}});
  Object.assign(fixture.state, {map: 'g8l_hub', look: native.look(), delayMs: 40}); const base = fixture.state.inventory; 
  const sync = () => { fixture.state.look = native.look(); fixture.state.inventory = [...base, ...native.bag];
    fixture.state.push = {inv: {gen: fixture.state.gen, d: fixture.state.inventory.map(({inventoryIndex: i, itemId: id, amount: n, equipMask: eq, cardIds, category = 'etc', fv = 0}) => ({i, id, n, eq, category, fv, ...(cardIds ? {c: cardIds} : {})}))}}; };
  sync(); fixture.server.keepAliveTimeout = 60_000; /* 機器忙時開頁超過預設的 5 秒，route.fetch 會用到剛關掉的連線 */ await new Promise(resolve => { fixture.server.listen(0, '127.0.0.1', resolve); });
  const browser = await chromium.launch(), context = await browser.newContext({viewport, isMobile: viewport.width < 900, hasTouch: viewport.width < 900, deviceScaleFactor: scale}), page = await context.newPage();
  page.setDefaultTimeout(12000);
  page.on('pageerror', error => control.errors.push(error.message));
  page.on('request', request => { const {pathname} = new URL(request.url()); if (pathname.startsWith('/api/') && request.method() === 'GET') control.reads.push(pathname); });
  if (Object.keys(storage).length) await context.addInitScript(rows => { for (const [key, value] of Object.entries(rows)) localStorage.setItem(key, value); }, storage);
  await context.route('**/appearance-paperdoll.mjs', route => route.fulfill({contentType: 'text/javascript', body: DOLL}));
  await context.route('**/api/ro-assets', route => route.fulfill({contentType: 'application/json', body: JSON.stringify(getRoAssetPublicSnapshot())}));
  await context.route(/\/ro\/client\/.*(item|icon).*\.(png|webp|bmp)$/i, route => route.fulfill({contentType: 'image/svg+xml', body: svg(Number(/(\d+)[^/]*$/.exec(route.request().url())?.[1] ?? 1) % 9973)}));
  await context.route(/\/(wardrobe-[a-z.]+|app|service-entry|player-items)\.(m?js|css)$/, async route => { const response = await route.fetch(); if (late && route.request().url().endsWith('/wardrobe-session.mjs')) await new Promise(done => { setTimeout(done, late); }); await route.fulfill({response, body: transform(new URL(route.request().url()).pathname, await response.text())}); });
  await context.route('**/ownership/commands', async route => {
    const body = route.request().postDataJSON();
    if (!/^(wardrobe_|costume_)/.test(body.action)) return route.fallback();
    control.posts.push({at: Date.now(), ...body});
    if (control.refuse) return route.fulfill({status: 403, contentType: 'application/json', body: JSON.stringify({error: control.refuse, admission: 'refused'})});
    await route.fulfill({status: 202, contentType: 'application/json', body: JSON.stringify({command: {commandId: body.commandId, charId: 9, action: body.action, status: 'QUEUED'}})});
    setTimeout(async () => {
      await Promise.resolve(control.hold);
      const {reasonCode = null, receipt = null, cw} = native.run(body), row = {commandId: body.commandId, charId: 9, action: body.action, status: reasonCode ? 'REJECTED' : 'CONFIRMED', reasonCode, receipt, confirmedAt: Date.now(), resultingRevision: fixture.state.rev};
      if (control.drop) return; // 結果沒到
      fixture.publishCommand(row); sync(); if (cw) fixture.pushFields({cw});
    }, control.delayMs);
    return undefined;
  });
  await page.goto(`http://127.0.0.1:${fixture.server.address().port}/`);
  await page.locator('#selectEnter').click(); await page.locator('#game:not(.hidden)').waitFor();
  await page.waitForFunction(() => window.getServiceEntryIdentity?.() === 9);
  for (const until = Date.now() + 15_000; !fixture.viewers.size && Date.now() < until;) await page.waitForTimeout(20); // 頁面連上推送才送第一筆，不然會漏掉
  fixture.pushFields({cw: native.all()});
  const tap = selector => page.evaluate(s => { const node = document.querySelector(s); if (!node) throw Error('NO_NODE ' + s); node.click(); }, selector);
  return {page, context, fixture, native, control, tap,
    // 訂閱後第一筆 f.cw 帶 all：斷線重連後也一樣。
    subscribe: () => fixture.pushFields({cw: native.all()}),
    async open() {
      await tap('#game .tabs > button[data-tab="quests"]'); await tap('.world-tree-portal [data-world-tree-service="wardrobe"]');
      await page.waitForFunction(() => document.querySelector('#wardrobe[data-service-state="READY"] .wear') && !document.querySelector('#wardrobe [inert].service-entry-host'));
    },
    tile: id => page.locator(`#wardrobe .wear-tile[data-item="${id}"]`),
    ids: kind => costumeIds().filter(id => costumeSlots(id).join() === String(kind)),
    async close() { await browser.close(); await new Promise(resolve => { fixture.server.close(resolve); fixture.server.closeAllConnections?.(); }); }};
}
