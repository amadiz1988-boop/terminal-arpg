import { pathToFileURL } from 'node:url';

import { createAuthService, loadCredentialRecord, SESSION_COOKIE } from './auth.mjs';
import { loadOpsAgentConfig } from './config.mjs';
import { createOwnershipControl } from './ownership.mjs';

// Canonical operator ownership CLI.
//
// Authorization is the existing local ops-agent service identity: the operator
// process must be able to read the canonical ops-agent credential record
// (`<runtimeRoot>/ops-agent/auth.json`, the same secret the authenticated ops
// console uses) and must run locally. If an ops-agent is listening, supply
// `--endpoint` to go through the authenticated loopback API instead; the local
// process mints a service session from the same credential record. No player
// account, password, session or token is ever used or impersonated.

const OPERATOR_PATTERN = /^[A-Za-z0-9_.:@-]{1,96}$/;
const BOOLEAN_FLAGS = new Set(['loot', 'survival', 'death-recovery']);
const VALUE_FLAGS = new Set([
  'action',
  'aid',
  'accountId',
  'cid',
  'characterId',
  'revision',
  'expectedRevision',
  'map',
  'targetMap',
  'mob',
  'mobId',
  'skill',
  'operator',
  'project-root',
  'port',
  'endpoint',
  'timeout-ms',
]);
const META_FLAGS = new Set(['dry-run']);

function parseArguments(argv) {
  const args = new Map();
  for (let index = 0; index < argv.length; index += 1) {
    const token = argv[index];
    if (!token.startsWith('--')) throw new Error(`Unexpected argument: ${token}`);
    const name = token.slice(2);
    if (BOOLEAN_FLAGS.has(name) || META_FLAGS.has(name)) {
      args.set(name, true);
      continue;
    }
    if (!VALUE_FLAGS.has(name)) throw new Error(`Unknown flag: ${token}`);
    const value = argv[(index += 1)];
    if (value == null) throw new Error(`Missing value for ${token}`);
    args.set(name, value);
  }
  return args;
}

function requireOperator(value) {
  if (!value || !OPERATOR_PATTERN.test(value)) {
    throw new Error('An explicit --operator identifier is required');
  }
  return value;
}

export async function runOperatorOwnership(argv) {
  const args = parseArguments(argv);
  const operator = requireOperator(args.get('operator') ?? process.env.OPS_AGENT_OPERATOR);

  const overrides = {};
  if (args.has('project-root')) overrides.projectRoot = args.get('project-root');
  if (args.has('port')) overrides.port = Number(args.get('port'));
  const config = await loadOpsAgentConfig(overrides);

  // Service-identity gate: the canonical ops-agent credential record must exist.
  const record = await loadCredentialRecord(config.authFile);
  const auth = createAuthService(record);

  const action = String(args.get('action') ?? '');
  const input = {
    action,
    accountId: Number(args.get('aid') ?? args.get('accountId')),
    characterId: Number(args.get('cid') ?? args.get('characterId')),
    expectedRevision: Number(args.get('revision') ?? args.get('expectedRevision')),
  };
  if (action === 'start_farm') {
    input.targetMap = args.get('map') ?? args.get('targetMap');
    input.mobId = Number(args.get('mob') ?? args.get('mobId'));
    input.lootEnabled = args.has('loot');
    input.survivalEnabled = args.has('survival');
    input.deathRecoveryEnabled = args.has('death-recovery');
    const skillId = Number(args.get('skill') ?? 0);
    input.skillEnabled = Number.isSafeInteger(skillId) && skillId > 0;
    input.skillId = skillId;
  }
  if (args.has('dry-run')) {
    return { ok: true, dryRun: true, operator, input };
  }

  if (args.has('endpoint')) {
    const endpoint = String(args.get('endpoint')).replace(/\/$/, '');
    const response = await fetch(`${endpoint}/api/v1/ownership/commands`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Cookie: `${SESSION_COOKIE}=${auth.issueSession()}`,
      },
      body: JSON.stringify(input),
    });
    const payload = await response.json().catch(() => ({}));
    if (!response.ok) {
      const error = new Error(
        `Ops Agent rejected ownership command: ${payload.error ?? response.status}`,
      );
      error.code = payload.error ?? 'OPS_AGENT_REJECTED';
      throw error;
    }
    return { ok: true, operator, command: payload.command };
  }

  const control = createOwnershipControl(config);
  const issued = await control.issueCommand(input, operator);
  const command = await control.confirmCommand(
    issued,
    Number(args.get('timeout-ms') ?? 20000),
  );
  return { ok: true, operator, command };
}

const launchedDirectly =
  process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
if (launchedDirectly) {
  runOperatorOwnership(process.argv.slice(2))
    .then((result) => {
      console.log(JSON.stringify(result, null, 2));
      if (result.command && result.command.commandStatus !== 'CONFIRMED') {
        process.exitCode = 2;
      }
    })
    .catch((error) => {
      console.error(
        JSON.stringify(
          {
            ok: false,
            error: error?.code ?? 'FAILED',
            message: String(error?.message ?? error),
          },
          null,
          2,
        ),
      );
      process.exitCode = 1;
    });
}
