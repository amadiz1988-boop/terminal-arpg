// Dedicated AUTO_FARM test character. Created only through the canonical
// normal Player registration and character creation endpoints (same path as
// scripts/fresh-e2e-fixture.mjs). The jobtest_ prefix makes the Dashboard flag
// the account as an automated test account (web_account_flags.is_test=1).
import { randomBytes } from 'node:crypto';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { FarmApi } from './api.mjs';

export const DEDICATED_CHARACTER = Object.freeze({
  username: 'jobtest_ci824_autofarm',
  characterName: 'CI824_AUTOFARM_TEST',
  targetJob: 'swordman',
  credentialsPath: '.local/ro-stack/ci824-autofarm-credentials.json',
});

async function readCredentials(path) {
  try {
    const value = JSON.parse(await readFile(path, 'utf8'));
    return typeof value.username === 'string' && typeof value.password === 'string' ? value : null;
  } catch {
    return null;
  }
}

async function persist(path, credentials) {
  await mkdir(dirname(path), { recursive: true });
  const temporary = path + '.' + process.pid + '.tmp';
  await writeFile(temporary, JSON.stringify(credentials, null, 2) + '\n', 'utf8');
  await rename(temporary, path);
}

// Returns { status, accountId, charId, characterName, created }. Never
// prints or returns the password.
export async function ensureDedicatedCharacter({ origin, spec = DEDICATED_CHARACTER, allowCreate = false } = {}) {
  let credentials = await readCredentials(spec.credentialsPath);
  let created = false;
  if (!credentials) {
    if (!allowCreate) return { status: 'MISSING', created: false };
    credentials = { username: spec.username, password: 'Af!' + randomBytes(12).toString('hex'),
      characterName: spec.characterName, targetJob: spec.targetJob, sex: 'M' };
  }
  const api = new FarmApi({ origin, credentialsPath: spec.credentialsPath });
  // Direct loopback registration, the same path the other CI-824 dedicated
  // characters used. No forwarded-client headers are sent.
  const login = await api.request('/api/account', { method: 'POST',
    body: JSON.stringify({ username: credentials.username, password: credentials.password, sex: 'M' }) });
  if (!login.ok) return { status: 'LOGIN_FAILED', httpStatus: login.status, error: login.body?.error ?? null, created };
  if (login.body?.registered) {
    created = true;
    await persist(spec.credentialsPath, credentials);
  }
  let session = await api.request('/api/session');
  if (!session.body?.account?.characterId) {
    if (!allowCreate) return { status: 'CHARACTER_MISSING', created };
    const make = await api.request('/api/characters', { method: 'POST',
      body: JSON.stringify({ name: spec.characterName, hair: 7, hairColor: 2, sex: 'M', targetJob: spec.targetJob }) });
    if (!make.ok) return { status: 'CHARACTER_CREATE_FAILED', httpStatus: make.status, error: make.body?.error ?? null, created };
    created = true;
    await persist(spec.credentialsPath, credentials);
    session = await api.request('/api/session');
  }
  const account = session.body?.account ?? {};
  return {
    status: account.characterName === spec.characterName ? 'READY' : 'NAME_MISMATCH',
    accountId: Number(account.accountId) || null,
    charId: Number(account.characterId) || null,
    characterName: account.characterName ?? null,
    username: credentials.username,
    created,
  };
}
