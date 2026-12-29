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
  { file: '../ops/ro-stack/story-engine.mjs', suite: './test-g211-story-engine.mjs', skip: '1,000 個角色', mutants: [
    ['還不能問的也回答', "if (!a || !canAsk(npc, a, progress)) return no('story_locked');", "if (!a) return no('story_locked');"],
    ['清單送出還不能問的', '.filter(a => a.after === after && canAsk(npc, a, p))', '.filter(a => a.after === after && live(a))'],
    ['提高條件就收回', 'wasAsked(p, npc.id, a.id) || ((', 'false || (('],
    ['上一輪的線索不重算', '!hasClue(p, id));', '!p.clues.some(c => c[0] === id));'],
    ['停用的線索照給', 'live(text.clues[id]) && !hasClue', '!hasClue'],
    ['選過還能改', "if (command.op === 'choose' && own(progress.choices, command.choice) !== undefined)", 'if (false)'],
    ['選擇不看條件', "|| !meets(c.when, progress, id)) return no('story_locked')", ") return no('story_locked')"],
    ['選過的又出現', 'own(p.choices, k.id) === undefined && meets', 'meets'],
    ['打招呼就跳出要先問的選擇', '!triggers(k).length', 'true'],
    ['變化看問之後的情況', 'live(x) && meets(x.when, progress, id)), old', 'live(x) && false), old'],
    ['順序不對也算解開', 'z.ordered !== true ||', 'true ||'],
    ['沒有的線索也給提示', "if (!clues.every(c => hasClue(p, c))) return no('story_no_link');", ''],
    ['提示不挑最接近的', 'less + more < best.off', 'less + more > best.off'],
    ['每一章的第二題都當支線', 'p.chapter === 1 && text.chapters[1]?.puzzle !== p.id', 'text.chapters[p.chapter]?.puzzle !== p.id'],
    ['沒拿到的章也送章名', '(has.has(n) && live(text.chapters[n])', '(live(text.chapters[n])'],
    ['猜是誰給的', 'all.length === 1 ? all[0] : null', 'all[0]'],
    ['手札不管大小', 'used + size > room', 'false'],
    ['q32 變負數', '- 1))) >>> 0;', '- 1)));'],
  ] },
  { file: '../ops/ro-stack/story-service.mjs', suite: './test-g211-story-engine.mjs', skip: '1,000 個角色', mutants: [
    ['還沒寫好就推', 'await within(timeoutMs, result.again ? store.restart(id, progress) : store.saveProgress(id, progress));', 'void store.saveProgress(id, progress).catch(() => {});'],
    ['寫入失敗也說成功', "return { status: 'UNKNOWN' }; // 不知道", '// 不知道'],
    ['寫入失敗沒退回', 's.progress = null; warn', 's.progress = progress; warn'],
    ['沒有排隊', 's.tail = s.tail.then(', 's.tail = Promise.resolve().then('],
    ['重送又做一次', "if (before) { if (before !== 'waiting') send(account, before); return accepted; }", ''],
    ['不查距離', "if (!near && body.op !== 'choose') return reject('story_far');", ''],
    ['7 格也行', 'NEAR = 6', 'NEAR = 7'],
    ['選擇太遠也成立', "if (!near) return reject('story_far');", ''],
    ['猜謎不限次數', 'if (s.tries.length >= TRIES)', 'if (false)'],
    ['多餘欄位放行', "Object.keys(body).some(k => k !== 'commandId'", "false && Object.keys(body).some(k => k !== 'commandId'"],
    ['換版時馬上換', 'const story = body.op !== \'open\' && talking ? s.talk.text : latest;', 'const story = latest;'],
    ['閒置不丟', 'if (!o.waiting && o !== s) sessions.delete(other);', ''],
    ['沒寫進去的問過不見了', "before[npc] = ((before[npc] ?? 0) | value.asked) >>> 0;", ''],
    ['排隊沒有上限', 'if (s.waiting >= WAITING)', 'if (false)'],
  ] },
  { file: '../ops/ro-stack/story-engine.mjs', suite: './test-g211-story-server.mjs', skip: '不略過', mutants: [
    ['沒說過話就標', 'return found.includes(true) ?', "if (!own(p.asked, id)) return 'side'; return found.includes(true) ?"],
    ['已經有的線索還標', "live(text.clues[c]) && !hasClue(q, c)); fresh", 'live(text.clues[c])); fresh'],
    ['停用的線索也標', "filter(c => live(text.clues[c]) && !hasClue(q, c)); fresh", 'filter(c => !hasClue(q, c)); fresh'],
    ['只看一層問題', 'can.add(a.id); more = true;', 'can.add(a.id);'],
    ['同一格支線蓋掉主線', "if (on[k] !== 'main') on[k] = mark;", 'on[k] = mark;'],
    ['主線支線分反', "found.includes(true) ? 'main'", "found.includes(false) ? 'main'"],
    ['沒開選擇也標', 'choose ? a.choices.get(id) ?? [] : []', 'a.choices.get(id) ?? []'],
    ['到不了的人也算', "row['狀態'] !== '到得了' || ", ''],
    ['每一題都當成解開整章', 'text.chapters[z.chapter]?.puzzle === z.id && ', ''],
    ['結局沒開還說去世界樹', "canChoose ? 'end' : 'soon'", "'end'"],
    ['結局開了還說準備中', "canChoose ? 'end' : 'soon'", "'soon'"],
    ['走過結局的下一輪不說去世界樹', '(canChoose ? wrote : p.endings.length)', 'p.endings.length'],
    ['沒走過結局也能重來', "if (!progress.endings.length) return no('story_locked');", ''],
    ['重來不看是第幾輪', "if (command.run !== progress.run) return no('story_run');", ''],
    ['重來沒清抉擇', 'run: progress.run + 1, choices: {}, asked: {} }', 'run: progress.run + 1, asked: {} }'],
    ['重來沒清問過', 'run: progress.run + 1, choices: {}, asked: {} }', 'run: progress.run + 1, choices: {} }'],
    ['手札沒說第幾輪', '...(choose && { run: p.run }), ', ''],
    ['手札沒走過結局也送空的欄位', '...(ends.length && { endings: ends })', '...(choose && { endings: ends })'],
    ['手札列出全部結局', 'p.endings.filter(id => text.endings[id])', 'Object.keys(text.endings)'],
    ['沒開也帶第幾輪和結局', '{ choose = false } = {}) {', '_ = {}, choose = true) {'],
    ['走到結局沒記', 'p = { ...p, endings: [...p.endings, end.id] }', '{}'],
    ['線索夠了卻不說後續準備中', 'if (ready) soon = true;', ''],
    ['不能解謎還說可以想想', 'if (ready && canSolve)', 'if (ready)'],
    ['第一次就說人名', 'depth === 2 ?', 'depth ?'],
    ['說出沒開放的城', 'found.filter(isOpen)', 'found.filter(() => true)'],
    ['不先挑這座城', 'near(y) - near(x) ||', ''],
    ['天數差一題', 'text.daysLeft?.[n - 1]', 'text.daysLeft?.[n]'],
  ] },
  { file: '../ops/ro-stack/story-service.mjs', suite: './test-g211-story-server.mjs', skip: '不略過', mutants: [
    ['沒開的地圖也能說話', "return reject(body.op === 'choose' ? 'story_locked' : 'story_off');", "{}"],
    ['每次都推整份記號', 's.shown?.map === map ? s.shown.on : null', 'null'],
    ['熄掉的沒說', 'on[k] ?? null', 'on[k]'],
    ['重送帶舊記號', 's.results.set(key, again)', 's.results.set(key, result)'],
    ['提到還沒開的選擇', 'delete result.push.choice;', ''],
    ['提到還沒開的結局', 'delete result.push.ending;', ''],
    ['沒開的城的抉擇說出來了', "reject(body.op === 'choose' ? 'story_locked' : 'story_off');", "reject('story_off');"],
    ['重來沒有一起清問過', 'result.again ? store.restart(id, progress) : ', ''],
    ['重來只送有變的記號', 's.talk = s.shown = null; // 記號', 's.talk = null; // 記號'],
    ['記憶體裡上一輪的問過又算', '&& value.run === round', ''],
    ['手札不帶第幾輪', 'turn, { choose: canChoose })', 'turn)'],
    ['還沒開就記下結局', 'progress.endings = s.progress.endings;', ''],
    ['讀取沒有時限', 'await within(timeoutMs, store.load(id))', 'await store.load(id)'],
    ['寫入沒有時限', 'await within(timeoutMs, result.again ? store.restart(id, progress) : store.saveProgress(id, progress));', 'await store.saveProgress(id, progress);'],
    ['版次沒跟上', 'progress.rev++', 'progress.rev'],
    ['關掉不通知', "try { send(s.account, { status: 'PUSHED', off: true }); }", 'try {}'],
    ['沒開的指令也收', '|| !ops.includes(op) ', ''],
  ] },
  { file: '../ops/ro-stack/npc-story.mjs', suite: './test-g211-story-server.mjs', skip: '不略過', mutants: [
    ['enabled 寫什麼都算開', 'c?.enabled === true', 'c?.enabled'],
    ['草稿也給大家看', "t?.towns[town]?.status !== '草稿'", 'true'],
    ['大家都看得到測試的城', '? testers : everyone', '? testers : testers'],
    ['室內跟著開', '(config.indoor ? mapsOf(t, town) : [town])', 'mapsOf(t, town)'],
    ['晚到的寫入蓋掉新的', ' AND rev=${id(rev)}', ' AND rev>=0'],
    ['沒寫進去也當成功', "if (out.trim() !== '1')", 'if (false)'],
    ['問過的直接蓋掉', 'asked=web_story_asked.asked|VALUES(asked)', 'asked=VALUES(asked)'],
    ['上一輪的問過又寫回去', ' WHERE COALESCE(p.run,1)=v.run', ''],
    ['寫問過時不鎖第幾輪', ' LOCK IN SHARE MODE', ''],
    ['重來沒清資料庫的問過', ',a.asked=0 WHERE', ' WHERE'],
    ['重來不認版次', ' WHERE p.char_id=${id(who)} AND p.rev=${id(rev)}', ' WHERE p.char_id=${id(who)}'],
    ['重來沒寫進去也當成功', 'if (!(Number(out) >= 1))', 'if (false)'],
    ['能力欄位沒說抉擇開了', ', choose: true', ''],
    ['連線不限量', 'if (running >= most)', 'if (false)'],
    ['JSON 欄位沒轉文字', 'CAST(clues AS CHAR)', 'clues'],
    ['資料表沒建也開', "report = { ok: false, enabled: false, errors:", 'void { errors:'],
    ['關掉不放文本', 'if (!report.enabled) text = null;', ''],
    ['輪班的代號認不出來', ".split(':').slice(0, 3).join(':')", ''],
    ['沒開的城也擋聊天', "&& open.has(t.bind.rows[who]['地圖'])", ''],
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
