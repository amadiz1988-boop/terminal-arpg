// Evaluate pinned RBL tables as written, as rbl-sound-tables does. No renderer/FUNC is executed.
import { readFileSync } from 'node:fs';
import { compileFunction } from 'node:vm';
import ts from 'typescript';
import { gitBlobId, decodeFileName } from './rbl-sound-tables.mjs';

const fixture = new URL('../fixtures/rbl-fx-00018f7/', import.meta.url);
const symbolName = Symbol('rbl import');
const imported = name => new Proxy(function () {}, {
  get: (_, key) => key === symbolName ? name : imported(`${name}.${String(key)}`),
  apply: () => { throw new Error(`Unexpected RBL table initialization call: ${name}`); },
});

export function loadEffectSource(dir = fixture) {
  const meta = JSON.parse(readFileSync(new URL('SOURCE.json', dir), 'utf8'));
  const text = {};
  for (const [path, blob] of Object.entries(meta.blobs)) {
    const bytes = readFileSync(new URL(path.split('/').pop(), dir));
    if (gitBlobId(bytes) !== blob) throw new Error(`RBL effect blob mismatch: ${path}`);
    text[path.split('/').pop().replace('.js', '')] = bytes.toString('latin1');
  }
  return { meta, text };
}

// A pinned module is evaluated as written, together with the pinned modules it imports (00018f7 EffectTable.js:40-51 takes rows from
// DB/Effects/*, which read the *Sim.js numbers). The FUNC sources are pinned as text only: they and every unpinned import stay stand-ins.
const TEXT_ONLY = ['Songs', 'LPEffect', 'SpiderWeb', 'PropertyGround', 'MagicRing'];
const moduleName = path => path.split('/').pop().replace('.js', '');
function run(text, path, cache = new Map()) {
  const module = moduleName(path);
  if (cache.has(module)) return cache.get(module);
  const scope = {}, names = [];
  const body = text[module].replace(/^import\s+([^;']+?)\s+from\s+'([^']+)';?[ \t]*$/gm, (_, clause, from) => {
    const real = Object.hasOwn(text, moduleName(from)) && !TEXT_ONLY.includes(moduleName(from)) ? run(text, from, cache) : null;
    const [, standard, named = ''] = clause.match(/^(\w+)?\s*,?\s*(?:\{([^}]*)\})?$/) ?? [];
    if (!standard && !named) throw new Error(`Unsupported RBL import in ${path}: ${clause}`);
    if (standard) scope[standard] = real ? real.default : imported(standard);
    for (const [, name, local = name] of named.matchAll(/(\w+)(?:\s+as\s+(\w+))?/g)) {
      if (real && !Object.hasOwn(real, name)) throw new Error(`RBL ${from} does not export ${name}`);
      scope[local] = real ? real[name] : imported(local);
    }
    return '';
  }).replace(/^export default\s+/m, 'const __default = ').replace(/^export\s+(const|function)\s+(\w+)/gm, (_, kind, name) => {
    names.push(name);
    return `${kind} ${name}`;
  });
  if (/^(?:import|export)\b/m.test(body)) throw new Error(`Unsupported RBL module syntax: ${path}`);
  const exported = compileFunction(`${body}\nreturn { default: typeof __default === 'undefined' ? undefined : __default, ${names.join(', ')} };`,
    Object.keys(scope))(...Object.values(scope));
  cache.set(module, exported);
  return exported;
}

function serialize(value) {
  if (typeof value === 'function') return value[symbolName]
    ? { rblSymbol: value[symbolName] } : { rblFunction: value.toString() };
  if (Array.isArray(value)) return value.map(serialize);
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, serialize(v)]));
  return typeof value === 'string' ? decodeFileName(value) : value;
}

// Collect both sides of job-dependent returns without calling EntityManager or a renderer.
// Only finite literal alternatives are supported; new upstream forms must fail closed.
function selectorEffects(selector, skill, field) {
  const unresolved = () => { throw new Error(`Unresolved SkillEffect ${skill}.${field}: ${selector}`); };
  const ast = ts.createSourceFile('selector.js', `const selector = (${selector});`, ts.ScriptTarget.Latest, true, ts.ScriptKind.JS);
  if (ast.parseDiagnostics.length) unresolved();
  let fn = ast.statements[0]?.declarationList?.declarations[0]?.initializer;
  while (fn && ts.isParenthesizedExpression(fn)) fn = fn.expression;
  if (!fn || !(ts.isArrowFunction(fn) || ts.isFunctionExpression(fn))) unresolved();
  let expression = fn.body;
  if (ts.isBlock(expression)) {
    const statements = expression.statements;
    if (!statements.length || statements.slice(0, -1).some(node => !ts.isVariableStatement(node)) ||
        !ts.isReturnStatement(statements.at(-1))) unresolved();
    expression = statements.at(-1).expression;
  }
  let remaining = 128;
  const alternatives = (node, depth = 0) => {
    if (!node || depth > 32 || --remaining < 0) return unresolved();
    if (ts.isNumericLiteral(node)) return [Number(node.text)];
    if (ts.isStringLiteralLike(node)) return [node.text];
    if (ts.isParenthesizedExpression(node)) return alternatives(node.expression, depth + 1);
    if (ts.isArrayLiteralExpression(node)) return node.elements.flatMap(child => alternatives(child, depth + 1));
    if (ts.isConditionalExpression(node)) return [
      ...alternatives(node.whenTrue, depth + 1), ...alternatives(node.whenFalse, depth + 1),
    ];
    return unresolved();
  };
  const effects = alternatives(expression);
  if (!effects.length) unresolved();
  return effects;
}

// Every effect id of the pinned EffectTable (the keys Legacy's EffectManager can be asked for).
export const allEffectIds = source => Object.keys(run(source.text, 'DB/Effects/EffectTable.js').default);

export function buildEffectTables(source, projectIds, mobIds, approvedIds = null) {
  const { text, meta } = source;
  const skillEffects = run(text, 'DB/Skills/SkillEffect.js').default;
  const table = run(text, 'DB/Effects/EffectTable.js').default;
  const base = new Set();
  for (const id of [...projectIds, ...mobIds]) {
    for (const [key, value] of Object.entries(skillEffects[id] ?? {})) {
      if (!/effectId/i.test(key)) continue;
      const effects = [value].flat();
      if (typeof value === 'function') effects.splice(0, 1, ...selectorEffects(value, id, key));
      for (const effect of effects) {
        if (typeof effect === 'number' || typeof effect === 'string') base.add(String(effect));
      }
    }
  }
  if (approvedIds && [...base].some(id => !approvedIds.includes(id))) throw new Error('RBL skill effects exceed approved scope');
  const selected = new Set([...(approvedIds ?? base), '0', '1', '336', 'ef_arrow_projectile']);
  const effects = {};
  const undefinedEffects = [];
  for (const id of [...selected].sort((a, b) => a < b ? -1 : a > b ? 1 : 0)) {
    if (!table[id]) { undefinedEffects.push(id); continue; }
    effects[id] = serialize(table[id]);
  }
  const functionSources = Object.fromEntries(TEXT_ONLY.map(name => [name, text[name]]));
  return { schema: 'odin-effect-table/1', source: meta, functionSources, scope: {
    projectSkills: projectIds.length, mobSkills: mobIds.length, skillEffectCount: approvedIds?.length ?? base.size,
    evaluatedSkillEffectCount: base.size,
    extraEffects: ['0', '1', '336', 'ef_arrow_projectile'],
  }, undefinedEffects, effects };
}

export function renderEffectModule(table) {
  const { functionSources: _functionSources, ...runtime } = table;
  return `// GENERATED by scripts/generate-odin-fx-pack.mjs --write. Do not edit.\n// FUNC values are source/symbol descriptors, never executable engine code.\nexport const ODIN_EFFECT_TABLE = ${JSON.stringify(runtime, null, 1)};\n`;
}
