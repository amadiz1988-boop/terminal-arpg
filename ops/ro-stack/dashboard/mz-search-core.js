// Member-zone search is local to this page. The current catalog—not the search pack—owns visibility.
(() => {
  const base = s => String(s).normalize('NFKC').toLowerCase().replace(/[\s_\p{P}\p{S}]+/gu, '');
  const east = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u;
  // 11/30 繁簡＋日式異體字折疊（髮／发／髪、霊／靈／灵）：對照表 pack.f＝{字: 折疊後} 由建索引時放進搜尋包，沒有就不折疊（舊索引照舊）
  function normalizer(pack) {
    const fold = new Map();
    for (const [k, v] of Object.entries(pack.f || {})) if (typeof v === 'string') fold.set(k, v);
    const norm = fold.size ? s => base(s).replace(/\p{Script=Han}/gu, c => fold.get(c) || c) : base;
    return { norm, uniq: values => [...new Set(values.map(norm).filter(Boolean))] };
  }

  // 11/30 英文 ≤3 字（to、la、ru、yor）不當子字串比，免得在不相干的長字串裡命中；中日文 2 字起照舊
  const longEnough = q => q.length >= (east.test(q) ? 2 : 4);
  function similar(q, s) {
    if (q === s) return 100;
    if (longEnough(q) && s.includes(q)) return 75;
    if (Math.abs(q.length - s.length) > 1 || q.length < (east.test(q) ? 3 : 4)) return 0;
    let i = 0;
    while (q[i] === s[i] && i < q.length && i < s.length) i++;
    if (q.length === s.length) {
      if (q.slice(i + 1) === s.slice(i + 1)) return 55;
      if (q[i] === s[i + 1] && q[i + 1] === s[i] && q.slice(i + 2) === s.slice(i + 2)) return 55;
      // Partial character overlap including a missing/extra prefix or suffix after one shared run.
      const common = new Set([...q].filter(c => s.includes(c))).size;
      return east.test(q) && common >= Math.max(2, q.length - 1) ? 45 : 0;
    }
    return (q.length < s.length ? q.slice(i) === s.slice(i + 1) : q.slice(i + 1) === s.slice(i)) ? 55 : 0;
  }

  const cjkPhrase = /^[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}ー]+$/u;
  // Words that carry no tag of their own (particles, "wearing", "girl"); skipped between or around concepts.
  const fillers = ['穿著', '戴著', '拿著', '抱著', '一個', '一名', '一位', '女孩', '少女', '女生', '女性', '妹子', '女の子',
    '穿', '戴', '拿', '抱', '著', '的', '在', '於', '與', '和', '旁', 'で', 'に', 'の', 'と'].sort((a, b) => b.length - a.length);

  function semanticParser(lexicon, fillers) {
    const lengths = [...new Set([...lexicon.keys()].map(k => k.length))].sort((a, b) => b - a);
    return token => {
      if (token.length > 64 || !cjkPhrase.test(token)) return null;
      const failed = new Set();
      function parse(pos, count) {
        if (pos === token.length) return count ? [] : null;
        const state = pos * 7 + count;
        if (count === 6 || failed.has(state)) return null;
        for (const len of lengths) {
          const end = pos + len;
          if (end > token.length) continue;
          const rules = lexicon.get(token.slice(pos, end));
          if (!rules) continue;
          const rest = parse(end, count + 1);
          if (rest) return [rules, ...rest];
        }
        for (const filler of fillers) if (token.startsWith(filler, pos)) {
          const rest = parse(pos + filler.length, count);
          if (rest) return rest;
        }
        failed.add(state);
        return null;
      }
      return parse(0, 0);
    };
  }

  function readTranslations(pack, norm) {
    const translations = new Map();
    const phrases = [];
    for (const entry of Array.isArray(pack.i) ? pack.i : []) {
      if (!Array.isArray(entry)) continue;
      const [code, values] = entry;
      if (!Number.isSafeInteger(code) || code < 0 || typeof pack.d[code] !== 'string' || !Array.isArray(values)) continue;
      const key = norm(pack.d[code]);
      if (!key) continue;
      for (const value of values) {
        if (typeof value !== 'string' || value.length > 64) continue;
        const word = norm(value);
        if (!word) continue;
        if (!translations.has(word)) translations.set(word, []);
        translations.get(word).push([key]);
        if (/\s/u.test(value)) phrases.push(value);
      }
    }
    return { translations, phrases };
  }

  // 11/30 譯名群：搜尋包 n＝[[線上名, 別名…], …]（dev/mz_build_search.py --aliases，各國譯名、日文、英文、縮寫）。
  // 手寫群（mz-search-terms.json names）優先：包裡群的線上名已在某手寫群→整群併進那個手寫群；
  // 否則只拿掉已屬手寫群的別名。回傳 [正規化後的群, 原字串（給多字詞片語）]。
  function mergeNames(hand, packed, uniq) {
    const groups = hand.map(uniq), raw = hand.flat(), owner = new Map();
    groups.forEach((g, i) => { for (const a of g) if (!owner.has(a)) owner.set(a, i); });
    for (const entry of Array.isArray(packed) ? packed : []) {
      if (!Array.isArray(entry) || entry.length > 64) continue;
      const strings = entry.filter(v => typeof v === 'string' && v.length <= 64), g = uniq(strings);
      if (g.length < 2) continue;
      const home = owner.get(g[0]);
      if (home !== undefined) groups[home] = [...new Set(groups[home].concat(g.filter(a => !owner.has(a))))];
      else {
        const rest = g.filter(a => !owner.has(a));
        if (rest.length >= 2) groups.push(rest);
      }
      raw.push(...strings);
    }
    return [groups, raw];
  }

  // 別名可當字首（刀劍神域 → 刀劍神域 Alicization）：至少 3 字；純拉丁字母要 8 字以上（finalfantasy 可以；SAO 不可帶進 saori、sakura 不可帶進 sakura futaba）
  const prefixOk = a => a.length >= 3 && (a.length >= 8 || !/^[\x00-\x7f]+$/.test(a));
  // 標題（分類名＋角色＋作品）帶到哪些別名群：別名＝標題，或標題以可當字首的別名開頭。用索引查，群再多也不用逐群掃。
  const matchers = new WeakMap();
  function groupsIn(groups, title) {
    let by = matchers.get(groups);
    if (!by) {
      by = new Map();
      groups.forEach((g, i) => { for (const a of g) (by.get(a) || by.set(a, []).get(a)).push(i); });
      matchers.set(groups, by);
    }
    const hit = new Set();
    for (const n of title) for (let k = Math.min(3, n.length); k <= n.length; k++) {
      const a = n.slice(0, k);
      if (k === n.length || prefixOk(a)) for (const i of by.get(a) || []) hit.add(i);
    }
    return [...hit].sort((a, b) => a - b).flatMap(i => groups[i]);
  }

  // 11/29 結果上限（使用者：一千張已經夠看；跟 Google 等一樣只排最相關的前面一批）。超過時陣列帶 .total＝實際符合張數
  const LIMIT = 1000;
  const top = items => { const out = items.slice(0, LIMIT); out.total = items.length; return out; };

  // 11/29 計分引擎（v1 整包與 v2 分份共用同一套，結果必須一模一樣）。featPool＝錯字容忍要比對的標籤字串（v2 用整本詞典，多出來的不影響結果）。
  function engine(cats, pack, terms, featPool, { norm, uniq } = normalizer(pack)) {
    const lookup = new Map();
    for (const c of cats) for (const s of c.subs) for (const it of s.items) {
      if (!lookup.has(it.id)) lookup.set(it.id, { item: { ...it, cat: c.name, sub: s.name }, labels: [] });
      lookup.get(it.id).labels.push(c.name, s.name);
    }
    const concepts = terms.tags.map(([aliases, rules]) => ({ aliases: uniq(aliases), rules: rules.map(uniq) }));
    const alias = new Map(concepts.flatMap(c => c.aliases.map(a => [a, c])));
    const { translations, phrases: translatedPhrases } = readTranslations(pack, norm);
    const lexicon = new Map([...translations].filter(([word]) => word.length >= 2 && cjkPhrase.test(word)));
    for (const [word, concept] of alias) {
      if (word.length >= 2 && cjkPhrase.test(word)) lexicon.set(word, concept.rules);
    }
    for (const [aliases, rules] of terms.semantic || []) {
      const normalized = rules.map(uniq);
      for (const word of uniq(aliases)) lexicon.set(word, normalized);
    }
    const parseSemantic = semanticParser(lexicon, uniq(fillers).sort((a, b) => b.length - a.length));
    const [names, rawNames] = mergeNames(terms.names, pack.n, uniq);
    // groups／ready：v2 只帶這次搜尋有關的別名群、字串已正規化（其他群的別名對任何詞都是 0 分，結果不變）
    function row(item, labels, rowNames, keywords, feats, groups = names, ready = false) {
      const own = ready ? [...new Set(labels)] : uniq(labels);
      const title = ready ? [...new Set(labels.concat(rowNames))] : uniq(labels.concat(rowNames));
      const alt = groupsIn(groups, title);
      return { item, own, names: own.concat(alt), title: ready ? [...new Set(title.concat(alt))] : uniq(title.concat(alt)), keywords, feats: new Set(feats) };
    }

    // 11/30 名字＝分類名（大／小分類）＋別名群（人工整理過的名字；貼文自由填的人設名不算）
    const labelsRaw = cats.flatMap(c => [c.name, ...c.subs.map(x => x.name)]);
    const nameSet = new Set([...uniq(labelsRaw), ...names.flat()]);
    // 11/30 拆字（WD14 標籤 blue_hair、分類名 KILL la KILL、角色名 yor briar）：片語與英文逐詞比對用
    const splitWords = raw => String(raw).normalize('NFKC').split(/[\s_\p{P}\p{S}]+/u).map(norm).filter(Boolean);
    const rawStrings = [...labelsRaw, ...rawNames, ...pack.d].filter(v => typeof v === 'string' && v.length <= 64);
    const wordIndex = new Map();   // 英文字 → 以它為完整一個字的名字／字串（已正規化）
    for (const raw of rawStrings) {
      const words = splitWords(raw);
      if (words.length < 2) continue;
      const whole = norm(raw);
      for (const w of words) if (/^[a-z][a-z0-9]*$/.test(w)) (wordIndex.get(w) || wordIndex.set(w, new Set()).get(w)).add(whole);
    }

    // Phrases declared in the vocabulary (e.g. «short skirt») are one concept; all other space-separated terms are AND.
    const phrases = new Map();
    for (const phrase of [...terms.tags.flatMap(([a]) => a), ...translatedPhrases]) {
      const words = phrase.trim().split(/\s+/).map(norm).filter(Boolean);
      if (words.length > 1) phrases.set(words.join(' '), norm(phrase));
    }
    // 名字也用標點切（Rent-a-Girlfriend 搜「Rent a Girlfriend」、Re:Zero 搜「Re Zero」都是同一個名字）
    for (const phrase of rawNames) {
      const words = phrase.normalize('NFKC').split(/[\s_\p{P}\p{S}]+/u).map(norm).filter(Boolean);
      if (words.length > 1) phrases.set(words.join(' '), norm(phrase));
    }
    // 11/30 WD14 標籤與分類名（含角色名）的多個字自動成一個片語：blue hair＝blue_hair、Kill la Kill＝KILL la KILL
    for (const raw of rawStrings) {
      const words = splitWords(raw);
      if (words.length > 1 && words.length <= 4 && !phrases.has(words.join(' '))) phrases.set(words.join(' '), norm(raw));
    }
    let maxPhrase = 2;
    for (const phrase of phrases.keys()) maxPhrase = Math.max(maxPhrase, phrase.split(' ').length);

    // A word typed inside a longer translation (e.g. 吊帶 → 吊帶襪, 吊帶裙) matches those tags, below exact translations.
    const wordList = [...translations].filter(([word]) => word.length >= 2 && cjkPhrase.test(word));
    function partialTags(token) {
      if (token.length < 2 || !cjkPhrase.test(token)) return null;
      const keys = new Set();
      for (const [word, rules] of wordList) {
        if (word.length > token.length && word.includes(token)) for (const rule of rules) keys.add(rule[0]);
      }
      return keys.size ? keys : null;
    }

    // 11/30 沒空格的組合（雷電將軍泳裝、原神白髮）：整串不是已知詞時，切成已知詞（名字、外觀詞）再當成有空格的「且」
    const segWords = new Set([...lexicon.keys(), ...[...nameSet].filter(n => n.length >= 2 && cjkPhrase.test(n))]);
    const segLengths = [...new Set([...segWords].map(w => w.length))].sort((a, b) => b - a);
    const segFillers = uniq(fillers).sort((a, b) => b.length - a.length);
    function segment(token) {
      if (token.length > 32 || !cjkPhrase.test(token) || alias.has(token) || translations.has(token) || nameSet.has(token)) return null;
      // 整串已能以子字串／少一字對到某個名字（五等分新娘 → 五等分的新娘）就不切，免得被切成「五等分＋新娘（婚紗）」
      for (const n of nameSet) if (similar(token, n) >= 55) return null;
      const failed = new Set();
      function go(pos) {
        if (pos === token.length) return [];
        if (failed.has(pos)) return null;
        for (const len of segLengths) {
          const word = token.slice(pos, pos + len);
          if (word.length !== len || !segWords.has(word)) continue;
          const rest = go(pos + len);
          if (rest) return [word, ...rest];
        }
        for (const f of segFillers) if (token.startsWith(f, pos)) { const rest = go(pos + f.length); if (rest) return rest; }
        failed.add(pos);
        return null;
      }
      const pieces = go(0);
      return pieces && pieces.length ? pieces : null;   // 只剩助詞（穿著）就不拆，照原字比
    }

    const joined = words => { const w = words.join(''); return wordIndex.has(w) || nameSet.has(w) ? w : null; };
    function query(text) {
      const words = text.normalize('NFKC').trim().split(/\s+/).map(norm).filter(Boolean);
      const tokens = [];
      for (let i = 0; i < words.length;) {
        let len = Math.min(maxPhrase, words.length - i);
        let phrase;
        while (len > 1 && !(phrase = phrases.get(words.slice(i, i + len).join(' ')) || joined(words.slice(i, i + len)))) len--;
        tokens.push(...(phrase ? [phrase] : segment(words[i]) || [words[i]]));
        i += len;
      }
      return [...new Set(tokens)].map(token => {
        // 英文：token 是某名字裡完整的一個字（yor → Yor Forger）；錯字（genshn → genshin）就找差一個字母的字
        const latin = !east.test(token), whole = latin ? wordIndex.get(token) || null : null;
        let typo = null;
        if (latin && !whole && token.length >= 4 && !alias.has(token) && !translations.has(token) && !nameSet.has(token)) {
          for (const [w, set] of wordIndex) if (similar(token, w) === 55) for (const n of set) (typo ||= new Set()).add(n);
        }
        if (alias.has(token)) return { token, group: [alias.get(token)], strength: 90, exact: true, whole };
        const translated = translations.get(token);
        const semantic = parseSemantic(token);
        const partial = partialTags(token);
        let group = [], strength = 0;
        for (const c of concepts) for (const a of c.aliases) {
          const n = similar(token, a);
          if (n > strength) { group = [c]; strength = n; }
          else if (n && n === strength && !group.includes(c)) group.push(c);
        }
        // Typo tolerance against raw tags, computed once per query over the distinct tags (not per picture).
        const fuzzy = [];
        if (!group.length && !translated && !semantic && token.length >= 3) {
          for (const feat of featPool) { const n = similar(token, feat); if (n) fuzzy.push([feat, n]); }
        }
        return { token, group, translated, semantic: translated ? null : semantic, partial, fuzzy, strength: Math.min(strength, 65), exact: false, whole, typo };
      });
    }

    const satisfied = (rules, feats) => rules.find(rule => rule.every(k => feats.has(k)));

    // 11/30 分層：名字完全符合 100 ＞ 外觀概念 90 ＞ 名字開頭符合／英文整字 85 ＞ 標籤翻譯 80 ＞ 名字子字串 75 ＞ 錯字、部分翻譯等（≤68）。
    // 開頭符合只看分類名＋別名群；部分翻譯、錯字容忍都在 68 以下，蓋不過完全等於名字的 100。
    function score({ token, group, translated, semantic, partial, fuzzy, strength, exact, whole, typo }, row) {
      if (row.title.includes(token) || row.feats.has(token)) return 100;
      if (group.some(c => satisfied(c.rules, row.feats)) && exact) return strength;
      if (longEnough(token) && row.names.some(n => n.startsWith(token))) return 85;
      if (whole && row.title.some(n => whole.has(n))) return 85;
      if (translated && satisfied(translated, row.feats)) return 80;
      // An exact known concept must not be widened to another tag (e.g. 白絲 → 白髮).
      if (exact) return row.keywords.includes(token) ? 68 : 0;
      let part = 0;
      if (partial) for (const k of row.feats) if (partial.has(k)) { part = 60; break; }
      if (semantic && semantic.every(rules => satisfied(rules, row.feats))) part = Math.max(part, 40);
      if (group.some(c => satisfied(c.rules, row.feats))) return Math.max(strength, part);
      let best = Math.max(part, row.keywords.includes(token) ? 68 : 0);
      if (longEnough(token) && row.keywords.some(k => k.includes(token))) best = Math.max(best, 50);
      for (const name of row.title) best = Math.max(best, similar(token, name));
      if (typo && best < 50 && row.title.some(n => typo.has(n))) best = 50;
      for (const [feat, n] of fuzzy) if (n > best && row.feats.has(feat)) best = n;
      return best;
    }

    function rank(q, row) {
      let total = 0;
      for (const term of q) {
        const n = score(term, row);
        if (!n) return 0;
        total += n;
      }
      return total;
    }
    // 11/30 同分時：詞直接命中這張圖自己的分類名（完全或開頭）的多者在前，再依圖 ID（雜湊，等於打散作品；不再照目錄順序讓原神永遠在第一頁）
    const tie = (q, row) => q.filter(t => row.own.some(l => l.startsWith(t.token))).length;
    // 12/09 使用者（會員反應）：搜尋結果新的在前。每個詞都至少「名字子字串」等級（75）的算確實符合，確實符合的一律新圖在前（n＝上架序號，越大越新）；
    // 只沾到邊的（錯字、部分翻譯）排在後面。確實符合裡仍先放命中自己分類名的（搜角色名時本人在前）。
    const STRONG = 75;
    const strong = (q, rank) => rank >= STRONG * q.length;
    const seq = it => Number.isSafeInteger(it.n) ? it.n : -1;
    const order = hits => hits.sort((a, b) => b.strong - a.strong || b.tie - a.tie || seq(b.item) - seq(a.item) || b.rank - a.rank || (a.item.id < b.item.id ? -1 : a.item.id > b.item.id ? 1 : 0));

    // v2：哪些字串可能讓某張圖在這次搜尋拿到分數（寧可多抓、不可漏抓）。沒有任何一個這種字串的圖，每個詞都是 0 分。
    function relevance(q) {
      const keys = new Set(), tokens = q.map(t => t.token);
      const add = rules => { for (const rule of rules) for (const k of rule) keys.add(k); };
      for (const t of q) {
        for (const c of t.group) add(c.rules);
        if (t.translated) add(t.translated);
        if (t.semantic) for (const rules of t.semantic) add(rules);
        if (t.partial) for (const k of t.partial) keys.add(k);
        if (t.fuzzy) for (const [f] of t.fuzzy) keys.add(f);
      }
      // 英文整字／錯字對到的名字也要抓
      const words = new Set();
      for (const t of q) for (const set of [t.whole, t.typo]) if (set) for (const n of set) words.add(n);
      // 名字別名群（原神＝Genshin Impact）：群裡有跟搜尋詞像的別名，能把整群帶進來的字串也要抓
      const groups = names.filter(g => g.some(a => words.has(a) || tokens.some(t => similar(t, a)))), trig = groups.flat();
      const rel = s => keys.has(s) || words.has(s) || tokens.some(t => similar(t, s) || (t.length >= 2 && s.includes(t))) ||
        trig.some(a => s === a || (prefixOk(a) && s.startsWith(a)));
      rel.groups = groups;
      return rel;
    }

    // 11/27 AI 語意層：/api/mzsem 回「最近的標籤＋相似度」，這裡只在既有搜尋包找帶這些標籤的圖，不回新圖。
    // 排序：所有既有層（最低 40）都在 AI 之前；AI 層固定落在 30～39：30＋9×覆蓋率（覆蓋率＝這張圖帶到的標籤相似度和 ÷ 全部回傳標籤相似度和），
    // 覆蓋率低於 SEM_MIN_COVER 的不算命中（只沾到一個邊緣標籤不夠），除非帶有相似度最高的那個標籤。
    const SEM_BASE = 30, SEM_SPAN = 9, SEM_MIN_COVER = 0.3;
    function semPrep(tagScores) {
      const merged = new Map();
      for (const entry of Array.isArray(tagScores) ? tagScores : []) {
        if (!Array.isArray(entry)) continue;
        const key = typeof entry[0] === 'string' ? norm(entry[0]) : '', w = Number(entry[1]);
        if (key && Number.isFinite(w) && w > 0) merged.set(key, Math.max(merged.get(key) || 0, w));
      }
      const total = [...merged.values()].reduce((a, b) => a + b, 0);
      if (!total) return null;
      const top = [...merged].reduce((a, b) => b[1] > a[1] ? b : a)[0];   // 相似度最高的標籤：帶有它的圖一定算命中（例：只問「狐狸女孩」）
      return { merged, total, top };
    }
    function semRank({ merged, total, top }, feats) {
      let got = 0;
      for (const [key, w] of merged) if (feats.has(key)) got += w;
      const cover = got / total;
      return cover >= SEM_MIN_COVER || feats.has(top) ? SEM_BASE + SEM_SPAN * Math.min(1, cover) : 0;
    }
    // 12/02 使用者：「費倫 吊帶襪」跑出別的角色。AI 語意層只看外觀標籤，所以查詢裡的角色／作品名詞也要套在 AI 補的圖上
    const isName = t => !t.exact && !t.translated && (nameSet.has(t.token) || [...t.whole || []].some(n => nameSet.has(n)) ||
      (longEnough(t.token) && [...nameSet].some(n => n.startsWith(t.token))));
    return { lookup, row, query, rank, tie, strong, order, relevance, semPrep, semRank, isName };
  }

  function prepare(cats, pack, terms) {
    if (pack.v !== 1 || !Array.isArray(pack.d) || !Array.isArray(pack.r)) throw new Error('不支援的搜尋索引');
    const N = normalizer(pack), { uniq } = N;
    const decode = codes => codes.map(i => pack.d[i]);
    const metadata = new Map(pack.r.map(([id, , roles, works, tags, colors, keywords]) => [id, {
      names: decode(roles).concat(decode(works)), feats: uniq(decode(tags).concat(decode(colors))),
      keywords: uniq(decode(keywords)),
    }]));
    const E = engine(cats, pack, terms, new Set(metadata.size ? [...metadata.values()].flatMap(m => m.feats) : []), N);
    const rows = [...E.lookup.values()].map(({ item, labels }) => {
      const m = metadata.get(item.id);
      return E.row(item, labels, m?.names || [], m?.keywords || [], m?.feats || []);
    });

    function semanticHits(tagScores) {
      const S = E.semPrep(tagScores);
      if (!S) return [];
      const hits = [];
      for (const row of rows) {
        const rank = E.semRank(S, row.feats);
        if (rank) hits.push({ item: row.item, rank });
      }
      return hits.sort((a, b) => b.rank - a.rank);
    }

    const scan = q => {
      const hits = [];
      for (const row of rows) {
        const rank = E.rank(q, row);
        if (rank) hits.push({ item: row.item, rank, tie: E.tie(q, row), strong: E.strong(q, rank) });
      }
      return E.order(hits).map(h => h.item);
    };
    const search = text => {
      const q = E.query(text);
      return q.length ? top(scan(q)) : [];
    };
    search.semanticHits = semanticHits;
    search.semantic = tagScores => semanticHits(tagScores).map(h => h.item);
    // 既有結果在前（分數都 ≥ 40），AI 補的接在後面，已在既有結果裡的圖不重複
    // text＝原查詢：裡面有名字時，AI 補的圖也要符合那些名字
    search.withSemantic = (local, tagScores, text = '') => {
      const seen = new Set(local.map(it => it.id)), nq = E.query(text).filter(E.isName);
      const ok = nq.length ? new Set(scan(nq).map(it => it.id)) : null;
      return local.concat(search.semantic(tagScores).filter(it => !seen.has(it.id) && (!ok || ok.has(it.id))));
    };
    return search;
  }

  // 11/29 v2 分份索引（圖片多到幾十萬張也只下載詞典＋用得到的小份）：dict＝{v:2, h, d, i?, ids, s}；
  // loadShards([k...]) → Promise<{k: {code: [名字列, 標籤列, 貼文詞列]}}>（列號差值編碼）。回傳的 search 是非同步的，結果與 v1 完全相同。
  function prepareV2(cats, dict, terms, loadShards) {
    if (dict.v !== 2 || !Array.isArray(dict.d) || typeof dict.ids !== 'string' || !(dict.s > 0)) throw new Error('不支援的搜尋索引');
    const N = normalizer(dict), { uniq } = N, normD = dict.d.map(N.norm);
    const E = engine(cats, dict, terms, new Set(normD.filter(Boolean)), N);
    const pos = new Map([...E.lookup.keys()].map((id, i) => [id, i]));
    const shards = new Map();
    async function postings(codes) {
      const need = [...new Set(codes.map(c => c % dict.s))].filter(k => !shards.has(k));
      if (need.length) {
        const got = await loadShards(need);
        for (const k of need) {
          if (!got || typeof got[k] !== 'object' || got[k] === null) throw new Error('搜尋資料不完整');
          shards.set(k, got[k]);
        }
      }
      return codes.map(c => shards.get(c % dict.s)[c]);
    }
    // 每個字串（已正規化）落在哪些圖的哪一欄：fields[f] 收到 Map<id, 字串[]>
    async function gather(codes, wanted) {
      const lists = await postings(codes), out = new Map();
      codes.forEach((c, j) => {
        const p = lists[j];
        if (!Array.isArray(p)) return;
        for (const f of wanted) {
          let r = 0;
          for (const d of p[f] || []) {
            r += d;
            const id = dict.ids.substr(r * 16, 16);
            if (!out.has(id)) out.set(id, [[], [], []]);
            out.get(id)[f].push(normD[c]);
          }
        }
      });
      return out;
    }
    const order = hits => hits.sort((a, b) => b.rank - a.rank || a.pos - b.pos);   // AI 語意層照舊
    // 每張圖的分類名（已正規化）＋「分類名 → 圖」對照：搜尋時只檢查幾百個分類名，不用逐張掃
    const labelsOf = new Map(), byLabel = new Map();
    for (const [id, entry] of E.lookup) {
      const ls = uniq(entry.labels);
      labelsOf.set(id, ls);
      for (const l of ls) (byLabel.get(l) || byLabel.set(l, []).get(l)).push(id);
    }

    const scan = async q => {
      const rel = E.relevance(q);
      const codes = [];
      normD.forEach((s, c) => { if (s && rel(s)) codes.push(c); });
      const found = await gather(codes, [0, 1, 2]);
      for (const [l, ids] of byLabel) if (rel(l)) for (const id of ids) if (!found.has(id)) found.set(id, [[], [], []]);
      const hits = [];
      for (const [id, [n, f, k]] of found) {
        const entry = E.lookup.get(id);
        if (!entry) continue;
        const row = E.row(entry.item, labelsOf.get(id), n, [...new Set(k)], f, rel.groups, true);
        const rank = E.rank(q, row);
        if (rank) hits.push({ item: entry.item, rank, tie: E.tie(q, row), strong: E.strong(q, rank) });
      }
      return E.order(hits).map(h => h.item);
    };
    const search = async text => {
      const q = E.query(text);
      return q.length ? top(await scan(q)) : [];
    };
    search.semanticHits = async tagScores => {
      const S = E.semPrep(tagScores);
      if (!S) return [];
      const codes = [];
      normD.forEach((s, c) => { if (S.merged.has(s)) codes.push(c); });
      const hits = [];
      for (const [id, [, f]] of await gather(codes, [1])) {
        const entry = E.lookup.get(id);
        if (!entry) continue;
        const rank = E.semRank(S, new Set(f));
        if (rank) hits.push({ item: entry.item, rank, pos: pos.get(id) });
      }
      return order(hits);
    };
    search.semantic = async tagScores => (await search.semanticHits(tagScores)).map(h => h.item);
    search.withSemantic = async (local, tagScores, text = '') => {
      const seen = new Set(local.map(it => it.id)), nq = E.query(text).filter(E.isName);
      const ok = nq.length ? new Set((await scan(nq)).map(it => it.id)) : null;
      return local.concat((await search.semantic(tagScores)).filter(it => !seen.has(it.id) && (!ok || ok.has(it.id))));
    };
    return search;
  }
  globalThis.MzSearchCore = { prepare, prepareV2, LIMIT };
})();
