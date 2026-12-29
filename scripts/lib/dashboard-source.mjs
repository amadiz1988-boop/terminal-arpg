// G8L-211 dashboard.mjs 第三輪 S4：讀原始碼的測試看「路由條件＋本體」連在一起的文字。本體搬到 dashboard-read-routes.mjs 之後，
// 這裡把每個 `return await dashboardReadRoutes.<名稱>(...)` 換回那個函式的本體，測試的斷言不必放寬。
import { readFileSync } from 'node:fs';

const read = name => readFileSync(new URL('../../ops/ro-stack/' + name, import.meta.url), 'utf8').replaceAll('\r\n', '\n');

export function dashboardSourceWithReadRoutes(dashboard = read('dashboard.mjs'), routes = read('dashboard-read-routes.mjs')) {
  const used = new Set();
  const text = dashboard.replace(/^ {6}return await dashboardReadRoutes\.(\w+)\(([^)\n]*)\);\n/gm, (_line, name, args) => {
    const head = `async function ${name}(${args}) {\n`, at = routes.indexOf(head); // same argument names on both sides
    if (at < 0) throw new Error(`ANCHOR: dashboard-read-routes.mjs has no ${name}(${args})`);
    used.add(name);
    return routes.slice(at + head.length, routes.indexOf('\n}\n', at) + 1);
  });
  const all = [...routes.matchAll(/^async function (\w+)\(/gm)].map(m => m[1]);
  if (!all.length || all.some(name => !used.has(name))) throw new Error('ANCHOR: a moved route body has no caller: ' + all.filter(name => !used.has(name)));
  return text;
}
