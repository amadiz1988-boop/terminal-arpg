// LSC generator (G8L-211): replace every "read a dashboard core classic script and vm-run it" statement in tests and fixtures with one
// loadDashboardCore({files, context}) call. TypeScript AST + text splices; only the loading statements and the import lines they orphan
// are touched, never an assertion. Core file names come from CORE_SCRIPTS, nothing is listed here.
//   node scripts/lsc/migrate-dashboard-loaders.mjs            report only (writes lsc-report.tsv next to --out)
//   node scripts/lsc/migrate-dashboard-loaders.mjs --write    rewrite files in place
//   node scripts/lsc/migrate-dashboard-loaders.mjs --check    exit 1 when a rerun would still change a file (idempotence gate)
// Everything it will not convert (side-effect imports, source text that is edited before it runs, indirect variables) is listed in the
// report as "manual" with a reason; the generator never guesses.
import {execFileSync} from 'node:child_process';
import {readFileSync, writeFileSync} from 'node:fs';
import {dirname, relative, resolve, join} from 'node:path';
import {fileURLToPath} from 'node:url';
import ts from 'typescript';
import {CORE_SCRIPTS} from '../../ops/ro-stack/dashboard-core-loader.mjs';
import {candidateFiles, handLoaders} from '../lib/dashboard-core-hand-loaders.mjs';

const repo = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const args = process.argv.slice(2);
const WRITE = args.includes('--write'), CHECK = args.includes('--check');
const outArg = args.indexOf('--out');
const REPORT_FILE = outArg >= 0 ? resolve(args[outArg + 1]) : null;
const LOADER_MODULE = 'scripts/lib/load-dashboard-core.mjs';

const BY_FILE = new Map(Object.entries(CORE_SCRIPTS).map(([name, {file}]) => [file, name]));
const coreLiteral = text => { const m = /(?:^|[\\/])([a-z][a-z-]*\.js)$/.exec(text); return m && BY_FILE.has(m[1]) ? BY_FILE.get(m[1]) : null; };
const VM_FNS = new Set(['runInNewContext', 'runInContext']);
const SKIP = [/^ops\/ro-stack\/dashboard\//, /^ops\/ro-stack\/dashboard-core-loader\.mjs$/, /^scripts\/lsc\//, /^scripts\/lib\/load-dashboard-core\.mjs$/,
  /^scripts\/test-dashboard-core-(loader|manifest)\.mjs$/];

const strLit = n => n && (ts.isStringLiteral(n) || ts.isNoSubstitutionTemplateLiteral(n)) ? n.text : null;
const unparen = n => { while (n && ts.isParenthesizedExpression(n)) n = n.expression; return n; };
const kids = (n, out = []) => { ts.forEachChild(n, c => { out.push(c); kids(c, out); }); return out; };

const literals = [];   // {rel, value}: every string literal that mentions a core script (filled before any file is analysed)
const anchoredBy = texts => literals.find(l => texts.some(t => l.value.includes(t)))?.rel ?? null;

function analyse(rel, text) {
  const kind = rel.endsWith('.ts') ? ts.ScriptKind.TS : ts.ScriptKind.JS;
  const sf = ts.createSourceFile(rel, text, ts.ScriptTarget.Latest, true, kind);
  const notes = [];   // {line, reason}
  const edits = [];   // {start, end, text}
  // --- imports: which local names mean vm.runIn*Context / readFileSync
  const vmNs = new Set(), vmFns = new Map(), importDecls = [];
  for (const st of sf.statements) {
    if (!ts.isImportDeclaration(st)) continue;
    importDecls.push(st);
    const mod = strLit(st.moduleSpecifier), c = st.importClause;
    if (!c || !/^(node:)?vm$/.test(mod ?? '')) continue;
    if (c.name) vmNs.add(c.name.text);
    if (c.namedBindings && ts.isNamespaceImport(c.namedBindings)) vmNs.add(c.namedBindings.name.text);
    if (c.namedBindings && ts.isNamedImports(c.namedBindings)) for (const el of c.namedBindings.elements) if (VM_FNS.has((el.propertyName ?? el.name).text)) vmFns.set(el.name.text, (el.propertyName ?? el.name).text);
  }
  const vmCall = call => {
    const e = call.expression;
    if (ts.isPropertyAccessExpression(e) && ts.isIdentifier(e.expression) && vmNs.has(e.expression.text) && VM_FNS.has(e.name.text)) return e.name.text;
    if (ts.isIdentifier(e) && vmFns.has(e.text)) return vmFns.get(e.text);
    return null;
  };
  // --- reader helpers: a function (here or in a relative module) whose body reads a file and does nothing else to the text.
  // Joining a path or normalising CRLF is fine; replace/slice/split/match/mutate would change what the vm runs, so those stay manual.
  const READERS = /readFileSync|readDashboardTestFile/;
  const CHANGES_TEXT = /\.(replace|slice|split|match|substring)\(|\bmutate/;
  const declText = (file, name) => {
    for (const st of file.statements) {
      if (ts.isFunctionDeclaration(st) && st.name?.text === name) return st.getText(file);
      if (ts.isVariableStatement(st)) { const d = st.declarationList.declarations.find(x => ts.isIdentifier(x.name) && x.name.text === name); if (d) return d.getText(file); }
    }
    return null;
  };
  const helperOk = (name, file = sf, rel0 = rel, depth = 0) => {
    const body = declText(file, name);
    if (body == null) {
      for (const st of file.statements) {
        if (!ts.isImportDeclaration(st) || !st.importClause?.namedBindings || !ts.isNamedImports(st.importClause.namedBindings)) continue;
        const el = st.importClause.namedBindings.elements.find(e => e.name.text === name);
        const spec = strLit(st.moduleSpecifier);
        if (!el || !spec?.startsWith('.')) continue;
        const target = join(dirname(rel0), spec).replace(/\\/g, '/');
        try { return helperOk((el.propertyName ?? el.name).text, ts.createSourceFile(target, readFileSync(join(repo, target), 'utf8'), ts.ScriptTarget.Latest, true), target, depth + 1); } catch { return false; }
      }
      return false;
    }
    const clean = body.replace(/\.replaceAll\('\\r\\n', '\\n'\)/g, '');
    if (CHANGES_TEXT.test(clean) || depth > 2) return false;
    if (READERS.test(clean)) return true;
    // dash = name => read('.../' + name): follow one level of local helper
    return [...clean.matchAll(/\b([A-Za-z_$][\w$]*)\(/g)].some(m => m[1] !== name && declText(file, m[1]) != null && helperOk(m[1], file, rel0, depth + 1));
  };
  const isUtf8 = n => !n || ['utf8', 'utf-8'].includes(strLit(n));
  // returns {name, envExpr?, base?} | {reason} | null (not a core read)
  function classifyRead(src) {
    src = unparen(src);
    if (!ts.isCallExpression(src)) return null;
    const callee = src.expression, cname = ts.isIdentifier(callee) ? callee.text : ts.isPropertyAccessExpression(callee) ? callee.name.text : '';
    if (cname === 'readFileSync') {
      if (src.arguments.length < 1 || src.arguments.length > 2 || !isUtf8(src.arguments[1])) return null;
      const p = unparen(src.arguments[0]);
      const names = kids(p, [p]).map(strLit).filter(Boolean).map(coreLiteral).filter(Boolean);
      if (names.length !== 1) return names.length > 1 ? {reason: 'several core files in one read'} : null;
      const env = kids(p, [p]).filter(n => ts.isPropertyAccessExpression(n) && n.expression.getText(sf).endsWith('process.env'));
      if (!env.length) return {name: names[0]};
      // new URL(process.env.X ?? 'default.js', base): X replaces the file, exactly overrides[name].
      const first = ts.isNewExpression(p) && p.arguments?.length === 2 ? unparen(p.arguments[0]) : null;
      const ok = first && p.expression.getText(sf) === 'URL' && ts.isBinaryExpression(first) && first.operatorToken.kind === ts.SyntaxKind.QuestionQuestionToken && first.left.getText(sf).startsWith('process.env.');
      return ok ? {name: names[0], envExpr: first.left.getText(sf), base: p.arguments[1].getText(sf)} : {reason: 'env override in an unrecognised shape'};
    }
    if (ts.isIdentifier(callee) && src.arguments.length === 1) {
      const lit = strLit(src.arguments[0]), name = lit && coreLiteral(lit);
      if (!name) return null;
      return helperOk(callee.text) ? {name} : {reason: `helper ${callee.text}() is not a plain file reader`};
    }
    return null;
  }
  // `readcore + '; StateDelta'` (the vm result is the global itself) -> loadDashboardCore(...).StateDelta
  const GLOBALS = new Set(['StateDelta', 'CommandTracking', 'SupplyTravelGuard', 'StateApply']);
  function classifyTail(src) {
    src = unparen(src);
    if (!ts.isBinaryExpression(src) || src.operatorToken.kind !== ts.SyntaxKind.PlusToken) return null;
    const tail = /^\s*;?\s*([A-Za-z]+)\s*;?\s*$/.exec(strLit(src.right) ?? '');
    const left = classifyRead(src.left);
    return left && !left.reason && tail && GLOBALS.has(tail[1]) ? {...left, tail: tail[1]} : null;
  }
  // `{filename: ...}` only labels stack traces; the loader labels them with the real path.
  const onlyFilename = o => o && ts.isObjectLiteralExpression(o) && o.properties.every(p => ts.isPropertyAssignment(p) && p.name.getText(sf) === 'filename');
  // `for (const f of ['state-delta.js', ...]) vm.runInContext(read(f), ctx)`: a literal list of core files, one reader call per file
  function coreLoop(st) {
    const decl = ts.isVariableDeclarationList(st.initializer) && st.initializer.declarations.length === 1 ? st.initializer.declarations[0] : null;
    const list = unparen(st.expression);
    if (!decl || !ts.isIdentifier(decl.name) || !ts.isArrayLiteralExpression(list) || !list.elements.length) return null;
    const names = list.elements.map(el => (strLit(el) ? coreLiteral(strLit(el)) : null));
    let body = st.statement;
    if (ts.isBlock(body) && body.statements.length === 1) body = body.statements[0];
    const call = ts.isExpressionStatement(body) ? unparen(body.expression) : null;
    if (names.includes(null) || !call || !ts.isCallExpression(call) || !vmCall(call) || call.arguments.length !== 2) return null;
    const x = decl.name.text, src = unparen(call.arguments[0]), ctx = call.arguments[1];
    if (!ts.isCallExpression(src) || !ts.isIdentifier(src.expression) || src.arguments.length !== 1 || !helperOk(src.expression.text)) return null;
    // the helper's argument is built from the loop variable and string pieces only
    const parts = kids(src.arguments[0], [src.arguments[0]]);
    const simple = parts.every(n => ts.isIdentifier(n) ? n.text === x : strLit(n) != null || ts.isTemplateExpression(n) || ts.isTemplateHead(n) || ts.isTemplateSpan(n) || ts.isTemplateMiddle(n)
      || ts.isTemplateTail(n) || ts.isBinaryExpression(n) || n.kind === ts.SyntaxKind.PlusToken);
    if (!simple || !parts.some(n => ts.isIdentifier(n)) || kids(ctx, [ctx]).some(n => ts.isIdentifier(n) && n.text === x)) return null;
    return {names, ctx: ctx.getText(sf), call};
  }
  const itemsText = items => {
    const names = [...new Set(items.flatMap(i => i.name))];
    const over = items.filter(i => i.envExpr).map(i => `'${i.name}': ${i.envExpr} && new URL(${i.envExpr}, ${i.base})`);
    return {names, over};
  };
  // --- statements: convert vm calls, merge adjacent ones sharing a context expression
  const blocks = [];
  const collect = n => {
    if (ts.isSourceFile(n) || ts.isBlock(n) || ts.isModuleBlock(n) || ts.isCaseClause(n) || ts.isDefaultClause(n)) blocks.push(n.statements);
    // `if (cond) runInNewContext(...)` without braces: the statement is its own one-element list
    for (const body of [n.thenStatement, n.elseStatement, ts.isIterationStatement(n, false) ? n.statement : null]) if (body && ts.isExpressionStatement(body)) blocks.push([body]);
    ts.forEachChild(n, collect);
  };
  collect(sf);
  const lineOf = n => sf.getLineAndCharacterOfPosition(n.getStart(sf)).line + 1;
  const converted = [], handled = new Set();
  const loaderCall = (names, ctx, over) => `loadDashboardCore({files: [${names.map(n => `'${n}'`).join(', ')}], ${names.some(n => CORE_SCRIPTS[n].requires.some(r => !names.includes(r))) ? 'autoRequires: false, ' : ''}${ctx === 'process-global' ? "mode: 'process-global'" : `context: ${ctx}`}${over.length ? `, overrides: {${over.join(', ')}}` : ''}})`;
  for (const stmts of blocks) {
    let run = null;
    const flush = () => {
      if (!run) return;
      const {names, over} = itemsText(run.items);
      edits.push({start: run.first.getStart(sf), end: run.last.getEnd(), text: `${loaderCall(names, run.ctx, over)};`});
      run = null;
    };
    for (const st of stmts) {
      let hit = null;
      const loop = ts.isForOfStatement(st) ? coreLoop(st) : null;
      if (loop) {
        const anchor = anchoredBy([loop.call.getText(sf)]);
        if (anchor) notes.push({line: lineOf(st), reason: `anchor string in ${anchor} (mutation test edits this text)`});
        else hit = {name: loop.names, ctx: loop.ctx, line: lineOf(st), st};
        handled.add(loop.call);
      }
      const e = !loop && ts.isExpressionStatement(st) ? unparen(st.expression) : null;
      if (e && ts.isCallExpression(e) && vmCall(e) && e.arguments[0]) {
        const [src, ctx, opt, ...rest] = e.arguments, cls = classifyRead(src);
        const anchor = cls && !cls.reason ? anchoredBy([e.getText(sf)]) : null;
        if (anchor) { notes.push({line: lineOf(st), reason: `anchor string in ${anchor} (mutation test edits this text)`}); handled.add(e); }
        else if (cls && !cls.reason && ctx && !rest.length && (!opt || onlyFilename(opt))) { hit = {...cls, ctx: ctx.getText(sf), line: lineOf(st), st}; handled.add(e); }
      } else if (e && ts.isAwaitExpression(e) && ts.isCallExpression(unparen(e.expression)) && unparen(e.expression).expression.kind === ts.SyntaxKind.ImportKeyword) {
        const c = unparen(e.expression), name = coreLiteral(strLit(c.arguments[0]) ?? '');
        if (name && c.arguments.length === 1) { hit = {name, ctx: 'process-global', line: lineOf(st), st}; handled.add(c); }
      }
      if (hit && run && run.ctx === hit.ctx && /^\s*$/.test(text.slice(run.last.getEnd(), hit.st.getStart(sf)))) { run.items.push(hit); run.last = hit.st; converted.push({line: hit.line, name: hit.name}); }
      else { flush(); if (hit) { run = {ctx: hit.ctx, items: [hit], first: hit.st, last: hit.st}; converted.push({line: hit.line, name: hit.name}); } }
    }
    flush();
  }
  // --- expression position: `const D = vm.runInNewContext(readcore + '; StateDelta', ctx)` -> `loadDashboardCore({...}).StateDelta`
  for (const c of kids(sf).filter(ts.isCallExpression)) {
    if (handled.has(c) || !vmCall(c) || !c.arguments[0]) continue;
    const [src, ctx, opt, ...rest] = c.arguments, cls = classifyTail(src);
    if (cls && ctx && !rest.length && (!opt || onlyFilename(opt))) {
      const {names, over} = itemsText([cls]);
      edits.push({start: c.getStart(sf), end: c.getEnd(), text: `${loaderCall(names, ctx.getText(sf), over)}.${cls.tail}`});
      converted.push({line: lineOf(c), name: cls.name}); handled.add(c);
    }
  }
  // --- everything else that names a core script and runs it: report, never guess
  for (const c of kids(sf).filter(ts.isCallExpression)) {
    if (handled.has(c)) continue;
    if (vmCall(c) && c.arguments[0]) {
      const a0 = c.arguments[0], direct = kids(a0, [a0]).map(strLit).filter(Boolean).some(coreLiteral), cls = classifyRead(a0);
      if (cls?.reason) notes.push({line: lineOf(c), reason: cls.reason});
      else if (direct) notes.push({line: lineOf(c), reason: cls ? 'vm result is used or options not droppable' : 'core source is edited or combined before it runs'});
    } else if (c.expression.kind === ts.SyntaxKind.ImportKeyword && coreLiteral(strLit(c.arguments[0]) ?? '')) notes.push({line: lineOf(c), reason: 'dynamic import not as a bare "await import()" statement'});
  }
  // side-effect imports of core scripts run at module link time, before the importer's other imports: the conversion changes order, so it is a decision
  for (const st of importDecls) if (!st.importClause && coreLiteral(strLit(st.moduleSpecifier) ?? '')) notes.push({line: lineOf(st), reason: 'static side-effect import (hoisted, process-global decision)'});
  if (!edits.length) return {text, converted, notes, edits};
  // --- apply edits (back to front), then fix imports
  // names that appeared in the statements being replaced: a path/reader constant that only they used is dead afterwards
  const touched = new Set(kids(sf).filter(n => ts.isIdentifier(n) && edits.some(e => n.getStart(sf) >= e.start && n.getEnd() <= e.end)).map(n => n.text));
  let out = text;
  for (const e of [...edits].sort((a, b) => b.start - a.start)) out = out.slice(0, e.start) + e.text + out.slice(e.end);
  out = fixImports(rel, dropOrphans(rel, out, kind, touched), kind);
  return {text: out, converted, notes, edits};
}

// `const dashboard = new URL(...)` / `const read = f => readFileSync(...)` left with no reader after the rewrite: drop the declaration.
// Only single-declarator statements whose initializer cannot have a side effect (path arithmetic, a function), only names the replaced
// statements used, and only when nothing else in the file mentions the name.
const PURE_CALLS = new Set(['join', 'resolve', 'dirname', 'fileURLToPath', 'URL']);
function dropOrphans(rel, text, kind, names) {
  const sf = ts.createSourceFile(rel, text, ts.ScriptTarget.Latest, true, kind);
  const pure = n => {
    n = unparen(n);
    if (!n) return false;
    if (strLit(n) != null || ts.isTemplateExpression(n) || ts.isArrowFunction(n) || ts.isFunctionExpression(n) || ts.isIdentifier(n)) return true;
    if (ts.isPropertyAccessExpression(n)) return pure(n.expression) || n.expression.kind === ts.SyntaxKind.MetaProperty;
    if (ts.isNewExpression(n) || ts.isCallExpression(n)) {
      const callee = ts.isPropertyAccessExpression(n.expression) ? n.expression.name.text : n.expression.getText(sf);
      return PURE_CALLS.has(callee) && (n.arguments ?? []).every(pure);
    }
    return n.kind === ts.SyntaxKind.MetaProperty;
  };
  const cuts = [];
  for (const st of sf.statements) {
    if (!ts.isVariableStatement(st) || st.declarationList.declarations.length !== 1) continue;
    const d = st.declarationList.declarations[0];
    if (!ts.isIdentifier(d.name) || !names.has(d.name.text) || !d.initializer || !pure(d.initializer) || st.modifiers?.length) continue;
    const refs = kids(sf).filter(n => ts.isIdentifier(n) && n.text === d.name.text && n !== d.name);
    if (refs.length) continue;
    cuts.push({start: st.getFullStart(), end: st.getEnd()});
    for (const n of kids(d.initializer, [d.initializer])) if (ts.isIdentifier(n)) names.add(n.text);
  }
  for (const c of cuts.sort((a, b) => b.start - a.start)) text = text.slice(0, c.start) + text.slice(c.end);
  return cuts.length ? dropOrphans(rel, text, kind, names) : text;   // a dropped constant can orphan the one before it
}

// add the loader import; drop readFileSync / runIn*Context / vm imports that nothing uses any more
function fixImports(rel, text, kind) {
  let sf = ts.createSourceFile(rel, text, ts.ScriptTarget.Latest, true, kind);
  const used = name => kids(sf).filter(n => ts.isIdentifier(n) && n.text === name).filter(n => !ts.findAncestor(n, ts.isImportDeclaration)).length;
  const cuts = [];
  for (const st of sf.statements) {
    if (!ts.isImportDeclaration(st) || !st.importClause) continue;
    const mod = strLit(st.moduleSpecifier), c = st.importClause;
    const fsMod = /^(node:)?fs$/.test(mod), vmMod = /^(node:)?vm$/.test(mod);
    if (!fsMod && !vmMod) continue;
    const dead = [];
    if (vmMod && c.name && !used(c.name.text)) dead.push(c.name);
    if (vmMod && c.namedBindings && ts.isNamespaceImport(c.namedBindings) && !used(c.namedBindings.name.text)) dead.push(c.namedBindings);
    if (c.namedBindings && ts.isNamedImports(c.namedBindings)) {
      const els = c.namedBindings.elements, drop = els.filter(el => ((fsMod && (el.propertyName ?? el.name).text === 'readFileSync') || (vmMod && VM_FNS.has((el.propertyName ?? el.name).text))) && !used(el.name.text));
      if (drop.length === els.length && !c.name) { cuts.push({start: st.getFullStart(), end: st.getEnd()}); continue; }
      for (const el of drop) { const i = els.indexOf(el); cuts.push(i < els.length - 1 ? {start: el.getStart(sf), end: els[i + 1].getStart(sf)} : {start: i ? els[i - 1].getEnd() : el.getStart(sf), end: el.getEnd()}); }
    }
    const rest = (c.name ? 1 : 0) + (c.namedBindings ? 1 : 0);
    if (dead.length && dead.length === rest) cuts.push({start: st.getFullStart(), end: st.getEnd()});
  }
  for (const c of cuts.sort((a, b) => b.start - a.start)) text = text.slice(0, c.start) + text.slice(c.end);
  sf = ts.createSourceFile(rel, text, ts.ScriptTarget.Latest, true, kind);
  if (!sf.statements.some(s => ts.isImportDeclaration(s) && s.importClause?.namedBindings && ts.isNamedImports(s.importClause.namedBindings) && s.importClause.namedBindings.elements.some(e => e.name.text === 'loadDashboardCore'))) {
    let spec = relative(dirname(join(repo, rel)), join(repo, LOADER_MODULE)).replace(/\\/g, '/');
    if (!spec.startsWith('.')) spec = `./${spec}`;
    const imports = sf.statements.filter(ts.isImportDeclaration), line = `import {loadDashboardCore} from '${spec}';`;
    if (imports.length) { const at = imports.at(-1).getEnd(); text = `${text.slice(0, at)}\n${line}${text.slice(at)}`; }
    else { const m = /^(#!.*\n)?/.exec(text)[0]; text = `${m}${line}\n${text.slice(m.length)}`; }
  }
  return text;
}

const tracked = execFileSync('git', ['-C', repo, 'ls-files', '--', 'scripts', 'tests', 'ops/ro-stack'], {encoding: 'utf8', maxBuffer: 1 << 28}).split('\n')
  .filter(f => /\.(mjs|js|ts)$/.test(f) && !SKIP.some(re => re.test(f)));
const rows = [], changed = [];
const MENTIONS = /(skill-family|state-delta|state-apply|supply-travel-guard|command-tracking)/;
const sources = new Map(tracked.map(rel => [rel, readFileSync(join(repo, rel), 'utf8')]).filter(([, text]) => MENTIONS.test(text)));
// Mutation tests edit test/fixture text by exact string anchor. A loading statement that appears inside such a string literal
// is left alone and listed (the anchor and the mutant would both have to change together: a manual decision, not a rewrite).
for (const [rel, text] of sources) {
  const sf = ts.createSourceFile(rel, text, ts.ScriptTarget.Latest, true, rel.endsWith('.ts') ? ts.ScriptKind.TS : ts.ScriptKind.JS);
  for (const n of kids(sf)) { const value = strLit(n) ?? (ts.isTemplateExpression(n) ? n.getText(sf) : null); if (value && value.length > 30 && MENTIONS.test(value)) literals.push({rel, value}); }
}
for (const [rel, text] of sources) {
  const r = analyse(rel, text);
  if (r.text !== text) { changed.push(rel); if (WRITE) writeFileSync(join(repo, rel), r.text); }
  if (r.converted.length || r.notes.length) rows.push([rel, r.converted.length, r.notes.length ? 'manual' : 'auto', r.notes.map(n => `${n.line}:${n.reason}`).join('; ')].join('\t'));
}
// The ratchet list: whatever still loads a core script by hand after this run (the manual rows above). It only ever shrinks.
const allowFile = join(repo, 'scripts/lsc/dashboard-core-load-allowlist.json');
const allowText = `${JSON.stringify({comment: 'Files that still load a dashboard core script by hand (generated by migrate-dashboard-loaders.mjs --write). Only remove entries.',
  files: handLoaders(candidateFiles(), file => readFileSync(join(repo, file), 'utf8'))}, null, 2)}\n`;
if (WRITE) writeFileSync(allowFile, allowText);
else if (CHECK && readFileSync(allowFile, 'utf8') !== allowText) { console.error('NOT IDEMPOTENT: allowlist differs'); process.exit(1); }
const report = ['file\tconverted\tstatus\tmanual-reasons', ...rows].join('\n');
if (REPORT_FILE) writeFileSync(REPORT_FILE, `${report}\n`);
console.log(`${WRITE ? 'wrote' : 'would change'} ${changed.length} files; ${rows.filter(r => r.includes('\tmanual\t')).length} with manual leftovers`);
if (CHECK) { if (changed.length) { console.error(`NOT IDEMPOTENT: ${changed.join(', ')}`); process.exit(1); } console.log('idempotent: rerun changes nothing'); }
