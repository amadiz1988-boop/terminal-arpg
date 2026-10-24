import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { readDashboardTestFile as readFileSync } from './lib/dashboard-asset-version-test.mjs';
import { resolve, dirname, relative } from 'node:path';
import { dashboardAssetUrl, dashboardModuleScriptUrl } from './lib/dashboard-asset-version-test.mjs';
import { HEIMDALL_ASSETS } from '../ops/ro-stack/dashboard/heimdall-media.mjs';

const read = (path) => readFileSync(path, 'utf8');
const hash = (path) => createHash('sha256').update(readFileSync(path)).digest('hex');
const web = 'ops/ro-stack/dashboard';
const app = read(`${web}/app.js`);
const html = read(`${web}/index.html`);
const css = read(`${web}/styles.css`);
const server = read('ops/ro-stack/dashboard.mjs');
const floorScript = read(`${web}/ro-floor-theme.js`);
const floorCss = read(`${web}/ro-floor-theme.css`);
const floorIndex = JSON.parse(read('docs/ro-floor-theme-asset-index.json'));
const privateAssetHashes = new Map();
const rememberPrivate = (path, sha256) => {
  const key = String(path).replaceAll('\\', '/').replace(/^\//, '');
  privateAssetHashes.set(key.startsWith('public/') || key.startsWith('ops/') ? key : `public/${key}`,
    String(sha256).toLowerCase());
};
for (const file of JSON.parse(read('docs/project-control/login-background-lofi-v1-private-assets.json')).files)
  rememberPrivate(file.path, file.sha256);
for (const asset of JSON.parse(read('docs/project-control/g111-rainbow-private-assets.json')).assets)
  rememberPrivate(asset.path, asset.sha256);
for (const asset of JSON.parse(read('docs/ro-user-map-music-g108.json')).assets)
  rememberPrivate(asset.url, asset.sha256);
rememberPrivate(`${web}${HEIMDALL_ASSETS.art.url}`, HEIMDALL_ASSETS.art.sha256);
const layouts = JSON.parse(read(`${web}/skill-tree-layouts.json`));
const skillAssets = JSON.parse(read(`${web}/skill-ui-assets.json`));
let checks = 0;
const check = (condition, message) => { assert.ok(condition, message); checks += 1; };

const ids = [...html.matchAll(/\bid="([^"]+)"/g)].map((match) => match[1]);
check(ids.length === new Set(ids).size, 'DOM ids are unique after source integration');
for (const match of html.matchAll(/<(?:script|link)\b[^>]*\b(?:src|href)="\/([^"?]+\.(?:js|css))(?:\?[^\"]*)?"/g))
  check(existsSync(`${web}/${match[1]}`), `missing entrypoint asset ${match[1]}`);
for (const id of [
  'skillList', 'skillResetState', 'skillNotice', 'characterResetConfirm',
  'worldMapStatus', 'worldMapSavedTown', 'quickAudio',
  'configEditor', 'discordLoginButton', 'discordRequiredGate',
  'discordRequiredLink', 'discordRequiredMessage',
]) check(ids.includes(id), `missing UI control ${id}`);
// 10374a3ad removed the #roFloorTheme <select>. The glass UI keeps the same
// control as a status cluster plus the background-settings panel. The floor
// script still looks the id up and returns when it is absent.
check(!ids.includes('roFloorTheme'), 'retired floor <select> stays out of the glass UI');
check(html.includes('class="game-status-cluster"'), 'glass status cluster replaces the floor <select>');
check(html.includes('class="game-background-settings"'), 'glass background settings replace the floor <select>');
check(dashboardModuleScriptUrl(html, 'hunt-settings.js') === dashboardAssetUrl('hunt-settings.js'),
  'Hunt Settings V3 character configuration module');
check(!ids.includes('supplyForm') && !ids.includes('supplyWeight'),
  'superseded Supply fields are unavailable in the Player UI');
check(app.includes('mountCharacterConfigEditor(state.character?.charId ?? state.account?.characterId)'),
  'character configuration editor mounts for the current character');
// G8L-211: the dead legacy Supply form code (projection branch and submit binding) is removed from app.js.
check(!app.includes('#supplyForm') && !app.includes('/api/supply-cycle'),
  'legacy Supply form code is gone from the Player UI script');
check(server.includes("url.pathname === '/api/config' && request.method === 'GET'") &&
  server.includes("url.pathname === '/api/config' && request.method === 'PUT'"),
  'M1 character configuration API is routed');
check(server.includes('function requestBody(request, maximum = 8192)') &&
  server.includes('await requestBody(request, 262144)'),
  'M1 character configuration accepts its bounded payload size');
check(server.includes('if (await discordRouteHandler(url, request, response)) return'),
  'M1 Discord auth router is present');
check(server.includes('const discord = await discordAccountAuth.view(account)') &&
  server.includes('discord.accessGate &&'),
  'M1 Discord account view and access gate are retained');
check(server.includes('CREATE TABLE IF NOT EXISTS account_external_identity') &&
  server.includes('CREATE TABLE IF NOT EXISTS web_oauth_state'),
  'M1 Discord identity and OAuth state tables are initialized');
check(app.includes('syncDiscordUi(session.discord)') &&
  app.includes("$('#discordLinkButton')?.addEventListener('click'") &&
  app.includes("$('#discordUnlinkButton')?.addEventListener('click'"),
  'M1 Discord Player controls remain wired');
check(css.includes('.discord-login-button') && css.includes('.discord-account-settings'),
  'M1 Discord controls retain their layout');
check(layouts.columns === 7 && Object.keys(layouts.jobs).length === 79,
  'original skill-tree layout contract');
check(Boolean(skillAssets.emptySlot?.dataUrl?.startsWith('data:image/png;base64,')),
  'original empty skill slot asset');
// e4d47029c replaced fetch() with the shared read-only classic-asset reader.
for (const path of ['/ro/data/skill-trees.json', '/skill-tree-layouts.json', '/skill-ui-assets.json'])
  check(app.includes(`readClassicAsset('${path}'`), `skill loader missing ${path}`);
for (const marker of ['skill-tree-sections', 'skill-tree-node', 'skill-tree-controls', 'skillDetailDialog'])
  check(app.includes(marker), `skill control missing ${marker}`);
check(server.includes("const base = isPublic ? publicRoot : webRoot"),
  'dashboard serves Web JSON from its source directory');

const originalSounds = {
  uiOriginalButton: ['ui_button_original.wav', '9750cba0bccc3785731f721ffb05e86cc95f420758152c9caac0fd495b86ad38'],
  uiOriginalCancel: ['ui_cancel_original.wav', '3c26b38001616deec19d998874bf8a998fed255e9e31608403a7fdda5f749330'],
};
for (const [key, [filename, expectedHash]] of Object.entries(originalSounds)) {
  check(app.includes(`${key}: \`\${officialCombatSoundRoot}/${filename}\``),
    `original sound mapping missing ${key}`);
  check(hash(`public/ro/client/sfx/official/${filename}`) === expectedHash,
    `original sound hash changed ${filename}`);
  check(app.includes(`playCombatSound('${key}'`), `original sound hook missing ${key}`);
}
// e4d47029c dropped the eager preload set. Every combat clip, including the
// two original UI sounds, is created with preload 'none' and loaded on play.
check(app.includes("const audio = Object.assign(new Audio(), {preload: 'none'});"),
  'original sounds stay on the shared on-demand audio pool');
check(!app.includes("'uiOriginalButton', 'uiOriginalCancel'"),
  'original sounds are not eagerly preloaded');
check(app.includes("detail.key === 'uiOriginalButton' || detail.key === 'uiOriginalCancel'"),
  'original sound playback accounting retained');
check(app.includes("$('#quickAudio').onclick = () => setAudio({ muted: !audioPrefs.muted })"),
  'mute control still updates shared audio preferences');
check(app.includes('audioPrefs.soundEnabled && !audioPrefs.muted'),
  'button and travel sounds use shared mute state');
check(!/new Audio\([^\n]*(?:ui_button_original|ui_cancel_original)/.test(app),
  'no per-button audio player was added');
check(app.includes("if (!button || button.disabled || button.matches('[data-tab]')) return"),
  'one delegated button path excludes tab sound duplication');
check(app.includes("if (button.matches('[data-inventory]')) return"),
  'one delegated button path excludes inventory sound duplication');
for (const key of ['readyPortal', 'portal', 'warp', 'flyWing'])
  check(app.includes(key), `M1 travel cue missing ${key}`);

const expectedThemes = new Set([
  'prontera-stone', 'prt-bot01', 'prt-bot03', 'prt-bot04', 'prt-bot06',
  'prt-city-bot02', 'prt-city-bot03', 'prt-city-bot04', 'prt-city-bot05',
  'prt-pr-bottom01', 'field-grass', 'morocc-sand', 'legacy-green',
]);
const themeIds = new Set([...floorScript.matchAll(/\['([a-z0-9-]+)',\s*'/g)]
  .map((match) => match[1]));
themeIds.add('prontera-stone');
check(themeIds.size === expectedThemes.size && [...expectedThemes].every((id) => themeIds.has(id)),
  'accepted Production and M1 floor choices remain available');
check(floorScript.includes('ro-floor-theme-preview') && floorCss.includes('.ro-floor-theme-preview'),
  'accepted floor preview remains available');
for (const id of expectedThemes) {
  if (id === 'legacy-green') continue;
  const entry = floorIndex.assets.find((asset) => asset.id === id);
  check(Boolean(entry?.webOutput), `floor provenance missing ${id}`);
  check(existsSync(entry.webOutput) && hash(entry.webOutput) === entry.webOutputSha256,
    `floor asset missing or changed ${id}`);
}

const browserSources = [html, css, floorCss, app,
  read(`${web}/pet-sprite-source.js`)];
const staticPaths = new Set();
for (const source of browserSources) {
  for (const match of source.matchAll(/\/((?:assets|ro)\/[A-Za-z0-9_./-]+\.(?:png|bmp|jpg|webp|wav|mp3|json))/g)) {
    const url = match[1];
    staticPaths.add(url.startsWith('assets/') ? `${web}/${url}` : `public/${url}`);
  }
}
// Assets admitted after the v1.1.0 package (2026-09-24) stay out of git and out
// of that package. Their bytes are checked against the repo's own hash record
// when present, and must still exist either way.
let privateAssetsChecked = 0;
for (const path of staticPaths) {
  const recorded = privateAssetHashes.get(path);
  if (recorded) {
    check(existsSync(path) && hash(path) === recorded, `private asset missing or changed ${path}`);
    privateAssetsChecked += 1;
  } else {
    check(existsSync(path), `broken static asset reference ${path}`);
  }
}
check(privateAssetsChecked > 0, 'post-package private asset records were not consulted');
for (const path of ['minimap-presence.js', 'mission-interaction-stage.js',
  'npc-visual-manifest.js', 'pet-companion-settings.js', 'pet-showcase.js',
  'pet-sprite-source.js']) check(existsSync(`${web}/${path}`), `deferred Web module missing ${path}`);

const visited = new Set();
const visitImports = (path) => {
  const absolute = resolve(path);
  if (visited.has(absolute)) return;
  visited.add(absolute);
  const source = read(absolute);
  for (const match of source.matchAll(/(?:from\s*|import\s*)['"](\.[^'"]+)['"]/g)) {
    const child = resolve(dirname(absolute), match[1]);
    check(existsSync(child), `missing local import ${relative('.', child)}`);
    visitImports(child);
  }
};
visitImports('ops/ro-stack/dashboard.mjs');
check(server.includes("'/api/admin/support-sessions'"), 'accepted support session route');
// 35e768a31 replaced the transport submit with the admin rescue route, which
// still issues the quarantine-recovery grant.
check(server.includes('issueGrant: grantNativeQuarantineRecovery') &&
  server.includes('handleAdminRescueRequest(url, request, response)'),
  'M1 Admin quarantine recovery route');
check(server.includes("url.pathname.startsWith('/api/admin/') && !adminRecoveryTransportContext(request)"),
  'Cloudflare Admin host boundary');

console.log(`WEB_FULL_PRODUCTION_SUPERSET_SOURCE_PASS checks=${checks} staticAssets=${staticPaths.size} privateAssets=${privateAssetsChecked} importFiles=${visited.size} themes=${themeIds.size}`);
