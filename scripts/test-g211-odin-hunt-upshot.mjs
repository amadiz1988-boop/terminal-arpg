// G8L-211 狩獵沉浸：仰角環繞（N8）規則表（scripts/lib/odin-hunt-upshot-rules.mjs）跑真程式；變異在 test-g211-odin-hunt-upshot-mutations.mjs。
// 純邏輯、假時鐘：沒有瀏覽器、沒有牆鐘。
import test from 'node:test';
import * as director from '../ops/ro-stack/dashboard/odin-hunt-director.mjs';
import { UPSHOT_RULES } from './lib/odin-hunt-upshot-rules.mjs';

for (const [name, rule] of UPSHOT_RULES) void test(name, { timeout: 300000 }, () => rule(director));
