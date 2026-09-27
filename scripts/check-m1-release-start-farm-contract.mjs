// Read-only admission diagnostic: actual Web profile -> actual Native validator.
// Writes only a generated matrix in a unique OS temporary directory; no runtime.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { defaultCanonicalConfig } from '../ops/ro-stack/dashboard/config-schema.mjs';
import { resolveFarmExecutionProfile } from '../ops/ro-stack/dashboard/farm-execution-profile.mjs';

const root = process.argv[2];
if (!root) throw Error('NATIVE_SOURCE_ROOT_REQUIRED');
const schemaPath = path.resolve(root, 'conf/persistent_agent_commands.json');
const schema = JSON.parse(fs.readFileSync(schemaPath, 'utf8').replace(/^\uFEFF/, ''));
const config = defaultCanonicalConfig();
const base = { targetMap: 'prt_fild08', lootEnabled: false, skillEnabled: false,
  skillId: 0, survivalEnabled: false, deathRecoveryEnabled: false };
const profile = resolveFarmExecutionProfile(config, base);
if (!profile.ok) throw Error(profile.reason);
const payload = { ...base, ...profile.payload };
const entry = schema.commands.find(row => row.action === 'start_farm');
if (!entry) throw Error('START_FARM_NOT_REGISTERED');
const accepted = new Set([...Object.keys(entry.payload.required), ...Object.keys(entry.payload.optional)]);
const unknown = Object.keys(payload).filter(key => !accepted.has(key));
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'm1-start-farm-admission-'));
const matrix = path.join(dir, 'matrix.json');
fs.writeFileSync(matrix, JSON.stringify({ cases: [{ id: 'actual_web_default_farm_profile',
  action: 'start_farm', payload, expect: { outcome: 'PASS',
    // The existing harness reads these fields on unexpected INVALID as well.
    class: 'unknown_field', reason: 'invalid_payload', unknown } }] }, null, 2), { flag: 'wx' });
const run = spawnSync(path.resolve(root, 'tools/pa-command-contract/out/test_pa_contract.exe'),
  [schemaPath, matrix], { encoding: 'utf8', timeout: 30000, windowsHide: true });
console.log(JSON.stringify({ scenario: 'web-default-start-farm-schema', nativeRoot: root,
  strictUnknownFields: entry.strictUnknownFields, undeclaredFields: unknown,
  payload, matrix, validatorExitCode: run.status, error: run.error?.message,
  result: run.status === 0 ? 'PASS' : 'FAIL',
  firstBrokenTransition: run.status === 0 ? null : 'Web start_farm payload -> Native schema validation',
  liveMutation: false }, null, 2));
process.stdout.write(run.stdout || '');
process.stderr.write(run.stderr || '');
process.exitCode = run.status === 0 ? 0 : 1;
