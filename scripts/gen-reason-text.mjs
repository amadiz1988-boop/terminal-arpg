#!/usr/bin/env node
// G8L-211 W-RESULT-a (M1 PLAN §3.6): one player-wording table for every command result reason.
//   inputs : docs/g211/native-contract/reason-codes.json   (pinned Native copy: decides the KIND of a code)
//            ops/ro-stack/dashboard/reason-text.json        (human-written: code -> sentence, scopes, chains, web-only codes)
//   outputs: ops/ro-stack/dashboard/reason-text.generated.mjs   (modules, server and page)
//            the GENERATED block inside ops/ro-stack/dashboard/state-delta.js (classic script: globalThis.ReasonText)
// `--write` regenerates, `--check` (default) exits 1 when an output is stale or the data is incomplete. No network, no Native checkout.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const PATHS = Object.freeze({
  codes: 'docs/g211/native-contract/reason-codes.json', manifest: 'docs/g211/native-contract/manifest.json',
  text: 'ops/ro-stack/dashboard/reason-text.json', module: 'ops/ro-stack/dashboard/reason-text.generated.mjs',
  page: 'ops/ro-stack/dashboard/state-delta.js',
});
export const BEGIN = '  // BEGIN GENERATED reason-text (scripts/gen-reason-text.mjs; edit reason-text.json, never this block)';
export const END = '  // END GENERATED reason-text';
const ENGLISH_CODE = /[A-Z_]{4,}|\b[a-z]+_[a-z_]+\b/; // a sentence must not carry a code (TT A3b uses the same shape)

// The shared logic, emitted once into each output. `DATA` is the compact projection of reason-text.json plus the kinds from Native.
const LOGIC = `const ReasonText = (() => {
  const has = (object, key) => Object.prototype.hasOwnProperty.call(object, key);
  const clean = (code) => String(code ?? '').trim();
  const table = (scope) => (scope === 'base' ? DATA.text : DATA.scopes[scope]);
  const chainOf = (chain) => (Array.isArray(chain) ? chain : DATA.chains[chain ?? 'any'] ?? [chain]);
  const UNCERTAIN = Object.freeze(new Set(DATA.uncertain)), PROGRESS = Object.freeze(new Set(DATA.progress));
  // The sentence of a code for one screen (a chain of scopes, first hit wins), undefined when no screen words it.
  function known(code, chain) {
    const key = clean(code);
    for (const name of chainOf(chain)) { const t = table(name); if (t && has(t, key)) return t[key]; }
    return undefined;
  }
  // Always a sentence: the wording, else the kind's line (uncertain / in progress), else the generic line. Never the code.
  function text(code, chain) {
    const hit = known(code, chain);
    if (hit !== undefined) return hit;
    const key = clean(code);
    return UNCERTAIN.has(key) ? DATA.outcome.UNCERTAIN : PROGRESS.has(key) ? DATA.progressText : DATA.generic;
  }
  // A reason of any origin, ready to show: the wording, else prose that is already Chinese, else the fallback. Never a code; empty stays empty.
  function display(value, chain, fallback = DATA.generic) {
    const hit = known(value, chain);
    if (hit !== undefined) return hit;
    const raw = clean(value);
    return !raw ? '' : /[\\u4e00-\\u9fff]/.test(raw) ? raw : fallback;
  }
  return Object.freeze({
    GENERIC: DATA.generic, OUTCOME_TEXT: Object.freeze({ ...DATA.outcome }), PROGRESS_TEXT: DATA.progressText, UNCERTAIN, PROGRESS,
    known, text, display, scope: (name) => Object.freeze({ ...table(name) }), chains: Object.freeze({ ...DATA.chains }),
    codeLike: (value) => /^[A-Za-z0-9_.:-]+$/.test(clean(value)),
  });
})();`;

const sha = (text) => createHash('sha256').update(text).digest('hex');
const readText = (rel, root) => readFileSync(join(root, rel), 'utf8');

export function project(codesJson, textJson) {
  const errors = [];
  const native = { ...codesJson.codes, ...codesJson.pushOnly };
  const notCodes = new Set(textJson.notCodes ?? []), testOnly = new Set(textJson.testOnly ?? []);
  for (const code of [...notCodes, ...testOnly]) if (!Object.hasOwn(native, code)) errors.push(`STALE_EXCLUSION ${code} is not in the pinned reason-codes.json`);
  const kinds = { UNCERTAIN: new Set(textJson.web?.UNCERTAIN ?? []), PROGRESS: new Set(textJson.web?.PROGRESS ?? []) };
  for (const [code, info] of Object.entries(native)) {
    if (notCodes.has(code)) continue;
    if (info.kind === 'UNCERTAIN' || info.kind === 'PROGRESS') kinds[info.kind].add(code);
  }
  for (const code of kinds.UNCERTAIN) if (kinds.PROGRESS.has(code)) errors.push(`KIND_CLASH ${code} is both UNCERTAIN and PROGRESS`);
  for (const [code] of Object.entries(textJson.web ?? {}).flatMap(([kind, list]) => (Array.isArray(list) ? list.map((c) => [c, kind]) : [])))
    if (Object.hasOwn(native, code)) errors.push(`WEB_CODE_IN_NATIVE ${code} is a Native code: drop it from "web"`);
  const scopeNames = new Set(['base', ...Object.keys(textJson.scopes ?? {})]);
  for (const [name, chain] of Object.entries(textJson.chains ?? {}))
    for (const scope of chain) if (!scopeNames.has(scope)) errors.push(`CHAIN_SCOPE ${name} names unknown scope ${scope}`);
  const tables = [['base', textJson.text ?? {}], ...Object.entries(textJson.scopes ?? {})];
  for (const [scope, table] of tables) for (const [code, sentence] of Object.entries(table)) {
    if (typeof sentence !== 'string' || !sentence.trim()) errors.push(`EMPTY_TEXT ${scope}.${code}`);
    else if (ENGLISH_CODE.test(sentence)) errors.push(`CODE_IN_TEXT ${scope}.${code}: ${sentence}`);
  }
  const any = new Set((textJson.chains?.any ?? []).flatMap((scope) => Object.keys(tables.find(([name]) => name === scope)?.[1] ?? {})));
  for (const [code, info] of Object.entries(native)) {
    if (notCodes.has(code) || testOnly.has(code) || info.kind !== 'REJECT') continue;
    if (!any.has(code)) errors.push(`NO_TEXT ${code} (REJECT) has no player sentence in reason-text.json`);
  }
  const data = {
    generic: textJson.generic, progressText: textJson.progressText, outcome: textJson.outcome,
    uncertain: [...kinds.UNCERTAIN].sort(), progress: [...kinds.PROGRESS].sort(),
    chains: textJson.chains, text: textJson.text, scopes: textJson.scopes,
  };
  if (!data.generic || !data.progressText || !data.outcome?.CHECKING || !data.outcome?.UNCERTAIN || !data.outcome?.UNKNOWN_CLOSED) errors.push('MISSING_FIXED_TEXT generic / progressText / outcome.*');
  return { data, errors };
}

export function render(data) {
  const body = `const DATA = ${JSON.stringify(data)};\n${LOGIC}`;
  const header = '// GENERATED by scripts/gen-reason-text.mjs from reason-text.json + docs/g211/native-contract/reason-codes.json. Do not edit.\n';
  const moduleText = `${header}${body}\nexport { ReasonText };\n`;
  const block = `${BEGIN}\n  ${body.split('\n').join('\n  ')}\n  root.ReasonText = ReasonText;\n${END}`;
  return { moduleText, block };
}

export function spliceBlock(pageText, block) {
  const start = pageText.indexOf(BEGIN), end = pageText.indexOf(END);
  if (start < 0 || end < start) throw new Error('state-delta.js has no GENERATED reason-text block (markers missing)');
  return pageText.slice(0, start) + block + pageText.slice(end + END.length);
}

// With a Native checkout (NATIVE_REPO, same switch as check-flow-registry) the pinned copy must equal Native's file at manifest.nativeSha.
// No checkout = skipped (CI has none); a ref that cannot be read is reported, never silently passed.
export function checkNativePin({ nativeRepo, nativeSha, pinned }) {
  if (!nativeRepo) return [];
  let native;
  try { native = execFileSync('git', ['-C', nativeRepo, 'show', `${nativeSha}:tools/pa-command-contract/reason-codes.json`], { encoding: 'utf8', maxBuffer: 1 << 26, stdio: ['ignore', 'pipe', 'ignore'] }); }
  catch { return [`NATIVE_PIN_UNREADABLE ${nativeSha} reason-codes.json cannot be read from NATIVE_REPO`]; }
  return native === pinned ? [] : [`NATIVE_DRIFT ${PATHS.codes} differs from Native ${nativeSha}: refresh the pin (manifest nativeSha + hashes) and run --write`];
}

export function check({ root = ROOT, env = process.env } = {}) {
  const codes = JSON.parse(readText(PATHS.codes, root)), textJson = JSON.parse(readText(PATHS.text, root));
  const { data, errors } = project(codes, textJson);
  const manifest = JSON.parse(readText(PATHS.manifest, root));
  if (manifest.files?.['reason-codes.json'] !== sha(readText(PATHS.codes, root))) errors.push('PIN_HASH reason-codes.json does not match docs/g211/native-contract/manifest.json');
  errors.push(...checkNativePin({ nativeRepo: env.NATIVE_REPO, nativeSha: manifest.nativeSha, pinned: readText(PATHS.codes, root) }));
  const { moduleText, block } = render(data);
  let current = null;
  try { current = readText(PATHS.module, root); } catch { /* missing: reported as stale */ }
  if (current !== moduleText) errors.push(`STALE ${PATHS.module}: run node scripts/gen-reason-text.mjs --write`);
  let page = readText(PATHS.page, root);
  try { if (spliceBlock(page, block) !== page) errors.push(`STALE ${PATHS.page} GENERATED block: run node scripts/gen-reason-text.mjs --write`); }
  catch (error) { errors.push(String(error.message)); }
  return { errors, data };
}

export function write({ root = ROOT } = {}) {
  const codes = JSON.parse(readText(PATHS.codes, root)), textJson = JSON.parse(readText(PATHS.text, root));
  const { data, errors } = project(codes, textJson);
  if (errors.length) return { errors, data };
  const { moduleText, block } = render(data);
  writeFileSync(join(root, PATHS.module), moduleText);
  writeFileSync(join(root, PATHS.page), spliceBlock(readText(PATHS.page, root), block));
  return { errors: [], data };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const writing = process.argv.includes('--write');
  const { errors, data } = writing ? write() : check();
  if (errors.length) { console.error(errors.join('\n')); console.error(`REASON_TEXT = ${writing ? 'WRITE_FAILED' : 'FAIL'} (${errors.length})`); process.exit(1); }
  console.log(`REASON_TEXT = ${writing ? 'WRITTEN' : 'PASS'} text=${Object.keys(data.text).length} scopes=${Object.keys(data.scopes).length} uncertain=${data.uncertain.length} progress=${data.progress.length}`);
}
