// G8L-211 app.js 拆檔（M 包）共用：解析 classic app.js 的頂層節點、依「首名..末名」找包的範圍。
// 只讀；被 boundaries.mjs、move.mjs、check.mjs 共用。
import fs from 'node:fs';
import { createRequire } from 'node:module';
export const acorn = createRequire(process.cwd() + '/package.json')('acorn');

export const declNames = n => n.type === 'FunctionDeclaration' || n.type === 'ClassDeclaration' ? [n.id.name]
  : n.type === 'VariableDeclaration' ? n.declarations.flatMap(d => patternNames(d.id)) : [];
// 解構宣告（const { a, b: [c] } = …）裡被宣告的名稱
const patternNames = p => !p ? [] : p.type === 'Identifier' ? [p.name] : p.type === 'ObjectPattern' ? p.properties.flatMap(x => patternNames(x.type === 'RestElement' ? x.argument : x.value))
  : p.type === 'ArrayPattern' ? p.elements.flatMap(patternNames) : p.type === 'AssignmentPattern' ? patternNames(p.left) : p.type === 'RestElement' ? patternNames(p.argument) : [];
export const isDecl = n => declNames(n).length > 0;

export function parse(src) {
  return acorn.parse(src, { ecmaVersion: 'latest', sourceType: 'script', locations: true });
}

// packages spec（TSV）：id <tab> file <tab> segs <tab> keep（留在 app.js 的名稱，逗號分隔，無則 -）<tab> desc；segs＝以逗號分隔的「首名..末名」。範圍＝首名節點起點到末名節點終點之間的所有頂層節點。
export function readSpec(path) {
  return fs.readFileSync(path, 'utf8').split('\n').filter(r => r.trim() && !r.startsWith('#')).map(r => {
    const [id, file, segs, keep = '', desc = ''] = r.split('\t');
    return { id, file, desc, segs: segs.split(',').map(s => s.split('..')), keep: new Set(keep.split(',').filter(x => x && x !== '-')) };
  });
}

// 回傳 { nodes: 包內要搬的宣告節點（原文順序）, stay: 範圍內但留在 app.js 的節點（敘述＋keep 名單）, ranges: [[startLine,endLine]] }
export function resolvePackage(ast, pkg) {
  const byName = new Map();
  for (const n of ast.body) for (const x of declNames(n)) byName.set(x, n);
  const nodes = [], stay = [], ranges = [];
  for (const [a, b] of pkg.segs) {
    const na = byName.get(a), nb = byName.get(b ?? a);
    if (!na || !nb) throw new Error(`${pkg.id}: segment name not found: ${!na ? a : b}`);
    if (nb.start < na.start) throw new Error(`${pkg.id}: segment ${a}..${b} reversed`);
    ranges.push([na.loc.start.line, nb.loc.end.line]);
    for (const n of ast.body) if (n.start >= na.start && n.end <= nb.end) {
      if (isDecl(n) && !declNames(n).some(x => pkg.keep.has(x))) nodes.push(n); else stay.push(n);
    }
  }
  return { nodes, stay, ranges };
}
