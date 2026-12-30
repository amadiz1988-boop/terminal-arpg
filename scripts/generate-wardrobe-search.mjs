// 產生唯讀搜尋資料；外觀人工分組依編號維護，不能依拼圖順序或連續編號推算。
import assert from 'node:assert/strict';
import {readFileSync, writeFileSync} from 'node:fs';
import {gzipSync} from 'node:zlib';
import visual from './wardrobe-visual.json' with {type: 'json'};
import table from '../ops/ro-stack/zh-tw.json' with {type: 'json'};
import {costumeIds} from '../ops/ro-stack/dashboard/wardrobe-slots.generated.mjs';

const [file, mode] = process.argv.slice(2);
assert.ok(file && ['--write', '--check'].includes(mode), 'colors.json --write|--check');
const rows = JSON.parse(readFileSync(file, 'utf8'));
const known = new Set(costumeIds()), labels = new Map();
for (const [group, ids] of Object.entries(visual)) {
  for (const id of ids) {
    assert.ok(known.has(id) && !labels.has(id), `不明或重複編號 ${id}`);
    labels.set(id, group.split(' '));
  }
}
// 只摘錄自己指定的搜尋詞，不發布客戶端品名。相同外形另依主題及細節細分。
const details = `天使 惡魔 墮天使 魔王 魔女 巫師 魔法 精靈 妖精 幽靈 吸血鬼 骷髏 女神 女僕 女巫 公主 國王 皇后 騎士 皇家 海盜 船長 廚師 學生 忍者 神官 教皇
聖誕 萬聖節 新年 婚禮 新娘 派對 夏日 冬季 雪花 冰雪 彩虹 星星 星座 月亮 太陽 愛心 玫瑰 櫻花 向日葵 百合 花環 花冠 草莓 巧克力 甜甜圈 糖果 蛋糕
動物 貓耳 貓咪 貓 兔耳 兔子 狐狸 狗 熊貓 熊 老虎 獅子 蝙蝠 青蛙 綿羊 山羊 蝴蝶 蜘蛛 企鵝 波利 小雞 松鼠 海豚 鯊魚 鳥 龍 翅膀 羽翼 羽毛 機械 機器人
眼鏡 墨鏡 太陽眼鏡 蛙鏡 眼罩 耳機 面罩 口罩 面具 假面 耳環 耳飾 耳朵 耳罩 蝴蝶結 緞帶 髮帶 髮圈 髮箍 髮夾 頭巾 圍巾 披風 披肩 後背包 背包 氣球
頭盔 王冠 皇冠 頭冠 帽 禮帽 軍帽 貝雷帽 草帽 毛帽 牛仔 帽子 兜帽 安全帽 假髮 接髮 長髮 短髮 長假髮 雙馬尾 馬尾 雙髮辮 髮辮 髮尾 丸子頭 瀏海 波浪 捲髮 直髮 爆炸頭 雙捲 呆毛 捲 俏麗 蓬鬆 花紋 可愛 迷你 巨大 華麗 發光 閃耀 夢幻 古典 復古 嘴叼 嘴咬`.split(/\s+/);
const dictionary = new Map(), packed = [];
for (const {id, name, colors} of rows.sort((a, b) => a.id - b.id)) {
  assert.ok(labels.has(id) && colors.length >= 1 && colors.length <= 3, `缺標籤、重號或主色錯誤 ${id}`);
  const tags = new Set([...labels.get(id), ...details.filter(word => name.includes(word))]);
  labels.delete(id);
  const words = colors.concat([...tags].slice(0, 10));
  packed.push([id, ...words.map(word => {
    if (!dictionary.has(word)) dictionary.set(word, dictionary.size);
    return dictionary.get(word);
  })].map(n => n.toString(36)).join('.'));
}
assert.equal(labels.size, 0, '缺圖，不可覆蓋既有資料');
const content = `// @generated scripts/generate-wardrobe-search.mjs；字表來源同 ops/ro-stack/zh-tw.json（OpenCC，Apache-2.0）。
export const pairs = '${table.one + table.many + table.both}发髮钟鐘须鬚复複松鬆周週卷捲干乾胡鬍制製链鍊里裏系繫面麵秘祕台臺焰燄烟菸藤籐艳艷回迴佣傭锤鎚';
const words = '${[...dictionary.keys()].join(' ')}'.split(' ');
const colors = new Set('紅橙黃綠青藍紫粉棕黑灰白'.split('').map(c => c + '色'));
export const wardrobeLooks = new Map('${packed.join(' ')}'.split(' ').map(row => {
  const [id, ...indices] = row.split('.').map(value => parseInt(value, 36)), all = indices.map(i => words[i]);
  return [id, {colors: all.filter(word => colors.has(word)), tags: all.filter(word => !colors.has(word))}];
}));
`;
const target = new URL('../ops/ro-stack/dashboard/wardrobe-search-data.generated.mjs', import.meta.url);
const bytes = gzipSync(content).length;
assert.ok(bytes <= 60 * 1024);
if (mode === '--check') assert.ok(readFileSync(target).equals(Buffer.from(content)));
else writeFileSync(target, content);
const count = new Map(); // 常用詞（WORDS）照這份件數挑
for (const row of packed) for (const i of row.split('.').slice(1)) { const word = [...dictionary.keys()][parseInt(i, 36)]; count.set(word, (count.get(word) ?? 0) + 1); }
console.log([...count].sort((a, b) => b[1] - a[1]).slice(0, 60).map(([word, n]) => word + n).join(' '));
console.log({items: packed.length, words: dictionary.size, gzip: bytes});
