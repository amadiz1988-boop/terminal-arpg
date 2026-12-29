// Executes the actual preference functions with an isolated SQL adapter. No DB/runtime.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import {audioPrefs} from '../ops/ro-stack/dashboard/audio-prefs.mjs';
import { playerPageSource } from './lib/player-page-source.mjs';
const source = fs.readFileSync(new URL('../ops/ro-stack/dashboard.mjs', import.meta.url), 'utf8') + '\n' + fs.readFileSync(new URL('../ops/ro-stack/dashboard-db.mjs', import.meta.url), 'utf8');
const migration = fs.readFileSync(new URL('../sql-files/upgrades/2026-10-07-web-master-volume.sql', import.meta.url), 'utf8').replaceAll('\r\n','\n').trim();
assert.ok(source.replaceAll('\r\n','\n').includes('await sql(`'+migration+'`);'), 'startup uses the same bounded instant DDL as the governed migration');
const app = playerPageSource().replaceAll('\r\n','\n');
const prefs = fs.readFileSync(new URL('../ops/ro-stack/player-preferences.mjs', import.meta.url), 'utf8');
const start = prefs.indexOf('const defaultPreferences =');
const end = prefs.indexOf('\nreturn { queryPreferences, savePreferences }', start);
assert.ok(start > 0 && end > start, 'exact preference section boundaries');
const code = prefs.slice(start, end);
const rows = new Map(), queries = [], cache = new Map();
const sql = async query => {
  queries.push(query);
  if (query.startsWith('SELECT ')) {
    const [, columns, id] = query.match(/^SELECT (.+) FROM web_preferences WHERE account_id=(\d+) LIMIT 1;$/);
    const row = rows.get(Number(id));
    return row ? columns.split(',').map(c => row[c] ?? (c === 'master_volume' ? 100 : '')).join('\t') : '';
  }
  const match = query.match(/^INSERT INTO web_preferences \(([^)]+)\) VALUES \(([^)]+)\) ON DUPLICATE KEY UPDATE (.+);$/);
  assert.ok(match, 'only the existing preference insert/update SQL is permitted');
  const columns = match[1].split(','), values = match[2].split(',').map(x => x.replace(/^'|'$/g, ''));
  assert.equal(columns.length, values.length);
  assert.match(match[3], /master_volume=VALUES\(master_volume\)/);
  rows.set(Number(values[0]), Object.fromEntries(columns.map((c, i) => [c, values[i]])));
  return '';
};
const context = vm.createContext({sql, preferenceCache: cache, Date, Set, Map});
vm.runInContext(code + '\nthis.preferences={queryPreferences,savePreferences,defaultPreferences};', context);
const {queryPreferences: read, savePreferences: save} = context.preferences;
const checks = [];
const check = async (name, run) => { await run(); checks.push({name, result:'PASS'}); };
await check('new account defaults to master 100, music 50 and sound 50 (RBL Preferences/Audio.js:21,:26); cache retains them', async () => {
  const first = await read(1); assert.equal(first.masterVolume, 100);
  assert.equal(first.musicVolume, 50); assert.equal(first.soundVolume, 50);
  assert.equal(audioPrefs().musicVolume, 50); assert.equal(audioPrefs().soundVolume, 50);
  assert.equal((await read(1)).masterVolume, 100);
});
await check('zero persists through write, cache invalidation and SQL readback', async () => {
  assert.equal((await save(1, {masterVolume:0})).masterVolume, 0); cache.clear();
  assert.equal((await read(1)).masterVolume, 0); assert.equal(rows.get(1).master_volume, '0');
});
await check('omission preserves current and unrelated preferences', async () => {
  const a = await save(1, {masterVolume:43, musicVolume:61, petActivityLevel:'quiet'});
  const b = await save(1, {soundVolume:17});
  assert.equal(b.masterVolume,43); assert.equal(b.musicVolume,61); assert.equal(b.petActivityLevel,'quiet');
  for (const key of Object.keys(a)) if (key !== 'soundVolume') assert.equal(b[key],a[key],key);
});
await check('range normalization follows existing 0..100 rounded volume contract', async () => {
  for (const [input, expected] of [[-7,0],[120,100],[32.6,33],['47',47],['bad',47],[undefined,47]])
    assert.equal((await save(1,{masterVolume:input})).masterVolume,expected);
});
await check('account cache and SQL identity stay isolated', async () => {
  await save(2,{masterVolume:91}); cache.clear();
  assert.equal((await read(1)).masterVolume,47); assert.equal((await read(2)).masterVolume,91);
});
await check('existing rows receive additive default 100 without replacing other columns', async () => {
  delete rows.get(2).master_volume; cache.clear();
  assert.equal((await read(2)).masterVolume,100);
  assert.match(source,/master_volume TINYINT UNSIGNED NOT NULL DEFAULT 100/);
  assert.match(migration,/^ALTER TABLE web_preferences WAIT 5\s+ADD COLUMN IF NOT EXISTS master_volume TINYINT UNSIGNED NOT NULL DEFAULT 100, ALGORITHM=INSTANT, LOCK=NONE;$/);
});
await check('app reload uses account master volume and does not inherit previous account local volume', async () => {
  const match = app.match(/async function loadAccountAudio\(\) \{([\s\S]*?)\n\}\n/);
  assert.ok(match);
  const stored = new Map([['ro-audio', JSON.stringify({masterVolume:89, muted:false})]]);
  let account = {masterVolume:0,musicVolume:21};
  const scopeStart = app.indexOf('function captureClassicAccountScope(');
  const scopeEnd = app.indexOf('\nfunction beginClassicAuthIntent(', scopeStart);
  assert.ok(scopeStart > 0 && scopeEnd > scopeStart);
  const client = vm.createContext({AbortController, api:async()=>({preferences:account}), defaultAudio:{masterVolume:100},
    window:{}, localStorage:{getItem:k=>stored.get(k), setItem:(k,v)=>stored.set(k,v)}, syncAudioControls(){},unlockAudio(){}});
  vm.runInContext('let accountPreferences, audioPrefs, stateStreamSession=null; let classicAuthEpoch=0, classicAuthLifetime=new AbortController(); let accountAudioReadSerial=0, audioPreferencesVersion=0;'+app.slice(scopeStart,scopeEnd)+match[0]+';this.reload=async()=>{await loadAccountAudio();return audioPrefs;};this.endScope=()=>classicAuthLifetime.abort();',client);
  assert.equal((await client.reload()).masterVolume,0); account={};
  assert.equal((await client.reload()).masterVolume,100); assert.equal(JSON.parse(stored.get('ro-audio')).masterVolume,100);
  account={masterVolume:77}; client.endScope();
  assert.equal((await client.reload()).masterVolume,100, 'retired account scope cannot overwrite audio');
  assert.equal(JSON.parse(stored.get('ro-audio')).masterVolume,100);
});
console.log(JSON.stringify({result:'PASS',firstBrokenLayer:null,scope:'SOURCE_AND_ISOLATED_SQL_ADAPTER_ONLY',checks,queryCount:queries.length}));
