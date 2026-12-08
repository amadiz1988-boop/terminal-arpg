#!/usr/bin/env node
// CI-824-TW World Tree service NPC generator (template priced-command-service@1).
// Default is a dry-run that lists every file it would create or update. --execute
// writes; --check exits 1 when generated outputs are stale. It never reloads NPCs,
// restarts services, deploys, or edits runtime config / allowlists.
import {createHash} from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath, pathToFileURL} from 'node:url';

export const GENERATOR = 'world-tree-service-gen';
export const GENERATOR_VERSION = 1;
export const SCHEMA = 'ghost-island-world-tree-service/1';
export const TEMPLATE_ID = 'priced-command-service@1';
export const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const CONFIG_DIR = 'ops/ro-stack/world-tree-services/services';
const TEMPLATE_DIR = 'ops/ro-stack/world-tree-services/templates';
export const WEB_PATHS = Object.freeze({registry: 'ops/ro-stack/dashboard/world-tree/registry.generated.mjs',
  index: 'ops/ro-stack/dashboard/index.html', dashboard: 'ops/ro-stack/dashboard.mjs',
  handlers: 'ops/ro-stack/dashboard/world-tree/handlers', tests: 'scripts'});
export const NATIVE_PATHS = Object.freeze({hub: 'tools/shared-service-hub/hub.json',
  header: 'src/map/persistent_agent_service_hub_registry.generated.hpp', npc: 'npc/custom/g8l_hub_services.generated.txt',
  constants: 'src/map/script_constants.hpp', commands: 'conf/persistent_agent_commands.json', npcRoot: 'npc'});
const DEFAULT_HUB = {internalName: 'g8l_hub', geometry: {width: 400, height: 400}, arrival: {x: 200, y: 170}, services: []};
const BLOCKS = ['tabs', 'panels', 'scripts'];
const MAX_ZENY = 2147483647;
const BASE_KEYS = ['action', 'commandId', 'expectedRevision', 'npcName', 'targetMap', 'inventoryGeneration'];
const sha = s => createHash('sha256').update(s).digest('hex');
const norm = s => s.replace(/\r\n/g, '\n');
const stable = v => JSON.stringify(v, (k, x) => x && typeof x === 'object' && !Array.isArray(x)
  ? Object.fromEntries(Object.keys(x).sort().map(n => [n, x[n]])) : x);
const int = (x, min, max) => Number.isSafeInteger(x) && x >= min && x <= max;
const rel = p => p.split(path.sep).join('/');
const html = s => s.replace(/[&<>"]/g, c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;'})[c]);
const availabilityOf = s => s.open !== 'ENABLED' ? 'DISABLED' : s.fee.status === 'SET' ? 'OPEN' : 'FEE_PENDING';

// ---------------------------------------------------------------- config
const COMMON_KEYS = ['schema', 'serviceId', 'wiring', 'environment', 'npcId', 'displayName', 'title', 'order', 'sprite', 'position', 'open', 'fee'];
const TEMPLATE_KEYS = [...COMMON_KEYS, 'template', 'handler', 'dialogue', 'params'];
export function validateConfig(raw, file, errors) {
  const e = (code, detail = '') => errors.push({code, file, detail});
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) { e('CONFIG_NOT_OBJECT'); return null; }
  const template = raw.wiring === 'TEMPLATE';
  if (!['TEMPLATE', 'LEGACY_MANUAL'].includes(raw.wiring)) e('WIRING_INVALID', raw.wiring);
  const allowed = template ? TEMPLATE_KEYS : COMMON_KEYS;
  for (const k of Object.keys(raw)) if (!allowed.includes(k)) e('CONFIG_FIELD_UNKNOWN', k);
  for (const k of allowed) if (!(k in raw)) e('CONFIG_FIELD_MISSING', k);
  if (raw.schema !== SCHEMA) e('SCHEMA_INVALID', raw.schema);
  if (typeof raw.serviceId !== 'string' || !/^[a-z][a-z0-9_]{2,30}$/.test(raw.serviceId)) e('SERVICE_ID_INVALID', raw.serviceId);
  if (path.basename(file, '.json') !== raw.serviceId && !path.basename(file, '.json').startsWith(raw.serviceId)) e('FILE_NAME_MISMATCH', 'file name must start with serviceId');
  if (!['PRODUCTION', 'TEST_ONLY'].includes(raw.environment)) e('ENVIRONMENT_INVALID', raw.environment);
  if (typeof raw.npcId !== 'string' || !/^#?[A-Za-z][A-Za-z0-9_]{2,21}$/.test(raw.npcId)) e('NPC_ID_INVALID', raw.npcId);
  if (template ? typeof raw.displayName !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9 .'&-]{0,22}$/.test(raw.displayName)
    : raw.displayName !== null && (typeof raw.displayName !== 'string' || !raw.displayName)) e('DISPLAY_NAME_INVALID', raw.displayName);
  if (typeof raw.title !== 'string' || !raw.title.trim() || [...raw.title].length > 12 || /[<>&"\\\u0000-\u001f]/.test(raw.title)) e('TITLE_INVALID', raw.title);
  if (!int(raw.order, 0, 9999)) e('ORDER_INVALID', raw.order);
  if (typeof raw.sprite !== 'string' || !/^(?:\d{1,5}|[0-9A-Z][0-9A-Z_]{0,31})$/.test(raw.sprite)) e('SPRITE_INVALID', raw.sprite);
  const p = raw.position;
  if (!p || typeof p !== 'object' || Object.keys(p).sort().join() !== 'approachX,approachY,x,y' ||
      !['x', 'y', 'approachX', 'approachY'].every(k => int(p[k], 0, 1000))) e('POSITION_INVALID');
  else if (Math.max(Math.abs(p.x - p.approachX), Math.abs(p.y - p.approachY)) !== 1) e('APPROACH_NOT_ADJACENT');
  if (!['ENABLED', 'DISABLED'].includes(raw.open)) e('OPEN_INVALID', raw.open);
  const f = raw.fee;
  if (!f || typeof f !== 'object') e('FEE_INVALID');
  else if (f.status === 'SET') {
    if (Object.keys(f).sort().join() !== 'status,zeny') e('FEE_INVALID', 'SET takes zeny only');
    else if (f.zeny === 0) e('FEE_ZERO_FORBIDDEN', 'every World Tree service charges Zeny');
    else if (!int(f.zeny, 1, MAX_ZENY)) e('FEE_INVALID', f.zeny);
  } else if (f.status === 'PENDING') { if (Object.keys(f).length !== 1) e('FEE_INVALID', 'PENDING takes no amount'); }
  else if (f.status === 'EXTERNAL') { if (template) e('FEE_EXTERNAL_LEGACY_ONLY'); else if (typeof f.ref !== 'string' || !f.ref) e('FEE_INVALID', 'EXTERNAL needs ref'); }
  else e('FEE_INVALID', f.status);
  if (template) {
    if (raw.template !== TEMPLATE_ID) e('TEMPLATE_UNKNOWN', raw.template);
    if (typeof raw.handler !== 'string' || !/^[a-z][a-z0-9_]{2,30}$/.test(raw.handler)) e('HANDLER_ID_INVALID', raw.handler);
    if (!Array.isArray(raw.dialogue) || !raw.dialogue.length || raw.dialogue.length > 6 ||
        raw.dialogue.some(l => typeof l !== 'string' || !l.trim() || [...l].length > 60 || /["\\\u0000-\u001f]/.test(l))) e('DIALOGUE_INVALID');
    if (!raw.params || typeof raw.params !== 'object' || Array.isArray(raw.params) ||
        JSON.stringify(raw.params).length > 1024 || JSON.stringify(raw.params).includes(')WT')) e('PARAMS_INVALID', 'object <= 1024 bytes');
    if (raw.open === 'ENABLED' && f?.status !== 'SET') e('FEE_REQUIRED_TO_OPEN', 'set fee.zeny or keep open=DISABLED');
  }
  if (errors.some(x => x.file === file)) return null;
  return {file, configSha: sha(stable(raw)), serviceId: raw.serviceId, kind: raw.serviceId.toUpperCase(),
    wiring: raw.wiring, environment: raw.environment, npcId: raw.npcId, displayName: raw.displayName, title: raw.title,
    order: raw.order, sprite: raw.sprite, position: {...p}, open: raw.open, fee: {...f},
    handler: template ? raw.handler : null, action: template ? 'service_' + raw.handler : null,
    operation: template ? raw.handler.toUpperCase() : null, dialogue: raw.dialogue ?? null, params: raw.params ?? null};
}

export function loadConfigs(dirs, errors) {
  const services = [];
  for (const dir of dirs) {
    if (!fs.existsSync(dir)) { errors.push({code: 'CONFIG_DIR_MISSING', file: dir}); continue; }
    for (const name of fs.readdirSync(dir).filter(n => n.endsWith('.json')).sort()) {
      const file = path.join(dir, name);
      let raw;
      try { raw = JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, '')); }
      catch (error) { errors.push({code: 'CONFIG_JSON_INVALID', file, detail: error.message}); continue; }
      const s = validateConfig(raw, file, errors);
      if (s) services.push(s);
    }
  }
  return services;
}

// ---------------------------------------------------------------- checks
function crossCheck(services, hub, profile, errors) {
  const seen = (key, code) => {
    const map = new Map();
    for (const s of services) {
      const k = key(s);
      if (map.has(k)) errors.push({code, file: s.file, detail: `${k} also in ${rel(map.get(k).file)}`});
      else map.set(k, s);
    }
  };
  seen(s => s.serviceId, 'SERVICE_ID_DUPLICATE');
  seen(s => s.npcId.toLowerCase(), 'NPC_ID_DUPLICATE');
  const {width, height} = hub.geometry, tiles = new Map();
  for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) tiles.set(`${hub.arrival.x + dx},${hub.arrival.y + dy}`, 'hub arrival area');
  for (const s of services) {
    const p = s.position;
    for (const [x, y, what] of [[p.x, p.y, 'npc'], [p.approachX, p.approachY, 'approach']]) {
      if (x < 1 || y < 1 || x > width - 2 || y > height - 2) errors.push({code: 'POSITION_OUT_OF_BOUNDS', file: s.file, detail: `${what} ${x},${y}`});
      const k = `${x},${y}`;
      if (tiles.has(k)) errors.push({code: 'TILE_COLLISION', file: s.file, detail: `${what} ${k} used by ${tiles.get(k)}`});
      else tiles.set(k, s.serviceId + ' ' + what);
    }
    if (profile === 'production' && s.environment === 'TEST_ONLY')
      errors.push({code: 'TEST_ONLY_IN_PRODUCTION_PROFILE', file: s.file, detail: 'move to a test config dir; use --profile test'});
  }
}

function readBlocks(text) {
  const blocks = {};
  for (const name of BLOCKS) {
    const re = new RegExp(`<!-- world-tree:${name}:begin([^>]*?)-->([\\s\\S]*?)<!-- world-tree:${name}:end -->`, 'g');
    const found = [...text.matchAll(re)];
    blocks[name] = found.length === 1 ? {stamp: found[0][1], body: found[0][2], start: found[0].index, length: found[0][0].length} : {count: found.length};
  }
  return blocks;
}

async function loadHandler(webRoot, id) {
  const file = path.join(webRoot, WEB_PATHS.handlers, id + '.mjs');
  if (!fs.existsSync(file)) return {file, module: null};
  const url = pathToFileURL(file).href + '?mtime=' + fs.statSync(file).mtimeMs;
  return {file, module: await import(url)};
}

async function webChecks(ctx) {
  const {webRoot, templated, errors, warnings} = ctx;
  const indexText = fs.readFileSync(path.join(webRoot, WEB_PATHS.index), 'utf8');
  ctx.indexText = indexText; ctx.blocks = readBlocks(indexText);
  for (const name of BLOCKS) if (!ctx.blocks[name].body && ctx.blocks[name].body !== '')
    errors.push({code: 'INDEX_BLOCK_MARKERS_INVALID', file: WEB_PATHS.index, detail: `world-tree:${name} found ${ctx.blocks[name].count} times`});
  let outside = indexText;
  for (const name of BLOCKS) outside = outside.replace(new RegExp(`<!-- world-tree:${name}:begin[\\s\\S]*?<!-- world-tree:${name}:end -->`), '');
  const dashboard = fs.readFileSync(path.join(webRoot, WEB_PATHS.dashboard), 'utf8');
  ctx.handlers = new Map();
  for (const s of templated) {
    const lower = s.kind.toLowerCase();
    if (new RegExp(`(?:data-tab|id)="${lower}"`).test(outside)) errors.push({code: 'TAB_ID_COLLISION', file: s.file, detail: lower});
    if (new RegExp(`["']/api/${lower}["']`).test(dashboard)) errors.push({code: 'API_ROUTE_COLLISION', file: s.file, detail: '/api/' + lower});
    if (!ctx.handlers.has(s.handler)) ctx.handlers.set(s.handler, await loadHandler(webRoot, s.handler));
    const {module} = ctx.handlers.get(s.handler);
    const status = module?.HANDLER?.status ?? 'SKELETON';
    if (module) {
      const h = module.HANDLER;
      if (!h || h.id !== s.handler || h.action !== s.action || h.operation !== s.operation || !['READY', 'SKELETON'].includes(h.status) ||
          !Array.isArray(h.selectionKeys) || h.selectionKeys.some(k => BASE_KEYS.includes(k)))
        errors.push({code: 'HANDLER_CONTRACT_INVALID', file: s.file, detail: s.handler});
      else try { module.validateParams(s.params); } catch (error) { errors.push({code: 'PARAMS_INVALID', file: s.file, detail: error.message}); }
    }
    if (s.open === 'ENABLED' && status !== 'READY')
      errors.push({code: 'HANDLER_NOT_READY', file: s.file, detail: `${s.handler} is ${module ? status : 'missing (skeleton planned)'}; keep open=DISABLED`});
  }
  for (const name of fs.existsSync(path.join(webRoot, WEB_PATHS.handlers)) ? fs.readdirSync(path.join(webRoot, WEB_PATHS.handlers)) : []) {
    const id = name.replace(/(-ui)?\.mjs$/, '');
    if (name.endsWith('.mjs') && !templated.some(s => s.handler === id)) warnings.push({code: 'HANDLER_NOT_REGISTERED_IN_PROFILE', detail: name});
  }
}

function walk(dir, out = []) {
  for (const entry of fs.readdirSync(dir, {withFileTypes: true})) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full, out); else if (entry.name.endsWith('.txt')) out.push(full);
  }
  return out;
}

function nativeChecks(ctx) {
  const {nativeRoot, nativeOut, services, templated, legacy, errors, warnings, profile} = ctx;
  const hubFile = path.join(nativeRoot, NATIVE_PATHS.hub);
  ctx.hub = JSON.parse(fs.readFileSync(hubFile, 'utf8'));
  for (const row of ctx.hub.services) {
    const s = legacy.find(x => x.kind === row.kind);
    if (!s) { errors.push({code: 'LEGACY_UNREGISTERED', file: NATIVE_PATHS.hub, detail: row.kind + ' needs a LEGACY_MANUAL config'}); continue; }
    const want = {npcId: row.npc, x: row.x, y: row.y, approachX: row.approachX, approachY: row.approachY, sprite: row.sprite, displayName: row.displayName};
    const have = {npcId: s.npcId, ...s.position, sprite: s.sprite, displayName: s.displayName};
    for (const k of Object.keys(want)) if (want[k] !== have[k])
      errors.push({code: 'LEGACY_DRIFT', file: s.file, detail: `${k}: config=${have[k]} hub.json=${want[k]}`});
  }
  for (const s of legacy) if (!ctx.hub.services.some(r => r.kind === s.kind)) errors.push({code: 'LEGACY_NOT_IN_HUB', file: s.file, detail: s.kind});
  const constants = fs.readFileSync(path.join(nativeRoot, NATIVE_PATHS.constants), 'utf8');
  for (const s of templated) if (!/^\d+$/.test(s.sprite) && !constants.includes(`export_constant_npc(JT_${s.sprite});`))
    errors.push({code: 'SPRITE_UNKNOWN', file: s.file, detail: s.sprite});
  if (templated.length) {
    const ids = new Map(templated.map(s => [s.npcId, s]));
    const re = new RegExp(`(?:::|\t)(${templated.map(s => s.npcId.replace(/[#]/g, '\\$&')).join('|')})(?=\t|,)`, 'g');
    const generated = new Set([path.resolve(nativeRoot, NATIVE_PATHS.npc), path.resolve(nativeOut, NATIVE_PATHS.npc)]);
    for (const file of walk(path.join(nativeRoot, NATIVE_PATHS.npcRoot))) {
      if (generated.has(path.resolve(file))) continue;
      for (const m of fs.readFileSync(file, 'latin1').matchAll(re))
        errors.push({code: 'NPC_ID_COLLISION', file: ids.get(m[1]).file, detail: `${m[1]} already defined in ${rel(path.relative(nativeRoot, file))}`});
    }
  }
  const commands = JSON.parse(fs.readFileSync(path.join(nativeRoot, NATIVE_PATHS.commands), 'utf8')).commands;
  const list = Array.isArray(commands) ? commands : Object.values(commands);
  for (const s of templated) {
    const admitted = list.some(c => c.action === s.action && c.enqueueAdmitted === true);
    s.nativeAdmitted = admitted;
    if (s.open === 'ENABLED' && !admitted) (profile === 'production' ? errors : warnings)
      .push({code: 'NATIVE_HANDLER_MISSING', file: s.file, detail: s.action + ' is not an admitted Native command'});
  }
}

// ---------------------------------------------------------------- outputs
const stampLine = (prefix, inputs, body, template = TEMPLATE_ID) =>
  `${prefix} @generated ${GENERATOR}@${GENERATOR_VERSION} template=${template} inputs=${inputs} body=${sha(norm(body)).slice(0, 16)} DO NOT EDIT: change configs and rerun`;

function registryText(ctx) {
  const handlers = [...new Set(ctx.out.map(s => s.handler))].sort();
  const entries = ctx.out.map(s => ({serviceId: s.serviceId, kind: s.kind, npcName: s.npcId, targetMap: ctx.hub.internalName,
    displayName: s.displayName, title: s.title, order: s.order, handlerId: s.handler, action: s.action, operation: s.operation,
    open: s.open, fee: s.fee.status === 'SET' ? {status: 'SET', zeny: s.fee.zeny} : {status: s.fee.status},
    availability: availabilityOf(s), environment: s.environment, params: s.params, configSha: s.configSha.slice(0, 16)}));
  const body = [
    '// Source: ops/ro-stack/world-tree-services/services/*.json. Edit configs, then run',
    '// node scripts/world-tree-service-gen.mjs (dry-run) and --execute.',
    ...handlers.map(h => `import * as handler_${h} from './handlers/${h}.mjs';`),
    'const deepFreeze = v => { if (v && typeof v === \'object\') { Object.values(v).forEach(deepFreeze); Object.freeze(v); } return v; };',
    `export const WORLD_TREE_REGISTRY = Object.freeze({generator: '${GENERATOR}@${GENERATOR_VERSION}', template: '${TEMPLATE_ID}', inputs: '${ctx.inputs}', profile: '${ctx.profile}'});`,
    `export const WORLD_TREE_LEGACY_KINDS = Object.freeze(${JSON.stringify(ctx.legacy.map(s => s.kind))});`,
    `export const WORLD_TREE_SERVICES = deepFreeze(${JSON.stringify(entries, null, 2)});`,
    `export const WORLD_TREE_HANDLERS = Object.freeze({${handlers.map(h => `${h}: handler_${h}`).join(', ')}});`,
    'export const WORLD_TREE_ENTRY_KINDS = Object.freeze(WORLD_TREE_SERVICES.filter(s => s.availability === \'OPEN\' &&',
    '  WORLD_TREE_HANDLERS[s.handlerId]?.HANDLER.status === \'READY\').map(s => s.kind));', ''].join('\n');
  return stampLine('//', ctx.inputs, body) + '\n' + body;
}

function blockBodies(ctx) {
  const open = ctx.out.filter(s => availabilityOf(s) === 'OPEN' && ctx.handlers.get(s.handler)?.module?.HANDLER?.status === 'READY');
  return {
    tabs: open.map(s => `<button data-tab="${s.kind.toLowerCase()}">${html(s.title)}</button>`).join(''),
    panels: open.map(s => `<section id="${s.kind.toLowerCase()}" class="panel" data-pet-anchor="inventory"></section>`).join(''),
    scripts: open.length ? `<script type="module" src="/world-tree/loader.mjs?v=${ctx.inputs}"></script>` : '',
  };
}

function nativeHeaderText(ctx) {
  const q = s => JSON.stringify(s);
  const rows = ctx.out.map(s => '\t{' + [s.serviceId, s.kind, s.npcId, s.displayName, s.handler, s.action].map(q).join(', ') +
    ', R"WT(' + JSON.stringify(s.params) + ')WT",\n\t\t' + [s.position.x, s.position.y, s.position.approachX, s.position.approachY,
      s.fee.status === 'SET' ? s.fee.zeny : -1, availabilityOf(s) === 'OPEN'].join(', ') + '},');
  const body = [
    `// Source: terminal-arpg ops/ro-stack/world-tree-services/services/*.json (inputs=${ctx.inputs}).`,
    '// Template service endpoints only; MERCHANT/REFINE/KAFRA/CARD_SYNTHESIS stay hand-wired.',
    '#pragma once', '#include <array>', '#include <cstdint>', '#include <string_view>', '',
    'namespace pa_service_hub_generated {', 'struct Endpoint {',
    '\tstd::string_view service_id, kind, npc, display_name, handler, action, params_json;',
    '\tint16_t x, y, approach_x, approach_y;',
    '\tint64_t zeny_fee; // > 0 only when the fee is SET; -1 = PENDING (never charge, never open)',
    '\tbool enabled;     // open=ENABLED and fee SET; disabled endpoints are invisible to service entry', '};',
    rows.length ? `inline constexpr std::array<Endpoint, ${rows.length}> endpoints{{\n${rows.join('\n')}\n}};`
      : 'inline constexpr std::array<Endpoint, 0> endpoints{};',
    '} // namespace pa_service_hub_generated', ''].join('\n');
  return stampLine('//', ctx.inputs, body) + '\n' + body;
}

function npcText(ctx) {
  const map = ctx.hub.internalName, parts = [
    '// CI-824-TW World Tree template services. Only places NPCs; every transaction is a',
    '// Persistent Agent command validated by Native against the generated endpoint table.',
    '// Load through the Hub package (tools/shared-service-hub/build.py) after governed integration.', ''];
  for (const s of ctx.out) {
    const open = availabilityOf(s) === 'OPEN';
    parts.push(`// service=${s.serviceId} handler=${s.handler} config=${s.configSha.slice(0, 16)} availability=${availabilityOf(s)}`,
      `${map},${s.position.x},${s.position.y},4	script	${s.displayName}::${s.npcId}	${s.sprite},{`,
      `	mes "[${s.displayName}]";`, ...s.dialogue.map(l => `	mes "${l}";`),
      open ? '\tmes "請由角色服務頁面送出。";' : '\tmes "此服務目前未開放。";', '\tclose;', '}', '');
  }
  const body = parts.join('\n');
  return stampLine('//', ctx.inputs, body) + '\n' + body;
}

function fillTemplate(webRoot, name, vars) {
  const raw = norm(fs.readFileSync(path.join(webRoot, TEMPLATE_DIR, name), 'utf8'));
  const [first, ...rest] = raw.split('\n');
  const id = first.replace(/^@template\s+/, '').trim();
  return {id, text: rest.join('\n').replace(/\{\{(\w+)\}\}/g, (m, k) => {
    if (!(k in vars)) throw Error('TEMPLATE_VARIABLE_UNKNOWN:' + k);
    return k === 'stamp' ? vars.stamp(id) : vars[k];
  })};
}

function planFull(root, file, content, label) {
  const target = path.join(root, file);
  if (!fs.existsSync(target)) return {path: file, root: label, mode: 'FULL', action: 'CREATE', content};
  const existing = norm(fs.readFileSync(target, 'utf8'));
  const nl = existing.indexOf('\n'), header = existing.slice(0, nl), body = existing.slice(nl + 1);
  const m = header.match(/@generated world-tree-service-gen@\d+ .*body=([0-9a-f]{16})/);
  if (!m) return {path: file, root: label, mode: 'FULL', action: 'CONFLICT', reason: 'CONFLICT_UNMANAGED_FILE'};
  if (sha(body).slice(0, 16) !== m[1]) return {path: file, root: label, mode: 'FULL', action: 'CONFLICT', reason: 'CONFLICT_MANUAL_EDIT'};
  return {path: file, root: label, mode: 'FULL', action: existing === norm(content) ? 'NOOP' : 'UPDATE', content};
}

function planOnce(root, file, content, label, why) {
  return {path: file, root: label, mode: 'CREATE_ONCE', reason: why,
    action: fs.existsSync(path.join(root, file)) ? 'SKIP_EXISTS' : 'CREATE', content};
}

function planIndex(ctx) {
  const bodies = blockBodies(ctx), items = [];
  let next = ctx.indexText;
  for (const name of [...BLOCKS].reverse()) {
    const b = ctx.blocks[name];
    const m = b.stamp.match(/body=([0-9a-f]{16})/);
    let action;
    if (m ? sha(norm(b.body)).slice(0, 16) !== m[1] : b.body !== '') action = 'CONFLICT';
    const text = `<!-- world-tree:${name}:begin @generated ${GENERATOR}@${GENERATOR_VERSION} inputs=${ctx.inputs} body=${sha(bodies[name]).slice(0, 16)} -->${bodies[name]}<!-- world-tree:${name}:end -->`;
    const current = next.slice(b.start, b.start + b.length);
    action ??= current === text ? 'NOOP' : 'UPDATE';
    if (action !== 'CONFLICT') next = next.slice(0, b.start) + text + next.slice(b.start + b.length);
    items.unshift({path: WEB_PATHS.index, root: 'web', mode: 'BLOCK', block: name, action,
      reason: action === 'CONFLICT' ? 'CONFLICT_MANUAL_EDIT' : undefined});
  }
  return {items, content: next};
}

export async function run(options) {
  // nativeOut lets a sandbox receive Native outputs while checks read the real source.
  const {webRoot = REPO_ROOT, nativeRoot = null, profile = 'production', extraDirs = []} = options;
  const nativeOut = nativeRoot ? options.nativeOut ?? nativeRoot : null;
  const errors = [], warnings = [];
  if (!['production', 'test'].includes(profile)) throw Error('PROFILE_INVALID');
  const dirs = [path.join(webRoot, CONFIG_DIR), ...extraDirs.map(d => path.resolve(d))];
  const services = loadConfigs(dirs, errors);
  const formalDir = path.resolve(webRoot, CONFIG_DIR);
  for (const s of services) if (s.environment === 'TEST_ONLY' && path.dirname(path.resolve(s.file)) === formalDir)
    errors.push({code: 'TEST_ONLY_IN_FORMAL_CONFIG', file: s.file, detail: 'TEST_ONLY requires a separate --services directory'});
  const legacy = services.filter(s => s.wiring === 'LEGACY_MANUAL');
  const templated = services.filter(s => s.wiring === 'TEMPLATE');
  const ctx = {webRoot, nativeRoot, nativeOut, profile, services, legacy, templated, errors, warnings, hub: DEFAULT_HUB};
  if (nativeRoot) nativeChecks(ctx);
  else warnings.push({code: 'NATIVE_ROOT_NOT_SET', detail: 'native outputs, sprite, NPC-collision and command checks skipped'});
  crossCheck(services, ctx.hub, profile, errors);
  await webChecks(ctx);
  ctx.out = [...templated].sort((a, b) => a.order - b.order || a.serviceId.localeCompare(b.serviceId));
  ctx.inputs = sha(stable({generator: GENERATOR_VERSION, template: TEMPLATE_ID, profile,
    services: services.map(s => s.configSha).sort()})).slice(0, 16);
  const plan = [], manual = [];
  if (!errors.length) {
    plan.push(planFull(webRoot, WEB_PATHS.registry, registryText(ctx), 'web'));
    const index = planIndex(ctx); plan.push(...index.items); ctx.indexContent = index.content;
    for (const handler of [...new Set(ctx.out.map(s => s.handler))].sort()) {
      const s = ctx.out.find(x => x.handler === handler);
      const vars = {handlerId: handler, action: s.action, operation: s.operation, serviceId: s.serviceId,
        stamp: id => `// Created by ${GENERATOR}@${GENERATOR_VERSION} from template ${id} for config ${s.serviceId} (${s.configSha.slice(0, 16)}). Hand-maintained after creation.`};
      const once = (root, label, file, tpl) => plan.push(planOnce(root, file, fillTemplate(webRoot, tpl, vars).text, label, 'NEW_HANDLER_TYPE ' + handler));
      once(webRoot, 'web', `${WEB_PATHS.handlers}/${handler}.mjs`, 'web-handler.mjs.tpl');
      once(webRoot, 'web', `${WEB_PATHS.handlers}/${handler}-ui.mjs`, 'web-handler-ui.mjs.tpl');
      once(webRoot, 'web', `${WEB_PATHS.tests}/test-world-tree-handler-${handler.replace(/_/g, '-')}.mjs`, 'handler-test.mjs.tpl');
      if (nativeRoot) once(nativeOut, 'native', `src/map/persistent_agent_service_${handler}.hpp`, 'native-handler.hpp.tpl');
      if (!s.nativeAdmitted) manual.push({kind: 'NATIVE_HANDLER', handler, steps: 'implement the 5 steps listed in src/map/persistent_agent_service_' + handler + '.hpp; add ' + s.action + ' to conf/persistent_agent_commands.json'});
    }
    if (nativeRoot) {
      plan.push(planFull(nativeOut, NATIVE_PATHS.header, nativeHeaderText(ctx), 'native'));
      plan.push(planFull(nativeOut, NATIVE_PATHS.npc, npcText(ctx), 'native'));
    }
    for (const s of ctx.out) manual.push({kind: 'DEPLOYMENT_ONLY', service: s.serviceId,
      steps: `add ${s.npcId} to PersistentAgentServiceNpcAllowlist (ops/ro-stack/stack.config.psd1) through the governed release; not done by this tool`});
  }
  for (const item of plan) if (item.action === 'CONFLICT') errors.push({code: item.reason, file: item.path, detail: item.block ?? ''});
  return {ctx, plan, manual, errors, warnings};
}

function atomicWrite(file, text) {
  fs.mkdirSync(path.dirname(file), {recursive: true});
  const temp = file + '.' + process.pid + '.tmp';
  fs.writeFileSync(temp, text, {flag: 'wx'});
  fs.renameSync(temp, file);
}

export function apply(result) {
  const {ctx, plan} = result, written = [];
  if (result.errors.length) throw Error('REFUSED_WITH_ERRORS');
  for (const item of plan) {
    if (!['CREATE', 'UPDATE'].includes(item.action) || item.mode === 'BLOCK') continue;
    const root = item.root === 'web' ? ctx.webRoot : ctx.nativeOut;
    atomicWrite(path.join(root, item.path), item.content); written.push(item.path);
  }
  if (plan.some(i => i.mode === 'BLOCK' && i.action === 'UPDATE')) {
    const crlf = ctx.indexText.includes('\r\n');
    const content = crlf ? norm(ctx.indexContent).replace(/\n/g, '\r\n') : ctx.indexContent;
    atomicWrite(path.join(ctx.webRoot, WEB_PATHS.index), content); written.push(WEB_PATHS.index);
  }
  return written;
}

export function report(result) {
  const lines = [];
  const {ctx} = result;
  lines.push(`WORLD_TREE_GEN profile=${ctx.profile} services=${ctx.services.length} template=${ctx.templated.length} inputs=${ctx.inputs ?? '-'}`);
  for (const s of ctx.out ?? []) lines.push(`  service ${s.serviceId.padEnd(18)} kind=${s.kind} npc=${s.npcId} handler=${s.handler} ${availabilityOf(s)} ${s.environment}`);
  for (const i of result.plan) lines.push(`  ${i.action.padEnd(11)} ${i.mode.padEnd(11)} ${i.root}:${i.path}${i.block ? '#' + i.block : ''}${i.reason ? '  (' + i.reason + ')' : ''}`);
  for (const m of result.manual) lines.push(`  MANUAL      ${m.kind} ${m.handler ?? m.service}: ${m.steps}`);
  for (const w of result.warnings) lines.push(`  WARN ${w.code} ${w.file ? rel(w.file) + ' ' : ''}${w.detail ?? ''}`);
  for (const e of result.errors) lines.push(`  ERROR ${e.code} ${e.file ? rel(e.file) + ' ' : ''}${e.detail ?? ''}`);
  return lines.join('\n');
}

function parseArgs(argv) {
  const o = {extraDirs: [], execute: false, check: false, json: false};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i], v = () => { if (i + 1 >= argv.length) throw Error('MISSING_VALUE:' + a); return argv[++i]; };
    if (a === '--execute') o.execute = true; else if (a === '--check') o.check = true; else if (a === '--json') o.json = true;
    else if (a === '--profile') o.profile = v(); else if (a === '--services') o.extraDirs.push(v());
    else if (a === '--web-root') o.webRoot = path.resolve(v()); else if (a === '--native-root') o.nativeRoot = path.resolve(v());
    else if (a === '--native-out') o.nativeOut = path.resolve(v());
    else throw Error('UNKNOWN_ARGUMENT:' + a);
  }
  if (o.nativeOut && !o.nativeRoot) throw Error('NATIVE_OUT_REQUIRES_NATIVE_ROOT');
  if (o.execute && o.check) throw Error('EXECUTE_AND_CHECK_EXCLUSIVE');
  for (const root of [o.nativeRoot, o.nativeOut, o.webRoot])
    if (root && /ghost-island-production/i.test(root)) throw Error('PRODUCTION_ROOT_FORBIDDEN');
  return o;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const o = parseArgs(process.argv.slice(2));
    const result = await run(o);
    const stale = result.plan.filter(i => ['CREATE', 'UPDATE'].includes(i.action));
    let written = [];
    if (o.execute && !result.errors.length) written = apply(result);
    if (o.json) console.log(JSON.stringify({errors: result.errors, warnings: result.warnings, manual: result.manual,
      plan: result.plan.map(({content, ...i}) => i), written, mode: o.execute ? 'EXECUTE' : o.check ? 'CHECK' : 'DRY_RUN'}, null, 2));
    else {
      console.log(report(result));
      console.log(o.execute ? `WRITTEN ${written.length} file(s)` : o.check ? `CHECK ${stale.length ? 'STALE' : 'CURRENT'}` : 'DRY_RUN no files written; rerun with --execute to apply');
    }
    process.exitCode = result.errors.length ? 2 : o.check && stale.length ? 1 : 0;
  } catch (error) { console.error(JSON.stringify({result: 'BLOCKED', error: error.message})); process.exitCode = 2; }
}
