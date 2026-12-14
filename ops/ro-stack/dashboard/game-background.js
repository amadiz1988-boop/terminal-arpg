(() => {
  const key = 'ghost-island.game-background.v1';
  const scenes = [
    ['01', '極光星夜'], ['02', '晴空瀑布城'], ['03', '櫻花王城'], ['04', '森林遺跡'], ['05', '楓紅街道'],
    ['06', '草原遠眺'], ['07', '雲海浮島'], ['08', '雨霧山谷'], ['09', '雪夜城堡'], ['10', '星河漩渦'],
  ];
  const ids = new Set(scenes.map(([id]) => id));
  const url = (id, shape) => "url('/ro/client/ui/login-background-lofi-" + id + '-' + shape + ".webp')";
  const read = () => { try { const v = localStorage.getItem(key); return v === 'random' || ids.has(v) ? v : 'random'; } catch { return 'random'; } };
  const randomScene = () => {
    try {
      const kept = sessionStorage.getItem(key + '.session');
      const login = (sessionStorage.getItem('ghost-island.login-background.last') || '').match(/lofi-(\d\d)$/);
      const pick = login && ids.has(login[1]) ? login[1] : ids.has(kept) ? kept : scenes[Math.floor(Math.random() * scenes.length)][0];
      sessionStorage.setItem(key + '.session', pick);
      return pick;
    } catch { return '05'; }
  };
  const apply = (choice) => {
    const id = choice === 'random' ? randomScene() : choice;
    const root = document.documentElement.style;
    root.setProperty('--game-bg-wide', url(id, 'wide'));
    root.setProperty('--game-bg-tall', url(id, 'tall'));
  };
  const game = document.querySelector('#game');
  if (!game) return;
  const syncScene = () => { if (!game.classList.contains('hidden')) apply(read()); };
  new MutationObserver(syncScene).observe(game, { attributes: true, attributeFilter: ['class'] });
  syncScene();
  const build = () => {
    const settings = document.querySelector('.game-background-settings');
    if (!settings || settings.dataset.gameBackground) return;
    settings.dataset.gameBackground = '1';
    settings.className = 'game-background-settings';
    const current = read();
    const tiles = [['random', '隨機']].concat(scenes).map(([id, name]) => {
      const tile = document.createElement('button');
      tile.type = 'button';
      tile.className = 'game-bg-tile' + (id === current ? ' selected' : '');
      tile.dataset.scene = id;
      tile.setAttribute('aria-pressed', String(id === current));
      tile.innerHTML = (id === 'random'
        ? '<span class="game-bg-thumb random"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M3 7h3.5c2 0 3 1 4.5 3.5l2 3.5c1.5 2.5 2.5 3.5 4.5 3.5H21M3 17h3.5c1.3 0 2.2-.4 3-1.3M14 8.3c.8-.9 1.7-1.3 3-1.3H21M18.5 4.5L21 7l-2.5 2.5M18.5 14.5L21 17l-2.5 2.5"/></svg></span>'
        : '<span class="game-bg-thumb"><img loading="lazy" decoding="async" alt="" src="/ro/client/ui/login-background-lofi-' + id + '-wide.webp" /></span>') +
        '<span class="game-bg-name">' + name + '</span>';
      return tile;
    });
    const title = document.createElement('div');
    title.className = 'game-bg-title';
    title.innerHTML = '<b>遊戲背景</b><small>選「隨機」時，每次登入沿用登入畫面抽到的場景。</small>';
    const grid = document.createElement('div');
    grid.className = 'game-bg-grid';
    grid.append(...tiles);
    settings.replaceChildren(title, grid);
    grid.addEventListener('click', (e) => {
      const tile = e.target.closest('.game-bg-tile');
      if (!tile) return;
      for (const t of grid.children) { t.classList.toggle('selected', t === tile); t.setAttribute('aria-pressed', String(t === tile)); }
      try { localStorage.setItem(key, tile.dataset.scene); if (tile.dataset.scene === 'random') sessionStorage.removeItem(key + '.session'); } catch {}
      apply(tile.dataset.scene);
    });
  };
  // web-perf-bisect r9 (r8.9 point 2): built once, at an idle moment after the page starts (behind the logo / the eye's loading page), not on
  // every class change under #game: that observer forced a style and layout pass (getClientRects) on each, the arrival's 239-283 ms at 4x CPU.
  // The tiles' pictures are loading="lazy": nothing is fetched until the settings panel shows them.
  if ('requestIdleCallback' in window) requestIdleCallback(build, { timeout: 3000 }); else setTimeout(build, 1500);
})();
