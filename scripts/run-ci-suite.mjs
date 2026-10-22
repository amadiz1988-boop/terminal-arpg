#!/usr/bin/env node
// Run package test chains without cmd.exe's 8191-character limit. No shell, eval or npm
// executable is involved. Unknown shell syntax, missing suites, cycles and spawn failures are red.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

export function commandSegments(command) {
  const segments = [[]];
  let word = '', quote = '', started = false;
  const flush = () => { if (started) segments.at(-1).push(word); word = ''; started = false; };
  for (let i = 0; i < command.length; i++) {
    const c = command[i];
    if (quote) {
      if (c === quote) quote = '';
      else word += c;
      continue;
    }
    if (c === '"' || c === "'") { quote = c; started = true; continue; }
    if (/\s/.test(c)) { flush(); continue; }
    if (c === '&' && command[i + 1] === '&') { flush(); segments.push([]); i++; continue; }
    if (/[;&|<>`$\\]/.test(c)) throw Error(`Unsupported shell syntax: ${c}`);
    word += c; started = true;
  }
  if (quote) throw Error('Unclosed command quote');
  flush();
  if (segments.some(s => !s.length)) throw Error('Empty command segment');
  return segments;
}

export function runSuite({ root, script }) {
  const pkg = JSON.parse(readFileSync(resolve(root, 'package.json'), 'utf8'));
  function run(name, parents = []) {
    if (parents.includes(name)) throw Error(`Cyclic npm script: ${name}`);
    const command = pkg.scripts?.[name];
    if (typeof command !== 'string' || !command.trim()) throw Error(`Missing package script: ${name}`);
    for (const words of commandSegments(command)) {
      if (words[0] === 'npm' && words[1] === 'run' && words.length === 3) {
        const status = run(words[2], [...parents, name]); if (status) return status;
      } else if (words[0] === 'node') {
        const args = words.slice(1), batches = [];
        if (words.join(' ').length > 24000 && args.includes('--test')) {
          const firstFile = args.findIndex(a => !a.startsWith('-'));
          if (firstFile < 0) throw Error('Oversized test invocation has no explicit files');
          const flags = args.slice(0, firstFile);
          let files = [], size = flags.join(' ').length;
          for (const file of args.slice(firstFile)) {
            if (file.startsWith('-')) throw Error('Flags must precede files in oversized test suite');
            if (size + file.length > 24000) { batches.push([...flags, ...files]); files = []; size = flags.join(' ').length; }
            files.push(file); size += file.length + 3;
          }
          batches.push([...flags, ...files]);
        } else batches.push(args);
        for (const batch of batches) {
          console.log(`CI-SUITE ${name}: node (${batch.length} arguments)`);
          const result = spawnSync(process.execPath, batch, { cwd: root, stdio: 'inherit', timeout: 30 * 60 * 1000, shell: false });
          if (result.error) throw result.error;
          if (result.status !== 0) return result.status || 1;
        }
      } else throw Error(`Unsupported CI command: ${words.join(' ')}`);
    }
    return 0;
  }
  const status = run(script);
  console.log(`CI-SUITE-DONE ${script} rc=${status}`);
  return status;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const options = { root: process.cwd(), script: 'test:g211-notify' };
    const names = { '--root': 'root', '--script': 'script' };
    for (let i = 2; i < process.argv.length; i++) {
      if (!names[process.argv[i]] || !process.argv[i + 1]) throw Error(`Unknown argument: ${process.argv[i]}`);
      options[names[process.argv[i]]] = process.argv[++i];
    }
    process.exitCode = runSuite(options);
  } catch (error) { console.error(`CI-SUITE FAIL: ${error.message}`); process.exitCode = 1; }
}
