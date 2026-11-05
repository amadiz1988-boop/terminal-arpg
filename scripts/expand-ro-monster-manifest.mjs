#!/usr/bin/env node
// S8：出生點 ∪ 召喚怪的全量清單，並把新怪追加進 public/ro/client/monsters/manifest.json。
// 既有 127 筆（有 output webp 的條目）不改。新條目的 SHA-256 是 ro-client-full
// extract/raw 的檔案位元組（與 data0.grf 解壓後相同；extract-ro-monster-actions.ps1 會再核一次）。
// 路徑照 Legacy DBManager.js getBodyPath（:1446-1551），不用 MonsterTable 的替代怪。
// monsters.json 有圖而 MonsterTable 沒有該 id 時，用該筆自己的 sprite，不拿別隻。
//
// node scripts/expand-ro-monster-manifest.mjs --write|--check
// 可選：--native <rathena> --client <ro-client-full> --monster-table <MonsterTable.js>
//       --skill-ids <mob-skill-ids.txt>
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { decodeAct } from './lib/ro-client-image.mjs';

const repo = path.join(import.meta.dirname, '..');
const LEGACY_SHA = '74e32ecf9f5f3732aea74c8093198707c021bb89b6c51ba88f7617c0a7210e38';
const LEGACY_COUNT = 127;
const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');

const RACE = { Formless: '無形', Undead: '不死', Brute: '動物', Plant: '植物', Insect: '昆蟲', Fish: '魚類', Demon: '惡魔', DemiHuman: '人形', Angel: '天使', Dragon: '龍' };
const SIZE = { Small: '小型', Medium: '中型', Large: '大型' };
const ELEMENT = { Neutral: '無', Water: '水', Earth: '地', Fire: '火', Wind: '風', Poison: '毒', Holy: '聖', Shadow: '暗', Ghost: '念', Undead: '不死' };
const MONSTER_DIR = 'data/sprite/\uBAAC\uC2A4\uD130/';
const NPC_DIR = 'data/sprite/npc/';
const HOMUN_DIR = 'data/sprite/homun/';
const MERC_DIR = 'data/sprite/\uC778\uAC04\uC871/\uBAB8\uD1B5/';

const isNPC = (id) => (id > 45 && id < 130) || (id >= 401 && id < 1000) || (id >= 10001 && id < 19999) || (id > 22300 && id < 22313) || id === 32767 || id === -1;
const isMercenary = (id) => id >= 6017 && id <= 6046;
const isHomunculus = (id) => (id >= 6001 && id <= 6016) || (id >= 6048 && id <= 6052);
const isPlayer = (id) => (id >= 0 && id < 45) || (id >= 4001 && id <= 4361) || id === 4294967294;

function arg(name, fallback) {
  const index = process.argv.indexOf(name);
  return index > 0 && process.argv[index + 1] ? process.argv[index + 1] : fallback;
}

function gitText(native, args) {
  return execFileSync('git', ['-C', native, ...args], { encoding: 'utf8', maxBuffer: 256 * 1024 * 1024, windowsHide: true });
}

function unescapeMonsterName(raw) {
  const bytes = [];
  for (let i = 0; i < raw.length; i += 1) {
    if (raw[i] !== '\\') { bytes.push(raw.charCodeAt(i)); continue; }
    const next = raw[++i];
    if (next === 'x') { bytes.push(Number.parseInt(raw.slice(i + 1, i + 3), 16)); i += 2; continue; }
    if (next === 'u') { bytes.push(Number.parseInt(raw.slice(i + 1, i + 5), 16)); i += 4; continue; }
    if (next === '\\') { bytes.push(0x5c); continue; }
    bytes.push(next ? next.charCodeAt(0) : 0x5c);
  }
  if (bytes.some((value) => value >= 0x80) && bytes.every((value) => value < 256)) {
    return new TextDecoder('euc-kr').decode(Uint8Array.from(bytes));
  }
  return String.fromCharCode(...bytes);
}

function parseMonsterTable(text) {
  const table = new Map();
  for (const line of text.split(/\n/)) {
    const match = /^\t(\d+):\s*'([^']*)'/.exec(line);
    if (match) table.set(Number(match[1]), unescapeMonsterName(match[2]));
  }
  return table;
}

function parseMobDb(text) {
  const map = new Map();
  let current = null;
  for (const line of text.split(/\n/)) {
    const id = /^-\s+Id:\s*(\d+)/.exec(line);
    if (id) { current = { id: Number(id[1]) }; map.set(current.id, current); continue; }
    if (!current) continue;
    const field = /^\s+(AegisName|Name|Level|Race|Size|Element|ElementLevel):\s*(.+?)\s*$/.exec(line);
    if (!field) continue;
    current[field[1]] = field[2].replace(/^['"]|['"]$/g, '');
  }
  return map;
}

function parseSpawns(grepText) {
  const ids = new Set();
  const maps = new Set();
  const row = /^([^\s,]+),\d+,\d+(?:,\d+,\d+)?\s+(?:boss_)?monster\s+[^\t]*\t(\d+)/;
  for (const rawLine of grepText.split(/\n/)) {
    const content = /^origin\/main:npc\/re\/mobs\/[^:]+:\d+:(.*)$/.exec(rawLine.replace(/\r$/, ''));
    if (!content) continue;
    const match = row.exec(content[1]);
    if (!match) continue;
    const id = Number(match[2]);
    if (id <= 0) continue;
    ids.add(id);
    maps.add(match[1]);
  }
  return { ids, maps };
}

function parseSkillIds(text) {
  const ids = new Set();
  for (const line of text.split(/\n/)) {
    const id = Number(line.trim());
    if (Number.isInteger(id) && id > 0) ids.add(id);
  }
  return ids;
}

function indexClient(clientRoot) {
  const text = readFileSync(path.join(clientRoot, 'MANIFEST.csv'), 'utf8');
  const byPath = new Map();
  for (const rawLine of text.split(/\n/)) {
    const line = rawLine.replace(/\r$/, '');
    if (!line || line.startsWith('cp949_b64,')) continue;
    const column = line.split(',');
    if (column[3] !== 'data0.grf') continue;
    const utf8 = column[1];
    if (!utf8 || (!utf8.endsWith('.act') && !utf8.endsWith('.spr'))) continue;
    const row = { utf8, safe: column[2], source: column[3], sha: column[5], assumedWinner: column[9] === '1' };
    const key = utf8.toLowerCase();
    if (!byPath.has(key)) byPath.set(key, []);
    byPath.get(key).push(row);
  }
  return byPath;
}

function pickRow(rows) {
  return rows.find((row) => row.assumedWinner) ?? rows[0];
}

function rawFile(clientRoot, row) {
  return path.join(clientRoot, 'extract', 'raw', row.source.replace(/\.grf$/, ''), ...row.safe.split('\\'));
}

function fileBase(spritePath) {
  return spritePath.split(/[/\\]/).pop().replace(/\.(act|spr)$/i, '').toLowerCase();
}

function legacyTarget(id, table) {
  if (id === 45 || id === 111 || id === 139 || id === 2337) return { missing: 'not-visible' };
  if (isPlayer(id)) return { missing: 'player' };
  if (isNPC(id)) {
    const name = table.get(id);
    return name ? { dir: NPC_DIR, file: name.toLowerCase(), resource: name } : { missing: 'no-monster-table' };
  }
  if (isMercenary(id)) {
    const name = table.get(id);
    return name ? { dir: MERC_DIR, file: name, resource: name } : { missing: 'no-monster-table' };
  }
  if (isHomunculus(id)) {
    const name = table.get(id);
    return name ? { dir: HOMUN_DIR, file: name.toLowerCase(), resource: name } : { missing: 'no-monster-table' };
  }
  const name = table.get(id);
  return name ? { dir: MONSTER_DIR, file: name.toLowerCase(), resource: name } : { missing: 'no-monster-table' };
}

function resolvePair(id, table, indexEntry, byPath) {
  const target = legacyTarget(id, table);
  const indexedAct = indexEntry?.sprite?.actPath ?? '';
  const indexedSpr = indexEntry?.sprite?.sprPath ?? '';
  if (target.missing && !indexedAct) return { missing: target.missing };
  let actLogical = target.missing ? '' : `${target.dir}${target.file}.act`;
  let sprLogical = target.missing ? '' : `${target.dir}${target.file}.spr`;
  if (target.missing && indexedAct) {
    actLogical = indexedAct;
    sprLogical = indexedSpr;
  } else if (indexedAct && fileBase(indexedAct) !== fileBase(actLogical)) {
    return { missing: 'path-conflict', detail: `MonsterTable ${actLogical} vs monsters.json ${indexedAct}` };
  }
  const actRows = byPath.get(actLogical.replaceAll('/', '\\').toLowerCase());
  const sprRows = byPath.get(sprLogical.replaceAll('/', '\\').toLowerCase());
  if (!actRows?.length || !sprRows?.length) {
    return { missing: 'not-in-data0', detail: actLogical || indexedAct || target.missing };
  }
  return { act: pickRow(actRows), spr: pickRow(sprRows), resource: target.resource || fileBase(actRows[0].utf8) };
}

function identityOf(id, indexEntry, mob, names, mapping) {
  const aegis = indexEntry?.aegisName || mob?.AegisName || mapping?.aegisName || '';
  const zh = indexEntry?.canonicalZhHant || indexEntry?.zhHantName || names[aegis] || '';
  const en = indexEntry?.enName || mob?.Name || '';
  const level = indexEntry?.level ?? (mob?.Level != null ? Number(mob.Level) : undefined);
  const race = indexEntry?.race || (mob?.Race ? RACE[mob.Race] ?? mob.Race : undefined);
  const size = indexEntry?.size || (mob?.Size ? SIZE[mob.Size] ?? mob.Size : undefined);
  const element = indexEntry?.element || (mob?.Element ? `${ELEMENT[mob.Element] ?? mob.Element} ${mob.ElementLevel || 1}` : undefined);
  return { aegis, zh, en, level, race, size, element, line: mapping?.clientMappingLine };
}

function entryKey(aegis, id, used) {
  let base = (aegis || `mob_${id}`).toLowerCase().replace(/[^a-z0-9_]+/g, '_').replace(/^_+|_+$/g, '');
  if (!base) base = `mob_${id}`;
  if (!used.has(base)) return base;
  const alt = `${base}_${id}`;
  if (used.has(alt)) throw new Error(`manifest key 衝突 ${alt}`);
  return alt;
}

function sprVersion(bytes) {
  if (bytes.toString('ascii', 0, 2) !== 'SP') throw new Error('SPR 標頭不符');
  return bytes[2] / 10 + bytes[3];
}

function buildEntry(id, pair, who, clientRoot, used) {
  const actBytes = readFileSync(rawFile(clientRoot, pair.act));
  const sprBytes = readFileSync(rawFile(clientRoot, pair.spr));
  const actSha = sha256(actBytes);
  const sprSha = sha256(sprBytes);
  if (actSha !== pair.act.sha || sprSha !== pair.spr.sha) {
    return { missing: 'hash-mismatch', detail: pair.act.utf8 };
  }
  const act = decodeAct(actBytes);
  const key = entryKey(who.aegis || pair.resource, id, used);
  const entry = {
    key,
    mobId: id,
    aegisName: who.aegis || pair.resource || key.toUpperCase(),
    resourceName: pair.resource,
    zhHantName: who.zh || who.en || pair.resource || key,
    enName: who.en || who.aegis || key,
    ...(who.level != null && Number.isFinite(who.level) ? { level: who.level } : {}),
    ...(who.race ? { race: who.race } : {}),
    ...(who.size ? { size: who.size } : {}),
    ...(who.element ? { element: who.element } : {}),
    ...(who.line ? { clientMappingLine: who.line } : {}),
    actContainer: 'data0.grf',
    sprContainer: 'data0.grf',
    source: {
      container: 'data0.grf',
      act: pair.act.utf8.replaceAll('\\', '/'),
      spr: pair.spr.utf8.replaceAll('\\', '/'),
      actSha256: actSha,
      sprSha256: sprSha,
    },
    actVersion: act.version,
    sprVersion: sprVersion(sprBytes),
    directionCount: Math.min(8, act.actions.length),
    idleFrameCounts: act.actions.slice(0, 8).map((action) => action.frames.length),
    idleFrameDelayMs: act.actions[0]?.delay ?? null,
  };
  return { entry };
}

function formatEntry(entry, nl) {
  const lines = JSON.stringify(entry, null, 2).split('\n');
  lines[0] = `  ${JSON.stringify(entry.key)}: {`;
  for (let i = 1; i < lines.length; i += 1) lines[i] = `  ${lines[i]}`;
  return lines.join(nl);
}

function legacyHash(manifest) {
  const rows = Object.entries(manifest).filter(([, entry]) => entry.output).sort((a, b) => a[0].localeCompare(b[0]));
  return { count: rows.length, sha: sha256(JSON.stringify(rows)) };
}

function renderRoster(roster) {
  return `${JSON.stringify(roster, null, 2)}\n`;
}

function assembleManifest(original, entries) {
  const nl = original.includes('\r\n') ? '\r\n' : '\n';
  const text = original.replace(/\s*$/, '');
  if (!text.endsWith('}')) throw new Error('manifest 結尾不是物件');
  const head = text.slice(0, -1).replace(/\s*$/, '');
  const body = entries.map((entry) => formatEntry(entry, nl)).join(`,${nl}`);
  return body ? `${head},${nl}${body}${nl}}${nl}` : `${text}${nl}`;
}

function loadInputs() {
  const native = arg('--native', 'C:/Users/Administrator/source/ghost-island-rathena');
  const client = arg('--client', 'E:/codex-task-data/ro-client-full');
  const tablePath = arg('--monster-table', 'E:/codex-task-data/upstream/roBrowserLegacy/src/DB/Monsters/MonsterTable.js');
  const skillPath = arg('--skill-ids', 'E:/codex-task-data/g211-odin-fx-plan/evidence/mob-skill-ids.txt');
  const manifestPath = path.join(repo, 'public/ro/client/monsters/manifest.json');
  const rosterPath = path.join(repo, 'docs/ro-asset-index/odin-mob-roster.json');
  const original = readFileSync(manifestPath, 'utf8');
  const manifest = JSON.parse(original);
  const legacy = legacyHash(manifest);
  if (legacy.count !== LEGACY_COUNT || legacy.sha !== LEGACY_SHA) {
    throw new Error(`既有 manifest 被改過 count=${legacy.count} sha=${legacy.sha}`);
  }
  const spawns = parseSpawns(gitText(native, ['grep', '-n', 'monster', 'origin/main', '--', 'npc/re/mobs']));
  const skills = parseSkillIds(readFileSync(skillPath, 'utf8'));
  const full = new Set([...spawns.ids, ...skills]);
  return {
    client, manifestPath, rosterPath, original, manifest, spawns, skills, full,
    table: parseMonsterTable(readFileSync(tablePath, 'utf8')),
    mobs: parseMobDb(gitText(native, ['show', 'origin/main:db/re/mob_db.yml'])),
    names: JSON.parse(readFileSync(path.join(repo, 'public/ro/data/monster-names-tw.json'), 'utf8')).names ?? {},
    index: new Map(JSON.parse(readFileSync(path.join(repo, 'docs/ro-asset-index/monsters.json'), 'utf8')).entries.map((entry) => [entry.mobId, entry])),
    mappings: new Map(JSON.parse(readFileSync(path.join(repo, '.agents/skills/ro-asset-index/references/dashboard-monster-jobname-mappings.json'), 'utf8')).entries.map((entry) => [entry.mobId, entry])),
    byPath: indexClient(client),
  };
}

function expand(input) {
  const legacyIds = new Set();
  const used = new Set();
  for (const [key, entry] of Object.entries(input.manifest)) {
    if (!entry.output) continue;
    legacyIds.add(entry.mobId);
    used.add(key);
  }
  const missing = [];
  const added = [];
  for (const id of [...input.full].sort((a, b) => a - b)) {
    if (legacyIds.has(id)) continue;
    const pair = resolvePair(id, input.table, input.index.get(id), input.byPath);
    if (pair.missing) {
      missing.push({ mobId: id, reason: pair.missing, ...(pair.detail ? { detail: pair.detail } : {}) });
      continue;
    }
    let built;
    try {
      built = buildEntry(id, pair, identityOf(id, input.index.get(id), input.mobs.get(id), input.names, input.mappings.get(id)), input.client, used);
    } catch (error) {
      missing.push({ mobId: id, reason: 'decode-failed', detail: error.message });
      continue;
    }
    if (built.missing) { missing.push({ mobId: id, reason: built.missing, ...(built.detail ? { detail: built.detail } : {}) }); continue; }
    used.add(built.entry.key);
    added.push(built.entry);
  }
  const roster = {
    schema: 'odin-mob-roster-1',
    pathRule: 'Legacy DBManager.js getBodyPath :1446-1551；不使用 MonsterTable[1001]/[46]/[1002] 替代。表內沒有的 id 才用 monsters.json 該筆自己的 sprite。',
    spawnMobIds: input.spawns.ids.size,
    spawnMaps: input.spawns.maps.size,
    skillMobIds: input.skills.size,
    fullCount: input.full.size,
    preservedManifestEntries: LEGACY_COUNT,
    legacyManifestSha256: LEGACY_SHA,
    addedManifestEntries: added.length,
    missingCount: missing.length,
    ids: [...input.full].sort((a, b) => a - b),
    missing,
  };
  return { added, roster };
}

function sameEntry(actual, expected) {
  return JSON.stringify(actual) === JSON.stringify(expected);
}

function main() {
  const mode = process.argv[2];
  if (!['--write', '--check'].includes(mode)) throw new Error('用法：--write 或 --check');
  const input = loadInputs();
  const { added, roster } = expand(input);
  const rosterText = renderRoster(roster);
  const existingAdded = Object.values(input.manifest).filter((entry) => !entry.output);
  const expectedById = new Map(added.map((entry) => [entry.mobId, entry]));
  const problems = [];
  if (existingAdded.length !== added.length) problems.push(`追加筆數 ${existingAdded.length} != ${added.length}`);
  for (const entry of existingAdded) {
    const expected = expectedById.get(entry.mobId);
    if (!expected || !sameEntry(entry, expected)) problems.push(`條目漂移 mob ${entry.mobId}`);
  }
  if (mode === '--check') {
    let current = '';
    try { current = readFileSync(input.rosterPath, 'utf8').replace(/\r\n/g, '\n'); } catch { current = ''; }
    if (current !== rosterText) problems.push('roster 漂移');
    if (problems.length) throw new Error(problems.join('\n'));
  } else if (existingAdded.length === 0) {
    writeFileSync(input.manifestPath, assembleManifest(input.original, added));
    writeFileSync(input.rosterPath, rosterText);
  } else if (problems.length) {
    throw new Error(problems.join('\n'));
  } else {
    writeFileSync(input.rosterPath, rosterText);
  }
  const reasons = {};
  for (const row of roster.missing) reasons[row.reason] = (reasons[row.reason] ?? 0) + 1;
  console.log(JSON.stringify({
    mode: mode.slice(2), spawnMobIds: roster.spawnMobIds, spawnMaps: roster.spawnMaps,
    skillMobIds: roster.skillMobIds, fullCount: roster.fullCount, added: roster.addedManifestEntries,
    missing: roster.missingCount, reasons,
  }));
}

try { main(); } catch (error) { console.error(error.message); process.exitCode = 1; }
