#!/usr/bin/env node
// DEBUG_TOOLING_MANDATORY_V1 checker.
// Validates the debug tool registry and a Worker debugging report.
// Policy: docs/debugging/debug-tooling-policy.md
import { readFileSync, existsSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { isAbsolute, join, resolve, win32 } from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)));
export const DEFAULT_REGISTRY = join(ROOT, 'docs', 'debugging', 'debug-tool-registry.json');

export const GATE_VALUES = Object.freeze(['USED', 'NOT_USED', 'GAP_BUILT', 'GAP_ROUTED']);
export const RESULT_VALUES = Object.freeze(['PASS', 'FAIL', 'BLOCKED']);
export const NOT_USED_REASONS = Object.freeze({
  NON_RUNTIME_CHANGE: '純文件、設計、CSS/layout、asset review、static content 或 reference research，未觸及 runtime／control-flow',
  BROWSER_ONLY_PRESENTATION: '純 Browser presentation defect，已以 Browser 本身作為診斷工具並附 Browser evidence',
  TOOL_BLOCKED_BY_RUNTIME: '登記工具存在，但 canonical runtime 或 fixture 不可用；需列出 DEBUG_TOOL_IDS 與阻擋證據',
});
const TOOL_STATUSES = new Set(['READY', 'PARTIAL', 'DEPRECATED']);
const GAP_STATUSES = new Set(['OPEN', 'IN_PROGRESS', 'CLOSED']);
const DEBUG_MARKERS = ['ROOT_CAUSE', 'FIRST_BROKEN_TRANSITION', 'MINIMAL_FIX'];
const MIN_DETAIL_LENGTH = 10;

function isEmpty(value) {
  if (value == null) return true;
  const text = String(value).trim();
  if (!text) return true;
  if (/^(N\/A|NA|NONE|UNKNOWN|TBD|TODO|-|—)$/i.test(text)) return true;
  if (/^<[^>]*>$/.test(text)) return true;
  if (/^[A-Z_]+( \/ [A-Z_]+)+$/.test(text)) return true; // unfilled template choice list
  return false;
}

export function parseReport(text) {
  const fields = {};
  for (const rawLine of String(text).split(/\r?\n/)) {
    const line = rawLine.replace(/^\s*(?:[-*]\s+)?/, '').replace(/\x60/g, '');
    const match = /^([A-Z][A-Z0-9_ /]*?)\s*=\s*(.*)$/.exec(line.trim());
    if (!match) continue;
    const key = match[1].trim().replace(/\s+/g, '_');
    if (!(key in fields)) fields[key] = match[2].trim();
  }
  return fields;
}

export function isDebugReport(fields) {
  if ('DEBUG_TOOL_GATE' in fields) return true;
  return DEBUG_MARKERS.some((key) => !isEmpty(fields[key]));
}

// Enum fields may carry a trailing note, e.g. "FAIL（僅影響此分支）".
function leadingToken(value) {
  if (isEmpty(value)) return '';
  return /^([A-Z_]+)/.exec(String(value).trim())?.[1] ?? '';
}

// Wording that describes a missing tool. NOT_USED must not hide a tool gap.
const GAP_WORDING = /沒有[^，。；\n]{0,12}(工具|情境|scenario)|登記表沒有|無對應工具|no (registered )?(tool|scenario)|not covered|GAP-[A-Z0-9-]+/i;

function list(value) {
  return isEmpty(value) ? [] : String(value).split(/[,\s]+/).map((item) => item.trim()).filter(Boolean);
}

// Relative tool paths must be tracked in Git so a fresh checkout can run them.
export function gitTrackedPaths(root = ROOT, paths = []) {
  const relative = paths.filter((path) => path && !isAbsolute(path));
  if (relative.length === 0) return new Set();
  try {
    const output = execFileSync('git', ['ls-files', '--', ...relative], { cwd: root, encoding: 'utf8' });
    return new Set(output.split(/\r?\n/).filter(Boolean));
  } catch {
    return null;
  }
}

const COMMAND_PATH_PATTERN = /(?:ops|scripts|docs)\/[\w./-]+\.(?:mjs|ps1|js|json)/g;

// G8L-192: every repo path named by a command/test/direct* field must exist, unless the tool
// explicitly declares it in unavailablePaths (with unavailableReason); a declared path that exists is stale.
function commandPathErrors(tool, label, root) {
  const errors = [];
  const declared = new Set(tool.unavailablePaths ?? []);
  if (declared.size > 0 && isEmpty(tool.unavailableReason)) errors.push(label + ': unavailablePaths requires unavailableReason');
  const named = new Set();
  for (const [key, value] of Object.entries(tool)) {
    if (key !== 'command' && key !== 'test' && !key.startsWith('direct')) continue;
    for (const match of String(value).matchAll(COMMAND_PATH_PATTERN)) named.add(match[0]);
  }
  for (const path of named) {
    if (!existsSync(join(root, path)) && !declared.has(path)) errors.push(label + ': command path not found ' + path);
  }
  for (const path of declared) {
    if (existsSync(join(root, path))) errors.push(label + ': unavailablePaths entry now exists, remove it ' + path);
    else if (!named.has(path)) errors.push(label + ': unavailablePaths entry not named by any command ' + path);
  }
  return errors;
}

export function validateRegistry(registry, { root = ROOT, checkPaths = true, trackedPaths = undefined, repositoryPathsOnly = false } = {}) {
  const errors = [];
  if (!registry || typeof registry !== 'object') return ['REGISTRY_INVALID: not an object'];
  if (registry.schema !== 'ghost-island.debug-tool-registry.v1') errors.push('REGISTRY_SCHEMA_MISMATCH');
  const layers = new Set(registry.layers ?? []);
  const toolIds = new Set();
  const gapIds = new Set((registry.gaps ?? []).map((gap) => gap.id));
  const externalPath = (path) => typeof path === 'string' && (isAbsolute(path) || win32.isAbsolute(path));
  const tracked = trackedPaths !== undefined ? trackedPaths
    : checkPaths ? gitTrackedPaths(root, (registry.tools ?? []).map((tool) => tool.path).filter((path) => !repositoryPathsOnly || !externalPath(path))) : null;
  for (const tool of registry.tools ?? []) {
    const label = 'TOOL ' + (tool.id ?? '<missing id>');
    if (isEmpty(tool.id)) errors.push(label + ': id missing');
    else if (toolIds.has(tool.id)) errors.push(label + ': duplicate id');
    toolIds.add(tool.id);
    if (!TOOL_STATUSES.has(tool.status)) errors.push(label + ': status must be READY / PARTIAL / DEPRECATED');
    if (isEmpty(tool.path)) errors.push(label + ': path missing');
    else if (checkPaths && !(repositoryPathsOnly && externalPath(tool.path))) {
      const full = isAbsolute(tool.path) ? tool.path : join(root, tool.path);
      if (!existsSync(full)) errors.push(label + ': path not found ' + tool.path);
      else if (tracked && !isAbsolute(tool.path) && !tracked.has(tool.path)) {
        errors.push(label + ': path not tracked in Git ' + tool.path);
      }
    }
    if (isEmpty(tool.command)) errors.push(label + ': command missing');
    if (checkPaths) errors.push(...commandPathErrors(tool, label, root));
    if (!Array.isArray(tool.layers) || tool.layers.length === 0) errors.push(label + ': layers missing');
    for (const layer of tool.layers ?? []) if (!layers.has(layer)) errors.push(label + ': unknown layer ' + layer);
    if (!Array.isArray(tool.covers) || tool.covers.length === 0) errors.push(label + ': covers missing');
    for (const gapId of tool.gapIds ?? []) if (!gapIds.has(gapId)) errors.push(label + ': unknown gapId ' + gapId);
  }
  const seenGaps = new Set();
  for (const gap of registry.gaps ?? []) {
    const label = 'GAP ' + (gap.id ?? '<missing id>');
    if (isEmpty(gap.id) || !/^GAP-[A-Z0-9-]+$/.test(gap.id)) errors.push(label + ': id must match GAP-*');
    if (seenGaps.has(gap.id)) errors.push(label + ': duplicate id');
    seenGaps.add(gap.id);
    if (!GAP_STATUSES.has(gap.status)) errors.push(label + ': status must be OPEN / IN_PROGRESS / CLOSED');
    if (isEmpty(gap.owner)) errors.push(label + ': owner missing');
    if (isEmpty(gap.capability)) errors.push(label + ': capability missing');
    if (isEmpty(gap.requiredTool)) errors.push(label + ': requiredTool missing');
    const closedBy = gap.closedBy ?? [];
    if (gap.status === 'CLOSED' && closedBy.length === 0) errors.push(label + ': CLOSED gap requires closedBy tool ids');
    for (const id of closedBy) if (!toolIds.has(id)) errors.push(label + ': closedBy unknown tool ' + id);
  }
  return errors;
}

function checkToolUse(fields, registry, errors) {
  const tools = new Map((registry.tools ?? []).map((tool) => [tool.id, tool]));
  const ids = list(fields.DEBUG_TOOL_IDS);
  if (ids.length === 0) errors.push('DEBUG_TOOL_IDS missing: 列出 registry 內實際使用的工具 id');
  for (const id of ids) {
    const tool = tools.get(id);
    if (!tool) errors.push('DEBUG_TOOL_IDS unknown tool ' + id + '：新工具必須先登記於 docs/debugging/debug-tool-registry.json');
    else if (tool.status === 'DEPRECATED') errors.push('DEBUG_TOOL_IDS tool ' + id + ' is DEPRECATED');
  }
  if (isEmpty(fields.DEBUG_TOOL_COMMAND)) errors.push('DEBUG_TOOL_COMMAND missing: 貼上實際執行的命令');
  if (!RESULT_VALUES.includes(leadingToken(fields.DEBUG_TOOL_RESULT))) {
    errors.push('DEBUG_TOOL_RESULT must be PASS / FAIL / BLOCKED');
  }
  if (isEmpty(fields.DEBUG_TOOL_EVIDENCE)) errors.push('DEBUG_TOOL_EVIDENCE missing: 附輸出路徑、traceId 或關鍵輸出');
  return ids;
}

function findGap(fields, registry, errors) {
  const gapId = String(fields.DEBUG_TOOL_GAP_ID ?? '').trim();
  if (isEmpty(gapId)) {
    errors.push('DEBUG_TOOL_GAP_ID missing: 缺口必須登記於 registry gaps');
    return null;
  }
  const gap = (registry.gaps ?? []).find((entry) => entry.id === gapId);
  if (!gap) {
    errors.push('DEBUG_TOOL_GAP_ID ' + gapId + ' not registered in registry gaps' +
      '（無法寫入登記表的唯讀任務：在報告列出建議的 GAP 內容並保持 READY = NO，由 owner 登記後重跑檢查）');
  }
  return gap ?? null;
}

export function checkReport(fields, registry, { require = false, text = '' } = {}) {
  const errors = [];
  const debug = require || isDebugReport(fields);
  if (!debug) return { applicable: false, gate: null, errors };
  for (const [key, value] of Object.entries(fields)) {
    if (key.startsWith('DEBUG_TOOL') && /[;\uFF1B]\s*DEBUG_TOOL_[A-Z_]+\s*=/.test(String(value))) {
      errors.push(key + ' 內含其他 DEBUG_TOOL 欄位：每個欄位必須獨立一行');
    }
  }
  const selfCheck = String(fields.DEBUG_TOOL_CHECK ?? '');
  if (/NOT[\s_]*RUN|未執行|沒有執行|SKIP/i.test(selfCheck)) {
    errors.push('DEBUG_TOOL_CHECK 未執行：唯讀任務也能執行，報告可經 stdin 傳入 ' +
      '(node scripts/check-debug-tool-evidence.mjs --report -)，不需要建立檔案');
  }
  const gate = String(fields.DEBUG_TOOL_GATE ?? '').trim();
  if (!GATE_VALUES.includes(gate)) {
    errors.push('DEBUG_TOOL_GATE must be one of ' + GATE_VALUES.join(' / ') + '（偵錯報告必填）');
    return { applicable: true, gate: gate || null, errors };
  }
  if (gate === 'USED') {
    checkToolUse(fields, registry, errors);
  } else if (gate === 'GAP_BUILT') {
    const ids = checkToolUse(fields, registry, errors);
    const gap = findGap(fields, registry, errors);
    if (gap) {
      if (gap.status !== 'CLOSED') errors.push('GAP ' + gap.id + ' must be CLOSED in registry after the tool is built');
      const closedBy = gap.closedBy ?? [];
      if (!ids.some((id) => closedBy.includes(id))) errors.push('GAP ' + gap.id + ' closedBy must include a DEBUG_TOOL_IDS entry');
    }
  } else if (gate === 'GAP_ROUTED') {
    const gap = findGap(fields, registry, errors);
    if (gap && gap.status === 'CLOSED') errors.push('GAP ' + gap.id + ' is CLOSED; use the registered tool (DEBUG_TOOL_GATE = USED)');
    if (isEmpty(fields.DEBUG_TOOL_GAP_OWNER)) errors.push('DEBUG_TOOL_GAP_OWNER missing: 建工具需要的 owner');
    const detail = String(fields.DEBUG_TOOL_NOT_USED_DETAIL ?? '').trim();
    if (isEmpty(detail) || detail.length < MIN_DETAIL_LENGTH) {
      errors.push('DEBUG_TOOL_NOT_USED_DETAIL missing: 說明本工作線為何不能自行建工具');
    }
  } else if (gate === 'NOT_USED') {
    const wording = [fields.DEBUG_TOOL_NOT_USED_DETAIL, fields.DEBUG_TOOL_EVIDENCE].join(' ');
    if (GAP_WORDING.test(wording)) {
      errors.push('NOT_USED 的說明描述的是工具缺口：改用 DEBUG_TOOL_GATE = GAP_ROUTED 或 GAP_BUILT 並填 DEBUG_TOOL_GAP_ID');
    }
    const reason = String(fields.DEBUG_TOOL_NOT_USED_REASON ?? '').trim();
    if (!(reason in NOT_USED_REASONS)) {
      errors.push('DEBUG_TOOL_NOT_USED_REASON must be ' + Object.keys(NOT_USED_REASONS).join(' / ') +
        '。沒有工具不是合法理由：改用 GAP_BUILT 或 GAP_ROUTED');
    }
    const detail = String(fields.DEBUG_TOOL_NOT_USED_DETAIL ?? '').trim();
    if (isEmpty(detail) || detail.length < MIN_DETAIL_LENGTH) {
      errors.push('DEBUG_TOOL_NOT_USED_DETAIL missing: 具體說明不使用工具的原因');
    }
    if (reason === 'TOOL_BLOCKED_BY_RUNTIME') {
      const tools = new Set((registry.tools ?? []).map((tool) => tool.id));
      const ids = list(fields.DEBUG_TOOL_IDS);
      if (ids.length === 0) errors.push('TOOL_BLOCKED_BY_RUNTIME requires DEBUG_TOOL_IDS of the blocked tool');
      for (const id of ids) if (!tools.has(id)) errors.push('DEBUG_TOOL_IDS unknown tool ' + id);
      if (isEmpty(fields.DEBUG_TOOL_EVIDENCE)) errors.push('TOOL_BLOCKED_BY_RUNTIME requires DEBUG_TOOL_EVIDENCE of the blocker');
    }
    if (reason === 'BROWSER_ONLY_PRESENTATION' && isEmpty(fields.DEBUG_TOOL_EVIDENCE)) {
      errors.push('BROWSER_ONLY_PRESENTATION requires DEBUG_TOOL_EVIDENCE (Browser screenshot / console / DOM evidence)');
    }
  }
  // Any GAP id mentioned anywhere in the report must be registered and reported through the gap flow.
  const registeredGaps = new Set((registry.gaps ?? []).map((entry) => entry.id));
  const mentioned = [...new Set(String(text).match(/\bGAP-[A-Z0-9][A-Z0-9-]*[A-Z0-9]\b/g) ?? [])];
  for (const gapId of mentioned) {
    if (!registeredGaps.has(gapId) && gapId !== String(fields.DEBUG_TOOL_GAP_ID ?? '').trim()) {
      errors.push('報告提到未登記缺口 ' + gapId + '：以 DEBUG_TOOL_GATE = GAP_ROUTED 回報並保持 READY = NO，由 owner 登記');
    }
  }
  return { applicable: true, gate, errors };
}

// Fingerprint of the report without its DEBUG_TOOL_CHECK line. The checker prints it on
// PASS; the final report must carry it so acceptance can prove the checked text is the
// delivered text.
export function reportDigest(text) {
  const normalized = String(text).split(/\r?\n/)
    .filter((line) => !/^\s*(?:[-*]\s+)?\x60?DEBUG_TOOL_CHECK\s*=/.test(line))
    .map((line) => line.trim()).filter(Boolean).join('\n');
  return createHash('sha256').update(normalized, 'utf8').digest('hex').slice(0, 16);
}

export function verifyCheckDigest(fields, text, { final = false } = {}) {
  const value = String(fields.DEBUG_TOOL_CHECK ?? '').trim();
  const match = /sha256:([0-9a-f]{16})/.exec(value);
  if (match) {
    return match[1] === reportDigest(text) ? []
      : ['DEBUG_TOOL_CHECK 摘要不符：報告在檢查後被修改，或摘要不是由檢查程式產生'];
  }
  if (/^PASS\b/.test(value)) return ['DEBUG_TOOL_CHECK = PASS 缺少 sha256 摘要：自行宣稱無法驗證，請貼上檢查程式輸出的 DEBUG_TOOL_CHECK 行'];
  if (final) return ['缺少 DEBUG_TOOL_CHECK 行：先執行檢查，把輸出的 DEBUG_TOOL_CHECK 行貼入最終報告'];
  return [];
}

function parseArgs(argv) {
  const options = { report: null, registry: DEFAULT_REGISTRY, require: false, final: false, json: false, registryOnly: false, repositoryPathsOnly: false, help: false };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === '--report') options.report = argv[++index];
    else if (arg === '--registry') options.registry = argv[++index];
    else if (arg === '--require') options.require = true;
    else if (arg === '--final') { options.final = true; options.require = true; }
    else if (arg === '--json') options.json = true;
    else if (arg === '--registry-only') options.registryOnly = true;
    else if (arg === '--repository-paths-only') options.repositoryPathsOnly = true;
    else if (arg === '--help' || arg === '-h') options.help = true;
    else throw new Error('Unknown argument: ' + arg);
  }
  return options;
}

const HELP = [
  'Usage:',
  '  node scripts/check-debug-tool-evidence.mjs --registry-only [--json] [--repository-paths-only]',
  '  --repository-paths-only: check repo paths and commands; external absolute tool paths require separate verification.',
  '  node scripts/check-debug-tool-evidence.mjs --report <file|-> [--require] [--final] [--json]',
  '',
  '--final: acceptance mode. Requires the DEBUG_TOOL_CHECK line with the sha256 printed on PASS.',
  '',
  'Exit codes: 0 PASS / N/A, 1 FAIL, 2 usage error.',
  'Policy: docs/debugging/debug-tooling-policy.md',
].join('\n');

export function run(argv, { stdin = () => readFileSync(0, 'utf8') } = {}) {
  let options;
  try {
    options = parseArgs(argv);
  } catch (error) {
    return { code: 2, output: error.message + '\n' + HELP };
  }
  if (options.help) return { code: 0, output: HELP };
  let registry;
  try {
    registry = JSON.parse(readFileSync(options.registry, 'utf8'));
  } catch (error) {
    return { code: 2, output: 'REGISTRY_UNREADABLE: ' + error.message };
  }
  const registryErrors = validateRegistry(registry, { root: ROOT, repositoryPathsOnly: options.repositoryPathsOnly });
  const result = { registry: registryErrors.length ? 'FAIL' : 'PASS', registryErrors };
  if (!options.registryOnly) {
    if (!options.report) return { code: 2, output: '--report is required\n' + HELP };
    const text = options.report === '-' ? stdin() : readFileSync(options.report, 'utf8');
    if (!String(text).trim()) return { code: 2, output: 'REPORT_EMPTY: 報告內容為空；PowerShell 請用 Get-Content -Raw <file> | node ... --report -，或直接傳檔案路徑' };
    const fields = parseReport(text);
    const report = checkReport(fields, registry, { require: options.require, text });
    if (report.applicable) report.errors.push(...verifyCheckDigest(fields, text, { final: options.final }));
    result.digest = reportDigest(text);
    result.report = !report.applicable ? 'N/A' : report.errors.length ? 'FAIL' : 'PASS';
    result.gate = report.gate;
    result.reportErrors = report.errors;
  }
  const failed = result.registry === 'FAIL' || result.report === 'FAIL';
  result.verdict = failed ? 'FAIL' : 'PASS';
  if (options.json) return { code: failed ? 1 : 0, output: JSON.stringify(result, null, 2) };
  const lines = ['DEBUG_TOOL_REGISTRY = ' + result.registry];
  for (const error of registryErrors) lines.push('  - ' + error);
  if ('report' in result) {
    lines.push('DEBUG_TOOL_REPORT = ' + result.report + (result.gate ? ' (' + result.gate + ')' : ''));
    for (const error of result.reportErrors) lines.push('  - ' + error);
  }
  lines.push('DEBUG_TOOLING_MANDATORY_V1 = ' + result.verdict);
  if (result.report === 'PASS') lines.push('貼入最終報告：', 'DEBUG_TOOL_CHECK = PASS sha256:' + result.digest);
  return { code: failed ? 1 : 0, output: lines.join('\n') };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const { code, output } = run(process.argv.slice(2));
  (code === 0 ? console.log : console.error)(output);
  process.exitCode = code;
}
