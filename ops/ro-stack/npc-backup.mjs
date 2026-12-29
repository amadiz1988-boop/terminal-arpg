// G8L-211 NPC 的備用對話（使用者 12/25）：DeepSeek 餘額用完、逾時、斷線時，用手寫的句子照樣聊完一場，不花錢、不用等。
// 句子在私有檔 <runtime>/npc-chat/backup.json：{ v:1, people:{ 編號:{ 話題:[[心情,話],…], '@名字':[…] } } }。這裡只有找話題和挑句子。
// 話題：[代號, 話題鈕上的字（沒有＝不主動提）, 玩家怎麼講]。由上往下找，先中先用
export const TOPICS = Object.freeze([
  ['bye', '', /再見|掰掰|拜拜|晚安|下次聊|先這樣|(?<![你妳])(?:先|該|要)(?:走|去睡|下線)(?!.*[嗎？?])/],
  ['sorry', '', /對不起|抱歉|不好意思/],
  ['thanks', '', /謝|感恩/],
  ['bad', '我心情不太好', /難過|心情.{0,3}(?:不|差|糟|爛|低落)|不開心|不高興|想哭|沮喪|失戀|被.{0,4}罵|好煩|煩死|生氣|委屈|寂寞|孤單|壓力|傷心/],
  ['good', '我今天很開心', /心情.{0,4}好|開心|高興|快樂|好消息|中獎/],
  ['sleep', '我睡不著', /睡|失眠/],
  ['tired', '我今天好累', /累|疲|想休息|沒力/],
  ['fight', '我剛打完怪回來', /打怪|打完|打輸|打贏|打王|練等|升級|魔物|怪物|狩獵|掛機/],
  ['work', '', /上班|下班|工作|老闆|主管|同事|加班|上課|考試|作業|學校|讀書/],
  ['tree', '這棵樹你喜歡嗎', /世界樹|這棵樹|樹根|樹上|樹下/],
  ['home', '你會想家嗎', /想家|回家|老家|故鄉/],
  ['why', '你怎麼會來這裡', /(?:怎麼|為什麼|為何|幹嘛).{0,4}(?:來|到)(?:這|了)|從哪|哪裡來|哪裡人/],
  ['weather', '今天天氣怎麼樣', /天氣|下雨|太陽|好熱|好冷|幾點|月亮|星星/],
  ['today', '你今天去哪了', /今天.{0,6}(?:去|做|遇|發生|過得|怎)|去哪|去了哪/],
  ['family', '說說你的家人', /家人|爸|媽|兄弟|姊妹|姐妹|哥哥|弟弟|妹妹|姊姊|姐姐|老婆|女兒|小孩/],
  ['love', '你有喜歡的人嗎', /喜歡的人|女朋友|男朋友|女友|男友|戀愛|結婚|告白|暗戀|喜歡我|愛我|愛你|愛妳/],
  ['poring', '你看過波利嗎', /波利/],
  ['fear', '你怕什麼', /怕/],
  ['joke', '說件好玩的事', /笑話|好玩|有趣|故事|搞笑/],
  ['bored', '好無聊喔', /無聊/],
  ['tease', '', /笨|呆|傻|遜|好醜|怪怪的|好凶|好兇|囉嗦|奇怪的人/],
  ['looks', '', /好看|漂亮|帥|可愛|髮型|好美|很美/],
  ['praise', '你好厲害', /厲害|很?棒|好強|很強|溫柔|聰明|佩服|讚|喜歡(?:你|妳)|好人|貼心/],
  ['hate', '你討厭什麼', /討厭|不喜歡/],
  ['food', '你喜歡吃什麼', /吃|喝|餓|點心|麵包|茶|湯|宵夜|早餐|午餐|晚餐/],
  ['dream', '你有什麼夢想', /夢想|願望|想當|將來|未來/],
  ['advice', '可以請教你嗎', /怎麼辦|請教|建議|教我|該不該|問(?:你|妳)/],
  ['skill', '你會什麼本事', /會什麼|本事|武器|專長|技能|擅長/],
  ['like', '你喜歡什麼', /喜歡|興趣|最愛/],
  ['age', '', /幾歲|年紀|生日|多大/],
  ['who', '你是誰呀', /(?:你|妳)是誰|叫什麼|名字|介紹/],
  ['habit', '你平常都做什麼', /平常|平時|每天/],
  ['doing', '你在做什麼', /做什麼|做啥|在幹|在做|幹嘛|忙什麼|在忙/],
  ['again', '', /記得我|又來|又是我|還記得/],
  ['hi', '', /^(?:嗨|哈囉|哈嘍|你好|妳好|您好|安安|嘿|早安|午安|hi|hello)/i],
  ['laugh', '', /哈哈|呵呵|嘻嘻|笑死|^XD|^ww/i],
  ['no', '', /^(?:不|沒有|才不|才沒)/],
  ['yes', '', /^(?:嗯|好|對|是|可以|當然|ok|沒錯|真的)/i],
].map(Object.freeze));
const ALSO = { am: 'hi', pm: 'hi', eaten: 'food' }; // 題庫沒有這題就用相近的
const HOME = new Set(['tree', 'doing', 'weather', 'home']); // 在樹下才說得通的，野外不主動提
export const NEAR = /樹|木屋|長椅|泉水|草地|屋簷/;
const FAR = new Set(['tree', 'why', 'home', 'doing']); // 句子裡有樹下的東西，野外就跳過；玩家自己問起樹、怎麼來的那幾題照說
const SKY = ['sun', 'cloud', 'rain', 'night'], SHORT = new Set(['yes', 'no', 'laugh']), CHIPS = TOPICS.filter(t => t[1]), KEEP = 60;
const ownName = { 娜雅: '娜雅特蕾依', 專員: '回收專員', 隆索特: '隆索特·古奈伊特' };

// ---- 猜得到的日常話（做法照 Hub 動態牆：整句都只由那類詞組成才算；有多講別的、問句、否定都不算，交給模型）----
const FILL = '[啊呀喔哦噢唷耶欸呢啦吧的～~ー、，,。！!？?・.…\\s]', whole = words => new RegExp(`^(?:${words})+$`, 'i');
const BARE = [
  ['am', whole('早安|早上好|早|goodmorning|morning|gm')], ['pm', whole('晚安|goodnight|gn')],
  ['hi', whole('嗨|哈囉|哈嘍|哈摟|你好|大家好|安安|午安|晚上好|嘿(?!嘿)|在嗎|hi|hello|hey|yo')],
  ['bye', whole('再見|掰|拜拜|bye|88|下次(?:再)?(?:聊|見)|明天見|先這樣|我?(?:先|該|要)+(?:走|閃|忙|去忙|去睡|睡|下線|離開)了?|了|囉')],
  ['thanks', whole('(?:謝|感謝|多謝|感恩|謝謝你|感謝你|thx|thanks?|thankyou|3q)了?')], ['sorry', whole('對不起|抱歉|不好意思|拍謝|sorry|是?我錯了|我的錯')],
  ['laugh', whole('哈|呵|嘻|嘿|ㄏ|w+|lo+l+|ha|he|xd+|笑死|笑爛|好好笑|好笑')], ['yes', whole('嗯|好|ok|okay|對|是|沒錯|了解|知道了|可以|行|原來如此')],
];
const VERY = '你|真|好|很|太|超|也|是|有夠|實在|今天|怎麼|這麼|那麼|了', LOOK = '漂亮|好看|可愛|帥|美|好正', GOOD = '厲害|棒|讚|強|溫柔|聰明|好人|貼心|勇敢|酷|善良';
const NICE = [['looks', new RegExp(`^(?=.*(?:${LOOK}))(?:${LOOK}|${VERY})+$`)], ['praise', new RegExp(`^(?=.*(?:${GOOD}))(?:${GOOD}|${VERY})+$`)]];
const WHAT = '(?:幹嘛|做什麼|幹什麼|幹麻|做啥|忙什麼)', ASKED = [ // 剛好等於這些問法才算
  ['who', '你是?誰|你叫(?:什麼(?:名字)?|啥)|你的?名字(?:是什麼)?|怎麼稱呼你?|自我介紹(?:一下)?'], ['doing', `你?(?:現在)?在${WHAT}`], ['habit', `你(?:平常|平時)都?在?${WHAT}`], ['weather', '(?:今天|現在)?天氣(?:怎樣|怎麼樣|如何|好嗎)'],
  ['like', '你最?喜歡什麼'], ['hate', '你最?討厭什麼'], ['food', '你最?(?:喜歡|愛)吃什麼'], ['fear', '你最?怕什麼'], ['skill', '你會(?:些|做)?什麼'], ['dream', '你(?:有什麼|的)夢想(?:是什麼)?|你有夢想嗎'], ['age', '你?(?:今年)?(?:幾歲|多大)了?'],
  ['eaten', '你?吃(?:飽|飯)?了?(?:沒有?|嗎)'], ['why', '你(?:怎麼|為什麼)會?(?:來|在)這裡?|你從哪裡?來'], ['today', '你今天(?:去(?:了)?哪裡?|做了什麼|過得(?:怎樣|怎麼樣|如何|好嗎))了?'], ['joke', '(?:說|講)個?(?:笑話|好玩的事?)'],
].map(([k, re]) => [k, new RegExp(`^(?:${re})$`)]);
const LOVE = /^[❤🧡💛💚💙💜🖤🤍🤎💕💖💗💓💞💘💝😍🥰😘🤩😻👏👍💯✨🙌]+$/u, GRIN = /^[😀😃😄😁😆😅😂🤣😊🙂😋😜😝😹]+$/u;
// 名字和明星很像的居民（使用者 12/25：可以幽默一下）：第一次被問裝成本人、再追問硬拗露餡、第三次招認是開玩笑並報上自己的名字。p.star：{ as: 玩家會打的名字, say: [三段，每段幾句] }
const STAR = /(?:是|像|當|就).{0,8}(?:明星|藝人|歌手|演員|名人|本人)/, PRESS = /真的|假的|騙|裝|少來|證明|證據|不像|不信|不是|到底|確定|認真|本人|明星|哪有|唬|吹牛|最好是/, OTHER = /喜歡|認識|聽過|看過/;
export function asksStar(p, text, before = '') { // before：他上一句；上一句在裝的時候，「真的假的」「少來」也算追問
  const t = String(text).replaceAll(p.name, '').replace(/[\s，。！？!?~～]/g, ''); if (!p.star || OTHER.test(t)) return false; const as = p.star.as.find(n => t.includes(n));
  return STAR.test(t) || Boolean(as) && (/[你妳您].*[是像叫]/.test(t) || t.length <= as.length + 4) || t.length <= 16 && PRESS.test(t) && p.star.say.flat().some(l => before.startsWith(l[1]));
}
export function quickTopic(text, name = '') {
  const raw = String(text).toLowerCase().replace(/[\ufe0f\u200d\s]/g, ''), bare = raw.replace(/\p{Extended_Pictographic}|[\u{1f3fb}-\u{1f3ff}]/gu, '');
  if (!bare) return LOVE.test(raw) ? 'praise' : GRIN.test(raw) ? 'laugh' : null; // 哭臉、生氣臉交給模型
  let s = bare.replace(/[妳您]/g, '你'); if (name) s = s.replaceAll(name, ''); const said = s.replace(new RegExp(FILL, 'g'), '');
  if (!said) return /[喔哦噢]/.test(s) && !/[？?]/.test(s) ? 'yes' : null; if (said.length > 16) return null;
  if (/^[了囉]+$/.test(said)) return null; const hit = BARE.find(([, re]) => re.test(said)) ?? NICE.find(([, re]) => re.test(said)) ?? ASKED.find(([, re]) => re.test(said)); if (!hit) return null;
  return ['yes', 'thanks', 'sorry', 'laugh', 'bye'].includes(hit[0]) && /[？?]/.test(s) ? null : hit[0]; // 「好？」「好笑？」是在問
}

// ---- 是不是同一種問題（重用說過的回答，npc-answers.mjs）----
// 比 quickTopic 寬：整句拆成認得的詞，有一個詞不認得（他、也、今天、為什麼喜歡…）就回 null 交給模型；認得的詞湊出來的意思剛好是下面其中一題才算
const WORDS = [ // 先長後短；第二格 ''＝不影響意思
  ['(?:可以|能不能|可不可以|能)?(?:告訴|跟|和)我(?:說說?|講講?|聊聊?|分享)?(?:一下)?|說說看?|說來聽聽|(?:想|好奇|方便)?(?:請問|問)(?:一下)?|好奇|偷偷', 'ASK'], ['興趣|嗜好|愛好', 'HOBBY'], ['夢想|願望|心願', 'DREAM'], ['專長|本事|本領|技能|拿手|擅長|絕活', 'SKILL'], ['幾歲|多大|年紀|歲數', 'AGE'], ['名字|怎麼稱呼|如何稱呼|叫', 'NAME'], ['工作|職業|行業|做什麼的$|做哪一?行|靠什麼(?:賺錢|維生|過活|過日子|吃飯)', 'JOB'], ['從哪裡?來|哪裡?來|哪裡人|來自哪裡?|(?:老家|故鄉|家鄉)(?:是|在)哪裡?', 'FROM'],
  ['為什麼|為何|怎麼會?', 'WHY'], ['來|跑來|搬來', 'COME'], ['這裡|這邊', 'HERE'], ['平常|平時|通常|平日|(?:沒事|有空|閒著|休息)的?(?:時候|時)', 'USUAL'], ['幹嘛|幹麻', 'DO WHAT'], ['日子怎麼過|怎麼過日子', 'LIFE'], ['在', 'AT'], ['喜歡|最愛|愛', 'LIKE'], ['討厭', 'HATE'], ['害怕|怕', 'FEAR'], ['食物|料理|美食|點心|吃', 'EAT'], ['飲料|喝', 'DRINK'], ['什麼|啥|哪些|哪一?種|哪一?樣', 'WHAT'], ['誰|哪位', 'WHO'], ['嗎|有沒有', 'YN'], ['做|幹', 'DO'], ['會', 'CAN'],
  ['東西|事情|的事|到底|自己|都|你|最|是|有|的|呢|那|欸|些|一下|了|啊|呀', ''],
].map(([re, k]) => [new RegExp(`^(?:${re})`), k]);
const KINS = new Map(Object.entries({ food: ['EAT LIKE WHAT'], drink: ['DRINK LIKE WHAT'], like: ['LIKE WHAT'], hobby: ['DO LIKE WHAT', 'HOBBY WHAT', 'HOBBY YN'], hate: ['HATE WHAT'], hatefood: ['EAT HATE WHAT'], fear: ['FEAR WHAT'], skill: ['SKILL WHAT', 'CAN WHAT', 'CAN DO WHAT', 'CAN SKILL WHAT', 'DO SKILL WHAT'], dream: ['DREAM WHAT', 'DREAM YN'], age: ['AGE'], who: ['WHO', 'NAME WHAT', 'NAME'], habit: ['DO USUAL WHAT', 'AT DO USUAL WHAT', 'LIFE USUAL'], job: ['JOB', 'JOB WHAT', 'AT JOB WHAT', 'DO JOB WHAT'], from: ['FROM'], why: ['COME HERE WHY'] }).flatMap(([key, L]) => L.map(l => [l, key])));
export function kinOf(text, name = '') {
  let s = String(text).toLowerCase().replace(/[妳您]/g, '你'); if (name) s = s.replaceAll(name, ''); s = s.replace(/[\p{P}\p{S}\s\ufe0f\u200d]/gu, '').replace(/(?:[啊呀喔哦噢唷耶啦吧]|哈哈+)+$/, ''); if (!s || s.length > 24) return null;
  const got = new Set(); while (s) { const hit = WORDS.map(([re, k]) => [re.exec(s)?.[0] ?? '', k]).reduce((a, b) => (b[0].length > a[0].length ? b : a)); if (!hit[0]) return null; for (const k of hit[1].split(' ')) got.add(k); s = s.slice(hit[0].length); }
  got.delete(''); if (got.delete('ASK') && got.size > 1) got.delete('YN'); // 「可以跟我說你怕什麼嗎」的「嗎」是客氣
  if (['LIKE', 'HATE', 'HOBBY', 'JOB'].some(k => got.has(k))) got.delete('USUAL'); // 「平常喜歡吃什麼」就是「喜歡吃什麼」；「平常吃什麼」不是
  return KINS.get([...got].sort().join(' ')) ?? null;
}

// ---- 玩家不想聊了（使用者 12/26：要識相）----
// 回 'mad'（罵人、趕人、嫌煩）、'no'（不想聊）、'bye'（道別）或 ''。只認說得很明白的；拿不準的交給模型（回話時一起給 leave）。before：他上一句，問句後面單單一個「不要」是在回答。
const PLEA = /不要(?:停|走|離開|不理)|你可以.*跟著我|(?<!給我|你)別(?:停|走(?!過來|近)|離開)|開玩笑|騙你的|(?:不要|別)跟我客氣/; // 這些是留人
const THIRD = /[他她牠它]|老闆|同事|客人|朋友|有人|別人|怪物|魔物|波利|同學|老師|爸|媽|哥|姊|弟|妹|小孩|狗|貓/; // 在講別人
const MAD = /滾(?:開|啦|蛋|遠|$)|^滾(?!動|輪|筒)|閃邊|走開|閉嘴|別吵|不要吵|(?:別|不要)(?:再|一直|來|再來)*煩我|離我遠|(?:別|不要)(?:再|一直)*(?:跟著|纏著|跟(?!我)|纏)我|(?:別|不要)(?:再|來)*理我|(?:一直|幹嘛|別再).{0,2}(?:纏|跟)著我|你(?:真的|真|很|好|超|太|有夠|怎麼這麼|怎麼那麼)*煩(?!惱)|煩死(?:人)?了你|(?:討厭|受不了)你|你(?:真的|真|很|好|超|太|有夠)+(?:討厭|吵)|你(?:可以|快|給我|趕快)+(?:走|離開|滾)|^(?:快|趕快|給我)?走(?:啊|啦)?$|^你走$|^你?(?:這|是|這個)*(?:白[痴癡]|智障|神經病|有病|垃圾|混蛋|王八蛋)$|去死/;
const TALKING = '(?:聊天?|說話|講話|談|理你|搭理你|跟你(?:聊天?|說話?|講話?|談)|和你(?:聊天?|說話?|講話?|談)|繼續聊?)', STOP = new RegExp(`(?:不想|不要|不用|沒心情|懶得|沒空|沒時間|沒興趣|不方便|不|別)(?:再|繼續|跟我|跟你|和你|一直)*${TALKING}(?:下去)?了?$`);
const PLAIN = /^(?:我|現在|今天|真的|就|先|都)*(?:不要|不用|不必|不需要|免|不了|算了|沒空|很忙|在忙|沒興趣|沒時間|到此為止|夠|停)了?(?:謝謝|不要|不用|算了|不了|沒空)*了?$|^(?:謝謝|抱歉|不好意思)(?:不要|不用|不必|不了|沒空|沒興趣)了?$|讓我(?:一個人)?(?:靜一?靜|安靜)|想(?:要)?(?:一個人|自己)(?:靜|待|安靜)|^(?:我)?想靜一?靜|(?:先|就)(?:聊|說)?到(?:這|此)|^(?:抱歉|不好意思|我)*(?:在)?趕時間/;
const HINT = new RegExp([ // 拐彎說的
  '(?:你|^)(?:可以|能不能|可不可以|要不要|還是|快|就|拜託)*去(?:找|煩|跟).{0,4}(?:別人|其他人|別的人|那位)', '你(?:快)?去(?:旁邊|那邊|別的地方|別處|忙你)', '你忙你的', '你(?:真的|真|很|好|太|超)*(?:囉嗦|囉唆|話(?:真|很|好|太)?多)', '(?:你(?:講|說)話?|跟你(?:講|說)話?|跟你聊天?).{0,4}(?:沒意思|(?:很|真|好)無聊|浪費時間|好累|很累|講不通|說不通)', '(?:別|不要)再(?:講|說)(?:話)?了', '(?:別|不要)(?:一直|再)*(?:來)?(?:找我|跟我(?:說話|講話|打招呼))',
  '(?:你|能不能|可不可以|請你?|麻煩)(?:可以|能不能|可不可以|請你?|先|給我)*(?:讓開|離開一下|安靜(?:一下|了)?嗎?$)', '不想(?:被打擾|回你|認識(?:你|新朋友))', '不需要(?:人|你|別人)陪', '(?:饒了|放過)我', '給我.{0,3}空間', '你(?:怎麼)?還(?:不走|在這)', '沒什麼好(?:說|聊|談)', '聊夠了?沒', '沒有?(?:很|太|那麼)?想(?:跟你)?(?:聊|說話|講話)', '^(?:我)*(?:真的|現在|還)*(?:在忙|有事(?:要忙)?|手上有事|不方便)$', '手上有事', '有(?:別的|其他)?事要(?:忙|做)', '不奉陪', '(?:別|不要)跟過來', '你.{0,4}(?:很|真)(?:的)?(?:很)?(?:盧|打擾)', '沒有?在(?:跟你說話|聽)', '^我?先去忙', '繼續打怪了', '現在不方便', '(?:先)?讓我.{0,2}(?:專心|好好)', '^好了?我要(?:專心|去忙)', '(?:一個人|自己)(?:走走|逛逛?|待著)$', '^改天(?:再(?:說|聊))?', '你可以回去'].join('|'));
export function wantsOut(text, before = '') {
  const s = String(text).replace(/[妳您]/g, '你').replace(/[^\p{L}\p{N}？?]/gu, ''), t = s.replace(/[？?]/g, '').replace(/^(?:欸|誒|喂|那個|好了|好啦|拜託)+/, '').replace(/[啊呀喔哦噢唷耶欸呢啦吧的嘛]+$/, ''), ask = /[？?嗎]/.test(s) || /[嗎嘛]$/.test(t), hint = !THIRD.test(t.replace(/別人|其他人|新朋友/g, '')) && !/^我(?:是不是|會不會|很|好|話)|想.{0,3}找你|一起/.test(t) && HINT.test(t);
  if (quickTopic(text) === 'bye') return 'bye'; if (!t || t.length > 30 || PLEA.test(t)) return ''; const us = /[你我]/.test(t) && !THIRD.test(t);
  if (MAD.test(t) && !THIRD.test(t) && !/^(?:你|為什麼|是不是)?.{0,3}(?:叫|要|想)我(?:走|滾)/.test(t) && !(ask && /^(?:你|我)(?:是不是|會不會|有沒有|會|很|好)/.test(t))) return 'mad';
  if (hint) return 'no'; if (ask) return ''; // 「你不想聊嗎」「不要嗎」是在問他
  if (STOP.test(t) && !/^(?:你|你們|大家|是你|如果|要是|為什麼)/.test(t) && !THIRD.test(t)) return 'no';
  if (PLAIN.test(t) && !(/[？?]\s*$/.test(before) && t.length <= 4) && (us || t.length <= 12)) return 'no';
  return '';
}

export function topicOf(text, people) {
  const t = String(text), who = people.find(p => t.includes(p.name)) ?? people.find(p => Object.entries(ownName).some(([k, v]) => v === p.name && t.includes(k)));
  if (who) return '@' + who.name;
  const hit = TOPICS.find(([key, , re]) => re.test(t) && !(SHORT.has(key) && key !== 'laugh' && t.length > 8)); return hit?.[0] ?? null;
}
export const chipFor = name => `你和${name}熟嗎`;
export const NEED = Object.freeze([...TOPICS.map(t => t[0]).filter(k => k !== 'bye' && k !== 'weather'), ...SKY, 'other', 'huh']);
// 一般居民（人物表 short）只寫常用的 20 題；其他題用相近的一題回，話題鈕和「猜得到的話」只用他自己有寫的
const LIKE = { sorry: 'thanks', fight: 'tired', work: 'tired', sleep: 'tired', home: 'why', family: 'habit', love: 'praise', looks: 'praise', bored: 'joke', laugh: 'joke', tease: 'huh', dream: 'like', yes: 'like', no: 'like', skill: 'habit', other: 'habit', age: 'who', again: 'hi', sun: 'tree', cloud: 'tree', rain: 'tree', night: 'tree' };
export const CORE = Object.freeze(NEED.filter(k => !LIKE[k]));
export const LOCAL = Object.freeze(['hi', 'who', 'doing', 'like', 'huh']); // 本地人（人物表 town）自己至少要有這幾題，其他題用那座城共用的一份（題庫 towns）

export function createBackup(file, people, random = Math.random, warn = () => {}) {
  if (file?.v !== 1) throw new Error('format');
  let tape = null; const roll = () => (tape ? tape() : random()); // tape：先擲好、之後照著重播的骰子
  const recent = new Map(), pick = L => L[Math.min(L.length - 1, Math.floor(roll() * L.length))]; // 帳號:角色 → 最近講過的話，只在記憶體
  const words = new Map(); // 逐人判斷：題庫缺了誰，只有他沒有備用對話；題庫多出來的人不管。分批上人時題庫和程式不必同時換
  for (const p of people) { const mine = file.people?.[p.id], own = mine && p.town ? { ...(file.towns?.[p.town] ?? file.towns?.['*']), ...mine } : mine, miss = (p.short ? CORE : NEED).filter(k => !own?.[k]?.length); if (p.town) miss.push(...LOCAL.filter(k => !mine?.[k]?.length)); if (miss.length) warn('npc backup missing', `${p.id} ${miss.slice(0, 3).join(' ')}`); else words.set(p.id, own); }
  if (!words.size) throw new Error('nobody');
  function memory(chat) { return chat.backup ??= { said: new Set(), topics: new Set() }; }
  // 挑一句：這場說過的不再說，最近幾場說過的先避開；這題說完了就換下一題
  const linesOf = (p, chat, k) => (words.get(p.id)[k] ?? words.get(p.id)[LIKE[k]] ?? []).filter(l => !memory(chat).said.has(l[1]) && !(chat.field && !FAR.has(k) && NEAR.test(l[1])));
  function take(p, chat, keys, account) {
    const m = memory(chat), key = `${account}:${p.id}`, old = recent.get(key) ?? [];
    for (const k of keys) { const left = linesOf(p, chat, k); if (!left.length) continue;
      const fresh = left.filter(l => !old.includes(l[1])), got = pick(fresh.length ? fresh : left); m.said.add(got[1]); m.topics.add(k);
      recent.delete(key); recent.set(key, [...old.filter(t => t !== got[1]), got[1]].slice(-KEEP)); if (recent.size > 2000) recent.delete(recent.keys().next().value); return { mood: got[0], text: got[1] }; }
    return null;
  }
  function opening(p, chat, account) { // 他先開口：從好幾題裡挑最近沒說過的，免得每次都一樣
    const all = chat.field && !p.town ? ['today', 'habit', 'joke'] : ['doing', 'today', 'habit', 'poring', 'joke', 'tree', ...(p.town ? ['hi'] : [])].filter(k => file.people[p.id][k]?.length), from = Math.min(all.length - 1, Math.floor(roll() * all.length)), keys = [...all.slice(from), ...all.slice(0, from)], old = recent.get(`${account}:${p.id}`) ?? [];
    return take(p, chat, [keys.find(k => words.get(p.id)[k].some(l => !old.includes(l[1]))), ...keys].filter(Boolean), account);
  }
  function star(p, chat, c) {
    if (!c.msg || chat.care || !asksStar(p, c.msg, chat.turns?.findLast(t => t.npc)?.text)) return null; const m = memory(chat), key = `${c.account}:${p.id}`, old = recent.get(key) ?? [];
    const left = p.star.say[Math.min(m.star ?? 0, 2)].filter(l => !m.said.has(l[1])), fresh = left.filter(l => !old.includes(l[1])); if (!left.length) return null; // 都招認完了還問：交給模型
    const [mood, text] = pick(fresh.length ? fresh : left); m.star = (m.star ?? 0) + 1; m.said.add(text); recent.set(key, [...old.filter(t => t !== text), text].slice(-KEEP)); return { mood, text: c.last ? text + pick(p.bye) : text };
  }
  // 平常（DeepSeek 正常）時：猜得到的話就用題庫回，回 null ＝交給模型
  function quick(p, chat, c) {
    if (!c.msg) return chat.field ? null : reply(p, chat, { ...c, topic: 'open' });
    const joke = star(p, chat, c); if (joke) return joke;
    const at = quickTopic(c.msg, p.name), m = memory(chat), before = chat.turns.findLast(t => t.npc)?.text ?? ''; if (!at) return null;
    if (at === 'bye') return reply(p, chat, { ...c, topic: at }); if (chat.care || (chat.fixed ?? 0) >= 2) return null; // 難過的時候、已經連兩句固定句
    if (['hi', 'am', 'pm'].includes(at) && chat.nth > 2) return null; if (['yes', 'laugh'].includes(at) && /[？?]/.test(before)) return null; // 他剛問了問題，這是在回答
    if (at === 'who' && /叫|名字|稱呼/.test(c.msg) && !linesOf(p, chat, at).every(l => l[1].includes(p.name))) return null; // 問名字就要報名字：存好的句子沒有就交給模型
    if (chat.field && HOME.has(at)) return null; const key = at === 'weather' ? c.sky : at, today = at === 'today' && (c.today ?? []).some(s => !m.said.has(s));
    return today || (words.get(p.id)[key] && linesOf(p, chat, key).length) ? reply(p, chat, { ...c, topic: at }) : null; // 這題的句子說完了
  }
  function chips(p, chat) { // 三顆還沒聊過的話題；其中一顆問他認識的人
    const m = memory(chat), own = words.get(p.id), names = Object.keys(own).filter(k => k[0] === '@' && !m.topics.has(k)), L = CHIPS.filter(([k]) => (own[k] || k === 'weather' && own.sun) && !m.topics.has(k) && !m.asked?.has(k) && !(chat.field && HOME.has(k))).map(t => t[1]), out = [];
    if (names.length && roll() < 0.5) out.push(chipFor(pick(names).slice(1))); while (out.length < 3 && L.length) out.push(...L.splice(Math.min(L.length - 1, Math.floor(roll() * L.length)), 1)); return out;
  }
  // c：{ msg（空＝他先開口）, last, sky: sun｜cloud｜rain｜night, today: 今天的見聞, account }
  function reply(p, chat, c) {
    const joke = star(p, chat, c); if (joke) return joke;
    const m = memory(chat), at = c.topic ?? (c.msg ? quickTopic(c.msg, p.name) ?? topicOf(c.msg, people) : 'open'), rest = ['huh', 'joke', 'habit', 'like', 'dream', 'today']; (m.asked ??= new Set()).add(at);
    const say = keys => take(p, chat, [...keys, ...rest], c.account) ?? { mood: 'calm', text: pick(p.say.fallback) };
    const story = () => { const key = `${c.account}:${p.id}`, old = recent.get(key) ?? [], left = (c.today ?? []).filter(s => !m.said.has(s)), text = left.find(s => !old.includes(s)) ?? (at === 'today' ? left[0] : null); // 他自己提起時，前幾場講過的就不再講
      if (!text) return null; m.said.add(text); m.topics.add('today'); recent.set(key, [...old.filter(t => t !== text), text].slice(-KEEP)); return { mood: 'calm', text }; };
    let out;
    if (chat.care && !['thanks', 'sleep', 'tired', 'family', 'bye'].includes(at)) out = say(['bad', 'tired', 'sleep']); // 剛說過很難過的話：不開玩笑
    else if (at === 'open') out = story() ?? opening(p, chat, c.account);
    else if (at === 'bye') return { text: pick(p.bye), mood: 'calm', end: true };
    else if (at === 'today') out = story() ?? say(['today']);
    else if (at === 'doing' && chat.field) out = say(['habit']); // 在野外：他在做什麼那幾句都是樹下的事
    else if (at === 'weather') out = say([c.sky]);
    else if (at?.[0] === '@') out = at === '@' + p.name ? say(['who']) : say([at, 'other']);
    else out = say(at ? [at, ALSO[at]].filter(Boolean) : []);
    if (SHORT.has(at) && !chat.care && !c.last && !p.only && !/[？?]|換你|你說|你想/.test(out.text)) { const more = story() ?? take(p, chat, ['joke', 'today', 'poring', 'habit', 'like'], c.account); if (more && (out.text + more.text).length <= 80) out = { ...more, text: out.text + more.text }; } // 只應一聲的時候，他自己接著講
    return c.last ? { ...out, text: out.text + pick(p.bye) } : out;
  }
  // 畫面上的話題鈕按下去他會說什麼：先算一次、什麼都不留下，只記住擲出的點數；真的按了就照這些點數挑，會是同一句（提前載的錄音才不會白載）
  function ahead(p, chat, c, plain) {
    const real = memory(chat), key = `${c.account}:${p.id}`, old = recent.get(key), rolls = []; let out;
    chat.backup = { ...real, said: new Set(real.said), topics: new Set(real.topics), ...(real.asked && { asked: new Set(real.asked) }) }; tape = () => { rolls.push(random()); return rolls.at(-1); };
    try { out = (plain ? reply : quick)(p, chat, c); } finally { tape = null; chat.backup = real; if (old) recent.set(key, old); else recent.delete(key); }
    if (out) (chat.ahead ??= new Map()).set(c.msg, rolls); return out;
  }
  const again = fn => (p, chat, c) => { const rolls = chat.ahead?.get(c.msg); if (c.msg) chat.ahead = null; if (!rolls) return fn(p, chat, c); let i = 0; tape = () => rolls[i++] ?? random(); try { return fn(p, chat, c); } finally { tape = null; } };
  return { reply: again(reply), chips, quick: again(quick), ahead, has: id => words.has(id) };
}
