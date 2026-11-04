// The lobby owns hidden mode; the registry alone decides shock/reaction/cooldown.
// One replaceable deadline, no media-completion or polling path can bring the key back.
export function lobbyEye(button, panel) {
  let timer = null, off = false;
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
      if (off) reveal(); else { clear(); visible(true); }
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
    },
  };
}
