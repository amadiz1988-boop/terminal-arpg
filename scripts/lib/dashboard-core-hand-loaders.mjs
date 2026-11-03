// Which tracked files still load a dashboard core classic script by hand (vm run or import next to a core file name).
// Shared by the ratchet test and the LSC generator (which writes the allowlist), so both use one definition.
import {execFileSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {CORE_SCRIPTS} from '../../ops/ro-stack/dashboard-core-loader.mjs';

const HAND_LOAD = /\b(runInNewContext|runInContext)\b|\bimport\b/;
const CORE_FILE = new RegExp(`\\b(${Object.values(CORE_SCRIPTS).map(row => row.file.replace('.', '\\.')).join('|')})`);
const repoRoot = fileURLToPath(new URL('../../', import.meta.url));

export function handLoaders(files, readFile) {
  return files.filter(file => readFile(file).split('\n').some(line => !/^\s*(\/\/|\*)/.test(line) && HAND_LOAD.test(line) && CORE_FILE.test(line)));
}
// The browser files, the loader and its own tests legitimately name core scripts.
export function candidateFiles(root = repoRoot) {
  return execFileSync('git', ['-C', root, 'ls-files', '--', 'scripts', 'tests', 'ops/ro-stack'], {encoding: 'utf8', maxBuffer: 1 << 28})
    .split('\n').filter(file => /\.(mjs|js|ts)$/.test(file) && !file.startsWith('ops/ro-stack/dashboard/') && file !== 'ops/ro-stack/dashboard-core-loader.mjs'
      && !/^scripts\/test-dashboard-core-(loader|manifest)\.mjs$/.test(file) && !file.startsWith('scripts/lsc/'));
}
