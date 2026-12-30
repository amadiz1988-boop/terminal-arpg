import test from 'node:test';
import assert from 'node:assert/strict';
import {searchWardrobe} from '../ops/ro-stack/dashboard/wardrobe-search.mjs';

const items = ['紅色貓耳帽', '小喵', '天使羽翼', '惡魔翅膀', '騎士頭盔', '公主頭冠', '藍圍巾', '貓咪'].map((name, i) => ({id:i+1, name, owned:i===3}));
const tags = {2:['動物','可愛','粉色'], 3:['白色','羽毛'], 4:['紅色','羽毛'], 7:['溫暖']};
for (const [query, ids, near=false] of [
  ['红色',[1,4]], ['红色 翅膀',[4]], ['红 羽毛',[4]], ['白色 翅膀',[3]], ['猫耳',[1]], ['猫咪',[8,1,2]], ['喵',[2,1,8]], ['貓',[1,8,2]],
  ['帽子',[1]], ['帽',[1]], ['头盔',[5]], ['盔甲帽盔',[5],true], ['头冠',[6]], ['王冠',[6]], ['公主',[6]], ['骑士',[5]], ['恶魔',[4]],
  ['围巾',[7]], ['蓝色',[7]], ['藍',[7]], ['粉红色',[2]], ['可爱',[2]], ['动物',[2]], ['可愛　粉色',[2]], ['羽毛',[4,3]], ['温暖',[7]],
  ['天史羽翼',[3],true], ['骑士盔',[5],true], ['公主大頭冠',[6],true], ['红色 可爱',null,true], ['量子火箭',null,true], ['  ',[1,2,3,4,5,6,7,8]],
]) test(`搜尋「${query}」`, () => {
  const result = searchWardrobe(query, items, tags);
  console.log(query, JSON.stringify(result));
  assert.equal(result.near, near);
  if (!ids) assert.equal(result.ids.length, 5);
  else if (near) assert.equal(result.ids[0], ids[0]);
  else assert.deepEqual(result.ids, ids);
});
