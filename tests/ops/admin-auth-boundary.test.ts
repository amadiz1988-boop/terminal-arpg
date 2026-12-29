// G8L-211 PR271: admin authority over HTTP. Boots dashboard.mjs on a random loopback
// port with the DB module replaced by an in-memory fake (as
// scripts/test-farm-map-availability-route.mjs does) and the Cloudflare Access certs URL
// answered from a key generated here; every other fetch goes to the real implementation.
// Expected values come from the boundary rule, not from the code: Host grants nothing;
// admin is either a direct loopback socket with RO_LOCAL_ADMIN_TOKEN, or a Cloudflare
// Access JWT whose RS256 signature, iss, aud and exp verify (Cloudflare Access
// "Validate JWTs": Cf-Access-Jwt-Assertion, <team>/cdn-cgi/access/certs).
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { spawn, type ChildProcess } from 'node:child_process';
import { generateKeyPairSync, sign, type KeyObject } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { request as httpRequest } from 'node:http';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const TEAM = 'g211-boundary-test.cloudflareaccess.com';
const ISSUER = `https://${TEAM}`;
const AUD = 'a'.repeat(64);
const TOKEN = 'admin-boundary-local-token';
const KID = 'boundary-test-key';
const signer = generateKeyPairSync('rsa', { modulusLength: 2048 });
const stranger = generateKeyPairSync('rsa', { modulusLength: 2048 });
const jwk = { ...signer.publicKey.export({ format: 'jwk' }), kid: KID, alg: 'RS256', use: 'sig' };

const b64 = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url');
function jwt(claims: Record<string, unknown>, key: KeyObject = signer.privateKey, alg = 'RS256') {
  const head = `${b64({ alg, kid: KID, typ: 'JWT' })}.${b64(claims)}`;
  return `${head}.${Buffer.from(sign('RSA-SHA256', Buffer.from(head), key)).toString('base64url')}`;
}
const now = () => Math.floor(Date.now() / 1000);
const goodClaims = () => ({ iss: ISSUER, aud: [AUD], exp: now() + 600, iat: now(), email: 'ops@example.invalid' });

type Booted = { child: ChildProcess; port: number; output: () => string; seen: (pattern: RegExp) => Promise<void> };
let main: Booted;
let port = 0;
const workDirs: string[] = [];
const createdFiles: string[] = [];

// holdCerts: the certs answer waits until the test writes a line to the child's stdin, and
// the child prints TEST_CERTS_FETCH when the fetch starts, so a test can make the network
// slower than the request without any clock.
async function boot({ holdCerts = false } = {}): Promise<Booted> {
  const work = mkdtempSync(join(tmpdir(), 'admin-boundary-'));
  workDirs.push(work);
  const fakeDb = join(work, 'fake-dashboard-db.mjs');
  const hooks = join(work, 'hooks.mjs');
  writeFileSync(fakeDb, `
export function formatMysqlResult() { return ''; }
export function isRetryableDatabaseError() { return false; }
export async function ensureDashboardSchema() {}
export function createDashboardDatabase() {
  const pool = new Proxy({}, { get: () => async () => [[], []] });
  return { pool, close: async () => {}, config: Object.freeze({ poolSize: 1 }), async queryText() { return ''; } };
}
`);
  writeFileSync(hooks, `
import { registerHooks } from 'node:module';
const fake = ${JSON.stringify(pathToFileURL(fakeDb).href)};
registerHooks({ resolve(specifier, context, next) {
  if (specifier === './dashboard-db.mjs' && context.parentURL?.endsWith('/dashboard.mjs'))
    return { url: fake, shortCircuit: true };
  return next(specifier, context);
} });
const certs = ${JSON.stringify(`${ISSUER}/cdn-cgi/access/certs`)};
const realFetch = globalThis.fetch;
let release = () => {};
const released = new Promise(done => { release = done; });
if (${holdCerts}) process.stdin.once('data', () => release()); else release();
globalThis.fetch = (url, options) => String(url) === certs
  ? (process.stdout.write('TEST_CERTS_FETCH\\n'), released.then(() => new Response(${JSON.stringify(JSON.stringify({ keys: [jwk] }))},
    { status: 200, headers: { 'content-type': 'application/json' } })))
  : realFetch(url, options);
`);
  // dashboard.mjs reads private runtime files under .local/ro-stack at startup; supply
  // inert stand-ins only where missing and remove them afterwards.
  for (const [parts, content] of [[['secrets.json'], JSON.stringify({ databasePassword: 'fake' })],
    [['openkore', 'tables', 'portals.txt'], '']] as Array<[string[], string]>) {
    const path = join(root, '.local', 'ro-stack', ...parts);
    if (existsSync(path)) continue;
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, content);
    createdFiles.push(path);
  }
  const free = await new Promise<number>(done => {
    const server = createServer().listen(0, '127.0.0.1', () => {
      const found = (server.address() as { port: number }).port; server.close(() => done(found));
    });
  });
  const child = spawn(process.execPath, ['--max-old-space-size=1024', '--import', pathToFileURL(hooks).href,
    join(root, 'ops', 'ro-stack', 'dashboard.mjs')], {
    cwd: root,
    env: { ...process.env, RO_DASHBOARD_PORT: String(free), RO_DASHBOARD_HOST: '127.0.0.1',
      RO_RUNTIME_MODE: 'isolated-test', RO_INSTANCE_ROOT: join(work, 'instances'), RO_DB_NAME: 'test_admin_boundary',
      RO_DB_PASSWORD: 'fake', RO_ADMIN_HOSTS: 'admin.g8land.com',
      RO_LOCAL_ADMIN_TOKEN: TOKEN, RO_LOCAL_ADMIN_ACTOR_ID: 'boundary-operator',
      RO_CF_ACCESS_TEAM_DOMAIN: TEAM, RO_CF_ACCESS_AUD: AUD },
    stdio: [holdCerts ? 'pipe' : 'ignore', 'pipe', 'pipe'],
  });
  let output = '';
  const waiting: Array<[RegExp, () => void]> = [];
  const onData = (chunk: Buffer) => {
    output += chunk;
    const due = waiting.filter(([pattern]) => pattern.test(output));
    for (const entry of due) { waiting.splice(waiting.indexOf(entry), 1); entry[1](); }
  };
  child.stdout!.on('data', onData); child.stderr!.on('data', onData);
  const seen = (pattern: RegExp) => new Promise<void>((done, fail) => {
    if (pattern.test(output)) return done();
    waiting.push([pattern, done]);
    child.once('exit', code => fail(new Error(`dashboard exited ${code}:\n${output.slice(-2000)}`)));
  });
  await seen(/listening on/);
  return { child, port: free, output: () => output, seen };
}

beforeAll(async () => {
  main = await boot();
  port = main.port;
}, 60_000);

afterAll(() => {
  main?.child.kill();
  for (const path of createdFiles) rmSync(path, { force: true });
  for (const work of workDirs) rmSync(work, { recursive: true, force: true });
});

const callAt = (at: number, method: string, path: string, headers: Record<string, string>) =>
  new Promise<{ status: number; body: string }>((done, fail) => {
    const req = httpRequest({ host: '127.0.0.1', port: at, method, path, setHost: false,
      headers: { ...headers, 'content-type': 'application/json' } }, res => {
      let body = ''; res.on('data', chunk => { body += chunk; });
      res.on('end', () => done({ status: res.statusCode ?? 0, body }));
    });
    req.on('error', fail);
    req.end(method === 'POST' ? '{}' : undefined);
  });
const call = (method: string, path: string, headers: Record<string, string>) => callAt(port, method, path, headers);

const ADMIN = 'admin.g8land.com';
const EDGE = { host: ADMIN, 'cf-ray': '8f0000000000test-TPE', 'cf-connecting-ip': '198.51.100.7' };
const local = (headers: Record<string, string> = {}) => ({ host: `127.0.0.1:${port}`, ...headers });
// Authorized outcome per route: 200 read, 405 = passed the gate and reached the method
// check, 'local' = only the local token passes (empty body → 422 after the gate); every
// other identity is refused there (the local admin CLI login takes only the token).
// The two aliases below reach dashboard/admin only on NTFS (production is Windows); elsewhere
// they name no file, so an authorized request gets 404 there.
const NTFS = process.platform === 'win32';
const ROUTES: Array<[string, string, number | 'local']> = [
  ['GET', '/api/admin/characters', 200],
  ['GET', '/api/admin/web-experience/health', 200],
  ['GET', '/api/admin/characters/150105/agent/fixture-navigation', 405],
  ['GET', '/admin/server-ops.html', 200],
  // WHATWG URL keeps '//admin' while path.join folds it to admin\ on every platform.
  ['GET', '/.//admin/server-ops.html', 200],
  ['GET', '/ADMIN/server-ops.html', NTFS ? 200 : 404],
  ['GET', '/admin::$INDEX_ALLOCATION/server-ops.html', 404],
  ['POST', '/api/admin/local-player-sessions', 'local'],
];
const refused = (status: number) => status === 403 || status === 404;
type Who = null | 'local' | 'edge';
const CASES: Array<[string, () => Record<string, string>, Who]> = [
  ['Host 偽造 admin.g8land.com，無 token', () => ({ host: ADMIN }), null],
  ['Host 偽造＋cf-ray／cf-connecting-ip（像 cloudflared 進來）', () => EDGE, null],
  ['Host 偽造＋x-forwarded-for', () => ({ host: ADMIN, 'x-forwarded-for': '127.0.0.1' }), null],
  ['直連＋正確 token，Host 寫 admin（token 才是依據，Host 不加不減）', () => ({ host: ADMIN, 'x-ro-local-admin-token': TOKEN }), 'local'],
  ['本機無 token', () => local(), null],
  ['本機正確 token', () => local({ 'x-ro-local-admin-token': TOKEN }), 'local'],
  ['本機正確 token＋cf-ray', () => local({ 'x-ro-local-admin-token': TOKEN, 'cf-ray': 'x' }), null],
  ['本機正確 token＋x-forwarded-for', () => local({ 'x-ro-local-admin-token': TOKEN, 'x-forwarded-for': '203.0.113.9' }), null],
  ['JWT 簽章是別把金鑰', () => ({ ...EDGE, 'cf-access-jwt-assertion': jwt(goodClaims(), stranger.privateKey) }), null],
  ['JWT aud 不符', () => ({ ...EDGE, 'cf-access-jwt-assertion': jwt({ ...goodClaims(), aud: ['b'.repeat(64)] }) }), null],
  ['JWT iss 不符', () => ({ ...EDGE, 'cf-access-jwt-assertion': jwt({ ...goodClaims(), iss: 'https://other.cloudflareaccess.com' }) }), null],
  ['JWT 過期', () => ({ ...EDGE, 'cf-access-jwt-assertion': jwt({ ...goodClaims(), exp: now() - 120 }) }), null],
  ['JWT 亂碼', () => ({ ...EDGE, 'cf-access-jwt-assertion': 'a.b.c' }), null],
  // RFC 8725 §3.1: only the expected algorithm is accepted, whatever the header claims.
  ['JWT 宣告 alg 非 RS256', () => ({ ...EDGE, 'cf-access-jwt-assertion': jwt(goodClaims(), signer.privateKey, 'HS256') }), null],
  ['JWT nbf 在未來', () => ({ ...EDGE, 'cf-access-jwt-assertion': jwt({ ...goodClaims(), nbf: now() + 600 }) }), null],
  ['JWT 正確（cloudflared 進來）', () => ({ ...EDGE, 'cf-access-jwt-assertion': jwt(goodClaims()) }), 'edge'],
  // Wrong-token rows last: each failure counts toward the local lockout (10 per 5 min).
  ['本機錯 token', () => local({ 'x-ro-local-admin-token': 'wrong-token' }), null],
];

describe('admin boundary: Host never grants; local token or verified Access JWT does', () => {
  for (const [name, headers, who] of CASES) {
    it(name, async () => {
      for (const [method, path, authorized] of ROUTES) {
        const { status, body } = await call(method, path, headers());
        const label = `${method} ${path} → ${status} ${body.slice(0, 60)}`;
        if (who === null || (authorized === 'local' && who !== 'local')) expect(refused(status), label).toBe(true);
        else if (authorized === 'local') expect(status, label).toBe(422);
        else expect(status, label).toBe(authorized);
      }
    });
  }

  // Test-fixture routes keep their stricter policy on top of the same identity: the local
  // token also needs a localhost Host, and M1 acceptance takes the local token only. With
  // fixtures switched off (no RO_TEST_FIXTURE_COMMANDS_ENABLED) a passed gate answers 503.
  it('fixture routes read the same identity: local token + localhost Host or verified JWT; M1 local only', async () => {
    const id = '00000000-0000-4000-8000-000000000000';
    const rows: Array<[string, Record<string, string>, number, number]> = [
      ['本機正確 token', local({ 'x-ro-local-admin-token': TOKEN }), 503, 503],
      ['直連＋正確 token，Host 寫 admin', { host: ADMIN, 'x-ro-local-admin-token': TOKEN }, 403, 403],
      ['JWT 正確', { ...EDGE, 'cf-access-jwt-assertion': jwt(goodClaims()) }, 503, 403],
      ['JWT 簽章是別把金鑰', { ...EDGE, 'cf-access-jwt-assertion': jwt(goodClaims(), stranger.privateKey) }, 403, 403],
      ['Host 偽造', { host: ADMIN }, 403, 403],
    ];
    for (const [name, headers, generic, m1] of rows) {
      expect((await call('GET', `/api/admin/test-fixture/command/${id}`, headers)).status, `${name} GENERIC`).toBe(generic);
      expect((await call('GET', `/api/admin/test-fixture/m1-acceptance/${id}`, headers)).status, `${name} M1`).toBe(m1);
    }
  });

  it('an unauthenticated admin request is refused for its identity first, even when it is also cross-site', async () => {
    for (const headers of [{ host: ADMIN, origin: 'https://evil.example' }, local({ origin: 'https://evil.example' })]) {
      const { status, body } = await call('POST', '/api/admin/support-sessions', headers);
      expect([status, JSON.parse(body).error]).toEqual([403, 'admin_auth_required']);
    }
  });

  it('db-query-counts: direct loopback only, and the local token decides', async () => {
    const path = '/api/internal/db-query-counts';
    expect((await call('GET', path, local())).status).toBe(403);
    expect((await call('GET', path, local({ 'x-ro-local-admin-token': TOKEN }))).status).toBe(200);
    expect((await call('GET', path, { host: ADMIN, 'x-ro-local-admin-token': TOKEN })).status).toBe(200);
    expect((await call('GET', path, local({ 'x-ro-local-admin-token': TOKEN, 'cf-ray': 'x' }))).status).toBe(404);
    expect((await call('GET', path, { host: ADMIN })).status).toBe(403);
  });

  it('one wrong-token request counts one failure toward the local lockout', async () => {
    // 10 failures per 5 minutes lock the client. Only non-404 routes above checked the token;
    // topping up those failures to 9 keeps it open, the tenth locks the correct token out.
    const wrong = local({ 'x-ro-local-admin-token': 'wrong-again' });
    for (let i = ROUTES.filter(route => route[2] !== 404).length; i < 9; i++) expect((await call('GET', '/api/admin/characters', wrong)).status).toBe(403);
    expect((await call('GET', '/api/admin/characters', local({ 'x-ro-local-admin-token': TOKEN }))).status,
      'nine failures so far: still open').toBe(200);
    expect((await call('GET', '/api/admin/characters', wrong)).status).toBe(403);
    expect((await call('GET', '/api/admin/characters', local({ 'x-ro-local-admin-token': TOKEN }))).status,
      'ten failures: locked').toBe(429);
    expect((await call('GET', '/api/admin/characters', { host: ADMIN, 'x-ro-local-admin-token': TOKEN })).status,
      'a Host naming the admin surface does not skip the lockout').toBe(429);
  });
});

// Production fetches the certs over the network: the first Access request after a start (or
// after a key rotation) arrives before the keys do. The entry must wait for the verdict
// rather than let the gates read an identity that is not decided yet.
describe('first Access request after boot, certs still in flight', () => {
  let held: Booted;
  beforeAll(async () => { held = await boot({ holdCerts: true }); }, 60_000);
  afterAll(() => { held?.child.kill(); });

  it('waits for the keys and is admitted', async () => {
    expect(held.output()).not.toMatch(/TEST_CERTS_FETCH/);
    const fetching = held.seen(/TEST_CERTS_FETCH/);
    const answer = callAt(held.port, 'GET', '/api/admin/characters',
      { ...EDGE, 'cf-access-jwt-assertion': jwt(goodClaims()) });
    await fetching;
    held.child.stdin!.write('release\n');
    expect((await answer).status).toBe(200);
  });
});
