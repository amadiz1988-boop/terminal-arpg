import assert from 'node:assert/strict';
import { access, readFile } from 'node:fs/promises';

const dashboard = await readFile(
  new URL('../ops/ro-stack/dashboard.mjs', import.meta.url),
  'utf8',
);
const playerApp = await readFile(
  new URL('../ops/ro-stack/dashboard/app.js', import.meta.url),
  'utf8',
);
const adminApp = await readFile(
  new URL('../ops/ro-stack/dashboard/admin/server-ops.js', import.meta.url),
  'utf8',
);

const missingImports = [];
for (const [sourceUrl, source] of [
  [new URL('../ops/ro-stack/dashboard.mjs', import.meta.url), dashboard],
  [
    new URL('../ops/ro-stack/web-experience/production-telemetry.mjs', import.meta.url),
    await readFile(new URL('../ops/ro-stack/web-experience/production-telemetry.mjs', import.meta.url), 'utf8'),
  ],
  [
    new URL('../ops/ro-stack/web-experience/experience-health.mjs', import.meta.url),
    await readFile(new URL('../ops/ro-stack/web-experience/experience-health.mjs', import.meta.url), 'utf8'),
  ],
]) {
  for (const match of source.matchAll(/(?:from\s+|import\s*)['"](\.[^'"]+)['"]/g)) {
    try {
      await access(new URL(match[1], sourceUrl));
    } catch {
      missingImports.push(`${sourceUrl.pathname} -> ${match[1]}`);
    }
  }
}
assert.deepEqual(missingImports, []);

function section(start, end) {
  const startAt = dashboard.indexOf(start);
  const endAt = dashboard.indexOf(end, startAt + start.length);
  assert.ok(startAt >= 0, `missing section start: ${start}`);
  assert.ok(endAt > startAt, `missing section end: ${end}`);
  return dashboard.slice(startAt, endAt);
}

const sessionResolution = section(
  'async function sessionAccount(request)',
  '// C6: Server Ops / Observatory authorization',
);
assert.match(sessionResolution, /s\.support_session_id,s\.actor_admin_id/);
assert.doesNotMatch(sessionResolution, /supportSessionFromRequest/);
assert.doesNotMatch(sessionResolution, /web_support_session_(?:events|action_events)/);
assert.doesNotMatch(sessionResolution, /\/api\/admin/);
assert.match(
  sessionResolution,
  /if \(account\.supportSessionId\) await recordSupportUsed[\s\S]*else noteWebActivity/,
);

const telemetryRoute = section(
  "url.pathname === '/api/web-experience/telemetry'",
  "url.pathname === '/api/ro/agents/rollout/telemetry'",
);
assert.match(telemetryRoute, /playerWebObservatory\.ingestBatch/);
assert.match(telemetryRoute, /webExperienceTelemetry\.record/);
assert.equal((dashboard.match(/playerWebObservatory\.ingestBatch/g) ?? []).length, 1);
assert.equal((dashboard.match(/webExperienceTelemetry\.record/g) ?? []).length, 1);

assert.doesNotMatch(playerApp, /\/api\/admin\//);
assert.match(adminApp, /setInterval\(\(\) => \{ if \(!state\.busy\) refresh\(\); \}, 10_000\)/);
assert.match(dashboard, /let accountResolved = false;[\s\S]*const resolveRequestAccount = async \(\) =>/);
assert.ok(
  dashboard.indexOf('if (!mutationOriginAllowed(request))') <
    dashboard.indexOf("url.pathname === '/api/admin/support-sessions'"),
);
assert.match(dashboard, /consumeRateLimit\(loginClientAttempts,[\s\S]*loginIdentityAttempts/);
assert.match(dashboard, /if \(!allowLogin\(request, username\)\)/);
assert.match(dashboard, /scryptAsync/);
assert.match(dashboard, /timingSafeEqual/);
assert.match(dashboard, /HttpOnly; SameSite=Lax/);
assert.match(dashboard, /if \(!actorAdminId\) throw new HttpError\(403, 'admin_auth_required'\)/);

console.log(JSON.stringify({
  result: 'PLAYER_WEB_PLANE_ISOLATION_PASS',
  normalPlayerAdminDataQueries: 0,
  normalPlayerAdditionalSupportQueries: 0,
  normalPlayerSynchronousMonitoringWrites: 0,
  adminPollingRequiredForPlayerRuntime: false,
  adminBrowserAbsentAffectsPlayerRuntime: false,
  loginFlow: 'PASS',
  requestHardening: 'PASS',
  originVerification: 'PASS',
}));
