// G8L-211 P1-D: the lobby's right-side rail. The markup lives inside #lobby (index.html) so it exists only while the lobby
// is the shown page. 排行榜 carries data-tab (地圖情報 moved to the 掛機 toolbar in P1-H), so app.js's existing tab switch opens it (and hides this rail with the
// lobby). The greyed entries (aria-disabled) only announce "即將開放": no panel, no request, no timer (CSS fades the notice).
export function mountSideRail(panel) {
  const hint = panel.querySelector('.side-rail-hint');
  panel.addEventListener('click', (event) => {
    const soon = event.target.closest?.('.side-rail-item[aria-disabled="true"]');
    if (!soon || !hint) return;
    hint.textContent = `${soon.querySelector('.side-rail-lbl').textContent}即將開放`;
    hint.classList.remove('show');
    void hint.offsetWidth; // restart the CSS fade when tapped again
    hint.classList.add('show');
  });
}
const panel = typeof document === 'undefined' ? null : document.getElementById('lobby');
if (panel) mountSideRail(panel);
