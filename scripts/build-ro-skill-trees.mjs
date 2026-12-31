import { readFile, writeFile } from 'node:fs/promises';
import yaml from 'js-yaml';
import { loadJobTable } from './build-ro-job-table.mjs';

const rathenaRoot = process.env.RO_RATHENA_ROOT ?? '.local/ro-stack/rathena';
const openkoreRoot = '.local/ro-stack/openkore';
const output = 'public/ro/data/skill-trees.json';
const groundAttacks = new Set(['MG_THUNDERSTORM', 'AC_SHOWER', 'WZ_METEOR', 'WZ_VERMILION', 'WZ_STORMGUST', 'WZ_HEAVENDRIVE', 'NJ_RAIGEKISAI']);
const database = yaml.load(await readFile(`${rathenaRoot}/db/re/skill_db.yml`, 'utf8')).Body;
const skillIndex = JSON.parse(await readFile('docs/ro-asset-index/skills.json', 'utf8'));
const skillLabels = new Map(skillIndex.entries.map(entry => [entry.skillId, entry.canonicalZhHant]));
// Native persistent_agent_hunt_skill_admissible uses the same damage/target rules.
const attackMode = (handle, target, noDamage, splash) => groundAttacks.has(handle) ? 'attackGround' :
  noDamage ? null : target === 'Attack' ? 'attack' : target === 'Self' && splash ? 'attackSelf' : null;
function huntAttacks(jobs) {
  const byId = new Map(Object.values(jobs).flatMap(job => job.skills).map(skill => [skill.id, skill]));
  return database.flatMap(skill => {
    const mode = attackMode(skill.Name, skill.TargetType, skill.DamageFlags?.NoDamage === true, skill.DamageFlags?.Splash === true);
    if (!mode) return [];
    const localized = byId.get(skill.Id);
    return [{
      id: skill.Id, handle: skill.Name, name: localized?.name ?? skillLabels.get(skill.Id) ?? skill.Description ?? skill.Name,
      type: skill.Type ?? '', automationMode: mode, area: mode === 'attackGround' || skill.SplashArea !== undefined,
    }];
  }).sort((a, b) => a.id - b.id);
}
if (process.argv.includes('--hunt-only')) {
  const raw = await readFile(output, 'utf8');
  const tree = JSON.parse(raw);
  const rows = huntAttacks(tree.jobs);
  const previous = tree.huntAttacks === undefined ? '' : ',\n  "huntAttacks": ' + JSON.stringify(tree.huntAttacks);
  const end = raw.lastIndexOf('\n}');
  if (end < 0 || (previous && !raw.slice(0, end).endsWith(previous))) throw new Error('Unexpected skill catalog layout');
  await writeFile(output, raw.slice(0, end - previous.length) + ',\n  "huntAttacks": ' + JSON.stringify(rows) + raw.slice(end), 'utf8');
  console.log(`HUNT_ATTACK_CATALOG ${rows.length}`);
  process.exit(0);
}
const jobIds = {
  Novice: 0,
  Swordman: 1,
  Mage: 2,
  Archer: 3,
  Acolyte: 4,
  Merchant: 5,
  Thief: 6,
  Knight: 7,
  Priest: 8,
  Wizard: 9,
  Blacksmith: 10,
  Hunter: 11,
  Assassin: 12,
  Crusader: 14,
  Monk: 15,
  Sage: 16,
  Rogue: 17,
  Alchemist: 18,
  Bard: 19,
  Dancer: 20,
  Taekwon: 4046,
  Supernovice: 23,
  Gunslinger: 24,
  Ninja: 25,
};
// zh-TW job names come from the shared job table (scripts/data/ro-job-table.json), never a local copy.
const zhById = new Map(loadJobTable().map((job) => [job.id, job.zh]));
const jobNames = Object.fromEntries(Object.entries(jobIds).map(([key, id]) => [key, zhById.get(id)]));
const selfBuffStatuses = new Map([
  ['SM_ENDURE', 'EFST_ENDURE'],
  ['AL_ANGELUS', 'EFST_ANGELUS'],
  ['AC_CONCENTRATION', 'EFST_CONCENTRATION'],
  ['MC_LOUD', 'EFST_SHOUT'],
]);

const skillNames = new Map();
for (const line of (
  await readFile(`${openkoreRoot}/tables/twRO/skillnametable.txt`, 'utf8')
).split(/\r?\n/)) {
  const [handle, name] = line.split('#');
  if (handle && name) skillNames.set(handle, name);
}

const skillIds = new Map();
for (const line of (
  await readFile(`${openkoreRoot}/tables/twRO/skills.txt`, 'utf8')
).split(/\r?\n/)) {
  const match = line.match(/^(\d+)\s+([A-Z0-9_]+)\s+/);
  if (match) skillIds.set(match[2], Number(match[1]));
}

const descriptions = new Map();
const descriptionText = await readFile(
  `${openkoreRoot}/tables/twRO/skillsdescriptions.txt`,
  'utf8',
);
for (const match of descriptionText.matchAll(
  /^([A-Z0-9_]+)#\r?\n([\s\S]*?)\r?\n#$/gm,
)) {
  descriptions.set(
    match[1],
    match[2]
      .replace(/\^[0-9A-Fa-f]{6}/g, '')
      .replace(/\r/g, '')
      .trim(),
  );
}

function costByLevel(value, maxLevel) {
  if (Number.isFinite(Number(value)))
    return Array.from({ length: maxLevel }, () => Number(value));
  if (!Array.isArray(value)) return [];
  const costs = Array.from({ length: maxLevel }, () => 0);
  for (const entry of value) {
    const level = Number(entry?.Level),
      amount = Number(entry?.Amount);
    if (level >= 1 && level <= maxLevel && Number.isFinite(amount))
      costs[level - 1] = amount;
  }
  return costs;
}

function enabledKeys(value) {
  return Object.entries(value ?? {})
    .filter(([, enabled]) => enabled === true)
    .map(([name]) => name);
}

const skillDatabase = new Map(
  database.map((skill) => {
    const maxLevel = Number(skill.MaxLevel) || 1,
      requires = skill.Requires ?? {};
    return [
      skill.Name,
      {
        id: Number(skill.Id),
        handle: skill.Name,
        description: skill.Description ?? '',
        type: skill.Type ?? '',
        targetType: skill.TargetType ?? 'Passive',
        range: Number.isFinite(Number(skill.Range)) ? Number(skill.Range) : 0,
        splash: skill.DamageFlags?.Splash === true,
        noDamage: skill.DamageFlags?.NoDamage === true,
        splashArea: skill.SplashArea !== undefined,
        quest: skill.Flags?.IsQuest === true,
        resources: {
          spCostByLevel: costByLevel(requires.SpCost, maxLevel),
          zenyCostByLevel: costByLevel(requires.ZenyCost, maxLevel),
          weapons: enabledKeys(requires.Weapon),
          ammo: enabledKeys(requires.Ammo),
          ammoAmount: Number(requires.AmmoAmount) || 0,
        },
      },
    ];
  }),
);

// Ground skills a hunt may cast; Native persistent_agent_hunt_ground_skill holds the same list.
function automationMode(handle, description, metadata) {
  const attack = attackMode(handle, metadata.targetType, metadata.noDamage, metadata.splash);
  if (attack) return attack;
  if (
    metadata.targetType === 'Self' &&
    metadata.noDamage &&
    selfBuffStatuses.has(handle)
  )
    return 'selfBuff';
  if (
    ['Self', 'Support'].includes(metadata.targetType) &&
    (handle === 'NV_FIRSTAID' ||
      handle === 'AL_HEAL' ||
      /類型\s*:\s*恢復/u.test(description))
  )
    return 'selfRecovery';
  return null;
}

const jobs = {};
let currentJob = null;
let currentSkill = null;
let currentRequirement = null;
for (const line of (
  await readFile(`${rathenaRoot}/db/re/skill_tree.yml`, 'utf8')
).split(/\r?\n/)) {
  const jobMatch = line.match(/^  - Job: (\w+)$/);
  if (jobMatch) {
    currentJob = Object.hasOwn(jobIds, jobMatch[1]) ? jobMatch[1] : null;
    currentSkill = null;
    currentRequirement = null;
    if (currentJob)
      jobs[jobIds[currentJob]] = {
        id: jobIds[currentJob],
        key: currentJob,
        name: jobNames[currentJob],
        inherits: [],
        skills: [],
      };
    continue;
  }
  if (!currentJob) continue;
  const inheritMatch = line.match(/^      (\w+): true$/);
  if (inheritMatch && !currentSkill) {
    jobs[jobIds[currentJob]].inherits.push(inheritMatch[1]);
    continue;
  }
  const skillMatch = line.match(/^      - Name: ([A-Z0-9_]+)$/);
  if (skillMatch) {
    const handle = skillMatch[1],
      description = descriptions.get(handle) ?? '',
      metadata = skillDatabase.get(handle) ?? {
        type: '',
        targetType: 'Passive',
        range: 0,
        splash: false,
        noDamage: false,
        quest: false,
      };
    currentSkill = {
      id: skillIds.get(handle) ?? metadata.id ?? null,
      handle,
      name: skillNames.get(handle) ?? handle,
      maxLevel: 1,
      excluded: false,
      requires: [],
      description,
      englishName: metadata.description || null,
      type: metadata.type,
      targetType: metadata.targetType,
      range: metadata.range,
      automationMode: automationMode(handle, description, metadata),
      automationStatus: selfBuffStatuses.get(handle) ?? null,
      ...(groundAttacks.has(handle) || (metadata.splashArea && !metadata.noDamage && ['Attack', 'Self'].includes(metadata.targetType)) ? { area: true } : {}),
      quest: metadata.quest === true,
      resources: metadata.resources ?? {
        spCostByLevel: [],
        zenyCostByLevel: [],
        weapons: [],
        ammo: [],
        ammoAmount: 0,
      },
    };
    jobs[jobIds[currentJob]].skills.push(currentSkill);
    currentRequirement = null;
    continue;
  }
  if (!currentSkill) continue;
  const maxMatch = line.match(/^        MaxLevel: (\d+)$/);
  if (maxMatch) currentSkill.maxLevel = Number(maxMatch[1]);
  if (/^        Exclude: true$/.test(line)) currentSkill.excluded = true;
  const requirementMatch = line.match(/^          - Name: ([A-Z0-9_]+)$/);
  if (requirementMatch) {
    currentRequirement = {
      handle: requirementMatch[1],
      name: skillNames.get(requirementMatch[1]) ?? requirementMatch[1],
      level: 1,
    };
    currentSkill.requires.push(currentRequirement);
    continue;
  }
  const levelMatch = line.match(/^            Level: (\d+)$/);
  if (levelMatch && currentRequirement)
    currentRequirement.level = Number(levelMatch[1]);
}

const resolvedSkills = new Map();
function resolveJobSkills(jobKey, visiting = new Set()) {
  if (resolvedSkills.has(jobKey)) return resolvedSkills.get(jobKey);
  if (visiting.has(jobKey))
    throw new Error(`skill tree inheritance cycle: ${jobKey}`);
  const jobId = jobIds[jobKey],
    job = jobs[jobId];
  if (!job) return [];
  visiting.add(jobKey);
  const merged = new Map();
  for (const parentKey of job.inherits) {
    for (const skill of resolveJobSkills(parentKey, visiting))
      if (!skill.excluded) merged.set(skill.handle, skill);
  }
  for (const skill of job.skills) merged.set(skill.handle, skill);
  visiting.delete(jobKey);
  const skills = [...merged.values()];
  resolvedSkills.set(jobKey, skills);
  return skills;
}

const jobsThatShowInheritedSkills = new Set([
  'Knight',
  'Priest',
  'Wizard',
  'Blacksmith',
  'Hunter',
  'Assassin',
  'Crusader',
  'Monk',
  'Sage',
  'Rogue',
  'Alchemist',
  'Bard',
  'Dancer',
]);
const renderedSkills = new Map(
  Object.values(jobs).map((job) => [
    job.key,
    jobsThatShowInheritedSkills.has(job.key)
      ? resolveJobSkills(job.key)
      : job.skills,
  ]),
);
for (const job of Object.values(jobs)) {
  job.skills = renderedSkills.get(job.key);
  delete job.inherits;
}

await writeFile(
  output,
  `${JSON.stringify(
    {
      generatedAt: new Date().toISOString(),
      sources: {
        ruleset: 'Renewal',
        locale: 'zh-Hant',
      },
      jobs,
    },
    null,
    2,
  ).replace(/\n}$/, ',\n  "huntAttacks": ' + JSON.stringify(huntAttacks(jobs)) + '\n}')}\n`,
  'utf8',
);

console.log(
  Object.values(jobs)
    .map((job) => `${job.name} ${job.skills.length}`)
    .join('、'),
);
