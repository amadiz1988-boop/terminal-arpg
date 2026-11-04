// G8L-211 TT: load REAL functions out of a production source file (dashboard.mjs is a 14k-line module with side effects, so
// it cannot be imported). A slice is evaluated in a fresh node:vm context with the dependencies the caller names; anything the
// slice touches that the caller did not name is a ReferenceError, not a silent default. Anchors that moved are `ANCHOR:` failures.
// Exception: allocationPayload and SERVER_AGENT_OWNER are dashboard.mjs top-level imports (module scope, not caller deps); they are
// supplied from the same real modules dashboard.mjs imports, never as literals or stubs. Nothing else gets a default.
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { allocationPayload } from '../../../ops/ro-stack/command-admission.mjs';
import { SERVER_AGENT_OWNER } from '../../../ops/ro-stack/persistent-agent/web-canary.mjs';
import { ITEM_ACTIONS } from '../../../ops/ro-stack/command-table.mjs';

const root = new URL('../../../', import.meta.url);
export const readRepo = path => readFileSync(new URL(path, root), 'utf8').replaceAll('\r\n', '\n');

export function between(source, from, to) {
  const start = source.indexOf(from);
  if (start < 0) throw new Error(`ANCHOR:${from}`);
  const end = to === undefined ? source.length : source.indexOf(to, start + from.length);
  if (end < 0) throw new Error(`ANCHOR:${to}`);
  return source.slice(start, end);
}

// A top-level function: from `function name(` (or `async function`) to the first line that is exactly `}`.
export function functionSource(source, name) {
  const match = new RegExp(`^(?:export )?(?:async )?function ${name}\\(`, 'm').exec(source);
  if (!match) throw new Error(`ANCHOR:function ${name}`);
  const end = source.indexOf('\n}\n', match.index);
  if (end < 0) throw new Error(`ANCHOR:end of function ${name}`);
  return source.slice(match.index, end + 2);
}

export function loadFunctions(source, names, deps = {}) {
  const context = vm.createContext({ console: { log() {}, info() {}, warn() {}, error() {} }, allocationPayload, SERVER_AGENT_OWNER, ITEM_ACTIONS, ...deps });
  const code = names.map(name => functionSource(source, name)).join('\n') + `\nglobalThis.__slice = { ${names.join(', ')} };`;
  vm.runInContext(code, context);
  return context.__slice;
}

// The block of one route in the request handler: the `if (...)` statement that names '<path>' and the method, up to the next
// statement at the same indentation. Used for static evidence (what the entry calls), never to run the handler.
export function routeBlock(source, path, method) {
  const lines = source.split('\n');
  const literal = `'${path}'`;
  const isIf = line => /^\s*if \(/.test(line);
  for (let i = 0; i < lines.length; i += 1) {
    if (!lines[i].includes(literal)) continue;
    let start = i;
    while (start > 0 && i - start < 3 && !isIf(lines[start])) start -= 1;
    if (!isIf(lines[start])) continue;
    if (!lines.slice(start, i + 3).join('\n').includes(`request.method === '${method}'`)) continue;
    const indent = /^\s*/.exec(lines[start])[0];
    let end = i + 1;
    while (end < lines.length && !lines[end].startsWith(`${indent}if (`)) end += 1;
    return lines.slice(start, end).join('\n');
  }
  return null;
}
