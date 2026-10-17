// Thin CLI over scripts/lib/ro-lua51.mjs: prints every constant of a Lua 5.1
// byte code file, one JSON line each (strings decoded with the given encoding).
import { readFileSync } from 'node:fs';
import { luaConstants, parseLua51 } from './lib/ro-lua51.mjs';

const file = process.argv[2];
if (!file) throw new Error('用法：node scripts/dump-lua-constants.mjs <Lua 5.1 byte碼>');
const decoder = new TextDecoder(process.argv[3] ?? 'utf8');

for (const constant of luaConstants(parseLua51(readFileSync(file)))) {
  if (constant.type === 4 && constant.value !== null) {
    const raw = Buffer.from(constant.value, 'latin1');
    constant.value = decoder.decode(raw);
    constant.hex = raw.toString('hex');
  }
  process.stdout.write(`${JSON.stringify(constant)}\n`);
}
