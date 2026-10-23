// G8L-211 PR271: Cloudflare Access JWT verification and the key cache behind it.
// Expected behaviour comes from Cloudflare Access "Validate JWTs" (certs at
// https://<team>.cloudflareaccess.com/cdn-cgi/access/certs, check aud and iss),
// RFC 7519 §4.1.4/4.1.5 (exp, nbf) and the fail-closed deploy rule: missing or
// malformed settings, or keys that cannot be fetched, never let a token through.
import { describe, expect, it } from 'vitest';
import { generateKeyPairSync, sign } from 'node:crypto';
import { cloudflareAccessConfig, createAccessJwtVerifier, createAccessKeyCache, createAdminAuth,
  createCloudflareAccessVerifier, ACCESS_EDGE, LOCAL_ADMIN_TOKEN } from '../../ops/ro-stack/admin-access-auth.mjs';

const TEAM = 'unit-team.cloudflareaccess.com';
const AUD = 'c'.repeat(64);
const signer = generateKeyPairSync('rsa', { modulusLength: 2048 });
const jwkFor = (kid: string, extra: Record<string, unknown> = {}) =>
  ({ ...signer.publicKey.export({ format: 'jwk' }), kid, alg: 'RS256', use: 'sig', ...extra });
const b64 = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url');
function jwt(claims: Record<string, unknown>, kid = 'k1') {
  const head = `${b64({ alg: 'RS256', kid })}.${b64(claims)}`;
  return `${head}.${Buffer.from(sign('RSA-SHA256', Buffer.from(head), signer.privateKey)).toString('base64url')}`;
}

function fakeFetch(bodies: unknown[]) {
  const calls: Array<{ url: string; options: RequestInit | undefined }> = [];
  const fetchImpl = (async (url: RequestInfo | URL, options?: RequestInit) => {
    calls.push({ url: url instanceof Request ? url.url : url.toString(), options });
    const next = bodies.length > 1 ? bodies.shift() : bodies[0];
    if (next instanceof Error) throw next;
    if (typeof next === 'number') return new Response(JSON.stringify({ keys: [jwkFor('k1')] }), { status: next });
    return new Response(typeof next === 'string' ? next : JSON.stringify(next), { status: 200 });
  }) as typeof fetch;
  return { fetchImpl, calls };
}
const reasonOf = (result: object) => (result as { reason?: string }).reason;
const clockAt = (start = 1_000_000) => { const c = { t: start, now: () => c.t }; return c; };

describe('cloudflareAccessConfig: deploy settings fail closed', () => {
  it('accepts a team domain and AUD tag and derives issuer and certs URL', () => {
    const config = cloudflareAccessConfig({ RO_CF_ACCESS_TEAM_DOMAIN: ` https://${TEAM.toUpperCase()}/ `,
      RO_CF_ACCESS_AUD: ` ${AUD.toUpperCase()} , ${'d'.repeat(64)}` } as unknown as NodeJS.ProcessEnv);
    expect(config).toEqual({ enabled: true, issuer: `https://${TEAM}`,
      certsUrl: `https://${TEAM}/cdn-cgi/access/certs`, audiences: [AUD, 'd'.repeat(64)] });
  });
  it.each([
    [{}, 'team_domain_missing_or_invalid'],
    [{ RO_CF_ACCESS_TEAM_DOMAIN: 'evil.example.com', RO_CF_ACCESS_AUD: AUD }, 'team_domain_missing_or_invalid'],
    [{ RO_CF_ACCESS_TEAM_DOMAIN: `x.${TEAM}.evil.com`, RO_CF_ACCESS_AUD: AUD }, 'team_domain_missing_or_invalid'],
    [{ RO_CF_ACCESS_TEAM_DOMAIN: `${TEAM}.evil.com`, RO_CF_ACCESS_AUD: AUD }, 'team_domain_missing_or_invalid'],
    [{ RO_CF_ACCESS_TEAM_DOMAIN: TEAM }, 'aud_missing_or_invalid'],
    [{ RO_CF_ACCESS_TEAM_DOMAIN: TEAM, RO_CF_ACCESS_AUD: 'short' }, 'aud_missing_or_invalid'],
    [{ RO_CF_ACCESS_TEAM_DOMAIN: TEAM, RO_CF_ACCESS_AUD: `${AUD},zz` }, 'aud_missing_or_invalid'],
    [{ RO_CF_ACCESS_TEAM_DOMAIN: TEAM, RO_CF_ACCESS_AUD: Array(5).fill(AUD).join(',') }, 'aud_missing_or_invalid'],
  ])('disabled for %j', (env, reason) => {
    expect(cloudflareAccessConfig(env as unknown as NodeJS.ProcessEnv)).toEqual({ enabled: false, reason });
    const verifier = createCloudflareAccessVerifier({ env: env as unknown as NodeJS.ProcessEnv });
    expect(verifier.enabled).toBe(false);
    expect(verifier.verify).toBe(null);
  });
  it('four audiences are still accepted', () => {
    expect(cloudflareAccessConfig({ RO_CF_ACCESS_TEAM_DOMAIN: TEAM, RO_CF_ACCESS_AUD: Array(4).fill(AUD).join(',') } as unknown as NodeJS.ProcessEnv).enabled)
      .toBe(true);
  });
});

describe('createAccessKeyCache: bounded, single-flight, fail closed', () => {
  it('fetches once with redirect refused and a timeout, then serves from memory', async () => {
    const { fetchImpl, calls } = fakeFetch([{ keys: [jwkFor('k1')] }]);
    const clock = clockAt();
    const cache = createAccessKeyCache({ certsUrl: 'https://t/certs', fetchImpl, clock: clock.now });
    expect(await cache.key('k1')).not.toBe(null);
    for (let i = 0; i < 5; i++) await cache.key('k1');
    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe('https://t/certs');
    expect(calls[0].options?.redirect).toBe('error');
    expect(calls[0].options?.signal).toBeInstanceOf(AbortSignal);
  });
  it('first fetch failing refuses every key; no refetch inside the minimum interval', async () => {
    const { fetchImpl, calls } = fakeFetch([new Error('down'), { keys: [jwkFor('k1')] }]);
    const clock = clockAt();
    const cache = createAccessKeyCache({ certsUrl: 'u', fetchImpl, clock: clock.now, minFetchIntervalMs: 60_000 });
    expect(await cache.key('k1')).toBe(null);
    clock.t += 59_999;
    expect(await cache.key('k1')).toBe(null);
    expect(calls).toHaveLength(1);
    clock.t += 1;
    expect(await cache.key('k1')).not.toBe(null);
    expect(calls).toHaveLength(2);
  });
  it('an unknown kid refetches at most once per interval (garbage kids cannot flood the IdP)', async () => {
    const { fetchImpl, calls } = fakeFetch([{ keys: [jwkFor('k1')] }]);
    const clock = clockAt();
    const cache = createAccessKeyCache({ certsUrl: 'u', fetchImpl, clock: clock.now, minFetchIntervalMs: 60_000 });
    await cache.key('k1');
    for (let i = 0; i < 20; i++) expect(await cache.key(`nope-${i}`)).toBe(null);
    expect(calls).toHaveLength(1);
    clock.t += 60_000;
    expect(await cache.key('nope')).toBe(null);
    expect(calls).toHaveLength(2);
  });
  it('concurrent misses share one fetch', async () => {
    const { fetchImpl, calls } = fakeFetch([{ keys: [jwkFor('k1')] }]);
    const cache = createAccessKeyCache({ certsUrl: 'u', fetchImpl, clock: clockAt().now });
    const keys = await Promise.all([cache.key('k1'), cache.key('k1'), cache.key('k1')]);
    expect(keys.every(Boolean)).toBe(true);
    expect(calls).toHaveLength(1);
  });
  it('an old cache refreshes in the background: the known kid does not wait', async () => {
    let release: () => void = () => {};
    const gate = new Promise<void>(done => { release = done; });
    let n = 0;
    const fetchImpl = async () => {
      n++;
      if (n > 1) await gate;
      return new Response(JSON.stringify({ keys: [jwkFor('k1')] }), { status: 200 });
    };
    const clock = clockAt();
    const cache = createAccessKeyCache({ certsUrl: 'u', fetchImpl, clock: clock.now, refreshAfterMs: 3_600_000 });
    await cache.key('k1');
    clock.t += 3_600_000;
    expect(await cache.key('k1')).not.toBe(null);
    expect(n).toBe(2);
    release();
  });
  it('a failed refresh keeps the last keys until maxStale, then refuses', async () => {
    const { fetchImpl } = fakeFetch([{ keys: [jwkFor('k1')] }, new Error('down')]);
    const clock = clockAt();
    const cache = createAccessKeyCache({ certsUrl: 'u', fetchImpl, clock: clock.now,
      refreshAfterMs: 1_000, minFetchIntervalMs: 1_000, maxStaleMs: 10_000 });
    await cache.key('k1');
    clock.t += 9_999;
    expect(await cache.key('k1')).not.toBe(null);
    clock.t += 1;
    expect(await cache.key('k1')).toBe(null);
  });
  it.each([
    ['HTTP error even with a key set in the body', 500],
    ['body over the size limit', JSON.stringify({ keys: [jwkFor('k1')], pad: 'x'.repeat(70_000) })],
    ['not JSON keys', { nope: [] }],
    ['no usable key', { keys: [jwkFor('k1', { kty: 'EC' }), jwkFor('k1', { alg: 'RS512' }), jwkFor('k1', { use: 'enc' }),
      jwkFor(''), jwkFor('x'.repeat(129)), { kty: 'RSA', kid: 'k1', e: 'AQAB' }] }],
  ])('%s: refused', async (_name, body) => {
    const { fetchImpl } = fakeFetch([body]);
    const cache = createAccessKeyCache({ certsUrl: 'u', fetchImpl, clock: clockAt().now });
    expect(await cache.key('k1')).toBe(null);
    expect(cache.stats().failures).toBe(1);
  });
  it('keeps at most maxKeys keys', async () => {
    const { fetchImpl } = fakeFetch([{ keys: [jwkFor('a'), jwkFor('b'), jwkFor('c')] }]);
    const cache = createAccessKeyCache({ certsUrl: 'u', fetchImpl, clock: clockAt().now, maxKeys: 2 });
    expect(await cache.key('a')).not.toBe(null);
    expect(await cache.key('b')).not.toBe(null);
    expect(cache.stats()).toMatchObject({ keys: 2, rejectedKeys: 1 });
  });
});

describe('createAccessJwtVerifier', () => {
  const setup = () => {
    const { fetchImpl, calls } = fakeFetch([{ keys: [jwkFor('k1')] }]);
    const clock = clockAt(1_700_000_000_000);
    const keys = createAccessKeyCache({ certsUrl: 'u', fetchImpl, clock: clock.now });
    const verify = createAccessJwtVerifier({ issuer: `https://${TEAM}`, audiences: [AUD], keys, clock: clock.now });
    const now = clock.t / 1000;
    return { verify, calls, now, good: { iss: `https://${TEAM}`, aud: AUD, exp: now + 60 } };
  };
  it('a correctly signed token for this team and AUD passes; aud may be a string or a list', async () => {
    const { verify, good } = setup();
    expect((await verify(jwt(good))).ok).toBe(true);
    expect((await verify(jwt({ ...good, aud: ['other', AUD] }))).ok).toBe(true);
  });
  it.each([
    ['not a string', 42, 'malformed'],
    ['too long', 'a'.repeat(8_193), 'malformed'],
    ['well-formed but over 8 KB', jwt({ iss: `https://${TEAM}`, aud: AUD, exp: 2e9, pad: 'p'.repeat(8_200) }), 'malformed'],
    ['two parts', 'a.b', 'malformed'],
    ['non base64url part', 'a.b.c=', 'malformed'],
    ['header not JSON', `${Buffer.from('x').toString('base64url')}.${b64({})}.sig`, 'malformed'],
  ])('%s → %s, and no key fetch', async (_name, token, reason) => {
    const { verify, calls } = setup();
    expect(await verify(token as unknown as string)).toEqual({ ok: false, reason });
    expect(calls).toHaveLength(0);
  });
  it('claims are refused before any key fetch', async () => {
    const { verify, calls, good, now } = setup();
    expect(reasonOf(await verify(jwt({ ...good, iss: 'https://evil.cloudflareaccess.com' })))).toBe('issuer');
    expect(reasonOf(await verify(jwt({ ...good, aud: 'f'.repeat(64) })))).toBe('audience');
    expect(reasonOf(await verify(jwt({ ...good, aud: [7] })))).toBe('audience');
    expect(reasonOf(await verify(jwt({ ...good, exp: now })))).toBe('expired');
    expect(reasonOf(await verify(jwt({ ...good, exp: String(now + 60) })))).toBe('expired');
    expect(reasonOf(await verify(jwt({ ...good, nbf: now + 61 })))).toBe('not_yet_valid');
    expect(reasonOf(await verify(jwt({ ...good, iat: 'soon' })))).toBe('not_yet_valid');
    expect(calls).toHaveLength(0);
  });
  // iss and aud match exactly (RFC 7519 §2 StringOrURI: case-sensitive, no canonicalization).
  // Every Access application of one team shares the signing keys, so aud is what tells this
  // application apart (Cloudflare "Validate JWTs"); a prefix or a longer string is another one.
  it.each([
    ['iss with a trailing slash', 'issuer', { iss: `https://${TEAM}/` }],
    ['iss extending the team host', 'issuer', { iss: `https://${TEAM}.evil.example` }],
    ['aud extending the AUD tag', 'audience', { aud: [`${AUD}0`] }],
    ['aud a prefix of the AUD tag', 'audience', { aud: [AUD.slice(0, 63)] }],
  ])('%s → %s', async (_name, reason, patch) => {
    const { verify, good } = setup();
    expect(reasonOf(await verify(jwt({ ...good, ...patch })))).toBe(reason);
  });
  it('nbf/iat within the 60 s leeway are accepted', async () => {
    const { verify, good, now } = setup();
    expect((await verify(jwt({ ...good, nbf: now + 60, iat: now + 60 }))).ok).toBe(true);
  });
  it('compact serialization only: extra parts, padding or a missing kid are refused (RFC 7515 §2, §7.1)', async () => {
    const { verify, good } = setup();
    const token = jwt(good);
    expect(reasonOf(await verify(`${token}.extra`))).toBe('malformed');
    expect(reasonOf(await verify(`${token}=`))).toBe('malformed');
    const head = `${b64({ alg: 'RS256' })}.${b64(good)}`;
    const noKid = `${head}.${Buffer.from(sign('RSA-SHA256', Buffer.from(head), signer.privateKey)).toString('base64url')}`;
    expect(reasonOf(await verify(noKid))).toBe('algorithm');
  });
  it('an unknown kid or a tampered payload is refused', async () => {
    const { verify, good } = setup();
    expect(reasonOf(await verify(jwt(good, 'k2')))).toBe('unknown_key');
    const [h, , s] = jwt(good).split('.');
    expect(reasonOf(await verify(`${h}.${b64({ ...good, email: 'x' })}.${s}`))).toBe('signature');
    expect(reasonOf(await verify(`${h}.${b64(good)}.${'A'.repeat(10)}`))).toBe('signature');
  });
});

describe('createAdminAuth: one answer per request', () => {
  it('local actor is asked once per request and every gate reads that answer', () => {
    let asked = 0;
    const auth = createAdminAuth({ localActor: () => (asked++, 'operator') });
    const request = { headers: {} };
    expect(auth.identity(request)).toEqual({ actorAdminId: 'operator', authMethod: LOCAL_ADMIN_TOKEN });
    expect(auth.identity(request)).toBe(auth.identity(request));
    expect(asked).toBe(1);
    expect(auth.identity({ headers: {} })?.actorAdminId).toBe('operator');
    expect(asked).toBe(2);
    expect(auth.identity(null)).toBe(null);
  });
  it('a request carrying the Access assertion is decided by the verifier, never by the local branch', async () => {
    const auth = createAdminAuth({ verify: async (t: string) => ({ ok: t === 'good' }), localActor: () => 'operator' });
    const good = { headers: { 'cf-access-jwt-assertion': 'good' } };
    const bad = { headers: { 'cf-access-jwt-assertion': 'bad' } };
    expect(await auth.resolve(good, 'good')).toEqual({ actorAdminId: ACCESS_EDGE, authMethod: ACCESS_EDGE });
    expect(auth.identity(good)?.authMethod).toBe(ACCESS_EDGE);
    expect(await auth.resolve(bad, 'bad')).toBe(null);
    expect(auth.identity(bad)).toBe(null);
  });
  it('without a verifier (Access settings missing) the assertion is refused', async () => {
    const auth = createAdminAuth({ verify: null, localActor: () => null });
    const request = { headers: { 'cf-access-jwt-assertion': 'anything' } };
    expect(await auth.resolve(request, 'anything')).toBe(null);
    expect(auth.identity(request)).toBe(null);
  });
});
