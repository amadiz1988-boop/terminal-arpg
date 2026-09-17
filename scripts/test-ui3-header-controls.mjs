import { readFile } from 'node:fs/promises';

const html = await readFile('ops/ro-stack/dashboard/index.html', 'utf8');
const client = await readFile('ops/ro-stack/dashboard/app.js', 'utf8');
const server = await readFile('ops/ro-stack/dashboard.mjs', 'utf8');

function requireMatch(source, pattern, message) {
  if (!pattern.test(source)) throw new Error(message);
}

requireMatch(
  html,
  /id="quickAudio"[\s\S]*?class="quick-audio"[\s\S]*?aria-pressed="false"[\s\S]*?data-audio-state="on"[\s\S]*?class="quick-audio-icon"/,
  'header audio control must be a speaker icon button with an on-by-default state',
);
requireMatch(
  html,
  /class="quick-audio-speaker"/,
  'speaker-on glyph missing from header audio control',
);
requireMatch(
  html,
  /class="quick-audio-mute"/,
  'speaker-muted glyph missing from header audio control',
);
if (/id="quickAudio"[\s\S]{0,200}?>\s*音效<\/button>/.test(html))
  throw new Error('header audio control still renders as a text button');
if (/id="adminObservatoryLink"/.test(html))
  throw new Error(
    'player markup must not pre-render the admin observatory link',
  );

requireMatch(
  client,
  /muted: false,/,
  'default client audio state must define muted',
);
requireMatch(
  client,
  /function syncAdminSurfaceLink\(adminSurface\) \{/,
  'client must render the admin link only from the server adminSurface flag',
);
requireMatch(
  client,
  /syncAdminSurfaceLink\(state\.account\?\.adminSurface === true\);/,
  'refreshOnce must drive the admin link from adminSurface',
);
requireMatch(
  client,
  /if \(!adminSurface\) \{\s*existing\?\.remove\(\);\s*return;/,
  'non-admin surfaces must remove the admin link from the DOM',
);
requireMatch(
  client,
  /bgm\.muted = !\(audioPrefs\.musicEnabled && !audioPrefs\.muted\);/,
  'global mute must silence BGM while preserving the music preference',
);
requireMatch(
  client,
  /!\(audioPrefs\.soundEnabled && !audioPrefs\.muted\)/,
  'global mute must silence SFX while preserving the sound preference',
);
requireMatch(
  client,
  /\$\('#quickAudio'\)\.onclick = \(\) => setAudio\(\{ muted: !audioPrefs\.muted \}\);/,
  'single click on the speaker icon must toggle global mute',
);
requireMatch(
  client,
  /typeof localPrefs\.muted === 'boolean'\s*\?\s*\{ muted: localPrefs\.muted \}/,
  'reload must preserve the client mute preference from localStorage',
);

requireMatch(
  server,
  /const adminSurfaceHosts = new Set\(\['127\.0\.0\.1', 'localhost', '::1', '\[::1\]'\]\);/,
  'server must define the canonical admin surface host allowlist',
);
requireMatch(
  server,
  /function adminSurfaceRequest\(request\) \{[\s\S]*?if \(!loopbackRequest\(request\)\) return false;[\s\S]*?request\.headers\['cf-ray'\] \|\| request\.headers\['cf-connecting-ip'\][\s\S]*?return adminSurfaceHosts\.has\(hostname\);/,
  'adminSurfaceRequest must reject proxy-loopback and Cloudflare-proxied requests',
);
const adminSurfaceCount = (
  server.match(/adminSurface: adminSurfaceRequest\(request\)/g) ?? []
).length;
if (adminSurfaceCount < 3)
  throw new Error(
    `every /api/state projection must expose adminSurface (found ${adminSurfaceCount})`,
  );
requireMatch(
  server,
  /url\.pathname\.startsWith\('\/admin\/'\) && !adminSurfaceRequest\(request\)/,
  'the /admin/ surface must be restricted to the operator admin surface',
);
requireMatch(
  server,
  /url\.pathname\.startsWith\('\/api\/admin\/'\) &&\s*!adminSurfaceRequest\(request\)/,
  'the /api/admin/ surface must be restricted to the operator admin surface',
);

console.log('UI3 header controls contract: PASS');
