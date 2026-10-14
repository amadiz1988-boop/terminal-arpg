(() => {
'use strict';
// Hunt Settings V3 isolated preview. Local state only: no API, no command, no Production write.
const KEY = 'ghost-island.hunt-settings-v3.preview';
const I = (n) => '/ro/client/items/' + n + '.png';
const S = (n) => '/ro/client/skills/' + n + '.png';

const JOBS = [['swordman','劍士'],['archer','弓箭手'],['acolyte','服事'],['mage','魔法師'],['gunslinger','槍手']];
const AMMO = { archer: { icon: I('Arrow'), name: '箭矢' }, gunslinger: { icon: I('Bullet'), name: '子彈' } };
const SKILLS = {
  swordman: [{ id:'SM_BASH', name:'狂擊', max:10 }, { id:'SM_MAGNUM', name:'怒爆', max:10 }, { id:'SM_PROVOKE', name:'挑釁', max:10 }],
  archer: [{ id:'AC_DOUBLE', name:'二連矢', max:10 }],
  acolyte: [],
  mage: [{ id:'MG_FIREBOLT', name:'火箭術', max:10 }, { id:'MG_COLDBOLT', name:'冰箭術', max:10 }, { id:'MG_SOULSTRIKE', name:'聖靈召喚', max:10 }],
  gunslinger: [],
};
const SELF = {
  swordman: [], archer: [{ id:'AC_CONCENTRATION', name:'心神凝聚', kind:'buff' }],
  acolyte: [{ id:'AL_HEAL', name:'治癒術', kind:'heal' }, { id:'AL_BLESSING', name:'天使之賜福', kind:'buff' }, { id:'AL_INCAGI', name:'加速術', kind:'buff' }, { id:'AL_ANGELUS', name:'天使之障壁', kind:'buff' }],
  mage: [], gunslinger: [],
};
const DEFAULT_ATTACK = { swordman:[['SM_BASH',5,30,true]], archer:[['AC_DOUBLE',10,20,true]], acolyte:[], mage:[['MG_FIREBOLT',5,10,true],['MG_COLDBOLT',5,10,false]], gunslinger:[] };
const DEFAULT_SELF = { swordman:[], archer:[['AC_CONCENTRATION',0,false]], acolyte:[['AL_HEAL',60,true],['AL_BLESSING',0,true],['AL_INCAGI',0,true]], mage:[], gunslinger:[] };

const SHOP = [
  { id:501, name:'紅色藥水', icon:I('Red_Potion'), kind:'heal' },
  { id:502, name:'橙色藥水', icon:null, kind:'heal' },
  { id:503, name:'黃色藥水', icon:null, kind:'heal' },
  { id:504, name:'白色藥水', icon:I('White_Potion'), kind:'heal' },
  { id:645, name:'集中藥水', icon:I('Center_Potion'), kind:'buff' },
  { id:656, name:'覺醒藥水', icon:I('Awakening_Potion'), kind:'buff' },
  { id:657, name:'狂暴藥水', icon:null, kind:'buff' },
  { id:511, name:'綠色藥草', icon:I('Green_Herb'), kind:'cure' },
  { id:517, name:'肉', icon:I('Meat'), kind:'heal' },
  { id:518, name:'蜂蜜', icon:I('Honey'), kind:'heal' },
  { id:526, name:'蜂王乳', icon:I('Royal_Jelly'), kind:'heal' },
  { id:525, name:'萬能藥', icon:I('Panacea'), kind:'cure' },
];
const HOT = [501,502,503,504,645,656,657];
const LOOT = [
  { id:909, name:'傑勒比結晶', icon:I('Jellopy') }, { id:949, name:'羽毛', icon:I('Feather') },
  { id:935, name:'殼', icon:I('Shell') }, { id:4001, name:'波利卡片', icon:I('Poring_Card') },
  { id:4002, name:'綠棉蟲卡片', icon:I('Fabre_Card') }, { id:507, name:'紅色藥草', icon:I('Red_Herb') },
  { id:510, name:'藍色藥草', icon:I('Blue_Herb') }, { id:508, name:'黃色藥草', icon:I('Yellow_Herb') },
];
const MAP = { name:'普隆德拉南方原野', monsters:[['波利','attack'],['綠棉蟲','attack'],['小雞','attack'],['天使波利（BOSS）','avoid']] };

function defaults(job) {
  return {
    job,
    combat: {
      style:'auto', potionHp:50, potionOrder:'cheap',
      butterfly:{ on:true, hp:20 }, flyMob:{ on:true, count:3 }, flySearch:{ on:true, wait:5 }, bossAvoid:true,
      deathGuard:{ on:true, count:3, window:10 },
      buffs:{ 645:false, 656:false, 657:false },
      skills: DEFAULT_ATTACK[job].map(([id,lv,sp,on]) => ({ id, lv, sp, on })),
      self: DEFAULT_SELF[job].map(([id,hp,on]) => ({ id, hp, on })),
      spEmpty:'attack', preferAggro:true, noKs:true, chase:20,
      monsters: Object.fromEntries(MAP.monsters),
      party:{ role:'auto', follow:false, assist:false, supportOnly:false, noFlySearch:true },
    },
    supply: {
      enabled:true, potionBelow:10, weightOn:true, weight:80,
      buy:{ 501:100, 502:0, 503:0, 504:0, 645:0, 656:0, 657:0 },
      storeLoot:true,
      keepExtra:[], cat:{ etc:'store', mat:'store', equip:'store', card:'store' },
      slotOn:true, slots:95, withdrawFirst:false,
    },
  };
}

const params = new URLSearchParams(location.search);
const ui = { tab: params.get('tab') === 'supply' ? 'supply' : 'combat', adv: { combat: params.get('adv') === '1', supply: params.get('adv') === '1' } };
let state; let saved;
function boot() {
  const job = JOBS.some(([k]) => k === params.get('job')) ? params.get('job') : 'swordman';
  let stored = null;
  if (!params.has('job')) { try { stored = JSON.parse(localStorage.getItem(KEY) || 'null'); } catch { stored = null; } }
  state = stored && stored.combat ? stored : defaults(job);
  saved = JSON.stringify(state);
}

const get = (path) => path.split('.').reduce((o, k) => o?.[k], state);
function set(path, value) {
  const keys = path.split('.'); const last = keys.pop();
  keys.reduce((o, k) => o[k], state)[last] = value;
}
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;' }[c]));
const TAG = { ok:'<span class="tag ok">已接通</span>', wire:'<span class="tag wire">待接通</span>', plan:'<span class="tag plan">規劃中</span>' };

const ico = (src, sym) => src ? '<span class="ico"><img src="' + src + '" alt="" onerror="this.parentNode.classList.add(\'empty\');this.remove()"></span>'
  : sym ? '<span class="ico sym">' + sym + '</span>' : '<span class="ico empty" title="無原廠圖示"></span>';
function row({ icon, sym, title, sub = '', tag = '', ctl = '', below = '', cls = '' }) {
  return '<div class="row' + (below ? ' stack' : '') + (cls ? ' ' + cls : '') + '">' + ico(icon, sym) +
    '<div class="txt"><b>' + title + tag + '</b>' + (sub ? '<small>' + sub + '</small>' : '') + '</div>' +
    '<div class="ctl">' + ctl + '</div>' + (below ? '<div class="below">' + below + '</div>' : '') + '</div>';
}
const sw = (k) => '<label class="sw"><input type="checkbox" data-k="' + k + '"' + (get(k) ? ' checked' : '') + '><span></span></label>';
function slider(k, min, max, step, unit) {
  const v = get(k); const p = ((v - min) / (max - min)) * 100;
  return '<div class="slider"><input type="range" data-k="' + k + '" data-unit="' + unit + '" min="' + min + '" max="' + max + '" step="' + step + '" value="' + v + '" style="--p:' + p + '%"><span class="val">' + v + unit + '</span></div>';
}
const stepper = (k, min, max, step, unit = '') => '<div class="step"><button type="button" data-step="-' + step + '" data-k="' + k + '" data-min="' + min + '" data-max="' + max + '" aria-label="減少">−</button><output>' + get(k) + unit + '</output><button type="button" data-step="' + step + '" data-k="' + k + '" data-min="' + min + '" data-max="' + max + '" aria-label="增加">＋</button></div>';
const seg = (k, opts) => '<div class="seg inline" role="radiogroup">' + opts.map(([v, l]) => '<button type="button" role="radio" data-k="' + k + '" data-v="' + v + '" data-n="' + (typeof v === 'number' ? 1 : 0) + '" aria-checked="' + (get(k) === v) + '">' + l + '</button>').join('') + '</div>';
const chips = (k, opts) => '<div class="chips">' + opts.map(([v, l]) => '<button type="button" class="chip" data-k="' + k + '" data-v="' + v + '" data-n="' + (typeof v === 'number' ? 1 : 0) + '" aria-pressed="' + (get(k) === v) + '">' + l + '</button>').join('') + '</div>';
const group = (label, tag = '') => '<div class="group-label">' + label + tag + '</div>';
const win = (title, small, body) => '<section class="glass win"><div class="titlebar"><span>' + title + '</span><small>' + small + '</small></div><div class="win-body">' + body + '</div></section>';
const adv = (tab, small, body) => '<details class="glass win" data-adv="' + tab + '"' + (ui.adv[tab] ? ' open' : '') + '><summary class="titlebar"><span>進階設定 <small>' + small + '</small></span></summary><div class="win-body">' + body + '</div></details>';
const shop = (id) => SHOP.find((x) => x.id === Number(id));
const skillMeta = (id) => [...Object.values(SKILLS).flat(), ...Object.values(SELF).flat()].find((s) => s.id === id);

function combatPanel() {
  const c = state.combat; const job = state.job;
  const general = [
    group('戰鬥方式'),
    row({ sym:'⚔', title:'攻擊方式', tag:TAG.ok, sub:'依職業自動選擇普攻或技能', below: seg('combat.style', [['auto','依職業自動'],['normal','只用普攻'],['skill','技能優先']]) }),
    group('回復'),
    row({ icon:I('Red_Potion'), title:'HP 低於時喝藥水', tag:TAG.ok, sub:'背包中能喝的回復藥水都會使用', below: slider('combat.potionHp', 10, 90, 5, '%') }),
    row({ sym:'⇅', title:'藥水使用順序', tag:TAG.wire, below: seg('combat.potionOrder', [['cheap','先喝便宜的'],['strong','先喝回復多的']]) }),
    group('脫離與找怪'),
    row({ icon:I('Wing_Of_Butterfly'), title:'HP 危急時用蝴蝶翅膀', tag:TAG.wire, sub:'回世界樹補給後自動返回', ctl: sw('combat.butterfly.on'), below: c.butterfly.on ? slider('combat.butterfly.hp', 5, 50, 5, '%') : '' }),
    row({ icon:I('Wing_Of_Fly'), title:'被圍攻時用蒼蠅翅膀', tag:TAG.wire, sub:'同時攻擊我的怪物達到數量', ctl: sw('combat.flyMob.on'), below: c.flyMob.on ? stepper('combat.flyMob.count', 2, 8, 1, ' 隻') : '' }),
    row({ icon:I('Wing_Of_Fly'), title:'用蒼蠅翅膀找怪', tag:TAG.ok, sub:'附近沒有怪物時瞬移', ctl: sw('combat.flySearch.on'), below: c.flySearch.on ? chips('combat.flySearch.wait', [[3,'等 3 秒'],[5,'等 5 秒'],[10,'等 10 秒']]) : '' }),
    row({ sym:'☠', title:'遇到 BOSS 自動避開', tag:TAG.wire, sub:'偵測到 BOSS／MVP 立即瞬移', ctl: sw('combat.bossAvoid') }),
    group('死亡處理'),
    row({ sym:'✝', title:'死亡後自動回補', tag:TAG.ok, sub:'回世界樹補給後返回掛機地圖', cls:'locked', ctl:'固定' }),
    row({ sym:'⏸', title:'頻繁死亡時停止掛機', tag:TAG.wire, sub: c.deathGuard.on ? c.deathGuard.window + ' 分鐘內死亡 ' + c.deathGuard.count + ' 次，留在世界樹待機' : '關閉後會一直回補再出發', ctl: sw('combat.deathGuard.on'),
      below: c.deathGuard.on ? stepper('combat.deathGuard.count', 2, 5, 1, ' 次') + chips('combat.deathGuard.window', [[5,'5 分'],[10,'10 分'],[30,'30 分']]) : '' }),
    group('輔助藥水', TAG.wire),
    ...[645, 656, 657].map((id) => row({ icon: shop(id).icon, title: shop(id).name, sub: (state.supply.buy[id] > 0 ? '效果結束自動補喝' : '補給清單數量為 0，開啟後會提示購買'), ctl: sw('combat.buffs.' + id) })),
    '<p class="note">職業能否使用由伺服器判定。戰利品由<b>全伺服器自動拾取</b>，不需設定。</p>',
  ].join('');

  const skills = SKILLS[job];
  const attackRows = c.skills.map((s, i) => {
    const m = skillMeta(s.id);
    return row({ icon:S(s.id), title: m.name + ' Lv ' + s.lv, sub:'SP 高於 ' + s.sp + '% 時施放', ctl: sw('combat.skills.' + i + '.on'),
      below: stepper('combat.skills.' + i + '.lv', 1, m.max, 1) + chips('combat.skills.' + i + '.sp', [[10,'SP 10%'],[30,'30%'],[50,'50%']]) });
  }).join('');
  const selfRows = c.self.map((s, i) => {
    const m = skillMeta(s.id);
    return row({ icon:S(s.id), title:m.name, sub: m.kind === 'heal' ? 'HP 低於 ' + s.hp + '% 時施放' : '狀態消失時重新施放', ctl: sw('combat.self.' + i + '.on'),
      below: m.kind === 'heal' ? chips('combat.self.' + i + '.hp', [[40,'HP 40%'],[60,'60%'],[80,'80%']]) : '' });
  }).join('');
  const canAdd = skills.some((s) => !c.skills.some((x) => x.id === s.id));
  const party = state.combat.party;
  const advanced = [
    group('攻擊技能（由上往下優先）', TAG.ok),
    attackRows || '<p class="note">此職業目前沒有可自動施放的攻擊技能，會使用普攻。</p>',
    canAdd ? '<div class="add-row"><button type="button" class="pill" data-sheet="skill">＋ 加入攻擊技能</button></div>' : '',
    SELF[job].length ? group('自身輔助與回復', TAG.ok) + selfRows : '',
    group('SP 不足時', TAG.wire),
    row({ sym:'◎', title:'技能用不了時', below: seg('combat.spEmpty', [['attack','改用普攻'],['rest','原地休息回 SP']]) }),
    group('目標選擇', TAG.wire),
    row({ sym:'↺', title:'優先反擊攻擊我的怪', ctl: sw('combat.preferAggro') }),
    row({ sym:'✋', title:'不搶其他玩家的怪', ctl: sw('combat.noKs') }),
    row({ sym:'⇢', title:'追擊距離', sub:'超過距離就換目標', below: chips('combat.chase', [[10,'近 10 格'],[20,'中 20 格'],[30,'遠 30 格']]) }),
    group('怪物個別策略 · ' + MAP.name, TAG.wire),
    ...MAP.monsters.map(([name]) => row({ sym:'•', title:name, ctl: seg('combat.monsters.' + name, [['attack','攻擊'],['skip','略過'],['avoid','避開']]) })),
    group('隊伍模式', TAG.plan),
    row({ sym:'◇', title:'隊伍中的定位', cls:'disabled', below: seg('combat.party.role', [['auto','自動'],['dps','輸出'],['support','輔助']]) }),
    row({ sym:'→', title:'跟隨隊長移動', cls:'disabled', ctl: sw('combat.party.follow') }),
    row({ sym:'◎', title:'攻擊隊長的目標', cls:'disabled', ctl: sw('combat.party.assist') }),
    row({ sym:'✚', title:'輔助職業只施放輔助技能', cls:'disabled', ctl: sw('combat.party.supportOnly') }),
    row({ sym:'✈', title:'隊伍中不用蒼蠅翅膀找怪', cls:'disabled', ctl: sw('combat.party.noFlySearch') }),
    '<p class="note">伺服器尚未支援同地圖隊伍協同（治療、Buff、跟隨），先保留位置，開放後才可切換。</p>',
  ].join('');
  return win('一般設定', '新手可直接使用', general) + adv('combat', '技能・目標・隊伍', advanced);
}

function keepList() {
  const s = state.supply; const out = [];
  out.push([I('Wing_Of_Fly'), '蒼蠅翅膀'], [I('Wing_Of_Butterfly'), '蝴蝶翅膀']);
  if (AMMO[state.job]) out.push([AMMO[state.job].icon, AMMO[state.job].name]);
  for (const [id, n] of Object.entries(s.buy)) if (n > 0) out.push([shop(id).icon, shop(id).name]);
  for (const id of [645, 656, 657]) if (state.combat.buffs[id] && !(s.buy[id] > 0)) out.push([shop(id).icon, shop(id).name]);
  return out;
}

function supplyPanel() {
  const s = state.supply; const ammo = AMMO[state.job];
  const buyRows = Object.keys(s.buy).map((id) => {
    const it = shop(id);
    return row({ icon: it.icon, title: it.name, tag: it.kind === 'buff' ? TAG.wire : TAG.ok,
      sub: it.kind === 'heal' ? '回復類：不足會觸發補給' : it.kind === 'buff' ? '輔助類：回世界樹時順便補' : '狀態類：回世界樹時順便補',
      ctl: stepper('supply.buy.' + id, 0, 500, 10) });
  }).join('');
  const keep = keepList().map(([src, n]) => '<span class="chip lock">' + (src ? '<img src="' + src + '" alt="">' : '') + esc(n) + '</span>').join('');
  const general = [
    row({ sym:'⟳', title:'自動回世界樹補給', tag:TAG.ok, sub:'條件達成就補給，完成後回到掛機地圖', ctl: sw('supply.enabled') }),
    group('何時補給'),
    row({ icon:I('Red_Potion'), title:'回復藥水少於', tag:TAG.ok, sub:'紅、橙、黃、白等所有回復藥水合計', below: stepper('supply.potionBelow', 0, 100, 5, ' 瓶') }),
    row({ sym:'⚖', title:'負重達到', tag:TAG.ok, sub:'90% 以上無法攻擊，最高 89%', ctl: sw('supply.weightOn'), below: s.weightOn ? slider('supply.weight', 50, 89, 1, '%') : '' }),
    group('補給清單 · 世界樹商店熱門', TAG.ok),
    buyRows,
    '<div class="add-row"><button type="button" class="pill" data-sheet="buy">＋ 從商店清單加入</button></div>',
    '<p class="note">數量是「補到幾瓶」。價格與 Zeny 以商店結算為準。</p>',
    row({ sym:'Z', title:'Zeny 不足時', tag:TAG.wire, sub:'買不起補給品就停止掛機，留在世界樹待機', cls:'locked', ctl:'待機' }),
    group('固定持有 · 不需購買'),
    row({ icon:I('Wing_Of_Fly'), title:'蒼蠅翅膀', sub:'伺服器配發・不消耗・0 重量', cls:'locked', ctl:'持有 ✓' }),
    row({ icon:I('Wing_Of_Butterfly'), title:'蝴蝶翅膀', sub:'伺服器配發・不消耗・0 重量', cls:'locked', ctl:'持有 ✓' }),
    ammo ? row({ icon: ammo.icon, title: ammo.name, sub:'不消耗・0 重量・至少持有 1 個並裝備', cls:'locked', ctl:'已裝備 ✓' }) : '',
    group('戰利品'),
    row({ sym:'▣', title:'其他戰利品自動存倉', tag:TAG.ok, sub:'回世界樹時一併存入倉庫', ctl: sw('supply.storeLoot') }),
    '<div class="row"><span class="ico sym">✓</span><div class="txt"><b>不存倉（自動保留）</b><small>補給品與戰鬥用品</small></div><div></div><div class="below" style="grid-column:1/-1"><div class="chips">' + keep + '</div></div></div>',
  ].join('');
  const extra = s.keepExtra.map((id) => { const it = LOOT.find((x) => x.id === id); return '<button type="button" class="chip" data-remove-keep="' + id + '" aria-pressed="true"><img src="' + it.icon + '" alt="">' + esc(it.name) + ' ✕</button>'; }).join('');
  const cat = (k, title, opts) => row({ sym:'▤', title, ctl: seg('supply.cat.' + k, opts) });
  const advanced = [
    group('另外不存倉的物品', TAG.ok),
    '<div class="row"><span class="ico sym">＋</span><div class="txt"><b>指定保留</b><small>' + (s.keepExtra.length ? '以下物品留在身上' : '尚未指定') + '</small></div><div class="ctl"><button type="button" class="pill" data-sheet="keep">選擇</button></div>' + (extra ? '<div class="below" style="grid-column:1/-1"><div class="chips">' + extra + '</div></div>' : '') + '</div>',
    group('戰利品分類處理', TAG.wire),
    cat('etc', '雜物', [['store','存倉'],['keep','保留']]),
    cat('mat', '材料', [['store','存倉'],['keep','保留']]),
    cat('equip', '裝備', [['store','存倉'],['keep','保留']]),
    cat('card', '卡片', [['store','存倉'],['keep','保留']]),
    '<p class="note">自動補給只存倉、不販售。要賣東西請自行到商店。</p>',
    group('其他補給條件', TAG.ok),
    row({ sym:'▦', title:'背包物品格數達到', sub:'背包上限 100 格', ctl: sw('supply.slotOn'), below: s.slotOn ? slider('supply.slots', 50, 100, 5, ' 格') : '' }),
    group('補給來源', TAG.plan),
    row({ sym:'⇩', title:'先從倉庫提領再購買', cls:'disabled', ctl: sw('supply.withdrawFirst') }),
  ].join('');
  return win('一般設定', '新手可直接使用', general) + adv('supply', '存倉・背包', advanced);
}

function loop() {
  const steps = [['','設定掛機地圖'],['','需要補給？'],['hub','世界樹補給'],['farm','掛機地圖狩獵'],['','觸發補給'],['hub','回世界樹'],['farm','回掛機地圖 ↺']];
  document.getElementById('loopSteps').innerHTML = steps.map(([c, t], i) => (i ? '<i>›</i>' : '') + '<span class="' + c + '">' + t + '</span>').join('');
  const c = state.combat; const s = state.supply; const parts = [];
  parts.push('HP<b>&lt;' + c.potionHp + '%</b> 喝水');
  if (c.butterfly.on) parts.push('HP<b>&lt;' + c.butterfly.hp + '%</b> 蝴蝶翅膀');
  if (c.deathGuard.on) parts.push(c.deathGuard.window + ' 分內死<b>' + c.deathGuard.count + '</b> 次待機');
  if (s.enabled) {
    parts.push('藥水<b>&lt;' + s.potionBelow + '</b> 瓶或負重<b>' + (s.weightOn ? s.weight + '%' : '不限') + '</b> 回補');
    parts.push('紅水補到<b>' + s.buy[501] + '</b>');
  } else parts.push('<b>不自動補給</b>');
  document.getElementById('loopSummary').innerHTML = parts.join('・') + '<br>手動用彩虹橋去城鎮或世界樹＝<b>待機</b>，可自由使用世界樹功能。';
}

function diffCount() {
  const a = JSON.parse(saved); let n = 0;
  const walk = (x, y) => { if (typeof x !== 'object' || x === null) { if (x !== y) n++; return; }
    const keys = new Set([...Object.keys(x), ...Object.keys(y || {})]); for (const k of keys) walk(x[k], y?.[k]); };
  walk(state, a); return n;
}
function refreshMeta() {
  loop();
  const n = diffCount(); const bar = document.querySelector('.savebar');
  bar.classList.toggle('dirty', n > 0);
  document.getElementById('dirtyNote').textContent = n ? '已變更 ' + n + ' 項，尚未儲存' : (saved === JSON.stringify(defaults(state.job)) ? '目前為預設設定' : '設定已儲存（僅此瀏覽器）');
}
function render() {
  document.querySelectorAll('#mainTabs button').forEach((b) => b.setAttribute('aria-selected', String(b.dataset.tab === ui.tab)));
  document.getElementById('jobPicker').innerHTML = JOBS.map(([k, l]) => '<button type="button" role="radio" data-job="' + k + '" aria-checked="' + (state.job === k) + '">' + l + '</button>').join('');
  document.getElementById('panel').innerHTML = ui.tab === 'combat' ? combatPanel() : supplyPanel();
  refreshMeta();
}

function openSheet(kind) {
  const sheet = document.getElementById('sheet'); const body = document.getElementById('sheetBody');
  let title = ''; let rows = '';
  if (kind === 'skill') {
    title = '加入攻擊技能';
    rows = SKILLS[state.job].map((m) => { const on = state.combat.skills.some((x) => x.id === m.id);
      return '<button type="button" class="pick" data-pick-skill="' + m.id + '">' + row({ icon:S(m.id), title:m.name, sub:'最高 Lv ' + m.max, ctl:'<span class="check' + (on ? ' on' : '') + '">' + (on ? '✓' : '') + '</span>' }) + '</button>'; }).join('');
  } else if (kind === 'buy') {
    title = '世界樹商店 · 補給品';
    rows = SHOP.map((it) => { const on = it.id in state.supply.buy;
      return '<button type="button" class="pick" data-pick-buy="' + it.id + '">' + row({ icon:it.icon, title:it.name, sub: it.kind === 'heal' ? '回復類' : it.kind === 'buff' ? '輔助類' : '狀態類', ctl:'<span class="check' + (on ? ' on' : '') + '">' + (on ? '✓' : '') + '</span>' }) + '</button>'; }).join('');
  } else {
    title = '選擇不存倉物品';
    rows = LOOT.map((it) => { const on = state.supply.keepExtra.includes(it.id);
      return '<button type="button" class="pick" data-pick-keep="' + it.id + '">' + row({ icon:it.icon, title:it.name, sub:'留在身上，不存倉也不販售', ctl:'<span class="check' + (on ? ' on' : '') + '">' + (on ? '✓' : '') + '</span>' }) + '</button>'; }).join('');
  }
  document.getElementById('sheetTitle').textContent = title; body.innerHTML = rows; sheet.hidden = false; sheet.dataset.kind = kind;
}

document.addEventListener('input', (e) => {
  const t = e.target; if (t.type !== 'range') return;
  const v = Number(t.value); set(t.dataset.k, v);
  t.style.setProperty('--p', ((v - t.min) / (t.max - t.min)) * 100 + '%');
  t.nextElementSibling.textContent = v + t.dataset.unit; refreshMeta();
});
document.addEventListener('change', (e) => {
  const t = e.target; if (t.type === 'checkbox' && t.dataset.k) { set(t.dataset.k, t.checked); render(); }
});
document.addEventListener('toggle', (e) => { const d = e.target; if (d.dataset?.adv) ui.adv[d.dataset.adv] = d.open; }, true);
document.addEventListener('click', (e) => {
  const b = e.target.closest('button'); if (!b) return;
  if (b.dataset.tab) { ui.tab = b.dataset.tab; render(); return; }
  if (b.dataset.job) { const keepTab = ui.tab; state = { ...defaults(b.dataset.job) }; saved = JSON.stringify(state); ui.tab = keepTab; render(); return; }
  if (b.dataset.step) { const k = b.dataset.k; const v = Math.min(Number(b.dataset.max), Math.max(Number(b.dataset.min), get(k) + Number(b.dataset.step))); set(k, v); render(); return; }
  if (b.dataset.v !== undefined && b.dataset.k) { set(b.dataset.k, b.dataset.n === '1' ? Number(b.dataset.v) : b.dataset.v); render(); return; }
  if (b.dataset.sheet) { openSheet(b.dataset.sheet); return; }
  if (b.dataset.removeKeep) { state.supply.keepExtra = state.supply.keepExtra.filter((x) => x !== Number(b.dataset.removeKeep)); render(); return; }
  if (b.dataset.pickSkill) { const id = b.dataset.pickSkill; const list = state.combat.skills; const i = list.findIndex((x) => x.id === id);
    if (i >= 0) list.splice(i, 1); else list.push({ id, lv:5, sp:20, on:true }); openSheet('skill'); render(); return; }
  if (b.dataset.pickBuy) { const id = b.dataset.pickBuy; if (id in state.supply.buy) delete state.supply.buy[id]; else state.supply.buy[id] = 0; openSheet('buy'); render(); return; }
  if (b.dataset.pickKeep) { const id = Number(b.dataset.pickKeep); const l = state.supply.keepExtra; const i = l.indexOf(id); if (i >= 0) l.splice(i, 1); else l.push(id); openSheet('keep'); render(); return; }
  if (b.id === 'sheetClose') { document.getElementById('sheet').hidden = true; return; }
  if (b.id === 'resetAll') { state = defaults(state.job); render(); return; }
  if (b.id === 'saveBtn') { saved = JSON.stringify(state); try { localStorage.setItem(KEY, saved); } catch {} refreshMeta(); }
});
document.getElementById('sheet').addEventListener('click', (e) => { if (e.target.id === 'sheet') e.currentTarget.hidden = true; });

boot(); render();
if (params.get('sheet')) openSheet(params.get('sheet'));
if (params.get('demo') === 'dirty') { state.combat.potionHp = 60; state.supply.buy[656] = 20; render(); }
})();
