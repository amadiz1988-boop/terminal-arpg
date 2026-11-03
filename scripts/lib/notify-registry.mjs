import assert from 'node:assert/strict';
import {readdirSync} from 'node:fs';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';

// Registration is explicit: adding a test requires adding its own empty .entry file.
// Separate paths merge without any local or hosting-service merge-driver setup.
/** @returns {{existing: string[], added: string[]}} */
export function readNotifyRegistry(directory = fileURLToPath(new URL('../notify-registry/', import.meta.url))) {
  const registry = {existing: [], added: []};
  for (const group of Object.keys(registry)) {
    for (const entry of readdirSync(join(directory, group), {withFileTypes: true})) {
      assert.ok(entry.isFile() && /^[\w.-]+\.mjs\.entry$/.test(entry.name), `invalid notify registration: ${group}/${entry.name}`);
      registry[group].push(`scripts/${entry.name.slice(0, -'.entry'.length)}`);
    }
    registry[group].sort();
  }
  return registry;
}
