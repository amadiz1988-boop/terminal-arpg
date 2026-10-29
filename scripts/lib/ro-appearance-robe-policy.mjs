import { readFileSync } from 'node:fs';

// Same approved table as #281; no visual exceptions have been recorded.
const policy = JSON.parse(readFileSync(new URL('../data/costume-robe-layer-overrides.json', import.meta.url)));
if (policy.schema !== 'ro-costume-robe-layer-overrides-v1' || !policy.overrides || Array.isArray(policy.overrides)) throw Error('Invalid robe layer policy');
for (const [key, value] of Object.entries(policy.overrides)) {
  if (!/^[1-9][0-9]*\|[a-z0-9_-]+-(male|female)\|(stand|walk|sit|attack)\|[0-7]$/.test(key)
    || !['front', 'back'].includes(value?.layer) || typeof value.evidence !== 'string' || !value.evidence.trim()) throw Error('Invalid robe layer exception');
}

export function robePass(view, job, sex, group) {
  return Array.from({ length: 8 }, (_, direction) => {
    const exception = policy.overrides[`${view}|${job}-${sex}|${group}|${direction}`];
    return exception ? (exception.layer === 'front' ? 'F' : 'B') : (direction >= 3 && direction <= 5 ? 'F' : 'B');
  }).join('');
}
