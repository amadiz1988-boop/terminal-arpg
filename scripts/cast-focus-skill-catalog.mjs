import assert from 'node:assert/strict';

// Job keys currently exported by the player catalog. Advanced classes without a catalog row
// still use the authoritative live-skill fallback in player-skills.js.
const lineages = new Set(['Mage', 'Wizard', 'Sage', 'Acolyte', 'Priest', 'Monk']);
const id = 9001;
const handle = 'GI_CASTFOCUS';

export function addCastFocus(jobs, nativeDatabase) {
  const records = nativeDatabase.filter(row => row.Id === id || row.Name === handle);
  assert.equal(records.length, 1, 'Native must define GI_CASTFOCUS exactly once');
  const skill = records[0];
  assert.equal(skill.Id, id);
  assert.equal(skill.Name, handle);
  assert.equal(skill.MaxLevel, 1);
  assert.equal(skill.TargetType ?? 'Passive', 'Passive');
  for (const job of Object.values(jobs)) {
    const index = job.skills.findIndex(row => Number(row.id) === id || row.handle === handle);
    if (index >= 0) {
      assert.ok(lineages.has(job.key), 'GI_CASTFOCUS outside the approved lineages');
      assert.equal(Number(job.skills[index].id), id);
      assert.equal(job.skills[index].handle, handle);
    }
    if (!lineages.has(job.key)) continue;
    const row = {
      id, handle, name: '詠唱不中斷', maxLevel: 1, excluded: false, requires: [],
      description: '詠唱時間不會被中斷。只防止受擊中斷，保留原地圖限制。',
      englishName: null, type: '', targetType: 'Passive', range: 0, automationMode: null,
      automationStatus: null, quest: false,
    };
    if (index < 0) job.skills.push(row);
    else job.skills[index] = row;
  }
}
export function updateCastFocusCatalog(source, nativeDatabase) {
  const catalog = JSON.parse(source);
  const before = JSON.stringify(catalog.jobs, null, 2).replace(/\n/g, '\n  ');
  const anchor = '"jobs": ' + before;
  assert.equal(source.split(anchor).length, 2, 'Unexpected skill catalog layout');
  addCastFocus(catalog.jobs, nativeDatabase);
  const after = JSON.stringify(catalog.jobs, null, 2).replace(/\n/g, '\n  ');
  return source.replace(anchor, () => '"jobs": ' + after);
}
