// G8L-211 簡體 → 台灣繁體（ops/ro-stack/zh-tw.mjs）：NPC 說的話不得有簡體字，正確的繁體句子不可被改
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { test } from 'node:test';
import LINES from '../ops/ro-stack/dashboard/odin-greet-lines.mjs';
import { createNpcLore } from '../ops/ro-stack/npc-lore.mjs';
import { SIMPLIFIED, traditional, traditionalAll } from '../ops/ro-stack/zh-tw.mjs';

const J = f => JSON.parse(readFileSync(new URL(f, import.meta.url), 'utf8')), left = s => [...s].filter(c => SIMPLIFIED.has(c)).join('');
// 左邊模型可能寫的，右邊台灣的寫法
const PAIRS = `冒险者，你来了|冒險者，你來了
歌手等了七年|歌手等了七年
这只猫在睡觉|這隻貓在睡覺
皇后在后面等我|皇后在後面等我
里面有三公里长|裡面有三公里長
面包放在桌面上|麵包放在桌面上
他吃了一碗面条|他吃了一碗麵條
衣服干了，很干净|衣服乾了，很乾淨
别干涉我，我很能干|別干涉我，我很能幹
头发发亮|頭髮發亮
出发吧，我发现宝箱了|出發吧，我發現寶箱了
松树下放松一下|松樹下放鬆一下
系好鞋带|繫好鞋帶
这和你没关系|這和你沒關係
时钟响了|時鐘響了
我钟情这杯茶|我鍾情這杯茶
制作一把剑|製作一把劍
这个制度很怪|這個制度很怪
准备好了吗|準備好了嗎
谁准许你进来|誰准許你進來
只有一只波利|只有一隻波利
周末去钓鱼|週末去釣魚
复习很复杂|複習很複雜
台风吹倒了柜台|颱風吹倒了櫃台
游戏里的游泳池|遊戲裡的游泳池
云很多，像棉花|雲很多，像棉花
小丑不丑|小丑不醜
山谷里种谷物|山谷裡種穀物
我才刚到，真巧|我才剛到，真巧
斗篷破了还要战斗|斗篷破了還要戰鬥
躺着听雨|躺著聽雨
千万不要，万一呢|千萬不要，萬一呢
老板娘很凶|老闆娘很凶
他冲过来，冲茶给我|他衝過來，沖茶給我
历史和日历|歷史和日曆
这里的药很苦|這裡的藥很苦
我在家里|我在家裡
鱼都在海里|魚都在海裡`.split('\n').map(l => l.split('|'));

void test('★一對多的字看前後文：后後、里裡、面麵、干乾幹、发發髮、只隻、松鬆、准準……', () => {
  for (const [from, to] of PAIRS) assert.equal(traditional(from), to);
});
void test('★常見簡體字 200 句以上：輸出一個簡體字都沒有，字數不變，再換一次結果一樣', () => {
  const who = ['冒险者', '这只猫', '那个骑士', '卖药的老伯', '铁匠的女儿', '几个猎人'], what = ['说话很轻，听起来还没睡醒', '买了两双鞋，花光钱了', '对着月亮发呆，头发乱乱的', '问我岁数，我没告诉他', '写了一张纸条，贴在门边', '让开了路，边走边笑', '从树后面钻出来，吓我一跳', '捡到一颗圆圆的蛋', '骂了海鸥一顿，声音很响', '借走我的书，过了三个礼拜才还', '会开锁，却总是丢钥匙', '觉得风变凉了，赶紧关窗', '欢欢喜喜地煮鱼汤，满屋烟', '认真学画画，画的龙像虫', '迟到了，还说钟坏掉', '紧张得脸红，连剑都拿反', '帮忙扫叶子，扫得满头灰尘', '跟队长争论谁该洗碗', '听见铃铛响就飞奔过去', '讲了个笑话，没人笑', '应该回来了吧？灯还亮着', '点头说：谢谢，别担心', '补好了网，准备出发', '说这里比从前热闹', '种的瓜被乌鸦偷吃', '卷起裤脚，踩进溪里', '错过了船，只好等明天', '吃饱饭，倒头就睡', '总爱讲旧时候的事', '把伞递给我，自己淋湿', '装作没看见，其实偷笑', '练习吹笛子，邻居都躲开', '说世界树又长高了', '给我一块饼干', '寻找丢掉的戒指'];
  let n = 0; for (const a of who) for (const b of what) { const s = a + b, t = traditional(s); n++; assert.equal(left(t), '', `${s} → ${t}`); assert.equal([...t].length, [...s].length); assert.equal(traditional(t), t, t); } assert.ok(n >= 200);
});
void test('★正確的繁體句子不可被改：招呼、個性、見聞底稿全部原樣', () => {
  const all = [], walk = v => { if (typeof v === 'string') all.push(v); else if (v && typeof v === 'object') Object.values(v).forEach(walk); }; walk(LINES); walk(J('../ops/ro-stack/npc-chat-people.json')); for (const f of readdirSync(new URL('../ops/ro-stack/', import.meta.url)).filter(n => /^npc-(lore|chat).*\.json$/.test(n))) walk(J(`../ops/ro-stack/${f}`));
  assert.ok(all.length > 1000, String(all.length)); for (const s of all) assert.equal(traditional(s), s);
  for (const s of ['皇后走了三公里', '你干涉太多了', '我只是累', '這只是玩笑', '那只好等',  '不准跳！', '一面鏡子', '晒衣服', '發霉了', '這家店打烊了', '台灣繁體', 'Hi 😀 123']) assert.equal(traditional(s), s);
});
void test('整份資料逐句換，欄位名也換；昨晚存好的今日見聞讀進來也換過', async () => {
  assert.deepEqual(traditionalAll({ 共同经过: ['这里', 3, null], a: { b: '皇后' } }), { 共同經過: ['這裡', 3, null], a: { b: '皇后' } }); assert.equal(traditionalAll(null), null); assert.equal(typeof createNpcLore, 'function');
  assert.match(readFileSync(new URL('../ops/ro-stack/npc-lore.mjs', import.meta.url), 'utf8'), /today = traditionalAll\(await read/); assert.match(readFileSync(new URL('../ops/ro-stack/npc-chat.mjs', import.meta.url), 'utf8'), /\{ text: traditional\(out\.text\), mood/); // 每一句（開場、備用、固定句）送出前都經過
});
