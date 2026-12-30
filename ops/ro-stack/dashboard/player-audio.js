// G8L-211 M6: quality and volume controls, background music, combat sounds, damage preview, moved verbatim from app.js (declarations only).
// Classic script loaded right before app.js and listed before it in scripts/lib/player-page-source.mjs; every top-level
// statement (wiring, timers, boot) stays in app.js, so nothing runs in a new order. Functions read app.js state when called.
// Native uptime is authoritative; only legacy sessions use start/end wall time. Neither yet (no farm frame since entering): a dash, not 00:00:00.
const duration = (s, end, upMs) => {
  if (!s && !Number.isFinite(upMs)) return '—';
  const n = Math.max(0, Math.floor((Number.isFinite(upMs) ? upMs : (end || Date.now()) - s) / 1000));
  return [Math.floor(n / 3600), Math.floor((n % 3600) / 60), n % 60]
    .map((v) => String(v).padStart(2, '0'))
    .join(':');
};
const pct = (v, m) => `${m > 0 ? Math.min(100, (v / m) * 100) : 0}%`;
const statCost = (value) =>
  value < 100
    ? 2 + Math.floor((value - 1) / 10)
    : 16 + 4 * Math.floor((value - 100) / 5);

// 畫面增強／擋風玻璃 (12/16): the choices, the glass greyed out while 畫面增強 is 關, and one line of how much the stage's quality balancer
// holds back right now (odin-balance.mjs; it comes back by itself; synced when the settings page opens and at each of its steps, no timer).
function syncGfxControls() {
  const mode = gfxSetting(audioPrefs.gfxEnhance), glass = glassSetting(audioPrefs.glassStrength);
  document.querySelectorAll('input[name="gfxEnhance"]').forEach((input) => { input.checked = input.value === mode; });
  document.querySelectorAll('input[name="glassStrength"]').forEach((input) => { input.checked = input.value === glass; });
  if ($('#glassStrengthMode')) $('#glassStrengthMode').disabled = mode === 'off';
  if ($('#gfxEnhanceStatus')) $('#gfxEnhanceStatus').textContent = `目前：${GFX_LABEL[mode]}${gfxStepped ? `，正在自動省力（第 ${gfxStepped} 級），順了會恢復` : ''}`;
}
function syncAudioControls() {
  window.dispatchEvent(new CustomEvent('ro-audio-change'));
  for (const id of ['authMusicVolume', 'musicVolume'])
    if ($(`#${id}`)) $(`#${id}`).value = audioPrefs.musicVolume;
  for (const id of ['authMusicValue', 'musicValue'])
    if ($(`#${id}`)) $(`#${id}`).textContent = `${audioPrefs.musicVolume}%`;
  $('#soundVolume').value = audioPrefs.soundVolume;
  $('#soundValue').textContent = `${audioPrefs.soundVolume}%`;
  if ($('#authMusicToggle')) $('#authMusicToggle').checked = audioPrefs.musicEnabled;
  $('#musicToggle').checked = audioPrefs.musicEnabled;
  $('#soundToggle').checked = audioPrefs.soundEnabled;
  $('#damageFloatToggle').checked = audioPrefs.damageFloatsEnabled;
  syncGfxControls();
  $('#damageFloatScale').value = audioPrefs.damageFloatScale;
  $('#damageFloatOpacity').value = audioPrefs.damageFloatOpacity;
  $('#damageFloatWeight').value = String(audioPrefs.damageFloatWeight);
  $('#damageFloatFont').value = audioPrefs.damageFloatFont;
  $('#damageFloatPositionX').value = audioPrefs.damageFloatPositionX;
  $('#damageFloatPositionY').value = audioPrefs.damageFloatPositionY;
  $('#damageFloatArc').value = audioPrefs.damageFloatArc;
  const damageSize = (28 * audioPrefs.damageFloatScale) / 100;
  $('#damageFloatScaleValue').textContent = `${audioPrefs.damageFloatScale}%`;
  $('#damageFloatOpacityValue').textContent =
    `${audioPrefs.damageFloatOpacity}%`;
  $('#damageFloatPositionXValue').textContent =
    `${audioPrefs.damageFloatPositionX}%`;
  $('#damageFloatPositionYValue').textContent =
    `${audioPrefs.damageFloatPositionY}%`;
  $('#damageFloatArcValue').textContent = `${audioPrefs.damageFloatArc}%`;
  $('#damagePreviewResizeHandle').setAttribute(
    'aria-valuenow',
    String(audioPrefs.damageFloatScale),
  );
  for (const node of [$('#damageFloatLayer'), $('#damageFloatPreview')]) {
    node.style.setProperty('--damage-float-size', `${damageSize}px`);
    node.style.setProperty(
      '--damage-float-opacity',
      String(audioPrefs.damageFloatOpacity / 100),
    );
    node.style.setProperty(
      '--damage-float-weight',
      audioPrefs.damageFloatWeight,
    );
    node.style.setProperty(
      '--damage-float-family',
      damageFloatFontFamilies[audioPrefs.damageFloatFont] ??
        damageFloatFontFamilies.classic,
    );
  }
  requestAnimationFrame(layoutDamageFloatPreview);
  const bgm = $('#bgm');
  // RBL BGM.js:142,180 sets audio.volume to the preference as it is (Preferences/Audio.js:21: 0.5); only our master slider scales it.
  levelBgm();
  bgm.muted = !(audioPrefs.musicEnabled && !audioPrefs.muted) || serviceMusicActive;
  if (musicAudible() !== (currentMusic !== null)) setMusicContext(musicContext); // bgm-loop: unmuting loads the map's track, muting lets it go
  for (const session of travelCueSessions.values()) session.updateVolume?.();
  const audioToggle = $('#quickAudio');
  if (audioToggle) {
    const muted = Boolean(audioPrefs.muted);
    audioToggle.dataset.audioState = muted ? 'muted' : 'on';
    audioToggle.setAttribute('aria-pressed', String(muted));
    audioToggle.setAttribute(
      'aria-label',
      muted ? '音效已靜音，點擊恢復' : '音效開啟，點擊靜音',
    );
    audioToggle.title = muted ? '音效已靜音' : '音效開啟';
  }
  const authAudio = $('#authAudio');
  if (authAudio) {
    const audible = Boolean(audioPrefs.musicEnabled && !audioPrefs.muted);
    authAudio.dataset.audioState = audible ? 'on' : 'muted';
    authAudio.setAttribute('aria-pressed', String(!audible));
    authAudio.setAttribute(
      'aria-label',
      audible ? '背景音樂開啟，點擊關閉' : '背景音樂已關閉，點擊播放',
    );
    authAudio.title = audible ? '背景音樂開啟' : '背景音樂已關閉';
  }
}

// 大廳音樂現在多大：設定 × 大招壓低（odinStrike.hush）× 有人在說話（npc-voice-player.mjs roVoiceDuck）
function levelBgm() {
  $('#bgm').volume = Math.max(0, Math.min(1, audioPrefs.musicVolume / 100 * masterGain() * (odinStrike?.hush() ?? 1) * (window.roVoiceDuck ?? 1)));
}
window.addEventListener('ro-voice-duck', levelBgm);

function layoutDamageFloatPreview() {
  const preview = $('#damageFloatPreview');
  if (!preview) return;
  // The numeric view module loads after the page; a settings tab opened before it re-lays out once it arrives.
  if (!combatCueSinks?.preview) return void combatCuesStarted?.then(() => combatCueSinks?.preview && layoutDamageFloatPreview());
  const { motion, pose, mount, frames } = combatCueSinks.preview,
    width = preview.clientWidth,
    height = preview.clientHeight,
    guide = (time) => {
      const { left, top } = pose(motion({ type: 'damage' }, time), { width, height, prefs: audioPrefs });
      return [left, top];
    },
    positions = { start: guide(0), apex: guide(500), end: guide(1500) };
  for (const [name, position] of Object.entries(positions)) {
    const marker = preview.querySelector(`[data-preview-marker="${name}"]`);
    marker.style.left = `${position[0]}px`;
    marker.style.top = `${position[1]}px`;
  }
  const path = $('#damagePreviewPathLine'),
    pathCanvas = path.closest('svg');
  pathCanvas.setAttribute('viewBox', `0 0 ${width} ${height}`);
  path.setAttribute(
    'points',
    `${positions.start.join(',')} ${positions.apex.join(',')} ${positions.end.join(',')}`,
  );
  const reference = preview.querySelector('.damage-preview-reference');
  // Grey reference = a 13 px digit at its starting RBL size 4 (Damage.js:588), relative to the 500% default, centered like the number.
  reference.style.fontSize = `${(13 * 4 * audioPrefs.damageFloatScale) / 500}px`;
  reference.style.transform = 'translate(-50%, -50%)';
  reference.style.left = `${positions.start[0]}px`;
  reference.style.top = `${positions.start[1]}px`;
  // Layout sizes, not screen rects: the settings sheet opens from scale(0.09), and rects taken then left the handle in the frame's corner.
  const handle = $('#damagePreviewResizeHandle');
  handle.style.left = `${Math.min(width - 16, positions.start[0] + reference.offsetWidth / 2 + 9)}px`;
  handle.style.top = `${Math.min(height - 16, positions.start[1] + reference.offsetHeight / 2 + 9)}px`;
  // One number at a time, each drawn by the live view's own glyphs and pose.
  const samples = [...preview.querySelectorAll('.damage-preview')].map((node) => {
    const type = node.classList.contains('critical') ? 'critical' : node.classList.contains('total') ? 'combo' : 'damage';
    return { node, effect: { type, final: true, text: node.dataset.damageText ?? (node.dataset.damageText = node.textContent.trim()) } };
  });
  const cycle = samples.reduce((sum, { effect }) => sum + motion(effect, 0).duration, 0);
  let start = 0;
  for (const { node, effect } of samples) {
    node.classList.add('has-official-digits'); // retires the sample's CSS-drawn critical star
    if (!damagePreviewBackgrounds.has(node))
      damagePreviewBackgrounds.set(node, mount(document, node, effect, () => requestAnimationFrame(layoutDamageFloatPreview)));
    const background = damagePreviewBackgrounds.get(node),
      { numbers, backdrop } = frames(node, effect, { width, height, prefs: audioPrefs, start, cycle, background });
    for (const animation of [node, background?.image].flatMap((target) => target?.getAnimations() ?? [])) animation.cancel();
    node.style.animation = 'none';
    node.style.left = `${width * audioPrefs.damageFloatPositionX / 100}px`;
    node.style.top = `${height * audioPrefs.damageFloatPositionY / 100}px`;
    node.animate(numbers, { duration: cycle, iterations: Infinity });
    background?.image.animate(backdrop, { duration: cycle, iterations: Infinity });
    start += motion(effect, 0).duration;
  }
}
const damagePreviewBackgrounds = new Map();
let damagePreviewGesture = null;
function clampDamagePreviewValue(value, minimum, maximum) {
  return Math.min(maximum, Math.max(minimum, value));
}
function updateDamagePreviewGesture(event) {
  const preview = $('#damageFloatPreview'),
    gesture = damagePreviewGesture;
  if (!gesture || gesture.pointerId !== event.pointerId) return;
  if (gesture.mode === 'position') {
    const rect = preview.getBoundingClientRect();
    setAudio({
      damageFloatPositionX: Math.round(
        clampDamagePreviewValue(((event.clientX - rect.left) / rect.width) * 100, 0, 100),
      ),
      damageFloatPositionY: Math.round(
        clampDamagePreviewValue(((event.clientY - rect.top) / rect.height) * 100, 0, 100),
      ),
    });
    return;
  }
  const distance =
      ((event.clientX - gesture.startX) + (event.clientY - gesture.startY)) / 2,
    scale = Math.round(
      clampDamagePreviewValue(gesture.startScale + distance * (100 / 28), 10, 1000) /
        10,
    ) * 10;
  setAudio({ damageFloatScale: scale });
}
function stopDamagePreviewGesture(event) {
  if (!damagePreviewGesture || damagePreviewGesture.pointerId !== event.pointerId)
    return;
  damagePreviewGesture = null;
  $('#damageFloatPreview').classList.remove('is-direct-editing');
}
function prepareCombatAudio(key) {
  const source = combatSounds[key];
  if (!source) return Promise.resolve();
  if (!combatAudioAssetLoads.has(source)) {
    const loading = readClassicAsset(source, { cache: 'default', decode: 'blob' })
      .then(blob => ({blob, url: null}))
      .catch(error => { combatAudioAssetLoads.delete(source); throw error; });
    combatAudioAssetLoads.set(source, loading);
  }
  return combatAudioAssetLoads.get(source).then(async asset => {
    const context = combatAudioContext;
    if (context && !combatAudioBuffers.has(key)) {
      if (!combatAudioBufferLoads.has(key)) {
        const loading = asset.blob.arrayBuffer().then(bytes => context.decodeAudioData(bytes))
          .then(buffer => combatAudioBuffers.set(key, buffer))
          .catch(error => console.warn('戰鬥音效解碼失敗，改用媒體播放', error))
          .finally(() => combatAudioBufferLoads.delete(key));
        combatAudioBufferLoads.set(key, loading);
      }
      await combatAudioBufferLoads.get(key);
    }
    return asset;
  });
}
function mediaCombatAudio(key, asset, index) {
  const audio = combatAudio[key]?.[index];
  if (!audio || !asset) return null;
  asset.url ||= URL.createObjectURL(asset.blob);
  if (audio.src !== asset.url) audio.src = asset.url;
  return audio;
}
// G8L-211: BGM follows the pushed map only (not the availability snapshot cached when the world map was opened).
function musicMapContext() {
  return lastState?.derived?.map;
}
// An error, or an early 'ended', waits a minute and goes on with the same track from where it stopped (the list does not move on): the same src is loaded
// again and the position put back (BGM.js:136-144 restores cache.currentTime the same way), so the browser asks from there (Range), not the whole file.
// A second failure lets the file go and the music rests until the next map: no gesture, push or unmute asks for it again.
function musicFailed() {
  if (musicRetryTimer) return; // a retry is already waiting (an error and an early 'ended' of one load are one failure)
  const bgm = $('#bgm');
  if (musicFailures >= MUSIC_RETRY_MS.length) {
    musicResting = true; currentMusic = null;
    bgm.pause(); bgm.removeAttribute('src'); bgm.load();
    return;
  }
  const at = bgm.currentTime, delay = MUSIC_RETRY_MS[musicFailures++];
  musicRetryTimer = setTimeout(() => { // a new map clears it (setMusicContext)
    musicRetryTimer = 0;
    bgm.load(); // muted meanwhile: #bgm has no src, nothing is asked
    bgm.currentTime = at;
    unlockAudio();
  }, delay);
}
function setMusicContext(context) {
  if (worldMapTravelPresentation?.isTransitionActive()) return;
  if (typeof context !== 'string' || !context) return; // no map is known yet
  if (context !== musicContext) { musicContext = context; musicFailures = 0; musicResting = false; clearTimeout(musicRetryTimer); musicRetryTimer = 0; }
  const bgm = $('#bgm'), playlist = userMapPlaylist(context);
  const key = playlist && `${lastState?.character?.charId ?? gameEntryBootstrap?.character?.charId}:${context}:${musicImmersive}`;
  if (key !== musicPlaylistKey) { musicPlaylistKey = key; musicPlaylistIndex = 0; }
  bgm.loop = !playlist;
  bgm.onerror = () => musicFailed();
  bgm.onended = playlist && (() => {
    if (musicPlaylistKey !== key) return;
    if (bgm.currentTime < MUSIC_REAL_END_S) return void musicFailed();
    musicFailures = 0;
    musicPlaylistIndex = (musicPlaylistIndex + 1) % playlist.length;
    setMusicContext(context);
  });
  const source = playlist ? playlist[musicPlaylistIndex] : mapMusicSource(context);
  if (!musicAudible()) { // muted: no file, and the one being fetched is let go; unmuting asks again (syncAudioControls)
    if (bgm.hasAttribute('src')) { bgm.pause(); bgm.removeAttribute('src'); bgm.load(); }
    currentMusic = null;
    return;
  }
  if (source === null) return;
  if (musicResting) return; // the failed track rests until the next map
  if (source === currentMusic) { // BGM.js:99: the same file keeps playing; it loops by the element's own attribute (BGM.js:47)
    if (bgm.paused) unlockAudio();
    return;
  }
  currentMusic = source;
  bgm.src = source;
  bgm.load();
  unlockAudio();
}
// G8L-211 bgm-loop ?bgmdbg=1 (as ?stickdbg=1, odin-explore.mjs stickTrace): this phone keeps #bgm's own event sequence in its localStorage, the last
// BGMDBG_ROWS rows, to see why iOS Safari ends a track early on 4G; a link saves them as JSON. Nothing is uploaded and no request is made; without the flag nothing is kept.
const BGMDBG_KEY = 'ghost-island.bgmdbg.v1', BGMDBG_ROWS = 3000;
function reportCombatSound(detail) {
  if (detail.key === 'uiOriginalButton' || detail.key === 'uiOriginalCancel') {
    const counter = `${detail.key}${detail.started ? 'Started' : 'Failed'}`;
    const value = String(Number(document.documentElement.dataset[counter] ?? 0) + 1);
    document.documentElement.dataset[counter] = value;
    try { sessionStorage.setItem(counter, value); } catch {}
  }
  document.dispatchEvent(new CustomEvent('ro-combat-sound', { detail }));
}
function stopTravelCue(key) {
  travelCueSessions.get(key)?.stop();
}
function playTravelCue(key, { loop = false } = {}) {
  if (!travelCueKeys.has(key)) return Promise.reject(new Error('unknown travel cue'));
  stopTravelCue(key);
  return new Promise((resolve, reject) => {
    const session = { source: null, gain: null, audio: null, settled: false };
    const volume = () => Math.max(0, Math.min(1, audioPrefs.soundVolume / 100 * masterGain()));
    const audible = () => audioPrefs.soundEnabled && !audioPrefs.muted;
    const settle = (result, error = null) => {
      if (session.settled) return;
      session.settled = true;
      if (travelCueSessions.get(key) === session) travelCueSessions.delete(key);
      if (session.audio) {
        session.audio.onended = null;
        session.audio.onerror = null;
        session.audio.loop = false;
      }
      if (error) reject(error);
      else resolve(result);
    };
    session.updateVolume = () => {
      if (session.gain) session.gain.gain.value = audible() ? volume() : 0;
      if (session.audio) {
        session.audio.volume = volume();
        session.audio.muted = !audible();
      }
    };
    session.stop = () => {
      if (session.source) {
        session.source.onended = null;
        try { session.source.stop(); } catch {}
      }
      if (session.audio) session.audio.pause();
      settle('cancelled');
    };
    travelCueSessions.set(key, session);
    void prepareCombatAudio(key).then((asset) => {
      if (session.settled) return;
      const buffer = combatAudioBuffers.get(key);
      if (combatAudioContext?.state === 'running' && buffer) {
        session.source = combatAudioContext.createBufferSource();
        session.gain = combatAudioContext.createGain();
        session.source.buffer = buffer;
        session.source.loop = loop;
        session.source.connect(session.gain);
        session.gain.connect(combatAudioContext.destination);
        session.updateVolume();
        session.source.onended = () => settle('ended');
        session.source.start();
        reportCombatSound({ key, backend: 'web-audio', started: true,
          loop, volume: audible() ? volume() : 0 });
        return;
      }
      session.audio = mediaCombatAudio(key, asset, combatAudio[key]?.length - 1);
      if (!session.audio) throw new Error(`音效不存在：${key}`);
      session.audio.pause();
      session.audio.currentTime = 0;
      session.audio.loop = loop;
      session.updateVolume();
      session.audio.onended = () => settle('ended');
      session.audio.onerror = () => settle(null, new Error(`音效播放失敗：${key}`));
      void session.audio.play().then(() => {
        reportCombatSound({ key, backend: 'html-audio', started: true,
          loop, volume: audible() ? volume() : 0 });
      }).catch((error) => settle(null, error));
    }).catch((error) => settle(null, error));
  });
}
function playCombatSound(
  key,
  delay = 0,
  combatEventId = '',
  hitIndex = 0,
  gainScale = 1,
) {
  if (
    !key ||
    !combatSounds[key] ||
    !(audioPrefs.soundEnabled && !audioPrefs.muted) ||
    audioPrefs.soundVolume <= 0
  )
    return;
  const start = () => prepareCombatAudio(key).then(asset => {
    if (!audioPrefs.soundEnabled || audioPrefs.muted || audioPrefs.soundVolume <= 0) return;
    const volume = Math.max(
        0,
        Math.min(1, (audioPrefs.soundVolume / 100) * gainScale * masterGain()),
      ),
      buffer = combatAudioBuffers.get(key);
    if (
      combatAudioContext &&
      combatAudioContext.state === 'running' &&
      buffer
    ) {
      const source = combatAudioContext.createBufferSource(),
        gain = combatAudioContext.createGain();
      source.buffer = buffer;
      gain.gain.value = volume;
      source.connect(gain);
      gain.connect(combatAudioContext.destination);
      source.start();
      reportCombatSound({
        key,
        combatEventId,
        hitIndex,
        backend: 'web-audio',
        volume,
        started: true,
      });
      return;
    }
    const pool = combatAudio[key];
    if (!pool?.length) return;
    const available = travelCueKeys.has(key) ? pool.length - 1 : pool.length,
      cursor = combatAudioCursor[key]++ % available,
      sound = mediaCombatAudio(key, asset, cursor);
    sound.currentTime = 0;
    sound.muted = false;
    sound.volume = volume;
    sound
      .play()
      .then(() =>
        reportCombatSound({
          key,
          combatEventId,
          hitIndex,
          backend: 'html-audio',
          volume,
          started: true,
        }),
      )
      .catch((error) => {
        reportCombatSound({
          key,
          combatEventId,
          hitIndex,
          backend: 'html-audio',
          volume,
          started: false,
        });
        console.warn('戰鬥音效播放失敗', key, error);
      });
  }).catch(error => console.warn('戰鬥音效讀取失敗', key, error));
  if (delay > 0) setTimeout(start, delay);
  else return start();
}
