// The lobby owns hidden mode; the registry alone decides shock/reaction/cooldown.
// One replaceable deadline, no media-completion or polling path can bring the key back.
export function lobbyEye(button) {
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
    dispose() { off = false; clear(); visible(true); },
  };
}
