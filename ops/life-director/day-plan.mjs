// Life Director V1: daily intent (product decision C, 2026-09-29).
//
// Once per game day a resident forms a day plan: a motive, up to three
// preferred hunt maps and a one-line reason. The LLM may propose it; it can
// only pick from the legal options given to it (shared teleport catalog, level
// fit), it never touches game state, and the plan is recorded as intent, never
// as fact. Over the call caps, on timeout, error or invalid output, the
// resident plans from its temperament and experience with fixed rules.
// Execution still goes through policy.mjs and the Persistent Agent.

import { MOTIVES, describeExperience, scoreMap } from './experience.mjs';
import { checkDiary, factualDiary } from './day-facts.mjs';
import { effectiveTemperament, moodEffects } from './mood.mjs';
import { TRAVEL_HELPER_NAME } from './voice.mjs';

const HOUR = 3_600_000;
const DAY = 86_400_000;
const TAIPEI_OFFSET = 8 * HOUR;

export const MOTIVE_WORDS = Object.freeze({
  LEVEL_UP: '想變強、多練等級', EARN_ZENY: '想多賺點錢', EXPLORE: '想去沒去過的地方看看',
  SOCIALIZE: '想找人聊天交朋友', REST: '想放慢步調休息一下',
});

// Low temperature: the plan follows the character's parameters; wording may vary.
export const DAY_PLAN_LIMITS = Object.freeze({ timeoutMs: 8_000, maxReasonChars: 60, candidates: 8, temperature: 0.3 });

export function gameDay(now) {
  return Math.floor((now + TAIPEI_OFFSET) / DAY);
}

export function rankOptions({ options, baseLevel, experience, temperament, motive, previousMap }) {
  return options
    .map((option) => ({ option, score: scoreMap({ option, baseLevel, experience, temperament, motive, previousMap }).total }))
    .sort((a, b) => b.score - a.score || a.option.map.localeCompare(b.option.map));
}

// Deterministic fallback: only temperament and experience pick the motive.
// No random or seeded variation; the same character in the same situation
// makes the same plan.
export function ruleDayPlan({ charId, day, temperament = {}, experience = {}, options, baseLevel, previousMap, mood = null }) {
  const t = (k) => temperament[k] ?? 0.5;
  const m = mood ? moodEffects(mood, temperament) : { rest: 0, social: 0 };
  const unexplored = options.some((o) => !(experience[o.map]?.huntMs > 0));
  const weights = {
    LEVEL_UP: 0.45 + (t('diligence') - 0.5),
    EARN_ZENY: 0.35 + (t('diligence') - 0.5) * 0.5,
    EXPLORE: unexplored ? 0.3 + (t('curiosity') - 0.5) * 1.2 : 0,
    SOCIALIZE: 0.25 + (t('sociability') - 0.5) * 1.2 + m.social,
    REST: 0.2 + (0.5 - t('diligence')) * 0.8 + m.rest,
  };
  void charId;
  const motive = MOTIVES.map((m) => [m, weights[m]])
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0][0];
  const today = mood ? effectiveTemperament(temperament, mood) : temperament;
  const maps = rankOptions({ options, baseLevel, experience, temperament: today, motive, previousMap }).slice(0, 3).map((r) => r.option.map);
  return { day, motive, maps, reason: MOTIVE_WORDS[motive], source: 'RULE' };
}

export function buildDayPlanPrompt({ name, style = '', baseLevel, candidates, experience }) {
  const lines = candidates.map(({ option }) =>
    `- ${option.map}（${option.name ?? option.map}，怪物等級 ${option.levelRange.min} 到 ${option.levelRange.max}，${option.dungeon ? '地城' : '野外'}，${describeExperience(experience, option.map)}）`);
  const motives = MOTIVES.map((m) => `${m}：${MOTIVE_WORDS[m]}`).join('；');
  return {
    system: `你是 RO 世界裡的居民「${name}」，等級 ${baseLevel}。${style}依照你的個性和最近的經歷，決定今天想做什麼。只能從提供的清單選擇，不可自創地點或事件。只回 JSON。`,
    user: `可選的動機：${motives}\n可去的狩獵地圖：\n${lines.join('\n')}\n請回傳 {"motive":"動機代碼","maps":["最多三個地圖代碼，依偏好排序"],"reason":"一句繁體中文，30 字內"}`,
    temperature: DAY_PLAN_LIMITS.temperature,
  };
}

export function parseDayPlan(text, legalMaps, { maxReasonChars = DAY_PLAN_LIMITS.maxReasonChars } = {}) {
  const match = String(text ?? '').match(/\{[\s\S]*\}/);
  if (!match) return { plan: null, error: 'NO_JSON' };
  let raw;
  try { raw = JSON.parse(match[0]); } catch { return { plan: null, error: 'BAD_JSON' }; }
  if (!MOTIVES.includes(raw?.motive)) return { plan: null, error: 'BAD_MOTIVE' };
  const legal = new Set(legalMaps);
  const maps = [...new Set((Array.isArray(raw.maps) ? raw.maps : []).filter((m) => legal.has(m)))].slice(0, 3);
  let reason = String(raw.reason ?? '').replace(/[\r\n\t]+/g, ' ').replace(/https?:\/\/\S+/g, '').trim();
  if ([...reason].length > maxReasonChars) reason = [...reason].slice(0, maxReasonChars).join('');
  return { plan: { motive: raw.motive, maps, reason: reason || MOTIVE_WORDS[raw.motive] }, error: null };
}

// One plan per resident per game day. usage is the dialogue usage object;
// a day-plan call counts toward the same global and per-resident caps.
export async function planDay({ provider, charId, name, style, temperament, experience, options, baseLevel,
  previousMap, now, usage, limits, planLimits = DAY_PLAN_LIMITS }) {
  const day = gameDay(now);
  const fallback = (why) => ({ plan: { ...ruleDayPlan({ charId, day, temperament, experience, options, baseLevel, previousMap }), fallback: why }, called: false });
  if (!options?.length) return fallback('NO_LEGAL_OPTIONS');
  if (!provider) return fallback('NO_PROVIDER');
  const calls = (usage?.calls ?? []).filter((c) => now - c.at < DAY);
  if (calls.length >= limits.globalDay) return fallback('GLOBAL_DAILY_CAP');
  if (calls.filter((c) => c.residentId === charId).length >= limits.perResidentDay) return fallback('RESIDENT_DAILY_CAP');
  const candidates = rankOptions({ options, baseLevel, experience, temperament, motive: 'LEVEL_UP', previousMap })
    .slice(0, planLimits.candidates);
  const prompt = buildDayPlanPrompt({ name, style, baseLevel, candidates, experience });
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), planLimits.timeoutMs);
  try {
    const text = await provider(prompt, { signal: controller.signal });
    const parsed = parseDayPlan(text, candidates.map((c) => c.option.map), planLimits);
    if (!parsed.plan) return { ...fallback(`LLM_${parsed.error}`), called: true };
    return { plan: { day, ...parsed.plan, source: 'LLM' }, called: true };
  } catch {
    return { ...fallback('LLM_UNAVAILABLE'), called: true };
  } finally {
    clearTimeout(timer);
  }
}

// Daily reflection: ONE call writes today's diary and tomorrow's plan
// (section 35: structured daily summary, LLM once). The diary must cite the
// numbered facts and pass checkDiary, otherwise the factual diary is used.
// The plan must pass parseDayPlan, otherwise the rule plan is used. Both
// fallbacks are independent, so a bad diary never discards a good plan.
export function buildReflectionPrompt({ name, style = '', moodText = '', baseLevel, facts, candidates, experience }) {
  const factLines = facts.map((f) => `${f.id}：${f.text}`).join('\n');
  const mapLines = candidates.map(({ option }) =>
    `- ${option.map}（${option.name ?? option.map}，怪物等級 ${option.levelRange.min} 到 ${option.levelRange.max}，${option.dungeon ? '地城' : '野外'}，${describeExperience(experience, option.map)}）`).join('\n');
  const motives = MOTIVES.map((m) => `${m}：${MOTIVE_WORDS[m]}`).join('；');
  return {
    system: `你是 RO 世界裡的居民「${name}」，等級 ${baseLevel}。${style}${moodText}在這個世界，遠距離傳送由${TRAVEL_HELPER_NAME}協助。今天結束了。先用第一人稱寫今天的日記，只能寫事實清單裡的事，並標出引用的事實編號；再依照你的個性、狀態和經歷，決定明天想做什麼，只能從提供的清單選。只回 JSON。`,
    user: `今天的事實：\n${factLines}\n明天可選的動機：${motives}\n明天可去的狩獵地圖：\n${mapLines}\n請回傳 {"diary":"繁體中文日記，120 字內","facts":["引用的事實編號"],"tomorrow":{"motive":"動機代碼","maps":["最多三個地圖代碼"],"reason":"一句繁體中文，30 字內"}}`,
    temperature: DAY_PLAN_LIMITS.temperature,
  };
}

export async function reflectDay({ provider, charId, name, style, moodText, temperament, mood, experience, options,
  baseLevel, previousMap, facts, knownNames = [], now, usage, limits, planLimits = DAY_PLAN_LIMITS }) {
  const day = gameDay(now);
  const todayTemperament = mood ? effectiveTemperament(temperament, mood) : temperament;
  const rulePlan = (why) => ({ ...ruleDayPlan({ charId, day, temperament, experience, options, baseLevel, previousMap, mood }), fallback: why });
  const plainDiary = { text: factualDiary(facts), factIds: facts.map((f) => f.id), source: 'FACTUAL' };
  const fallback = (why, called = false) => ({ diary: { ...plainDiary, fallback: why }, plan: rulePlan(why), called });
  if (!options?.length) return fallback('NO_LEGAL_OPTIONS');
  if (!provider) return fallback('NO_PROVIDER');
  const calls = (usage?.calls ?? []).filter((c) => now - c.at < DAY);
  if (calls.length >= limits.globalDay) return fallback('GLOBAL_DAILY_CAP');
  if (calls.filter((c) => c.residentId === charId).length >= limits.perResidentDay) return fallback('RESIDENT_DAILY_CAP');
  const candidates = rankOptions({ options, baseLevel, experience, temperament: todayTemperament, motive: 'LEVEL_UP', previousMap })
    .slice(0, planLimits.candidates);
  const prompt = buildReflectionPrompt({ name, style, moodText, baseLevel, facts, candidates, experience });
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), planLimits.timeoutMs);
  let text;
  try { text = await provider(prompt, { signal: controller.signal }); }
  catch { return fallback('LLM_UNAVAILABLE', true); }
  finally { clearTimeout(timer); }
  const match = String(text ?? '').match(/\{[\s\S]*\}/);
  let raw = null;
  try { raw = match ? JSON.parse(match[0]) : null; } catch { raw = null; }
  if (!raw) return fallback('LLM_BAD_JSON', true);
  const checked = checkDiary(raw.diary, raw.facts, facts, { knownNames });
  const diary = checked.ok
    ? { text: checked.diary, factIds: checked.cited, source: 'LLM' }
    : { ...plainDiary, fallback: `LLM_DIARY_${checked.error}` };
  const parsed = parseDayPlan(JSON.stringify(raw.tomorrow ?? {}), candidates.map((c) => c.option.map), planLimits);
  const plan = parsed.plan ? { day, ...parsed.plan, source: 'LLM' } : rulePlan(`LLM_PLAN_${parsed.error}`);
  return { diary, plan, called: true };
}

// Today's motive and mood shape the day's rhythm through config only; the
// policy rules (continuity, hysteresis, dwell) stay the same.
export function motiveConfig(config, motive, mood, temperament) {
  const e = mood ? moodEffects(mood, temperament) : { socialBias: 0 };
  const after = { REST: 0.6, SOCIALIZE: 0.7 }[motive] ?? 1;
  const length = { REST: 1.5, SOCIALIZE: 1.3 }[motive] ?? 1;
  return {
    ...config,
    socialBreakAfterMs: Math.round(config.socialBreakAfterMs * after),
    socialBreakDurationMs: Math.round(config.socialBreakDurationMs * length),
    socialBias: Math.round(((config.socialBias ?? 0) + e.socialBias + (motive === 'SOCIALIZE' ? 0.1 : 0)) * 1000) / 1000,
  };
}
