// 天翼主角的橫幅（使用者 12/25）：一個零件三種模樣。對戰版（斜切、十格血，收成貼邊小條）、路過版（圓角、按鈕列）、聊天版（路過版展開在下方）。
// 只動位移與透明度，不模糊底下的畫面，沒有每格回呼；人物出現才載圖，載不到就回 false、什麼都不畫。樣式在 hero-card.css。
import { heroShut, heroTalk } from './hero-talk.mjs'; // 共用的「聊聊」按鈕（g211-npc-chat）

export const MOODS = Object.freeze(['calm', 'happy', 'surprise', 'shy', 'angry', 'sad', 'sleepy', 'effort', 'yield']);
export const TIME = Object.freeze({ enter: 900, wait: 3000, hold: 1000, fold: 320, swap: 120, grit: 700, bow: 1900, out: 300, load: 2500 }); // 毫秒：滑入、最多等放招多久、放招後停多久、收成小條、換表情、小條上用力多久、認輸停多久、滑出、圖最久等多久
const EASE = 'cubic-bezier(.16,1,.3,1)', SPRING = 'cubic-bezier(.34,1.56,.64,1)', IN = 'cubic-bezier(.5,0,.9,.4)';

// 編號（外觀 19000 起、野外主角怪 22280 起）＋表情代號 → 圖檔網址；沒有這個人回 null，沒有這個表情給平常。size：'' 小張、'big' 對戰版、'bust' 整張半身（聊天與橫幅）
// 居民（town-faces.json）寫的是帶雜湊的檔名，換圖只換檔和名單；大張寫在 big（兩種大小共用），沒有就用一般的；本地人給的是手機上現做的內嵌圖，照用
export function portraitOf(faces, base = '/ro/client/tw-face/') {
  const key = id => (faces[id] ? String(id) : Object.keys(faces).find(k => faces[k].mob === Number(id)));
  return (id, mood = 'calm', size = '') => { const k = key(id), F = k && faces[k].faces, B = k && size && faces[k].big, file = F && (B?.[mood] ?? F[mood] ?? B?.calm ?? F.calm); return /^(blob|data):/.test(file ?? '') ? file : String(file ?? '').endsWith('.webp') ? base + file : k ? `${base}${k}-${faces[k].faces[mood] ? mood : 'calm'}${size && `-${size}`}.webp` : null; };
}

// 居民的人像，全站只有這一套規則（打招呼、聊天、劇情、手札）：他自己的 → 對照表指定的 → 同外觀共用的（使用者 12/29：底色照城鎮）→ 回 null，用他的小人。名字由呼叫的人填他自己的
// 同外觀只查 look-faces：town-faces 的 98～101 是「人」的編號，不是外觀
// id「地圖:外觀:x,y」；own：名單給他的 face；town：town-faces；look(鍵)：look-faces，另外三欄 _as { 位置: 編號 }、_no [位置]（人像性別和他的聲音相反，不借）、_town { 地圖: 底色 }
export function npcFace(id, { own = null, town = null, look = () => null } = {}) {
  const find = key => town?.[key] ?? look(key) ?? null, lent = own && (own.faces ? own : find(own.from)); if (lent) return { ...lent, ...own };
  const mine = find(id), [map, kind, spot] = String(id).split(':'); if (mine || !spot) return mine;
  const face = find(look('_as')?.[id]) ?? (look('_no')?.includes(id) ? null : look(kind)); return face && { ...face, color: look('_town')?.[map] ?? face.color };
}

export function mountHeroCard({ home, faces, base, doc = document, win = window, time = TIME, busy = () => false }) { // busy()：斷界等全螢幕演出中，大橫幅讓路、只出小條
  const src = portraitOf(faces, base), about = id => faces[id] ?? Object.values(faces).find(f => f.mob === Number(id)), still = () => win.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const el = (cls, tag = 'div', text = '') => { const e = doc.createElement(tag); e.className = cls; if (text) e.textContent = text; return e; };
  let root = null, mode = '', now = null, turn = 0, body = null; const timers = new Set();
  const later = (ms, fn) => { const mine = turn, t = setTimeout(() => { timers.delete(t); if (mine === turn) fn(); }, ms); timers.add(t); return t; };
  const move = (e, frames, ms, easing = EASE, delay = 0) => (still() ? e.animate([{ opacity: frames[0].opacity ?? 0 }, { opacity: frames.at(-1).opacity ?? 1 }], { duration: Math.min(ms, 180), fill: 'both' }) : e.animate(frames, { duration: ms, easing, delay, fill: 'both' }));
  const load = url => { const img = doc.createElement('img'); img.alt = ''; img.draggable = false; img.src = url; let t; return Promise.race([img.decode().then(() => img), new Promise((_, no) => { t = setTimeout(() => no(Error('太慢')), time.load); })]).finally(() => clearTimeout(t)); };

  // 一格臉：換表情＝新的一張疊上去淡入、彈一下，舊的淡出後拿掉。同一人每張的眼睛已經對在同一點，不會跳
  function window_(size = '') {
    const src = now.src;    const box = el('hc-face'); let top = null, want = '';
    return { box, async set(id, mood) {
      const mine = want = `${id}-${mood}`; if (top?.dataset.key === mine) return true; let img; try { img = await load(src(id, mood, size)).catch(error => { if (size !== 'bust') throw error; return load(src(id, mood)); }); } catch { return false; } // 沒有半身的人用小張
      if (want !== mine) return true; img.dataset.key = mine; if (size === 'bust' && root) { root.style.setProperty('--hc-r', String(img.naturalWidth / img.naturalHeight || 0.9)); root.style.setProperty('--hc-px', String(img.naturalHeight)); root.classList.toggle('hc-is-raw', img.naturalHeight < 200); } /* 原始大小的走路圖：整數倍放大 */ const old = top; top = img; box.append(img);
      if (old) { img.animate([{ opacity: 0 }, { opacity: 1 }], { duration: time.swap, fill: 'both' }); old.animate([{ opacity: 1 }, { opacity: 0 }], { duration: time.swap, delay: time.swap / 2, fill: 'both' }); setTimeout(() => old.remove(), time.swap * 2); if (!still()) box.animate([{ transform: 'scale(1)' }, { transform: 'scale(1.06)', offset: 0.35 }, { transform: 'scale(1)' }], { duration: 260, easing: 'ease-out' }); }
      return true;
    } };
  }
  function begin(id, kind, given = null) { // 換人：前一位直接收掉
    clear(); const who = given ?? about(id); if (!who) return null; const place = typeof home === 'function' ? home() : home; if (!place) return null;
    turn++; now = { id, who, src: given ? portraitOf({ [id]: given }, base) : src, mood: 'calm', hp: 10, stage: '' }; mode = kind; root = el(`hero-card hc-is-${kind}`, 'section'); root.style.setProperty('--hc-color', who.color); root.setAttribute('aria-label', who.name); place.append(root); return who;
  }
  function clear() { turn++; for (const t of timers) clearTimeout(t); timers.clear(); root?.remove(); root = null; mode = ''; now = null; body = null; }

  // ── 對戰版 ──
  const SHAPE = '0,13 100,0 87,86 0,100';
  function buildFight(who) {
    const big = el('hc-big'), shard = el('hc-shard'), pane = el('hc-pane'), cut = el('hc-cut'), lines = el('hc-lines'), face = window_('big'), flash = el('hc-flash'), words = el('hc-words'), name = el('hc-name', 'b', who.name), say = el('hc-say', 'p');
    pane.innerHTML = `<svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true"><defs><linearGradient id="hcFill" x1="0" x2="1" y1="0" y2=".5"><stop offset="0" stop-color="var(--hc-color)" stop-opacity=".72"/><stop offset=".5" stop-color="var(--hc-deep)" stop-opacity=".7"/><stop offset="1" stop-color="var(--hc-deep)" stop-opacity=".34"/></linearGradient><linearGradient id="hcRim" x1="0" x2="1" y1="0" y2="1"><stop offset="0" stop-color="#fff" stop-opacity=".95"/><stop offset=".45" stop-color="#fff" stop-opacity=".35"/><stop offset="1" stop-color="#fff" stop-opacity=".85"/></linearGradient></defs><polygon points="${SHAPE}" fill="url(#hcFill)" stroke="url(#hcRim)" stroke-width="2" vector-effect="non-scaling-stroke"/></svg>`;
    cut.append(lines, face.box, flash); words.append(name, say); pane.append(cut, words); big.append(shard, pane);
    const tag = el('hc-tag'), small = window_(), info = el('hc-info'), bar = el('hc-hp'), hit = el('hc-flash'); for (let k = 0; k < 10; k++) bar.append(el('', 'i')); info.append(el('', 'b', who.name), bar); tag.append(small.box, info, hit); tag.hidden = true;
    root.append(big, tag); Object.assign(now, { big, shard, pane, lines, face, words, say, tag, small, bar, flash, hit });
  }
  function fold() { // 大橫幅縮進小條的位置
    if (now?.stage !== 'big') return; now.stage = 'tag'; const { big, tag } = now; tag.hidden = false; void now.small.set(now.id, 'calm');
    move(big, [{ transform: 'none', opacity: 1 }, { transform: 'translate(-46%, -30%) scale(.42)', opacity: 0 }], time.fold, IN); move(tag, [{ transform: 'translateX(-105%)', opacity: 1 }, { transform: 'none', opacity: 1 }], 420, SPRING, time.fold * 0.5); later(time.fold, () => { big.remove(); });
  }
  const fight = {
    fold, // 手機吃力：大橫幅提早收成小條
    // id：外觀或怪物編號；text：登場話（不給用 faces.json 的）。載到臉才滑入；回 true／false
    async show({ id, text, hp = 10 }) {
      const who = begin(id, 'fight'); if (!who) return false; const mine = turn; buildFight(who); now.say.textContent = text ?? who.hi ?? ''; root.style.visibility = 'hidden';
      const quiet = busy(); const ok = await (quiet ? now.small : now.face).set(id, 'calm'); if (mine !== turn) return false; if (!ok) { clear(); return false; }
      root.style.visibility = ''; fight.hp(hp); if (!quiet) void load(src(id, 'effort', 'big')).catch(() => {}); void now.small.set(id, 'calm');
      if (quiet) { now.stage = 'tag'; now.big.remove(); now.tag.hidden = false; move(now.tag, [{ transform: 'translateX(-105%)' }, { transform: 'none' }], 420, SPRING); return true; }
      now.stage = 'big'; const { shard, pane, lines, face, words } = now;
      move(shard, [{ transform: 'translateX(-105%)' }, { transform: 'none' }], 380); move(pane, [{ transform: 'translateX(-104%)' }, { transform: 'none' }], 460, EASE, 70);
      move(face.box, [{ transform: 'translateX(-46%) scale(1)' }, { transform: 'translateX(0) scale(1.02)', offset: 0.55 }, { transform: 'translateX(0) scale(1.1)' }], 1100, EASE, 150);
      move(lines, [{ transform: 'translateX(-42%)' }, { transform: 'translateX(0)' }], 2600, 'cubic-bezier(.1,.7,.3,1)'); move(words, [{ transform: 'translateX(46px)', opacity: 0 }, { transform: 'none', opacity: 1 }], 420, EASE, 330);
      now.away = later(time.wait, fold); return true;
    },
    // 他放招了：ms 毫秒後是動作最用力的那一格，框和臉就在那一刻撞一下（換用力的臉要提早）
    strike(ms = 0) {
      if (!now || mode !== 'fight' || now.stage === 'end') return; const early = Math.max(0, ms - time.swap);
      if (now.stage === 'big') {
        clearTimeout(now.away); later(early, () => void now.face.set(now.id, 'effort'));
        later(ms, () => { if (now.stage !== 'big') return; const { pane, shard, face, flash } = now; if (!still()) { pane.animate([{ transform: 'translate(12px,-5px) scale(1.03)' }, { transform: 'translate(-7px,3px)', offset: 0.35 }, { transform: 'translate(3px,-1px)', offset: 0.65 }, { transform: 'none' }], { duration: 300, easing: 'ease-out' }); shard.animate([{ transform: 'translate(22px,6px)' }, { transform: 'none' }], { duration: 420, easing: EASE }); face.box.animate([{ transform: 'scale(1.3)' }, { transform: 'scale(1.17)' }], { duration: 420, easing: EASE, fill: 'both' }); } flash.animate([{ opacity: 0.42 }, { opacity: 0 }], { duration: 190, easing: 'ease-out' }); });
        now.away = later(ms + time.hold, fold);
      } else { later(early, () => void now.small.set(now.id, 'effort')); clearTimeout(now.back); now.back = later(ms + time.grit, () => void now.small.set(now.id, 'calm')); }
    },
    hp(n) { if (mode !== 'fight') return; n = Math.max(0, Math.min(10, n)); const lost = n < now.hp; now.hp = n; [...now.bar.children].forEach((i, k) => i.classList.toggle('off', k >= n)); if (lost && now.stage === 'tag' && !still()) now.small.box.animate([{ transform: 'translateX(5px)' }, { transform: 'translateX(-4px)' }, { transform: 'none' }], { duration: 170 }); },
    // 被打倒：閃一下、認輸的臉加一句話；next：之後變成路過版留下來聊（{ text, actions }），沒有就收掉
    lose({ text, next = null } = {}) {
      if (!now || mode !== 'fight') return; if (now.stage === 'big') { now.stage = 'big'; fold(); } now.stage = 'end'; for (const t of timers) clearTimeout(t); timers.clear(); now.big.remove(); fight.hp(0);
      const { tag, bar, hit } = now, id = now.id; clearTimeout(now.back); void now.small.set(id, 'yield'); hit.animate([{ opacity: 0.9 }, { opacity: 0 }], { duration: 340, easing: 'ease-out' }); bar.replaceWith(el('hc-last', 'p', text ?? now.who.lose ?? '')); if (!still()) tag.animate([{ transform: 'translateX(9px)' }, { transform: 'translateX(-5px)' }, { transform: 'none' }], { duration: 260 });
      later(time.bow, () => { if (next) { const old = root; move(tag, [{ transform: 'none', opacity: 1 }, { transform: 'translateX(-105%)', opacity: 1 }], 260, IN); setTimeout(() => old.remove(), 260); root = null; void card.show({ id, mood: 'happy', ...next }); } else { move(tag, [{ transform: 'none', opacity: 1 }, { transform: 'translateX(-105%)', opacity: 0 }], time.out, IN); later(time.out, clear); } });
    },
    leave() { if (!now || mode !== 'fight') return; const t = now.stage === 'big' ? now.big : now.tag; now.stage = 'end'; move(t, [{ transform: 'none', opacity: 1 }, { transform: 'translateX(110vw)', opacity: 1 }], 460, IN); later(460, clear); }, // 時間到：往右滑走
  };

  // ── 路過版、聊天版 ──
  function plate() { const p = el('hc-plate'); return p; }
  const card = {
    // 路過版滑入。actions：呼叫的人做好的按鈕列；只有一顆「聊聊」時就是一條小條。載圖要時間：先回 true（這個人有頭像），載不到再自己收掉
    show({ id, name, text = '', actions = null, shut = null, mood = 'calm', who: given = null }) { // shut：有給就多一顆叉叉； who：名單裡沒有的人自己帶一列 { name, color, faces, big }
      const who = begin(id, 'pass', given); if (!who) return false; const mine = turn, face = window_('bust'), row = el('hc-row'), words = el('hc-text'), say = el('hc-say', 'p', text); words.append(say); row.append(plate(), face.box, el('', 'b', name || who.name), words); if (actions) row.append(actions); if (shut) row.append(heroShut(shut, doc)); root.append(row); root.classList.toggle('hc-is-flip', Boolean(who.flip)); root.classList.toggle('hc-is-long', [...(name || who.name)].length > 5); root.classList.toggle('hc-is-small', !who.faces.happy); /* 只有一張臉的是點陣小人：放大要保持方格 */ Object.assign(now, { face, row, words, say, text, mood }); root.style.visibility = 'hidden';
      void face.set(id, mood).then(ok => { if (mine !== turn) return; if (!ok) face.box.remove(); root.style.visibility = ''; // 圖載不到：名字、話、按鈕照出，只是沒有臉
        move(row, [{ transform: 'translateX(-108%)' }, { transform: 'none' }], 520, 'cubic-bezier(.2,1.15,.35,1)'); if (ok) move(face.box, [{ transform: 'translateX(-60px) rotate(-5deg)' }, { transform: 'none' }], 640, SPRING, 90); move(words, [{ transform: 'translateX(18px)', opacity: 0 }, { transform: 'none', opacity: 1 }], 320, EASE, 240); });
      return true;
    },
    // 展開成聊天版：body 是對話、打字框、按住講話；臉由這裡畫。原地長成下方一整塊
    expand(content) {
      if (!now || mode !== 'pass') return false; body = content; const from = now.row.getBoundingClientRect(), chat = el('hc-chat'), pane = plate(), min = el('hc-min', 'button'); min.type = 'button'; min.setAttribute('aria-label', '收成小條'); min.innerHTML = '<svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true"><path fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" d="m6 9 6 6 6-6"/></svg>'; min.addEventListener('click', () => card.fold());
      const wait = now.row.querySelector('.odin-chat-wait'); if (wait) content.append(wait); chat.append(pane, now.face.box, content, min); now.row.remove(); /* wait：下緣那條線（odin-chat-patience.mjs），收成小條時跟著過去 */ root.append(chat); root.classList.remove('hc-is-pass', 'hc-low'); root.classList.add('hc-is-chat'); mode = 'chat'; now.chat = chat; const to = chat.getBoundingClientRect();
      for (const type of ['pointerdown', 'mousedown', 'touchstart', 'wheel']) chat.addEventListener(type, e => e.stopPropagation(), { passive: true });
      move(chat, [{ transform: `translate(${from.left - to.left}px, ${from.top - to.top}px)`, opacity: 0.6 }, { transform: 'none', opacity: 1 }], 420); move(now.face.box, [{ transform: 'scale(.8)' }, { transform: 'none' }], 460, SPRING); return true;
    },
    // 聊到一半收成小條，按「繼續聊」再打開；他說的新話會出現在小條上
    fold() {
      if (mode !== 'chat') return; const { chat, id, who, face } = now, keep = body, row = el('hc-row'), words = el('hc-text'), more = heroTalk('繼續聊', () => card.expand(keep), doc); now.say = el('hc-say', 'p', [...keep.querySelectorAll('.npc')].at(-1)?.textContent ?? ''); words.append(now.say); const wait = keep.querySelector('.odin-chat-wait'); keep.remove(); chat.remove(); row.append(plate(), face.box, el('', 'b', who.name), words, more, heroShut(() => keep.querySelector('header button')?.click(), doc)); if (wait) row.append(wait); root.append(row); root.classList.remove('hc-is-chat'); root.classList.add('hc-is-pass', 'hc-low'); mode = 'pass'; now.row = row;
      for (const type of ['pointerdown', 'mousedown']) row.addEventListener(type, e => e.stopPropagation()); move(row, [{ transform: 'translateY(40px)', opacity: 0 }, { transform: 'none', opacity: 1 }], 320); void id;
    },
    face(mood) { if (!now?.face || mode === 'fight') return; now.mood = mood; void now.face.set(now.id, MOODS.includes(mood) ? mood : 'calm'); if (mode === 'pass' && body) queueMicrotask(() => { const last = [...body.querySelectorAll('.npc')].at(-1)?.textContent; if (last && now?.say) now.say.textContent = last; }); },
    say(text) { if (mode === 'pass') now.say.textContent = text; },
    close() { if (!root || mode === 'fight') return Promise.resolve(); const t = now.chat?.isConnected ? now.chat : now.row, end = root; move(t, [{ transform: 'none', opacity: 1 }, { transform: mode === 'chat' ? 'translate(-30%, 30px) scale(.6)' : 'translateX(-108%)', opacity: 0 }], time.out, IN); mode = 'end'; return new Promise(ok => later(time.out, () => { if (root === end) clear(); ok(); })); },
  };
  return { ...card, fight, state: () => ({ mode, stage: now?.stage ?? '', id: now?.id ?? null, hp: now?.hp ?? null }), destroy: clear };
}
export const mountPassCard = mountHeroCard;
