import { randomUUID } from 'node:crypto';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseRecoveryCharId, parseRecoveryRequestId } from './dashboard/admin-quarantine-recovery.mjs';

export const ADMIN_CHARACTER_CLI_USAGE = `Usage (loopback, RO_LOCAL_ADMIN_TOKEN and optional RO_DASHBOARD_PORT in the environment):
  node ops/ro-stack/admin-character-lifecycle-cli.mjs unload --char-id <id> --account-id <id>
  node ops/ro-stack/admin-character-lifecycle-cli.mjs reload --char-id <id> --account-id <id>
  node ops/ro-stack/admin-character-lifecycle-cli.mjs status --char-id <id> --request-id <uuid>
One request per run; unload/reload print the requestId, status reads the outcome once.`;

export function parseAdminCharacterArgs(args) {
  const [operation, ...options] = args;
  const flag = operation === 'status' ? '--request-id' : '--account-id';
  if (!['unload', 'reload', 'status'].includes(operation) || options.length !== 4 ||
      options[0] !== '--char-id' || options[2] !== flag) throw new Error('invalid_arguments');
  const charId = parseRecoveryCharId(options[1]);
  if (operation === 'status') return { operation, charId, requestId: parseRecoveryRequestId(options[3]) };
  if (!/^[1-9][0-9]{0,9}$/.test(options[3])) throw new Error('invalid_arguments');
  return { operation, charId, accountId: Number(options[3]) };
}

export async function runAdminCharacterCli(args, { env = process.env, fetchImpl = fetch, requestId = randomUUID() } = {}) {
  const parsed = parseAdminCharacterArgs(args);
  const token = String(env.RO_LOCAL_ADMIN_TOKEN ?? '');
  if (!token) throw new Error('local_admin_token_required');
  const port = Number(env.RO_DASHBOARD_PORT ?? 8788);
  if (!Number.isSafeInteger(port) || port < 1 || port > 65535) throw new Error('invalid_dashboard_port');
  const id = parsed.requestId ?? parseRecoveryRequestId(requestId);
  const read = parsed.operation === 'status';
  const response = await fetchImpl(`http://127.0.0.1:${port}/api/admin/characters/${parsed.charId}/${read ? `lifecycle-commands/${id}` : parsed.operation}`, {
    method: read ? 'GET' : 'POST', redirect: 'error', signal: AbortSignal.timeout(30000),
    headers: { accept: 'application/json', 'content-type': 'application/json',
      'x-ro-local-admin-token': token, 'x-ro-developer-request-id': id },
    ...(read ? {} : { body: JSON.stringify({ accountId: parsed.accountId, requestId: id }) }) });
  return { httpStatus: response.status, requestId: id, ...(await response.json()) };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const output = await runAdminCharacterCli(process.argv.slice(2));
    console.log(JSON.stringify(output));
    process.exitCode = output.httpStatus < 300 ? 0 : 1;
  } catch (error) {
    console.error(error.message === 'invalid_arguments' ? ADMIN_CHARACTER_CLI_USAGE : error.message);
    process.exitCode = 2;
  }
}
