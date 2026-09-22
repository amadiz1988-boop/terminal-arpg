// Conservative rAthena transport script extractor.
//
// Straightforward source patterns are emitted as metadata. Conditional or
// indirect scripts retain UNKNOWN authority and cannot become executable edges.

import { CANONICAL_EDGE_TYPE as T, createCanonicalEdge } from './canonical-route-model.mjs';

const MAP_ID = '[A-Za-z0-9_@-]+';
const STATIC_WARP = new RegExp(`^(${MAP_ID}),(\\d+),(\\d+),\\d+\\s+(warp2?)\\s+[^\\t\\s]+\\s+\\d+,\\d+,(${MAP_ID}),(\\d+),(\\d+)`);
const DECLARATION = new RegExp(`^(${MAP_ID}),(\\d+),(\\d+),(\\d+)\\s+script\\s+(.+?)\\s*\\{`);
const SCRIPT_WARP = new RegExp(`\\bwarp\\s+"(${MAP_ID})"\\s*,\\s*(\\d+)\\s*,\\s*(\\d+)`);
const CONDITION_TOKEN = /\b(?:if|else|switch|case|checkquest|countitem|Zeny|BaseLevel|JobLevel|instance_id|getvariableofnpc|getarg)\b|\$[A-Za-z_][A-Za-z0-9_]*/;
const DIALOGUE_TOKEN = /\b(?:mes|next|select|menu|close|close2)\b/;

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
  const value = text(raw).replace(/\s+[-\d]+\s*,\s*$/, '').replace(/\s*,\s*$/, '');
  const label = value.lastIndexOf('::');
  return text(label >= 0 ? value.slice(label + 2) : value.split(/\s+/)[0]);
}

function pathClass(path) {
  const normalized = sourcePath(path).toLowerCase();
  if (normalized.includes('/airship') || normalized.includes('/airplane')) return 'AIRSHIP';
  if (normalized.includes('/kafras/') || normalized.includes('/warper')) return 'SERVICE_TRANSPORT';
  return null;
}

function knownConditions(block) {
  const value = String(block);
  const requirements = {};
  let unknown = false;
  const itemChecks = [...value.matchAll(/countitem\s*\(\s*(\d+)\s*\)\s*<\s*(\d+)/gi)];
  for (const match of itemChecks) requirements.item = match[1], requirements.itemCount = Number(match[2]);
  const zeny = value.match(/Zeny\s*<\s*(\d+)/i);
  if (zeny) requirements.zeny = Number(zeny[1]);
  const base = value.match(/BaseLevel\s*<\s*(\d+)/i);
  if (base) requirements.level = Number(base[1]);
  const job = value.match(/JobLevel\s*<\s*(\d+)/i);
  if (job) requirements.jobLevel = Number(job[1]);
  if (/\bcountitem\s*\(/i.test(value) && !itemChecks.length) unknown = true;
  if (/\bZeny\b/i.test(value) && !zeny) unknown = true;
  if (/\bBaseLevel\b/i.test(value) && !base) unknown = true;
  if (/\bJobLevel\b/i.test(value) && !job) unknown = true;
  if (/\bif\b/i.test(value) && !itemChecks.length && !zeny && !base && !job) unknown = true;
  if (/\b(?:checkquest|instance_id|getvariableofnpc)\b|\$[A-Za-z_][A-Za-z0-9_]*/i.test(value)) unknown = true;
  return { requirements, unknown };
}

function classifyScript({ path, block }) {
  const pathKind = pathClass(path);
  if (pathKind === 'AIRSHIP') return 'AIRSHIP';
  if (pathKind === 'SERVICE_TRANSPORT') return 'SERVICE_TRANSPORT';
  if (CONDITION_TOKEN.test(block)) return 'SCRIPTED_CONDITIONAL_WARP';
  if (DIALOGUE_TOKEN.test(block)) return 'NPC_DIALOGUE_WARP';
  return 'UNRESOLVED_COMPLEX_SCRIPT';
}

function extractionResult({ kind, path, line, map, x, y, destination, toX, toY, npcName, block }) {
  const conditions = knownConditions(block);
  const hasUnknown = kind === 'SCRIPTED_CONDITIONAL_WARP' && conditions.unknown;
  const requirements = hasUnknown
    ? { scriptCondition: 'QUEST_OR_JOB_SCRIPT', authority: 'UNKNOWN' }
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
    ...(npcName && kind !== 'SCRIPTED_CONDITIONAL_WARP' ? { npcName, npcNameSource: 'rAthena_script_declaration' } : {}),
    ...(hasUnknown || kind === 'UNRESOLVED_COMPLEX_SCRIPT' ? { requirementAuthority: 'UNKNOWN' } : {}),
  };
  return {
    status: kind === 'UNRESOLVED_COMPLEX_SCRIPT' ? 'MISSING_EXECUTION_SEAM' : 'EXTRACTED',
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

export function extractRathenaTransportMetadata(textValue, source = 'rAthena:script') {
  const path = sourcePath(source);
  const lines = String(textValue ?? '').split(/\r?\n/);
  const records = [];
  let current = null;
  const flush = () => {
    if (!current) return;
    const block = current.lines.join('\n');
    const kind = classifyScript({ path, block });
    for (const warp of current.warps) {
      records.push(extractionResult({
        kind,
        path,
        line: warp.line,
        map: current.map,
        x: current.x,
        y: current.y,
        destination: warp.destination,
        toX: warp.toX,
        toY: warp.toY,
        npcName: current.npcName,
        block,
      }));
    }
    current = null;
  };
  let depth = 0;
  for (const [index, raw] of lines.entries()) {
    const line = raw.trim();
    const declaration = line.match(DECLARATION);
    if (declaration) {
      flush();
      current = {
        map: mapId(declaration[1]),
        x: Number(declaration[2]),
        y: Number(declaration[3]),
        npcName: scriptIdentity(declaration[5]),
        lines: [raw],
        warps: [],
      };
      depth = 1;
      continue;
    }
    const staticWarp = line.match(STATIC_WARP);
    if (staticWarp) {
      records.push({
        status: 'EXTRACTED',
        kind: 'STATIC_WARP',
        from: mapId(staticWarp[1]),
        to: mapId(staticWarp[5]),
        line: index + 1,
        source: `${path}:${index + 1}`,
        npcName: null,
        requirements: {},
        metadata: {
          extractionKind: 'STATIC_WARP',
          entryMap: mapId(staticWarp[1]),
          x: Number(staticWarp[2]),
          y: Number(staticWarp[3]),
          toX: Number(staticWarp[6]),
          toY: Number(staticWarp[7]),
          interactionMode: 'WALK_PORTAL',
          expectedMap: mapId(staticWarp[5]),
        },
        edgeType: T.PORTAL,
      });
      continue;
    }
    if (!current) continue;
    current.lines.push(raw);
    const warp = raw.match(SCRIPT_WARP);
    if (warp) current.warps.push({ line: index + 1, destination: mapId(warp[1]), toX: Number(warp[2]), toY: Number(warp[3]) });
    depth += (raw.match(/{/g) ?? []).length;
    depth -= (raw.match(/}/g) ?? []).length;
    if (depth <= 0) flush();
  }
  flush();
  return records;
}

export function extractRathenaTransportEdges(textValue, source = 'rAthena:script') {
  return extractRathenaTransportMetadata(textValue, source)
    .filter((record) => record.status === 'EXTRACTED')
    .map((record) => createCanonicalEdge({
      from: record.from,
      to: record.to,
      type: record.edgeType,
      source: record.source,
      authority: 'rAthena',
      requirements: record.requirements,
      metadata: record.metadata,
    }));
}

export function metadataIndex(records = []) {
  return new Map(records.map((record) => [record.source, {
    ...(record.metadata ?? {}),
    requirements: record.requirements ?? {},
  }]));
}

export function normalizeCoarseQuestOrJobScript({ sourceText, sourcePath: path = 'rAthena:script' } = {}) {
  const records = extractRathenaTransportMetadata(sourceText, path);
  const unknown = records.some((record) => record.requirements?.authority === 'UNKNOWN' || record.kind === 'UNRESOLVED_COMPLEX_SCRIPT');
  if (unknown) return { status: 'UNKNOWN', requirementAuthority: 'UNKNOWN', requirements: { scriptCondition: 'QUEST_OR_JOB_SCRIPT', authority: 'UNKNOWN' } };
  const requirements = records.flatMap((record) => Object.entries(record.requirements ?? {}));
  return { status: 'NORMALIZED', requirementAuthority: 'rAthena', requirements: Object.fromEntries(requirements) };
}
