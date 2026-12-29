// G8L-211 dashboard.mjs 第三輪 S3：玩家偏好設定的讀寫，逐字搬自 dashboard.mjs；外部相依從參數傳入。

export function createPlayerPreferences({
  sql,
}) {
const preferenceCache = new Map();

const defaultPreferences = Object.freeze({
  musicEnabled: true,
  soundEnabled: true,
  musicVolume: 50, // RBL Preferences/Audio.js:21 BGM.volume 0.5; an account with a stored row keeps its own
  soundVolume: 50, // RBL Preferences/Audio.js:26 Sound.volume 0.5
  masterVolume: 100,
  damageFloatsEnabled: true,
  damageFloatSize: 14,
  damageFloatScale: 500,
  damageFloatOpacity: 100,
  damageFloatWeight: 800,
  damageFloatFont: 'classic',
  damageFloatPositionX: 72,
  damageFloatPositionY: 72,
  damageFloatArc: 100,
  petCompanionEnabled: true,
  petCompanionSpecies: 'bulbasaur',
  petCompanionSize: 72,
  petActivityLevel: 'normal',
  petIdleSleepEnabled: true,
  petReduceActivityInLog: true,
  showPetInProfile: false,
  showPetInRanking: false,
});

const preferenceVolume = (value, fallback) =>
  Number.isFinite(Number(value))
    ? Math.max(0, Math.min(100, Math.round(Number(value))))
    : fallback;

const preferenceDamageSize = (value, fallback) =>
  Number.isFinite(Number(value))
    ? Math.max(10, Math.min(28, Math.round(Number(value))))
    : fallback;

const preferenceRange = (value, fallback, minimum, maximum) =>
  Number.isFinite(Number(value))
    ? Math.max(minimum, Math.min(maximum, Math.round(Number(value))))
    : fallback;

const damageFloatFonts = new Set([
  'classic',
  'traditional',
  'arial',
  'consolas',
  'system',
]);

const petActivityLevels = new Set(['quiet', 'normal', 'lively']);

const petCompanionSpecies = new Set(['bulbasaur', 'terasoid', 'baphomet', 'angeling', 'moonlight', 'tamadora']);

async function queryPreferences(accountId) {
  const cached = preferenceCache.get(Number(accountId));
  if (cached && Date.now() - cached.at < 60000) return { ...cached.value };
  const output = await sql(
    `SELECT music_enabled,sound_enabled,music_volume,sound_volume,damage_floats_enabled,damage_float_size,damage_float_scale,damage_float_opacity,damage_float_weight,damage_float_font,damage_float_position_x,damage_float_position_y,damage_float_arc,pet_companion_enabled,pet_companion_species,pet_companion_size,pet_activity_level,pet_idle_sleep_enabled,pet_reduce_activity_in_log,show_pet_in_profile,show_pet_in_ranking,master_volume FROM web_preferences WHERE account_id=${Number(accountId)} LIMIT 1;`,
  );
  if (!output) {
    const value = { ...defaultPreferences };
    preferenceCache.set(Number(accountId), { at: Date.now(), value });
    return value;
  }
  const row = output.split('\t');
  const value = {
    musicEnabled: row[0] === '1',
    soundEnabled: row[1] === '1',
    musicVolume: Number(row[2]),
    soundVolume: Number(row[3]),
    damageFloatsEnabled: row[4] === '1',
    damageFloatSize: Number(row[5]),
    damageFloatScale: Number(row[6]),
    damageFloatOpacity: Number(row[7]),
    damageFloatWeight: Number(row[8]),
    damageFloatFont: damageFloatFonts.has(row[9]) ? row[9] : 'classic',
    damageFloatPositionX: Number(row[10]),
    damageFloatPositionY: Number(row[11]),
    damageFloatArc: Number(row[12]),
    petCompanionEnabled: row[13] === '1',
    petCompanionSpecies: petCompanionSpecies.has(row[14]) ? row[14] : 'bulbasaur',
    petCompanionSize: preferenceRange(row[15], 72, 48, 1200),
    petActivityLevel: petActivityLevels.has(row[16]) ? row[16] : 'normal',
    petIdleSleepEnabled: row[17] === '1',
    petReduceActivityInLog: row[18] === '1',
    showPetInProfile: row[19] === '1',
    showPetInRanking: row[20] === '1',
    masterVolume: preferenceVolume(row[21], 100),
  };
  preferenceCache.set(Number(accountId), { at: Date.now(), value });
  return { ...value };
}

async function savePreferences(accountId, input) {
  const current = await queryPreferences(accountId),
    next = {
      musicEnabled:
        typeof input.musicEnabled === 'boolean'
          ? input.musicEnabled
          : current.musicEnabled,
      soundEnabled:
        typeof input.soundEnabled === 'boolean'
          ? input.soundEnabled
          : current.soundEnabled,
      musicVolume: preferenceVolume(input.musicVolume, current.musicVolume),
      soundVolume: preferenceVolume(input.soundVolume, current.soundVolume),
      masterVolume: preferenceVolume(input.masterVolume, current.masterVolume),
      damageFloatsEnabled:
        typeof input.damageFloatsEnabled === 'boolean'
          ? input.damageFloatsEnabled
          : current.damageFloatsEnabled,
      damageFloatSize: preferenceDamageSize(
        input.damageFloatSize,
        current.damageFloatSize,
      ),
      damageFloatScale: preferenceRange(
        input.damageFloatScale,
        current.damageFloatScale,
        10,
        1000,
      ),
      damageFloatOpacity: preferenceRange(
        input.damageFloatOpacity,
        current.damageFloatOpacity,
        10,
        100,
      ),
      damageFloatWeight: [400, 500, 600, 700, 800, 900].includes(
        Number(input.damageFloatWeight),
      )
        ? Number(input.damageFloatWeight)
        : current.damageFloatWeight,
      damageFloatFont: damageFloatFonts.has(String(input.damageFloatFont))
        ? String(input.damageFloatFont)
        : current.damageFloatFont,
      damageFloatPositionX: preferenceRange(
        input.damageFloatPositionX,
        current.damageFloatPositionX,
        0,
        100,
      ),
      damageFloatPositionY: preferenceRange(
        input.damageFloatPositionY,
        current.damageFloatPositionY,
        0,
        100,
      ),
      damageFloatArc: preferenceRange(
        input.damageFloatArc,
        current.damageFloatArc,
        0,
        200,
      ),
      petCompanionEnabled:
        typeof input.petCompanionEnabled === 'boolean'
          ? input.petCompanionEnabled
          : current.petCompanionEnabled,
      petCompanionSpecies: petCompanionSpecies.has(String(input.petCompanionSpecies))
        ? String(input.petCompanionSpecies)
        : current.petCompanionSpecies,
      petCompanionSize: preferenceRange(
        input.petCompanionSize,
        current.petCompanionSize,
        48,
        1200,
      ),
      petActivityLevel: petActivityLevels.has(String(input.petActivityLevel))
        ? String(input.petActivityLevel)
        : current.petActivityLevel,
      petIdleSleepEnabled:
        typeof input.petIdleSleepEnabled === 'boolean'
          ? input.petIdleSleepEnabled
          : current.petIdleSleepEnabled,
      petReduceActivityInLog:
        typeof input.petReduceActivityInLog === 'boolean'
          ? input.petReduceActivityInLog
          : current.petReduceActivityInLog,
      showPetInProfile:
        typeof input.showPetInProfile === 'boolean'
          ? input.showPetInProfile
          : current.showPetInProfile,
      showPetInRanking:
        typeof input.showPetInRanking === 'boolean'
          ? input.showPetInRanking
          : current.showPetInRanking,
    };
  await sql(
    `INSERT INTO web_preferences (account_id,music_enabled,sound_enabled,music_volume,sound_volume,damage_floats_enabled,damage_float_size,damage_float_scale,damage_float_opacity,damage_float_weight,damage_float_font,damage_float_position_x,damage_float_position_y,damage_float_arc,pet_companion_enabled,pet_companion_species,pet_companion_size,pet_activity_level,pet_idle_sleep_enabled,pet_reduce_activity_in_log,show_pet_in_profile,show_pet_in_ranking,master_volume,updated_at) VALUES (${Number(accountId)},${next.musicEnabled ? 1 : 0},${next.soundEnabled ? 1 : 0},${next.musicVolume},${next.soundVolume},${next.damageFloatsEnabled ? 1 : 0},${next.damageFloatSize},${next.damageFloatScale},${next.damageFloatOpacity},${next.damageFloatWeight},'${next.damageFloatFont}',${next.damageFloatPositionX},${next.damageFloatPositionY},${next.damageFloatArc},${next.petCompanionEnabled ? 1 : 0},'${next.petCompanionSpecies}',${next.petCompanionSize},'${next.petActivityLevel}',${next.petIdleSleepEnabled ? 1 : 0},${next.petReduceActivityInLog ? 1 : 0},${next.showPetInProfile ? 1 : 0},${next.showPetInRanking ? 1 : 0},${next.masterVolume},${Date.now()}) ON DUPLICATE KEY UPDATE music_enabled=VALUES(music_enabled),sound_enabled=VALUES(sound_enabled),music_volume=VALUES(music_volume),sound_volume=VALUES(sound_volume),damage_floats_enabled=VALUES(damage_floats_enabled),damage_float_size=VALUES(damage_float_size),damage_float_scale=VALUES(damage_float_scale),damage_float_opacity=VALUES(damage_float_opacity),damage_float_weight=VALUES(damage_float_weight),damage_float_font=VALUES(damage_float_font),damage_float_position_x=VALUES(damage_float_position_x),damage_float_position_y=VALUES(damage_float_position_y),damage_float_arc=VALUES(damage_float_arc),pet_companion_enabled=VALUES(pet_companion_enabled),pet_companion_species=VALUES(pet_companion_species),pet_companion_size=VALUES(pet_companion_size),pet_activity_level=VALUES(pet_activity_level),pet_idle_sleep_enabled=VALUES(pet_idle_sleep_enabled),pet_reduce_activity_in_log=VALUES(pet_reduce_activity_in_log),show_pet_in_profile=VALUES(show_pet_in_profile),show_pet_in_ranking=VALUES(show_pet_in_ranking),master_volume=VALUES(master_volume),updated_at=VALUES(updated_at);`,
  );
  preferenceCache.set(Number(accountId), { at: Date.now(), value: next });
  return next;
}

return { queryPreferences, savePreferences };
}
