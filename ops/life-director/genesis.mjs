// Life Director V1: minimal Character Genesis (product decision, option A).
//
// docs/roadmap/character-autonomy-player-agency.md sections 47 to 61 govern
// this module:
// - the world generates temperament; players never choose or preview it;
// - one model for every persistent character, whatever its control authority;
// - reproducible: character id + generator version always give the same
//   result, and the seed is stored so a reload never re-rolls;
// - bounded, population-shaped values: most characters sit near the middle,
//   extremes are rare (no uniform 0..100 rolls);
// - values are simulation internals, never player-facing numbers;
// - no drift in V1: lived experience will change learned disposition later,
//   through Daily Reconciliation, never through this module.
// Background, early memory seeds, sensitivities and trait correlations are
// out of scope for V1.

import { createHash } from 'node:crypto';

export const GENESIS_VERSION = 'genesis-v1';
export const TRAITS = Object.freeze(['sociability', 'risk', 'diligence', 'curiosity', 'sensitivity']);

const MEAN = 0.5;
const SD = 0.15;
const MIN = 0.05;
const MAX = 0.95;

function seedFor(charId, version) {
  return createHash('sha256').update(`${version}:${charId}`).digest();
}

// Deterministic uniform values in (0, 1) from the seed bytes.
function uniforms(seed, count) {
  const out = [];
  let block = seed;
  let offset = 0;
  while (out.length < count) {
    if (offset + 4 > block.length) { block = createHash('sha256').update(block).digest(); offset = 0; }
    out.push((block.readUInt32BE(offset) + 0.5) / 4294967296);
    offset += 4;
  }
  return out;
}

export function generateGenesis(charId, { version = GENESIS_VERSION } = {}) {
  if (!Number.isSafeInteger(charId) || charId <= 0) throw new TypeError('charId');
  const seed = seedFor(charId, version);
  const u = uniforms(seed, TRAITS.length * 2);
  const temperament = {};
  TRAITS.forEach((trait, i) => {
    // Box-Muller: a normal around the population middle, then bounded.
    const z = Math.sqrt(-2 * Math.log(u[2 * i])) * Math.cos(2 * Math.PI * u[2 * i + 1]);
    temperament[trait] = Math.round(Math.min(MAX, Math.max(MIN, MEAN + SD * z)) * 1000) / 1000;
  });
  return { charId, generatorVersion: version, genesisSeed: seed.toString('hex'), temperament };
}

function lerp(low, high, t) {
  return low + (high - low) * t;
}

// Weak V1 effects only. risk, curiosity and sensitivity are stored for later
// slices (map choice, reactions) and do not change behavior yet.
export function personalizeConfig(config, temperament) {
  if (!temperament) return config;
  const s = temperament.sociability ?? MEAN;
  const g = temperament.diligence ?? MEAN;
  return {
    ...config,
    socialBreakAfterMs: Math.round(config.socialBreakAfterMs * lerp(1.4, 0.6, s)),
    socialBreakDurationMs: Math.round(config.socialBreakDurationMs * lerp(0.5, 1.5, s)),
    minDwellMs: Math.round(config.minDwellMs * lerp(0.7, 1.3, g)),
    socialBias: Math.round((s - MEAN) * 0.2 * 1000) / 1000,
    replyToAreaMentions: s >= 0.35,
  };
}

// Words for the LLM persona. Behavior words only; never numbers or labels the
// player could read as a stat sheet.
export function personaStyle(temperament) {
  if (!temperament) return '';
  const parts = [];
  if (temperament.sociability >= 0.65) parts.push('喜歡跟人聊天');
  else if (temperament.sociability <= 0.35) parts.push('話不多');
  if (temperament.diligence >= 0.65) parts.push('做事很拚');
  else if (temperament.diligence <= 0.35) parts.push('步調悠閒');
  if (temperament.curiosity >= 0.65) parts.push('對新地方很好奇');
  return parts.length ? `個性：${parts.join('，')}。` : '';
}

// Full temperament as graded behavior words for daily reflection. Every trait
// is described (five bands), so the LLM reasons from this character's
// parameters. Numbers are never sent, so they can never leak into a diary.
const TRAIT_BANDS = Object.freeze({
  sociability: ['很怕生', '有點內向', '與人相處普通', '喜歡交朋友', '非常愛聊天'],
  risk: ['非常謹慎', '偏謹慎', '冒險心普通', '喜歡挑戰', '很愛冒險'],
  diligence: ['很懶散', '步調悠閒', '勤勞程度普通', '做事認真', '非常拚命'],
  curiosity: ['很戀舊', '偏好熟悉的地方', '好奇心普通', '對新地方好奇', '非常愛探索'],
  sensitivity: ['很粗線條', '不太在意小事', '情緒普通', '心思細膩', '非常敏感'],
});

export function temperamentWords(temperament) {
  if (!temperament) return '';
  const band = (v) => (v < 0.3 ? 0 : v < 0.43 ? 1 : v < 0.57 ? 2 : v < 0.7 ? 3 : 4);
  return '個性：' + TRAITS.map((t) => TRAIT_BANDS[t][band(temperament[t] ?? 0.5)]).join('，') + '。';
}
