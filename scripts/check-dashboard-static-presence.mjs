import {existsSync, readFileSync, realpathSync, statSync} from 'node:fs';
import {join, resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {parseArgs} from 'node:util';
import {renderDashboardStaticFiles} from './generate-dashboard-static-files.mjs';

// Explicit offline/deployment check, never a runtime disk scan or publication filter.
export function checkDashboardStaticPresence(webRoot, manifest, {overlayRoot = null, removedPaths = []} = {}) {
  renderDashboardStaticFiles({schemaVersion: 1, files: manifest.files}); // The same canonical path validation as publication.
  const removed = new Set(removedPaths.map(file => file.toLowerCase()));
  const rows = manifest.files.map(file => {
    const overlay = overlayRoot && join(overlayRoot, file);
    const target = overlay && existsSync(overlay) ? overlay : join(webRoot, file);
    return {file, isFile: !removed.has(file.toLowerCase()) && statSync(target, {throwIfNoEntry: false})?.isFile() === true};
  });
  return {total: rows.length, missing: rows.filter(row => !row.isFile), rows};
}

// Read the candidate's generated publication list as data; never execute candidate JS during planning.
async function publicationManifest(path) {
  const {default: ts} = await import('typescript');
  const source = ts.createSourceFile(path, readFileSync(path, 'utf8'), ts.ScriptTarget.Latest, true, ts.ScriptKind.JS);
  const declarations = source.statements.filter(ts.isVariableStatement).flatMap(node => [...node.declarationList.declarations]);
  const arrays = declarations.filter(node => ts.isIdentifier(node.name) && node.name.text === 'browserFiles').map(node => node.initializer);
  if (source.parseDiagnostics.length || arrays.length !== 1 || !arrays[0] || !ts.isArrayLiteralExpression(arrays[0]) ||
      !arrays[0].elements.length || arrays[0].elements.some(node => !ts.isStringLiteral(node))) throw Error('Invalid static publication module');
  return {files: arrays[0].elements.map(node => node.text)};
}

async function main() {
  try {
    const {values} = parseArgs({options: {'web-root': {type: 'string'}, 'overlay-root': {type: 'string'},
      'publication-module': {type: 'string'}, 'removed-path': {type: 'string', multiple: true}}});
    if (!values['web-root']) throw Error('Usage: check-dashboard-static-presence.mjs --web-root <directory> [--publication-module <generated policy>] [--overlay-root <candidate directory>] [--removed-path <path>]');
    const manifest = values['publication-module'] ? await publicationManifest(resolve(values['publication-module']))
      : JSON.parse(readFileSync(new URL('./dashboard-static-files.json', import.meta.url), 'utf8'));
    const result = checkDashboardStaticPresence(resolve(values['web-root']), manifest,
      {overlayRoot: values['overlay-root'] && resolve(values['overlay-root']), removedPaths: values['removed-path']});
    console.log(JSON.stringify(result, null, 2));
    process.exitCode = result.missing.length ? 1 : 0;
  } catch (error) {console.error(error.message); process.exitCode = 1;}
}
if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) void main();
