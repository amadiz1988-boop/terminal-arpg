// G8L-291 居民跑來打招呼時出聲：頭上的話出現的那一刻，放同一位錄好的那一句。固定語音開著才載入（app.js）；聊天窗自己的聲音在 odin-npc-chat.mjs。
// 一次只有一個聲音：正在聊天、別的影音在播、別人正在說，就只出字；靜音、畫面在背景、還沒碰過畫面也是。
// near：整座城每個人等一下會說的第一句先載好（使用者 12/30：「只要有語音，點下去就一定要馬上發出聲音」）。logo 階段由 odin-first-words.mjs 挑人，進遊戲後是 odin-town-greet.mjs；怎麼排隊、載多少在 npc-clips.mjs。
import { applySoundVolume, audioPrefs, onAudioPrefs } from './audio-prefs.mjs';
import { npcClips } from './npc-clips.mjs';
import { lostBy, noteTap, noteVoice, voiceElement } from './npc-voice-player.mjs';

export const VOICE = Object.freeze({ late: 3000, load: 3000, ask: 40, few: 30, again: 10000 }); // 問伺服器超過多久就算了（話收掉時會自己停；使用者 12/30：聲音晚到也要播，900 → 3000）；開播最多等多久；一次問幾句有沒有錄音；省流量、網路很慢時只載最近幾位；問失敗隔多久再問
const OURS = /^\/ro\/audio\/npc-fixed\/[a-f0-9]{64}\.ogg$/, KEEP = 600000; // 「沒有錄音」記多久：補錄上線後，最慢這麼久就聽得到
const GESTURES = ['pointerdown', 'pointerup', 'touchend', 'click', 'keydown'];

// ask(編號, 那句話) → { audioUrl } 或沒有；on()：這個帳號聽得到固定語音；silence()：一小段無聲的網址（iPhone 只准「在手勢裡播過的同一個元素」之後自己出聲）
// askAll([[編號, 那句話], …]) → 一次問完，照順序的網址或 null；沒給就一句一句問
export function createNpcVoice({ ask, askAll = null, on, silence, win = window, doc = document, rules = VOICE }) {
  let audio = null, ready = false, opening = null, held = false, now = null, timer = 0, wanted = '', town = null, extra = [], last = [[], []], aimed = '', crowd = [], hurry = 0, bytes, asking = false, sorry = -Infinity; const known = new Map(), urls = new Map(); // known：編號＋話 → 正在問；urls：問到的 → { url, t }；crowd：現在要先載的每一句，前 hurry 句是畫面上的；extra：剛點的這位接下來會說的
  const stop = () => { win.clearTimeout(timer); if (now) { if (now.loading) npcClips(win).cancel(); now = null; audio.pause(); audio.removeAttribute('src'); } };
  const other = () => [...doc.querySelectorAll('audio:not(#bgm),video')].some(m => !m.paused && !m.ended && !m.muted);
  const may = () => { if (!ready || held || doc.hidden || !on() || other()) return false; applySoundVolume(audio, 0.35); return !audio.muted; };
  const keyOf = (id, text) => `${id} ${text}`, told = key => { const v = urls.get(key); if (v && !v.url && performance.now() - v.t > KEEP) urls.delete(key); return urls.get(key); }; // 有沒有錄音：問到過的
  const note = (key, asked) => { const url = asked.then(u => { const v = OURS.test(u ?? '') ? u : null; urls.set(key, { url: v, t: performance.now() }); return v; }).finally(() => { known.delete(key); }); known.set(key, url); url.catch(() => {}); return url; };
  const find = (id, text) => { const key = keyOf(id, text), v = told(key); return v ? Promise.resolve(v.url) : known.get(key) ?? note(key, new Promise(done => { done(ask(id, text)); }).then(clip => clip?.audioUrl)); }; // 同一句只問一次
  const can = () => { const p = audioPrefs(); return on() && !held && !doc.hidden && !p.muted && p.soundEnabled && p.soundVolume > 0 && p.masterVolume > 0; }; // 先載：還沒碰過畫面也可以
  const thin = () => { const c = win.navigator?.connection; return c?.saveData === true || /2g|3g/.test(c?.effectiveType ?? '') || npcClips(win).slow(); };
  const feed = wait => npcClips(win).near(crowd.map(p => urls.get(keyOf(...p))?.url).filter(Boolean), { now: crowd.slice(0, hurry).filter(p => urls.get(keyOf(...p))?.url).length, bytes, wait });
  async function learn(wait) { // 還沒問過的，近的先，一次問一批
    if (asking || performance.now() - sorry < rules.again) return; asking = true;
    try { for (let L; can() && (L = crowd.filter(p => !told(keyOf(...p)) && !known.has(keyOf(...p))).slice(0, rules.ask)).length;) { const all = askAll ? Promise.resolve().then(() => askAll(L)) : null; await Promise.all(L.map((p, k) => (all ? note(keyOf(...p), all.then(got => got?.[k])) : find(...p)))); void feed(wait); } } catch { sorry = performance.now(); } finally { asking = false; }
  }
  async function near(list, rest = [], { wait = false, most } = {}) { // list：畫面上的 [[編號, 那句話], …]；rest：同一座城其他人（同一個陣列＝沒變）；都是近的在前。每半秒叫一次；wait：場景的圖在下載，先讓它
    last = [list, rest]; if (!can()) return; const few = thin(), mine = `${few} ${list.map(p => p.join(' ')).join('\n')}`; wait ||= now !== null;
    if (mine === wanted && rest === town) { npcClips(win).kick(wait); if (crowd.some(p => !told(keyOf(...p)))) await learn(wait); return; }
    wanted = mine; town = rest; bytes = most; const seen = new Set(), only = L => L.filter(p => !seen.has(keyOf(...p)) && seen.add(keyOf(...p))), first = only([...extra, ...list]), all = [...first, ...only(rest)]; hurry = first.length; for (const [id, text, url] of all) if (OURS.test(url ?? '')) urls.set(keyOf(id, text), { url, t: performance.now() }); // 已經知道網址的（劇情）不用問
    crowd = few ? all.slice(0, rules.few) : all;
    void feed(wait); await learn(wait); await feed(wait);
  }
  function after(id, lines, clips = []) { // 剛點了他：接下來會說的（伺服器先算好的那句、五個表情的回應）排到最前面，下一個人被點到就換掉
    if (clips.length && aimed !== String(id)) return; aimed = String(id); // 等伺服器的時候又點了別人
    extra = lines.map(text => [id, text]); for (const url of clips) { const key = [id, `\n${url}`]; urls.set(keyOf(...key), { url, t: performance.now() }); extra.unshift(key); } wanted = '-'; void near(...last);
  }
  function leave() { wanted = ''; town = null; extra = []; crowd = []; last = [[], []]; void npcClips(win).near([]); } // 換了一張圖：舊的都放掉
  function unlock() {
    if (ready || !on()) return;
    audio ??= voiceElement(win); if (!audio.canPlayType('audio/ogg; codecs=opus')) return;
    audio.src = silence();
    const mine = opening = audio.play().then(() => { if (ready) return; ready = true; audio.pause(); for (const type of GESTURES) doc.removeEventListener(type, unlock, true); }, () => {}).then(() => { if (opening === mine) opening = null; }); // 被擋：下一次碰畫面再試
  }
  async function speak(id, text, tapped = false) { // id 空的＝別說了；tapped：玩家點的，別人正在說也換他
    if (id === null) { stop(); return; }
    if (now && now.id !== String(id) && !tapped) return;
    stop(); if (!/[^\p{P}\s]/u.test(text ?? '')) return;
    const mine = now = { id: String(id) }, from = performance.now(); while (!ready && opening) await opening; if (now !== mine) return; // 進遊戲後第一次碰畫面就是點他：等聲音打開再說
    if (!may()) { now = null; return; }
    const url = await Promise.race([find(id, text).catch(() => null), new Promise(done => { timer = win.setTimeout(() => { if (now === mine) noteVoice('lost'); done(); }, rules.late); })]); win.clearTimeout(timer);
    if (now !== mine) return;
    if (!url || !may()) { now = null; return; }
    if (tapped) noteTap(null);
    timer = win.setTimeout(() => { noteVoice('lost'); stop(); }, rules.load); mine.loading = true;
    try { const src = await npcClips(win).load(url); mine.loading = false; if (now !== mine) return; if (!may()) { stop(); return; } audio.clip = npcClips(win).blob(src); audio.src = src; await audio.play(); if (now === mine) { win.clearTimeout(timer); noteVoice('played'); if (tapped) noteTap(performance.now() - from); } } catch (error) { mine.loading = false; if (now === mine) { stop(); noteVoice(lostBy(error)); } }
  }
  for (const type of GESTURES) doc.addEventListener(type, unlock, true);
  doc.addEventListener('visibilitychange', () => { if (doc.hidden) stop(); });
  doc.addEventListener('play', event => { if (event.target.id !== 'bgm' && !event.target.muted) stop(); }, true); // 別的影音開始播：讓它
  onAudioPrefs(() => { if (now && !may()) stop(); }, win);
  const ended = () => { if (audio && now && audio.ended) now = null; };
  return { unlock, stop, can, near, after, leave, clip: (id, text) => find(id, text).catch(() => null), // 這一句的錄音網址，沒有就 null
    element: () => (ready ? audio : null), speak: (id, text, tapped) => { ended(); return speak(id, text, tapped); }, hold(value) { held = value; if (held) stop(); } };
}
