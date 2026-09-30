(function () {
  'use strict';

  const report = (message) => {
    document.body.dataset.riftError = String(message);
  };
  window.addEventListener('error', (event) => report(event.message));
  window.addEventListener('unhandledrejection', (event) => report(event.reason?.message ?? event.reason));

  const core = globalThis.roRiftCore;
  const logBody = document.querySelector('#logBody');
  const logLines = document.querySelector('#logLines');
  const themeSelect = document.querySelector('#themeSelect');
  const presetSelect = document.querySelector('#presetSelect');
  const soundToggle = document.querySelector('#soundToggle');
  const PRESETS = {
    'novice-sword': { jobId: 0, sex: 'M', hair: 5, weapon: 1102, sound: 'sword' },
    'swordsman-spear': { jobId: 1, sex: 'M', hair: 2, weapon: 1405, sound: 'sword' },
    'swordsman-sword': { jobId: 1, sex: 'M', hair: 2, weapon: 1102, sound: 'sword' },
    'mage-rod': { jobId: 2, sex: 'F', hair: 3, weapon: 1602, sound: 'rod' },
    'archer-bow': { jobId: 3, sex: 'M', hair: 7, weapon: 1702, sound: 'bow' },
    'acolyte-mace': { jobId: 4, sex: 'F', hair: 9, weapon: 1501, sound: 'mace' },
    'merchant-axe': { jobId: 5, sex: 'M', hair: 4, weapon: 1301, sound: 'axe' },
    'thief-dagger': { jobId: 6, sex: 'M', hair: 6, weapon: 1201, sound: 'dagger' },
    'novice-none': { jobId: 0, sex: 'M', hair: 1, weapon: null, sound: 'fist' },
  };
  // Mirrors the Dashboard LOG sound tables (app.js combatSounds,
  // weaponSoundProfiles, monsterSoundProfiles). In the real Dashboard the LOG
  // keeps playing through presentCombatEvent; the rift itself stays silent.
  const SFX = '/ro/client/sfx/official/';
  const WEAPON_SOUND = {
    dagger: ['_attack_dagger.wav', '_hit_dagger.wav'],
    sword: ['_attack_sword.wav', '_hit_sword.wav'],
    mace: ['_attack_mace.wav', '_hit_mace.wav'],
    rod: ['_attack_rod.wav', '_hit_rod.wav'],
    bow: ['_attack_bow.wav', '_hit_arrow.wav'],
    axe: ['_attack_axe.wav', '_hit_axe.wav'],
    fist: [null, '_hit_fist1.wav'],
  };
  const MONSTER_SOUND = {
    波利: { damage: 'poring_damage.wav', death: 'poring_die.wav' },
    瘋兔: { damage: null, death: 'lunatic_die.wav' },
    綠棉蟲: { damage: 'fabre_damage.wav', death: 'fabre_die.wav' },
  };
  const soundLedger = new Map();
  function playSfx(file, delay = 0) {
    if (!file || !soundToggle.checked) return;
    setTimeout(() => {
      const audio = new Audio(SFX + file);
      audio.volume = 0.4;
      void audio.play().catch(() => {});
    }, delay);
  }
  // One LOG line -> one sound cue, exactly like presentCombatEvent.
  function logLineSound(event) {
    const cues = [];
    const weapon = WEAPON_SOUND[PRESETS[presetSelect.value]?.sound ?? 'fist'];
    if (event.type === 'HIT') {
      cues.push(weapon[0], weapon[1], MONSTER_SOUND[event.targetName]?.damage);
    } else if (event.type === 'KILL') {
      cues.push(MONSTER_SOUND[event.targetName]?.death);
    }
    const played = cues.filter(Boolean);
    if (!played.length) return;
    const key = event.seq ?? event.raw;
    soundLedger.set(key, (soundLedger.get(key) ?? 0) + 1);
    played.forEach((file, index) => playSfx(file, index === 0 ? 0 : 60 * index));
    const duplicates = [...soundLedger.values()].filter((count) => count > 1).length;
    document.body.dataset.soundCues = String(soundLedger.size);
    document.body.dataset.soundDuplicates = String(duplicates);
  }
  const sourceSelect = document.querySelector('#sourceSelect');
  const delaySelect = document.querySelector('#delaySelect');
  const sourceNote = document.querySelector('#sourceNote');
  const reduceMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

  const query = new URLSearchParams(location.search);
  if (query.get('source') === 'live') {
    sourceSelect.value = 'live';
    sourceNote.textContent = '即時角色（唯讀）';
  }

  if (PRESETS[query.get('preset')]) presetSelect.value = query.get('preset');
  const makeSource = (kind) => {
    if (kind === 'live') return globalThis.roRiftSources.createLiveSource();
    const preset = PRESETS[presetSelect.value];
    return globalThis.roRiftSources.createFixtureSource({
      jobId: preset.jobId,
      sex: preset.sex,
      hair: preset.hair,
      equipment: preset.weapon ? [{ itemId: preset.weapon, slot: 'rightHand', equipMask: 2 }] : [],
    });
  };

  const viewer = globalThis.roRiftViewer.createRiftViewer({
    container: logBody,
    source: makeSource(sourceSelect.value),
    delayMs: Number(delaySelect.value),
  });
  // The viewer restores the player's saved theme (default C); ?theme= overrides it.
  if (['a', 'b', 'c'].includes(query.get('theme'))) viewer.setTheme(query.get('theme'));
  themeSelect.value = viewer.getTheme();

  function clock() {
    return new Date().toLocaleTimeString('zh-TW', { hour12: false });
  }

  // The line is written when the eye witnesses the event, and it visibly
  // falls out of the rift onto the log.
  function flyFrom(origin, item) {
    if (reduceMotion || !origin || !viewer.isOpen()) return;
    const target = item.getBoundingClientRect();
    const ghost = document.createElement('div');
    ghost.className = 'rift-ghost';
    ghost.textContent = item.dataset.label;
    document.body.append(ghost);
    const startX = origin.x + window.scrollX;
    const startY = origin.y + window.scrollY;
    const endX = target.left + window.scrollX + 70;
    const endY = target.top + window.scrollY;
    ghost.style.left = startX + 'px';
    ghost.style.top = startY + 'px';
    const animation = ghost.animate(
      [
        { transform: 'translate(-50%, -50%) scale(0.6)', opacity: 0, filter: 'blur(3px)' },
        { transform: 'translate(-50%, -80%) scale(1.05)', opacity: 1, filter: 'blur(0)', offset: 0.25 },
        { transform: 'translate(' + (endX - startX) + 'px, ' + (endY - startY) + 'px) scale(0.9)', opacity: 0.2 },
      ],
      { duration: 700, easing: 'cubic-bezier(.3,.7,.3,1)' },
    );
    animation.onfinish = () => ghost.remove();
  }

  viewer.onEvent = (event, meta) => {
    const item = document.createElement('li');
    item.className = 'is-fresh';
    if (event.type === 'HIT') item.classList.add('is-hit');
    if (event.type === 'KILL') item.classList.add('is-kill');
    if (event.type === 'LOOT') item.classList.add('is-loot');
    if (event.targetId) item.dataset.targetId = event.targetId;
    const label = core.eventLabel(event);
    item.dataset.label = label;
    const time = document.createElement('time');
    time.textContent = clock();
    item.append(time, document.createTextNode(label));
    logLines.append(item);
    while (logLines.children.length > 200) logLines.firstElementChild.remove();
    logLines.scrollTop = logLines.scrollHeight;
    flyFrom(meta?.origin, item);
    logLineSound(event);
    setTimeout(() => item.classList.remove('is-fresh'), 1600);
  };
  viewer.onStatus = (status) => {
    if (sourceSelect.value !== 'live') return;
    sourceNote.textContent =
      status === 'AUTH_REQUIRED'
        ? '即時資料需要先在本機 Dashboard 登入'
        : status === 'UNAVAILABLE'
          ? '即時資料暫時無法取得'
          : '即時角色（唯讀）';
  };

  // Pointing at a LOG line marks the monster it names inside the eye.
  logLines.addEventListener('pointerover', (event) => {
    const item = event.target.closest('li[data-target-id]');
    viewer.setHighlight(item ? item.dataset.targetId : null);
  });
  logLines.addEventListener('pointerleave', () => viewer.setHighlight(null));

  // The eye itself is the control: tap it to open, the × on the rift closes it.
  themeSelect.addEventListener('change', () => viewer.setTheme(themeSelect.value));

  sourceSelect.addEventListener('change', () => {
    sourceNote.textContent = sourceSelect.value === 'live' ? '即時角色（唯讀）' : '示範資料，非遊戲即時狀態';
    logLines.replaceChildren();
    viewer.setSource(makeSource(sourceSelect.value));
  });
  presetSelect.addEventListener('change', () => {
    logLines.replaceChildren();
    viewer.setSource(makeSource(sourceSelect.value));
  });
  delaySelect.addEventListener('change', () => viewer.setDelay(Number(delaySelect.value)));

  globalThis.RIFT_POC = viewer;
  // Preview diagnostic: whether the paper-doll asset index loaded.
  viewer.ready.then(() => {
    document.body.dataset.assetIndex = globalThis.roAssetResolver?.version?.() || 'missing';
  });
  // Preview diagnostic: the action the character is currently drawn with.
  setInterval(() => {
    const info = viewer.diagnostics();
    document.body.dataset.playerAction = info.playerAction;
    document.body.dataset.attackAction = info.attack ?? '';
    document.body.dataset.weaponKey = info.weaponKey ?? '';
  }, 50);

  // ?open=1 opens the eye on load (handy for previews and screenshots).
  if (query.get('open') === '1') {
    viewer.open();
  }
})();
