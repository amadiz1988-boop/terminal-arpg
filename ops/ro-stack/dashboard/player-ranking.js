// G8L-211 M5: rankings, moved verbatim from app.js (declarations only).
// Classic script loaded right before app.js and listed before it in scripts/lib/player-page-source.mjs; every top-level
// statement (wiring, timers, boot) stays in app.js, so nothing runs in a new order. Functions read app.js state when called.
function rankingLayerAsset(entry, action) {
  const equipment = entry.equipment ?? [];
  const layers = showcaseLayersFor(
    { ...entry.appearance, classId: entry.classId },
    equipment,
  );
  // G8L-211 R2: 'attack3' (ACT group 88, Legacy ATTACK3) is built only where a katar swings it. The body and what the hands hold move with
  // it, so they must all have it or the hero keeps 'attack'; a head layer without it rides the body's anchors on 'attack' (same head).
  const swing = action === 'attack3' && ['body', 'weapon', 'shield'].every((name) => !layers[name] || layers[name].attack3);
  return Object.fromEntries(
    Object.entries(layers).map(([name, layer]) => [
      name,
      showcaseAsset(layer, action === 'attack3' && !(swing && layer?.attack3) ? 'attack' : action, equipment),
    ]),
  );
}

function paintRankingLayer(
  element,
  asset,
  direction,
  frame,
  source = asset?.src,
  anchorReference = null,
) {
  if (!element || !source) {
    if (element) {
      element.style.backgroundImage = '';
      element.style.transform = '';
    }
    return false;
  }
  const count = Math.max(1, Number(asset.frameCounts?.[direction] ?? 1));
  const safeFrame = Math.min(count - 1, Math.max(0, frame % count));
  element.style.backgroundImage = `url("${source}")`;
  element.style.backgroundPosition = `${-safeFrame * 96}px ${-direction * 160}px`;
  const anchor = layerAnchorOffset(
    asset,
    anchorReference,
    direction,
    safeFrame,
    frame,
  );
  element.style.transform = `translate(${anchor.x}px, ${anchor.y}px)`;
  return true;
}

// Ranking cards draw Native look through the same A0 paperdoll as character select; the showcase layers below are
// only the fallback when A0 has no body for the job (e.g. 轉生/三轉 not yet packed) or A0 is not deployed.
function useRankingLegacyLayers(card) {
  card.rankingPaperdoll?.destroy();
  card.rankingPaperdoll = null;
  card.dataset.rankingMode = 'legacy';
  card.querySelector('.ranking-appearance-canvas')?.setAttribute('hidden', '');
  card.querySelectorAll('.ranking-character-layer').forEach((layer) => { layer.style.display = ''; });
}

function attachRankingPaperdoll(card, entry) {
  if (!window.RoAppearanceEnabled || !entry.appearance?.look) return;
  card.dataset.rankingMode = 'appearance';
  window.RoAppearanceReady.then(() => {
    if (!card.isConnected) return;
    const paperdoll = window.RoAppearanceModule?.mountAppearancePaperdoll({
      lookApi: window.RoAppearanceLookApi,
      stage: card.querySelector('.ranking-character-viewport'),
      canvasSelector: '.ranking-appearance-canvas',
      shadow: true,
    });
    if (!paperdoll) return useRankingLegacyLayers(card), paintRankingCharacter(card, entry, 'stand', performance.now());
    card.rankingPaperdoll = paperdoll;
    paintRankingCharacter(card, entry, card.dataset.action || 'stand', performance.now());
  }, () => {});
}

function paintRankingCharacter(card, entry, action, now) {
  const direction = Number(card.dataset.direction ?? 0);
  if (card.dataset.rankingMode === 'appearance') {
    const paperdoll = card.rankingPaperdoll;
    // status flips to unavailable while assets stream in (also on later visibility/resize reloads of an already
    // drawn card); only the status after the first update() has loaded everything decides the body fallback.
    const firstLoad = Boolean(paperdoll) && !card.rankingLoadChecked;
    if (paperdoll) card.rankingLoadChecked = true;
    paperdoll?.update({ look: entry.appearance.look, action, dir: direction }).then(() => {
      if (!firstLoad || paperdoll.status !== 'unavailable' || card.rankingPaperdoll !== paperdoll) return;
      useRankingLegacyLayers(card);
      paintRankingCharacter(card, entry, card.dataset.action || 'stand', performance.now());
    });
    card.dataset.action = action;
    return;
  }
  const layers = rankingLayerAsset(entry, action);
  const frame = ['stand', 'sit'].includes(action)
    ? 0
    : Math.floor(now / Math.max(25, Number(layers.body?.delay ?? 100)));
  const bodyReady = paintRankingLayer(
    card.querySelector('.ranking-body-layer'),
    layers.body,
    direction,
    frame,
  );
  paintRankingLayer(
    card.querySelector('.ranking-weapon-back-layer'),
    layers.weapon,
    direction,
    frame,
    layers.weapon?.backSrc,
    layers.body,
  );
  paintRankingLayer(
    card.querySelector('.ranking-head-back-layer'),
    layers.headTop,
    direction,
    frame,
    layers.headTop?.backSrc,
    layers.body,
  );
  paintRankingLayer(
    card.querySelector('.ranking-head-low-back-layer'),
    layers.headLow,
    direction,
    frame,
    layers.headLow?.backSrc,
    layers.body,
  );
  paintRankingLayer(
    card.querySelector('.ranking-head-mid-back-layer'),
    layers.headMid,
    direction,
    frame,
    layers.headMid?.backSrc,
    layers.body,
  );
  paintRankingLayer(
    card.querySelector('.ranking-hair-back-layer'),
    layers.hair,
    direction,
    frame,
    layers.hair?.backSrc,
    layers.body,
  );
  const hairReady = paintRankingLayer(
    card.querySelector('.ranking-hair-front-layer'),
    layers.hair,
    direction,
    frame,
    layers.hair?.frontSrc ?? layers.hair?.src,
    layers.body,
  );
  paintRankingLayer(
    card.querySelector('.ranking-weapon-front-layer'),
    layers.weapon,
    direction,
    frame,
    layers.weapon?.frontSrc ?? layers.weapon?.src,
    layers.body,
  );
  paintRankingLayer(
    card.querySelector('.ranking-head-front-layer'),
    layers.headTop,
    direction,
    frame,
    layers.headTop?.frontSrc ?? layers.headTop?.src,
    layers.body,
  );
  paintRankingLayer(
    card.querySelector('.ranking-head-low-front-layer'),
    layers.headLow,
    direction,
    frame,
    layers.headLow?.frontSrc ?? layers.headLow?.src,
    layers.body,
  );
  paintRankingLayer(
    card.querySelector('.ranking-head-mid-front-layer'),
    layers.headMid,
    direction,
    frame,
    layers.headMid?.frontSrc ?? layers.headMid?.src,
    layers.body,
  );
  card.classList.toggle(
    'ranking-appearance-unavailable',
    !(bodyReady && hairReady),
  );
  card.dataset.action = action;
}

function rotateRankingCard(card, entry, step) {
  const direction = (Number(card.dataset.direction ?? 0) + step + 8) % 8;
  card.dataset.direction = String(direction);
  const viewport = card.querySelector('.ranking-character-viewport');
  if (viewport)
    viewport.setAttribute(
      'aria-label',
      `${entry.name}的角色外觀，${showcaseDirectionLabels[direction]}，可左右拖曳旋轉`,
    );
  paintRankingCharacter(
    card,
    entry,
    card.dataset.action || 'stand',
    performance.now(),
  );
}

function setupRankingCardRotation(viewport, card, entry) {
  let gesture = null;
  viewport.tabIndex = 0;
  viewport.title = '左右拖曳旋轉，共八個方向';
  viewport.addEventListener('pointerdown', (event) => {
    gesture = { pointerId: event.pointerId, x: event.clientX };
    viewport.classList.add('dragging');
    try {
      viewport.setPointerCapture(event.pointerId);
    } catch {}
  });
  viewport.addEventListener('pointermove', (event) => {
    if (!gesture || gesture.pointerId !== event.pointerId) return;
    const delta = event.clientX - gesture.x;
    if (Math.abs(delta) < 18) return;
    event.preventDefault();
    rotateRankingCard(card, entry, delta > 0 ? 1 : -1);
    gesture.x = event.clientX;
  });
  const stopRotation = () => {
    gesture = null;
    viewport.classList.remove('dragging');
  };
  viewport.addEventListener('pointerup', stopRotation);
  viewport.addEventListener('pointercancel', stopRotation);
  viewport.addEventListener('keydown', (event) => {
    if (!['ArrowLeft', 'ArrowRight'].includes(event.key)) return;
    event.preventDefault();
    rotateRankingCard(card, entry, event.key === 'ArrowRight' ? 1 : -1);
  });
}

function rankingCard(entry) {
  const card = document.createElement('article');
  card.className = `ranking-card rank-${entry.rank}${entry.rank <= 3 ? ' animated' : ' compact'}`;
  card.dataset.rank = String(entry.rank);
  card.dataset.direction = String(
    entry.rank === 2 ? 1 : entry.rank === 3 ? 7 : 0,
  );
  const medal = document.createElement('b');
  medal.className = 'ranking-medal';
  medal.textContent = `第 ${entry.rank} 名`;
  const viewport = document.createElement('div');
  viewport.className = 'ranking-character-viewport';
  viewport.setAttribute(
    'aria-label',
    `${entry.name}的角色外觀，${showcaseDirectionLabels[Number(card.dataset.direction)]}，可左右拖曳旋轉`,
  );
  const sprite = document.createElement('div');
  sprite.className = 'ranking-character-sprite';
  const headBack = document.createElement('span');
  headBack.className =
    'ranking-character-layer ranking-head-back-layer';
  const headLowBack = document.createElement('span');
  headLowBack.className =
    'ranking-character-layer ranking-head-low-back-layer';
  const headMidBack = document.createElement('span');
  headMidBack.className =
    'ranking-character-layer ranking-head-mid-back-layer';
  const weaponBack = document.createElement('span');
  weaponBack.className =
    'ranking-character-layer ranking-weapon-back-layer';
  const hairBack = document.createElement('span');
  hairBack.className =
    'ranking-character-layer ranking-hair-back-layer';
  const body = document.createElement('span');
  body.className = 'ranking-character-layer ranking-body-layer';
  const hairFront = document.createElement('span');
  hairFront.className =
    'ranking-character-layer ranking-hair-front-layer';
  const unavailable = document.createElement('span');
  unavailable.className = 'ranking-character-unavailable';
  unavailable.textContent = '職業外觀製作中';
  const weaponFront = document.createElement('span');
  weaponFront.className =
    'ranking-character-layer ranking-weapon-front-layer';
  const headFront = document.createElement('span');
  headFront.className =
    'ranking-character-layer ranking-head-front-layer';
  const headLowFront = document.createElement('span');
  headLowFront.className =
    'ranking-character-layer ranking-head-low-front-layer';
  const headMidFront = document.createElement('span');
  headMidFront.className =
    'ranking-character-layer ranking-head-mid-front-layer';
  sprite.append(
    headBack,
    headMidBack,
    headLowBack,
    weaponBack,
    hairBack,
    body,
    weaponFront,
    hairFront,
    headLowFront,
    headMidFront,
    headFront,
  );
  viewport.append(sprite, unavailable);
  if (petsEnabled && entry.rank <= 3 && window.PetShowcaseMode) {
    const petShowcase = document.createElement('span');
    petShowcase.className = 'ranking-pet-showcase';
    petShowcase.setAttribute('aria-hidden', 'true');
    const showcase = window.PetShowcaseMode.createCharacterShowcase({
      characterAppearance: entry.appearance ?? null,
      equipmentAppearance: entry.equipmentAppearance ?? null,
      pet: entry.pet ?? null,
      title: entry.title ?? null,
      seasonInfo: entry.seasonInfo ?? null,
    });
    window.PetShowcaseMode.render(petShowcase, showcase);
    viewport.append(petShowcase);
  }
  const name = document.createElement('strong');
  name.textContent = entry.name;
  const levels = document.createElement('small');
  levels.textContent = `${jobNames[entry.classId] ?? `職業 ${entry.classId}`}　Base ${entry.baseLevel} / Job ${entry.jobLevel}`;
  card.append(medal, viewport, name, levels);
  setupRankingCardRotation(viewport, card, entry);
  attachRankingPaperdoll(card, entry);
  paintRankingCharacter(card, entry, 'stand', 0);
  return card;
}

function renderRanking() {
  const podium = $('#rankingPodium');
  const rows = $('#rankingRows');
  [...podium.children].forEach((card) => card.rankingPaperdoll?.destroy());
  podium.replaceChildren(...rankingState.entries.slice(0, 10).map(rankingCard));
  rows.replaceChildren();
  for (const entry of rankingState.entries.slice(10)) {
    const row = document.createElement('tr');
    for (const value of [
      entry.rank,
      entry.name,
      jobNames[entry.classId] ?? `職業 ${entry.classId}`,
      `Lv. ${entry.baseLevel}`,
      `Lv. ${entry.jobLevel}`,
    ]) {
      const cell = document.createElement('td');
      cell.textContent = String(value);
      row.append(cell);
    }
    rows.append(row);
  }
  if (!rankingState.entries.length) {
    const empty = document.createElement('p');
    empty.className = 'ranking-empty';
    empty.textContent = '這個職業目前還沒有上榜角色。';
    podium.append(empty);
  }
  if (rankingState.entries.length <= 10) {
    const row = document.createElement('tr');
    const cell = document.createElement('td');
    cell.colSpan = 5;
    cell.textContent = rankingState.entries.length ? `共 ${rankingState.entries.length} 名，皆已顯示於前十名展示區` : '目前沒有上榜角色';
    row.append(cell);
    rows.append(row);
  }
  const updatedAt = new Date(rankingState.generatedAt);
  $('#rankingUpdated').textContent = Number.isFinite(updatedAt.getTime()) ? `榜單更新（台灣時間）${formatLogTime(updatedAt.toISOString())}` : '尚未載入';
  $('#rankingStatus').textContent = `共 ${rankingState.entries.length} 名，資料快取60秒`;
}

async function loadRanking() {
  const requestId = rankingState.requestId = (rankingState.requestId ?? 0) + 1;
  const classId = Number($('#rankingJob').value), scope = captureClassicAccountScope();
  const current = () => scope.isCurrent() && rankingState.requestId === requestId && Number($('#rankingJob').value) === classId;
  rankingState.loading = true;
  $('#rankingRefresh').disabled = true;
  $('#rankingStatus').textContent = '正在讀取排行榜';
  try {
    await loadCharacterShowcase();
    if (!current()) return;
    const query = new URLSearchParams({ classId: String(classId) });
    const data = await api(`/api/rankings?${query}`, {isCurrent: current});
    if (!current()) return;
    rankingState.classId = classId;
    rankingState.loaded = true;
    rankingState.entries = data.ranking.entries;
    rankingState.generatedAt = data.ranking.generatedAt;
    renderRanking();
  } catch (error) {
    if (current()) $('#rankingStatus').textContent = error.message;
  } finally {
    if (current()) {
      rankingState.loading = false;
      $('#rankingRefresh').disabled = false;
    }
  }
}

function setupRankings() {
  const select = $('#rankingJob');
  for (const classId of rankingJobIds) {
    const option = document.createElement('option');
    option.value = String(classId);
    option.textContent = jobNames[classId];
    select.append(option);
  }
  select.addEventListener('change', () => void loadRanking());
  $('#rankingRefresh').addEventListener('click', () => void loadRanking());
  const actionTimeline = [
    ['stand', 6000],
    ['walk', 3500],
    ['stand', 4500],
    ['sit', 2500],
    ['stand', 4500],
    ['attack', 1200],
  ];
  const actionCycle = actionTimeline.reduce(
    (total, [, duration]) => total + duration,
    0,
  );
  const actionAt = (now, rank) => {
    let elapsed = (now + (rank - 1) * 900) % actionCycle;
    for (const [action, duration] of actionTimeline) {
      if (elapsed < duration) return action;
      elapsed -= duration;
    }
    return 'stand';
  };
  // phone-std 8b: no frame runs while another page is shown; the tab starts it again (this listener comes after app.js's, which shows the page).
  let frame = 0;
  const animate = (now) => {
    if (!$('#rankings').classList.contains('active')) return;
    document.querySelectorAll('.ranking-card.animated').forEach((card) => {
      const entry = rankingState.entries[Number(card.dataset.rank) - 1];
      if (!entry) return;
      const action = actionAt(now, entry.rank);
      paintRankingCharacter(card, entry, action, now);
    });
    frame = requestAnimationFrame(animate);
  };
  $('[data-tab="rankings"]').addEventListener('click', () => { cancelAnimationFrame(frame); frame = requestAnimationFrame(animate); });
}
