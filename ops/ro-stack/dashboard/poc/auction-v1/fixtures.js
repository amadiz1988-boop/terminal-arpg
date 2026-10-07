// Demonstration data only. Production values come from Native read models.
window.AUCTION_FIXTURES = (() => {
  const items = {
    Knife: { id: 1201, zh: '短劍', kind: 'weapon', slots: 3, stack: false },
    Main_Gauche: { id: 1207, zh: '笨拙短劍', kind: 'weapon', slots: 3, stack: false },
    Stiletto: { id: 1216, zh: '雙刃短劍', kind: 'weapon', slots: 2, stack: false },
    Wand: { id: 1604, zh: '橡木魔杖', kind: 'weapon', slots: 2, stack: false },
    Guard: { id: 2101, zh: '鐵盾', kind: 'armor', slots: 0, stack: false },
    Boots: { id: 2405, zh: '戰士長靴', kind: 'armor', slots: 0, stack: false },
    Poring_Card: { id: 4001, zh: '波利卡片', kind: 'card', stack: true },
    Lunatic_Card: { id: 4006, zh: '瘋兔卡片', kind: 'card', stack: true },
    Hydra_Card: { id: 4035, zh: '海葵卡片', kind: 'card', stack: true },
    Mummy_Card: { id: 4106, zh: '木乃伊卡片', kind: 'card', stack: true },
    Old_Violet_Box: { id: 617, zh: '神秘紫箱', kind: 'box', stack: true },
    Old_Blue_Box: { id: 603, zh: '神秘箱子', kind: 'box', stack: true },
    Old_Card_Album: { id: 616, zh: '老舊收集冊', kind: 'box', stack: true },
    Oridecon: { id: 984, zh: '神之金屬', kind: 'ore', stack: true },
    Elunium: { id: 985, zh: '鋁', kind: 'ore', stack: true },
    Oridecon_Stone: { id: 756, zh: '神之金屬原石', kind: 'ore', stack: true },
    Elunium_Stone: { id: 757, zh: '鋁原石', kind: 'ore', stack: true },
    Carnium: { id: 6223, zh: '鈣礦石', kind: 'ore', stack: true },
    Bradium: { id: 6224, zh: '鈽鐳礦石', kind: 'ore', stack: true },
    Red_Potion: { id: 501, zh: '紅色藥水', kind: 'use', stack: true },
    White_Potion: { id: 504, zh: '白色藥水', kind: 'use', stack: true },
    Wing_Of_Fly: { id: 601, zh: '蒼蠅翅膀', kind: 'use', stack: true, restricted: true },
    Wing_Of_Butterfly: { id: 602, zh: '蝴蝶翅膀', kind: 'use', stack: true, restricted: true },
  };
  // Second-level market filter, from rAthena SubType (weapons) and Locations (armor, cards).
  const sub = { Knife: 'dagger', Main_Gauche: 'dagger', Stiletto: 'dagger', Wand: 'staff', Guard: 'shield', Boots: 'shoes',
    Poring_Card: 'armor', Lunatic_Card: 'weapon', Hydra_Card: 'weapon', Mummy_Card: 'weapon',
    Old_Violet_Box: 'random', Old_Blue_Box: 'random', Old_Card_Album: 'album',
    Oridecon: 'refined', Elunium: 'refined', Oridecon_Stone: 'rough', Elunium_Stone: 'rough', Carnium: 'advanced', Bradium: 'advanced',
    Red_Potion: 'heal', White_Potion: 'heal', Wing_Of_Fly: 'teleport', Wing_Of_Butterfly: 'teleport' };
  for (const k in sub) items[k].sub = sub[k];
  // Card effects from the twRO client item descriptions (OpenKore tables/twRO/itemsdescriptions.txt).
  const effect = { Poring_Card: 'LUK+2。完全迴避+1。', Lunatic_Card: 'LUK+1。必殺攻擊+1。完全迴避+1。',
    Hydra_Card: '對玩家人類型、人類型的物理攻擊力+20%。', Mummy_Card: '命中率+20' };
  for (const k in effect) items[k].effect = effect[k];
  // rAthena item_db Weight (x10 of the displayed weight).
  const weight = { Knife: 400, Main_Gauche: 600, Stiletto: 700, Wand: 400, Guard: 300, Boots: 600, Poring_Card: 10, Lunatic_Card: 10, Hydra_Card: 10, Mummy_Card: 10,
    Old_Violet_Box: 200, Old_Blue_Box: 200, Old_Card_Album: 50, Oridecon: 200, Elunium: 200, Oridecon_Stone: 200, Elunium_Stone: 200, Carnium: 150, Bradium: 150,
    Red_Potion: 70, White_Potion: 150, Wing_Of_Fly: 0, Wing_Of_Butterfly: 0 };
  for (const k in weight) items[k].weight = weight[k];
  const H = 3600;
  const listings = [
    ['Knife', 1, 7, ['Hydra_Card', 'Hydra_Card'], 1, 1800000, 50 * H, '風之旅人'],
    ['Knife', 1, 0, [], 1, 2500, 70 * H, '小雨'],
    ['Main_Gauche', 1, 4, ['Mummy_Card'], 1, 320000, 20 * H, '鐵匠阿德'],
    ['Stiletto', 1, 0, [], 1, 42000, 9 * H, '夜貓子'],
    ['Stiletto', 1, 5, ['Lunatic_Card', 'Lunatic_Card'], 1, 150000, 30 * H, '幸運兒'],
    ['Main_Gauche', 1, 8, ['Hydra_Card', 'Hydra_Card', 'Hydra_Card'], 1, 3600000, 58 * H, '刺客公會'],
    ['Main_Gauche', 1, 6, ['Hydra_Card', 'Mummy_Card', 'Lunatic_Card'], 1, 980000, 45 * H, '混搭玩家'],
    ['Wand', 1, 5, [], 1, 98000, 61 * H, '橡果'],
    ['Guard', 1, 6, [], 1, 260000, 33 * H, '守門人'],
    ['Boots', 1, 0, [], 1, 18000, 3 * H, '旅人'],
    ['Poring_Card', 3, 0, [], 3, 1200, 40 * H, '波波'],
    ['Lunatic_Card', 1, 0, [], 1, 6500, 12 * H, '月兔'],
    ['Hydra_Card', 1, 0, [], 1, 820000, 66 * H, '海風'],
    ['Mummy_Card', 1, 0, [], 1, 410000, 15 * H, '沙漠商隊'],
    ['Old_Violet_Box', 5, 0, [], 5, 52000, 28 * H, '紫晶'],
    ['Old_Blue_Box', 10, 0, [], 10, 11000, 44 * H, '藍天'],
    ['Old_Card_Album', 1, 0, [], 1, 380000, 5 * H, '收藏家'],
    ['Oridecon', 20, 0, [], 20, 3800, 52 * H, '礦工阿明'],
    ['Elunium', 15, 0, [], 15, 2900, 18 * H, '礦工阿明'],
    ['White_Potion', 100, 0, [], 100, 1150, 69 * H, '藥師'],
    ['Red_Potion', 50, 0, [], 50, 45, 30 * H, '測試玩家'],
  ].map(([item, qty, refine, cards, amount, unit, left, seller], i) => ({
    id: 1000 + i, item, qty: amount, refine, cards, unit, left, seller, version: 2,
  }));
  const orders = [
    ['Hydra_Card', 'CARD', 760000, 2, 0, '狩獵團長'],
    ['Poring_Card', 'CARD', 1100, 7, 0, '波利收藏家'],
    ['Old_Violet_Box', 'RANDOM_BOX', 48000, 20, 6, '開箱王'],
    ['Old_Blue_Box', 'RANDOM_BOX', 9500, 50, 12, '開箱王'],
    ['Oridecon', 'REFINE_ORE', 3500, 100, 40, '精煉師'],
    ['Elunium', 'REFINE_ORE', 2600, 60, 10, '精煉師'],
    ['Carnium', 'REFINE_ORE', 45000, 10, 0, '高階鐵匠'],
    ['Knife', 'CLEAN_EQUIPMENT', 2200, 5, 1, '新手村長'],
    ['Guard', 'CLEAN_EQUIPMENT', 15000, 3, 0, '守門人'],
  ].map(([item, category, unit, total, filled, buyer], i) => ({
    id: 2000 + i, item, category, unit, total, filled, buyer, left: (10 + i * 7) * H, version: 2,
  }));
  const inventory = [
    { idx: 0, item: 'Knife', amount: 1, refine: 0, cards: [] },
    { idx: 1, item: 'Guard', amount: 1, refine: 4, cards: [] },
    { idx: 2, item: 'Main_Gauche', amount: 1, refine: 0, cards: [], equipped: true },
    { idx: 3, item: 'Poring_Card', amount: 7, refine: 0, cards: [] },
    { idx: 4, item: 'Old_Violet_Box', amount: 3, refine: 0, cards: [] },
    { idx: 5, item: 'Oridecon', amount: 12, refine: 0, cards: [] },
    { idx: 6, item: 'Red_Potion', amount: 30, refine: 0, cards: [] },
    { idx: 7, item: 'Wing_Of_Butterfly', amount: 5, refine: 0, cards: [] },
    { idx: 8, item: 'Boots', amount: 1, refine: 0, cards: [], bound: true },
  ];
  const myListings = [
    { id: 1900, item: 'Lunatic_Card', qty: 2, refine: 0, cards: [], unit: 7000, left: 47 * H, state: 'ACTIVE' },
    { id: 1901, item: 'Stiletto', qty: 1, refine: 3, cards: [], unit: 88000, left: 0, state: 'EXPIRED' },
  ];
  const myOrders = [
    { id: 2900, item: 'Mummy_Card', category: 'CARD', unit: 380000, total: 1, filled: 0, left: 55 * H, state: 'ACTIVE' },
  ];
  const mails = [];
  let n = 1;
  for (let i = 0; i < 86; i++)
    mails.push({ id: n++, kind: 'PLAYER', from: ['公會長', '小雨', '風之旅人'][i % 3], title: '今晚一起去打寶嗎', body: '老地方集合，記得帶藍水。', read: true, star: i === 3, at: 1700000000 + i * 3600 });
  mails.push({ id: n++, kind: 'SYSTEM', from: '拍賣場', title: '寄售成交：瘋兔卡片 ×1', body: '單價 7,000 Z × 1\n成交金額 7,000 Z\n成交稅 3%：-210 Z\n實收 6,790 Z', read: false, star: false, at: 1700400000, attach: { zeny: 6790, state: 'UNCLAIMED' } });
  mails.push({ id: n++, kind: 'SYSTEM', from: '拍賣場', title: '購買成功：神之金屬 ×20', body: '單價 3,800 Z × 20\n支付 76,000 Z', read: false, star: false, at: 1700403600, attach: { item: 'Oridecon', amount: 20, state: 'UNCLAIMED' } });
  mails.push({ id: n++, kind: 'SYSTEM', from: '拍賣場', title: '寄售到期退回：雙刃短劍 +3', body: '寄售期限三天已到，物品已退回。上架費不退還。', read: true, star: false, at: 1700407200, attach: { item: 'Stiletto', amount: 1, refine: 3, state: 'UNCLAIMED' } });
  mails.push({ id: n++, kind: 'ADMIN', from: '鬼島傳說營運團隊', title: '維護補償', body: '感謝耐心等候，補償已附上。', read: false, star: true, at: 1700410800, attach: { item: 'White_Potion', amount: 20, state: 'UNCLAIMED' } });
  // Bag: other inventory rows not shown in the auction picker, current and max weight (rAthena units).
  const bag = { maxSlots: 100, otherSlots: 80, weight: 15000, maxWeight: 24000 };
  return { items, listings, orders, inventory, myListings, myOrders, mails, zeny: 1250000, guildLeader: true, bag, me: '測試玩家' };
})();

