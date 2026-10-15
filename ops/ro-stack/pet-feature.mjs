// G8L-271: deployment-owned switch; account preferences never enable the feature.
export const petsEnabled = process.env.G8L_PETS_ENABLED === '1';
export const petsDisabledBody = Object.freeze({
  error: 'PETS_DISABLED', message: '寵物功能暫停開放', feature: 'pets', enabled: false,
});
const petPreferenceKeys = new Set([
  'petCompanionEnabled', 'petCompanionSpecies', 'petCompanionSize', 'petActivityLevel',
  'petIdleSleepEnabled', 'petReduceActivityInLog', 'showPetInProfile', 'showPetInRanking',
]);

export function petRouteDisabled(pathname, enabled = petsEnabled) {
  return !enabled && /^\/api\/(?:pets?|pet-companion|pet-showcase)(?:\/|$)/.test(pathname);
}

export function petPreferenceRequest(input, enabled = petsEnabled) {
  if (enabled) return { disabled: false, input };
  const entries = Object.entries(input ?? {});
  const kept = entries.filter(([key]) => !petPreferenceKeys.has(key));
  return { disabled: entries.length > 0 && kept.length === 0, input: Object.fromEntries(kept) };
}

export function petFeatureHtml(content, enabled = petsEnabled) {
  return Buffer.from(content.toString().replace('data-pets-enabled="false"', `data-pets-enabled="${enabled}"`));
}
