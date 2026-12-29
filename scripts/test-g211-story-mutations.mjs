// G8L-211 NPC 劇情：故意把判斷改壞，對應的測試一定要紅（每次只改記憶體裡的一處，不動檔案）
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { availableParallelism } from 'node:os';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const SUITES = [
  { file: '../ops/ro-stack/story-text.mjs', suite: './test-g211-story-text.mjs', skip: '10 MB', mutants: [
    ['線索不分第幾輪', 'c[0] === id && c[2] === progress.run', 'c[0] === id'],
    ['q32 用有號右移', '?? 0) >>> (', '?? 0) / 2 ** ('],
    ['has 有一條就算', "return want.every(facts.clue)", "return want.some(facts.clue)"],
    ['兩個選擇有一個就算', "Object.entries(want).every(([id, options])", "Object.entries(want).some(([id, options])"],
    ['chosen 多要一個', 'facts.chosen(side) >= least', 'facts.chosen(side) > least'],
    ['不認得的條件當作符合', '    return false;\n  });', '    return true;\n  });'],
    ['草稿城也當錯誤', 'const soft = final => (final ? error : warn)', 'const soft = () => error'],
    ['有一座城定稿就算全部', "towns.every(t => t.data.status", "towns.some(t => t.data.status"],
    ['字數用 UTF-16 算', '[...s].length > most', 's.length > most'],
    ['追問可以三層', 'depth > 2) bent', 'depth > 3) bent'],
    ['不查洩漏', 'if (hit) error(`${id}.${k}`', 'if (false) error(`${id}.${k}`'],
    ['走不到的人也算在', "=== '到得了'", "!== ''"],
    ['退回時沒清掉事實', 'while (w.trail.length > mark) w.facts.delete(w.trail.pop());', "for (const f of w.trail.splice(mark)) if (f[0] === 'K') w.facts.delete(f);"],
    ['結局走不到不報', 'if (!reached.has(e.id)) error', 'if (false) error'],
    ['不比上一版', 'if (shaped && prev) await kept();', ''],
    ['? 沒有對到', '`${m[1]}:?:${m[3]}`', "''"],
    ['同一格順序沒固定', '.sort((a, b) => order[a] - order[b])', '.sort((a, b) => order[b] - order[a])'],
    ['BOM 沒去掉', 'source.charCodeAt(0) === 0xfeff ? 1 : 0', '0'],
    ['有錯誤也換上', 'if (!text) return refuse(pointer.version, errors);', 'if (!text) { current = null; return { ok: false }; }'],
    ['版本名不檢查', "|| !VERSION.test(pointer.version)", ''],
    ['沒凍結', 'freeze(group[id]);', ''],
    ['同時重讀只算第一次', 'return (waiting ??= running.then(() => { waiting = null; return reload(); }));', 'return running;'],
  ] },
];

function run({ file, suite, skip }, changed) {
  const url = new URL(file, import.meta.url).href;
  const hook = `import{registerHooks}from'node:module';import{readFileSync}from'node:fs';const [a,b]=JSON.parse(process.env.STORY_MUTANT);registerHooks({load(u,c,n){return u===${JSON.stringify(url)}?{format:'module',shortCircuit:true,source:readFileSync(new URL(u),'utf8').replaceAll('\\r\\n','\\n').replace(a,()=>b)}:n(u,c)}});`;
  const env = { ...process.env, STORY_MUTANT: JSON.stringify(changed) }; delete env.NODE_TEST_CONTEXT;
  return new Promise(done => { execFile(process.execPath, ['--import', `data:text/javascript,${encodeURIComponent(hook)}`, '--test', '--test-reporter=tap', '--test-timeout=20000', `--test-skip-pattern=${skip}`, fileURLToPath(new URL(suite, import.meta.url))], { env, timeout: 60_000, maxBuffer: 32e6 }, (error, stdout) => done({ code: error?.code ?? 0, stdout })); });
}
for (const s of SUITES) void test(`${s.file.split('/').pop()}：沒改是綠的，每一處改壞都變紅`, { timeout: 300_000 }, async t => {
  const source = readFileSync(new URL(s.file, import.meta.url), 'utf8').replaceAll('\r\n', '\n');
  assert.equal((await run(s, ['', ''])).code, 0, '沒改就紅，下面都不算數');
  const queue = [...s.mutants]; // 同時跑幾個，不佔滿機器
  await Promise.all(Array.from({ length: Math.max(1, Math.min(4, availableParallelism() - 1)) }, async () => {
    for (let m; (m = queue.shift());) {
      const [name, from, to] = m; assert.equal(source.split(from).length, 2, `找不到或不只一處：${name}`);
      const { code, stdout } = await run(s, [from, to]); assert.equal(code, 1, `改壞了卻沒紅：${name}`); assert.match(stdout, /^# fail [1-9]/m, name); t.diagnostic(`變紅：${name}`);
    }
  }));
});
