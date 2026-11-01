// G8L-211 W3 r2：現有 appearance jobMap 的職業 → 身體／武器／盾／劍光 ACT 路徑（照 RBL 的路徑規則），並標出各 ACT 的聲音簽名。
// 路徑規則（RBL DBManager.js，b6ee6af5）：
//   身體 getBodyPath :1205＝인간족\몸통\<性別>\<ClassTable[job]>_<性別>（本處直接用 appearance 盤點的身體 ACT 路徑）
//   武器 getWeaponPath :2118＝인간족\<WeaponJobTable[job]>\<同>_<性別><WeaponTable[type] 或 _type>；type 0 → null（沒有武器層）
//   劍光 getWeaponTrail :2158＝同上加 WeaponTrailTable[type]
//   盾   getShieldPath :2083＝방패\<WeaponJobTable[job]>\<同>_<性別>_<ShieldTable[id]>
export const SEX_NAMES = Object.freeze(['여', '남']); // DBManager.js:111 SexTable：0＝女、1＝男

export function jobLayerRows({ bodyRecords, paths, weaponTypeIds, exists, sigOf }) {
  const clientPath = (...parts) => `data\\sprite\\${parts.join('\\')}.act`;
  const bodies = [];
  const weapons = [];
  const trails = [];
  const shields = [];
  const unresolved = [];
  const seenJobs = new Set();
  for (const record of bodyRecords) {
    const found = exists(record.act);
    if (!found) { unresolved.push(record.act); continue; }
    bodies.push({ jobId: record.jobId, jobKey: record.jobKey, sex: record.sex, act: found, sig: sigOf('body', found) ?? null });
  }
  for (const record of bodyRecords.filter((item) => !unresolved.includes(item.act))) {
    const key = `${record.jobId}:${record.sex}`;
    if (seenJobs.has(key)) continue;
    seenJobs.add(key);
    const dir = paths.weaponClass[record.jobId];
    if (dir === undefined) continue;
    const sexName = SEX_NAMES[record.sex === 'male' ? 1 : 0];
    const prefix = `${dir}_${sexName}`;
    const sexIndex = record.sex === 'male' ? 1 : 0;
    for (const type of weaponTypeIds) {
      if (type === 0) { weapons.push({ jobId: record.jobId, sex: sexIndex, type, act: null, sig: null }); continue; }
      const suffix = paths.weaponSuffix[type] ?? `_${type}`;
      const found = exists(clientPath('인간족', dir, prefix + suffix));
      if (found) weapons.push({ jobId: record.jobId, sex: sexIndex, type, act: found, sig: sigOf('weapon', found) ?? null });
      const trail = paths.weaponTrailSuffix[type];
      const trailFound = trail !== undefined && exists(clientPath('인간족', dir, prefix + trail));
      if (trailFound) trails.push({ jobId: record.jobId, sex: sexIndex, type, act: trailFound, sig: sigOf('weapon', trailFound) ?? null });
    }
    for (const [id, name] of Object.entries(paths.shieldSuffix)) {
      const found = exists(clientPath('방패', dir, `${prefix}_${name}`));
      if (found) shields.push({ jobId: record.jobId, sex: sexIndex, shield: Number(id), act: found, sig: sigOf('shield', found) ?? null });
    }
  }
  return { bodies, weapons, trails, shields, unresolved };
}
