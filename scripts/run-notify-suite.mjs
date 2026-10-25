import {mkdtempSync, readFileSync, rmSync} from 'node:fs';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {tmpdir} from 'node:os';
import {join, resolve} from 'node:path';

import {compileStage, compilePlan as compile, notifyActions as actions} from './lib/notify-plan.mjs';
export {compileStage};

export const plan = JSON.parse(readFileSync(new URL('./notify-suite.json', import.meta.url), 'utf8'));
const scripts = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).scripts;
export const compilePlan = (selected = plan, registry = scripts, platform = process.platform) => compile(selected, registry, platform);
export const notifyActions = (selected = plan, registry = scripts, platform = process.platform) => actions(selected, registry, platform);

// Compatibility view for wiring/capture consumers, always compiled from the real plan.
export const stages = compilePlan();
export function runNotifySuite(selected = plan, platform = process.platform) {
  const inventory = notifyActions(selected, scripts, platform);
  const commands = selected.map(stage => compileStage(stage, scripts, platform)).filter(command => command !== null);
  const incompatible = inventory.flatMap(action => action.platformIncompatible ?? []);
  for (const file of incompatible) console.log(`platform-incompatible: ${file}`);
  if (selected.some(stage => stage.files?.some(file => file.platforms)))
    console.log(`platform-incompatible-count: ${incompatible.length}`);
  const cache = mkdtempSync(join(tmpdir(), 'notify-analysis-'));
  const env = {...process.env, HANDLER_NATIVE_WAIT_CACHE_DIR: cache};
  try {
    for (const [program, ...args] of commands) {
      const npm = program === 'npm';
      const windows = npm && process.platform === 'win32';
      const file = windows ? process.env.ComSpec ?? 'cmd.exe' : npm ? 'npm' : process.execPath;
      const argv = windows ? ['/d', '/s', '/c', `npm ${args.join(' ')}`] : args;
      const result = spawnSync(file, argv, {stdio: 'inherit', windowsHide: true, env});
      if (result.error) {console.error(result.error); return 1;}
      if (result.status !== 0) return result.status ?? 1;
    }
    return 0;
  } finally {rmSync(cache, {recursive: true, force: true});}
}
if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1]))
  process.exitCode = runNotifySuite();
