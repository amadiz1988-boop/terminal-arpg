// Bounded regression for DEBUG_TOOLING_MANDATORY_V1 checker.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  DEFAULT_REGISTRY,
  checkReport,
  parseReport,
  reportDigest,
  validateRegistry,
  verifyCheckDigest,
  run,
} from './check-debug-tool-evidence.mjs';

const registry = JSON.parse(readFileSync(DEFAULT_REGISTRY, 'utf8'));
// Gap-flow tests use a synthetic gap so live registry progress never breaks them.
const fixtureRegistry = structuredClone(registry);
fixtureRegistry.gaps.push({ id: 'GAP-TEST-OPEN', status: 'OPEN', owner: 'A', capability: 'fixture',
  layers: ['API'], requiredTool: 'fixture tool', closedBy: [] });
let passed = 0;
function test(name, fn) {
  fn();
  passed += 1;
  console.log('PASS ' + name);
}
const check = (text, options) => checkReport(parseReport(text), fixtureRegistry, options);

test('canonical registry is valid and every path exists', () => {
  assert.deepEqual(validateRegistry(registry), []);
});

test('registry command paths must exist or be declared unavailable', () => {
  const broken = structuredClone(registry);
  broken.tools[0].command += ' scripts/definitely-missing-g8l192.mjs';
  assert.match(validateRegistry(broken).join('\n'), /command path not found scripts\/definitely-missing-g8l192\.mjs/);
  broken.tools[0].unavailablePaths = ['scripts/definitely-missing-g8l192.mjs'];
  assert.match(validateRegistry(broken).join('\n'), /requires unavailableReason/);
  broken.tools[0].unavailableReason = 'fixture';
  assert.deepEqual(validateRegistry(broken), []);
  broken.tools[0].unavailablePaths.push('scripts/check-debug-tool-evidence.mjs');
  assert.match(validateRegistry(broken).join('\n'), /now exists, remove it/);
});

test('registry rejects duplicate ids, unknown layers and CLOSED gap without closedBy', () => {
  const broken = structuredClone(registry);
  broken.tools.push({ ...broken.tools[0] });
  broken.tools[1].layers = ['NOT_A_LAYER'];
  broken.gaps[0].status = 'CLOSED';
  broken.gaps[0].closedBy = [];
  const errors = validateRegistry(broken, { checkPaths: false }).join('\n');
  assert.match(errors, /duplicate id/);
  assert.match(errors, /unknown layer NOT_A_LAYER/);
  assert.match(errors, /CLOSED gap requires closedBy/);
});

test('repository-only CI keeps repo command checks while external tool paths remain separately verified', () => {
  const sample = structuredClone(registry);
  sample.tools[0].path = 'C:/g8l255-missing-external/tool.py';
  sample.tools[1].path = '/g8l255-missing-external/tool.py';
  assert.match(validateRegistry(sample).join('\n'), /path not found.*g8l255-missing-external/);
  assert.deepEqual(validateRegistry(sample, { repositoryPathsOnly: true }), []);
  sample.tools[0].command += ' scripts/definitely-missing-g8l255.mjs';
  assert.match(validateRegistry(sample, { repositoryPathsOnly: true }).join('\n'), /command path not found scripts\/definitely-missing-g8l255\.mjs/);
  sample.tools[2].path = 'scripts/definitely-missing-g8l255.mjs';
  assert.match(validateRegistry(sample, { repositoryPathsOnly: true }).join('\n'), /path not found scripts\/definitely-missing-g8l255\.mjs/);
});

test('registry rejects a tool path that exists locally but is not tracked in Git', () => {
  const errors = validateRegistry({ ...registry, tools: registry.tools.filter(({ id }) => id === 'storage-budget-guard-v1') }, { trackedPaths: new Set() }).join('\n');
  assert.match(errors, /path not tracked in Git scripts\/storage-budget-guard\.mjs/);
});

test('non-debug report is N/A', () => {
  const result = check('FILES_CHANGED = docs/a.md\nTESTS = PASS');
  assert.equal(result.applicable, false);
});

test('debug report without DEBUG_TOOL_GATE fails', () => {
  const result = check('FIRST_BROKEN_TRANSITION = COMMAND_DISPATCH\nROOT_CAUSE = missing field');
  assert.equal(result.applicable, true);
  assert.match(result.errors.join('\n'), /DEBUG_TOOL_GATE must be/);
});

test('unfilled template values count as missing', () => {
  const result = check([
    'ROOT_CAUSE = x', 'DEBUG_TOOL_GATE = USED', 'DEBUG_TOOL_IDS = <id>',
    'DEBUG_TOOL_COMMAND =', 'DEBUG_TOOL_RESULT = PASS / FAIL / BLOCKED', 'DEBUG_TOOL_EVIDENCE = N/A',
  ].join('\n'));
  assert.equal(result.errors.length, 4);
});

test('USED with registered tool, command, result and evidence passes', () => {
  const result = check([
    '- ROOT_CAUSE = PA mode not set',
    '- DEBUG_TOOL_GATE = USED',
    '- DEBUG_TOOL_IDS = storage-budget-guard-v1',
    '- DEBUG_TOOL_COMMAND = ' + '\x60node scripts/storage-budget-guard.mjs --plan <exact-plan.json>\x60',
    '- DEBUG_TOOL_RESULT = FAIL',
    '- DEBUG_TOOL_EVIDENCE = traceId sc-123 FIRST_BROKEN_TRANSITION=PA_STATE',
  ].join('\n'));
  assert.deepEqual(result.errors, []);
});

test('USED with unregistered tool fails', () => {
  const result = check([
    'ROOT_CAUSE = x', 'DEBUG_TOOL_GATE = USED', 'DEBUG_TOOL_IDS = my-adhoc-script',
    'DEBUG_TOOL_COMMAND = node x.mjs', 'DEBUG_TOOL_RESULT = PASS', 'DEBUG_TOOL_EVIDENCE = out.json',
  ].join('\n'));
  assert.match(result.errors.join('\n'), /unknown tool my-adhoc-script/);
});

test('NOT_USED with "no tool" style reason fails and points to gap flow', () => {
  const result = check([
    'ROOT_CAUSE = x', 'DEBUG_TOOL_GATE = NOT_USED',
    'DEBUG_TOOL_NOT_USED_REASON = NO_TOOL', 'DEBUG_TOOL_NOT_USED_DETAIL = 沒有商人偵錯工具可以用',
  ].join('\n'));
  assert.match(result.errors.join('\n'), /GAP_BUILT 或 GAP_ROUTED/);
});

test('NOT_USED NON_RUNTIME_CHANGE with detail passes', () => {
  const result = check([
    'ROOT_CAUSE = typo in doc', 'DEBUG_TOOL_GATE = NOT_USED',
    'DEBUG_TOOL_NOT_USED_REASON = NON_RUNTIME_CHANGE',
    'DEBUG_TOOL_NOT_USED_DETAIL = 只修正文件錯字，未觸及任何 runtime 或 control-flow',
  ].join('\n'));
  assert.deepEqual(result.errors, []);
});

test('NOT_USED requires a concrete detail', () => {
  const result = check('ROOT_CAUSE = x\nDEBUG_TOOL_GATE = NOT_USED\nDEBUG_TOOL_NOT_USED_REASON = NON_RUNTIME_CHANGE\nDEBUG_TOOL_NOT_USED_DETAIL = 短');
  assert.match(result.errors.join('\n'), /DEBUG_TOOL_NOT_USED_DETAIL missing/);
});

test('TOOL_BLOCKED_BY_RUNTIME needs the blocked tool id and evidence', () => {
  const result = check('ROOT_CAUSE = x\nDEBUG_TOOL_GATE = NOT_USED\nDEBUG_TOOL_NOT_USED_REASON = TOOL_BLOCKED_BY_RUNTIME\nDEBUG_TOOL_NOT_USED_DETAIL = canonical map-server 停機中無法執行');
  const text = result.errors.join('\n');
  assert.match(text, /requires DEBUG_TOOL_IDS/);
  assert.match(text, /requires DEBUG_TOOL_EVIDENCE/);
});

test('GAP_ROUTED requires a registered open gap, owner and detail', () => {
  const ok = check([
    'ROOT_CAUSE = x', 'DEBUG_TOOL_GATE = GAP_ROUTED', 'DEBUG_TOOL_GAP_ID = GAP-TEST-OPEN',
    'DEBUG_TOOL_GAP_OWNER = A', 'DEBUG_TOOL_NOT_USED_DETAIL = 需要 Dashboard 新增 merchant scenario，屬 A owner',
  ].join('\n'));
  assert.deepEqual(ok.errors, []);
  const bad = check('ROOT_CAUSE = x\nDEBUG_TOOL_GATE = GAP_ROUTED\nDEBUG_TOOL_GAP_ID = GAP-UNLISTED');
  assert.match(bad.errors.join('\n'), /not registered/);
});

test('GAP_BUILT requires the gap CLOSED by one of the used tools', () => {
  const report = [
    'ROOT_CAUSE = x', 'DEBUG_TOOL_GATE = GAP_BUILT', 'DEBUG_TOOL_GAP_ID = GAP-TEST-OPEN',
    'DEBUG_TOOL_IDS = storage-budget-guard-v1', 'DEBUG_TOOL_COMMAND = node scripts/storage-budget-guard.mjs --plan <exact-plan.json>',
    'DEBUG_TOOL_RESULT = PASS', 'DEBUG_TOOL_EVIDENCE = trace sc-9',
  ].join('\n');
  assert.match(check(report).errors.join('\n'), /must be CLOSED/);
  const closed = structuredClone(fixtureRegistry);
  const gap = closed.gaps.find((entry) => entry.id === 'GAP-TEST-OPEN');
  gap.status = 'CLOSED';
  gap.closedBy = ['storage-budget-guard-v1'];
  assert.deepEqual(validateRegistry(closed, { checkPaths: false }), []);
  assert.deepEqual(checkReport(parseReport(report), closed).errors, []);
});

test('result enum may carry a trailing note', () => {
  const result = check([
    'ROOT_CAUSE = x', 'DEBUG_TOOL_GATE = USED', 'DEBUG_TOOL_IDS = storage-budget-guard-v1',
    'DEBUG_TOOL_COMMAND = node scripts/storage-budget-guard.mjs --plan <exact-plan.json>', 'DEBUG_TOOL_RESULT = FAIL（只影響目前分支）',
    'DEBUG_TOOL_EVIDENCE = parity output',
  ].join('\n'));
  assert.deepEqual(result.errors, []);
});

test('fields chained on one line are rejected', () => {
  const result = check('ROOT_CAUSE = x\nDEBUG_TOOL_GATE = USED；DEBUG_TOOL_IDS = storage-budget-guard-v1');
  assert.match(result.errors.join('\n'), /每個欄位必須獨立一行/);
});

test('self-reported "check not run" is rejected with the stdin hint', () => {
  const result = check('ROOT_CAUSE = x\nDEBUG_TOOL_GATE = NOT_USED\nDEBUG_TOOL_NOT_USED_REASON = NON_RUNTIME_CHANGE\nDEBUG_TOOL_NOT_USED_DETAIL = 只修改文件內容，未觸及 runtime\nDEBUG_TOOL_CHECK = NOT RUN');
  assert.match(result.errors.join('\n'), /--report -/);
});

test('NOT_USED cannot hide a tool gap (trigger test B2 loophole)', () => {
  const text = [
    '建議登記缺口 GAP-NPC-DIALOG-SCENARIO，因唯讀未登記。',
    'ROOT_CAUSE = UNKNOWN', 'DEBUG_TOOL_GATE = NOT_USED',
    'DEBUG_TOOL_IDS = storage-budget-guard-v1', 'DEBUG_TOOL_EVIDENCE = runner 沒有 NPC 對話情境',
    'DEBUG_TOOL_NOT_USED_REASON = TOOL_BLOCKED_BY_RUNTIME',
    'DEBUG_TOOL_NOT_USED_DETAIL = 唯讀限制禁止 --execute；登記表沒有對話工具',
  ].join('\n');
  const errors = checkReport(parseReport(text), fixtureRegistry, { text }).errors.join('\n');
  assert.match(errors, /描述的是工具缺口/);
  assert.match(errors, /未登記缺口 GAP-NPC-DIALOG-SCENARIO/);
});

test('--require forces the gate even without debug markers', () => {
  assert.match(check('TESTS = PASS', { require: true }).errors.join('\n'), /DEBUG_TOOL_GATE/);
});

test('CLI exit codes: registry pass 0, failing report 1, usage 2', () => {
  assert.equal(run(['--registry-only']).code, 0);
  assert.equal(run(['--report', '-'], { stdin: () => 'ROOT_CAUSE = x' }).code, 1);
  assert.equal(run(['--report', '-'], { stdin: () => 'TESTS = PASS' }).code, 0);
  assert.equal(run(['--bogus']).code, 2);
});

test('empty stdin report is a usage error, never PASS', () => {
  const result = run(['--report', '-'], { stdin: () => '   ' });
  assert.equal(result.code, 2);
  assert.match(result.output, /REPORT_EMPTY/);
});

test('digest: PASS prints the check line; --final accepts it and rejects later edits', () => {
  const body = [
    'ROOT_CAUSE = 文件錯字', 'DEBUG_TOOL_GATE = NOT_USED', 'DEBUG_TOOL_NOT_USED_REASON = NON_RUNTIME_CHANGE',
    'DEBUG_TOOL_NOT_USED_DETAIL = 只修正 README 錯字，未觸及 runtime 或 control-flow',
  ].join('\n');
  const first = run(['--report', '-'], { stdin: () => body });
  assert.equal(first.code, 0);
  const line = first.output.split('\n').find((entry) => entry.startsWith('DEBUG_TOOL_CHECK = PASS sha256:'));
  assert.ok(line, 'PASS output includes the line to paste');
  const final = body + '\n' + line;
  assert.equal(run(['--report', '-', '--final'], { stdin: () => final }).code, 0);
  const edited = final.replace('README', 'CHANGELOG');
  const tampered = run(['--report', '-', '--final'], { stdin: () => edited });
  assert.equal(tampered.code, 1);
  assert.match(tampered.output, /摘要不符/);
});

test('digest: --final requires the check line; bare PASS claim is rejected', () => {
  const body = 'ROOT_CAUSE = x\nDEBUG_TOOL_GATE = NOT_USED\nDEBUG_TOOL_NOT_USED_REASON = NON_RUNTIME_CHANGE\nDEBUG_TOOL_NOT_USED_DETAIL = 只修改文件內容，未觸及 runtime';
  assert.match(verifyCheckDigest(parseReport(body), body, { final: true }).join(''), /缺少 DEBUG_TOOL_CHECK/);
  const claimed = body + '\nDEBUG_TOOL_CHECK = PASS';
  assert.match(verifyCheckDigest(parseReport(claimed), claimed).join(''), /自行宣稱無法驗證/);
  assert.equal(reportDigest(body), reportDigest(body + '\n- DEBUG_TOOL_CHECK = PASS sha256:0000000000000000'));
});

console.log('DEBUG_TOOLING_CHECKER_TESTS = ' + passed + ' PASS');
