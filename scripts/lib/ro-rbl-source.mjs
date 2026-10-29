// G8L-211 W3 r2：取 roBrowserLegacy 固定 SHA 的原檔位元組並「照原檔執行」，不手抄表。
// 來源：RBL_SRC（RBL checkout 的根目錄，內含 src/）或 `gh api`（git blob，位元組原樣）；
// 每個檔都驗 git blob SHA-1（與 PINNED_FILES 不符就停），所以拿到的一定是固定版本的原檔。
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import vm from 'node:vm';

export const RBL_REPO = 'MrAntares/roBrowserLegacy';
export const RBL_COMMIT = 'b6ee6af55cf95caaafca61d88ecc58093dd0a838';
export const PINNED_FILES = Object.freeze({
  'src/DB/Jobs/WeaponAction.js': '390695b8cd07bd6fc45e4a09285df39599837a0c',
  'src/DB/Jobs/JobConst.js': '2d1a885f6345ab428dbc763cdd48fecdd2d1887b',
  'src/DB/Jobs/JobNameTable.js': '9eeb67b2748711d82f3228bd058bf3936ca906d8',
  'src/DB/Jobs/WeaponJobTable.js': 'c92f320d40c50a0eda345ef4d13fa8fb9fcecd6f',
  'src/DB/Items/WeaponType.js': '112fc48e106022638c0ffc7c1dbb7b8c88faa125',
  'src/DB/Items/WeaponTypeExpansion.js': '06910686a2c5828c4051610b204197369355db77',
  'src/DB/Items/WeaponTable.js': 'cdb69251f484fc90e3687bfa71f804db50a8a45d',
  'src/DB/Items/WeaponTrailTable.js': 'fac5c13b28580dd5a41a175382540dda37bb3f33',
  'src/DB/Items/ShieldTable.js': 'b416bfa83052469b2bcc7720fd6aa4d8a881cd07',
  'src/DB/DBManager.js': '712346989a4f6f57cc6309847a68885ccddac048',
});

export const gitBlobSha = (bytes) => createHash('sha1').update(`blob ${bytes.length}\0`).update(bytes).digest('hex');

export function readPinnedFile(path, root = process.env.RBL_SRC) {
  const expected = PINNED_FILES[path];
  if (!expected) throw new Error(`未固定的 RBL 檔：${path}`);
  const bytes = root
    ? readFileSync(join(root, ...path.split('/')))
    : execFileSync('gh', ['api', '-H', 'Accept: application/vnd.github.raw', `repos/${RBL_REPO}/git/blobs/${expected}`], { maxBuffer: 64 << 20 });
  const actual = gitBlobSha(bytes);
  if (actual !== expected) throw new Error(`RBL 原檔 SHA 不符 ${path}：${actual} ≠ ${expected}`);
  return bytes;
}

// 原檔裡的字串是 '\xB0\xCB' 這種 latin1 轉義的 CP949 位元組；執行後每個字元是 0–255，轉回位元組再用 euc-kr 解碼。
export const cp949 = (text) => new TextDecoder('euc-kr').decode(Buffer.from(text, 'latin1'));

const stripImports = (source) => source
  .replace(/^import\s+(\w+)\s+from\s+'([^']+)';?[ \t]*$/gm, (_, id, spec) => `const ${id} = __imports[${JSON.stringify(spec.split('/').pop())}];`)
  .replace(/^export default /m, '__exports.default = ');

// 同一個 vm context 執行所有模組，Array／Object 才是同一個建構式（原檔有 instanceof Array）。
export function createRblRuntime(files) {
  const context = vm.createContext({});
  const cache = {};
  // import 以檔名取模組，依需要才執行（不必先排好載入順序）。
  const modules = new Proxy(cache, {
    get: (_, name) => {
      const path = Object.keys(files).find((one) => one.endsWith(`/${name}`));
      if (!path) throw new Error(`找不到被 import 的 RBL 模組：${String(name)}`);
      return run(path);
    },
  });
  const run = (path) => {
    const name = path.split('/').pop();
    if (name in cache) return cache[name];
    const source = stripImports(files[path].toString('latin1'));
    const wrapper = vm.runInContext(`(function (__imports, __exports) {\n${source}\n})`, context, { filename: path });
    const exports = {};
    wrapper(modules, exports);
    cache[name] = exports.default;
    return cache[name];
  };
  return { context, modules, run };
}

// 取 DBManager.js 內 `static <name>(...) { ... }` 的原文（大括號配對，略過字串與註解）。
export function extractStaticMethod(source, name) {
  const start = source.indexOf(`\tstatic ${name}(`);
  if (start < 0) throw new Error(`DBManager.js 找不到 static ${name}`);
  let index = source.indexOf('{', source.indexOf(')', start));
  let depth = 0;
  for (; index < source.length; index += 1) {
    const ch = source[index];
    if (ch === "'" || ch === '"' || ch === '`') {
      for (index += 1; source[index] !== ch; index += 1) if (source[index] === '\\') index += 1;
    } else if (ch === '/' && source[index + 1] === '/') {
      index = source.indexOf('\n', index);
    } else if (ch === '/' && source[index + 1] === '*') {
      index = source.indexOf('*/', index) + 1;
    } else if (ch === '{') depth += 1;
    else if (ch === '}' && (depth -= 1) === 0) return source.slice(start, index + 1);
  }
  throw new Error(`static ${name} 大括號未閉合`);
}
