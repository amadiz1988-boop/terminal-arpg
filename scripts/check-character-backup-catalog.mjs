// Build-time guard: runtime import graph + checked-in SQL, never a DB connection.
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { dirname, extname, relative, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import ts from 'typescript';
import { classifyCharacterTable } from '../ops/ro-stack/character-backup.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const ast = (file, text) => ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.JS);
const sqlText = text => text
  .replace(/\/\*(?:M)?!\d*[ \t]*([\s\S]*?)\*\//gi, (match, body) => match.slice(0, match.length - body.length - 2).replace(/[^\r\n]/g, ' ') + body + '  ')
  .replace(/\/\*[\s\S]*?\*\/|--[^\r\n]*|#[^\r\n]*|'(?:''|\\.|[^'\\])*'/g, match => match.replace(/[^\r\n]/g, ' '));

export function checkSchemaSources(sources) {
  const tables = [], issues = [];
  for (const { file, text } of sources) {
    const fragments = [];
    if (extname(file) === '.sql') fragments.push({ text, line: 1 });
    else {
      const source = ast(file, text);
      function visit(node) {
        if (ts.isStringLiteralLike(node)) {
          let parent = node.parent;
          while (ts.isParenthesizedExpression(parent)) parent = parent.parent;
          fragments.push({ text: node.text,
            concatenated: ts.isBinaryExpression(parent) && parent.operatorToken.kind === ts.SyntaxKind.PlusToken,
            line: source.getLineAndCharacterOfPosition(node.getStart()).line + 1 });
        }
        if (ts.isTemplateExpression(node)) fragments.push({
          text: node.head.text + node.templateSpans.map(span => '${dynamic}' + span.literal.text).join(''),
          line: source.getLineAndCharacterOfPosition(node.getStart()).line + 1,
        });
        ts.forEachChild(node, visit);
      }
      visit(source);
    }
    for (const fragment of fragments) {
      const sql = sqlText(fragment.text);
      if ((fragment.concatenated && /\bCREATE\s+(?:OR\s+REPLACE\s+)?(?:TEMPORARY\s+)?TABLE\b/i.test(sql)) ||
          /^\s*CREATE\s+(?:OR\s+REPLACE\s+)?(?:TEMPORARY\s+)?TABLE(?:\s+IF\s+NOT\s+EXISTS)?\s*$/i.test(sql)) {
        issues.push({ file, line: fragment.line, code: 'UNRESOLVED_CREATE_TABLE' });
        continue;
      }
      for (const match of sql.matchAll(/\bCREATE\s+(?:OR\s+REPLACE\s+)?(?:TEMPORARY\s+)?TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?([^\s(]+)/gi)) {
        const name = match[1].replace(/^`([^`]+)`$/, '$1');
        const location = { file, line: fragment.line + sql.slice(0, match.index).split('\n').length - 1 };
        if (!/^[A-Za-z0-9_]+$/.test(name)) {
          issues.push({ ...location, code: 'DYNAMIC_OR_QUALIFIED_TABLE', name });
          continue;
        }
        let classification;
        try { classification = classifyCharacterTable(name); }
        catch { classification = 'UNKNOWN'; issues.push({ ...location, code: 'UNKNOWN_SCOPE', name }); }
        tables.push({ ...location, name, classification });
      }
    }
  }
  return { tables, issues, unknownScope: [...new Set(issues.filter(i => i.code === 'UNKNOWN_SCOPE').map(i => i.name))] };
}

export function checkRepositoryCatalog(repository = root) {
  const files = new Set();
  const pending = [resolve(repository, 'ops/ro-stack/dashboard.mjs')];
  while (pending.length) {
    const file = pending.pop();
    if (files.has(file)) continue;
    files.add(file);
    const source = ast(file, readFileSync(file, 'utf8'));
    function visit(node) {
      const specifier = (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) ? node.moduleSpecifier :
        ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword ? node.arguments[0] : null;
      if (specifier && ts.isStringLiteral(specifier) && specifier.text.startsWith('.')) {
        const dependency = resolve(dirname(file), specifier.text);
        if (['.mjs', '.js', '.ts'].includes(extname(dependency))) pending.push(dependency);
      }
      ts.forEachChild(node, visit);
    }
    visit(source);
  }
  const sqlFiles = execFileSync('git', ['ls-files', '-z', '--cached', '--others', '--exclude-standard', '--', 'ops/ro-stack'],
    { cwd: repository, encoding: 'utf8', windowsHide: true }).split('\0').filter(file => file.endsWith('.sql'));
  for (const file of sqlFiles) files.add(resolve(repository, file));
  return checkSchemaSources([...files].sort().map(file => ({ file: relative(repository, file).replaceAll('\\', '/'), text: readFileSync(file, 'utf8') })));
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  try {
    const report = checkRepositoryCatalog();
    console.log(JSON.stringify(report));
    process.exitCode = report.issues.length ? 1 : 0;
  } catch (error) {
    console.error(JSON.stringify({ code: 'SOURCE_SCAN_FAILED', message: error.message }));
    process.exitCode = 1;
  }
}
