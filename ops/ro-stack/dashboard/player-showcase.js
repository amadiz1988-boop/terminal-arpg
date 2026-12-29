// G8L-211 M4: character showcase data and drawing, character selection summary, moved verbatim from app.js (declarations only).
// Classic script loaded right before app.js and listed before it in scripts/lib/player-page-source.mjs; every top-level
// statement (wiring, timers, boot) stays in app.js, so nothing runs in a new order. Functions read app.js state when called.
const showcaseActionLabels = Object.freeze({
  stand: '站立',
  walk: '走路',
  sit: '坐下',
  attack: '攻擊',
});
const showcaseDirectionLabels = [
  '正面',
  '左前方',
  '左側',
  '左後方',
  '背面',
  '右後方',
  '右側',
  '右前方',
];
const showcaseCycleDuration = 10000;
const showcaseManualPauseDuration = 60000;
const showcasePreloads = new Map();
const rankingJobIds = Object.freeze([
  // job-table:begin ranking
  0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 14, 15, 16, 17, 18, 19, 20, 23, 24, 25, 4001, 4002, 4003, 4004, 4005, 4006, 4007, 4008, 4009, 4010, 4011, 4012, 4013, 4015, 4016, 4017, 4018, 4019, 4020, 4021, 4046, 4047, 4049, 4054, 4055, 4056, 4057, 4058, 4059, 4060, 4061, 4062, 4063, 4064, 4065, 4066, 4067, 4068, 4069, 4070, 4071, 4072, 4073, 4074, 4075, 4076, 4077, 4078, 4079,
  // job-table:end ranking
]);
// Two ids, one name: the ranking offers one choice for both and the server lists the players of both.
const rankingSameJob = Object.freeze({
  // job-table:begin same-name
  4060: 4054,
  4061: 4055,
  4062: 4056,
  4063: 4057,
  4064: 4058,
  4065: 4059,
  4073: 4066,
  4074: 4067,
  4075: 4068,
  4076: 4069,
  4077: 4070,
  4078: 4071,
  4079: 4072,
  // job-table:end same-name
});
const rankingState = {
  classId: null,
  loading: false,
  loaded: false,
  entries: [],
  generatedAt: 0,
};
function showcaseAsset(layer, action, equipment = characterShowcase.equipment) {
  const rightHand = equipment.find((item) => item.slot === 'rightHand');
  const resolvedWeapon = rightHand
    ? window.roAssetResolver?.resolveEquipmentAsset(rightHand)
    : null;
  const hasBow = String(rightHand?.weaponType ?? resolvedWeapon?.weaponType ?? '')
    .toLocaleLowerCase('en') === 'bow';
  const actionKey = action === 'attack' && hasBow ? 'bowAttack' : action;
  // G8L-211 R4: a layer without ATTACK2's sheet (a shield the client has no swing for) holds the READYFIGHT one, not the stand pose.
  const entry = layer?.[actionKey] ?? layer?.[action] ?? (action === 'bowAttack' ? layer?.attack : null) ?? layer?.stand;
  return entry?.src ? entry : null;
}
async function preloadCharacterShowcase() {
  if (window.RoAppearanceEnabled) return;
  if (!characterShowcase.manifest) await loadCharacterShowcase({ preload: false });
  const c = characterShowcase.character;
  if (!characterShowcase.manifest || !c) return;
  const body = $('#paperdollBody');
  if (body) window.RoPaperdollFit?.setFallbackBody?.(body, c, noviceFallbackAllowed(c), paperdollAsset);
  const signature = `${c.classId}|${c.sex}|${c.hair}|${JSON.stringify(c.look)}|${characterShowcase.equipment.map((item) => `${item.slot}:${item.itemId}`).join(',')}`;
  const generation = ++characterShowcase.preloadGeneration;
  if (characterShowcase.loadedSignature === signature) {
    characterShowcase.assetsReady = true;
    return;
  }
  if (c.look?.job === 32767) { renderCharacterShowcase(); return; }
  characterShowcase.assetsReady = false;
  $('#paperdollStage')?.classList.add('showcase-fallback');
  const sources = new Set();
  for (const layer of Object.values(currentShowcaseLayers())) {
    for (const actionName of Object.keys(showcaseActionLabels)) {
      const asset = showcaseAsset(layer, actionName);
      for (const source of [asset?.src, asset?.backSrc, asset?.frontSrc])
        if (source) sources.add(source);
    }
  }
  // G8L-203: optional sheets may fail (body+hair required); measure the rig for the integer fit.
  const rig = await window.RoPaperdollFit?.loadRig({ ...characterShowcase.manifest, look: c.look, sources: [...sources], layers: currentShowcaseLayers(),
    actions: Object.keys(showcaseActionLabels), assetFor: showcaseAsset, anchorOffset: layerAnchorOffset, loadImage: preloadShowcaseSource,
    isCurrent: () => generation === characterShowcase.preloadGeneration });
  if (!rig?.ready) return;
  Object.assign(characterShowcase, { fitBounds: rig.fitBounds, loadedSignature: signature, assetsReady: true });
  applyShowcaseFit();
  renderCharacterShowcase();
}

// G8L-203: uniform integer fit of the whole rig inside the existing frame (never resized).
const applyShowcaseFit = () => window.RoPaperdollFit?.applyFit($('#paperdollSprite'), characterShowcase.fitBounds, characterShowcase.manifest);
// Attachment basis. HEAD, HAIR, UPPER_HEADGEAR, MID_HEADGEAR and
// LOWER_HEADGEAR are all ordinary layers of one character rig, so every layer is
// placed by aligning its own per-frame anchor onto the *body's resolved frame
// anchor*. This is a single shared head/neck basis: headgear can never compute
// its own independent transform. When a layer ships fewer frames than the body
// it holds its closest authored frame for the sprite, but the reference anchor
// always comes from the body frame the character is actually rendering, so the
// layer stays welded to the head instead of drifting a frame behind.
function layerAnchorOffset(
  asset,
  reference,
  direction,
  layerFrame,
  referenceFrame = layerFrame,
) {
  const ownFrames = asset?.anchors?.[direction] ?? [];
  const referenceFrames = reference?.anchors?.[direction] ?? [];
  const own = ownFrames.length
    ? ownFrames[layerFrame % ownFrames.length]
    : null;
  const target = referenceFrames.length
    ? referenceFrames[referenceFrame % referenceFrames.length]
    : null;
  return own && target
    ? { x: target.offsetX - own.offsetX, y: target.offsetY - own.offsetY }
    : { x: 0, y: 0 };
}

function paintShowcaseLayer(element, asset, pose, source = asset?.src) {
  if (!element) return false;
  if (!asset || !source) {
    delete element.dataset.showcaseFrame;
    element.style.backgroundImage = '';
    element.style.transform = '';
    return false;
  }
  // Single canonical pose: every body/hair/equipment layer renders the exact
  // frame index and direction the body is rendering. A layer never advances its
  // own animation clock, so it cannot lag or drift a state behind the body; if
  // it has fewer authored frames it holds the closest valid frame instead of
  // cycling independently off the head.
  const count = Math.max(1, Number(asset.frameCounts?.[pose.direction] ?? 1));
  const safeFrame = Math.min(pose.frame, count - 1);
  const anchor = layerAnchorOffset(
    asset,
    pose.bodyAsset,
    pose.direction,
    safeFrame,
    pose.frame,
  );
  const frameKey = `${source}|${pose.direction}|${safeFrame}|${anchor.x}|${anchor.y}`;
  if (element.dataset.showcaseFrame !== frameKey) {
    element.dataset.showcaseFrame = frameKey;
    element.style.backgroundImage = `url("${source}")`;
    element.style.backgroundPosition = `${-safeFrame * 96}px ${-pose.direction * 160}px`;
    element.style.transform = `translate(${anchor.x}px, ${anchor.y}px)`;
  }
  return true;
}

// Authoritative pose state for the paperdoll. Action, direction, frame index
// and the body anchor are resolved exactly once per render, and every layer is
// painted against this single object.
function showcasePose(now = performance.now()) {
  const layers = currentShowcaseLayers();
  const bodyAsset = showcaseAsset(layers.body, characterShowcase.action);
  const direction = characterShowcase.direction;
  const frameCount = Math.max(
    1,
    Number(bodyAsset?.frameCounts?.[direction] ?? 1),
  );
  const frame = ['stand', 'sit'].includes(characterShowcase.action)
    ? 0
    : Math.floor(
        (now - characterShowcase.actionStartedAt) /
          Math.max(25, Number(bodyAsset?.delay ?? 100)),
      ) % frameCount;
  return { action: characterShowcase.action, direction, frame, frameCount, bodyAsset, layers };
}

function renderCharacterShowcase(now = performance.now()) {
  if (globalThis.RoAppearanceEnabled) { // globalThis: this function is sliced into window-less VM contexts by W-LOOK tests
    void globalThis.RoAppearancePaperdoll?.update({look: characterShowcase.character?.look, action: characterShowcase.action, dir: characterShowcase.direction, showEquipment: $('#paperdollEquipmentVisible')?.checked !== false});
    return;
  }
  const stage = $('#paperdollStage');
  const manifest = characterShowcase.manifest;
  const c = characterShowcase.character;
  if (!stage || !manifest || !c) return;
  stage.style.visibility = c.look?.job === 32767 ? 'hidden' : '';
  if (c.look?.job === 32767) return;
  if (!characterShowcase.assetsReady) {
    stage.classList.add('showcase-fallback');
    return;
  }
  const pose = showcasePose(now);
  const { hair, headTop, headMid, headLow, weapon, shield } = pose.layers;
  const bodyReady = paintShowcaseLayer(
    $('#paperdollBodyLayer'),
    pose.bodyAsset,
    pose,
  );
  const hairAsset = showcaseAsset(hair, pose.action);
  paintShowcaseLayer(
    $('#paperdollHairBackLayer'),
    hairAsset,
    pose,
    hairAsset?.backSrc,
  );
  const hairReady = paintShowcaseLayer(
    $('#paperdollHairFrontLayer'),
    hairAsset,
    pose,
    hairAsset?.frontSrc,
  ) || c.look?.hair === 0;
  const headTopAsset = showcaseAsset(headTop, pose.action);
  const headMidAsset = showcaseAsset(headMid, pose.action);
  const headLowAsset = showcaseAsset(headLow, pose.action);
  paintShowcaseLayer(
    $('#paperdollHeadBackLayer'),
    headTopAsset,
    pose,
    headTopAsset?.backSrc,
  );
  paintShowcaseLayer(
    $('#paperdollHeadFrontLayer'),
    headTopAsset,
    pose,
    headTopAsset?.frontSrc,
  );
  paintShowcaseLayer(
    $('#paperdollHeadMidBackLayer'),
    headMidAsset,
    pose,
    headMidAsset?.backSrc,
  );
  paintShowcaseLayer(
    $('#paperdollHeadMidFrontLayer'),
    headMidAsset,
    pose,
    headMidAsset?.frontSrc,
  );
  paintShowcaseLayer(
    $('#paperdollHeadLowBackLayer'),
    headLowAsset,
    pose,
    headLowAsset?.backSrc,
  );
  paintShowcaseLayer(
    $('#paperdollHeadLowFrontLayer'),
    headLowAsset,
    pose,
    headLowAsset?.frontSrc,
  );
  const weaponAsset = showcaseAsset(weapon, pose.action);
  paintShowcaseLayer(
    $('#paperdollWeaponBackLayer'),
    weaponAsset,
    pose,
    weaponAsset?.backSrc,
  );
  paintShowcaseLayer(
    $('#paperdollWeaponFrontLayer'),
    weaponAsset,
    pose,
    weaponAsset?.frontSrc,
  );
  const shieldAsset = showcaseAsset(shield, pose.action);
  paintShowcaseLayer(
    $('#paperdollShieldBackLayer'),
    shieldAsset,
    pose,
    shieldAsset?.backSrc,
  );
  paintShowcaseLayer(
    $('#paperdollShieldFrontLayer'),
    shieldAsset,
    pose,
    shieldAsset?.frontSrc,
  );
  stage.classList.toggle('showcase-fallback', !(bodyReady && hairReady));
  playConfirmedJobChangeSound(c, bodyReady && hairReady);
  const uiSignature = `${c.name}|${characterShowcase.action}|${characterShowcase.direction}`;
  if (characterShowcase.lastUiSignature !== uiSignature) {
    characterShowcase.lastUiSignature = uiSignature;
    stage.setAttribute(
      'aria-label',
      `${c.name}，${showcaseActionLabels[characterShowcase.action]}，${showcaseDirectionLabels[characterShowcase.direction]}。可左右拖曳旋轉角色。`,
    );
    document.querySelectorAll('[data-showcase-action]').forEach((button) => {
      button.classList.toggle(
        'active',
        button.dataset.showcaseAction === characterShowcase.action,
      );
    });
  }
}

function selectShowcaseAction(action, hold = showcaseCycleDuration) {
  if (!showcaseActionLabels[action]) return;
  const now = performance.now();
  characterShowcase.action = action;
  characterShowcase.actionStartedAt = now;
  characterShowcase.nextCycleAt = now + hold;
  renderCharacterShowcase(now);
}

function rotateShowcase(step) {
  const remaining = Math.max(
    0,
    characterShowcase.nextCycleAt - performance.now(),
  );
  characterShowcase.direction =
    (characterShowcase.direction + step + 8) % 8;
  selectShowcaseAction('stand', remaining);
}
function setAuthLoading(visible, message = '登入中，請稍候……') {
  const loading = $('#authLoading');
  if (!loading) return;
  loading.classList.toggle('hidden', !visible);
  loading.setAttribute('aria-busy', String(visible));
  $('#authLoadingMessage').textContent = message;
}

async function prepareCharacterSelectionCore(character, isCurrent = captureClassicAccountScope().isCurrent) {
  characterShowcase.character = character;
  characterShowcase.equipment = character.equipment ?? [];
  if (window.RoAppearanceEnabled) {
    await window.RoAppearanceReady;
    if (!isCurrent()) return;
    window.RoSelectionPaperdoll ??= window.RoAppearanceModule?.mountAppearancePaperdoll({
      lookApi: window.RoAppearanceLookApi,
      stageSelector: '#selectPaperdoll',
      canvasSelector: '#selectAppearance', unavailableMessage: '紙娃娃素材尚未就緒', fine: true, shadow: true,
    });
    await window.RoSelectionPaperdoll?.update({look: character.look, action: 'stand', dir: Number($('#selectPaperdoll').dataset.direction ?? 0)});
    if (window.RoSelectionPaperdoll?.active) return window.RoSelectionPaperdoll.status === 'ready';
  }
  if (!isCurrent()) return;
  const selectPaperdoll = $('#selectPaperdoll');
  selectPaperdoll.replaceChildren();
  selectPaperdoll.style.backgroundImage = '';
  selectPaperdoll.textContent = '紙娃娃素材尚未就緒';
  selectPaperdoll.setAttribute('aria-label', '角色紙娃娃素材尚未就緒');
  return false;
}

function renderCharacterSelectionSummary(character) {
  const value = (input, fallback = '未提供') =>
    input === null || input === undefined || input === ''
      ? fallback
      : Number.isFinite(Number(input))
        ? Number(input).toLocaleString()
        : String(input);
  const baseExp = value(character.baseExp);
  $('#selectCharacterExp').textContent = baseExp;
  $('#selectCharacterHp').textContent = `${value(character.hp)} / ${value(character.maxHp)}`;
  $('#selectCharacterSp').textContent = `${value(character.sp)} / ${value(character.maxSp)}`;
  const stats = [
    ['STR', character.str],
    ['AGI', character.agi],
    ['VIT', character.vit],
    ['INT', character.int],
    ['DEX', character.dex],
    ['LUK', character.luk],
  ];
  $('#selectCharacterStats').textContent = stats
    .map(([name, stat]) => `${name} ${value(stat)}`)
    .join('　');
  stats.forEach(([name, stat]) => {
    const key = name[0] + name.slice(1).toLowerCase();
    $(`#selectCharacter${key}`).textContent = value(stat);
  });
  $('#selectCharacterMap').textContent = value(character.map);
  const zeny = value(character.zeny);
  $('#selectCharacterZeny').textContent = zeny;
  $('#selectCharacterZenyDisplay').textContent = zeny;
}

function setupCharacterShowcase() {
  const stage = $('#paperdollStage');
  if (!stage) return;
  new ResizeObserver(() => applyShowcaseFit()).observe($('#paperdollSprite').parentElement);
  stage.addEventListener('pointerdown', (event) => {
    if (event.target.closest('button, input, label')) return;
    characterShowcase.dragging = true;
    characterShowcase.lastPointerX = event.clientX;
    stage.classList.add('dragging');
    stage.setPointerCapture(event.pointerId);
    const remaining = Math.max(
      0,
      characterShowcase.nextCycleAt - performance.now(),
    );
    selectShowcaseAction('stand', remaining);
  });
  stage.addEventListener('pointermove', (event) => {
    if (!characterShowcase.dragging) return;
    const delta = event.clientX - characterShowcase.lastPointerX;
    if (Math.abs(delta) < 18) return;
    rotateShowcase(delta > 0 ? 1 : -1);
    characterShowcase.lastPointerX = event.clientX;
  });
  const stopDragging = () => {
    characterShowcase.dragging = false;
    stage.classList.remove('dragging');
  };
  stage.addEventListener('pointerup', stopDragging);
  stage.addEventListener('pointercancel', stopDragging);
  stage.addEventListener('keydown', (event) => {
    if (!['ArrowLeft', 'ArrowRight'].includes(event.key)) return;
    event.preventDefault();
    rotateShowcase(event.key === 'ArrowRight' ? 1 : -1);
  });
  $('#paperdollRotateLeft')?.addEventListener('click', () =>
    rotateShowcase(-1),
  );
  $('#paperdollRotateRight')?.addEventListener('click', () =>
    rotateShowcase(1),
  );
  document.querySelectorAll('[data-showcase-action]').forEach((button) => {
    button.addEventListener('click', () =>
      selectShowcaseAction(
        button.dataset.showcaseAction,
        showcaseManualPauseDuration,
      ),
    );
  });
  const equipmentVisible = $('#paperdollEquipmentVisible');
  const storedEquipmentVisibility = localStorage.getItem(
    'ro-showcase-equipment-visible',
  );
  equipmentVisible.checked = storedEquipmentVisibility !== '0';
  stage.classList.toggle(
    'hide-showcase-equipment',
    !equipmentVisible.checked,
  );
  equipmentVisible.addEventListener('change', () => {
    stage.classList.toggle(
      'hide-showcase-equipment',
      !equipmentVisible.checked,
    );
    localStorage.setItem(
      'ro-showcase-equipment-visible',
      equipmentVisible.checked ? '1' : '0',
    );
    if (window.RoAppearanceEnabled) renderCharacterShowcase();
  });
  if (window.RoAppearanceEnabled) return; // RAP controller owns the visible-only RAF.
  const cycle = ['stand', 'sit', 'stand', 'walk', 'attack'];
  let cycleIndex = 0;
  const animate = (now) => {
    if (!characterShowcase.dragging && now >= characterShowcase.nextCycleAt) {
      cycleIndex = (cycleIndex + 1) % cycle.length;
      selectShowcaseAction(cycle[cycleIndex], showcaseCycleDuration);
    }
    renderCharacterShowcase(now);
    requestAnimationFrame(animate);
  };
  requestAnimationFrame(animate);
}
