// G8L-211 S11-A (M36, C8): rewrites one source in memory for code that reads it with fs (dashboard.mjs through functionSource) or imports it. Nothing is written.
// Loaded with --import by the mutation test; ODIN_SIGHT_MUTATE is {file, anchor, replacement}.
import fs from 'node:fs';
import {registerHooks, syncBuiltinESMExports} from 'node:module';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

const spec = JSON.parse(process.env.ODIN_SIGHT_MUTATE);
const same = target => {
  try { return path.resolve(String(target instanceof URL ? fileURLToPath(target) : target)).toLowerCase() === path.resolve(spec.file).toLowerCase(); }
  catch { return false; }
};
const mutate = text => {
  if (!text.includes(spec.anchor)) throw Error(`MUTATION_TOOL_ERROR anchor: ${spec.anchor.slice(0, 70)}`);
  return text.replace(spec.anchor, () => spec.replacement);
};
const readFileSync = fs.readFileSync;
fs.readFileSync = function (target, ...rest) {
  const out = readFileSync.call(this, target, ...rest);
  if (!same(target)) return out;
  return Buffer.isBuffer(out) ? Buffer.from(mutate(out.toString('utf8'))) : mutate(out);
};
syncBuiltinESMExports();
registerHooks({load(url, context, next) {
  const result = next(url, context);
  return url.startsWith('file:') && same(new URL(url)) ? {...result, source: mutate(String(result.source))} : result;
}});
