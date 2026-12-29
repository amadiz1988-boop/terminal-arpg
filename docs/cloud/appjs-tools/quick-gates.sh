# 用法：bash quick-gates.sh <worktree> → 每包 commit 前的秒級閘門（一行一閘：rc 指令 末行）
cd "$1" || exit 2
export NODE_OPTIONS=--max-old-space-size=1024
run() { out=$("$@" 2>&1); rc=$?; echo "rc=$rc $* :: $(echo "$out" | grep -v '^WARN' | tail -1 | cut -c1-160)"; }
run node scripts/check-structure-budget.mjs
run node scripts/generate-dashboard-static-files.mjs --check
run node scripts/sync-classic-script-globals.mjs --check
run node scripts/check-dashboard-syntax.mjs
run node scripts/check-flow-registry.mjs
run node scripts/check-no-state-polling.mjs
run node scripts/build-ro-job-table.mjs --check
run node --test scripts/test-g211-player-page-source.mjs
run npm run lint
run npx vitest run --project unit tests/ops/classic-script-globals.test.ts tests/ops/job-id-table.test.ts tests/ops/dashboard-file-inventory.test.ts tests/ops/dashboard-static-catalog.test.ts
