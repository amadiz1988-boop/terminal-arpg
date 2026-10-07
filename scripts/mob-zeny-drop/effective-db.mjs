// Offline reconstruction of the rAthena item_db / mob_db load semantics that
// matter for monster normal drops. Every rule here mirrors a specific native
// code path (see docs/economy/mob-zeny-drop-tool.md for the source pointers).
// Anything the reconstruction cannot reproduce exactly is recorded as a
// problem so the rules engine retains the affected drops.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { parseYamlSubset, get, YamlSubsetError } from './rathena-yaml.mjs';

export const MAX_ZENY = 2147483647; // mmo.hpp MAX_ZENY = INT_MAX
export const MAX_MOB_DROP = 10; // mob.hpp
export const MAX_MVP_DROP = 3; // mob.hpp
export const ITEM_TYPES = new Set(['Healing', 'Usable', 'Etc', 'Armor', 'Weapon', 'Card', 'PetEgg', 'PetArmor', 'Ammo', 'DelayConsume', 'ShadowGear', 'Cash']);
export const MOB_CLASSES = new Set(['Normal', 'Boss', 'Guardian', 'Battlefield', 'Event']);
// script_get_constant() resolves "IT_"/"CLASS_"/"MD_"/"RC2_" names with strcasecmp.
const canonical = (set) => { const m = new Map([...set].map((x) => [x.toLowerCase(), x])); return (v) => (v === undefined ? undefined : m.get(v.toLowerCase())); };
const canonItemType = canonical(ITEM_TYPES);
const canonMobClass = canonical(MOB_CLASSES);
const findCI = (mapNode, name) => {
  const hits = [...mapNode.entries.entries()].filter(([k]) => k.toLowerCase() === name.toLowerCase());
  const dup = hits.length > 1 || mapNode.duplicates.some((d) => d.key.toLowerCase() === name.toLowerCase());
  return { node: hits[0]?.[1], dup };
};
const SUPPORTED_VERSIONS = { ITEM_DB: [3], MOB_DB: [5], MOB_ITEM_RATIO_DB: [1] };

export class DbBlocked extends Error {
  constructor(code, detail) { super(code + (detail ? ': ' + detail : '')); this.code = code; this.detail = detail; }
}

export const sha256 = (buf) => crypto.createHash('sha256').update(buf).digest('hex');

const scalar = (node) => (node && node.kind === 'scalar' && node.value !== null ? node.value : undefined);
function asUInt(node, max) {
  const v = scalar(node);
  if (v === undefined || !/^\+?[0-9]+$/.test(v)) return { ok: false };
  const n = Number(v.replace(/^\+/, ''));
  if (!Number.isSafeInteger(n) || n > max) return { ok: false };
  return { ok: true, value: n };
}
function boolOf(node) {
  const v = scalar(node)?.toLowerCase();
  if (v === 'true') return { ok: true, value: true };
  if (v === 'false') return { ok: true, value: false };
  return { ok: false };
}

export function detectRenewal(root) {
  const p = path.join(root, 'src', 'config', 'renewal.hpp');
  if (!fs.existsSync(p)) throw new DbBlocked('RENEWAL_CONFIG_MISSING', p);
  const text = fs.readFileSync(p, 'utf8');
  return { renewal: /^#define RENEWAL\s*$/m.test(text), path: p, sha256: sha256(fs.readFileSync(p)) };
}

export function createLoader({ root, importDir = null, renewal }) {
  const files = [];
  const resolve = (rel) => {
    const norm = rel.replaceAll('\\', '/');
    if (importDir && norm.startsWith('db/import/')) return { abs: path.join(importDir, norm.slice('db/import/'.length)), overlay: true };
    return { abs: path.join(root, norm), overlay: false };
  };
  function walk(rel, type, onBody, role) {
    const { abs, overlay } = resolve(rel);
    if (!fs.existsSync(abs)) throw new DbBlocked('DB_FILE_MISSING', rel + ' -> ' + abs);
    const buf = fs.readFileSync(abs);
    const text = buf.toString('utf8');
    let doc;
    try { doc = parseYamlSubset(text, rel); } catch (e) {
      if (e instanceof YamlSubsetError) throw new DbBlocked('UNSUPPORTED_YAML', e.message);
      throw e;
    }
    const rec = { rel: rel.replaceAll('\\', '/'), abs, role, overlay, sha256: sha256(buf), bytes: buf.length, text, lines: doc.lines };
    files.push(rec);
    const header = get(doc.root, 'Header');
    const htype = scalar(get(header, 'Type'));
    const hver = asUInt(get(header, 'Version'), 65535);
    if (htype !== type) throw new DbBlocked('DB_HEADER_TYPE_MISMATCH', rel + ' ' + htype);
    if (!hver.ok || !SUPPORTED_VERSIONS[type].includes(hver.value)) throw new DbBlocked('DB_VERSION_UNSUPPORTED', rel + ' ' + scalar(get(header, 'Version')));
    for (const key of doc.root.entries.keys()) if (!['Header', 'Body', 'Footer'].includes(key)) throw new DbBlocked('DB_UNKNOWN_ROOT_KEY', rel + ' ' + key);
    if (doc.root.duplicates.length) throw new DbBlocked('DB_DUPLICATE_ROOT_KEY', rel);
    const body = get(doc.root, 'Body');
    if (body && body.kind !== 'null') {
      if (body.kind !== 'seq') throw new DbBlocked('DB_BODY_NOT_SEQUENCE', rel);
      body.items.forEach((node, i) => {
        if (node.kind !== 'map') throw new DbBlocked('DB_BODY_ENTRY_NOT_MAP', rel + ':' + node.line);
        onBody(node, rec, i);
      });
    }
    const imports = get(get(doc.root, 'Footer'), 'Imports');
    if (imports && imports.kind === 'seq') {
      for (const imp of imports.items) {
        const p = scalar(get(imp, 'Path'));
        const mode = scalar(get(imp, 'Mode'));
        if (!p) throw new DbBlocked('DB_IMPORT_PATH_MISSING', rel);
        if (mode !== undefined && mode !== 'Renewal' && mode !== 'Prerenewal') throw new DbBlocked('DB_IMPORT_MODE_UNKNOWN', rel + ' ' + mode);
        if (mode === 'Prerenewal' && renewal) continue;
        if (mode === 'Renewal' && !renewal) continue;
        walk(p, type, onBody, role);
      }
    }
  }
  return { walk, files };
}

const ITEM_RELEVANT_KEYS = new Set(['Id', 'AegisName', 'Name', 'Type', 'Buy', 'Sell', 'Trade']);

function loadItems(loader) {
  const items = new Map();
  const byAegis = new Map();
  const issues = [];
  loader.walk('db/item_db.yml', 'ITEM_DB', (node, file) => {
    const where = { file: file.rel, line: node.line };
    const idr = asUInt(get(node, 'Id'), 0xffffffff);
    if (!idr.ok) { issues.push({ code: 'ITEM_ENTRY_INVALID_ID', ...where }); return; }
    let it = items.get(idr.value);
    const exists = !!it;
    if (!exists) {
      if (!get(node, 'AegisName') || !get(node, 'Name')) { issues.push({ code: 'ITEM_ENTRY_MISSING_NAME', id: idr.value, ...where }); return; }
      it = { id: idr.value, aegis: null, type: 'Etc', buy: 0, sell: 0, hasBuy: false, hasSell: false, noSell: false, override: 100, sources: [], problems: [] };
    }
    const prob = (code, detail) => it.problems.push({ code, detail, ...where });
    for (const d of node.duplicates) if (ITEM_RELEVANT_KEYS.has(d.key)) prob('DUPLICATE_KEY', d.key);
    const aegisNode = get(node, 'AegisName');
    if (aegisNode) {
      const name = scalar(aegisNode);
      if (name === undefined) { prob('AEGIS_INVALID'); }
      else {
        const other = byAegis.get(name.toLowerCase());
        if (other && other.id !== it.id) { issues.push({ code: 'ITEM_DUPLICATE_AEGIS_SKIPPED', id: it.id, aegis: name, ...where }); return; }
        if (exists && it.aegis) byAegis.delete(it.aegis.toLowerCase());
        it.aegis = name; byAegis.set(name.toLowerCase(), it);
      }
    }
    it.sources.push(where);
    const typeNode = get(node, 'Type');
    if (typeNode) {
      const t = canonItemType(scalar(typeNode));
      if (t) it.type = t; else { it.type = 'Etc'; prob('ITEM_TYPE_UNKNOWN', scalar(typeNode)); }
    }
    let hasBuy = false, hasSell = false;
    const buyNode = get(node, 'Buy');
    if (buyNode) { const r = asUInt(buyNode, 0xffffffff); if (!r.ok) prob('BUY_INVALID', scalar(buyNode)); else { it.buy = Math.min(r.value, MAX_ZENY); hasBuy = true; } }
    const sellNode = get(node, 'Sell');
    if (sellNode) { const r = asUInt(sellNode, 0xffffffff); if (!r.ok) prob('SELL_INVALID', scalar(sellNode)); else { it.sell = Math.min(r.value, MAX_ZENY); hasSell = true; } }
    // itemdb.cpp: hasPriceValue is overwritten on every parse of the entry.
    it.hasBuy = hasBuy; it.hasSell = hasSell;
    const trade = get(node, 'Trade');
    if (trade && trade.kind === 'map') {
      for (const d of trade.duplicates) if (d.key === 'NoSell' || d.key === 'Override') prob('DUPLICATE_KEY', 'Trade.' + d.key);
      const ov = get(trade, 'Override');
      if (ov) { const r = asUInt(ov, 65535); if (!r.ok) prob('TRADE_OVERRIDE_INVALID'); else it.override = Math.min(r.value, 100); }
      else if (!exists) it.override = 100;
      const ns = get(trade, 'NoSell');
      if (ns) { const r = boolOf(ns); if (!r.ok) prob('NOSELL_INVALID', scalar(ns)); else it.noSell = r.value; }
      else if (!exists) it.noSell = false;
    } else if (trade && trade.kind !== 'null') prob('TRADE_NOT_MAP');
    else if (!exists) { it.override = 100; it.noSell = false; }
    if (!exists) items.set(it.id, it);
  }, 'item_db');
  // ItemDatabase::loadingFinished
  for (const it of items.values()) {
    it.effectiveType = it.type === 'DelayConsume' ? 'Usable' : it.type;
    let derivation;
    if (!it.hasBuy && it.hasSell) { it.buy = it.sell * 2; derivation = 'EXPLICIT_SELL'; }
    else if (it.hasBuy && !it.hasSell) { it.sell = Math.floor(it.buy / 2); derivation = 'BUY_DIV_2'; }
    else if (it.hasBuy && it.hasSell) derivation = 'EXPLICIT_SELL';
    else derivation = 'NO_PRICE_FIELD_IN_LAST_PARSE';
    it.antiExploit = false;
    if (it.buy / 124 < it.sell / 75) { it.sell = 1; it.antiExploit = true; }
    it.priceDerivation = derivation;
  }
  return { items, byAegis, issues };
}

const MOB_RELEVANT_KEYS = new Set(['Id', 'AegisName', 'Name', 'Class', 'Ai', 'Modes', 'RaceGroups', 'Drops', 'MvpDrops']);

function parseDropList(listNode, max, slots, mob, file, listName, entries, prob) {
  if (listNode.kind === 'null') return true;
  if (listNode.kind !== 'seq') { prob('DROP_LIST_NOT_SEQUENCE', listName); return false; }
  for (let p = 0; p < listNode.items.length; p++) {
    const node = listNode.items[p];
    const e = { mobId: mob.id, list: listName, position: p, file: file.rel, line: node.line, status: 'PENDING' };
    entries.push(e);
    if (node.kind !== 'map') { e.status = 'INVALID'; prob('DROP_ENTRY_NOT_MAP', listName + '#' + p); return false; }
    e.keyLines = Object.fromEntries([...node.entries].map(([k, v]) => [k, v.line]));
    for (const d of node.duplicates) { e.status = 'INVALID'; prob('DUPLICATE_KEY', listName + '#' + p + '.' + d.key); }
    for (const k of node.entries.keys()) if (!['Item', 'Rate', 'StealProtected', 'RandomOptionGroup', 'Index'].includes(k)) { e.status = 'INVALID'; prob('DROP_UNKNOWN_FIELD', listName + '#' + p + '.' + k); }
    let slot;
    const idxNode = get(node, 'Index');
    if (idxNode) {
      const r = asUInt(idxNode, 65535);
      if (!r.ok) { e.status = 'INVALID'; prob('DROP_INDEX_INVALID', listName + '#' + p); return false; }
      e.indexField = r.value;
      if (r.value >= max) { e.status = 'SKIPPED_INDEX_OUT_OF_RANGE'; continue; }
      if (r.value > slots.length) { e.status = 'SKIPPED_INDEX_GAP'; continue; }
      slot = r.value;
    } else {
      if (slots.length >= max) { e.status = 'SKIPPED_MAX_DROPS'; continue; }
      slot = slots.length;
    }
    const itemNode = get(node, 'Item');
    const itemName = scalar(itemNode);
    if (itemName === undefined) { e.status = 'INVALID'; prob('DROP_ITEM_MISSING', listName + '#' + p); return false; }
    e.itemAegis = itemName;
    e.itemLine = itemNode.line;
    const item = mob.lookup(itemName);
    if (!item) { e.status = 'SKIPPED_UNKNOWN_ITEM'; continue; }
    e.itemId = item.id;
    const rateNode = get(node, 'Rate');
    const rv = scalar(rateNode);
    if (rv === undefined || !/^[0-9]+$/.test(rv) || Number(rv) > 10000) { e.status = 'INVALID'; prob('DROP_RATE_INVALID', listName + '#' + p + ' ' + rv); return false; }
    e.rate = Number(rv);
    e.rateRaw = rv;
    e.rateLine = rateNode.line; e.rateCol = rateNode.col; e.rateEnd = rateNode.end;
    const st = get(node, 'StealProtected');
    if (st) { const r = boolOf(st); if (!r.ok) { e.status = 'INVALID'; prob('DROP_STEAL_INVALID', listName + '#' + p); return false; } e.stealProtected = r.value; }
    else e.stealProtected = false;
    const rog = scalar(get(node, 'RandomOptionGroup'));
    if (rog !== undefined) e.randomOptionGroup = rog;
    if (slot < slots.length) { slots[slot].status = 'SHADOWED_BY_INDEX'; slots[slot].shadowedBy = p; slots[slot] = e; }
    else slots.push(e);
    e.slot = slot;
    e.status = 'EFFECTIVE';
  }
  return true;
}

function loadMobs(loader, itemsDb) {
  const mobs = new Map();
  const entries = [];
  const issues = [];
  const lookup = (name) => itemsDb.byAegis.get(name.toLowerCase());
  loader.walk('db/mob_db.yml', 'MOB_DB', (node, file) => {
    const where = { file: file.rel, line: node.line };
    const idr = asUInt(get(node, 'Id'), 0xffffffff);
    if (!idr.ok) { issues.push({ code: 'MOB_ENTRY_INVALID_ID', ...where }); return; }
    let mob = mobs.get(idr.value);
    const exists = !!mob;
    if (!exists) {
      if (!get(node, 'AegisName') || !get(node, 'Name')) { issues.push({ code: 'MOB_ENTRY_MISSING_NAME', id: idr.value, ...where }); return; }
      mob = { id: idr.value, aegis: null, name: null, class: 'Normal', mvp: false, fixedItemDrop: false, treasure: false, slots: [], mvpSlots: [], sources: [], problems: [], lookup };
    }
    const prob = (code, detail) => mob.problems.push({ code, detail, ...where });
    mob.sources.push(where);
    for (const d of node.duplicates) if (MOB_RELEVANT_KEYS.has(d.key)) prob('DUPLICATE_KEY', d.key);
    const a = scalar(get(node, 'AegisName')); if (a !== undefined) mob.aegis = a;
    const nm = scalar(get(node, 'Name')); if (nm !== undefined) mob.name = nm;
    if (get(node, 'Ai')) { mob.mvp = false; mob.fixedItemDrop = false; } // Ai replaces status.mode; AI constants carry neither MD_MVP nor MD_FIXEDITEMDROP
    const cls = get(node, 'Class');
    if (cls) { const c = canonMobClass(scalar(cls)); if (c) mob.class = c; else { mob.class = 'Normal'; prob('MOB_CLASS_UNKNOWN', scalar(cls)); } }
    const rg = get(node, 'RaceGroups');
    if (rg && rg.kind === 'map') {
      const { node: t, dup } = findCI(rg, 'Treasure');
      if (dup) prob('DUPLICATE_KEY', 'RaceGroups.Treasure');
      if (t) { const r = boolOf(t); if (!r.ok) prob('RACEGROUP_INVALID', 'Treasure'); else mob.treasure = r.value; }
    }
    const modes = get(node, 'Modes');
    if (modes && modes.kind === 'map') {
      for (const [k, key] of [['Mvp', 'mvp'], ['FixedItemDrop', 'fixedItemDrop']]) {
        const { node: v, dup } = findCI(modes, k);
        if (dup) prob('DUPLICATE_KEY', 'Modes.' + k);
        if (v) { const r = boolOf(v); if (!r.ok) prob('MODE_INVALID', k); else mob[key] = r.value; }
      }
    }
    const mvpDrops = get(node, 'MvpDrops');
    const mvpEntries = [];
    if (mvpDrops && !parseDropList(mvpDrops, MAX_MVP_DROP, mob.mvpSlots, mob, file, 'MvpDrops', mvpEntries, prob)) prob('MOB_ENTRY_REJECTED_BY_NATIVE', 'MvpDrops');
    const drops = get(node, 'Drops');
    if (drops) {
      if (file.overlay || file.rel.startsWith('db/import/')) {
        // Current card-economy imports only replace an existing card at the same
        // native Index. Cards are retained by the conversion policy. Keep all
        // other overlays blocked; no new convertible row or identity is admitted.
        const sameCards = drops.kind === 'seq' && drops.items.every((row) => {
          if (row.kind !== 'map' || row.duplicates.length) return false;
          const index = asUInt(get(row, 'Index'), MAX_MOB_DROP - 1);
          const item = lookup(scalar(get(row, 'Item')) ?? '');
          return index.ok && item?.effectiveType === 'Card'
            && mob.slots[index.value]?.itemId === item.id
            && [...row.entries.keys()].every((k) => ['Index', 'Item', 'Rate', 'StealProtected'].includes(k));
        });
        if (!sameCards) prob('IMPORT_OVERLAY_DROPS_UNSUPPORTED_V1', file.rel);
      }
      if (!parseDropList(drops, MAX_MOB_DROP, mob.slots, mob, file, 'Drops', entries, prob)) prob('MOB_ENTRY_REJECTED_BY_NATIVE', 'Drops');
    }
    if (!exists) mobs.set(mob.id, mob);
  }, 'mob_db');
  for (const m of mobs.values()) {
    if (m.class === 'Event') m.fixedItemDrop = true; // MobDatabase::loadingFinished CLASS_EVENT
    delete m.lookup;
  }
  return { mobs, entries, issues };
}

function loadItemRatios(loader) {
  const ratios = new Map();
  loader.walk('db/mob_item_ratio.yml', 'MOB_ITEM_RATIO_DB', (node, file) => {
    const item = scalar(get(node, 'Item'));
    const ratio = asUInt(get(node, 'Ratio'), 0xffffffff);
    if (item === undefined || !ratio.ok) throw new DbBlocked('MOB_ITEM_RATIO_UNSUPPORTED_ENTRY', file.rel + ':' + node.line);
    const list = get(node, 'List');
    const mobsOn = [];
    if (list && list.kind === 'map') for (const [k, v] of list.entries) if (scalar(v) === 'true') mobsOn.push(k);
    ratios.set(item.toLowerCase(), { item, ratio: ratio.value, mobs: mobsOn, file: file.rel, line: node.line });
  }, 'mob_item_ratio');
  return ratios;
}

export function loadEffectiveDb({ root, importDir = null }) {
  const renewalInfo = detectRenewal(root);
  const loader = createLoader({ root, importDir, renewal: renewalInfo.renewal });
  const itemsDb = loadItems(loader);
  const mobDb = loadMobs(loader, itemsDb);
  const ratios = loadItemRatios(loader);
  return { renewal: renewalInfo, files: loader.files, items: itemsDb.items, itemsByAegis: itemsDb.byAegis, itemIssues: itemsDb.issues, mobs: mobDb.mobs, dropEntries: mobDb.entries, mobIssues: mobDb.issues, ratios };
}
