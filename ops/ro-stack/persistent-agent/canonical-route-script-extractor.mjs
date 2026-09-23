// Conservative rAthena transport script extractor.
//
// The extractor records source-proven dialogue and caller provenance. It never
// evaluates a script VM, selects a guessed menu index, or turns dynamic state
// into a static route. Unsupported state remains UNKNOWN and is fail-closed by
// the requirement and execution adapters.

import { CANONICAL_EDGE_TYPE as T, createCanonicalEdge } from './canonical-route-model.mjs';

const MAP_ID = '[A-Za-z0-9_@-]+';
const STATIC_WARP = new RegExp(`^(${MAP_ID}),(\\d+),(\\d+),\\d+\\s+(warp2?)\\s+[^\\t\\s]+\\s+\\d+,\\d+,(${MAP_ID}),(\\d+),(\\d+)`);
const DECLARATION = new RegExp(`^(${MAP_ID}),(\\d+),(\\d+),(\\d+)\\s+script\\s+(.+?)\\s*\\{`);
const FUNCTION_DECLARATION = /^function\s+script\s+([A-Za-z0-9_#]+)\s*\{/i;
const SCRIPT_WARP = new RegExp(`\\bwarp\\s+"(${MAP_ID})"\\s*,\\s*(\\d+)\\s*,\\s*(\\d+)`);
const CALLFUNC = /\bcallfunc\s*(?:\(\s*)?"([A-Za-z0-9_#]+)"([^;\n]*)/gi;
const DIALOGUE_TOKEN = /\b(?:mes|next|select|menu)\b/i;
const VARIABLE_COMPARISON = /(^|[^A-Za-z0-9_])((?:##|#|\$|@|')?[A-Za-z_][A-Za-z0-9_]*\$?)\s*(==|!=|>=|<=|>|<)\s*("[^"]*"|\d+|[A-Za-z_][A-Za-z0-9_]*)/g;
const RESERVED_VARIABLES = new Set([
  'if', 'else', 'switch', 'case', 'return', 'warp', 'mes', 'next', 'select',
  'menu', 'close', 'close2', 'checkquest', 'isbegin_quest', 'countitem',
  'BaseLevel', 'JobLevel', 'Zeny', 'Class', 'true', 'false', 'getarg',
]);

function text(value) {
  return String(value ?? '').trim();
}

function sourcePath(value) {
  return text(value).replaceAll('\\', '/');
}

function mapId(value) {
  return text(value).toLowerCase();
}

function scriptIdentity(raw) {
  const value = text(raw).replace(/\s+\S+,\s*$/, '').replace(/\s*,\s*$/, '');
  const label = value.lastIndexOf('::');
  return text(label >= 0 ? value.slice(label + 2) : value);
}

function pathClass(path) {
  const normalized = sourcePath(path).toLowerCase();
  if (normalized.includes('/airship') || normalized.includes('/airplane')) return 'AIRSHIP';
  if (normalized.includes('/kafras/') || normalized.includes('/warper')) return 'SERVICE_TRANSPORT';
  return null;
}

function namedVariableScope(name) {
  const value = text(name);
  if (value.startsWith('##')) return 'ACCOUNT_GLOBAL';
  if (value.startsWith('#')) return 'ACCOUNT';
  if (value.startsWith('$')) return 'MAP_GLOBAL';
  if (value.startsWith('@')) return 'CHARACTER';
  if (value.startsWith("'")) return 'INSTANCE';
  if (value.startsWith('.')) return 'UNKNOWN';
  return 'CHARACTER';
}

function variableKey(name) {
  return text(name).replace(/^(##|#|\$|@|')/, '').replace(/\$$/, '');
}

function literalValue(value) {
  const raw = text(value);
  if (/^".*"$/.test(raw)) return raw.slice(1, -1);
  if (/^-?\d+$/.test(raw)) return Number(raw);
  return raw;
}

function knownConditions(block) {
  const value = String(block);
  const predicates = [];
  const requirements = {};
  let unknown = false;

  for (const match of value.matchAll(/countitem\s*\(\s*(\d+)\s*\)\s*<\s*(\d+)/gi)) {
    requirements.item = match[1];
    requirements.itemCount = Number(match[2]);
  }
  const zeny = value.match(/Zeny\s*<\s*(\d+)/i);
  if (zeny) requirements.zeny = Number(zeny[1]);
  const base = value.match(/BaseLevel\s*<\s*(\d+)/i);
  if (base) requirements.level = Number(base[1]);
  const job = value.match(/JobLevel\s*<\s*(\d+)/i);
  if (job) requirements.jobLevel = Number(job[1]);
  const classCheck = value.match(/\bClass\s*(==|!=|>=|<=|>|<)\s*(\d+)/i);
  if (classCheck) {
    if (classCheck[1] === '==') predicates.push({ type: 'class', id: Number(classCheck[2]) });
    else unknown = true;
  }

  for (const match of value.matchAll(/\b(?:checkquest|isbegin_quest)\s*\(\s*(\d+)\s*\)\s*(==|!=|>=|<=|>|<)\s*(\d+)/gi)) {
    if (match[2] === '==' || match[2] === '>=') {
      predicates.push({ type: 'quest', id: match[1], state: Number(match[3]), op: match[2] });
    } else {
      unknown = true;
    }
  }

  for (const match of value.matchAll(VARIABLE_COMPARISON)) {
    const name = match[2];
    if (RESERVED_VARIABLES.has(name) || /^(?:countitem|checkquest|isbegin_quest)$/i.test(name)) continue;
    const scope = namedVariableScope(name);
    if (scope === 'UNKNOWN') {
      unknown = true;
      continue;
    }
    predicates.push({
      type: 'named_variable',
      scope,
      key: variableKey(name),
      op: match[3],
      value: literalValue(match[4]),
    });
  }

  if (/\b(?:instance_id|getvariableofnpc)\b|\bsetarray\b|\bgetarraysize\b/i.test(value)) unknown = true;
  if (/\bcountitem\s*\(/i.test(value) && !requirements.item) unknown = true;
  if (/\bZeny\b/i.test(value) && !zeny) unknown = true;
  if (/\bBaseLevel\b/i.test(value) && !base) unknown = true;
  if (/\bJobLevel\b/i.test(value) && !job) unknown = true;
  if (/\bif\b|\bswitch\b/i.test(value) && !predicates.length && !requirements.item && !zeny && !base && !job) unknown = true;

  const authoritative = [
    ...predicates,
    ...(requirements.item ? [{ type: 'item', id: requirements.item, count: requirements.itemCount }] : []),
    ...(requirements.zeny ? [{ type: 'zeny', minimum: requirements.zeny }] : []),
    ...(requirements.level ? [{ type: 'character', field: 'BaseLevel', minimum: requirements.level }] : []),
    ...(requirements.jobLevel ? [{ type: 'character', field: 'JobLevel', minimum: requirements.jobLevel }] : []),
  ];
  if (authoritative.length) requirements.authoritativePredicates = authoritative;
  if (unknown) requirements.authority = 'UNKNOWN';
  return { requirements, unknown, predicates };
}

function classifyScript({ path, block, functionName = null }) {
  const pathKind = pathClass(path);
  if (pathKind === 'AIRSHIP') return 'AIRSHIP';
  if (functionName === 'F_Kafra' || functionName === 'F_KafTele' || functionName === 'F_VoteKafra') return 'SERVICE_TRANSPORT';
  if (pathKind === 'SERVICE_TRANSPORT') return 'SERVICE_TRANSPORT';
  if (SCRIPT_WARP.test(block) && DIALOGUE_TOKEN.test(block)) return 'NPC_DIALOGUE_WARP';
  if (/\b(?:if|else|switch|case)\b/i.test(block)) return 'SCRIPTED_CONDITIONAL_WARP';
  return 'UNRESOLVED_COMPLEX_SCRIPT';
}

function extractionResult({ kind, path, line, map, x, y, destination, toX, toY, npcName, block, caller = null, functionName = null }) {
  const conditions = knownConditions(block);
  const dynamicDialogue = kind === 'SERVICE_TRANSPORT' && functionName && /F_(?:Kafra|KafTele|VoteKafra)/i.test(functionName);
  const hasUnknown = conditions.unknown || (kind === 'SCRIPTED_CONDITIONAL_WARP' && !conditions.requirements.authoritativePredicates);
  const requirements = dynamicDialogue
    ? {}
    : hasUnknown
    ? { ...(conditions.requirements.authoritativePredicates ? { authoritativePredicates: conditions.requirements.authoritativePredicates } : {}), scriptCondition: 'QUEST_OR_JOB_SCRIPT', authority: 'UNKNOWN' }
    : conditions.requirements;
  const interactionMode = kind === 'NPC_DIALOGUE_WARP' || kind === 'SERVICE_TRANSPORT' || kind === 'AIRSHIP'
    ? 'DIALOGUE'
    : kind === 'SCRIPTED_CONDITIONAL_WARP' ? 'SCRIPT' : 'UNRESOLVED';
  const transportType = kind === 'SERVICE_TRANSPORT' || kind === 'NPC_DIALOGUE_WARP'
    ? T.NPC_TRANSPORT
    : kind === 'AIRSHIP' ? T.AIRSHIP : T.SCRIPTED_TRANSFER;
  const metadata = {
    extractionKind: kind,
    entryMap: map,
    x,
    y,
    toX,
    toY,
    interactionMode,
    expectedMap: destination,
    ...(npcName ? { npcName, npcNameSource: caller ? 'rAthena_runtime_caller' : 'rAthena_script_declaration' } : {}),
    ...(functionName ? { functionName, functionCallProvenance: 'caller_npc_to_called_function' } : {}),
    ...(caller ? { caller, callerIdentity: caller.npcName, callerCandidates: [caller] } : {}),
    ...(dynamicDialogue ? { dynamicDialogue: true, dialogueAuthority: 'rAthena_runtime', menuSelection: 'AUTHORITATIVE_RUNTIME_BRANCH' } : {}),
    ...(conditions.predicates.some((predicate) => predicate.type === 'named_variable')
      ? { requiredNamedVariables: conditions.predicates.filter((predicate) => predicate.type === 'named_variable').map(({ scope, key }) => ({ scope, key })) }
      : {}),
    ...(hasUnknown || kind === 'UNRESOLVED_COMPLEX_SCRIPT' ? { requirementAuthority: 'UNKNOWN' } : {}),
  };
  return {
    status: kind === 'UNRESOLVED_COMPLEX_SCRIPT' ? 'MISSING_EXECUTION_SEAM' : 'EXTRACTED',
    ...(kind === 'UNRESOLVED_COMPLEX_SCRIPT' ? { reason: 'dynamic_destination_unresolved' } : {}),
    kind,
    from: map,
    to: destination,
    line,
    source: `${sourcePath(path)}:${line}`,
    npcName: npcName || null,
    requirements,
    metadata,
    edgeType: transportType,
  };
}

function parseBlocks(lines) {
  const blocks = [];
  let current = null;
  let depth = 0;
  const flush = () => {
    if (!current) return;
    blocks.push(current);
    current = null;
    depth = 0;
  };
  for (const [index, raw] of lines.entries()) {
    const line = raw.trim();
    const functionDeclaration = line.match(FUNCTION_DECLARATION);
    const declaration = line.match(DECLARATION);
    if (functionDeclaration) {
      flush();
      current = { type: 'FUNCTION', functionName: functionDeclaration[1], line: index + 1, lines: [raw], warps: [], calls: [] };
      depth = 1;
      continue;
    }
    if (declaration) {
      flush();
      current = { type: 'NPC', map: mapId(declaration[1]), x: Number(declaration[2]), y: Number(declaration[3]), npcName: scriptIdentity(declaration[5]), line: index + 1, lines: [raw], warps: [], calls: [] };
      depth = 1;
      continue;
    }
    const staticWarp = line.match(STATIC_WARP);
    if (staticWarp) {
      flush();
      blocks.push({ type: 'STATIC', line: index + 1, staticWarp });
      continue;
    }
    if (!current) continue;
    current.lines.push(raw);
    for (const call of raw.matchAll(CALLFUNC)) current.calls.push({ functionName: call[1], arguments: text(call[2]).replace(/^,\s*/, ''), line: index + 1 });
    const warp = raw.match(SCRIPT_WARP);
    if (warp) current.warps.push({ line: index + 1, destination: mapId(warp[1]), toX: Number(warp[2]), toY: Number(warp[3]) });
    depth += (raw.match(/{/g) ?? []).length;
    depth -= (raw.match(/}/g) ?? []).length;
    if (depth <= 0) flush();
  }
  flush();
  return blocks;
}

export function extractRathenaTransportMetadata(textValue, source = 'rAthena:script') {
  const path = sourcePath(source);
  const blocks = parseBlocks(String(textValue ?? '').split(/\r?\n/));
  const callersByFunction = new Map();
  for (const block of blocks.filter((item) => item.type === 'NPC')) {
    for (const call of block.calls) {
      const caller = { npcName: block.npcName, map: block.map, x: block.x, y: block.y, functionName: call.functionName, arguments: call.arguments, callLine: call.line };
      const list = callersByFunction.get(call.functionName) ?? [];
      list.push(caller);
      callersByFunction.set(call.functionName, list);
    }
  }
  const records = [];
  for (const block of blocks) {
    if (block.type === 'STATIC') {
      const match = block.staticWarp;
      records.push({
        status: 'EXTRACTED', kind: 'STATIC_WARP', from: mapId(match[1]), to: mapId(match[5]), line: block.line,
        source: `${path}:${block.line}`, npcName: null, requirements: {},
        metadata: { extractionKind: 'STATIC_WARP', entryMap: mapId(match[1]), x: Number(match[2]), y: Number(match[3]), toX: Number(match[6]), toY: Number(match[7]), interactionMode: 'WALK_PORTAL', expectedMap: mapId(match[5]) },
        edgeType: T.PORTAL,
      });
      continue;
    }
    if (!block.warps.length) {
      const blockText = block.lines.join('\n');
      if (!/\bwarp\b/i.test(blockText)) continue;
      const kind = 'UNRESOLVED_COMPLEX_SCRIPT';
      const callers = block.type === 'FUNCTION' ? (callersByFunction.get(block.functionName) ?? []) : [null];
      for (const caller of (callers.length ? callers : [null])) {
        const result = extractionResult({
          kind, path, line: block.line, map: caller?.map ?? block.map, x: caller?.x ?? block.x, y: caller?.y ?? block.y,
          destination: '', toX: null, toY: null,
          npcName: caller?.npcName ?? (block.type === 'NPC' ? block.npcName : null), block: blockText,
          caller, functionName: block.functionName,
        });
        result.reason = 'dynamic_destination_unresolved';
        result.metadata.dynamicDestination = true;
        if (block.type === 'FUNCTION' && !caller) result.status = 'MISSING_EXECUTION_SEAM';
        records.push(result);
      }
      continue;
    }
    const blockText = block.lines.join('\n');
    const kind = classifyScript({ path, block: blockText, functionName: block.functionName });
    const hasDynamicDestination = /\bwarp2?\s+(?!")/i.test(blockText);
    const callers = block.type === 'FUNCTION' ? (callersByFunction.get(block.functionName) ?? []) : [null];
    for (const caller of (callers.length ? callers : [null])) {
      for (const warp of block.warps) {
        const result = extractionResult({
          kind, path, line: warp.line, map: caller?.map ?? block.map, x: caller?.x ?? block.x, y: caller?.y ?? block.y,
          destination: warp.destination, toX: warp.toX, toY: warp.toY,
          npcName: caller?.npcName ?? (block.type === 'NPC' ? block.npcName : null), block: blockText,
          caller, functionName: block.functionName,
        });
        if (hasDynamicDestination) {
          result.status = 'MISSING_EXECUTION_SEAM';
          result.reason = 'dynamic_destination_unresolved';
          result.metadata.dynamicDestination = true;
        }
        if (block.type === 'FUNCTION' && !caller) result.status = 'MISSING_EXECUTION_SEAM';
        records.push(result);
      }
    }
  }
  return records;
}

export function extractRathenaTransportEdges(textValue, source = 'rAthena:script') {
  return extractRathenaTransportMetadata(textValue, source)
    .filter((record) => record.status === 'EXTRACTED')
    .map((record) => createCanonicalEdge({ from: record.from, to: record.to, type: record.edgeType, source: record.source, authority: 'rAthena', requirements: record.requirements, metadata: record.metadata }));
}

export function metadataIndex(records = []) {
  const index = new Map();
  for (const record of records) {
    const current = index.get(record.source);
    const metadata = { ...(record.metadata ?? {}), edgeType: record.edgeType ?? null, requirements: record.requirements ?? {} };
    if (!current) {
      index.set(record.source, metadata);
      continue;
    }
    const candidates = [
      ...(current.callerCandidates ?? (current.caller ? [current.caller] : [])),
      ...(metadata.callerCandidates ?? (metadata.caller ? [metadata.caller] : [])),
    ];
    const uniqueCandidates = [...new Map(candidates.map((candidate) => [`${candidate.map}:${candidate.npcName}:${candidate.callLine}`, candidate])).values()];
    const requiredVariables = [...new Map([
      ...(current.requiredNamedVariables ?? []),
      ...(metadata.requiredNamedVariables ?? []),
    ].map((variable) => [`${variable.scope}:${variable.key}`, variable])).values()];
    index.set(record.source, {
      ...current,
      ...metadata,
      callerCandidates: uniqueCandidates.length ? uniqueCandidates : undefined,
      requiredNamedVariables: requiredVariables.length ? requiredVariables : undefined,
      dynamicDialogue: Boolean(current.dynamicDialogue || metadata.dynamicDialogue),
    });
  }
  return index;
}

export function normalizeCoarseQuestOrJobScript({ sourceText, sourcePath: path = 'rAthena:script' } = {}) {
  const records = extractRathenaTransportMetadata(sourceText, path);
  const unknown = records.some((record) => record.requirements?.authority === 'UNKNOWN' || record.kind === 'UNRESOLVED_COMPLEX_SCRIPT');
  if (unknown) return { status: 'UNKNOWN', requirementAuthority: 'UNKNOWN', requirements: { scriptCondition: 'QUEST_OR_JOB_SCRIPT', authority: 'UNKNOWN' } };
  const requirements = records.flatMap((record) => Object.entries(record.requirements ?? {}));
  return { status: 'NORMALIZED', requirementAuthority: 'rAthena', requirements: Object.fromEntries(requirements) };
}
