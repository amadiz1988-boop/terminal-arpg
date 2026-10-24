import {readFileSync, statSync} from 'node:fs';
import {join, resolve} from 'node:path';
import {fileURLToPath} from 'node:url';

// Explicit offline/deployment check, never a runtime disk scan or publication filter.
export function checkDashboardStaticPresence(webRoot, manifest) {
  const rows = manifest.files.map(file => {
    const target = join(webRoot, file);
    return {file, isFile: statSync(target, {throwIfNoEntry: false})?.isFile() === true};
  });
  return {total: rows.length, missing: rows.filter(row => !row.isFile), rows};
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const args = process.argv.slice(2);
    if (args.length !== 2 || args[0] !== '--web-root') throw Error('Usage: check-dashboard-static-presence.mjs --web-root <installed dashboard directory>');
    const manifest = JSON.parse(readFileSync(new URL('./dashboard-static-files.json', import.meta.url), 'utf8'));
    const result = checkDashboardStaticPresence(resolve(args[1]), manifest);
    console.log(JSON.stringify(result, null, 2));
    process.exitCode = result.missing.length ? 1 : 0;
  } catch (error) {console.error(error.message); process.exitCode = 1;}
}
