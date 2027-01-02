import {rewardFor, rewardTable, walkInterval} from './lib/equipment-collection-rewards.mjs';

function check(ok, label) {
  if (!ok) throw new Error(label);
}

const ids = Array.from({length: 553}, (_, i) => i + 1);
const at = count => rewardFor(552, ids.slice(0, count));
const rows = rewardTable(552);
check(rows.every(row => !Object.hasOwn(row, 'capacity')), 'no weight bonus at any stage');
for (const [i, stage] of rows.entries()) {
  check(at(stage.required).percent === stage.percent, 'threshold ' + stage.percent);
  if (i) check(at(stage.required - 1).percent === rows[i - 1].percent, 'below ' + stage.percent);
}
check(at(0).powerBp === 0 && at(28).powerBp === 50, 'zero and fractional percent');
check(at(332).powerBp === 600 && at(332).poolBp === 800, '60 percent');
check(at(497).powerBp === 1000 && at(497).poolBp === 1400, '90 percent');
check(rewardFor(552, [...ids.slice(0, 524), 1]).percent === 90, 'same ID across characters');
check(at(525).stats === 1 && at(525).walkPercent === 6, '95 percent');
check(at(552).stats === 2 && at(552).walkPercent === 10, '100 percent');
check(at(553).percent === 100 && at(553).powerBp === 1000, 'fixed thresholds and cumulative cap');
check(rewardFor(532, ids.slice(0, 505)).percent === 90, 'round up under another catalog size');
check(rewardFor(532, ids.slice(0, 506)).percent === 95, 'no hard-coded threshold');
for (const [base, ...expected] of [[112, 109, 106, 102], [84, 82, 79, 76], [70, 68, 66, 64], [37, 37, 37, 37]]) {
  for (const [i, count] of [497, 525, 552].entries()) {
    check(walkInterval(base, at(count).walkPercent, 37) === expected[i], 'walk ' + base + ' at ' + count);
  }
}
console.log('G8L-300 reward simulation PASS');
