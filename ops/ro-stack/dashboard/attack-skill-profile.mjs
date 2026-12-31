import { CONFIG_ROW_SCHEMAS, defaultConfigRow, getConfigPath } from './config-schema.mjs';
import { readFileSync } from 'node:fs';

// Pinned OpenKore attackSkillSlot ordered first-match M1 subset. This only
// transports character intent; Native/rAthena decide skill and target legality.
const admittedPaths = new Set(['skill', 'level', 'disabled', 'dist', 'maxDist', 'conditions.hp', 'conditions.sp', 'conditions.timeout', 'conditions.monstersCount']);
const defaults = defaultConfigRow('attackSkill');
let skillMetadata, catalog;
export function huntSkillCatalog() {
  if (catalog) return catalog;
  try {
    skillMetadata ??= JSON.parse(readFileSync(new URL('../../../public/ro/data/skill-trees.json', import.meta.url), 'utf8'));
    const rows = Object.values(skillMetadata.jobs).flatMap(job => job.skills);
    const attacks = skillMetadata.huntAttacks ?? rows.filter(s => ['attack', 'attackSelf', 'attackGround'].includes(s.automationMode));
    catalog = { all: new Map(rows.map(s => [s.id, s])), attacks: new Set(attacks.map(s => s.id)) };
    return catalog;
  } catch { return null; }
}
function compatibleSelfSkill(row) {
  if (row.isSelfSkill !== true) return false;
  try {
    skillMetadata ??= JSON.parse(readFileSync(new URL('../../../public/ro/data/skill-trees.json', import.meta.url), 'utf8'));
    if (Array.isArray(skillMetadata.huntAttacks))
      return skillMetadata.huntAttacks.some(skill => skill.id === Number(row.skill) && skill.automationMode === 'attackSelf');
    return Object.values(skillMetadata.jobs).some(job => job.skills.some(skill =>
      skill.id === Number(row.skill) && skill.targetType === 'Self' && skill.automationMode === 'attackSelf'));
  } catch { return false; }
}

function rangeIntent(row) {
  const values = [row.dist, row.maxDist].map(value => {
    if (!['string', 'number'].includes(typeof value) || !/^\d+$/.test(String(value).trim())) return NaN;
    return Number(value);
  });
  if (values.some(value => !Number.isInteger(value) || value < 1 || value > 30)) return null;
  // Legacy/UI defaultConfigRow inserts 1/1 even without configured range intent.
  // Preserve that accepted Native behavior; every non-default pair is transmitted.
  if (values[0] === Number(defaults.dist) && values[1] === Number(defaults.maxDist)) return {};
  return { distance: values[0], maxDistance: Math.max(...values) };
}

function percentCondition(value) {
  const text = String(value ?? '').trim();
  if (!text) return null;
  const match = /^([<>])\s*(\d{1,3})%$/.exec(text);
  if (!match) return undefined;
  const percent = Number(match[2]);
  if (percent < 1 || percent > 100) return undefined;
  return { operator: match[1], percent };
}

// OpenKore monstersCount, the '>= n' form only. Native counts in the skill's own area.
function minMonsters(value) {
  if (value === undefined || value === '') return 1;
  const count = Number(/^>=\s*(\d{1,2})$/.exec(String(value))?.[1]);
  return count >= 1 && count <= 30 ? count : null;
}

export function resolveAttackSkillProfile(config) {
  const rows = config?.combat?.skills?.attackSlots;
  if (!Array.isArray(rows)) return { ok: false, reason: 'ATTACK_SKILL_CONFIG_INVALID' };
  const slots = [];
  for (const [index, row] of rows.entries()) {
    if (row?.disabled === true) continue;
    if (!row || typeof row !== 'object' || slots.length >= 8)
      return { ok: false, reason: 'ATTACK_SKILL_SLOTS_UNSUPPORTED', index };
    for (const descriptor of CONFIG_ROW_SCHEMAS.attackSkill) {
      if (admittedPaths.has(descriptor.path)) continue;
      // Native derives its target from rAthena INF_SELF_SKILL; preserve matching intent.
      if (descriptor.path === 'isSelfSkill' && compatibleSelfSkill(row)) continue;
      if (JSON.stringify(getConfigPath(row, descriptor.path)) !== JSON.stringify(getConfigPath(defaults, descriptor.path)))
        return { ok: false, reason: 'ATTACK_SKILL_CONDITION_UNSUPPORTED', index, key: descriptor.path };
    }
    const skillText = String(row.skill ?? '').trim();
    const skillId = Number(skillText);
    if (!/^\d+$/.test(skillText) || !Number.isSafeInteger(skillId) || skillId < 1 || skillId > 65535)
      return { ok: false, reason: 'ATTACK_SKILL_ID_UNSUPPORTED', index };
    const level = Number(row.level);
    if (!Number.isInteger(level) || level < 1 || level > 100)
      return { ok: false, reason: 'ATTACK_SKILL_LEVEL_INVALID', index };
    const hp = percentCondition(row.conditions?.hp);
    const sp = percentCondition(row.conditions?.sp);
    if (hp === undefined || sp === undefined)
      return { ok: false, reason: 'ATTACK_SKILL_PERCENT_CONDITION_UNSUPPORTED', index };
    const timeoutSeconds = Number(row.conditions?.timeout ?? 0);
    if (!Number.isFinite(timeoutSeconds) || timeoutSeconds < 0 || timeoutSeconds > 3600000)
      return { ok: false, reason: 'ATTACK_SKILL_TIMEOUT_INVALID', index };
    const range = rangeIntent(row);
    if (range === null) return { ok: false, reason: 'ATTACK_SKILL_RANGE_INVALID', index };
    const monsters = minMonsters(row.conditions?.monstersCount);
    if (monsters === null) return { ok: false, reason: 'ATTACK_SKILL_MONSTERS_CONDITION_UNSUPPORTED', index };
    slots.push({
      skillId, level,
      hpOperator: hp?.operator ?? '', hpPercent: hp?.percent ?? 0,
      spOperator: sp?.operator ?? '', spPercent: sp?.percent ?? 0,
      timeoutMs: Math.round(timeoutSeconds * 1000),
      ...range,
      ...(monsters > 1 ? { minMonsters: monsters } : {}),
    });
  }
  return { ok: true, slots };
}
