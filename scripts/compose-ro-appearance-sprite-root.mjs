// node scripts/compose-ro-appearance-sprite-root.mjs --published <root.json.br> --published-store <dir> --sprites <root.json.br> --sprites-store <dir> --out <dir>
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { composeSpriteRoot, readStoredJson, referencedPaths } from './lib/ro-appearance-sprite-compose.mjs';
const arg = name => { const i = process.argv.indexOf(`--${name}`); if (i < 0 || !process.argv[i + 1]) { console.error('usage: --published <root.br> --published-store <dir> --sprites <root.br> --sprites-store <dir> --out <dir>'); process.exit(2); } return process.argv[i + 1]; };
const read = store => rel => readStoredJson(readFileSync(join(store, `${rel}.br`)));
const published = readStoredJson(readFileSync(arg('published'))), sprite = readStoredJson(readFileSync(arg('sprites')));
const result = composeSpriteRoot({ published, sprite, publishedPaths: referencedPaths(published, read(arg('published-store'))), spritePaths: referencedPaths(sprite, read(arg('sprites-store'))) });
const out = arg('out'); mkdirSync(out, { recursive: true });
writeFileSync(join(out, `${result.rootRel}.br`), result.encoded);
console.log(JSON.stringify({ rootRel: result.rootRel, decodedBytes: result.bytes.length, encodedBytes: result.encoded.length, weapon: Object.keys(result.root.shards.weapon).length, shield: Object.keys(result.root.shards.shield).length }));
