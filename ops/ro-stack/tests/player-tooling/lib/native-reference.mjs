import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { createHash } from 'node:crypto';
import yaml from 'js-yaml';

export async function readNativeReference(root) {
  const files = new Map();
  const loading = new Set();
  async function load(relative, expectedType) {
    const absolute = path.resolve(root, relative);
    if (!absolute.startsWith(path.resolve(root) + path.sep)) throw new Error('NATIVE_IMPORT_OUTSIDE_ROOT');
    if (loading.has(absolute)) throw new Error('NATIVE_IMPORT_CYCLE');
    loading.add(absolute);
    const bytes = await readFile(absolute);
    files.set(relative, createHash('sha256').update(bytes).digest('hex'));
    const data = yaml.load(bytes.toString('utf8'));
    if (data?.Header?.Type !== expectedType) throw new Error(`NATIVE_DB_TYPE:${relative}`);
    const rows = [...(data.Body ?? [])];
    for (const entry of data.Footer?.Imports ?? []) {
      if (entry.Mode && entry.Mode !== 'Renewal') continue;
      rows.push(...await load(entry.Path, expectedType));
    }
    loading.delete(absolute);
    return rows;
  }
  const groups = await load('conf/groups.yml', 'PLAYER_GROUP_DB');
  const commandRows = await load('conf/atcommands.yml', 'ATCOMMAND_DB');
  const source = await readFile(path.join(root, 'src/map/atcommand.cpp'), 'utf8');
  files.set('src/map/atcommand.cpp', createHash('sha256').update(source).digest('hex'));
  const registered = [...source.matchAll(/ACMD_DEF(?:2|3)?\(\s*(?:"([^"]+)"\s*,\s*)?([a-z0-9_]+)/gi)]
    .map(m => m[1] ?? m[2]);
  const commands = [...new Set([...registered, ...commandRows.flatMap(r => [r.Command, ...(r.Aliases ?? [])])])].sort((a, b) => a.localeCompare(b));
  const byId = new Map();
  for (const row of groups) {
    const old = byId.get(row.Id) ?? {};
    byId.set(row.Id, { ...old, ...row,
      ...Object.fromEntries(['Commands', 'CharCommands', 'Permissions', 'Inherit'].map(field =>
        [field, { ...old[field], ...row[field] }])) });
  }
  const byName = new Map([...byId.values()].map(row => [row.Name, row]));
  function effective(row, seen = new Set()) {
    if (seen.has(row.Name)) throw new Error('NATIVE_GROUP_INHERITANCE_CYCLE');
    const next = new Set(seen).add(row.Name);
    /** @type {{commands: Record<string, boolean>, charCommands: Record<string, boolean>, permissions: Record<string, boolean>}} */
    const result = { commands: {}, charCommands: {}, permissions: {} };
    for (const [name, enabled] of Object.entries(row.Inherit ?? {})) {
      if (!enabled) continue;
      if (!byName.has(name)) throw new Error(`NATIVE_PARENT_UNKNOWN:${name}`);
      const inherited = effective(byName.get(name), next);
      for (const field of Object.keys(result))
        for (const [name, enabled] of Object.entries(inherited[field]))
          result[field][name] = Boolean(result[field][name] || enabled);
    }
    // pc_groups.cpp inherits command unions and permission bitwise OR after local parsing.
    for (const [field, local] of [['commands', row.Commands], ['charCommands', row.CharCommands], ['permissions', row.Permissions]])
      for (const [name, enabled] of Object.entries(local ?? {})) result[field][name] = Boolean(result[field][name] || enabled);
    return result;
  }
  return { files: Object.fromEntries(files), commands, commandHelp: commandRows,
    groups: [...byId.values()].map(row => {
      const resolved = effective(row);
      const all = resolved.permissions.all_commands === true;
      return { id: row.Id, name: row.Name, level: row.Level ?? 0,
        commands: all ? commands : Object.keys(resolved.commands).filter(k => resolved.commands[k]).sort(),
        charCommands: all ? commands : Object.keys(resolved.charCommands).filter(k => resolved.charCommands[k]).sort(),
        allCommands: all, permissions: resolved.permissions };
    }) };
}

export function fixtureCommands(scenario, reference) {
  const commands = [];
  const add = (command, args = '') => {
    if (!reference.commandHelp.some(r => r.Command === command)) throw new Error(`GM_COMMAND_UNCONFIRMED:${command}`);
    commands.push({ command, arguments: args });
  };
  if (scenario.levelDelta) add('baselevelup', String(scenario.levelDelta));
  if (scenario.jobLevelDelta) add('joblevelup', String(scenario.jobLevelDelta));
  for (const stat of ['str', 'agi', 'vit', 'int', 'dex', 'luk'])
    if (scenario.statDeltas?.[stat]) add(stat, String(scenario.statDeltas[stat]));
  if (scenario.allSkills) add('allskill');
  if (scenario.skillPointDelta) add('skillpoint', String(scenario.skillPointDelta));
  for (const item of scenario.items ?? []) add('item', `${item.id} ${item.amount}`);
  if (scenario.immune) add('monsterignore');
  // Toggle command: restore must use observed previous state, never blindly toggle twice.
  if (scenario.map) add('warp', `${scenario.map} ${scenario.x ?? 0} ${scenario.y ?? 0}`);
  return commands;
}
