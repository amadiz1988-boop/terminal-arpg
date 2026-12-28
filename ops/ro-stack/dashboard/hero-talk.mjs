// G8L-211 橫幅的主按鈕（使用者 12/25）：「要聊聊嗎」「聊聊」「繼續聊」都是這一顆。角色主色實底、白字，出現時光掃過一次，之後輕輕呼吸；樣式在 game-glass.css .hero-talk。
// 底色讀外層的 --hc-color；收起來（hidden 或移除）就沒有動畫在跑。按下回彈完才叫 tap
// 右上角的叉叉（使用者 12/26）：不想理他，按了馬上收。樣式在 game-glass.css .hero-shut
export function heroShut(tap, doc = document) { const b = doc.createElement('button'); b.type = 'button'; b.className = 'hero-shut'; b.textContent = '✕'; b.setAttribute('aria-label', '不聊了'); b.addEventListener('click', tap); return b; }
const ICON = '<i class="hero-talk-face"></i><svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true"><path fill="none" stroke="currentColor" stroke-width="2.2" stroke-linejoin="round" d="M4 5h16v11H10l-4 4v-4H4Z"/><path fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" d="M8.5 10.5h.01M12 10.5h.01M15.5 10.5h.01"/></svg><span></span>';
export function heroTalk(label, tap, doc = document) {
  const b = doc.createElement('button'); let busy = false; b.type = 'button'; b.className = 'hero-talk'; b.setAttribute('aria-label', label); b.innerHTML = ICON; const text = b.querySelector?.('span'); if (text) text.textContent = label;
  b.addEventListener('click', () => { if (busy) return; busy = true; b.classList?.add('is-hit'); setTimeout(() => { busy = false; b.classList?.remove('is-hit'); tap(); }, 200); });
  return b;
}
