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
    ['還沒寫好就推', 'await within(timeoutMs, store.saveProgress(id, progress));', 'void store.saveProgress(id, progress).catch(() => {});'],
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
    ['沒寫進去的問過不見了', "before[npc] = ((before[npc] ?? 0) | value) >>> 0;", ''],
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
    ['線索夠了卻不說後續準備中', 'if (ready) soon = true;', ''],
    ['不能解謎還說可以想想', 'if (ready && canSolve)', 'if (ready)'],
    ['第一次就說人名', 'depth === 2 ?', 'depth ?'],
    ['說出沒開放的城', 'found.filter(isOpen)', 'found.filter(() => true)'],
    ['不先挑這座城', 'near(y) - near(x) ||', ''],
    ['天數差一題', 'text.daysLeft?.[n - 1]', 'text.daysLeft?.[n]'],
  ] },
  { file: '../ops/ro-stack/story-service.mjs', suite: './test-g211-story-server.mjs', skip: '不略過', mutants: [
    ['沒開的地圖也能說話', "return reject('story_off');\n      place", "{}\n      place"],
    ['每次都推整份記號', 's.shown?.map === map ? s.shown.on : null', 'null'],
    ['熄掉的沒說', 'on[k] ?? null', 'on[k]'],
    ['重送帶舊記號', 's.results.set(key, again)', 's.results.set(key, result)'],
    ['提到還沒開的選擇', 'delete result.push.choice;', ''],
    ['提到還沒開的結局', 'delete result.push.ending;', ''],
    ['還沒開就記下結局', 'progress.endings = s.progress.endings;', ''],
    ['讀取沒有時限', 'await within(timeoutMs, store.load(id))', 'await store.load(id)'],
    ['寫入沒有時限', 'await within(timeoutMs, store.saveProgress(id, progress));', 'await store.saveProgress(id, progress);'],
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
    ['問過的直接蓋掉', 'asked=asked|VALUES(asked)', 'asked=VALUES(asked)'],
    ['連線不限量', 'if (running >= most)', 'if (false)'],
    ['JSON 欄位沒轉文字', 'CAST(clues AS CHAR)', 'clues'],
    ['資料表沒建也開', "report = { ok: false, enabled: false, errors:", 'void { errors:'],
    ['關掉不放文本', 'if (!report.enabled) text = null;', ''],
    ['輪班的代號認不出來', ".split(':').slice(0, 3).join(':')", ''],
    ['沒開的城也擋聊天', "&& open.has(t.bind.rows[who]['地圖'])", ''],
  ] },
  { file: '../ops/ro-stack/story-films.mjs', suite: './test-g211-story-films.mjs', skip: '不略過', mutants: [
    ['沒看過的也能重看', "return watched(text, p, f) && cutOf(p, f) ?", 'return cutOf(p, f) ?'],
    ['沒輪到的也能說看完了', 'return offered.has(id) || due(text, p) === f ?', 'return true ?'],
    ['看過的又寫一次', 'if (watched(text, p, f)) return { progress: p, push: {}, save: false, asked: null };', ''],
    ['猜得到還沒輪到的檔', '(f === next || watched(text, p, f)) && ', ''],
    ['沒挑中的那一支也給', 'cutOf(p, f)?.files.includes(name)', 'f.cuts.some(c => c.files.includes(name))'],
    ['少了檔就改放下一支', 'const cut = f.cuts.find(c => meets(c.when, p));', 'const cut = f.cuts.find(c => c.view && meets(c.when, p));'],
    ['早就輪到的也當成剛輪到', 'ready(text, now, x) && !ready(text, before, x)', 'ready(text, now, x)'],
    ['封面不管翻到哪一章', 'c.chapter === book.chapter && ', ''],
    ['解完的章還放封面', "f.kind === 'cover' && past(text, p, f) && solved(", "false && past(text, p, f) && solved("],
    ['直接算看過的沒記下來', 'return more.length ?', 'return false ?'],
    ['第一次開手札不放開場', "|| (all[2].kind === 'opening' && past(...all))", ''],
    ['支線線索也放開場', '!isSideClue(text, id)', 'true'],
    ['支線只問一半就放', '?? []).every(([npc, ask]) =>', '?? []).some(([npc, ask]) =>'],
    ['支線沒選也放', 'return side !== undefined && (', 'return ('],
    ['同時看兩個支線選擇的也算', 'Object.keys(on).filter(isAside).length === 1', 'true'],
    ['停用的支線問題也算', 'live(a) && isObject(on)', 'isObject(on)'],
    ['支線過場收在第 1 章', "f.kind === 'side' ? 0 : ", ''],
    ['支線那一頁翻不到', "shown.some(f => f.kind === 'side') ? [0] : []", '[]'],
    ['兩位都可能也猜一位', 'sure.length === 1 ? sure[0]', 'sure.length ? sure[0]'],
    ['有別的說法也當成說過', "if (ask && (ask.variants ?? []).some(", 'if (false && (ask.variants ?? []).some('],
    ['一支都放不出來也算有', 'return files.size ? Object.freeze', 'return true ? Object.freeze'],
    ['重複的編號不擋', "if (ids.has(id)) error(id, '編號重複');", ''],
    ['少了檔不記', "warn(`npc story: 過場少了檔案", "void (`npc story: 過場少了檔案"],
    ['檔名不檢查', '|| !NAME[kind].test(value)', ''],
    ['太大也收', '> FILM_MAX - 64', '> 1e9'],
  ] },
  { file: '../ops/ro-stack/story-service.mjs', suite: './test-g211-story-films.mjs', skip: '不略過', mutants: [
    ['沒有過場也收指令', "&& !text().films)) return fail(422", "&& false)) return fail(422"],
    ['同時要就各讀各的', '(s.loading ??= load(id, s, story)', '(s.loading = load(id, s, story)'],
    ['剛送出的那一支拿不到', "if ([...sessions.get(id)?.offers.values() ?? []].some(files => files.includes(name))) return true;", ''],
    ['重開之後忘記看過的', '...(seen.length && { seen }), ', ''],
    ['沒開的帳號也拿得到', "if (!id || !t?.films || !allowed(account)) return false;", 'if (!id || !t?.films) return false;'],
  ] },
  { file: '../ops/ro-stack/npc-story.mjs', suite: './test-g211-story-films.mjs', skip: '不略過', mutants: [
    ['看過的沒寫進去', "`,seen=${films}` : ''", "'' : ''"],
    ['第一次寫入漏掉看過的', "',seen' : ''}) VALUES (${id(who)},${row.join(',')}${films ? `,${films}` : ''})", "'' : ''}) VALUES (${id(who)},${row.join(',')})"],
    ['沒載到也說有', '...(current().films && { films: true })', 'films: true'],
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
