import { createHash, randomUUID } from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { readFile, writeFile, rm } from 'node:fs/promises';
import path from 'node:path';
import { productionWriteGate } from './sql-fixture.mjs';

const exec = promisify(execFile);
export const PRODUCTION_ROOT = 'C:/Users/Administrator/ghost-island-production/ro-stack';
const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');
const taiwanTime = () => new Date().toLocaleString('sv-SE', { timeZone: 'Asia/Taipei' }) + ' +08:00';

// A failed publication never grants admission. A rejected fast-forward is retried once.
/** @param {string} entry @param {{repoRoot?: string, runRoot?: string, git?: Function}} options */
export async function publishProductionWrite(entry, { repoRoot, runRoot, git } = {}) {
  const call = git ?? (async (args, options = {}) => {
    const { stdout } = await exec('git', args, {
      cwd: repoRoot, windowsHide: true, timeout: 30_000, maxBuffer: 8_388_608, ...options,
    });
    return options.encoding === 'buffer' ? stdout : stdout.trim();
  });
  const file = path.join(runRoot, `CONTROL_LOG_PRODWRITE_${Date.now()}_${randomUUID().slice(0, 8)}.md`);
  await writeFile(file, entry + '\n', { mode: 0o600 });
  const index = path.join(runRoot, `control-log-${randomUUID()}.index`);
  const blobFile = `${index}.md`, messageFile = `${index}.message`;
  const env = { ...process.env, GIT_INDEX_FILE: index };
  try {
    for (let attempt = 0; attempt < 2; attempt++) {
      await call(['fetch', 'origin', 'control-log']);
      const parent = await call(['rev-parse', 'origin/control-log']);
      const old = await call(['show', `${parent}:docs/control/CONTROL_LOG.md`], { encoding: 'buffer' });
      await writeFile(blobFile, Buffer.concat([Buffer.from(entry + '\n\n'), Buffer.from(old)]));
      const blob = await call(['hash-object', '-w', blobFile]);
      await call(['read-tree', parent], { env });
      await call(['update-index', '--add', '--cacheinfo', `100644,${blob},docs/control/CONTROL_LOG.md`], { env });
      const tree = await call(['write-tree'], { env });
      await writeFile(messageFile, 'G8L-184: 測試帳號逐筆寫入前紀錄\n');
      const sha = await call(['commit-tree', tree, '-p', parent, '-F', messageFile], { env });
      const changed = await call(['diff-tree', '--no-commit-id', '--name-only', '-r', sha]);
      if (changed !== 'docs/control/CONTROL_LOG.md') throw new Error('CONTROL_LOG_FILESET_REJECTED');
      try { await call(['push', 'origin', `${sha}:refs/heads/control-log`]); }
      catch (error) { if (attempt === 0 && /rejected|fetch first|non-fast-forward/i.test(error.stderr ?? '')) continue; throw error; }
      const remote = await call(['ls-remote', 'origin', 'refs/heads/control-log']);
      // Other publishers may advance the ref; prove our commit remains its ancestor.
      if (remote.split(/\s/)[0] !== sha) {
        await call(['fetch', 'origin', 'control-log']);
        await call(['merge-base', '--is-ancestor', sha, 'origin/control-log']);
      }
      await writeFile(file, entry + `\n\n日誌 SHA = ${sha}\n推送結果 = SUCCESS；遠端採用已核對\nLinear 由 Grok Bot 在推送後同文貼上\n`);
      return { sha, file, result: 'SUCCESS' };
    }
    throw new Error('CONTROL_LOG_PUSH_REJECTED');
  } finally {
    await Promise.all([index, `${index}.lock`, blobFile, messageFile].map(file => rm(file, { force: true })));
  }
}

// Verify deployed bytes and pinned Native source. This admits offline DB setup only;
// it does not admit GM, PA attachment, player mutations, mail or broadcasts.
/** @param {{repoRoot?: string, runRoot?: string, productionRoot?: string, nativeRoot?: string,
 * owner?: string, publish?: Function, sourceRead?: Function, gate?: Function}} options */
export function productionSafety({ repoRoot, runRoot, productionRoot = PRODUCTION_ROOT,
  nativeRoot = 'C:/Users/Administrator/source/ghost-island-rathena', owner = 'G8L-184',
  publish = publishProductionWrite, sourceRead, gate = productionWriteGate } = {}) {
  let writes = 0;
  const logs = [];
  const native = sourceRead ?? (async (sha, file) => (await exec('git', ['show', `${sha}:${file}`], {
    cwd: nativeRoot, windowsHide: true, timeout: 5000, maxBuffer: 4_194_304,
  })).stdout);
  async function verifyProductionIsolation() {
    const { state } = await gate(productionRoot);
    const sha = state.current_native_git_sha;
    if (!/^[a-f0-9]{40}$/.test(sha ?? '')) throw new Error('DEPLOYED_NATIVE_SHA_UNCONFIRMED');
    const binary = await readFile(path.join(productionRoot, '.local/ro-stack/rathena/map-server.exe'));
    if (sha256(binary) !== String(state.current_native_binary_sha256).toLowerCase())
      throw new Error('DEPLOYED_NATIVE_HASH_MISMATCH');
    const economy = await native(sha, 'src/map/test_fixture_economy.hpp');
    const life = await native(sha, 'src/map/persistent_agent_state.cpp');
    if (!economy.includes('web_account_flags') || !economy.includes("value[0] == '0'") ||
        !life.includes('TEST_FIXTURE_EXCLUDED') || !life.includes('is_test'))
      throw new Error('DEPLOYED_TEST_ISOLATION_UNPROVEN');
    for (const file of ['trade.cpp', 'vending.cpp', 'buyingstore.cpp', 'mail.cpp', 'storage.cpp', 'npc.cpp', 'pc.cpp']) {
      if (!(await native(sha, `src/map/${file}`)).includes('test_fixture_economy_admitted'))
        throw new Error(`DEPLOYED_ECONOMY_GUARD_MISSING:${file}`);
    }
    const dashboard = await readFile(path.join(productionRoot, 'ops/ro-stack/dashboard.mjs'), 'utf8');
    if (!/COALESCE\(f\.is_test,0\)=0/.test(dashboard)) throw new Error('DEPLOYED_RANKING_ISOLATION_UNPROVEN');
    return true;
  }
  return {
    verifyProductionIsolation,
    async beforeProductionWrite({ statement, target, identity }) {
      await gate(productionRoot);
      const productSha = (await exec('git', ['rev-parse', 'HEAD'], { cwd: repoRoot, windowsHide: true })).stdout.trim();
      const entry = `## ${taiwanTime()} G8L-184 PRODWRITE START\n` +
        'model=gpt-6.1-sol effort=ultra service_tier=default，依任務實際命令列。\n' +
        `分支：test/G8L-184-test-tooling-v1；產品 SHA=${productSha}；產品推送狀態另見 PROGRESS。\n` +
        `租用 owner=${owner}；目標=${target}；測試身分=${JSON.stringify(identity ?? {})}。\n` +
        `SQL（參數值省略）=${statement}。\n` +
        '限制：僅離線測試帳號／角色準備，is_test=1；無 GM、廣播、PA attach、部署或重啟。\n' +
        '檢查：隔離 source/hash 已驗；finalize/lease 通過取樣，推送後再檢查；寫入尚未執行。\n' +
        '測試與讀回：本筆結果保存 accounts 結果；finally reset；下一步僅執行本筆或跳過。\n' +
        '待決策：動態 Native fixture identity 仍未准入；Linear 由 Grok Bot 在推送後同文貼上。';
      logs.push(await publish(entry, { repoRoot, runRoot }));
    },
    onWrite() { writes++; },
    result() { return { productionWrites: writes, controlLogs: [...logs], authority: 'OFFLINE_DB_SETUP_ONLY' }; },
  };
}
