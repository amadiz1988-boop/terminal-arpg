import { createHash } from 'node:crypto';
import { createReadStream, readFileSync } from 'node:fs';
import { createInterface } from 'node:readline';
import { join } from 'node:path';
import ts from 'typescript';
import sharp from 'sharp';
import { decodeTga } from './ro-client-image.mjs';
import { decodeFileName } from './rbl-sound-tables.mjs';
import { decodeBmp, decodeStr } from './odin-fx-codecs.mjs';

export const RUNTIME_DIR = 'public/ro/client/fx';
export const RECORD_PATH = 'docs/project-control/odin-fx-v1-private-assets.json';
export const TABLE_PATH = 'ops/ro-stack/dashboard/effect-table.generated.mjs';
export const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');
export const normalize = name => decodeFileName(name).replaceAll('\\', '/').toLowerCase();
const compare = (a, b) => a < b ? -1 : a > b ? 1 : 0;
export function outputPath(source) {
  const path = normalize(source).replace(/^data\//, '');
  if (path.split('/').some(p => !p || p === '.' || p === '..' || p.includes(':'))) throw new Error(`Unsafe asset path: ${source}`);
  const encoded = path.split('/').map(p => encodeURIComponent(p).toLowerCase()).join('/');
  return encoded + (/\.(bmp|tga)$/i.test(path) ? '.png' : /\.str$/i.test(path) ? '.json' : '');
}

export function expandName(name, rand) {
  if (!name.includes('%d')) return [name];
  if (!rand || rand.length !== 2 || !rand.every(Number.isInteger) || rand[1] < rand[0] || rand[1] - rand[0] > 1000)
    throw new Error(`Unbounded %d asset: ${name}`);
  return Array.from({ length: rand[1] - rand[0] + 1 }, (_, i) => name.replaceAll('%d', String(rand[0] + i)));
}

// Inspect literal paths inside FUNC source without ever invoking the renderer.
export function functionPaths(text) {
  const paths = new Set(), variables = new Map();
  const ast = ts.createSourceFile('rbl-func.js', text, ts.ScriptTarget.Latest, true, ts.ScriptKind.JS);
  const values = node => {
    if (!node) return [];
    if (ts.isStringLiteralLike(node)) return [decodeFileName(node.text)];
    if (ts.isNumericLiteral(node)) return [Number(node.text)];
    if (ts.isIdentifier(node)) return variables.get(node.text) ?? [];
    if (ts.isArrayLiteralExpression(node)) return node.elements.flatMap(values);
    if (ts.isElementAccessExpression(node)) return values(node.expression);
    if (ts.isParenthesizedExpression(node)) return values(node.expression);
    if (ts.isCallExpression(node) && node.expression.getText(ast) === 'Math.random') return [0, 1];
    if (ts.isCallExpression(node) && node.expression.getText(ast) === 'Math.round') {
      const v = values(node.arguments[0]);
      if (!v.length || v.some(n => typeof n !== 'number')) return [];
      const lo = Math.round(Math.min(...v)), hi = Math.round(Math.max(...v));
      return hi - lo <= 1000 ? Array.from({ length: hi - lo + 1 }, (_, i) => lo + i) : [];
    }
    if (ts.isBinaryExpression(node) && [ts.SyntaxKind.PlusToken, ts.SyntaxKind.AsteriskToken].includes(node.operatorToken.kind)) {
      const left = values(node.left), right = values(node.right);
      if (left.length * right.length > 1000) return [];
      return left.flatMap(a => right.map(b => node.operatorToken.kind === ts.SyntaxKind.PlusToken ? a + b : a * b));
    }
    return [];
  };
  const walk = (node, action) => { action(node); ts.forEachChild(node, child => walk(child, action)); };
  for (let pass = 0; pass < 2; pass++) walk(ast, node => {
    if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name)) {
      const v = values(node.initializer); if (v.length) variables.set(node.name.text, v);
    }
    if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.EqualsToken &&
        ts.isElementAccessExpression(node.left) && ts.isIdentifier(node.left.expression)) {
      const v = values(node.right); if (v.length) variables.set(node.left.expression.text, v);
    }
  });
  walk(ast, node => {
    for (const value of values(node)) if (typeof value === 'string' && /[^/.]\.(?:bmp|tga|wav|str|spr|act)$/i.test(value)) paths.add(value);
    // These constructors bind argument 4 to textureName (RBL PropertyGround.js:86 / MagicRing.js:82).
    if (ts.isNewExpression(node) && ['PropertyGround', 'MagicRing'].includes(node.expression.getText(ast)))
      for (const value of values(node.arguments?.[4])) paths.add(`data/texture/effect/${value}.tga`);
  });
  return [...paths].sort(compare);
}

// sounds: wav names below data/wav that no EffectTable row plays (the state sounds of EntityState.js Sound.playPosition).
export function collectRequests(table, sounds = []) {
  const requests = new Map();
  const functions = [];
  const modulePaths = new Map();
  const add = (path, ref, texturePath = '') => {
    const key = normalize(path);
    outputPath(key);
    if (!requests.has(key)) requests.set(key, { path: key, refs: new Set(), texturePaths: new Set() });
    const item = requests.get(key); item.refs.add(ref);
    if (/\.str$/i.test(key)) item.texturePaths.add(normalize(texturePath));
  };
  const sprite = (path, ref) => {
    const base = path.replace(/\.(spr|act)$/i, '');
    add(`${base}.spr`, ref); add(`${base}.act`, ref);
  };
  const literal = (path, ref) => {
    const name = normalize(path);
    const rooted = name.startsWith('data/') ? name : name.endsWith('.wav') ? `data/wav/${name}`
      : /\.(spr|act)$/.test(name) ? `data/sprite/이팩트/${name}`
      : name.endsWith('.str') ? `data/texture/effect/${name}`
      : `data/texture/${name.startsWith('effect/') ? '' : 'effect/'}${name}`;
    if (/\.(spr|act)$/.test(rooted)) sprite(rooted, ref); else add(rooted, ref);
  };
  const visit = (node, ref) => {
    if (!node || typeof node !== 'object') return;
    if (node.rblFunction) {
      functions.push({ ref, kind: 'inline', paths: functionPaths(node.rblFunction) });
      for (const path of functionPaths(node.rblFunction)) literal(path, `${ref}:FUNC`);
      for (const [name, source] of Object.entries(table.functionSources ?? {})) {
        const used = name === 'Songs' ? /\b(?:\w+Effects|getBragiSpellNote)\b/.test(node.rblFunction)
          : new RegExp(`\\b${name}\\b`).test(node.rblFunction);
        if (!used) continue;
        if (!modulePaths.has(name)) modulePaths.set(name, functionPaths(source));
        for (const path of modulePaths.get(name)) literal(path, `${ref}:FUNC:${name}`);
      }
      return;
    }
    if (node.rblSymbol) { functions.push({ ref, kind: 'import', symbol: node.rblSymbol }); return; }
    if (Array.isArray(node)) { node.forEach((v, i) => visit(v, `${ref}/${i}`)); return; }
    const expand = name => expandName(name, node.rand);
    for (const name of node.wav ? expand(node.wav) : []) add(`data/wav/${name}.wav`, ref);
    if (node.type === 'STR') {
      for (const name of [node.file, node.min, ...(node.fallback ?? [])].filter(Boolean)) {
        const texturePath = (node.fallback ?? []).includes(name) ? name.slice(0, name.lastIndexOf('/') + 1) : node.texturePath ?? '';
        for (const file of expand(name)) add(`data/texture/effect/${file}.str`, ref, texturePath);
      }
    } else if (node.type === 'SPR' && node.file) {
      for (const name of expand(node.file)) sprite(`data/sprite/이팩트/${name}`, ref);
    } else {
      for (const name of [node.file, ...(node.fileList ?? [])].filter(Boolean))
        for (const file of expand(name)) add(`data/texture/${file}`, ref);
    }
    if (node.shadowTexture) {
      sprite('data/sprite/shadow', ref);
    } else if (node.absoluteSpriteName) {
      sprite(node.absoluteSpriteName, ref);
    } else if (node.spriteName) {
      for (const name of expand(node.spriteName)) sprite(`data/sprite/이팩트/${name}`, ref);
    }
    if (node.textureName) for (const name of expand(node.textureName)) add(`data/texture/effect/${name}.tga`, ref);
    if (node.textureFile) for (const name of expand(node.textureFile)) add(`data/texture/${name}`, ref);
    // A PRIM row loads its texture as written (RBL 00018f7 Renderer/Effects/EffectPrim.js:51, entered at EffectManager.js:804).
    if (node.type === 'PRIM' && node.texture) add(`data/texture/effect/${node.texture}.tga`, ref);
    for (const [key, value] of Object.entries(node)) if (value && typeof value === 'object') visit(value, `${ref}/${key}`);
  };
  for (const [id, rows] of Object.entries(table.effects)) visit(rows, id);
  for (const name of sounds) add(`data/wav/${name}`, `sound:${name}`);
  return { requests, functions, add };
}

export async function openClient(root) {
  const entries = new Map(), hash = createHash('sha256');
  const stream = createReadStream(join(root, 'MANIFEST.csv'));
  stream.on('data', bytes => hash.update(bytes));
  const lines = createInterface({ input: stream, crlfDelay: Infinity });
  for await (const line of lines) {
    const c = line.split(',');
    const key = normalize(c[1] ?? '');
    if (!key.startsWith('data/')) continue;
    const row = { path: key, safe: c[2], grf: c[3], bytes: Number(c[4]), sha256: c[5] };
    if (!entries.has(key) || c[9] === '1') entries.set(key, row);
  }
  return { manifestSha256: hash.digest('hex'), entries,
    read(path) {
      const row = entries.get(normalize(path));
      if (!row) return null;
      const parts = row.safe.replaceAll('\\', '/').split('/');
      if (!/^[\w-]+\.grf$/i.test(row.grf) || parts.some(p => !p || p === '.' || p === '..' || p.includes(':') || p.includes('\0'))) throw new Error(`Unsafe MANIFEST path: ${path}`);
      const bytes = readFileSync(join(root, 'extract/raw', row.grf.replace(/\.grf$/i, ''), ...parts));
      if (bytes.length !== row.bytes || sha256(bytes) !== row.sha256) throw new Error(`GRF MANIFEST mismatch: ${path}`);
      return { ...row, data: bytes };
    },
  };
}

// owners: sha -> owner already holding the same bytes (scripts/lib/private-asset-owners.mjs ownersBefore); this record then keeps sharedFrom only and writes no file.
export async function buildPack(table, client, sounds, owners = new Map()) {
  const { requests, functions, add } = collectRequests(table, sounds);
  const files = [], missing = [], outputs = new Map();
  const loaded = new Map();
  const get = path => { if (!loaded.has(path)) loaded.set(path, client.read(path)); return loaded.get(path); };
  for (const req of requests.values()) {
    if (!req.path.endsWith('.str')) continue;
    const source = get(req.path);
    if (!source) continue;
    for (const texturePath of req.texturePaths) {
      const str = decodeStr(source.data, texturePath);
      for (const layer of str.layers) for (const path of layer.texname) add(path, `${req.path}:STR`);
    }
  }
  for (const [path, req] of [...requests].sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0)) {
    const source = get(path);
    if (!source) { missing.push({ path, refs: [...req.refs].sort(compare), reason: 'not-in-client-grf-manifest' }); continue; }
    let data = source.data;
    let dimensions;
    if (/\.(tga|bmp)$/.test(path)) {
      const image = path.endsWith('.tga') ? decodeTga(data) : decodeBmp(data);
      dimensions = { width: image.width, height: image.height };
      data = await sharp(image.rgba, { raw: { ...dimensions, channels: 4 } }).png().toBuffer();
    } else if (path.endsWith('.str')) {
      // One STR may be used with multiple texture folders. Retain each binding.
      const bindings = [...req.texturePaths].sort(compare).map(texturePath => ({ texturePath, str: decodeStr(data, texturePath) }));
      // RBL accepts non-finite values in unused animation keys. JSON must not silently turn them into null.
      data = Buffer.from(`${JSON.stringify({ schema: 'odin-str/1', bindings }, (_, value) =>
        typeof value === 'number' && !Number.isFinite(value) ? { rblFloat: String(value) } : value, 1)}\n`);
    }
    const target = outputPath(path);
    if (outputs.has(target)) throw new Error(`FX output collision: ${target}`);
    const sha = sha256(data), shared = owners.get(sha);
    if (!shared) outputs.set(target, data);
    files.push({ path: target, bytes: data.length, ...(shared ? { sharedFrom: { record: shared.record, path: shared.path } } : { sha256: sha }), grf: source.grf,
      sourceGrfPath: path, sourceBytes: source.data.length, sourceSha256: sha256(source.data),
      refs: [...req.refs].sort(compare), ...dimensions });
  }
  return { outputs, record: { schema: 'odin-fx-private-assets/1', runtimeDir: RUNTIME_DIR,
    source: 'RO client GRF extracted bytes; licensed assets remain private. FUNC descriptors are not an effect engine.',
    client: { manifestSha256: client.manifestSha256 }, rbl: table.source, scope: table.scope,
    effectCount: Object.keys(table.effects).length, undefinedEffects: table.undefinedEffects,
    requestedCount: requests.size, fileCount: files.length, totalBytes: files.reduce((n, f) => n + f.bytes, 0),
    sourceBytes: files.reduce((n, f) => n + f.sourceBytes, 0), missingCount: missing.length, missing, functions, files,
  } };
}
