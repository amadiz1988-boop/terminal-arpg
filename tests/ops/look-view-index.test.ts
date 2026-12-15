// G8L-211 A3: client view index generator (scripts/lib/look-view-index.mjs, scripts/build-look-view-index.mjs) and the committed top-level
// `clientViewIndex` of docs/ro-asset-index/equipment.json. Independent evidence for the committed numbers: G1's
// scripts/data/look-universe-client.json is a separate extraction of the same TW tables (same sha256 per file); the KR-only hats come from
// the KR client's accname (kr.hat 2794 views, tw.hat 2805, union 2809 -> 4 KR-only: 1665 2510 2533 2564).
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import * as lib from '../../scripts/lib/look-view-index.mjs';
import { createLookAssets } from '../../ops/ro-stack/dashboard/ro-look-assets.mjs';
import { getRoAssetPublicSnapshot } from '../../ops/ro-stack/ro-asset-resolver.mjs';

const root = fileURLToPath(new URL('../../', import.meta.url));
const equipmentText = readFileSync(`${root}docs/ro-asset-index/equipment.json`, 'utf8');
const document = JSON.parse(equipmentText);
const clientUniverse = JSON.parse(readFileSync(`${root}scripts/data/look-universe-client.json`, 'utf8'));
const SHA = 'a'.repeat(64);
const sources = { 'tw:datainfo/accname.lub': SHA, 'kr:datainfo/accname.lub': SHA };
const small = () => lib.buildViewIndex({ head: { tw: [1, 2], krOnly: [3] }, robe: { tw: [4], krOnly: [] } }, sources);
const KEY_AT = ',\n  "clientViewIndex": ';

describe('deriveViews: TW first, KR fills gaps', () => {
  it('splits KR views into those TW lacks; sorts and de-duplicates (numeric order)', () => {
    const views = lib.deriveViews({ tw: { hat: [5, 3, 3, 9, 100, 10], robe: [2] }, kr: { hat: [9, 7, 3, 1, 1000], robe: [2, 4] } });
    expect(views).toEqual({ head: { tw: [3, 5, 9, 10, 100], krOnly: [1, 7, 1000] }, robe: { tw: [2], krOnly: [4] } });
  });
  it('refuses ids that are not positive integers and non-array tables', () => {
    for (const bad of [0, -1, 1.5, '7', null, NaN]) {
      expect(() => lib.deriveViews({ tw: { hat: [bad], robe: [1] }, kr: { hat: [1], robe: [1] } })).toThrow(/VIEW_ID_INVALID tw\.hat/);
      expect(() => lib.deriveViews({ tw: { hat: [1], robe: [1] }, kr: { hat: [1], robe: [bad] } })).toThrow(/VIEW_ID_INVALID kr\.robe/);
    }
    expect(() => lib.deriveViews({ tw: { hat: 5, robe: [1] }, kr: { hat: [1], robe: [1] } })).toThrow(/VIEW_LIST_NOT_ARRAY/);
  });
});

describe('spliceIndex keeps every other byte of equipment.json', () => {
  const index = small();
  const next = lib.spliceIndex(equipmentText, index);
  const cut = equipmentText.indexOf(KEY_AT);
  it('is idempotent and replaces rather than appends', () => {
    expect(lib.spliceIndex(next, index)).toBe(next);
    expect(next.split(KEY_AT)).toHaveLength(2);
    const bigger = lib.buildViewIndex({ head: { tw: [1, 2, 8], krOnly: [3] }, robe: { tw: [4], krOnly: [] } }, sources);
    const again = lib.spliceIndex(next, bigger);
    expect(again.split(KEY_AT)).toHaveLength(2);
    expect(JSON.parse(again).clientViewIndex.head.tw).toEqual([1, 2, 8]);
  });
  it('is the last key; the catalog entries and every other byte stay identical', () => {
    const parsed = JSON.parse(next);
    expect(Object.keys(parsed).at(-1)).toBe('clientViewIndex');
    expect(parsed.entries).toEqual(document.entries);
    expect(parsed.researchStatus).toEqual(document.researchStatus);
    expect(parsed.coverage).toEqual(document.coverage);
    const base = cut >= 0 ? equipmentText.slice(0, cut) : equipmentText.slice(0, -2);
    expect(next.startsWith(base)).toBe(true);
    expect(next.endsWith('\n}\n')).toBe(true);
  });
  it('refuses a file whose shape it does not know', () => {
    expect(() => lib.spliceIndex('{"entries": []}', index)).toThrow(/EQUIPMENT_JSON_SHAPE/);
    expect(() => lib.spliceIndex(`${next.slice(0, -3)}${KEY_AT}{}\n}\n`, index)).toThrow(/duplicate view index key/);
  });
});

describe('validateIndex (offline --check)', () => {
  it('accepts a well formed index', () => expect(lib.validateIndex(small())).toEqual([]));
  const broken: [string, (i: ReturnType<typeof small>) => void, RegExp][] = [
    ['wrong schema', (i) => { i.schema = 'x'; }, /schema/],
    ['head dropped', (i) => { delete (i as Record<string, unknown>).head; }, /head missing/],
    ['tw empty', (i) => { i.robe.tw = []; }, /robe\.tw empty/],
    ['unsorted', (i) => { i.head.tw = [2, 1]; }, /head\.tw not sorted/],
    ['duplicate', (i) => { i.head.tw = [1, 1]; }, /head\.tw not sorted/],
    ['zero id', (i) => { i.head.krOnly = [0]; }, /head\.krOnly not sorted/],
    ['krOnly overlaps tw', (i) => { i.head.krOnly = [2]; }, /overlaps/],
    ['no sources', (i) => { i.provenance.sources = {}; }, /provenance sources/],
    ['bad sha', (i) => { i.provenance.sources = { a: 'zz' }; }, /provenance sources/],
  ];
  it.each(broken)('%s is reported', (_name, mutate, pattern) => {
    const index = small();
    mutate(index);
    expect(lib.validateIndex(index).join('; ')).toMatch(pattern);
  });
  it('a missing index is reported', () => expect(lib.validateIndex(undefined).join()).toMatch(/missing/));
});

describe('committed equipment.json view index', () => {
  const index = document.clientViewIndex;
  it('is well formed and passes the CLI offline --check', () => {
    expect(lib.validateIndex(index)).toEqual([]);
    const run = spawnSync(process.execPath, [`${root}scripts/build-look-view-index.mjs`, '--check'], { encoding: 'utf8' });
    expect(run.status, run.stderr).toBe(0);
    expect(spawnSync(process.execPath, [`${root}scripts/build-look-view-index.mjs`], { encoding: 'utf8' }).status).toBe(2);
    expect(spawnSync(process.execPath, [`${root}scripts/build-look-view-index.mjs`, '--write'], { encoding: 'utf8' }).status).toBe(2);
  }, 30_000);
  it('TW views equal the separate G1 extraction of the same client files (same sha256)', () => {
    expect(index.head.tw).toEqual(clientUniverse.hat);
    expect(index.robe.tw).toEqual(clientUniverse.robe);
    const s = index.provenance.sources;
    for (const file of ['accname', 'accessoryid', 'spriterobename', 'spriterobeid']) {
      expect(s[`tw:datainfo/${file}.lub`], file).toBe(clientUniverse.sources[`datainfo/${file}.lub`]);
    }
  });
  it('KR fills exactly the four hat views the TW client lacks', () => {
    expect(index.head.krOnly).toEqual([1665, 2510, 2533, 2564]);
    expect(index.robe.krOnly).toEqual([]);
    expect(index.head.tw).toHaveLength(2805);
    expect(index.robe.tw).toHaveLength(303);
  });
  it('the catalog entries are untouched: no row of the index leaks into entries', () => {
    expect(document.entries).toHaveLength(3182);
    expect(document.entries.every((e: { itemId: unknown }) => Number.isInteger(e.itemId))).toBe(true);
  });
  it('the live loader serves it as its own one-element index, without provenance, and lookAsset reads it', () => {
    const indexes = getRoAssetPublicSnapshot().indexes as Record<string, { head?: { tw: number[] }; provenance?: unknown }[]>;
    expect(indexes.lookViews).toHaveLength(1);
    expect(indexes.lookViews[0].head?.tw).toHaveLength(2805);
    expect(indexes.lookViews[0]).not.toHaveProperty('provenance');
    expect(indexes.equipment).toHaveLength(3182);
    const api = createLookAssets(indexes as never);
    expect(api.lookAsset('headTop', 74)).toMatchObject({ found: true, clientView: 'tw', itemId: null });
    expect(api.lookAsset('headTop', 2510)).toMatchObject({ found: true, clientView: 'kr' });
    expect(api.lookAsset('robe', 2328)).toMatchObject({ found: false, diagnosticCode: 'MISSING_RO_ASSET' });
  });
});

// In-memory mutants of the pure generator (lib source rewritten, imported through a data: URL; nothing is written to the product tree).
describe('generator mutants are all killed', () => {
  const source = readFileSync(`${root}scripts/lib/look-view-index.mjs`, 'utf8');
  type Lib = typeof lib;
  // Same assertions as above, collected instead of thrown so a mutant is "killed" when any of them fails.
  const battery = (m: Lib): string[] => {
    const bad: string[] = [];
    const t = (name: string, fn: () => boolean) => { try { if (!fn()) bad.push(name); } catch { bad.push(`${name} threw`); } };
    const throws = (fn: () => unknown, re: RegExp) => { try { fn(); return false; } catch (e) { return re.test(String(e)); } };
    const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
    t('derive', () => same(m.deriveViews({ tw: { hat: [5, 3, 3, 9, 100, 10], robe: [2] }, kr: { hat: [9, 7, 3, 1, 1000], robe: [2, 4] } }), { head: { tw: [3, 5, 9, 10, 100], krOnly: [1, 7, 1000] }, robe: { tw: [2], krOnly: [4] } }));
    for (const bad2 of [0, -1, 1.5, '7', null]) t(`derive rejects ${String(bad2)}`, () => throws(() => m.deriveViews({ tw: { hat: [bad2], robe: [1] }, kr: { hat: [1], robe: [1] } }), /VIEW_ID_INVALID tw\.hat/));
    t('derive rejects kr', () => throws(() => m.deriveViews({ tw: { hat: [1], robe: [1] }, kr: { hat: [1], robe: [0] } }), /VIEW_ID_INVALID kr\.robe/));
    t('derive rejects non-array', () => throws(() => m.deriveViews({ tw: { hat: 5, robe: [1] }, kr: { hat: [1], robe: [1] } }), /VIEW_LIST_NOT_ARRAY/));
    const index = m.buildViewIndex({ head: { tw: [1, 2], krOnly: [3] }, robe: { tw: [4], krOnly: [] } }, sources);
    t('index shape', () => m.VIEW_INDEX_KEY === 'clientViewIndex' && index.schema === 'client-view-index-v1' && same(index.head, { tw: [1, 2], krOnly: [3] }) && same(index.provenance.sources, sources));
    t('index valid', () => same(m.validateIndex(structuredClone(index)), []));
    t('wrap: 45 ids keep all rows, at most 20 per line', () => {
      const ids = Array.from({ length: 45 }, (_v, i) => i + 1);
      const text = m.formatIndex(m.buildViewIndex({ head: { tw: ids, krOnly: [] }, robe: { tw: [1], krOnly: [] } }, sources));
      const rows = text.split('\n').filter((l: string) => /^\s+\d+(, \d+)*,?$/.test(l)).map((l: string) => l.trim().replace(/,$/, '').split(', '));
      return rows.some((r: string[]) => r.length === 20) && rows.every((r: string[]) => r.length <= 20) && rows.flat().length === 46
        && same(JSON.parse(text).head.tw, ids);
    });
    const next = m.spliceIndex(equipmentText, index);
    t('splice idempotent', () => m.spliceIndex(next, index) === next);
    t('splice parses, last key, one copy', () => Object.keys(JSON.parse(next)).at(-1) === 'clientViewIndex' && next.split(KEY_AT).length === 2);
    t('splice keeps the catalog', () => { const d = JSON.parse(next); return same(d.entries, document.entries) && same(d.coverage, document.coverage); });
    t('splice replaces', () => { const again = m.spliceIndex(next, m.buildViewIndex({ head: { tw: [1, 2, 8], krOnly: [3] }, robe: { tw: [4], krOnly: [] } }, sources)); return again.split(KEY_AT).length === 2 && JSON.parse(again).clientViewIndex.head.tw.length === 3; });
    t('splice shape', () => throws(() => m.spliceIndex('{"entries": []}', index), /EQUIPMENT_JSON_SHAPE/));
    t('splice duplicate', () => throws(() => m.spliceIndex(`${next.slice(0, -3)}${KEY_AT}{}\n}\n`, index), /duplicate view index key/));
    type Probe = { schema?: unknown; head: { tw: unknown; krOnly: unknown }; robe: { tw: unknown }; provenance: { sources: unknown } };
    const probe = (mutate: (i: Probe) => void) => { const i = structuredClone(index) as unknown as Probe; mutate(i); return m.validateIndex(i as Parameters<Lib['validateIndex']>[0]).length > 0; };
    t('validate undefined', () => m.validateIndex(undefined).length > 0);
    t('validate schema', () => probe((i) => { i.schema = 'x'; }));
    t('validate head missing', () => probe((i) => { delete (i as Partial<Probe>).head; }));
    t('validate robe missing', () => probe((i) => { delete (i as Partial<Probe>).robe; }));
    t('validate tw empty', () => probe((i) => { i.robe.tw = []; }));
    t('validate tw not array', () => probe((i) => { i.robe.tw = 'ab'; }));
    t('validate unsorted', () => probe((i) => { i.head.tw = [2, 1]; }));
    t('validate duplicate', () => probe((i) => { i.head.tw = [1, 1]; }));
    t('validate zero', () => probe((i) => { i.head.krOnly = [0]; }));
    t('validate fraction', () => probe((i) => { i.head.krOnly = [1.5]; }));
    t('validate unsorted krOnly', () => probe((i) => { i.head.krOnly = [4, 3]; }));
    t('validate overlap', () => probe((i) => { i.head.krOnly = [2]; }));
    t('validate sources empty', () => probe((i) => { i.provenance.sources = {}; }));
    t('validate sources sha', () => probe((i) => { i.provenance.sources = { a: 'zz' }; }));
    t('validate sources absent', () => probe((i) => { delete (i as Partial<Probe>).provenance; }));
    t('validate krOnly may be empty', () => m.validateIndex(m.buildViewIndex({ head: { tw: [1], krOnly: [] }, robe: { tw: [1], krOnly: [] } }, sources)).length === 0);
    return bad;
  };
  const run = (m: Lib): string[] => { try { return battery(m); } catch (e) { return [`battery threw ${String(e).slice(0, 60)}`]; } };
  const mutants: [string, string, string][] = [
    ['key renamed', "export const VIEW_INDEX_KEY = 'clientViewIndex';", "export const VIEW_INDEX_KEY = 'clientViewIndex2';"],
    ['schema renamed', "export const VIEW_INDEX_SCHEMA = 'client-view-index-v1';", "export const VIEW_INDEX_SCHEMA = 'client-view-index-v2';"],
    ['positive check -> non-negative', 'v <= 0) throw', 'v < 0) throw'],
    ['integer check dropped', '!Number.isInteger(v) || v <= 0) throw', 'v <= 0) throw'],
    ['dedupe dropped', 'return [...new Set(list)].sort((a, b) => a - b);', 'return [...list].sort((a, b) => a - b);'],
    ['sort dropped', 'return [...new Set(list)].sort((a, b) => a - b);', 'return [...new Set(list)];'],
    ['numeric sort -> text sort', 'return [...new Set(list)].sort((a, b) => a - b);', 'return [...new Set(list)].sort();'],
    ['krOnly keeps tw views', '.filter((v) => !twSet.has(v))', ''],
    ['krOnly inverted', '.filter((v) => !twSet.has(v))', '.filter((v) => twSet.has(v))'],
    ['tw list read from kr', 'ints(tw[name], `tw.${name}`), twSet', 'ints(kr[name], `tw.${name}`), twSet'],
    ['hat/robe swapped', "head: split('hat'), robe: split('robe')", "head: split('robe'), robe: split('hat')"],
    ['non-array accepted', 'if (!Array.isArray(list)) throw Error(`VIEW_LIST_NOT_ARRAY ${where}`);', ''],
    ['sources dropped from provenance', "fills gaps', sources }", "fills gaps', sources: {} }"],
    ['views not spread into the index', '    ...views,\n', ''],
    ['chunk size 20 -> 21', 'i += 20', 'i += 21'],
    ['integer wrap loses rows', 'value.slice(i, i + 20)', 'value.slice(i, i + 19)'],
    ['key marker changed', 'const KEY_START = `,\\n  ${JSON.stringify(VIEW_INDEX_KEY)}: `;', 'const KEY_START = `,\\n  ${JSON.stringify(VIEW_INDEX_KEY)}X: `;'],
    ['replace appends instead', 'text.slice(0, start >= 0 ? start : text.length - FILE_END.length)', 'text.slice(0, text.length - FILE_END.length)'],
    ['file end dropped', "${formatIndex(index)}${FILE_END}`;", '${formatIndex(index)}`;'],
    ['shape check dropped', "if (!text.endsWith(FILE_END)) throw Error('EQUIPMENT_JSON_SHAPE: file does not end with the root object');", ''],
    ['duplicate check dropped', 'if (start >= 0 && text.indexOf(KEY_START, start + 1) >= 0) throw', 'if (false) throw'],
    ['validate: missing index unchecked', "if (!index) return ['view index missing'];", ''],
    ['validate: schema unchecked', 'if (index.schema !== VIEW_INDEX_SCHEMA) problems.push', 'if (false) problems.push'],
    ['validate: missing group unchecked', 'if (!group) { problems.push(`${part} missing`); continue; }', 'if (!group) continue;'],
    ['validate: order unchecked', '|| (i && v <= list[i - 1])', ''],
    ['validate: duplicate allowed', '(i && v <= list[i - 1])', '(i && v < list[i - 1])'],
    ['validate: positivity unchecked', '|| v <= 0 || (i', '|| (i'],
    ['validate: integer unchecked', '!Number.isInteger(v) || v <= 0 || (i', 'v <= 0 || (i'],
    ['validate: array unchecked', '!Array.isArray(list) || !list.length && side', 'false || !list.length && side'],
    ['validate: empty tw allowed', "!list.length && side === 'tw'", 'false'],
    ['validate: empty krOnly rejected', "!list.length && side === 'tw'", '!list.length'],
    ['validate: overlap unchecked', 'if ((Array.isArray(group.krOnly) ? group.krOnly : []).some((v) => tw.has(v)))', 'if (false)'],
    ['validate: sources sha unchecked', 'Object.values(sources).some((s) => !/^[0-9a-f]{64}$/u.test(s))', 'false'],
    ['validate: sources empty allowed', '!Object.keys(sources).length ||', ''],
    ['validate: sources absent allowed', '!sources || !Object.keys', '!Object.keys'],
  ];
  it('the unmutated generator passes the whole battery', () => expect(run(lib)).toEqual([]));
  it.each(mutants)('mutant "%s" is killed', async (_name, from, to) => {
    const at = source.indexOf(from);
    expect(at, `anchor not found: ${from.slice(0, 50)}`).toBeGreaterThanOrEqual(0);
    expect(source.indexOf(from, at + 1), `anchor ambiguous: ${from.slice(0, 50)}`).toBe(-1);
    const mutated = source.slice(0, at) + to + source.slice(at + from.length);
    const mod = await import(/* @vite-ignore */ `data:text/javascript;base64,${Buffer.from(mutated).toString('base64')}`) as Lib;
    expect(run(mod).length, 'mutant survived').toBeGreaterThan(0);
  });
});
