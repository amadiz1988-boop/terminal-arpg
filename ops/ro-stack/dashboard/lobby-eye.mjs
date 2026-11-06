// The lobby owns hidden mode; the registry alone decides shock/reaction/cooldown.
// One replaceable deadline, no media-completion or polling path can bring the key back.
//
// Android browsers also go full screen while the HUD is hidden (best effort: unsupported or refused is silently skipped, the HUD hides
// either way). Only a full screen this file entered is left again; the system back key may leave it at any time, and then the HUD stays
// hidden with its return key still reachable by a tap, so neither state can get stuck. iPhone has no Fullscreen API: its status bar is
// covered by index.html's black-translucent style instead.
export function lobbyEye(button, panel) {
  let timer = null, off = false, ownFullscreen = false;
  const doc = button.ownerDocument, root = doc.documentElement;
  const onFullscreenChange = () => { if (!doc.fullscreenElement) ownFullscreen = false; };
  const enterFullscreen = () => {
    if (typeof root.requestFullscreen !== 'function' || doc.fullscreenElement) return;
    try {
      Promise.resolve(root.requestFullscreen()).then(() => { ownFullscreen = true; if (!off) exitFullscreen(); }, () => {});
    } catch { /* not allowed here: the HUD is hidden anyway */ }
  };
  const exitFullscreen = () => {
    if (!ownFullscreen) return;
    ownFullscreen = false;
    try { Promise.resolve(doc.exitFullscreen?.()).catch(() => {}); } catch { /* already left */ }
  };
  doc.addEventListener('fullscreenchange', onFullscreenChange);
  const clear = () => { if (timer !== null) clearTimeout(timer); timer = null; };
  const visible = shown => {
    if (!shown && button === button.ownerDocument.activeElement) button.blur();
    button.classList.toggle('is-autohidden', !shown);
    button.setAttribute('aria-hidden', String(!shown));
    button.tabIndex = shown ? 0 : -1;
  };
  const hide = () => { clear(); visible(false); };
  const reveal = () => {
    clear(); visible(true);
    timer = setTimeout(hide, 3000);
  };
  const onPointerDown = event => {
    if (!off) return;
    // Revealing under the finger must not steal this gesture's click from the film.
    if (button.classList.contains('is-autohidden')) event.target.setPointerCapture(event.pointerId);
    reveal();
  };
  const onKeyDown = event => {
    if (!off || event.key !== 'Escape' || event.defaultPrevented) return;
    if (event.target.closest?.('dialog, [role="dialog"], [role="alertdialog"], #stateStreamTakenDialog')) return;
    reveal();
    button.focus();
    event.preventDefault();
  };
  panel.addEventListener('pointerdown', onPointerDown, true);
  button.ownerDocument.addEventListener('keydown', onKeyDown);
  visible(true);
  return {
    toggle(hidden) {
      off = hidden;
      if (off) { reveal(); enterFullscreen(); } else { clear(); visible(true); exitFullscreen(); }
    },
    onClickOutcome({kind}) {
      if (!off) return;
      if (kind === 'shock') hide();
      else if (kind === 'cooldown') reveal();
    },
    dispose() {
      panel.removeEventListener('pointerdown', onPointerDown, true);
      button.ownerDocument.removeEventListener('keydown', onKeyDown);
      off = false; clear(); visible(true);
      doc.removeEventListener('fullscreenchange', onFullscreenChange); exitFullscreen();
    },
  };
}
