// Life Director V1: short-term mood (MEDIUM time scale). Pure; no I/O.
//
// docs/roadmap/character-autonomy-player-agency.md sections 35, 39, 42, 50:
// mood is reconciled once per day from the day's facts, never mutated per
// event; temperament is never changed here. Values are simulation internals
// (section 54): players see only behavior and the diary.
//
// Extensible by design: every mood is one entry in MOOD_DEFS. A new mood
// (irritability, gratitude, resentment, ...) is added by registering a
// definition; reconcileMood, moodWords and moodEffects need no change.
//
// A definition:
//   key        stable id stored in state.mood
//   baseline   (temperament) => resting value in [0,1]
//   daily      (day, temperament) => raw change for one day (clamped)
//   words      [low, high] phrases shown to the LLM when far from baseline
//   effects    (value, baseline) => { risk?, socialBias?, rest?, social? }
//              small behavior nudges, summed over all moods

export const MOOD_LIMITS = Object.freeze({ min: 0.05, max: 0.95, maxDailyChange: 0.2, decay: 0.3, notable: 0.12 });

const t = (temperament, key) => temperament?.[key] ?? 0.5;

export const MOOD_DEFS = [
  {
    key: 'stress',
    baseline: (tp) => 0.35 + (t(tp, 'sensitivity') - 0.5) * 0.3,
    daily: (d, tp) => d.deaths * 0.08 * (0.5 + t(tp, 'sensitivity')) - (d.deaths === 0 && d.huntHours > 0 ? 0.04 : 0),
    words: ['心情放鬆', '壓力有點大'],
    effects: (v, b) => ({ risk: -(v - b) * 0.3, rest: (v - b) * 0.6 }),
  },
  {
    key: 'confidence',
    baseline: (tp) => 0.5 + (t(tp, 'risk') - 0.5) * 0.2,
    daily: (d) => -d.deaths * 0.06 + (d.kills >= 100 && d.deaths === 0 ? 0.05 : 0),
    words: ['有點沒自信', '很有自信'],
    effects: (v, b) => ({ risk: (v - b) * 0.3 }),
  },
  {
    key: 'loneliness',
    baseline: (tp) => 0.4 - (t(tp, 'sociability') - 0.5) * 0.2,
    daily: (d, tp) => (d.talkers === 0 ? 0.08 * (0.5 + t(tp, 'sociability')) : -0.06 * Math.min(d.talkers, 3)),
    words: ['不覺得寂寞', '有點寂寞'],
    effects: (v, b) => ({ socialBias: (v - b) * 0.2 }),
  },
  {
    key: 'socialDesire',
    baseline: (tp) => 0.3 + t(tp, 'sociability') * 0.4,
    daily: (d, tp) => (d.talkers === 0 ? 0.06 * (0.5 + t(tp, 'sociability')) : -0.04 * Math.min(d.talkers, 3)),
    words: ['暫時不太想社交', '很想找人說說話'],
    effects: (v, b) => ({ socialBias: (v - b) * 0.3, social: (v - b) * 0.6 }),
  },
];

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const round3 = (v) => Math.round(v * 1000) / 1000;

export function initialMood(temperament, defs = MOOD_DEFS) {
  return Object.fromEntries(defs.map((d) => [d.key, round3(d.baseline(temperament))]));
}

// One day: drift back toward baseline, then apply the day's bounded change.
// day = { kills, loot, deaths, talkers, huntHours }
export function reconcileMood(previous, day, temperament, defs = MOOD_DEFS, limits = MOOD_LIMITS) {
  const next = {};
  for (const d of defs) {
    const base = d.baseline(temperament);
    const prev = Number.isFinite(previous?.[d.key]) ? previous[d.key] : base;
    const rested = prev + (base - prev) * limits.decay;
    const change = clamp(d.daily(day, temperament), -limits.maxDailyChange, limits.maxDailyChange);
    next[d.key] = round3(clamp(rested + change, limits.min, limits.max));
  }
  return next;
}

// Words for the LLM; only moods clearly away from baseline are mentioned.
export function moodWords(mood, temperament, defs = MOOD_DEFS, limits = MOOD_LIMITS) {
  const parts = [];
  for (const d of defs) {
    const v = mood?.[d.key];
    if (!Number.isFinite(v)) continue;
    const delta = v - d.baseline(temperament);
    if (delta >= limits.notable) parts.push(d.words[1]);
    else if (delta <= -limits.notable) parts.push(d.words[0]);
  }
  return parts.length ? `最近的狀態：${parts.join('，')}。` : '';
}

// Summed behavior nudges. Temperament stays untouched; callers apply these
// to an effective copy for today's decisions only.
export function moodEffects(mood, temperament, defs = MOOD_DEFS) {
  const out = { risk: 0, socialBias: 0, rest: 0, social: 0 };
  for (const d of defs) {
    const v = mood?.[d.key];
    if (!Number.isFinite(v)) continue;
    const e = d.effects(v, d.baseline(temperament)) ?? {};
    for (const k of Object.keys(out)) if (Number.isFinite(e[k])) out[k] += e[k];
  }
  for (const k of Object.keys(out)) out[k] = round3(clamp(out[k], -0.3, 0.3));
  return out;
}

export function effectiveTemperament(temperament, mood, defs = MOOD_DEFS) {
  const e = moodEffects(mood, temperament, defs);
  return { ...(temperament ?? {}), risk: round3(clamp(t(temperament, 'risk') + e.risk, 0.05, 0.95)) };
}
