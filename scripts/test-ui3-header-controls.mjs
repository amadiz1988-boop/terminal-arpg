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

requireMatch(
  html,
  /id="adminObservatoryLink"[\s\S]{0,120}?style="display:none"/,
  'admin observatory link must default to hidden',
);

requireMatch(
  client,
  /muted: false,/,
  'default client audio state must define muted',
);
requireMatch(
  client,
  /adminLink\.style\.display = state\.account\?\.adminSurface \? '' : 'none';/,
  'admin observatory link must be gated by the server adminSurface flag',
);
if (/adminLink\.style\.display = '';/.test(client))
  throw new Error('admin observatory link is still shown unconditionally');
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

const adminSurfaceCount = (
  server.match(/adminSurface: loopbackRequest\(request\)/g) ?? []
).length;
if (adminSurfaceCount < 3)
  throw new Error(
    `every /api/state projection must expose adminSurface (found ${adminSurfaceCount})`,
  );
requireMatch(
  server,
  /url\.pathname\.startsWith\('\/admin\/'\) && !loopbackRequest\(request\)/,
  'the /admin/ surface must be restricted to the loopback admin path',
);

console.log('UI3 header controls contract: PASS');
