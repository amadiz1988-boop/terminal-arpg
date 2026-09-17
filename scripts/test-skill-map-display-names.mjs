import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  getRoMapNameIndexSnapshot,
  resolveMapDisplayName,
  resolveMonsterDisplayName,
  resolveSkillDisplayName,
} from '../ops/ro-stack/ro-asset-resolver.mjs';

const chromePath = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const origin = process.env.RO_DEMO_ORIGIN ?? 'http://127.0.0.1:8788';
const han = /[\u3400-\u9fff]/u;
const previousMapGaps = [
  'prt_fild07',
  'prt_fild04',
  'moc_fild12',
  'moc_fild16',
  'moc_fild17',
  'alberta',
  'gef_fild01',
  'gef_fild09',
  'gef_fild10',
  'in_orcs01',
  'in_rogue',
  'cmd_fild07',
  'job_knt',
];
const observedMapIds = [
  'moc_fild11',
  'prontera',
  'morocc',
  'prt_fild08',
  'pay_dun00',
  'moc_para01',
  'payon',
  'izlude',
  'geffen',
  'mjolnir_09',
  'prt_cas',
  ...previousMapGaps,
];

const appSource = await readFile('ops/ro-stack/dashboard/app.js', 'utf8');
const resolverSource = await readFile(
  'ops/ro-stack/dashboard/ro-asset-resolver.js',
  'utf8',
);
const indexSource = await readFile('ops/ro-stack/dashboard/index.html', 'utf8');
const mapInfo = JSON.parse(
  await readFile('public/ro/data/map-info.json', 'utf8'),
).maps;
const skillTrees = JSON.parse(
  await readFile('public/ro/data/skill-trees.json', 'utf8'),
);
const mapNamesIndex = JSON.parse(
  await readFile('public/ro/data/map-names.json', 'utf8'),
);

// ---- Static wiring: canonical map-name index is served and consumed ----
assert.match(
  appSource,
  /resolveSkillDisplayName/,
  'combat log must resolve skill names through the canonical display resolver',
);
assert.match(
  appSource,
  /resolveMapDisplayName/,
  'player map labels must use the shared canonical map display resolver',
);
assert.match(
  appSource,
  /function mapDisplayLabel\(mapId, englishName\)/,
  'map labels must go through one shared display helper',
);
assert.match(
  appSource,
  /Calculating random route to: \(\.\+\?\) \\\(/,
  'route log must extract the structured map id from the OpenKore line',
);
assert.doesNotMatch(
  appSource,
  /Map Change: \(prontera\|prt_fild08\|prt_in\)/,
  'map transition log must not be a three-map hardcoded allowlist',
);
assert.match(
  resolverSource,
  /map-names\.json/,
  'browser resolver must load the canonical web-served map-name index',
);
assert.match(
  resolverSource,
  /resolveMapDisplayName/,
  'browser resolver must expose the shared map display-name resolver',
);
assert.match(
  indexSource,
  /app\.js\?v=r086-map-names-zh-tw/,
  'entry document must cache-bust the player app for this change',
);

// ---- Canonical map-name index integrity ----
assert.equal(mapNamesIndex.schemaVersion, 1);
assert.equal(mapNamesIndex.source?.sourceGame, 'OpenKore');
const mapNameEntries = Object.entries(mapNamesIndex.entries ?? {});
assert.ok(
  mapNameEntries.length >= 1000,
  `canonical map-name index must be complete (got ${mapNameEntries.length})`,
);
const snapshot = getRoMapNameIndexSnapshot();
assert.equal(snapshot.names.size, mapNameEntries.length);

// ---- PART B: the previously unresolved 13 maps must now resolve zh-TW ----
const resolvedPreviousGaps = {};
for (const mapId of previousMapGaps) {
  const canonical = resolveMapDisplayName(mapId);
  assert.ok(
    han.test(canonical ?? ''),
    `canonical map-name index must resolve ${mapId} to zh-TW, got ${canonical}`,
  );
  assert.equal(
    canonical,
    mapNamesIndex.entries[mapId] ?? canonical,
    `${mapId} must come from the canonical index`,
  );
  resolvedPreviousGaps[mapId] = canonical;
}

// ---- Resolver audit: every canonical map-name entry resolves zh-TW ----
const mapAudit = { checked: 0, resolved: 0, englishWithZhAvailable: 0, gaps: [] };
for (const [mapId] of mapNameEntries) {
  mapAudit.checked += 1;
  const canonical = resolveMapDisplayName(mapId);
  if (han.test(canonical ?? '')) mapAudit.resolved += 1;
  else {
    mapAudit.gaps.push(mapId);
    if (han.test(mapNamesIndex.entries[mapId] ?? ''))
      mapAudit.englishWithZhAvailable += 1;
  }
}
assert.equal(
  mapAudit.resolved,
  mapAudit.checked,
  `every canonical map-name entry must resolve zh-TW: ${JSON.stringify(mapAudit.gaps.slice(0, 20))}`,
);
assert.equal(mapAudit.englishWithZhAvailable, 0);

// ---- Resolver audit: observed runtime maps resolve zh-TW via display priority ----
const mapNames = new Function(
  `${appSource.slice(appSource.indexOf('const mapNames = {'), appSource.indexOf('\n};', appSource.indexOf('const mapNames = {')) + 3)}\nreturn mapNames;`,
)();
const displayPriority = (mapId) => {
  if (mapNames[mapId]) return mapNames[mapId];
  const info = mapInfo[mapId]?.name;
  if (info && info !== mapId && han.test(info)) return info;
  const canonical = resolveMapDisplayName(mapId);
  return han.test(canonical ?? '') ? canonical : null;
};
const observedAudit = {
  checked: observedMapIds.length,
  resolved: 0,
  englishWithZhAvailable: 0,
  gaps: [],
};
for (const mapId of observedMapIds) {
  const display = displayPriority(mapId);
  if (display) observedAudit.resolved += 1;
  else {
    observedAudit.gaps.push(mapId);
    const available =
      han.test(resolveMapDisplayName(mapId) ?? '') ||
      han.test(mapInfo[mapId]?.name ?? '');
    if (available) observedAudit.englishWithZhAvailable += 1;
  }
}
assert.equal(observedAudit.resolved, observedAudit.checked);
assert.equal(observedAudit.englishWithZhAvailable, 0);

// ---- Skill audit: unchanged, canonical zh-TW must win ----
const observedSkills = [
  'Bash',
  'Magnum Break',
  'Fire Bolt',
  'Improve Concentration',
  'Double Strafe',
  'Envenom',
  'Steal',
  'Mammonite',
  'Desperado',
];
const skillTreeDefinition = (englishName) => {
  const normalized = englishName.trim().toLowerCase();
  for (const job of Object.values(skillTrees.jobs ?? {})) {
    const skill = job.skills?.find(
      (entry) => String(entry.englishName ?? '').trim().toLowerCase() === normalized,
    );
    if (skill) return skill;
  }
  return null;
};
const skillAudit = { checked: 0, resolved: 0, withZhAvailable: 0, gaps: [] };
for (const english of observedSkills) {
  skillAudit.checked += 1;
  const canonical = resolveSkillDisplayName({ enName: english });
  const existing = skillTreeDefinition(english)?.name ?? null;
  const display = han.test(canonical ?? '') ? canonical : existing;
  if (han.test(display ?? '')) skillAudit.resolved += 1;
  else skillAudit.gaps.push(english);
  if (!han.test(display ?? '') && (han.test(existing ?? '') || han.test(canonical ?? '')))
    skillAudit.withZhAvailable += 1;
}
assert.equal(skillAudit.resolved, skillAudit.checked);
assert.equal(skillAudit.withZhAvailable, 0);
assert.equal(resolveSkillDisplayName({ enName: 'Bash' }), '狂擊');
assert.equal(resolveSkillDisplayName({ enName: 'Fire Bolt' }), '火箭術');
assert.equal(resolveSkillDisplayName({ enName: 'Envenom' }), '施毒');

// ---- Execute the real production combat-line transform (no duplicated logic) ----
function extractFunction(source, header) {
  const match = source.match(new RegExp(`${header}[\\s\\S]*?\\n\\}`));
  assert.ok(match, `unable to extract ${header} from app.js`);
  return match[0];
}
function extractConst(source, header) {
  const match = source.match(new RegExp(`${header}[^\\n]*`));
  assert.ok(match, `unable to extract ${header} from app.js`);
  return match[0];
}
const displaySource = [
  extractConst(appSource, 'const hasHan ='),
  extractFunction(appSource, 'function monsterDisplayName\\(name, mobId\\) \\{'),
  extractFunction(appSource, 'function mapDisplayName\\(mapId, englishName\\) \\{'),
  extractFunction(appSource, 'function mapDisplayLabel\\(mapId, englishName\\) \\{'),
  extractFunction(appSource, 'function localizedSkillDefinition\\(englishName\\) \\{'),
  extractFunction(appSource, 'function localizedSkillName\\(englishName\\) \\{'),
  extractFunction(appSource, 'function localize\\(line\\) \\{'),
].join('\n');
const localize = new Function(
  'window',
  'mapNames',
  'mapInfoData',
  'skillTreeData',
  'lastState',
  'passiveProcName',
  'names',
  `${displaySource}\nreturn localize;`,
)(
  {
    roAssetResolver: {
      resolveMonsterDisplayName,
      resolveSkillDisplayName,
      resolveMapDisplayName,
    },
  },
  mapNames,
  { maps: mapInfo },
  skillTrees,
  { derived: { skills: [] } },
  () => '',
  {},
);

const transformed = {
  bash: localize(
    'You use Bash (Lv: 10) on Monster Lunatic (1) (Dmg: 83) (Delay: 510ms)',
  ),
  fireBolt: localize(
    'You use Fire Bolt (Lv: 5) on Monster Poring (3) (Dmg: 235) (Delay: 590ms)',
  ),
  envenom: localize(
    'You use Envenom (Lv: 5) on Monster Lunatic (0) (Dmg: 189) (Delay: 330ms)',
  ),
  route: localize(
    'Calculating random route to: Sograt Desert (moc_fild11): 175, 196',
  ),
  routeGap: localize('Calculating random route to: Alberta (alberta): 55, 306'),
  routeGapInterior: localize(
    'Calculating random route to: Rogue Guild (in_rogue): 30, 272',
  ),
  mapChangeCity: localize('Map Change: prontera.gat (156, 191)'),
  mapChangeGap: localize('Map Change: job_knt.gat (29, 91)'),
  unknownSkill: localize(
    'You use Nonexistent Skill (Lv: 3) on Monster Poring (0) (Dmg: 1)',
  ),
};

assert.equal(
  transformed.bash,
  '[主動技能] 狂擊 Lv.10 · 攻擊 瘋兔 (傷害：83) (延遲：510ms)',
);
assert.equal(
  transformed.fireBolt,
  '[主動技能] 火箭術 Lv.5 · 攻擊 波利 (傷害：235) (延遲：590ms)',
);
assert.equal(
  transformed.envenom,
  '[主動技能] 施毒 Lv.5 · 攻擊 瘋兔 (傷害：189) (延遲：330ms)',
);
assert.equal(
  transformed.route,
  '[尋路] 計算路徑：蘇克拉特沙漠 11 (moc_fild11)：175, 196',
);
assert.equal(
  transformed.routeGap,
  `[尋路] 計算路徑：${mapNamesIndex.entries.alberta} (alberta)：55, 306`,
);
assert.equal(
  transformed.routeGapInterior,
  `[尋路] 計算路徑：${mapNamesIndex.entries.in_rogue} (in_rogue)：30, 272`,
);
assert.equal(transformed.mapChangeCity, '[地圖] 進入 普隆德拉 (prontera) (156, 191)');
assert.equal(
  transformed.mapChangeGap,
  `[地圖] 進入 ${mapNamesIndex.entries.job_knt} (job_knt) (29, 91)`,
);
assert.equal(
  transformed.unknownSkill,
  '[主動技能] Nonexistent Skill Lv.3 · 攻擊 波利 (傷害：1)',
);
for (const line of [transformed.route, transformed.routeGap, transformed.mapChangeGap])
  assert.match(line, /\([a-z0-9_@-]+\)/, 'map id must stay visible');

// ---- Live player Web path: production origin must serve the fix ----
const probe = await fetch(origin)
  .then((response) => response.ok)
  .catch(() => false);
assert.ok(probe, `live player Web path must be reachable: ${origin}`);

const servedApp = await fetch(`${origin}/app.js?v=r086-map-names-zh-tw`, {
  cache: 'no-store',
}).then((r) => r.text());
assert.match(
  servedApp,
  /resolveMapDisplayName/,
  'served app.js must contain the shared map display resolver wiring',
);
const servedResolver = await fetch(
  `${origin}/ro-asset-resolver.js?v=r005-map-name-index`,
  { cache: 'no-store' },
).then((r) => r.text());
assert.match(servedResolver, /map-names\.json/);
const liveMapNames = await fetch(`${origin}/ro/data/map-names.json`, {
  cache: 'no-store',
}).then((r) => r.json());
for (const mapId of previousMapGaps)
  assert.ok(
    han.test(liveMapNames.entries[mapId] ?? ''),
    `live canonical map-name index must cover ${mapId}`,
  );

const profile = mkdtempSync(join(tmpdir(), 'ro-skill-map-names-'));
const debugPort = 19475;
const browser = spawn(
  chromePath,
  [
    '--headless=new',
    '--disable-gpu',
    '--no-sandbox',
    `--remote-debugging-port=${debugPort}`,
    `--user-data-dir=${profile}`,
    'about:blank',
  ],
  { windowsHide: true },
);

let live = { status: 'BLOCKED' };
try {
  for (let attempt = 0; attempt < 50; attempt += 1) {
    try {
      if ((await fetch(`http://127.0.0.1:${debugPort}/json/version`)).ok) break;
    } catch {}
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  const target = await fetch(
    `http://127.0.0.1:${debugPort}/json/new?about:blank`,
    { method: 'PUT' },
  ).then((response) => response.json());
  const socket = new WebSocket(target.webSocketDebuggerUrl);
  const pending = new Map();
  let requestId = 0;
  socket.onmessage = (event) => {
    const message = JSON.parse(event.data);
    if (message.id && pending.has(message.id)) {
      pending.get(message.id)(message);
      pending.delete(message.id);
    }
  };
  await new Promise((resolve) => {
    socket.onopen = resolve;
  });
  const call = (method, params = {}) =>
    new Promise((resolve) => {
      const id = ++requestId;
      pending.set(id, resolve);
      socket.send(JSON.stringify({ id, method, params }));
    });
  const evaluate = async (expression, awaitPromise = false) =>
    (
      await call('Runtime.evaluate', {
        expression,
        awaitPromise,
        returnByValue: true,
      })
    ).result.result.value;

  await call('Runtime.enable');
  await call('Page.enable');
  await call('Page.navigate', { url: origin });
  for (let attempt = 0; attempt < 80; attempt += 1) {
    if ((await evaluate('document.readyState')) === 'complete') break;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  await evaluate(servedResolver);
  const result = await evaluate(
    `(async () => {
      try {
        await window.roAssetResolver.load();
        const index = await fetch('/ro/data/map-names.json', { cache: 'no-store' }).then((r) => r.json());
        const gaps = ${JSON.stringify(previousMapGaps)};
        return {
          version: window.roAssetResolver.version(),
          bash: window.roAssetResolver.resolveSkillDisplayName({ enName: 'Bash' }),
          fireBolt: window.roAssetResolver.resolveSkillDisplayName({ enName: 'Fire Bolt' }),
          envenom: window.roAssetResolver.resolveSkillDisplayName({ enName: 'Envenom' }),
          mocFild11: window.roAssetResolver.resolveMapDisplayName('moc_fild11'),
          gaps: Object.fromEntries(gaps.map((id) => [id, window.roAssetResolver.resolveMapDisplayName(id)])),
          indexGaps: Object.fromEntries(gaps.map((id) => [id, index.entries[id] ?? null])),
        };
      } catch (error) {
        return { error: String(error && error.stack ? error.stack : error) };
      }
    })()`,
    true,
  );
  assert.ok(result && !result.error, `live resolver probe failed: ${JSON.stringify(result)}`);
  assert.equal(result.bash, '狂擊');
  assert.equal(result.fireBolt, '火箭術');
  assert.equal(result.envenom, '施毒');
  for (const mapId of previousMapGaps) {
    assert.ok(
      han.test(result.gaps[mapId] ?? ''),
      `live resolveMapDisplayName must resolve ${mapId}, got ${result.gaps[mapId]}`,
    );
    assert.equal(result.gaps[mapId], result.indexGaps[mapId]);
  }
  live = { status: 'PASS', origin, ...result };
  socket.close();
} finally {
  browser.kill();
  await Promise.race([
    new Promise((resolve) => browser.once('exit', resolve)),
    new Promise((resolve) => setTimeout(resolve, 2000)),
  ]);
  try {
    rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  } catch {}
}

console.log(
  JSON.stringify(
    {
      result: 'SKILL_MAP_DISPLAY_NAMES_PASS',
      newTranslationTableCreated: false,
      mapNameIndexEntries: mapNameEntries.length,
      resolvedPreviousGaps,
      mapAudit,
      observedAudit,
      skillAudit,
      transformed,
      live,
    },
    null,
    2,
  ),
);
