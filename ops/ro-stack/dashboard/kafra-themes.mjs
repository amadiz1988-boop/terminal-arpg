// Kafra service art themes. Selection persists per device.
// Image themes advance once per Storage open (OPEN_EVENT_ROUND_ROBIN).
// Film themes pick a different costume on every Storage open
// (OPEN_EVENT_RANDOM_NO_REPEAT). Nothing changes while a session stays open.
// The costume of the next open is drawn ahead (nextId) and shown on the World Tree home.
import {readCell, saveCell} from './service-rotation.mjs';
export const KAFRA_THEME_STORAGE_KEY = 'ghost-island.kafra-theme.v2';
export const KAFRA_ROTATION_STORAGE_KEY = 'ghost-island.kafra-rotation.v2';

const entries = (theme) => (theme?.kind === 'film' ? theme.films : theme?.images);
export function kafraThemes(manifest) {
  return Array.isArray(manifest?.themes)
    ? manifest.themes.filter((theme) => theme?.id && Array.isArray(entries(theme)) && entries(theme).length)
    : [];
}

export function resolveKafraTheme(manifest, requested) {
  const themes = kafraThemes(manifest);
  if (themes.some((theme) => theme.id === requested)) return requested;
  if (themes.some((theme) => theme.id === manifest?.defaultTheme)) return manifest.defaultTheme;
  return themes[0]?.id ?? null;
}

export function kafraImageUrl(manifest, themeId, image) {
  const root = String(manifest?.webRoot ?? '/assets/kafra-themes').replace(/\/+$/, '');
  return `${root}/${encodeURIComponent(themeId)}/${encodeURIComponent(image.file)}`;
}

export function isKafraFilmTheme(manifest, themeId) {
  return kafraThemes(manifest).find((entry) => entry.id === themeId)?.kind === 'film';
}

// Rotation state: { theme, next } for images, { theme, last, nextId } for films.
export function resetKafraRotation(themeId) {
  return { theme: themeId, next: 0 };
}

export function takeKafraImage(manifest, themeId, rotation) {
  const theme = kafraThemes(manifest).find((entry) => entry.id === themeId);
  if (!theme || theme.kind === 'film') return null;
  const start = rotation?.theme === themeId ? Number(rotation.next) : 0;
  const index = Number.isInteger(start) && start >= 0 ? start % theme.images.length : 0;
  const image = theme.images[index];
  return {
    theme: themeId,
    index,
    image,
    url: kafraImageUrl(manifest, themeId, image),
    rotation: { theme: themeId, next: (index + 1) % theme.images.length },
  };
}

export function takeKafraFilm(manifest, themeId, rotation, random = Math.random) {
  const theme = kafraThemes(manifest).find((entry) => entry.id === themeId);
  if (!theme || theme.kind !== 'film') return null;
  const count = theme.films.length;
  const last = rotation?.theme === themeId && Number.isInteger(rotation.last) ? rotation.last : -1;
  const draw = (previous) => {
    const index = Math.min(count - 1, Math.floor(random() * (count > 1 && previous >= 0 ? count - 1 : count)));
    return count > 1 && previous >= 0 && index >= previous ? index + 1 : index;
  };
  // By film id, so a changed manifest cannot point at another costume; a retired one is drawn again.
  const planned = rotation?.theme === themeId ? theme.films.findIndex((entry) => entry.id === rotation.nextId) : -1;
  const index = planned >= 0 && (planned !== last || count === 1) ? planned : draw(last);
  const film = theme.films[index];
  const sound = (entry) => (entry?.file ? kafraImageUrl(manifest, themeId, { file: entry.file }) : null);
  return {
    theme: themeId,
    index,
    film,
    url: kafraImageUrl(manifest, themeId, { file: film.file }),
    posterUrl: kafraImageUrl(manifest, themeId, { file: film.poster }),
    ambientUrl: sound(theme.audio?.ambient),
    shockUrl: sound(theme.audio?.shock),
    rotation: { theme: themeId, last: index, nextId: theme.films[draw(index)].id },
  };
}

export function readKafraRotation() {
  try { return JSON.parse(readCell(KAFRA_ROTATION_STORAGE_KEY)); } catch { return null; }
}
export const saveKafraRotation = (rotation) => saveCell(KAFRA_ROTATION_STORAGE_KEY, JSON.stringify(rotation));

// What the next Storage open will show: {id, poster, src}. Films keep the draw; images are round robin, so the state already says it.
export function peekKafra(manifest) {
  const themeId = resolveKafraTheme(manifest, null), rotation = readKafraRotation();
  if (!isKafraFilmTheme(manifest, themeId)) {
    const pick = takeKafraImage(manifest, themeId, rotation);
    return pick && { id: pick.image.file, poster: pick.url };
  }
  const pick = takeKafraFilm(manifest, themeId, rotation);
  if (rotation?.theme !== themeId || rotation.nextId !== pick.film.id)
    saveKafraRotation({ ...(rotation?.theme === themeId ? rotation : { theme: themeId }), nextId: pick.film.id });
  return { id: pick.film.id, poster: pick.posterUrl, src: pick.url };
}
