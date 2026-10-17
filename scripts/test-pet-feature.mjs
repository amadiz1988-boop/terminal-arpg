// Source + isolated request/SQL adapters only. Never imports dashboard startup.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import vm from 'node:vm';
import { test } from 'node:test';
import { petRouteDisabled, petPreferenceRequest, petsDisabledBody, petFeatureHtml } from '../ops/ro-stack/pet-feature.mjs';
import { createStaticFileCache, serveStaticContent } from '../ops/ro-stack/dashboard/static-content.mjs';

const read = p => readFileSync(new URL('../' + p, import.meta.url), 'utf8').replaceAll('\r\n', '\n');
const server = read('ops/ro-stack/dashboard.mjs');
const app = read('ops/ro-stack/dashboard/app.js');
const html = read('ops/ro-stack/dashboard/index.html');
const functionSource = (source, name) => {
  const start = source.search(new RegExp(`^(?:async )?function ${name}\\(`, 'm'));
  assert(start >= 0, name);
  return source.slice(start, source.indexOf('\n}\n', start) + 2);
};

test('server flag defaults OFF; only deployment env 1 enables it', () => {
  for (const [value, expected] of [[undefined, false], ['0', false], ['true', false], ['1', true]]) {
    const env = { ...process.env };
    if (value === undefined) delete env.G8L_PETS_ENABLED;
    else env.G8L_PETS_ENABLED = value;
    const result = execFileSync(process.execPath, ['--input-type=module', '-e',
      "import {petsEnabled} from './ops/ro-stack/pet-feature.mjs'; console.log(petsEnabled)"],
    { env, encoding: 'utf8', windowsHide: true });
    assert.equal(result.trim(), String(expected));
  }
});

test('actual request handler refuses every pet namespace before auth/DB; ON reaches existing pipeline', async () => {
  for (const enabled of [false, true]) for (const path of ['/api/pet', '/api/pets', '/api/pets/feed',
    '/api/pet-companion', '/api/pet-showcase/ranking']) for (const method of ['GET', 'POST', 'PUT', 'DELETE']) {
    let result, pipeline = 0;
    const context = vm.createContext({ URL, performance, petRouteDisabled: p => petRouteDisabled(p, enabled),
      petsDisabledBody, json: (_response, status, body) => { result = { status, body }; },
      discordRouteHandler: async () => { pipeline++; return true; },
    });
    vm.runInContext(functionSource(server, 'handleDashboardRequest') + '\nthis.handle=handleDashboardRequest;', context);
    await context.handle({ url: path, method, headers: { host: 'fixture' } }, { once() {} });
    assert.equal(pipeline, enabled ? 1 : 0);
    if (!enabled) assert.deepEqual(result, { status: 403, body: petsDisabledBody });
    else assert.equal(result, undefined);
  }
  for (const path of ['/api/preferences', '/api/petition', '/api/state', '/api/merchant'])
    assert.equal(petRouteDisabled(path, false), false);
});

test('preference route refuses pet-only writes, preserves pet data on mixed audio save, ON passes unchanged', async () => {
  const start = server.indexOf("    if (url.pathname === '/api/preferences' && request.method === 'POST')");
  const route = server.slice(start, server.indexOf("    if (url.pathname === '/api/characters/release'", start));
  assert(start > 0);
  for (const enabled of [false, true]) for (const input of [
    { petCompanionEnabled: true }, { showPetInRanking: true, petCompanionSize: 96 },
    { musicVolume: 13 }, { masterVolume: 17, petCompanionEnabled: true, petActivityLevel: 'lively' },
  ]) {
    let saved, result;
    const context = vm.createContext({ url: { pathname: '/api/preferences' }, request: { method: 'POST' }, response: {},
      account: { accountId: 7 }, requestBody: async () => input, petsDisabledBody,
      petPreferenceRequest: body => petPreferenceRequest(body, enabled),
      savePreferences: async (id, body) => { assert.equal(id, 7); saved = body; return body; },
      json: (_response, status, body) => { result = { status, body }; },
    });
    await vm.runInContext('(async()=>{' + route + '})()', context);
    const expected = petPreferenceRequest(input, enabled);
    assert.equal(result.status, expected.disabled ? 403 : 200);
    if (expected.disabled) { assert.equal(saved, undefined); assert.equal(result.body.error, 'PETS_DISABLED'); }
    else assert.deepEqual(saved, expected.input);
    if (enabled) assert.equal(saved, input);
  }
  // Execute the existing persistence functions with the filtered mixed request.
  // Omitting pet keys must preserve the stored preference values.
  const stored = { musicVolume: 80, petCompanionEnabled: true, petActivityLevel: 'quiet' };
  const code = server.slice(server.indexOf('const defaultPreferences ='), server.indexOf('const automationRecoveryFailures ='));
  let write;
  const context = vm.createContext({ preferenceCache: new Map(),
    Date, Set, Map, sql: async q => { write = q; return ''; },
  });
  // Seed through the exact cache shape used by queryPreferences.
  vm.runInContext(code + '\nthis.save=savePreferences;this.defaults=defaultPreferences;', context);
  context.preferenceCache.set(7, { at: Date.now(), value: { ...context.defaults, ...stored } });
  const filtered = petPreferenceRequest({ musicVolume: 13, petCompanionEnabled: false }, false).input;
  const next = await context.save(7, filtered);
  assert.equal(next.musicVolume, 13);
  assert.equal(next.petCompanionEnabled, true);
  assert.equal(next.petActivityLevel, 'quiet');
  assert.match(write, /^INSERT INTO web_preferences/);
});

test('HTML is OFF before JS; static delivery supplies the server value and revalidates every load', async () => {
  assert.match(html, /<html[^>]*data-pets-enabled="false"/);
  for (const enabled of [false, true]) assert.match(petFeatureHtml(Buffer.from(html), enabled).toString(),
    new RegExp(`data-pets-enabled="${enabled}"`));
  const response = { writeHead(status, headers) { this.status = status; this.headers = headers; }, end(body) { this.body = body; } };
  // G8L-211 P-STATIC: the cache applies the server value once at load; HTML is no-cache + ETag.
  const fs = { readFile: async () => Buffer.from(html),
    stat: async () => ({ isFile: () => true, size: html.length, mtimeMs: 1, ino: 1, mtime: new Date(1) }) };
  const file = await createStaticFileCache({ fs }).load('index.html');
  serveStaticContent('/', file, response, { method: 'GET', headers: {} }, { '.html': 'text/html' }, {});
  assert.equal(response.status, 200); assert.equal(response.headers['cache-control'], 'no-cache');
  assert.match(response.headers.etag, /^"[a-f0-9]{64}"$/);
  assert.match(response.body.toString(), new RegExp(`data-pets-enabled="${process.env.G8L_PETS_ENABLED === '1'}"`));
});

test('actual gameplay loader skips all pet scripts OFF and restores the four scripts ON', async () => {
  for (const enabled of [false, true]) {
    const loaded = [];
    const context = vm.createContext({ petsEnabled: enabled, window: {}, Promise,
      loadCharacterSelectionAssets: async () => {}, loadSkillTrees: async () => {},
      loadDeferredScript: async p => { loaded.push(p); },
    });
    vm.runInContext('let gameplayModulesPromise=null;\n' + functionSource(app, 'loadGameplayModules') + '\nthis.load=loadGameplayModules;', context);
    await context.load();
    assert.equal(loaded.filter(p => p.startsWith('/pet-')).length, enabled ? 4 : 0);
    assert(loaded.some(p => p.startsWith('/npc-visual-manifest.js')));
    assert(loaded.some(p => p.startsWith('/mission-interaction-stage.js')));
  }
});
