import {registerHooks} from 'node:module';

const replacements = {
  'stale-check': ["if (modes.has('--check') && fs.readFileSync(out, 'utf8').replaceAll('\\r\\n', '\\n') !== bytes)", 'if (false)'],
  'atlas-hash': ['if (sha256(bytes) !== monster.sha256)', 'if (false)'],
  'file-inventory': ['if (JSON.stringify(actual) !== JSON.stringify(names))', 'if (false)'],
};
registerHooks({load(url, context, nextLoad) {
  const loaded = nextLoad(url, context);
  if (!url.endsWith('/build-ro-monster-private-asset-record.mjs')) return loaded;
  const [before, after] = replacements[process.env.ODIN_MONSTER_ASSET_MUTANT] || [];
  const source = String(loaded.source);
  if (!before || source.split(before).length !== 2) throw Error('MUTATION_ANCHOR_MISSING');
  return {...loaded, source: source.replace(before, after)};
}});
