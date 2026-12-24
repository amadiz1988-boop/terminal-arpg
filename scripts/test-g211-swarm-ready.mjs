// G8L-211 怪群開得起來：技能光不來回換畫布、開關不問顯示卡、換過繪圖環境不會全黑、掉到 1 fps 時降級照樣動（規則與出處：lib/swarm-ready-checks.mjs、技能光的新算法 lib/light-late-checks.mjs；故意改壞：test-g211-swarm-ready-mutations.mjs）。
import test from 'node:test';
import * as gfx from '../ops/ro-stack/dashboard/odin-gfx.mjs';
import * as swarm from '../ops/ro-stack/dashboard/odin-mob-swarm.mjs';
import { LATE } from './lib/light-late-checks.mjs';
import { CHECKS, loadContext } from './lib/swarm-ready-checks.mjs';

const context = await loadContext();

for (const [name, check] of Object.entries({ ...CHECKS, ...LATE })) test(name, { timeout: 120000 }, () => check({ gfx, swarm, context }));
