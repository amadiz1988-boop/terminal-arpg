/**
 * RO Item Detail (RoItemDetail) targeted gate.
 *
 * Verifies that the shared inventory/equipment detail renderer presents the
 * original RO description art family (collection/) ahead of the inventory icon
 * family (item/), keeps the two families distinct, keeps card illustration
 * behavior intact, and never invents item facts.
 *
 * Usage: node scripts/test-ro-item-detail.mjs
 * Exit 0 = PASS, Exit 1 = FAIL
 */

import { readFileSync, existsSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';

const __dirname = dirname(fileURLToPath(import.meta.url));
const root = resolve(__dirname, '..');
const dashboard = join(root, 'ops', 'ro-stack', 'dashboard');
const publicRo = join(root, 'public', 'ro');

const failures = [];
const checks = [];
function check(name, condition, detail = '') {
  checks.push({ name, pass: Boolean(condition), detail });
  if (!condition) failures.push(`${name}${detail ? ` — ${detail}` : ''}`);
}
const read = (path) => readFileSync(path, 'utf8');
const sha256 = (path) => createHash('sha256').update(readFileSync(path)).digest('hex');
const webFile = (webPath) => join(publicRo, String(webPath).replace(/^\/ro\//, ''));

// ─── 1. Shared renderer shape ────────────────────────────────────────────────
const kit = read(join(dashboard, 'ro-ui-kit.js'));
check('RoItemDetail component defined', /RoItemDetail\s*=\s*Object\.freeze/.test(kit));
check('buildModel exported', /buildModel:\s*buildItemDetailModel/.test(kit));
check('render exported', /render:\s*renderItemDetail/.test(kit));
check(
  'dedicated art gated on verified asset role',
  /candidate\.assetRole !== role/.test(kit) && /candidate\.verified !== true/.test(kit),
);
check(
  'collection art preferred ahead of card art',
  kit.indexOf('const collectionArt = dedicatedArtFrom(') >= 0 &&
    kit.indexOf('const collectionArt = dedicatedArtFrom(') <
      kit.indexOf('const cardArt = dedicatedArtFrom('),
);
check(
  'fallback used only when no dedicated art',
  /!dedicatedArt && asset\?\.webPath/.test(kit),
);

const app = read(join(dashboard, 'app.js'));
check('detail data attaches item+resolved once', /__roItemDetail = \{ item, resolved \}/.test(app));
check('preview renders through RoItemDetail', /RoOriginalUiKit\?\.RoItemDetail/.test(app));
check('description art priority shared by dashboard', /function descriptionArtOf\(resolved\)/.test(app));
check(
  'legacy icon upscale removed',
  !/item-icon-preview/.test(app) && !/item-icon-preview/.test(read(join(dashboard, 'styles.css'))),
);

// ─── 2. Panel hierarchy + original frame ─────────────────────────────────────
const html = read(join(dashboard, 'index.html'));
for (const id of [
  'itemDetailArt',
  'cardArtPreviewImage',
  'itemDetailArtBadge',
  'itemDetailName',
  'itemDetailStats',
  'cardArtPreviewDescription',
  'itemDetailRequirements',
  'cardArtPreviewMeta',
]) {
  check(`panel node #${id}`, html.includes(`id="${id}"`));
}
const css = read(join(dashboard, 'styles.css'));
check('frame uses RO Default Skin sysbox 9-slice', [
  'sysbox_lu', 'sysbox_ru', 'sysbox_ld', 'sysbox_rd',
  'sysbox_mu', 'sysbox_md', 'sysbox_lm', 'sysbox_rm',
].every((piece) => css.includes(`skin/default/${piece}.png`)));
check('frame tiles verified sysbox center', css.includes('skin/default/sysbox_bg.png'));
check('fallback icon is bounded (<=48px)', /ro-item-detail-art--fallback[\s\S]{0,160}width:\s*48px/.test(css));
check('dedicated art preserves art ratio, not icon', /ro-item-detail-art--dedicated/.test(css) && /max-height:\s*min\(300px, 44dvh\)/.test(css));

const frameDir = join(publicRo, 'client', 'skin', 'default');
for (const piece of ['sysbox_lu', 'sysbox_ru', 'sysbox_ld', 'sysbox_rd', 'sysbox_mu', 'sysbox_md', 'sysbox_lm', 'sysbox_rm', 'sysbox_bg']) {
  check(`frame asset on disk: ${piece}.png`, existsSync(join(frameDir, `${piece}.png`)));
}

const uiIndex = JSON.parse(read(join(root, 'docs', 'ro-ui-asset-index.json')));
check('UI asset index records the frame family', (uiIndex.assets ?? []).length === 9);
check(
  'UI asset index web hashes match disk',
  (uiIndex.assets ?? []).every((asset) =>
    existsSync(webFile(asset.webOutput)) && sha256(webFile(asset.webOutput)) === asset.webOutputSha256,
  ),
);
check(
  'UI asset index source hashes match preserved BMPs',
  (uiIndex.assets ?? []).every((asset) => sha256(join(root, asset.sourcePath)) === asset.sourceSha256),
);

// ─── 3. Original asset families and roles ────────────────────────────────────
const items = JSON.parse(read(join(root, 'docs', 'ro-asset-index', 'items.json'))).entries ?? [];
const equipment = JSON.parse(read(join(root, 'docs', 'ro-asset-index', 'equipment.json'))).entries ?? [];
const all = [...items, ...equipment];
const provenance = JSON.parse(read(join(root, 'docs', 'ro-asset-index', 'item-art-provenance.json')));
const provenanceByItemId = new Map((provenance.items ?? []).map((entry) => [Number(entry.itemId), entry]));

const familyOf = (sourcePath) => {
  const value = String(sourcePath ?? '');
  if (value.includes('/cardbmp/')) return 'cardbmp';
  if (value.includes('/collection/')) return 'collection';
  if (value.includes('/item/')) return 'item';
  return 'other';
};
const roled = (asset) => asset?.assetRole ?? null;
const roleOf = (entry) => roled(entry.icon) ?? roled(entry.collectionArt) ?? roled(entry.cardArt) ?? 'missing';

check('every indexed item has a numeric itemId key', all.every((entry) => Number.isInteger(entry.itemId)));
check(
  'every indexed item has at least one verified client asset',
  all.every((entry) => entry.icon?.webPath || entry.collectionArt?.webPath || entry.cardArt?.webPath),
);
check(
  'asset roles limited to item-icon | collection-art | card-art',
  all.every((entry) => ['item-icon', 'collection-art', 'card-art'].includes(roleOf(entry))),
);

const withIcon = all.filter((entry) => entry.icon);
const collectionEntries = all.filter((entry) => entry.collectionArt);
const cardEntries = all.filter((entry) => entry.cardArt);
const dedicated = [...collectionEntries, ...cardEntries];
const iconOnly = all.filter((entry) => entry.icon && !entry.collectionArt && !entry.cardArt);

check(
  'item/family assets always role item-icon',
  withIcon.filter((entry) => familyOf(entry.icon.sourcePath) === 'item').every((entry) => roled(entry.icon) === 'item-icon'),
);
check(
  'collection/family assets always role collection-art',
  collectionEntries.every((entry) => roled(entry.collectionArt) === 'collection-art' && familyOf(entry.collectionArt.sourcePath) === 'collection'),
);
check(
  'cardbmp/family assets always role card-art',
  cardEntries.every((entry) => roled(entry.cardArt) === 'card-art' && familyOf(entry.cardArt.sourcePath) === 'cardbmp'),
);
check(
  'no icon slot is overloaded with collection art',
  all.every((entry) => familyOf(entry.icon?.sourcePath) !== 'collection'),
);
check('dedicated card art only exists for cards', cardEntries.every((entry) => entry.category === 'card'));
check(
  'collection art is only indexed for non-card items',
  collectionEntries.every((entry) => entry.category !== 'card'),
);
check(
  'card illustration is 300x400 and cardbmp sourced',
  cardEntries.every((entry) => entry.cardArt.sourceWidth === 300 && entry.cardArt.sourceHeight === 400),
);
check(
  'collection art is larger than the inventory icon',
  collectionEntries.every((entry) => Number(entry.collectionArt.sourceHeight) > 32 || Number(entry.collectionArt.sourceWidth) > 32),
  [...new Set(collectionEntries.map((entry) => `${entry.collectionArt.sourceWidth}x${entry.collectionArt.sourceHeight}`))].slice(0, 6).join(','),
);

// Every indexed asset must exist on disk with a matching provenance hash.
const assetProblems = [];
for (const entry of all) {
  for (const [role, asset] of [['icon', entry.icon], ['collectionArt', entry.collectionArt], ['cardArt', entry.cardArt]]) {
    if (!asset) continue;
    if (!asset.webPath || !existsSync(webFile(asset.webPath))) {
      assetProblems.push(`${entry.itemId}:${role}:missing-file`);
      continue;
    }
    if (asset.webSha256 && sha256(webFile(asset.webPath)) !== asset.webSha256) assetProblems.push(`${entry.itemId}:${role}:hash`);
    if (!asset.sourceSha256 || asset.sourceSha256.length !== 64) assetProblems.push(`${entry.itemId}:${role}:source-hash`);
  }
}
check('all indexed web assets exist and hashes verify', assetProblems.length === 0, assetProblems.slice(0, 3).join(','));

// item/ and collection/ must be distinct original files sharing ResourceName.
const separation = [];
for (const entry of collectionEntries) {
  if (!entry.icon) continue;
  if (entry.icon.sourcePath === entry.collectionArt.sourcePath) separation.push(`${entry.itemId}:same-source`);
  if (entry.icon.sourceSha256 === entry.collectionArt.sourceSha256) separation.push(`${entry.itemId}:same-source-hash`);
  if (entry.icon.webPath === entry.collectionArt.webPath) separation.push(`${entry.itemId}:same-web`);
  if (entry.icon.webSha256 && entry.icon.webSha256 === entry.collectionArt.webSha256) separation.push(`${entry.itemId}:same-web-hash`);
}
check('inventory icon != collection art for every item that has both', separation.length === 0, separation.slice(0, 3).join(','));

// ResourceName mapping authority: both families share one identifiedResourceName.
const mappingProblems = [];
for (const entry of collectionEntries) {
  const record = provenanceByItemId.get(Number(entry.itemId));
  if (!record) { mappingProblems.push(`${entry.itemId}:no-provenance`); continue; }
  const resource = record.resourceName;
  const collectionBase = String(entry.collectionArt.sourcePath).split(/[\\/]/).at(-1);
  if (collectionBase !== resource) mappingProblems.push(`${entry.itemId}:collection-name`);
  if (entry.icon) {
    const iconBase = String(entry.icon.sourcePath).split(/[\\/]/).at(-1);
    if (iconBase !== resource) mappingProblems.push(`${entry.itemId}:icon-name`);
  }
  if (entry.collectionArt.sourceSha256 !== record.collection?.sourceSha256) mappingProblems.push(`${entry.itemId}:provenance-hash`);
}
check(
  'item/ and collection/ share the authoritative identifiedResourceName',
  mappingProblems.length === 0,
  mappingProblems.slice(0, 3).join(','),
);

const COLLECTION_ART_COUNT = collectionEntries.length;
const CARD_ART_COUNT = cardEntries.length;
const DEDICATED_ART_COUNT = dedicated.length;
const FALLBACK_COUNT = iconOnly.length;

// ─── 4. Pure renderer decision logic (no browser) ────────────────────────────
function makeClassList() {
  const classes = new Set();
  return {
    add: (...names) => names.forEach((name) => classes.add(name)),
    remove: (...names) => names.forEach((name) => classes.delete(name)),
    toggle(name, on) {
      const next = on === undefined ? !classes.has(name) : Boolean(on);
      if (next) classes.add(name);
      else classes.delete(name);
      return next;
    },
    contains: (name) => classes.has(name),
  };
}
function makeNode(tag = 'div') {
  const attributes = {};
  return {
    tagName: tag,
    textContent: '',
    alt: '',
    hidden: false,
    width: 0,
    height: 0,
    classList: makeClassList(),
    dataset: {},
    children: [],
    setAttribute(key, value) { attributes[key] = String(value); },
    getAttribute(key) { return attributes[key]; },
    removeAttribute(key) {
      if (key === 'src') this._src = undefined;
      delete attributes[key];
    },
    set src(value) { this._src = value; },
    get src() { return this._src; },
    append(...nodes) { this.children.push(...nodes); },
    replaceChildren(...nodes) { this.children = nodes; },
  };
}
function loadUiKit() {
  const document = {
    addEventListener() {},
    querySelectorAll() { return []; },
    createElement: (tag) => makeNode(tag),
  };
  const sandbox = { console, setTimeout, clearTimeout };
  sandbox.window = sandbox;
  sandbox.document = document;
  sandbox.matchMedia = () => ({ matches: false });
  vm.createContext(sandbox);
  vm.runInContext(read(join(dashboard, 'ro-ui-kit.js')), sandbox);
  return { kit: sandbox.window.RoOriginalUiKit, document };
}
function makeDetailRoot(document) {
  const nodes = Object.fromEntries(
    ['#cardArtPreviewTitle', '#itemDetailName', '#itemDetailArt', '#cardArtPreviewImage', '#itemDetailArtBadge', '#itemDetailStats', '#cardArtPreviewDescription', '#itemDetailRequirements', '#cardArtPreviewMeta']
      .map((selector) => [selector, makeNode()]),
  );
  return { root: { querySelector: (selector) => nodes[selector] ?? null }, nodes };
}
const { kit: uiKit, document: fakeDocument } = loadUiKit();
const build = uiKit.RoItemDetail.buildModel;
const iconAsset = (over = {}) => ({
  webPath: '/ro/client/items/Sword_.png',
  assetRole: 'item-icon',
  sourceWidth: 32,
  sourceHeight: 32,
  verified: true,
  ...over,
});
const collectionArt = (over = {}) => ({
  webPath: '/ro/client/collection/1102_Sword_.png',
  assetRole: 'collection-art',
  sourceWidth: 75,
  sourceHeight: 100,
  verified: true,
  ...over,
});

const sword = build(
  {},
  {
    itemId: 1102,
    name: '長劍',
    category: 'equipment',
    type: 'Weapon',
    attack: 25,
    slots: 4,
    requiredLevel: 1,
    refineable: 'true',
    description: '測試劍',
    equipSlot: 'rightHand',
    asset: iconAsset(),
    collectionArt: collectionArt(),
  },
);
check(
  'COLLECTION WINS: collection art is the description image',
  sword.hasDedicatedArt && sword.artRole === 'collection-art' && sword.dedicatedArt.source.endsWith('1102_Sword_.png') && !sword.fallbackIcon,
);
check('COLLECTION WINS: label + meta name the role', sword.artLabel === '原廠道具說明美術' && sword.metaText.includes('說明美術'));
check('WEAPON: stats only from supplied data', sword.stats.some((s) => s.label === 'ATK' && s.value === '25') && sword.stats.some((s) => s.label === '插槽' && s.value === '4'));

const iconOnlyItem = build(
  { usable: true, description: '恢復 HP' },
  { itemId: 507, name: '紅色藥草', category: 'consumable', type: 'Healing', weight: 2, asset: iconAsset({ webPath: '/ro/client/items/Red_Herb.png', sourceWidth: 24, sourceHeight: 24 }) },
);
check('FALLBACK: bounded icon when no collection art', !iconOnlyItem.hasDedicatedArt && iconOnlyItem.fallbackIcon?.source.endsWith('Red_Herb.png') && iconOnlyItem.artRole === null);
check('FALLBACK: label states no dedicated art', iconOnlyItem.artLabel.includes('無專屬說明美術'));

const card = build(
  {},
  {
    itemId: 4001,
    name: '波利卡片',
    category: 'card',
    type: 'Card',
    description: '測試說明',
    asset: { webPath: '/ro/client/items/Poring_Card.png', assetRole: 'card-art', sourceWidth: 300, sourceHeight: 400, verified: true },
    cardArt: { webPath: '/ro/client/items/Poring_Card.png', assetRole: 'card-art', sourceWidth: 300, sourceHeight: 400, verified: true },
  },
);
check('CARD: dedicated card art shown', card.hasDedicatedArt && card.artRole === 'card-art' && card.dedicatedArt.source.endsWith('Poring_Card.png') && !card.fallbackIcon);
check('CARD: label is card art', card.artLabel === '原廠卡片說明美術');

const unverified = build(
  {},
  {
    itemId: 4002,
    name: '測試卡片',
    category: 'card',
    asset: { webPath: '/ro/client/items/Fabre_Card.png', assetRole: 'card-art', sourceWidth: 300, sourceHeight: 400, verified: false },
  },
);
check('unverified art is not shown as dedicated', !unverified.hasDedicatedArt && Boolean(unverified.fallbackIcon));

const unverifiedCollection = build(
  {},
  { itemId: 1103, name: '測試劍', category: 'equipment', asset: iconAsset(), collectionArt: collectionArt({ verified: false }) },
);
check('unverified collection art falls back to bounded icon', !unverifiedCollection.hasDedicatedArt && Boolean(unverifiedCollection.fallbackIcon));

const empty = build({ itemId: 5, name: '未知' }, { itemId: 5, name: '未知', asset: null });
check('MISSING: no art and explicit not-available description', !empty.dedicatedArt && !empty.fallbackIcon && empty.description === '【資料不足，無法確認】');
check('MISSING: no invented stats', empty.stats.length === 0);
check('MISSING: meta keeps item id key', empty.metaText.includes('5'));

// ─── 5. DOM render + rapid switch (same root, no stale art) ──────────────────
const { root: detailRoot, nodes } = makeDetailRoot(fakeDocument);
uiKit.RoItemDetail.render(detailRoot, sword);
check('RENDER COLLECTION: collection art image', nodes['#cardArtPreviewImage'].src === sword.dedicatedArt.source);
check(
  'RENDER COLLECTION: dedicated state + label',
  nodes['#itemDetailArt'].classList.contains('ro-item-detail-art--dedicated') &&
    nodes['#itemDetailArtBadge'].textContent === '原廠道具說明美術',
);
check('RENDER COLLECTION: title stays 道具說明', nodes['#cardArtPreviewTitle'].textContent === '道具說明');

uiKit.RoItemDetail.render(detailRoot, card);
check('RENDER CARD: card title', nodes['#cardArtPreviewTitle'].textContent === '卡片說明');
check('RENDER CARD: card badge', nodes['#itemDetailArtBadge'].textContent === '原廠卡片說明美術');

uiKit.RoItemDetail.render(detailRoot, iconOnlyItem);
check('RAPID SWITCH: image is the new item, no stale art', nodes['#cardArtPreviewImage'].src.endsWith('Red_Herb.png'));
check(
  'RAPID SWITCH: fallback state replaces dedicated',
  nodes['#itemDetailArt'].classList.contains('ro-item-detail-art--fallback') &&
    !nodes['#itemDetailArt'].classList.contains('ro-item-detail-art--dedicated'),
);
check('RAPID SWITCH: fallback clearly labeled', nodes['#itemDetailArtBadge'].textContent.includes('無專屬說明美術'));
check('RAPID SWITCH: stats replaced, not merged', nodes['#itemDetailStats'].children.length === iconOnlyItem.stats.length);

uiKit.RoItemDetail.render(detailRoot, empty);
check('RENDER MISSING: image cleared', nodes['#cardArtPreviewImage'].src === undefined);
check('RENDER MISSING: missing state', nodes['#itemDetailArt'].classList.contains('ro-item-detail-art--missing'));
check('RENDER MISSING: explicit not-available text', nodes['#cardArtPreviewDescription'].textContent === '【資料不足，無法確認】');

// ─── 6. Resolver contract ────────────────────────────────────────────────────
const resolverSource = read(join(root, 'ops', 'ro-stack', 'ro-asset-resolver.mjs'));
check('resolver returns whole index entry (roles pass through)', /\.\.\.entry, kind,/.test(resolverSource));
check('resolver keeps icon as the slot asset', /kind === 'items' \|\| kind === 'equipment'\) asset = entry\.icon/.test(resolverSource));

// ─── Report ──────────────────────────────────────────────────────────────────
console.log('');
console.log('══════════════════════════════════════════════════════');
console.log('  RO ITEM DETAIL GATE');
console.log('══════════════════════════════════════════════════════');
for (const { name, pass, detail } of checks) {
  console.log(`  ${pass ? '✓' : '✗'} ${name}${detail ? ` (${detail})` : ''}`);
}
console.log('');
console.log(`  DEDICATED_ART_COUNT : ${DEDICATED_ART_COUNT}`);
console.log(`  COLLECTION_ART_COUNT: ${COLLECTION_ART_COUNT}`);
console.log(`  CARD_ART_COUNT      : ${CARD_ART_COUNT}`);
console.log(`  ICON_FALLBACK_COUNT : ${FALLBACK_COUNT}`);
console.log(`  PER_ITEM_ART_ICON_SEPARATION : ${separation.length === 0 ? 'PROVEN' : 'FAILED'}`);
console.log('');
if (failures.length) {
  console.log(`  ✗ RO_ITEM_DETAIL_FAIL (${failures.length})`);
  for (const failure of failures) console.log(`    - ${failure}`);
  console.log('══════════════════════════════════════════════════════');
  process.exitCode = 1;
} else {
  console.log('  ✓ RO_ITEM_DETAIL_PASS');
  console.log('══════════════════════════════════════════════════════');
  process.exitCode = 0;
}
