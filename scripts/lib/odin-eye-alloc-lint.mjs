// Static allocation scan of the Odin Eye frame path (G8L-211 B0). Parses with the repo's own typescript and lists every
// allocating syntax point inside named functions, without sampling and without a JIT. It does not follow calls across
// files: the caller names every function it wants scanned. It cannot see double boxing; `helperCalls` only counts calls
// to local numeric helpers as the proxy rule for it (PLAN R4).
import ts from 'typescript';
import { BYTES } from './odin-eye-alloc-meter.mjs';

// Syntax kind -> BYTES category. Call kinds are `Call:<name>`; helper calls are `Helper:<name>`.
export const KIND_CATEGORY = Object.freeze({ ObjectLiteral: 'object', ArrayLiteral: 'array', Closure: 'closure', Template: 'string', Spread: 'array',
  New: 'object', ForOf: 'iterator', Destructure: 'iterator', TaggedTemplate: 'string', Concat: 'string' });
// Builtin and host calls that allocate (the same list the runtime meter counts) -> BYTES category.
const CALLS = new Map(('map:array filter:array slice:array splice:array concat:array flat:array flatMap:array join:string reverse:array from:array assign:object entries:array '
  + 'values:array keys:array fromEntries:object stringify:string replaceAll:string split:array padStart:string toFixed:string bind:closure then:promise '
  + 'createLinearGradient:gradient createRadialGradient:gradient createPattern:gradient createImageData:typed getImageData:typed toDataURL:string measureText:object '
  + 'createElement:dom createRange:dom createTreeWalker:dom getBoundingClientRect:rect getComputedStyle:object takeRecords:array').split(' ').map(entry => entry.split(':')));
export const ALLOCATING_CALLS = Object.freeze([...CALLS.keys()]);
const isText = node => ts.isStringLiteral(node) || ts.isTemplateExpression(node) || ts.isNoSubstitutionTemplateLiteral(node) || ts.isArrayLiteralExpression(node);

const categoryOfKind = kind => KIND_CATEGORY[kind] ?? CALLS.get(kind.slice(kind.indexOf(':') + 1));
export const bytesOfKind = kind => BYTES[categoryOfKind(kind) ?? 'boxed']; // a helper call stands for a boxed double

// The names a function-like node answers to: `function f`, `const f = () =>`, `{ f: () => … }`, `f() {}`.
function nameOf(node) {
  if (ts.isFunctionDeclaration(node) || ts.isMethodDeclaration(node)) return node.name?.text;
  const holder = ts.isVariableDeclaration(node) || ts.isPropertyAssignment(node) ? node : null;
  const init = holder?.initializer;
  if (init && (ts.isArrowFunction(init) || ts.isFunctionExpression(init))) return holder.name.text;
}

function kindsOf(node, helpers) {
  const out = [];
  if (ts.isObjectLiteralExpression(node)) out.push('ObjectLiteral');
  if (ts.isArrayLiteralExpression(node)) out.push('ArrayLiteral');
  if (ts.isArrowFunction(node) || ts.isFunctionExpression(node)) out.push('Closure');
  if (ts.isTemplateExpression(node)) out.push('Template');
  if (ts.isSpreadElement(node) || ts.isSpreadAssignment(node)) out.push('Spread');
  if (ts.isNewExpression(node)) out.push('New');
  if (ts.isForOfStatement(node)) out.push('ForOf');
  if (ts.isArrayBindingPattern(node)) out.push('Destructure');
  if (ts.isTaggedTemplateExpression(node)) out.push('TaggedTemplate');
  if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.PlusToken && (isText(node.left) || isText(node.right))) out.push('Concat');
  if (ts.isCallExpression(node)) {
    const callee = node.expression;
    const name = ts.isPropertyAccessExpression(callee) ? callee.name.text : ts.isIdentifier(callee) ? callee.text : '';
    if (ts.isPropertyAccessExpression(callee) && CALLS.has(name)) out.push('Call:' + name);
    if (ts.isIdentifier(callee) && name === 'String') out.push('Call:String');
    if (ts.isIdentifier(callee) && helpers.includes(name)) out.push('Helper:' + name);
  }
  return out;
}

// files: { path: sourceText }; roots: [{ file, names: [fn…], helperCalls?: [fn…] }].
export function scanFrameAllocations({ files, roots }) {
  const findings = [], missing = [], scanned = [];
  for (const root of roots) {
    const source = ts.createSourceFile(root.file, files[root.file], ts.ScriptTarget.ES2022, true, ts.ScriptKind.JS);
    const matched = new Map();
    const index = node => {
      const name = nameOf(node);
      if (name && root.names.includes(name)) matched.set(node, name);
      ts.forEachChild(node, index);
    };
    index(source);
    for (const name of root.names) if (![...matched.values()].includes(name)) missing.push(`${root.file}#${name}`);
    const serial = new Map();
    for (const [fnNode, fn] of matched) {
      scanned.push(`${root.file}#${fn}@${source.getLineAndCharacterOfPosition(fnNode.getStart(source)).line + 1}`);
      const visit = node => {
        // A nested root is scanned on its own; here it only costs the closure that creates it.
        const nested = matched.has(node);
        const kinds = nested || ts.isFunctionDeclaration(node) ? ['Closure'] : kindsOf(node, root.helperCalls ?? []);
        for (const kind of kinds) {
          const slot = `${fn}#${kind}`;
          const n = (serial.get(slot) ?? 0) + 1;
          serial.set(slot, n);
          const line = source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1;
          findings.push({ key: `${root.file}#${fn}#${kind}#${n}`, file: root.file, fn, kind, line, bytes: bytesOfKind(kind), text: node.getText(source).slice(0, 80) });
        }
        if (!nested) ts.forEachChild(node, visit);
      };
      ts.forEachChild(fnNode, visit);
    }
  }
  return { findings, missing, scanned };
}

// Findings grouped by file#fn#kind (stable against line shifts and against insertions earlier in a function).
export function groupFindings(findings) {
  const groups = {};
  for (const f of findings) groups[`${f.file}#${f.fn}#${f.kind}`] = (groups[`${f.file}#${f.fn}#${f.kind}`] ?? 0) + 1;
  return groups;
}
