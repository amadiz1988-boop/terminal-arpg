#!/usr/bin/env node
// G8L-89 dedicated teleport test identity. Uses only the normal player
// registration and character creation endpoints; the jobtest_ prefix makes the
// Dashboard persist web_account_flags.is_test=1. No direct SQL is issued.
import { randomBytes } from 'node:crypto';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const TELEPORT_TEST_USERNAME = 'jobtest_ci824_teleport';
export const TELEPORT_TEST_CHARACTER = 'CI824_TELEPORT_TEST';
const DEFAULT_CREDENTIALS = resolve(fileURLToPath(new URL('..', import.meta.url)),
  '.local', 'ro-stack', 'ci824-teleport-credentials.json');

function client(origin) {
  let cookie = '';
  return async (path, init = {}) => {
    const response = await fetch(`${origin}${path}`, { ...init, headers: {
      'content-type': 'application/json', ...(cookie ? { cookie } : {}), ...(init.headers ?? {}) } });
    const text = await response.text();
    let body = null;
    try { body = text ? JSON.parse(text) : null; } catch { body = { raw: text.slice(0, 200) }; }
    const setCookie = response.headers.get('set-cookie');
    if (setCookie) cookie = setCookie.split(';')[0];
    if (!response.ok) throw new Error(`${path}:HTTP_${response.status}:${body?.error ?? ''}`);
    return body;
  };
}

async function readCredentials(path) {
  try { return JSON.parse(await readFile(path, 'utf8')); } catch { return null; }
}

async function persist(path, value) {
  await mkdir(dirname(path), { recursive: true });
  const temp = `${path}.${process.pid}.tmp`;
  await writeFile(temp, `${JSON.stringify(value, null, 2)}\n`, { encoding: 'utf8', flag: 'wx' });
  await rename(temp, path);
}

export async function provisionTeleportTestIdentity({ origin = 'http://127.0.0.1:8788',
  credentialsPath = DEFAULT_CREDENTIALS } = {}) {
  let credentials = await readCredentials(credentialsPath);
  if (!credentials) {
    credentials = { username: TELEPORT_TEST_USERNAME,
      password: `G8L!${randomBytes(12).toString('hex')}`,
      characterName: TELEPORT_TEST_CHARACTER, targetJob: 'swordman' };
    await persist(credentialsPath, credentials);
  }
  if (credentials.username !== TELEPORT_TEST_USERNAME ||
    credentials.characterName !== TELEPORT_TEST_CHARACTER)
    throw new Error('CREDENTIAL_IDENTITY_MISMATCH');
  const api = client(origin);
  const login = await api('/api/account', { method: 'POST',
    // Registration is throttled per client; this fixed documentation-range
    // address keeps the G8L-89 identity separate from other fixtures.
    headers: { 'cf-connecting-ip': '198.51.100.89', 'cf-ray': `g8l89-${Date.now()}` },
    body: JSON.stringify({ username: credentials.username, password: credentials.password, sex: 'M' }) });
  let session = await api('/api/session');
  let bootstrap = null;
  if (!session.account?.characterId) {
    bootstrap = await api('/api/characters', { method: 'POST', body: JSON.stringify({
      name: credentials.characterName, hair: 7, hairColor: 2, sex: 'M',
      targetJob: credentials.targetJob }) });
    session = await api('/api/session');
  }
  const account = session.account ?? {};
  if (account.username !== TELEPORT_TEST_USERNAME ||
    account.characterName !== TELEPORT_TEST_CHARACTER)
    throw new Error('SESSION_IDENTITY_MISMATCH');
  const identity = { accountId: Number(account.accountId), charId: Number(account.characterId),
    characterName: account.characterName, username: account.username };
  if (!Number.isSafeInteger(identity.accountId) || !Number.isSafeInteger(identity.charId))
    throw new Error('IDENTITY_UNRESOLVED');
  if (credentials.accountId !== identity.accountId || credentials.charId !== identity.charId)
    await persist(credentialsPath, { ...credentials, ...identity });
  return { identity, registered: login.registered === true, bootstrap, credentialsPath };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const result = await provisionTeleportTestIdentity({ origin: process.env.RO_DEMO_ORIGIN });
    console.log(JSON.stringify({ status: 'READY', ...result }, null, 2));
  } catch (error) {
    console.error(JSON.stringify({ status: 'BLOCKED', reason: error.message }));
    process.exitCode = 2;
  }
}
