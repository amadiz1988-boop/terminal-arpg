#!/usr/bin/env node
// CI-824 monster normal-drop -> Zeny batch tool. See docs/economy/mob-zeny-drop-tool.md.
//   --format inline (default, Design B) | sidecar (Design A fallback)
//   plan    (default, read-only)  statistics + samples; optional --report <file> / --storage-plan <file> --out <dir>
//   emit    --out <new dir>        isolated candidate output + manifest (never touches the source tree)
//   verify  --out <dir>            re-check hashes, 1:1 Zeny mapping, unchanged lines, determinism
//   restore --manifest <file> [--target <dir>] [--execute]   manifest-based restore (dry-run unless --execute)
import fs from 'node:fs';
import path from 'node:path';
import { buildPlan, emit, verifyOutput, restore, storagePlan, outputFiles, ToolConflict, DEFAULT_RULES, DEFAULT_FORMAT } from './mob-zeny-drop/engine.mjs';
import { DbBlocked } from './mob-zeny-drop/effective-db.mjs';

const DEFAULT_ROOT = 'C:/Users/Administrator/source/ghost-island-rathena';

function args(argv) {
  const a = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    const k = argv[i];
    if (k === '--execute') a.execute = true;
    else if (k.startsWith('--')) { if (i + 1 >= argv.length) throw new DbBlocked('ARG_VALUE_MISSING', k); a[k.slice(2)] = argv[++i]; }
    else a._.push(k);
  }
  return a;
}

function summary(plan) {
  const s = (rows) => rows.map((d) => ({ pos: d.position, item: d.itemAegis, type: d.itemType, rate: d.rate, sell: d.sell, decision: d.decision, reasons: d.reasons, zeny: d.zenyId ? { amount: d.amount, rate: d.rate } : undefined }));
  const ready = plan.format === 'inline' ? 'CANDIDATE_READY_DESIGN_B_NATIVE_REQUIRED' : 'CANDIDATE_READY_NATIVE_SUPPORT_REQUIRED';
  return { format: plan.format, planSha256: plan.planSha256, status: plan.blockers.length ? 'BLOCKED' : ready, applicableToCurrentNative: false,
    root: plan.root, importDir: plan.importDir, rules: plan.rules.version, stats: plan.stats, blockers: plan.blockers.slice(0, 20),
    samples: Object.fromEntries(Object.entries(plan.samples).map(([k, v]) => [k, s(v)])) };
}

function main() {
  const a = args(process.argv.slice(2));
  const cmd = a._[0] ?? 'plan';
  const planOpts = () => ({ root: a['rathena-root'] ?? DEFAULT_ROOT, importDir: a['import-dir'] ?? null, rulesFile: a.rules ?? DEFAULT_RULES,
    sampleMobs: (a.sample ?? '1002,1191').split(',').map(Number), format: a.format ?? DEFAULT_FORMAT });
  if (cmd === 'plan') {
    const plan = buildPlan(planOpts());
    if (a.report) { if (fs.existsSync(a.report)) throw new ToolConflict('REPORT_EXISTS', a.report); fs.writeFileSync(a.report, outputFiles(plan).find((f) => f.rel === 'report.json').text, { flag: 'wx' }); }
    if (a['storage-plan']) {
      if (!a.out || !a.owner) throw new DbBlocked('STORAGE_PLAN_NEEDS_OUT_AND_OWNER');
      fs.writeFileSync(a['storage-plan'], JSON.stringify(storagePlan(plan, a.out, a.owner), null, 2) + '\n', { flag: 'wx' });
    }
    console.log(JSON.stringify(summary(plan), null, 2));
    return plan.blockers.length ? 2 : 0;
  }
  if (cmd === 'emit') {
    if (!a.out) throw new DbBlocked('EMIT_NEEDS_OUT');
    const plan = buildPlan(planOpts());
    const r = emit(plan, a.out);
    const v = r.result === 'EMITTED' ? verifyOutput(a.out) : null;
    console.log(JSON.stringify({ ...r, verify: v, stats: plan.stats }, null, 2));
    return v && v.result !== 'PASS' ? 2 : 0;
  }
  if (cmd === 'verify') {
    if (!a.out) throw new DbBlocked('VERIFY_NEEDS_OUT');
    const v = verifyOutput(a.out);
    console.log(JSON.stringify(v, null, 2));
    return v.result === 'PASS' ? 0 : 2;
  }
  if (cmd === 'restore') {
    if (!a.manifest) throw new DbBlocked('RESTORE_NEEDS_MANIFEST');
    const r = restore({ manifestPath: path.resolve(a.manifest), target: a.target, execute: !!a.execute });
    console.log(JSON.stringify(r, null, 2));
    return r.result === 'CONFLICT' ? 3 : 0;
  }
  throw new DbBlocked('UNKNOWN_COMMAND', cmd);
}

try { process.exitCode = main(); }
catch (e) {
  const conflict = e instanceof ToolConflict;
  console.error(JSON.stringify({ result: conflict ? 'CONFLICT' : 'BLOCKED', code: e.code ?? 'ERROR', message: e.message }, null, 2));
  process.exitCode = conflict ? 3 : 2;
}
