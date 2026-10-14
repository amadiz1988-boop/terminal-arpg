#!/usr/bin/env node
// G8L-108 OAuth release readiness (OAUTH_APPLICABILITY = REQUIRED for the G108 Product).
// Read-only. Loads a secret source the operator names, runs the Dashboard's own OAuth
// configuration validators, and prints a hash-bound evidence record. Secrets and client ids
// are never printed: only presence, accepted callbacks and SHA-256 bindings. No network, no
// Production mutation. G104 may recompute the same bindings at its governed injection step.
// Usage: node scripts/check-g108-oauth-release-readiness.mjs --secrets <json> [--host play.g8land.com] [--write <evidence.json>]
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { createGoogleOAuth } from '../ops/ro-stack/google-oauth.mjs';
import { createDiscordOAuth } from '../ops/ro-stack/discord-oauth.mjs';

export const OAUTH_RELEASE_CONTRACT = Object.freeze({ id: 'G8L108_OAUTH_RELEASE', version: 1, applicability: 'REQUIRED',
  providers: Object.freeze({
    google: Object.freeze({ env: ['GOOGLE_CLIENT_ID', 'GOOGLE_CLIENT_SECRET', 'GOOGLE_REDIRECT_URI'], callbackPath: '/auth/google/callback' }),
    discord: Object.freeze({ env: ['DISCORD_CLIENT_ID', 'DISCORD_CLIENT_SECRET', 'DISCORD_REDIRECT_URI'], callbackPath: '/auth/discord/callback' }) }) });
const sha = v => createHash('sha256').update(String(v)).digest('hex');
const factories = { google: createGoogleOAuth, discord: createDiscordOAuth };

export function evaluateOAuthRelease(env, host = 'play.g8land.com') {
  const providers = {};
  for (const [name, spec] of Object.entries(OAUTH_RELEASE_CONTRACT.providers)) {
    const [idKey, secretKey, uriKey] = spec.env, accepted = `https://${host}${spec.callbackPath}`;
    const present = Object.fromEntries(spec.env.map(k => [k, typeof env[k] === 'string' && env[k].trim().length > 0]));
    const configured = factories[name]({ clientId: env[idKey], clientSecret: env[secretKey], redirectUri: env[uriKey], fetchImpl: async () => { throw new Error('NO_NETWORK'); } }).configured;
    const runtimeCallback = present[uriKey] ? String(env[uriKey]) : null, callbackMatches = runtimeCallback === accepted;
    const failures = [...spec.env.filter(k => !present[k]).map(k => 'MISSING ' + k),
      ...(configured ? [] : ['DASHBOARD_VALIDATOR_REJECTS_CONFIG']), ...(callbackMatches ? [] : ['CALLBACK_NOT_ACCEPTED'])];
    providers[name] = { ready: failures.length === 0, failures, present, acceptedCallback: accepted, runtimeCallback,
      binding: failures.length ? null : sha(JSON.stringify({ provider: name, clientIdSha256: sha(env[idKey]), redirectUri: runtimeCallback, secretSha256: sha(env[secretKey]) })) };
  }
  return { contract: OAUTH_RELEASE_CONTRACT, host, ready: Object.values(providers).every(p => p.ready), providers };
}

if (import.meta.url === 'file:///' + resolve(process.argv[1]).replace(/\\/g, '/')) {
  const arg = n => { const i = process.argv.indexOf(n); return i > 0 ? process.argv[i + 1] : null; };
  const file = arg('--secrets');
  if (!file) throw new Error('--secrets <json> is required (the operator-held secret source)');
  if (/ghost-island-production/i.test(resolve(file)) && !process.argv.includes('--read-production-secret')) throw new Error('PRODUCTION_SECRET_SOURCE_REQUIRES_EXPLICIT_FLAG');
  const result = evaluateOAuthRelease(JSON.parse(readFileSync(file, 'utf8').replace(/^\uFEFF/, '')), arg('--host') ?? 'play.g8land.com');
  const text = JSON.stringify(result, null, 2) + '\n';
  if (arg('--write')) writeFileSync(arg('--write'), text);
  for (const [name, p] of Object.entries(result.providers))
    console.log(`${name.toUpperCase()}_OAUTH_RELEASE_READY=${p.ready ? 'YES' : 'NO'} callback=${p.runtimeCallback} binding=${p.binding ?? 'NONE'} ${p.failures.join(',')}`);
  console.log(`OAUTH_RELEASE_READY=${result.ready ? 'YES' : 'NO'} evidenceSha256=${sha(text)}`);
  if (!result.ready) process.exitCode = 1;
}

