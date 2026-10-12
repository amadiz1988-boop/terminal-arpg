(() => {
  const layer = document.querySelector('#petCompanion');
  const game = document.querySelector('#game');
  const pet = layer?.querySelector('.pet-companion');
  const symbol = layer?.querySelector('.pet-symbol');
  const stateLabel = layer?.querySelector('.pet-state');
  const message = layer?.querySelector('.pet-reaction-message');
  const settingsApi = window.PetCompanionSettings;
  if (!layer || !game || !pet || !stateLabel || !message || !settingsApi) return;

  const MOTION = Object.freeze({
    pantDistance: 600,
    pantDuration: 1500,
    reducedMotionWalkScale: 0.7,
    restAfter: 30_000,
    sleepAfter: 90_000,
    annoyedClicks: 4,
    annoyedWindow: 2500,
  });
  const activityProfiles = Object.freeze({
    quiet: Object.freeze({
      idleDistance: 140,
      runDistance: 420,
      walkSpeed: 140,
      runSpeed: 360,
      ambientDelay: 0,
    }),
    normal: Object.freeze({
      idleDistance: 80,
      runDistance: 300,
      walkSpeed: 180,
      runSpeed: 430,
      ambientDelay: 0,
    }),
    lively: Object.freeze({
      idleDistance: 48,
      runDistance: 220,
      walkSpeed: 220,
      runSpeed: 500,
      ambientDelay: 12_000,
    }),
  });
  const sizeBehaviors = Object.freeze({
    normal: Object.freeze({
      minimumFollowDistance: 0,
      minimumRunDistance: 0,
      speedScale: 1,
      avoidanceMargin: 6,
      softPenalty: 1,
      edgeFirst: false,
      majorContextOnly: false,
      ambientAllowed: true,
      overlapOpacity: 1,
    }),
    large: Object.freeze({
      minimumFollowDistance: 180,
      minimumRunDistance: 560,
      speedScale: 0.82,
      avoidanceMargin: 20,
      softPenalty: 3,
      edgeFirst: true,
      majorContextOnly: false,
      ambientAllowed: false,
      overlapOpacity: 0.96,
    }),
    showcase: Object.freeze({
      minimumFollowDistance: 280,
      minimumRunDistance: 760,
      speedScale: 0.68,
      avoidanceMargin: 14,
      softPenalty: 0.2,
      edgeFirst: true,
      majorContextOnly: true,
      ambientAllowed: false,
      overlapOpacity: 0.88,
    }),
  });
  const companionEvents = ['pointerdown', 'pointermove', 'keydown', 'touchstart'];
  const interactiveSelector = [
    'button',
    'input',
    'select',
    'textarea',
    'a[href]',
    '[role="tab"]',
    '.ro-equipment-scale-content',
    '.equip-slot',
    '.inventory-item',
    '[role="dialog"]',
    '.card-art-preview-panel',
    '[tabindex]:not([tabindex="-1"])',
  ].join(',');
  const softAvoidSelector = [
    '.console',
    '.status-layout',
    '.skill-list',
    '.equipment-window',
    '.equipment-bag',
    '.inventory-list',
    '.map-monster-list',
    '.ranking-table-scroll',
    '.session-grid',
    '.loot-summary',
  ].join(',');
  const state = {
    x: -90,
    y: Math.max(8, innerHeight - 110),
    targetX: 8,
    targetY: 8,
    animation: 'idle',
    facing: 'right',
    currentAnchor: null,
    sizeMode: 'normal',
    dockSide: null,
    contextOpacity: 1,
  };
  let settings = settingsApi.read();
  let frame = 0;
  let lastFrame = 0;
  let pantOnArrival = false;
  let petClickTimes = [];
  let lastActivityAt = Date.now();
  let lastScrollInputAt = 0;
  let fastScrollUntil = 0;
  let lastScroll = { source: window, position: scrollY, at: performance.now() };
  let combatLogUntil = 0;
  let resting = false;
  let reactionTimer = 0;
  let messageTimer = 0;
  let inactivityTimer = 0;
  let ambientTimer = 0;
  let resizeObserver = null;
  let activePanelObserver = null;
  let dynamicContentObserver = null;
  let dynamicFollowTimer = 0;
  let sizeFollowTimer = 0;
  let interactionFadeTimer = 0;
  let listenersAttached = false;
  const behaviorMetrics = {
    followRequests: 0,
    pathStarts: 0,
    suppressedFollows: 0,
    dynamicReassessments: 0,
  };

  function profile() {
    const activity = activityProfiles[settings.pet_activity_level] ?? activityProfiles.normal;
    const size = sizeBehaviors[state.sizeMode];
    return {
      ...activity,
      idleDistance: Math.max(activity.idleDistance, size.minimumFollowDistance),
      runDistance: Math.max(activity.runDistance, size.minimumRunDistance),
      walkSpeed: activity.walkSpeed * size.speedScale,
      runSpeed: activity.runSpeed * size.speedScale,
      ambientDelay: size.ambientAllowed ? activity.ambientDelay : 0,
    };
  }

  function sizeBehavior() {
    return sizeBehaviors[state.sizeMode];
  }

  function updateSizeMode() {
    const mobile = matchMedia('(max-width: 650px)').matches;
    const effectiveSize = mobile
      ? Math.min(settings.pet_companion_size, 160)
      : settings.pet_companion_size;
    state.sizeMode = settingsApi.getPetSizeMode(effectiveSize, mobile);
    pet.dataset.petSizeMode = state.sizeMode;
    layer.dataset.petSizeMode = state.sizeMode;
    if (state.sizeMode === 'normal') setInteractionFade(false);
    return state.sizeMode;
  }

  function clamp(value, minimum, maximum) {
    return Math.min(Math.max(value, minimum), Math.max(minimum, maximum));
  }

  function isVisible(rect) {
    return (
      rect.width > 0 &&
      rect.height > 0 &&
      rect.bottom > 0 &&
      rect.right > 0 &&
      rect.top < innerHeight &&
      rect.left < innerWidth
    );
  }

  function movementForDistance(distance, fastScroll) {
    const current = profile();
    if (fastScroll || distance > current.runDistance) return 'run';
    if (distance >= current.idleDistance) return 'walk';
    return 'idle';
  }

  function setAnimation(animation) {
    const spriteSource =
      window.PetSpriteSource?.resolve(animation, settings.pet_companion_species) ?? null;
    const animationMeta =
      window.PetSpriteSource?.animationMeta(animation, settings.pet_companion_species) ?? null;
    const fallback = !spriteSource;
    if (spriteSource) pet.style.setProperty('--pet-sprite-image', `url('${spriteSource}')`);
    else pet.style.removeProperty('--pet-sprite-image');
    pet.dataset.animation = animation;
    pet.dataset.petAnimation = animation;
    pet.dataset.petRenderer = fallback ? 'placeholder' : 'sprite';
    pet.dataset.petFallback = String(fallback);
    pet.dataset.petVariableAtlas = String(Boolean(animationMeta));
    if (animationMeta) {
      pet.style.setProperty('--pet-sheet-columns', animationMeta.columns);
      pet.style.setProperty('--pet-animation-duration', `${animationMeta.durationMs}ms`);
      pet.dataset.petPlayback = animationMeta.playback;
    } else {
      pet.style.removeProperty('--pet-sheet-columns');
      pet.style.removeProperty('--pet-animation-duration');
      delete pet.dataset.petPlayback;
    }
    pet.dataset.petRendererSource = spriteSource
      ? (window.PetSpriteSource?.sourceFor(animation, settings.pet_companion_species) ?? 'local-v1')
      : 'local-v1';
    stateLabel.textContent =
      animation === 'sleep'
        ? 'Zzz'
        : animation === 'pant'
          ? '呼…'
          : animation === 'happy' || animation === 'play'
            ? '♪'
            : animation === 'angry'
              ? '哼！'
              : animation === 'sad'
                ? '嗚…'
                : '';
    state.animation = animation;
  }

  function happyDuration(minimumMs) {
    const originalMs = window.PetSpriteSource?.animationMeta('happy', settings.pet_companion_species)?.durationMs;
    return Math.max(minimumMs, Number(originalMs) || 0);
  }

  function moodAnimation(mood) {
    return window.PetSpriteSource?.resolve(mood, settings.pet_companion_species) ? mood : 'happy';
  }

  function moodDuration(mood, minimumMs) {
    const originalMs = window.PetSpriteSource?.animationMeta(mood, settings.pet_companion_species)?.durationMs;
    return Math.max(minimumMs, Number(originalMs) || 0);
  }

  function playMood(mood, minimumMs) {
    const animation = moodAnimation(mood);
    setAnimation(animation);
    clearTimeout(reactionTimer);
    reactionTimer = setTimeout(() => follow(false, 'reaction'), moodDuration(animation, minimumMs));
    return animation;
  }

  function selectedSpecies() {
    return window.PetSpriteSource?.describe(settings.pet_companion_species) ?? {
      id: 'bulbasaur',
      displayName: '妙蛙種子',
      symbol: '🌱',
    };
  }

  function syncSpecies() {
    const selected = selectedSpecies();
    pet.dataset.petSpecies = selected.id;
    pet.setAttribute('aria-label', `和${selected.displayName}互動`);
    if (symbol) symbol.textContent = selected.symbol;
    setAnimation(state.animation);
  }

  function renderPosition() {
    const depth = clamp((state.y + pet.offsetHeight) / innerHeight, 0, 1);
    const scale = state.sizeMode === 'normal' ? 0.88 + depth * 0.18 : 1;
    pet.style.transform = `translate3d(${state.x}px,${state.y}px,0) scale(${scale})`;
    pet.dataset.facing = state.facing;
    pet.dataset.anchor = state.currentAnchor ?? '';
  }

  function stopMovement() {
    if (frame) cancelAnimationFrame(frame);
    frame = 0;
    lastFrame = 0;
  }

  function finishMovement() {
    stopMovement();
    if (!pantOnArrival) {
      setAnimation('idle');
      return;
    }
    pantOnArrival = false;
    setAnimation('pant');
    clearTimeout(reactionTimer);
    reactionTimer = setTimeout(() => setAnimation('idle'), MOTION.pantDuration);
  }

  function animate(now) {
    if (!listenersAttached || !settings.pet_companion_enabled) {
      stopMovement();
      return;
    }
    const dx = state.targetX - state.x;
    const dy = state.targetY - state.y;
    const distance = Math.hypot(dx, dy);
    if (distance < 1.5) {
      state.x = state.targetX;
      state.y = state.targetY;
      renderPosition();
      finishMovement();
      return;
    }
    const elapsed = lastFrame ? Math.min(32, now - lastFrame) : 16;
    lastFrame = now;
    const current = profile();
    const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
    const baseSpeed = state.animation === 'run' ? current.runSpeed : current.walkSpeed;
    const speed = reducedMotion
      ? Math.min(baseSpeed, current.walkSpeed) * MOTION.reducedMotionWalkScale
      : baseSpeed;
    const step = Math.min(distance, (speed * elapsed) / 1000);
    state.x += (dx / distance) * step;
    state.y += (dy / distance) * step;
    if (Math.abs(dx) > 1) state.facing = dx < 0 ? 'left' : 'right';
    renderPosition();
    frame = requestAnimationFrame(animate);
  }

  function overlapArea(left, right) {
    const width = Math.max(
      0,
      Math.min(left.right, right.right) - Math.max(left.left, right.left),
    );
    const height = Math.max(
      0,
      Math.min(left.bottom, right.bottom) - Math.max(left.top, right.top),
    );
    return width * height;
  }

  function expandedRect(rect, amount) {
    return new DOMRect(
      rect.left - amount,
      rect.top - amount,
      rect.width + amount * 2,
      rect.height + amount * 2,
    );
  }

  function visibleRects(selector) {
    return [...document.querySelectorAll(selector)]
      .filter((element) => !element.closest('#petCompanion'))
      .map((element) => element.getBoundingClientRect())
      .filter(isVisible);
  }

  function showcaseFocalRect(point, width, height) {
    const focalWidth = Math.min(width * 0.24, 260);
    const focalHeight = Math.min(height * 0.28, 280);
    const left = point.x + (width - focalWidth) / 2;
    return new DOMRect(
      left,
      point.y + Math.min(height * 0.1, 100),
      focalWidth,
      focalHeight,
    );
  }

  function hitboxRect(point, width, height) {
    const hitboxSize =
      state.sizeMode === 'normal'
        ? Math.min(width, 120)
        : state.sizeMode === 'large'
          ? Math.min(width, 120)
          : Math.min(width, 128);
    const left = point.x + (width - hitboxSize) / 2;
    const top =
      state.sizeMode === 'showcase'
        ? clamp(
            point.y + height * 0.34,
            8,
            innerHeight -
              (matchMedia('(max-width: 650px)').matches ? 98 : 8) -
              hitboxSize,
          )
        : point.y + height - hitboxSize;
    return new DOMRect(left, top, hitboxSize, hitboxSize);
  }

  function contentHorizontalBounds(mobile = matchMedia('(max-width: 650px)').matches) {
    if (mobile) return { left: 0, right: innerWidth };
    const contentRect = game.getBoundingClientRect();
    const left = clamp(contentRect.left, 0, innerWidth);
    const right = clamp(contentRect.right, 0, innerWidth);
    return right - left >= 240 ? { left, right } : { left: 0, right: innerWidth };
  }

  function anchorCandidates(rect, mobile, anchorName, width, height) {
    const mode = state.sizeMode;
    const bottomGuard = mobile ? 98 : 8;
    const horizontalBounds = contentHorizontalBounds(mobile);
    const contentCenter = (horizontalBounds.left + horizontalBounds.right) / 2;
    if (mode === 'showcase') {
      const edgeInset = clamp(
        width * (mobile ? 0.055 : 0.065),
        32,
        mobile ? 64 : 96,
      );
      const visibleHeight = Math.min(
        height * (mobile ? 0.55 : 0.62),
        innerHeight - bottomGuard,
      );
      const preferredY = clamp(
        rect.top + rect.height / 2 - height * 0.3,
        -height * 0.2,
        innerHeight - bottomGuard - visibleHeight,
      );
      const preferredSide =
        rect.left + rect.width / 2 >= contentCenter ? 'left' : 'right';
      const verticalPositions = [
        preferredY,
        -height * 0.16,
        -height * 0.34,
        innerHeight - bottomGuard - visibleHeight,
      ].filter(
        (value, index, values) =>
          values.findIndex((candidate) => Math.abs(candidate - value) < 2) ===
          index,
      );
      const sidePoints = (side) =>
        verticalPositions.map((y) => ({
          x:
            side === 'left'
              ? horizontalBounds.left + edgeInset - width / 2
              : horizontalBounds.right - edgeInset - width / 2,
          y,
          dockSide: side,
        }));
      return [
        ...sidePoints(preferredSide),
        ...sidePoints(preferredSide === 'left' ? 'right' : 'left'),
      ];
    }

    const bottomLimit = innerHeight - height - bottomGuard;
    const normalize = ({ x, y }) => ({
      x: clamp(
        x,
        horizontalBounds.left + 8,
        horizontalBounds.right - width - 8,
      ),
      y: clamp(y, 8, bottomLimit),
      dockSide: null,
    });
    if (mobile) {
      const nearLeft = rect.left + rect.width / 2 < innerWidth / 2;
      const preferredY = clamp(rect.bottom + 7, 8, bottomLimit);
      const scanRows = [];
      for (let y = 8; y <= bottomLimit; y += 36) scanRows.push(y);
      scanRows.push(bottomLimit);
      scanRows.sort(
        (left, right) =>
          Math.abs(left - preferredY) - Math.abs(right - preferredY),
      );
      return [
        normalize({ x: nearLeft ? 8 : innerWidth - width - 8, y: preferredY }),
        normalize({
          x: nearLeft ? 8 : innerWidth - width - 8,
          y: rect.top - height - 7,
        }),
        ...scanRows.flatMap((y) => [
          normalize({ x: nearLeft ? 8 : innerWidth - width - 8, y }),
          normalize({ x: nearLeft ? innerWidth - width - 8 : 8, y }),
        ]),
      ];
    }
    const anchorPoints = [
      normalize({ x: rect.right + 10, y: rect.bottom - height }),
      normalize({ x: rect.left - width - 10, y: rect.bottom - height }),
      normalize({ x: rect.right - width, y: rect.bottom + 8 }),
      normalize({ x: rect.left, y: rect.bottom + 8 }),
      normalize({ x: rect.right - width - 8, y: rect.bottom - height - 8 }),
    ];
    const edgeRows = [rect.top + rect.height / 2 - height / 2];
    if (state.sizeMode === 'large')
      for (let y = 8; y <= bottomLimit; y += 96) edgeRows.push(y);
    const edgePoints = edgeRows.flatMap((y) => [
      normalize({ x: horizontalBounds.left + 8, y }),
      normalize({ x: horizontalBounds.right - width - 8, y }),
    ]);
    const candidates = sizeBehavior().edgeFirst
      ? [...edgePoints, ...anchorPoints]
      : anchorPoints;
    let hash = 0;
    for (let index = 0; index < anchorName.length; index += 1)
      hash += anchorName.charCodeAt(index);
    const rotation = hash % candidates.length;
    return [...candidates.slice(rotation), ...candidates.slice(0, rotation)];
  }

  function safeTarget(anchor) {
    const rect = anchor.getBoundingClientRect();
    const mobile = matchMedia('(max-width: 650px)').matches;
    const width = pet.offsetWidth || 72;
    const height = pet.offsetHeight || 72;
    const behavior = sizeBehavior();
    const controls = visibleRects(interactiveSelector).map((rect) =>
      expandedRect(rect, behavior.avoidanceMargin),
    );
    const softAreas = visibleRects(softAvoidSelector);
    const candidates = anchorCandidates(
      rect,
      mobile,
      anchor.dataset.petAnchor ?? '',
      width,
      height,
    );
    const activePanelRect = document
      .querySelector('.panel.active')
      ?.getBoundingClientRect();
    const horizontalBounds = contentHorizontalBounds(mobile);
    const preferredSide =
      rect.left + rect.width / 2 >=
      (horizontalBounds.left + horizontalBounds.right) / 2
        ? 'left'
        : 'right';
    const scored = candidates
      .map((point, index) => {
        const petRect = new DOMRect(point.x, point.y, width, height);
        const focalRect =
          state.sizeMode === 'showcase'
            ? showcaseFocalRect(point, width, height)
            : petRect;
        const protectedRects =
          state.sizeMode === 'showcase'
            ? [focalRect, hitboxRect(point, width, height)]
            : state.sizeMode === 'large'
              ? [hitboxRect(point, width, height)]
              : [focalRect];
        const hardOverlap = protectedRects.reduce(
          (sum, protectedRect) =>
            sum +
            controls.reduce(
              (controlSum, control) =>
                controlSum + overlapArea(protectedRect, control),
              0,
            ),
          0,
        );
        const softOverlap = softAreas.reduce(
          (sum, area) => sum + overlapArea(focalRect, area),
          0,
        );
        const activeCoreOverlap = activePanelRect
          ? overlapArea(
              focalRect,
              new DOMRect(
                activePanelRect.left + activePanelRect.width * 0.12,
                activePanelRect.top + activePanelRect.height * 0.12,
                activePanelRect.width * 0.76,
                activePanelRect.height * 0.76,
              ),
            )
          : 0;
        const visualOverlap =
          softAreas.reduce(
            (sum, area) => sum + overlapArea(petRect, area),
            0,
          ) + (activePanelRect ? overlapArea(petRect, activePanelRect) : 0);
        const sidePenalty =
          state.sizeMode === 'showcase' && point.dockSide !== preferredSide
            ? 20_000
            : 0;
        return {
          point,
          index,
          hardOverlap,
          softOverlap,
          activeCoreOverlap,
          visualOverlap,
          score:
            hardOverlap * 1000 +
            activeCoreOverlap * 20 +
            softOverlap * behavior.softPenalty +
            sidePenalty +
            index,
        };
      })
      .sort((left, right) => left.score - right.score);
    const winner = scored[0];
    state.dockSide = winner.point.dockSide;
    pet.dataset.petDock = state.dockSide ?? 'anchor';
    const winnerHitbox = hitboxRect(winner.point, width, height);
    pet.style.setProperty(
      '--pet-hitbox-offset-y',
      `${Math.max(0, winnerHitbox.top - winner.point.y)}px`,
    );
    state.contextOpacity =
      state.sizeMode === 'normal' ||
      winner.visualOverlap === 0
        ? 1
        : behavior.overlapOpacity;
    pet.style.setProperty('--pet-context-opacity', String(state.contextOpacity));
    pet.dataset.petContentOverlap = String(
      winner.visualOverlap > 0,
    );
    pet.dataset.petHardOverlap = String(winner.hardOverlap > 0);
    return winner.point;
  }

  function fallbackAnchor() {
    const viewportCenter = innerHeight / 2;
    return [...document.querySelectorAll('[data-pet-anchor]')]
      .filter((element) => isVisible(element.getBoundingClientRect()))
      .sort((left, right) => {
        const leftRect = left.getBoundingClientRect();
        const rightRect = right.getBoundingClientRect();
        return (
          Math.abs(leftRect.top + leftRect.height / 2 - viewportCenter) -
          Math.abs(rightRect.top + rightRect.height / 2 - viewportCenter)
        );
      })[0];
  }

  function activeAnchor() {
    const combatLog = document.querySelector('[data-pet-anchor="combat-log"]');
    if (
      combatLog &&
      Date.now() < combatLogUntil &&
      isVisible(combatLog.getBoundingClientRect())
    )
      return combatLog;
    const panel = document.querySelector('.panel.active[data-pet-anchor]');
    if (panel && isVisible(panel.getBoundingClientRect())) return panel;
    return fallbackAnchor();
  }

  function follow(fastScroll = false, reason = 'routine') {
    behaviorMetrics.followRequests += 1;
    if (!listenersAttached || !settings.pet_companion_enabled) return;
    if (game.classList.contains('hidden')) return;
    updateSizeMode();
    const behavior = sizeBehavior();
    const majorReasons = new Set(['context', 'viewport', 'size', 'enable', 'test']);
    if (behavior.majorContextOnly && !majorReasons.has(reason)) {
      behaviorMetrics.suppressedFollows += 1;
      return;
    }
    const anchor = activeAnchor();
    if (!anchor) return;
    const target = safeTarget(anchor);
    let distance = Math.hypot(target.x - state.x, target.y - state.y);
    const anchorName = anchor.dataset.petAnchor ?? null;
    const contextChanged = anchorName !== state.currentAnchor;
    if (
      state.sizeMode === 'large' &&
      !contextChanged &&
      !majorReasons.has(reason) &&
      distance < behavior.minimumFollowDistance
    ) {
      behaviorMetrics.suppressedFollows += 1;
      return;
    }
    state.targetX = target.x;
    state.targetY = target.y;
    state.currentAnchor = anchorName;
    if (state.dockSide === 'left') state.facing = 'right';
    if (state.dockSide === 'right') state.facing = 'left';
    pantOnArrival =
      state.sizeMode === 'normal'
        ? fastScroll || distance > MOTION.pantDistance
        : distance > Math.max(MOTION.pantDistance, behavior.minimumRunDistance) &&
          (fastScroll || state.sizeMode === 'showcase');
    resting = false;
    pet.dataset.resting = 'false';
    clearTimeout(reactionTimer);
    stopMovement();
    let motion = movementForDistance(distance, fastScroll);
    if (motion === 'idle') {
      pantOnArrival = false;
      setAnimation('idle');
      renderPosition();
      return;
    }
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) motion = 'walk';
    setAnimation(motion);
    behaviorMetrics.pathStarts += 1;
    frame = requestAnimationFrame(animate);
  }

  function combatLogIsActive() {
    return state.currentAnchor === 'combat-log' || Date.now() < combatLogUntil;
  }

  function wake() {
    if (state.animation !== 'sleep' && !resting) return;
    resting = false;
    pet.dataset.resting = 'false';
    if (settings.pet_reduce_activity_in_log && combatLogIsActive()) {
      follow(false, 'reaction');
      return;
    }
    setAnimation('happy');
    clearTimeout(reactionTimer);
    reactionTimer = setTimeout(() => follow(false, 'reaction'), happyDuration(700));
  }

  function noteActivity() {
    lastActivityAt = Date.now();
    wake();
  }

  function updateInactivity() {
    if (!listenersAttached) return;
    const inactiveFor = Date.now() - lastActivityAt;
    if (settings.pet_idle_sleep_enabled && inactiveFor >= MOTION.sleepAfter) {
      stopMovement();
      setAnimation('sleep');
      return;
    }
    if (inactiveFor >= MOTION.restAfter && state.animation === 'idle') {
      const startedResting = !resting;
      resting = true;
      pet.dataset.resting = 'true';
      if (startedResting && moodAnimation('sad') === 'sad') {
        setAnimation('sad');
        clearTimeout(reactionTimer);
        reactionTimer = setTimeout(() => {
          if (state.animation === 'sad') setAnimation('idle');
        }, moodDuration('sad', 1200));
      }
    }
  }

  function onScroll(event) {
    const userInitiated =
      Date.now() - lastScrollInputAt < 800 || event.target === document;
    if (!userInitiated) return;
    noteActivity();
    const now = performance.now();
    const source = event.target instanceof Element ? event.target : window;
    const position = source === window ? scrollY : source.scrollTop;
    const distance =
      lastScroll.source === source
        ? Math.abs(position - lastScroll.position)
        : Math.abs(position);
    const elapsed = Math.max(1, now - lastScroll.at);
    const fast =
      distance > 180 ||
      distance / elapsed > 1.2 ||
      Date.now() < fastScrollUntil;
    lastScroll = { source, position, at: now };
    follow(fast, 'scroll');
  }

  function onScrollIntent(event) {
    lastScrollInputAt = Date.now();
    noteActivity();
    const fastIntent = Math.abs(event.deltaY ?? 0) > 600;
    if (fastIntent) fastScrollUntil = Date.now() + 600;
    if (event.target.closest?.('[data-pet-anchor="combat-log"]')) {
      combatLogUntil = Date.now() + 8000;
      follow(fastIntent, 'scroll');
    } else if (fastIntent) {
      follow(true, 'scroll');
    }
  }

  function onPetClick() {
    noteActivity();
    stopMovement();
    clearTimeout(reactionTimer);
    clearTimeout(messageTimer);
    const now = Date.now();
    petClickTimes = petClickTimes.filter((time) => now - time < MOTION.annoyedWindow);
    petClickTimes.push(now);
    const annoyed = petClickTimes.length >= MOTION.annoyedClicks;
    if (annoyed) petClickTimes = [];
    message.hidden = false;
    message.textContent = annoyed
      ? `${selectedSpecies().displayName}被戳得有點生氣了。`
      : `${selectedSpecies().displayName}看起來很開心。`;
    playMood(annoyed ? 'angry' : 'happy', 1000);
    messageTimer = setTimeout(() => {
      message.hidden = true;
      message.textContent = '';
    }, 2600);
  }

  function onDocumentClick(event) {
    const tab = event.target.closest?.('[data-tab]');
    if (!tab) return;
    noteActivity();
    requestAnimationFrame(() => follow(false, 'context'));
  }

  function onResize() {
    follow(false, 'viewport');
  }

  function runAmbientReaction() {
    if (
      !listenersAttached ||
      profile().ambientDelay === 0 ||
      state.animation !== 'idle' ||
      resting ||
      (settings.pet_reduce_activity_in_log && combatLogIsActive())
    )
      return;
    playMood(Math.random() < 0.5 ? 'play' : 'happy', 650);
  }

  function scheduleAmbient() {
    clearInterval(ambientTimer);
    ambientTimer = 0;
    const delay = profile().ambientDelay;
    if (listenersAttached && delay)
      ambientTimer = setInterval(runAmbientReaction, delay);
  }

  function setInteractionFade(active) {
    clearTimeout(interactionFadeTimer);
    pet.dataset.petRetreating = String(active);
    if (active)
      interactionFadeTimer = setTimeout(() => {
        pet.dataset.petRetreating = 'false';
      }, 900);
  }

  function onNearbyInteraction(event) {
    if (state.sizeMode === 'normal') return;
    const target = event.target instanceof Element ? event.target : null;
    if (!target || target.closest('#petCompanion')) return;
    const interactive = target.closest(interactiveSelector);
    const petRect = pet.getBoundingClientRect();
    const nearPointer =
      Number.isFinite(event.clientX) &&
      event.clientX >= petRect.left - 36 &&
      event.clientX <= petRect.right + 36 &&
      event.clientY >= petRect.top - 36 &&
      event.clientY <= petRect.bottom + 36;
    const targetRect = interactive?.getBoundingClientRect();
    if (
      nearPointer ||
      (targetRect && overlapArea(targetRect, petRect) > 0)
    )
      setInteractionFade(true);
  }

  function currentPositionUnsafe() {
    const petRect = pet.getBoundingClientRect();
    const hardUnsafe = visibleRects(interactiveSelector).some(
      (rect) =>
        overlapArea(
          petRect,
          expandedRect(rect, sizeBehavior().avoidanceMargin),
        ) > 0,
    );
    if (hardUnsafe) return true;
    return visibleRects(softAvoidSelector).some(
      (rect) => overlapArea(petRect, rect) > petRect.width * petRect.height * 0.12,
    );
  }

  function scheduleDynamicFollow(records) {
    if (state.sizeMode === 'showcase') return;
    const relevant = records.some(
      (record) =>
        !(record.target instanceof Element) ||
        (!record.target.closest('#petCompanion') &&
          !record.target.closest('[data-pet-anchor="combat-log"]')),
    );
    if (!relevant) return;
    clearTimeout(dynamicFollowTimer);
    dynamicFollowTimer = setTimeout(
      () => {
        behaviorMetrics.dynamicReassessments += 1;
        if (currentPositionUnsafe()) follow(false, 'dynamic');
      },
      state.sizeMode === 'large' ? 360 : 180,
    );
  }

  function attachListeners() {
    if (listenersAttached) return;
    listenersAttached = true;
    pet.addEventListener('click', onPetClick);
    document.addEventListener('click', onDocumentClick);
    companionEvents.forEach((name) =>
      addEventListener(name, noteActivity, { passive: true }),
    );
    addEventListener('pointermove', onNearbyInteraction, { passive: true });
    addEventListener('pointerdown', onNearbyInteraction, { passive: true });
    addEventListener('focusin', onNearbyInteraction);
    addEventListener('wheel', onScrollIntent, { passive: true, capture: true });
    addEventListener('touchmove', onScrollIntent, {
      passive: true,
      capture: true,
    });
    addEventListener('scroll', onScroll, { passive: true, capture: true });
    addEventListener('resize', onResize);
    resizeObserver = new ResizeObserver(onResize);
    document
      .querySelectorAll('[data-pet-anchor]')
      .forEach((anchor) => resizeObserver.observe(anchor));
    activePanelObserver = new MutationObserver((records) => {
      if (
        records.some(
          (record) =>
            record.target instanceof Element &&
            record.target.matches('.panel'),
        )
      )
        requestAnimationFrame(() => follow(false, 'context'));
    });
    activePanelObserver.observe(game, {
      attributes: true,
      attributeFilter: ['class'],
      subtree: true,
    });
    dynamicContentObserver = new MutationObserver(scheduleDynamicFollow);
    dynamicContentObserver.observe(game, {
      childList: true,
      subtree: true,
    });
    inactivityTimer = setInterval(updateInactivity, 1000);
    scheduleAmbient();
  }

  function detachListeners() {
    if (!listenersAttached) return;
    listenersAttached = false;
    pet.removeEventListener('click', onPetClick);
    document.removeEventListener('click', onDocumentClick);
    companionEvents.forEach((name) => removeEventListener(name, noteActivity));
    removeEventListener('pointermove', onNearbyInteraction);
    removeEventListener('pointerdown', onNearbyInteraction);
    removeEventListener('focusin', onNearbyInteraction);
    removeEventListener('wheel', onScrollIntent, true);
    removeEventListener('touchmove', onScrollIntent, true);
    removeEventListener('scroll', onScroll, true);
    removeEventListener('resize', onResize);
    resizeObserver?.disconnect();
    activePanelObserver?.disconnect();
    dynamicContentObserver?.disconnect();
    resizeObserver = null;
    activePanelObserver = null;
    dynamicContentObserver = null;
    clearTimeout(dynamicFollowTimer);
    clearTimeout(sizeFollowTimer);
    clearTimeout(interactionFadeTimer);
    dynamicFollowTimer = 0;
    sizeFollowTimer = 0;
    interactionFadeTimer = 0;
    clearInterval(inactivityTimer);
    clearInterval(ambientTimer);
    inactivityTimer = 0;
    ambientTimer = 0;
  }

  function enable() {
    layer.hidden = false;
    lastActivityAt = Date.now();
    attachListeners();
    setAnimation(state.animation === 'sleep' ? 'idle' : state.animation);
    updateSizeMode();
    requestAnimationFrame(() => follow(false, 'enable'));
  }

  function disable() {
    stopMovement();
    detachListeners();
    clearTimeout(reactionTimer);
    clearTimeout(messageTimer);
    reactionTimer = 0;
    messageTimer = 0;
    pantOnArrival = false;
    resting = false;
    pet.dataset.resting = 'false';
    message.hidden = true;
    message.textContent = '';
    layer.hidden = true;
  }

  function onSettingsChange(event) {
    const previousSize = settings.pet_companion_size;
    const previousSpecies = settings.pet_companion_species;
    const previousMode = state.sizeMode;
    settings = event.detail?.settings ?? settingsApi.read();
    if (previousSpecies !== settings.pet_companion_species) syncSpecies();
    updateSizeMode();
    if (!settings.pet_companion_enabled) {
      disable();
      return;
    }
    if (!listenersAttached) enable();
    else {
      if (!settings.pet_idle_sleep_enabled && state.animation === 'sleep')
        setAnimation('idle');
      scheduleAmbient();
      if (
        previousSize !== settings.pet_companion_size ||
        previousMode !== state.sizeMode
      ) {
        clearTimeout(sizeFollowTimer);
        sizeFollowTimer = setTimeout(() => follow(false, 'size'), 140);
      } else follow(false, 'settings');
    }
  }

  addEventListener(settingsApi.changeEvent, onSettingsChange);
  if (window.PetSpriteSource)
    addEventListener(window.PetSpriteSource.changeEvent, () => setAnimation(state.animation));
  syncSpecies();
  updateSizeMode();
  if (/^(localhost|127\.0\.0\.1)$/.test(location.hostname)) {
    window.__petCompanionTest = Object.freeze({
      setInactiveFor(milliseconds) {
        lastActivityAt = Date.now() - Math.max(0, Number(milliseconds) || 0);
        updateInactivity();
      },
      readState() {
        return {
          ...state,
          resting,
          enabled: settings.pet_companion_enabled,
          listenersAttached,
          rafActive: Boolean(frame),
          observerActive: Boolean(
            resizeObserver && activePanelObserver && dynamicContentObserver,
          ),
          inactivityTimerActive: Boolean(inactivityTimer),
          ambientTimerActive: Boolean(ambientTimer),
          activityProfile: settings.pet_activity_level,
          sizeMode: state.sizeMode,
          sizeBehavior: { ...sizeBehavior() },
          behaviorMetrics: { ...behaviorMetrics },
          contentOverlap: pet.dataset.petContentOverlap === 'true',
          hardOverlap: pet.dataset.petHardOverlap === 'true',
          retreating: pet.dataset.petRetreating === 'true',
        };
      },
      movementForDistance,
      setAnimationForTest: setAnimation,
      runAmbientForTest: runAmbientReaction,
      followForTest(reason = 'test', fastScroll = false) {
        follow(Boolean(fastScroll), reason);
      },
      placeAtTargetForTest() {
        stopMovement();
        state.x = state.targetX;
        state.y = state.targetY;
        setAnimation('idle');
        renderPosition();
      },
      setPositionForTest(x, y) {
        stopMovement();
        state.x = Number(x);
        state.y = Number(y);
        renderPosition();
      },
      resetBehaviorMetrics() {
        behaviorMetrics.followRequests = 0;
        behaviorMetrics.pathStarts = 0;
        behaviorMetrics.suppressedFollows = 0;
        behaviorMetrics.dynamicReassessments = 0;
      },
      setInteractionFadeForTest: setInteractionFade,
    });
  }
  if (settings.pet_companion_enabled) enable();
  else disable();
})();
