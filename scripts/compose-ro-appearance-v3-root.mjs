// node scripts/compose-ro-appearance-v3-root.mjs --v2 <new root.json.br> --v3 <published v3 root.json.br> --out <dir>
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { composeV3Root, readRootJson } from './lib/ro-appearance-v3-compose.mjs';
const arg = name => { const i = process.argv.indexOf(`--${name}`); if (i < 0 || !process.argv[i + 1]) { console.error('usage: --v2 <root.json.br> --v3 <root.json.br> --out <dir>'); process.exit(2); } return process.argv[i + 1]; };
const result = composeV3Root(readRootJson(readFileSync(arg('v2'))), readRootJson(readFileSync(arg('v3'))));
const out = arg('out'); mkdirSync(out, { recursive: true });
writeFileSync(join(out, `${result.rootRel}.br`), result.encoded);
console.log(JSON.stringify({ rootRel: result.rootRel, decodedBytes: result.bytes.length, encodedBytes: result.encoded.length, raw: result.root.raw.length }));
