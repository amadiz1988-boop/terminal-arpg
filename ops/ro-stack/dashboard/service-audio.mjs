// Service music and the shared liquid-glass audio control used by every World Tree service:
// a speaker button opening a panel with one on/off switch and the two global volume sliders
// (背景音樂, 遊戲音效). All values live in the Dashboard's single ro-audio preference set.
import {audioPrefs, setAudioPrefs, onAudioPrefs, SERVICE_MUSIC_GAIN as MUSIC_GAIN} from './audio-prefs.mjs';
export {audioPrefs, setAudioPrefs, onAudioPrefs, applySoundVolume} from './audio-prefs.mjs';
const make = (tag, className, text) => { const n = document.createElement(tag); if (className) n.className = className; if (text !== undefined) n.textContent = text; return n; };
// Line speaker icon (readable on light glass); the muted state adds a slash instead of sound waves.
const SPEAKER_ON = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 9h4l5-4v14l-5-4H4z"/><path d="M16 9.2a4 4 0 0 1 0 5.6M18.6 6.6a7.6 7.6 0 0 1 0 10.8" fill="none"/></svg>';
const SPEAKER_OFF = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 9h4l5-4v14l-5-4H4z"/><path d="M16.5 9.5l5 5M21.5 9.5l-5 5" fill="none"/></svg>';

// Looping service music. setLevel scales it (duck while a reel plays); fadeMs ramps the first playback in.
export function serviceMusic(scene, {src, fadeMs = 0, className = 'service-bgm'}) {
  const audio = new Audio(src);
  Object.assign(audio, {loop: true, preload: 'auto', volume: 0});
  audio.className = className; audio.hidden = true;
  let level = 1, fadeFrom = 0, disposed = false, frame = 0;
  const target = () => {
    const p = audioPrefs(), fade = fadeMs ? (fadeFrom ? Math.min(1, (performance.now() - fadeFrom) / fadeMs) : 0) : 1;
    audio.muted = p.muted || !p.musicEnabled;
    return Math.max(0, Math.min(1, p.musicVolume / 100 * MUSIC_GAIN * level * fade));
  };
  const mix = () => { const v = target(); if (Math.abs(v - audio.volume) > .002) audio.volume = v; };
  const tick = () => { if (disposed) return; mix(); frame = requestAnimationFrame(tick); };
  audio.addEventListener('playing', () => { if (!fadeFrom) fadeFrom = performance.now(); });
  const start = () => { if (!disposed && audio.paused && !document.hidden) void audio.play().catch(() => {}); };
  const onVisibility = () => { if (document.hidden) audio.pause(); else start(); };
  scene.addEventListener('pointerdown', start);
  document.addEventListener('visibilitychange', onVisibility);
  window.setServiceMusicActive?.(true);
  const control = audioControl({mode: 'music'});
  scene.append(audio, control.node);
  frame = requestAnimationFrame(tick); start();
  return {audio, control: control.node, setLevel: value => { level = value; }, start, dispose() {
    disposed = true; cancelAnimationFrame(frame); control.dispose();
    document.removeEventListener('visibilitychange', onVisibility);
    audio.pause(); audio.removeAttribute('src'); audio.load();
    window.setServiceMusicActive?.(false);
  }};
}

// mode 'music': the switch turns service music on/off. mode 'media': the switch mutes one film or
// voice element (label names it) and the sound slider drives its loudness. mode 'sound': the switch
// turns game sound effects on/off (services without their own audio).
export function audioControl({mode = 'sound', media = null, label = '遊戲音效', className = ''} = {}) {
  const node = make('div', 'service-audio' + (className ? ' ' + className : ''));
  const button = make('button', 'service-audio-button ro-ui-primitive'); button.type = 'button';
  button.setAttribute('aria-haspopup', 'dialog'); button.setAttribute('aria-expanded', 'false');
  const panel = make('div', 'service-audio-panel'); panel.hidden = true; panel.setAttribute('role', 'dialog'); panel.setAttribute('aria-label', '音量設定');
  const toggle = make('button', 'service-audio-toggle ro-ui-primitive'); toggle.type = 'button';
  const switchName = mode === 'music' ? '背景音樂' : mode === 'media' ? label : '遊戲音效';
  const slider = (name, key) => {
    const row = make('label', 'service-audio-row'), input = make('input', 'service-audio-range'), value = make('output', 'service-audio-value');
    Object.assign(input, {type: 'range', min: '0', max: '100', step: '1'}); input.setAttribute('aria-label', name + '音量');
    input.addEventListener('input', () => {
      const v = Number(input.value), patch = {[key]: v};
      if (v > 0) Object.assign(patch, key === 'musicVolume' ? {musicEnabled: true, muted: false} : {soundEnabled: true, muted: false});
      setAudioPrefs(patch);
    });
    row.append(make('span', 'service-audio-name', name), input, value); return {input, value, row, key};
  };
  const sliders = [slider('背景音樂', 'musicVolume'), slider('遊戲音效', 'soundVolume')];
  panel.append(toggle, ...sliders.map(s => s.row)); node.append(button, panel);
  const isOn = () => {
    const p = audioPrefs();
    if (mode === 'music') return p.musicEnabled && !p.muted;
    if (mode === 'media') return !media.muted && !p.muted;
    return p.soundEnabled && !p.muted;
  };
  // Media volume follows the global sound slider (same 0.7 scale as forgeVolume).
  const syncMedia = () => {
    if (mode !== 'media' || !media) return;
    const p = audioPrefs(), v = Math.max(0, Math.min(1, p.soundVolume / 100)) * 0.7;
    if (typeof HTMLMediaElement !== 'undefined' && media instanceof HTMLMediaElement) { if (Math.abs(media.volume - v) > .002) media.volume = v; }
    else media.dispatchEvent?.(new Event('volumechange'));
  };
  const paint = () => {
    const on = isOn();
    button.innerHTML = on ? SPEAKER_ON : SPEAKER_OFF; button.dataset.audioState = on ? 'on' : 'off';
    button.title = on ? '音量設定' : switchName + '已關閉，點擊調整'; button.setAttribute('aria-label', button.title);
    toggle.textContent = switchName + (on ? '：開' : '：關'); toggle.setAttribute('aria-pressed', String(on));
    const p = audioPrefs();
    for (const s of sliders) {
      if (document.activeElement !== s.input) s.input.value = String(p[s.key]);
      s.value.textContent = p[s.key] + '%'; s.input.style.setProperty('--fill', p[s.key] + '%');
    }
  };
  toggle.addEventListener('click', () => {
    const p = audioPrefs(), on = isOn();
    if (mode === 'music') setAudioPrefs(on ? {musicEnabled: false} : {musicEnabled: true, muted: false});
    else if (mode === 'media') { media.muted = on; if (!on && p.muted) setAudioPrefs({muted: false}); if (!on && media.paused && media.play) void media.play().catch(() => {}); }
    else setAudioPrefs(on ? {soundEnabled: false} : {soundEnabled: true, muted: false});
    paint();
  });
  const open = value => { panel.hidden = !value; button.setAttribute('aria-expanded', String(value)); node.classList.toggle('service-audio-open', value); };
  button.addEventListener('click', event => { event.stopPropagation(); open(panel.hidden); });
  const outside = event => { if (!node.isConnected) return dispose(); if (!node.contains(event.target)) open(false); };
  const onKey = event => { if (event.key === 'Escape' && !panel.hidden) { open(false); button.focus(); } };
  document.addEventListener('pointerdown', outside); document.addEventListener('keydown', onKey);
  const off = onAudioPrefs(() => { if (!node.isConnected && node.dataset.mounted) return dispose(); syncMedia(); paint(); });
  media?.addEventListener?.('volumechange', paint);
  requestAnimationFrame(() => { node.dataset.mounted = '1'; });
  function dispose() { off(); document.removeEventListener('pointerdown', outside); document.removeEventListener('keydown', onKey); }
  syncMedia(); paint();
  return {node, dispose};
}

// Minimize button for a service window: folds it to the title bar so the scene behind can be watched.
export function minimizeButton(frame) {
  const fold = make('button', 'town-service-minimize ro-ui-primitive'); fold.type = 'button';
  const paint = () => {
    const folded = frame.classList.contains('town-service-minimized');
    fold.textContent = folded ? '▢' : '–'; fold.title = folded ? '展開' : '縮小';
    fold.setAttribute('aria-label', fold.title); fold.setAttribute('aria-expanded', String(!folded));
  };
  fold.addEventListener('click', () => { frame.classList.toggle('town-service-minimized'); paint(); });
  paint(); return fold;
}
