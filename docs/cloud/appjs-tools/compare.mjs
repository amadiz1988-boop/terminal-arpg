// 用法：node compare.mjs <list> <baseDir> <headDir> → 每支測試：rc 與「失敗內容指紋」（失敗案例名＋錯誤訊息首行，去掉路徑／耗時／行號）
import fs from 'node:fs'; import path from 'node:path';
const [list, baseDir, headDir] = process.argv.slice(2);
const key = f => f.replace(/[\\/]/g, '__');
const norm = s => s.replace(/[A-Za-z]:[\\/][^\s'")]*?[\\/](base-wt|pkg-wt|wt)[\\/]/g, '<wt>/').replace(/\\/g, '/')
  .replace(/\(\d+(\.\d+)?m?s\)/g, '').replace(/:\d+:\d+/g, '').replace(/\d+(\.\d+)?\s?ms\b/g, '<ms>').replace(/t0-mut-\w+|player-page-\w+|tmp[\w-]*\d+\w*/g, '<tmp>').trim();
function fp(dir, f) {
  const rcf = path.join(dir, key(f) + '.rc');
  if (!fs.existsSync(rcf)) return null;
  const rc = fs.readFileSync(rcf, 'utf8').split('\t')[0];
  const log = fs.readFileSync(path.join(dir, key(f) + '.log'), 'utf8');
  const fails = new Set();
  const lines = log.split(/\r?\n/);
  lines.forEach((l, i) => {
    const m = l.match(/^\s*✖ (.+)$/) || l.match(/^\s*(?:×|FAIL)\s+(.+)$/) || l.match(/^not ok \d+ - (.+)$/);
    if (m && !/failing tests:/.test(l)) fails.add('CASE ' + norm(m[1]));
    const e = l.match(/^\s*((?:AssertionError|TypeError|ReferenceError|SyntaxError|Error)\b.*)$/);
    if (e) fails.add('ERR ' + norm(e[1]).slice(0, 200));
  });
  return { rc, fails: [...fails].sort() };
}
const rows = [];
for (const f of fs.readFileSync(list, 'utf8').trim().split(/\r?\n/)) {
  const b = fp(baseDir, f), h = fp(headDir, f);
  if (!h) { rows.push(['NOT-RUN', f]); continue; }
  if (!b) { rows.push([h.rc === '0' ? 'NEW-GREEN' : 'NEW-RED', f, h.rc]); continue; }
  if (b.rc === '0' && h.rc === '0') { rows.push(['SAME-GREEN', f]); continue; }
  const onlyH = h.fails.filter(x => !b.fails.includes(x)), onlyB = b.fails.filter(x => !h.fails.includes(x));
  const kind = h.rc === '0' ? 'FIXED' : b.rc === '0' ? 'NEW-RED' : onlyH.length ? 'RED-DIFFERS' : 'SAME-RED';
  rows.push([kind, f, `base=${b.rc} head=${h.rc}`, onlyH.length ? 'head多:' + onlyH.join(' || ').slice(0, 600) : '', onlyB.length ? 'base多:' + onlyB.join(' || ').slice(0, 300) : '']);
}
for (const r of rows) console.log(r.join('\t'));
const c = {}; for (const r of rows) c[r[0]] = (c[r[0]] ?? 0) + 1;
console.error(JSON.stringify(c));
