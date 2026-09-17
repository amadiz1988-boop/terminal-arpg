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

// Player header order: speaker -> world server status -> logout. The server
// badge is the visual and spacing buffer between the mute control and logout.
const headerBlock = html.match(/<header class="brand">[\s\S]*?<\/header>/)?.[0] ?? '';
const headerOrder = ['id="quickAudio"', 'id="worldLamp"', 'id="logout"'].map(
  (token) => headerBlock.indexOf(token),
);
if (headerOrder.some((index) => index < 0))
  throw new Error('player header is missing a required control');
if (!(headerOrder[0] < headerOrder[1] && headerOrder[1] < headerOrder[2]))
  throw new Error(
    'player header order must be speaker -> world server status -> logout',
  );
if (!/\.logout \{[^}]*margin-left:\s*1[0-9]px/.test(await readFile('ops/ro-stack/dashboard/styles.css', 'utf8')))
  throw new Error('logout must keep clear spacing from the server status badge');

// Player automation strip: the visible surface must never render internal
// control-plane labels, and must hide entirely when state is unresolved.
if (/控制來源：\$\{|擁有權：\$\{|\?\? 'UNKNOWN'|UNKNOWN/.test(client))
  throw new Error('player client must not render raw ownership labels');
requireMatch(
  client,
  /const playerAutomationPhaseLabels = Object\.freeze\(\{[\s\S]*?AUTO_FARM: '自動戰鬥中'[\s\S]*?SUPPLY: '前往補給'[\s\S]*?RETURN_TO_FARM: '前往掛機地圖'[\s\S]*?IDLE: '已停止'[\s\S]*?\}\);/,
  'player automation status must map the authoritative live phase to natural Chinese',
);
requireMatch(
  client,
  /function playerAutomationStatus\(status\) \{/,
  'player automation status must derive from the authoritative controller status',
);
requireMatch(
  client,
  /panel\.hidden = !\(canaryView \|\| playerStatus !== null\);/,
  'the automation strip must hide when there is no player-facing state',
);
requireMatch(
  client,
  /badge\.hidden = playerStatus === null;/,
  'the automation strip must hide its raw badge when unresolved',
);
requireMatch(
  client,
  /badge\.textContent = playerStatus \?\? '';/,
  'the automation strip must only render the natural-language player status',
);
requireMatch(
  (await readFile('ops/ro-stack/dashboard/styles.css', 'utf8')),
  /\.controller-badge\[hidden\] \{\s*display: none;\s*\}/,
  'hidden controller badge must actually collapse its inline-block layout',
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
