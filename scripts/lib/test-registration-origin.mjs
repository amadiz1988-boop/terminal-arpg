// G8L-211: registration no longer marks is_test from a jobtest_/gate2_ name prefix. Scripts
// that register brand-new accounts through /api/account may only target an isolated stack
// (loopback, not the canonical dashboard port); on the canonical runtime new test accounts
// come from the test-identity tool (testtool design v3 §2.2), never from public registration.
const CANONICAL_DASHBOARD_PORTS = new Set(['8788']);
const LOOPBACK = new Set(['127.0.0.1', 'localhost', '[::1]']);

export function assertIsolatedRegistrationOrigin(origin) {
  let url = null;
  try { url = new URL(String(origin ?? '')); } catch { /* refused below */ }
  const port = url?.port || (url?.protocol === 'https:' ? '443' : '80');
  if (!url || !['http:', 'https:'].includes(url.protocol) || !LOOPBACK.has(url.hostname) ||
      CANONICAL_DASHBOARD_PORTS.has(port))
    throw new Error(`拒絕在 ${String(origin)} 註冊新測試帳號：公開註冊不再標 is_test，` +
      '新測試帳號只能在隔離環境（本機、非 8788）註冊，正式環境要等測試工具 /api/admin/test-identity。');
  return url.origin;
}
