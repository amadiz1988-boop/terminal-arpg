// CI-824 monster normal-drop -> Zeny batch engine: rule evaluation, isolated
// output, verification and manifest-based restore. Pure functions where
// possible; filesystem writes only happen in emit()/restore({execute:true}).
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadEffectiveDb, sha256, DbBlocked, MAX_ZENY } from './effective-db.mjs';
import { parseYamlSubset, get } from './rathena-yaml.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const DEFAULT_RULES = path.join(HERE, 'rules.v1.json');
export const TOOL_FILES = ['rathena-yaml.mjs', 'effective-db.mjs', 'engine.mjs'];
export const CANDIDATE_DIR = 'rathena';
// Output formats. inline = Design B (G8L-105): converted rows become { Zeny, Rate, SourceItem } in mob_db.
// sidecar = Design A fallback: source Rate set to 0 plus a separate MOB_ZENY_DROP_DB list.
export const FORMATS = ['inline', 'sidecar'];
export const DEFAULT_FORMAT = 'inline';
const ITEM_LINE_RE = /^(\s*(?:-\s+)?)Item:(\s+)(\S+)\s*$/;
const ITEM_ONLY_LINE_RE = /^\s+(StealProtected|RandomOptionGroup):[^#]*$/;
const REASON_ORDER = ['UNRESOLVED_MOB', 'UNRESOLVED_ENTRY', 'NOT_LOADED_BY_NATIVE', 'UNRESOLVED_ITEM', 'DISABLED_RATE_ZERO', 'CARD', 'RARE_EQUIPMENT', 'NO_SELL', 'SELL_ZERO', 'PROTECTED_REFINE_MATERIAL'];

export function loadRules(file = DEFAULT_RULES) {
  const buf = fs.readFileSync(file);
  const rules = JSON.parse(buf.toString('utf8'));
  const ok = rules?.schema === 'ci824-mob-zeny-drop-rules' && typeof rules.version === 'string'
    && Array.isArray(rules.scope?.dropLists) && rules.scope.dropLists.length === 1 && rules.scope.dropLists[0] === 'Drops'
    && Array.isArray(rules.retain?.cardTypes) && Array.isArray(rules.retain?.rareEquipment?.types)
    && Number.isInteger(rules.retain.rareEquipment.rateBelowExclusive) && rules.retain.equipmentClassPending === undefined
    && rules.retain.noSell === true && rules.retain.sellZero === true && Array.isArray(rules.retain.protectedItems)
    && typeof rules.zeny?.idPrefix === 'string' && typeof rules.zeny?.outputRel === 'string' && typeof rules.zeny?.markerComment === 'string';
  if (!ok) throw new DbBlocked('RULES_SCHEMA_INVALID', file);
  return { rules, sha256: sha256(buf), file };
}

export function nativeIdentity(root) {
  const git = (...args) => { try { return execFileSync('git', ['-C', root, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim(); } catch { return null; } };
  const commit = git('rev-parse', 'HEAD');
  return {
    commit: commit ?? 'UNKNOWN',
    branch: commit ? git('rev-parse', '--abbrev-ref', 'HEAD') : 'UNKNOWN',
    dirtyDataPaths: commit ? (git('status', '--porcelain', '--', 'db', 'src/config') || '').split('\n').filter(Boolean) : 'UNKNOWN',
    note: 'db/import is git-ignored in rAthena; its bytes are pinned by sha256 in source.files.',
  };
}

const itemRateClass = (t) => (t === 'Healing' ? 'Heal' : t === 'Usable' || t === 'Cash' ? 'Use' : t === 'Weapon' || t === 'Armor' || t === 'PetArmor' ? 'Equip' : t === 'Card' ? 'Card' : 'Common');
const mobTier = (m) => (m.treasure ? 'Treasure' : m.mvp ? 'Mvp' : m.class === 'Boss' ? 'Boss' : 'Normal');
const primaryOf = (reasons) => {
  for (const r of REASON_ORDER) { const hit = reasons.find((x) => x === r || x.startsWith(r + ':')); if (hit) return hit; }
  return reasons[0];
};

export function decide(entry, mob, item, rules, protectedIds) {
  const reasons = [];
  const r = rules.retain;
  if (mob.problems.length) reasons.push('UNRESOLVED_MOB:' + [...new Set(mob.problems.map((p) => p.code))].join('+'));
  if (entry.status === 'INVALID') reasons.push('UNRESOLVED_ENTRY:INVALID');
  else if (entry.status !== 'EFFECTIVE') reasons.push('NOT_LOADED_BY_NATIVE:' + entry.status);
  if (entry.status === 'EFFECTIVE' && item) {
    if (item.problems.length) reasons.push('UNRESOLVED_ITEM:' + [...new Set(item.problems.map((p) => p.code))].join('+'));
    if (entry.rate === 0) reasons.push('DISABLED_RATE_ZERO');
    if (r.cardTypes.includes(item.type)) reasons.push('CARD');
    if (r.rareEquipment.types.includes(item.type) && entry.rate < r.rareEquipment.rateBelowExclusive) reasons.push('RARE_EQUIPMENT');
    if (item.noSell) reasons.push('NO_SELL');
    if (item.sell === 0) reasons.push('SELL_ZERO');
    if (protectedIds.has(item.id)) reasons.push('PROTECTED_REFINE_MATERIAL');
    if (!(item.sell > 0 && item.sell <= MAX_ZENY) && !reasons.length) reasons.push('UNRESOLVED_ITEM:PRICE_OUT_OF_RANGE');
  } else if (entry.status === 'EFFECTIVE') reasons.push('UNRESOLVED_ITEM:NOT_FOUND');
  return { decision: reasons.length ? 'RETAIN' : 'CONVERT', reasons, primaryReason: reasons.length ? primaryOf(reasons) : null };
}

function rel2(p) { return p.replaceAll('\\', '/'); }

// Design B row rewrite. Only the converted row's own lines change:
//   "- Item: X"  -> "- Zeny: <sell> # CI824-ZENY <id>"
//   "Rate: R"    -> unchanged, followed by "SourceItem: X" at the same indent
//   StealProtected / RandomOptionGroup lines are item-only; they are removed and kept in provenance.
function inlineEdit(f, e, z, rules, blockers, key) {
  const kl = e.keyLines ?? {};
  const fail = (code) => { blockers.push({ code, key, file: f.rel, line: e.line }); return null; };
  if (!kl.Item || !kl.Rate || kl.Item === kl.Rate) return fail('INLINE_ROW_LAYOUT_UNSUPPORTED');
  const removed = ['StealProtected', 'RandomOptionGroup'].filter((k) => kl[k]).map((k) => kl[k]);
  if (removed.some((n) => n === kl.Item || n === kl.Rate)) return fail('INLINE_ROW_LAYOUT_UNSUPPORTED');
  const touched = [kl.Item, kl.Rate, ...removed];
  const start = Math.min(...touched), end = Math.max(...touched);
  const srcLines = [], outLines = [];
  for (let n = start; n <= end; n++) {
    const line = f.lines[n - 1];
    srcLines.push(line);
    if (n === kl.Item) {
      const m = line.match(ITEM_LINE_RE);
      if (!m || m[3] !== e.itemAegis) return fail('INLINE_ITEM_LINE_UNSUPPORTED');
      outLines.push(m[1] + 'Zeny:' + m[2] + z.amount + ' # ' + rules.zeny.markerComment + ' ' + z.id);
    } else if (n === kl.Rate) {
      const idx = line.indexOf('Rate:');
      if (idx < 0 || /^\s*-/.test(line) || line.slice(idx + 5).trim().split(/\s+#/)[0] !== e.rateRaw) return fail('INLINE_RATE_LINE_UNSUPPORTED');
      outLines.push(line, ' '.repeat(idx) + 'SourceItem: ' + e.itemAegis);
    } else if (removed.includes(n)) {
      if (!ITEM_ONLY_LINE_RE.test(line)) return fail('INLINE_ITEM_ONLY_LINE_UNSUPPORTED');
    } else outLines.push(line);
  }
  return { format: 'inline', file: f.rel, key, zenyId: z.id, mobId: z.mobId, mobAegis: z.mobAegis, position: z.sourcePosition, slot: z.sourceSlot, index: z.sourceIndex,
    itemAegis: e.itemAegis, itemId: z.sourceItemId, originalRate: e.rate, amount: z.amount, itemRateClass: z.itemRateClass, mobTier: z.mobTier,
    sourceStealProtected: !!e.stealProtected, sourceRandomOptionGroup: e.randomOptionGroup ?? null, srcStart: start, srcLines, outLines };
}

// Applies inline block edits to raw text (CRLF preserved per line). Returns text and sets outStart on each edit.
function applyInline(text, edits) {
  const raw = text.split('\n');
  const out = [];
  let cur = 1;
  for (const ed of [...edits].sort((a, b) => a.srcStart - b.srcStart)) {
    if (ed.srcStart < cur) throw new ToolConflict('INLINE_EDITS_OVERLAP', { file: ed.file, line: ed.srcStart });
    for (; cur < ed.srcStart; cur++) out.push(raw[cur - 1]);
    const cr = raw[ed.srcStart - 1].endsWith('\r') ? '\r' : '';
    for (let i = 0; i < ed.srcLines.length; i++) {
      const got = raw[ed.srcStart - 1 + i];
      if ((got.endsWith('\r') ? got.slice(0, -1) : got) !== ed.srcLines[i]) throw new ToolConflict('INLINE_SOURCE_LINE_MISMATCH', { file: ed.file, line: ed.srcStart + i });
    }
    ed.outStart = out.length + 1;
    for (const l of ed.outLines) out.push(l + cr);
    cur = ed.srcStart + ed.srcLines.length;
  }
  for (; cur <= raw.length; cur++) out.push(raw[cur - 1]);
  return out.join('\n');
}

function revertInline(text, edits) {
  const raw = text.split('\n');
  for (const ed of [...edits].sort((a, b) => b.outStart - a.outStart)) {
    const cr = raw[ed.outStart - 1].endsWith('\r') ? '\r' : '';
    raw.splice(ed.outStart - 1, ed.outLines.length, ...ed.srcLines.map((l) => l + cr));
  }
  return raw.join('\n');
}

export function buildPlan({ root, importDir = null, rulesFile = DEFAULT_RULES, sampleMobs = [1002, 1191], format = DEFAULT_FORMAT }) {
  if (!FORMATS.includes(format)) throw new DbBlocked('FORMAT_UNKNOWN', format);
  const { rules, sha256: rulesSha } = loadRules(rulesFile);
  const db = loadEffectiveDb({ root, importDir });
  const blockers = [];
  const protectedIds = new Map();
  for (const p of rules.retain.protectedItems) {
    const it = db.items.get(p.id);
    if (!it || it.aegis !== p.aegis) blockers.push({ code: 'PROTECTED_ITEM_IDENTITY_MISMATCH', id: p.id, expected: p.aegis, actual: it?.aegis ?? null });
    protectedIds.set(p.id, p);
  }
  for (const m of db.mobs.values()) for (const p of m.problems) if (p.code === 'IMPORT_OVERLAY_DROPS_UNSUPPORTED_V1') blockers.push({ code: p.code, mobId: m.id, file: p.file, line: p.line });
  const mobFiles = db.files.filter((f) => f.role === 'mob_db');
  for (const f of mobFiles) {
    const idx = f.lines.findIndex((l) => l.includes(rules.zeny.markerComment));
    if (idx >= 0) blockers.push({ code: 'INPUT_ALREADY_CONVERTED', file: f.rel, line: idx + 1 });
  }
  const mobsById = db.mobs;
  const decisions = [];
  const zeny = [];
  const edits = [];
  for (const e of db.dropEntries) {
    const mob = mobsById.get(e.mobId) ?? { id: e.mobId, problems: [{ code: 'MOB_NOT_STORED_BY_NATIVE' }], aegis: null };
    const item = e.itemId !== undefined ? db.items.get(e.itemId) : null;
    const d = decide(e, mob, item, rules, protectedIds);
    const row = {
      key: e.mobId + ':' + e.position, mobId: e.mobId, mobAegis: mob.aegis, position: e.position, slot: e.slot ?? null, index: e.indexField ?? null,
      file: e.file, line: e.line, itemAegis: e.itemAegis ?? null, itemId: item?.id ?? null, itemType: item?.type ?? null,
      rate: e.rate ?? null, sell: item?.sell ?? null, buy: item?.buy ?? null, priceDerivation: item?.priceDerivation ?? null,
      antiExploit: item?.antiExploit ?? null, noSell: item?.noSell ?? null, nativeStatus: e.status, ...d,
    };
    if (d.decision === 'CONVERT') {
      const id = rules.zeny.idPrefix + '-' + e.mobId + '-' + e.position;
      const ratio = db.ratios.get(item.aegis.toLowerCase());
      const z = {
        id, mobId: mob.id, mobAegis: mob.aegis, amount: item.sell, rate: e.rate, sourceItem: item.aegis, sourceItemId: item.id,
        sourcePosition: e.position, sourceSlot: e.slot, sourceIndex: e.indexField ?? null, itemRateClass: itemRateClass(item.effectiveType),
        mobTier: mobTier(mob), fixedItemDrop: !!mob.fixedItemDrop, stealProtected: !!e.stealProtected,
        itemRatio: ratio && (ratio.mobs.length === 0 || ratio.mobs.includes(mob.aegis)) ? ratio.ratio : null,
      };
      zeny.push(z);
      row.zenyId = id; row.amount = item.sell; row.itemRateClass = z.itemRateClass; row.mobTier = z.mobTier;
      const f = mobFiles.find((x) => x.rel === e.file);
      if (format === 'inline') {
        const ie = inlineEdit(f, e, z, rules, blockers, row.key);
        if (ie) edits.push(ie);
        decisions.push(row);
        continue;
      }
      const core = f.lines[e.rateLine - 1];
      if (core.slice(e.rateCol, e.rateEnd) !== e.rateRaw) blockers.push({ code: 'RATE_TOKEN_MISMATCH', key: row.key });
      const out = core.slice(0, e.rateCol) + '0' + core.slice(e.rateEnd) + ' # ' + rules.zeny.markerComment + ' ' + id;
      edits.push({ file: e.file, line: e.rateLine, key: row.key, zenyId: id, originalRate: e.rate, itemAegis: item.aegis, itemId: item.id, amount: item.sell, originalLine: core, outputLine: out });
    }
    decisions.push(row);
  }
  // Candidate file bodies (only files that receive edits).
  const candidates = [];
  for (const f of mobFiles) {
    const fe = edits.filter((x) => x.file === f.rel);
    if (!fe.length) continue;
    if (format === 'inline') {
      const text = applyInline(f.text, fe);
      candidates.push({ rel: CANDIDATE_DIR + '/' + f.rel, sourceRel: f.rel, text, sha256: sha256(Buffer.from(text, 'utf8')), bytes: Buffer.byteLength(text) });
      continue;
    }
    const raw = f.text.split('\n');
    const seen = new Set();
    for (const ed of fe) {
      if (seen.has(ed.line)) blockers.push({ code: 'DOUBLE_EDIT_SAME_LINE', file: f.rel, line: ed.line });
      seen.add(ed.line);
      const cr = raw[ed.line - 1].endsWith('\r') ? '\r' : '';
      raw[ed.line - 1] = ed.outputLine + cr;
    }
    const text = raw.join('\n');
    candidates.push({ rel: CANDIDATE_DIR + '/' + f.rel, sourceRel: f.rel, text, sha256: sha256(Buffer.from(text, 'utf8')), bytes: Buffer.byteLength(text) });
  }
  const sources = db.files.map((f) => ({ rel: f.rel, role: f.role, abs: rel2(f.abs), overlay: f.overlay, sha256: f.sha256, bytes: f.bytes }));
  const zenyText = renderZenyYaml(zeny, { rules, rulesSha, sources });
  const stats = computeStats(db, decisions, zeny, blockers);
  const editSig = format === 'inline' ? edits.map((e) => [e.file, e.srcStart, e.outLines]) : edits.map((e) => [e.file, e.line, e.outputLine]);
  const planSha256 = sha256(JSON.stringify({ format: format === 'sidecar' ? undefined : format, sources: sources.map((s) => [s.rel, s.sha256]), rulesSha, renewal: db.renewal.renewal, edits: editSig, zeny: sha256(zenyText) }));
  const samples = Object.fromEntries(sampleMobs.map((id) => [id, decisions.filter((d) => d.mobId === id)]));
  return { format, root: rel2(path.resolve(root)), importDir: importDir ? rel2(path.resolve(importDir)) : null, rules, rulesSha, rulesFile: rel2(path.resolve(rulesFile)), db, sources, decisions, zeny, edits, candidates, zenyText, blockers, stats, samples, planSha256 };
}

function computeStats(db, decisions, zeny, blockers) {
  const byPrimary = {}, byAny = {}, byClass = {};
  let multi = 0;
  for (const d of decisions) {
    if (d.decision !== 'RETAIN') continue;
    const p = d.primaryReason.split(':')[0];
    byPrimary[p] = (byPrimary[p] || 0) + 1;
    const kinds = new Set(d.reasons.map((r) => r.split(':')[0]));
    if (kinds.size > 1) multi++;
    for (const k of kinds) byAny[k] = (byAny[k] || 0) + 1;
  }
  for (const z of zeny) byClass[z.itemRateClass] = (byClass[z.itemRateClass] || 0) + 1;
  const unresolved = decisions.filter((d) => d.decision === 'RETAIN' && /^(UNRESOLVED|NOT_LOADED)/.test(d.primaryReason)).length;
  const typeOf = (z) => db.items.get(z.sourceItemId).type;
  return {
    mobsLoaded: db.mobs.size,
    mobsWithNormalDrops: new Set(decisions.map((d) => d.mobId)).size,
    dropEntriesScanned: decisions.length,
    dropEntriesEffective: decisions.filter((d) => d.nativeStatus === 'EFFECTIVE').length,
    converted: zeny.length,
    retained: decisions.filter((d) => d.decision === 'RETAIN').length,
    retainedByPrimaryReason: byPrimary,
    retainedByAnyReason: byAny,
    retainedWithMultipleReasons: multi,
    unresolvedOrNotLoaded: unresolved,
    conflicts: blockers.length,
    zenyByItemRateClass: byClass,
    convertedPetEggs: zeny.filter((z) => typeOf(z) === 'PetEgg').length,
    convertedAntiExploitSellOne: zeny.filter((z) => db.items.get(z.sourceItemId).antiExploit).length,
    zenyAmountTotalAtSourceRate: zeny.reduce((a, z) => a + z.amount, 0),
    itemIssues: db.itemIssues.length,
    mobIssues: db.mobIssues.length,
    itemsWithProblems: [...db.items.values()].filter((i) => i.problems.length).length,
    mobsWithProblems: [...db.mobs.values()].filter((m) => m.problems.length).length,
  };
}

function renderZenyYaml(zeny, { rules, rulesSha, sources }) {
  const out = [];
  out.push('# CI-824 monster normal-drop Zeny list. Generated by scripts/mob-zeny-drop.mjs; do not edit by hand.');
  out.push('# NOT LOADABLE by the current rAthena map-server: requires the native loader contract in');
  out.push('# docs/economy/mob-zeny-drop-tool.md. Rates are source mob_db rates (1/10000, before battle_config).');
  out.push('# Rules ' + rules.version + ' sha256 ' + rulesSha);
  for (const s of sources.filter((x) => x.role !== 'mob_item_ratio')) out.push('# Source ' + s.rel + (s.overlay ? ' (overlay)' : '') + ' sha256 ' + s.sha256);
  out.push('Header:', '  Type: MOB_ZENY_DROP_DB', '  Version: 1', '', 'Body:');
  let cur = null;
  for (const z of zeny) {
    if (z.mobId !== cur) { cur = z.mobId; out.push('  - Mob: ' + z.mobAegis, '    MobId: ' + z.mobId, '    Drops:'); }
    out.push('      - Id: ' + z.id, '        Amount: ' + z.amount, '        Rate: ' + z.rate, '        SourceItem: ' + z.sourceItem,
      '        SourceItemId: ' + z.sourceItemId, '        SourcePosition: ' + z.sourcePosition, '        SourceSlot: ' + z.sourceSlot);
    if (z.sourceIndex !== null) out.push('        SourceIndex: ' + z.sourceIndex);
    out.push('        ItemRateClass: ' + z.itemRateClass, '        MobTier: ' + z.mobTier);
    if (z.fixedItemDrop) out.push('        FixedItemDrop: true');
    if (z.stealProtected) out.push('        SourceStealProtected: true');
    if (z.itemRatio !== null) out.push('        ItemRatio: ' + z.itemRatio);
  }
  return out.join('\n') + '\n';
}

export function parseZenyYaml(text) {
  const { root } = parseYamlSubset(text, 'mob_zeny_drop.yml');
  const rows = [];
  for (const mob of get(root, 'Body')?.items ?? []) {
    for (const d of get(mob, 'Drops')?.items ?? []) {
      const v = (k) => get(d, k)?.value;
      rows.push({ id: v('Id'), mobId: Number(get(mob, 'MobId').value), amount: Number(v('Amount')), rate: Number(v('Rate')), sourceItemId: Number(v('SourceItemId')), sourcePosition: Number(v('SourcePosition')) });
    }
  }
  return rows;
}

const inside = (child, parent) => { const r = path.relative(path.resolve(parent), path.resolve(child)); return r === '' || (!r.startsWith('..') && !path.isAbsolute(r)); };

export function outputFiles(plan) {
  const files = plan.candidates.map((c) => ({ rel: c.rel, text: c.text, kind: 'candidate-mob-db' }));
  if (plan.format === 'inline') {
    // Provenance only; never read by the runtime.
    const prov = plan.edits.map((e) => JSON.stringify({ zenyId: e.zenyId, mobId: e.mobId, mobAegis: e.mobAegis, file: e.file, position: e.position, slot: e.slot, index: e.index,
      sourceItem: e.itemAegis, sourceItemId: e.itemId, sourceRate: e.originalRate, sellValue: e.amount, itemRateClass: e.itemRateClass, mobTier: e.mobTier,
      sourceStealProtected: e.sourceStealProtected, sourceRandomOptionGroup: e.sourceRandomOptionGroup, sourceLine: e.srcStart, outputLine: e.outStart, outputLines: e.outLines })).join('\n') + '\n';
    files.push({ rel: 'inline-zeny-provenance.jsonl', text: prov, kind: 'inline-zeny-provenance' });
  } else files.push({ rel: CANDIDATE_DIR + '/' + plan.rules.zeny.outputRel, text: plan.zenyText, kind: 'zeny-drop-list' });
  const entries = plan.decisions.map((d) => JSON.stringify(d)).join('\n') + '\n';
  files.push({ rel: 'entries.jsonl', text: entries, kind: 'evidence-per-entry' });
  const report = JSON.stringify(reportOf(plan), null, 2) + '\n';
  files.push({ rel: 'report.json', text: report, kind: 'evidence-report' });
  for (const f of files) { f.sha256 = sha256(Buffer.from(f.text, 'utf8')); f.bytes = Buffer.byteLength(f.text); }
  const manifest = manifestOf(plan, files);
  const mtext = JSON.stringify(manifest, null, 2) + '\n';
  files.push({ rel: 'manifest.json', text: mtext, kind: 'manifest', sha256: sha256(Buffer.from(mtext, 'utf8')), bytes: Buffer.byteLength(mtext) });
  return files;
}

export const NATIVE_CONTRACT_GAPS = [
  'CURRENT_LOADER_REJECTS_RATE_ZERO: YamlDatabase::asUInt16Rate fails Rate 0, which rejects the whole monster entry.',
  'NO_ZENY_DROP_LOADER: db/re/mob_zeny_drop.yml (MOB_ZENY_DROP_DB v1) has no native reader.',
  'NO_ZENY_DROP_HANDLER: mob_dead has no money-drop branch; Zeny is not credited from drops today.',
];
export const INLINE_NATIVE_CONTRACT = [
  'REQUIRES_DESIGN_B_NATIVE: inline { Zeny, Rate, SourceItem } rows load only on the G8L-105 Design B map-server (MobDatabase::parseDropNode Zeny branch).',
  'CANONICAL_NATIVE_2c111748_REJECTS: without Design B, a row lacking Item fails asString(Item) and the whole monster entry is rejected.',
];
const gapsOf = (plan) => (plan.format === 'inline' ? INLINE_NATIVE_CONTRACT : NATIVE_CONTRACT_GAPS);
const statusOf = (plan) => (plan.blockers.length ? 'BLOCKED' : plan.format === 'inline' ? 'CANDIDATE_READY_DESIGN_B_NATIVE_REQUIRED' : 'CANDIDATE_READY_NATIVE_SUPPORT_REQUIRED');

function reportOf(plan) {
  const unresolved = plan.decisions.filter((d) => d.decision === 'RETAIN' && /^(UNRESOLVED|NOT_LOADED)/.test(d.primaryReason)).map((d) => ({ key: d.key, mobAegis: d.mobAegis, itemAegis: d.itemAegis, reasons: d.reasons, file: d.file, line: d.line }));
  return {
    schema: 'ci824-mob-zeny-drop-report', format: plan.format, planSha256: plan.planSha256, rulesVersion: plan.rules.version,
    status: statusOf(plan),
    applicableToCurrentNative: false, nativeContractGaps: gapsOf(plan), stats: plan.stats, blockers: plan.blockers,
    unresolved, itemIssues: plan.db.itemIssues, mobIssues: plan.db.mobIssues,
    itemsWithProblems: [...plan.db.items.values()].filter((i) => i.problems.length).map((i) => ({ id: i.id, aegis: i.aegis, problems: i.problems })),
    mobsWithProblems: [...plan.db.mobs.values()].filter((m) => m.problems.length).map((m) => ({ id: m.id, aegis: m.aegis, problems: m.problems })),
    samples: plan.samples,
  };
}

function toolHashes() { return Object.fromEntries(TOOL_FILES.map((f) => [f, sha256(fs.readFileSync(path.join(HERE, f)))])); }

function manifestOf(plan, files) {
  return {
    schema: 'ci824-mob-zeny-drop-manifest', version: 1, format: plan.format, planSha256: plan.planSha256,
    rules: { version: plan.rules.version, sha256: plan.rulesSha, file: plan.rulesFile }, tool: toolHashes(),
    source: { root: plan.root, importDir: plan.importDir, renewal: plan.db.renewal.renewal, renewalConfigSha256: plan.db.renewal.sha256, native: nativeIdentity(plan.root), files: plan.sources },
    applicableToCurrentNative: false, nativeContractGaps: gapsOf(plan),
    outputs: files.map((f) => ({ rel: f.rel, kind: f.kind, sha256: f.sha256, bytes: f.bytes })),
    candidates: plan.candidates.map((c) => ({ rel: c.rel, sourceRel: c.sourceRel, sha256: c.sha256 })),
    zenyEntryCount: plan.zeny.length, edits: plan.edits, stats: plan.stats,
  };
}

export class ToolConflict extends Error { constructor(code, detail) { super(code + (detail ? ': ' + JSON.stringify(detail) : '')); this.code = code; this.detail = detail; } }

export function emit(plan, outDir) {
  if (plan.blockers.length) throw new DbBlocked('PLAN_BLOCKED', JSON.stringify(plan.blockers.slice(0, 20)));
  const out = path.resolve(outDir);
  if (/(^|[\\/])ghost-island-production([\\/]|$)/i.test(out)) throw new ToolConflict('PRODUCTION_OUTPUT_FORBIDDEN', out);
  for (const s of [plan.root, plan.importDir].filter(Boolean)) if (inside(out, s) || inside(s, out)) throw new ToolConflict('OUTPUT_OVERLAPS_SOURCE', { out, source: s });
  const files = outputFiles(plan);
  if (fs.existsSync(out)) {
    const mpath = path.join(out, 'manifest.json');
    if (!fs.existsSync(mpath)) throw new ToolConflict('OUTPUT_EXISTS_WITHOUT_MANIFEST', out);
    const m = JSON.parse(fs.readFileSync(mpath, 'utf8'));
    if (m.planSha256 !== plan.planSha256) throw new ToolConflict('OUTPUT_EXISTS_FOR_DIFFERENT_PLAN', { existing: m.planSha256, current: plan.planSha256 });
    const v = verifyOutput(out, { replan: false });
    if (v.result !== 'PASS') throw new ToolConflict('OUTPUT_MODIFIED_AFTER_EMIT', v.failures);
    return { result: 'UP_TO_DATE', out, files: files.length };
  }
  const tmp = out + '.partial-' + process.pid;
  try {
    for (const f of files) { const p = path.join(tmp, f.rel); fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, f.text, { flag: 'wx' }); }
    const changed = plan.sources.filter((s) => !fs.existsSync(s.abs) || sha256(fs.readFileSync(s.abs)) !== s.sha256);
    if (changed.length) throw new ToolConflict('SOURCE_CHANGED_DURING_RUN', changed.map((s) => s.rel));
    fs.renameSync(tmp, out);
  } finally {
    if (fs.existsSync(tmp)) fs.rmSync(tmp, { recursive: true, force: true });
  }
  return { result: 'EMITTED', out, files: files.map((f) => ({ rel: f.rel, sha256: f.sha256, bytes: f.bytes })) };
}

export function verifyOutput(outDir, { replan = true } = {}) {
  const out = path.resolve(outDir);
  const failures = [];
  const m = JSON.parse(fs.readFileSync(path.join(out, 'manifest.json'), 'utf8'));
  const format = m.format ?? 'sidecar';
  for (const f of m.outputs) {
    const p = path.join(out, f.rel);
    if (!fs.existsSync(p)) failures.push({ code: 'OUTPUT_MISSING', rel: f.rel });
    else if (sha256(fs.readFileSync(p)) !== f.sha256) failures.push({ code: 'OUTPUT_HASH_MISMATCH', rel: f.rel });
  }
  for (const s of m.source.files) if (!fs.existsSync(s.abs) || sha256(fs.readFileSync(s.abs)) !== s.sha256) failures.push({ code: 'SOURCE_CHANGED_SINCE_EMIT', rel: s.rel });
  if (format === 'inline') {
    const summary = verifyInline(out, m, failures);
    if (replan && !failures.some((f) => f.code === 'SOURCE_CHANGED_SINCE_EMIT')) {
      const again = buildPlan({ root: m.source.root, importDir: m.source.importDir, rulesFile: m.rules.file, format });
      if (again.planSha256 !== m.planSha256) failures.push({ code: 'REPLAN_NOT_DETERMINISTIC', expected: m.planSha256, actual: again.planSha256 });
    }
    return { result: failures.length ? 'FAIL' : 'PASS', format, planSha256: m.planSha256, zenyEntries: summary.zenyRows, edits: m.edits.length, ...summary, failures };
  }
  // Full before/after comparison: only manifest edit lines may differ.
  for (const c of m.candidates) {
    const src = m.source.files.find((s) => s.rel === c.sourceRel);
    const a = fs.readFileSync(src.abs, 'utf8').split('\n');
    const b = fs.readFileSync(path.join(out, c.rel), 'utf8').split('\n');
    if (a.length !== b.length) { failures.push({ code: 'LINE_COUNT_CHANGED', rel: c.rel }); continue; }
    const edits = new Map(m.edits.filter((e) => e.file === c.sourceRel).map((e) => [e.line, e]));
    for (let i = 0; i < a.length; i++) {
      const e = edits.get(i + 1);
      const strip = (x) => (x.endsWith('\r') ? x.slice(0, -1) : x);
      if (!e) { if (a[i] !== b[i]) failures.push({ code: 'UNEXPECTED_LINE_CHANGE', rel: c.rel, line: i + 1 }); }
      else if (strip(a[i]) !== e.originalLine || strip(b[i]) !== e.outputLine) failures.push({ code: 'EDIT_LINE_MISMATCH', rel: c.rel, line: i + 1 });
    }
  }
  const zrel = m.outputs.find((o) => o.kind === 'zeny-drop-list').rel;
  const rows = parseZenyYaml(fs.readFileSync(path.join(out, zrel), 'utf8'));
  const ids = new Map();
  for (const r of rows) ids.set(r.id, (ids.get(r.id) || 0) + 1);
  if (rows.length !== m.edits.length) failures.push({ code: 'ZENY_COUNT_NOT_EQUAL_EDITS', zeny: rows.length, edits: m.edits.length });
  for (const e of m.edits) {
    if (ids.get(e.zenyId) !== 1) failures.push({ code: 'ZENY_ENTRY_NOT_ONE_TO_ONE', zenyId: e.zenyId, count: ids.get(e.zenyId) || 0 });
    const r = rows.find((x) => x.id === e.zenyId);
    if (r && (r.amount !== e.amount || r.rate !== e.originalRate || r.sourceItemId !== e.itemId)) failures.push({ code: 'ZENY_VALUE_MISMATCH', zenyId: e.zenyId });
  }
  if (replan && !failures.some((f) => f.code === 'SOURCE_CHANGED_SINCE_EMIT')) {
    const again = buildPlan({ root: m.source.root, importDir: m.source.importDir, rulesFile: m.rules.file, format });
    if (again.planSha256 !== m.planSha256) failures.push({ code: 'REPLAN_NOT_DETERMINISTIC', expected: m.planSha256, actual: again.planSha256 });
  }
  return { result: failures.length ? 'FAIL' : 'PASS', planSha256: m.planSha256, zenyEntries: rows.length, edits: m.edits.length, failures };
}

// Row map of every Drops row: "<mobId>:<position>" -> { keys -> scalar }.
function dropRows(text, file) {
  const { root } = parseYamlSubset(text, file);
  const rows = new Map();
  for (const mob of get(root, 'Body')?.items ?? []) {
    const id = get(mob, 'Id')?.value;
    (get(mob, 'Drops')?.items ?? []).forEach((d, pos) => rows.set(id + ':' + pos, Object.fromEntries([...d.entries].map(([k, v]) => [k, v.value ?? null]))));
  }
  return rows;
}

// Design B checks: exact reconstruction, then a row-level 1:1 comparison against the source.
function verifyInline(out, m, failures) {
  let zenyRows = 0, itemRows = 0, preservedRows = 0, sourceRows = 0;
  const markers = new Map();
  const marker = loadRules(m.rules.file).rules.zeny.markerComment;
  const markerRe = new RegExp('# ' + marker.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + ' (\\S+)', 'g');
  for (const c of m.candidates) {
    const src = m.source.files.find((s) => s.rel === c.sourceRel);
    const srcText = fs.readFileSync(src.abs, 'utf8');
    const candText = fs.readFileSync(path.join(out, c.rel), 'utf8');
    const edits = m.edits.filter((e) => e.file === c.sourceRel).map((e) => ({ ...e }));
    let expected;
    try { expected = applyInline(srcText, edits); } catch (e) { failures.push({ code: e.code ?? 'INLINE_APPLY_FAILED', rel: c.rel }); continue; }
    if (expected !== candText) failures.push({ code: 'CANDIDATE_RECONSTRUCTION_MISMATCH', rel: c.rel });
    if (revertInline(candText, edits) !== srcText) failures.push({ code: 'CANDIDATE_REVERT_MISMATCH', rel: c.rel });
    for (const mm of candText.matchAll(markerRe)) markers.set(mm[1], (markers.get(mm[1]) || 0) + 1);
    const a = dropRows(srcText, c.sourceRel), b = dropRows(candText, c.rel);
    const byKey = new Map(edits.map((e) => [e.mobId + ':' + e.position, e]));
    if (a.size !== b.size) failures.push({ code: 'ROW_COUNT_CHANGED', rel: c.rel, source: a.size, candidate: b.size });
    for (const [k, s] of a) {
      sourceRows++;
      const r = b.get(k);
      if (!r) { failures.push({ code: 'ROW_LOST', key: k }); continue; }
      const hasItem = 'Item' in r, hasZeny = 'Zeny' in r;
      if (hasItem === hasZeny) failures.push({ code: 'ROW_NOT_EXACTLY_ONE_KIND', key: k });
      const e = byKey.get(k);
      if (e) {
        const want = { Zeny: String(e.amount), Rate: String(e.originalRate), SourceItem: e.itemAegis, ...(s.Index !== undefined ? { Index: s.Index } : {}) };
        if (JSON.stringify(Object.keys(r).sort()) !== JSON.stringify(Object.keys(want).sort()) || Object.entries(want).some(([kk, v]) => r[kk] !== v) || s.Item !== e.itemAegis || s.Rate !== String(e.originalRate))
          failures.push({ code: 'CONVERTED_ROW_MISMATCH', key: k });
        zenyRows++;
      } else {
        if (JSON.stringify(r) !== JSON.stringify(s)) failures.push({ code: 'PRESERVED_ROW_CHANGED', key: k });
        if (hasZeny) failures.push({ code: 'EXTRA_ZENY_ROW', key: k });
        if (hasItem) preservedRows++;
      }
      if (hasItem) itemRows++;
    }
  }
  if (zenyRows !== m.edits.length) failures.push({ code: 'ZENY_COUNT_NOT_EQUAL_EDITS', zeny: zenyRows, edits: m.edits.length });
  for (const e of m.edits) if (markers.get(e.zenyId) !== 1) failures.push({ code: 'ZENY_MARKER_NOT_ONE_TO_ONE', zenyId: e.zenyId, count: markers.get(e.zenyId) || 0 });
  const prov = m.outputs.find((o) => o.kind === 'inline-zeny-provenance');
  const provRows = prov ? fs.readFileSync(path.join(out, prov.rel), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)) : [];
  const provIds = new Set(provRows.map((r) => r.zenyId));
  if (provRows.length !== m.edits.length || provIds.size !== provRows.length || m.edits.some((e) => !provIds.has(e.zenyId))) failures.push({ code: 'PROVENANCE_NOT_ONE_TO_ONE', rows: provRows.length, edits: m.edits.length });
  return { zenyRows, itemRows, preservedRowsInEditedFiles: preservedRows, sourceRowsInEditedFiles: sourceRows };
}

export function restore({ manifestPath, target, execute = false }) {
  const m = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  const tgt = path.resolve(target ?? path.join(path.dirname(manifestPath), CANDIDATE_DIR));
  const conflicts = [];
  const actions = [];
  for (const c of m.candidates) {
    const relInTarget = c.rel.slice(CANDIDATE_DIR.length + 1);
    const p = path.join(tgt, relInTarget);
    if (!fs.existsSync(p)) { conflicts.push({ code: 'TARGET_FILE_MISSING', rel: relInTarget }); continue; }
    const text = fs.readFileSync(p, 'utf8');
    if (sha256(Buffer.from(text, 'utf8')) !== c.sha256) {
      const lines = text.split('\n').map((x) => (x.endsWith('\r') ? x.slice(0, -1) : x));
      const changed = m.edits.filter((e) => e.file === c.sourceRel && lines[e.line - 1] !== e.outputLine).map((e) => e.line);
      conflicts.push({ code: 'TARGET_MODIFIED_AFTER_EMIT', rel: relInTarget, editLinesChanged: changed.slice(0, 50), editLinesChangedCount: changed.length });
      continue;
    }
    if ((m.format ?? 'sidecar') === 'inline') {
      const restored = revertInline(text, m.edits.filter((x) => x.file === c.sourceRel));
      const want = m.source.files.find((s) => s.rel === c.sourceRel).sha256;
      if (sha256(Buffer.from(restored, 'utf8')) !== want) { conflicts.push({ code: 'RESTORED_HASH_MISMATCH', rel: relInTarget }); continue; }
      actions.push({ op: 'rewrite', path: p, text: restored, sha256: want });
      continue;
    }
    const raw = text.split('\n');
    for (const e of m.edits.filter((x) => x.file === c.sourceRel)) {
      const cr = raw[e.line - 1].endsWith('\r') ? '\r' : '';
      raw[e.line - 1] = e.originalLine + cr;
    }
    const restored = raw.join('\n');
    const want = m.source.files.find((s) => s.rel === c.sourceRel).sha256;
    if (sha256(Buffer.from(restored, 'utf8')) !== want) { conflicts.push({ code: 'RESTORED_HASH_MISMATCH', rel: relInTarget }); continue; }
    actions.push({ op: 'rewrite', path: p, text: restored, sha256: want });
  }
  const z = m.outputs.find((o) => o.kind === 'zeny-drop-list');
  const zp = z ? path.join(tgt, z.rel.slice(CANDIDATE_DIR.length + 1)) : null;
  if (zp && fs.existsSync(zp)) {
    if (sha256(fs.readFileSync(zp)) !== z.sha256) conflicts.push({ code: 'TARGET_MODIFIED_AFTER_EMIT', rel: z.rel });
    else actions.push({ op: 'delete', path: zp });
  }
  if (conflicts.length) return { result: 'CONFLICT', target: tgt, conflicts, written: 0 };
  if (!execute) return { result: 'DRY_RUN', target: tgt, actions: actions.map((a) => ({ op: a.op, path: rel2(a.path), sha256: a.sha256 })) };
  for (const a of actions) {
    if (a.op === 'rewrite') { const tmp = a.path + '.restore-' + process.pid; fs.writeFileSync(tmp, a.text, { flag: 'wx' }); fs.renameSync(tmp, a.path); if (sha256(fs.readFileSync(a.path)) !== a.sha256) throw new ToolConflict('RESTORE_VERIFY_FAILED', a.path); }
    else fs.rmSync(a.path);
  }
  return { result: 'RESTORED', target: tgt, actions: actions.map((a) => ({ op: a.op, path: rel2(a.path), sha256: a.sha256 })) };
}

export function storagePlan(plan, outDir, owner) {
  const files = outputFiles(plan);
  return { schema: 'storage-plan-v1', operation: 'build', owner, scope: 'NON_PRODUCTION', outputRoot: path.resolve(outDir), extraBytes: files.reduce((a, f) => a + f.bytes, 0),
    cleanupAfterVerifiedSuccess: true, preserve: ['binary', 'symbols', 'receipt', 'sourceIdentity', 'testEvidence'],
    files: files.map((f) => ({ path: f.rel, bytes: f.bytes, sha256: f.sha256 })) };
}
