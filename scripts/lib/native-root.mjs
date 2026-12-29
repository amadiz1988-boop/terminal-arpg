// Where the source-contract tests find Native, and how a test says that this machine lacks a private asset.
const ENV = ['G108_NATIVE_ROOT', 'GHOST_ISLAND_NATIVE_ROOT', 'NATIVE_REPO']; // ci.yml exports all of them, same snapshot
export const nativeRoot = (argv = process.argv, env = process.env) => {
  const at = argv.indexOf('--native-root');
  return (at > 0 && argv[at + 1]) || ENV.map(key => env[key]).find(Boolean) || '';
};
export const missingText = (what, how) => `SKIP 缺素材：${what}（${how}）`;
export const NATIVE_HOW = '設 G108_NATIVE_ROOT 或加 --native-root 指到 ghost-island-rathena';
// Only outside CI: CI provides everything it runs, so there a missing asset stays a failure.
export function skipMissing(what, how) {
  if (process.env.CI) throw new Error(`MISSING_ASSET ${what} (${how})`);
  console.log(missingText(what, how));
  process.exit(0);
}
