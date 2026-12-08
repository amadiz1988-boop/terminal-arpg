// G8L-211 glass motion demo page: buttons that play each component of glass-motion.js / .css. Demo values only; no game state, no requests.
(() => {
  const gm = globalThis.glassMotion, $ = id => document.getElementById(id);
  let zeny = 12500;
  const acts = {
    level: () => gm.levelUp('[升級] 人物等級 31'),
    queue: () => { gm.levelUp('[升級] 人物等級 32'); gm.levelUp('[升級] 職業等級 18'); gm.island({ title: '已抵達', text: '普隆德拉', tone: '#7dd3ff' }); gm.island({ title: '掉落', text: '紅色藥水 × 3', tone: '#ff9ec7' }); },
    badges: () => { for (const b of document.querySelectorAll('#d8 .gm-badge')) b.classList.remove('gm-unlock'); requestAnimationFrame(() => gm.badges(document.querySelectorAll('#d8 .gm-badge'))); },
    zeny: () => { zeny += Math.round((Math.random() - 0.3) * 9000); $('dZeny').textContent = zeny.toLocaleString('en-US'); },
    hp: () => { $('dHp').textContent = '12%'; },
    hpfull: () => { $('dHp').textContent = '100%'; },
    buy: () => { const s = document.querySelector('#d10 .shop-scene'); s.dataset.state = 'SUBMITTING'; setTimeout(() => { s.dataset.state = 'CONFIRMED'; }, 1500); },
    bars: () => { for (const i of document.querySelectorAll('#d14 [data-gm-bar]')) i.style.width = `${10 + Math.round(Math.random() * 85)}%`; },
    immersive: event => { const b = event.currentTarget; b.setAttribute('aria-pressed', String(b.getAttribute('aria-pressed') !== 'true')); },
    dust: () => { const card = $('dBurn'); gm.dust(card); card.style.visibility = 'hidden'; setTimeout(() => { card.style.visibility = ''; }, 1800); },
    flood: () => gm.flood('首次通關！'),
  };
  for (const button of document.querySelectorAll('[data-act]')) button.addEventListener('click', event => acts[button.dataset.act](event));
  gm.hold($('dHold'), () => {});
  gm.fab(document.querySelector('.gm-fab'));
})();
