import {createHash} from 'node:crypto';
import {existsSync, readFileSync, realpathSync, statSync} from 'node:fs';
import {isAbsolute, relative, resolve, sep} from 'node:path';
import {fileURLToPath} from 'node:url';
import {parseArgs} from 'node:util';
import {renderDashboardStaticFiles} from './generate-dashboard-static-files.mjs';
import {productionItemDropFile} from '../ops/ro-stack/production-item-drop-files.mjs';

// Explicit offline/deployment check, never a runtime disk scan or publication filter.
let serviceMediaRows;
function readServiceMedia() {
  if (!serviceMediaRows) {
    const text = readFileSync(new URL('../ops/ro-stack/dashboard/service-media-manifest.json', import.meta.url), 'utf8');
    const parsed = JSON.parse(text);
    if (parsed.schemaVersion !== 1 || !Array.isArray(parsed.assets)) throw new Error('service media manifest shape');
    serviceMediaRows = parsed.assets;
  }
  return serviceMediaRows;
}
export function checkDashboardStaticPresence(webRoot, manifest, {repoRoot = resolve(webRoot, '../../..'), overlayRoot = null, removedPaths = []} = {}) {
  renderDashboardStaticFiles({schemaVersion: 1, files: manifest.files}); // The same canonical path validation as publication.
  const repo = resolve(repoRoot), pathKey = path => process.platform === 'win32' ? path.toLowerCase() : path;
  const removed = new Set(removedPaths.map(file => {
    const normalized = file.replaceAll('\\', '/').replace(/^\/+/, ''), target = resolve(repo, normalized), rel = relative(repo, target);
    if (/^[a-z]:/i.test(normalized) || !rel || rel === '..' || rel.startsWith('..' + sep) || isAbsolute(rel)) throw Error(`Removed path outside repo: ${file}`);
    return pathKey(target);
  }));
  const rows = manifest.files.map(file => {
    // Resolve exactly what serveFile opens, then apply the sparse candidate and deletions to that repo-relative target.
    const served = productionItemDropFile(repo, `/${file}`) ?? resolve(webRoot, file);
    const rel = relative(repo, served);
    if (overlayRoot && (rel === '..' || rel.startsWith('..' + sep) || isAbsolute(rel))) throw Error(`Asset outside repo: ${served}`);
    const overlay = overlayRoot && resolve(overlayRoot, rel);
    const target = overlay && existsSync(overlay) ? overlay : served;
    const present = !removed.has(pathKey(served)) && statSync(target, {throwIfNoEntry: false})?.isFile() === true;
    // Hashed public service media must be the listed bytes, not just a same-named file.
    const listed = readServiceMedia().find(row => row.file === file.replaceAll('\\', '/') && row.hashed === true);
    const digestOk = !listed || (present && createHash('sha256').update(readFileSync(target)).digest('hex') === listed.sha256 && statSync(target).size === listed.bytes);
    return {file, isFile: present && digestOk};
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
    const {values} = parseArgs({options: {'web-root': {type: 'string'}, 'repo-root': {type: 'string'}, 'overlay-root': {type: 'string'},
      'publication-module': {type: 'string'}, 'removed-path': {type: 'string', multiple: true}}});
    if (!values['web-root']) throw Error('Usage: check-dashboard-static-presence.mjs --web-root <dashboard directory> [--repo-root <repo>] [--publication-module <generated policy>] [--overlay-root <candidate repo>] [--removed-path <repo-relative path>]');
    const manifest = values['publication-module'] ? await publicationManifest(resolve(values['publication-module']))
      : JSON.parse(readFileSync(new URL('./dashboard-static-files.json', import.meta.url), 'utf8'));
    const result = checkDashboardStaticPresence(resolve(values['web-root']), manifest,
      {repoRoot: values['repo-root'] && resolve(values['repo-root']), overlayRoot: values['overlay-root'] && resolve(values['overlay-root']), removedPaths: values['removed-path']});
    console.log(JSON.stringify(result, null, 2));
    process.exitCode = result.missing.length ? 1 : 0;
  } catch (error) {console.error(error.message); process.exitCode = 1;}
}
if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) void main();
