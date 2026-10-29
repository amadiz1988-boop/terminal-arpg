// G8L-211 P1-C: the lobby panel's stage. P1 shows the player's game background only (the body background chosen by
// game-background.js shows through; nothing else is drawn). Showcase modes mount onto this same node in P2.
// No audio: background music follows the map (setMusicContext), the lobby never touches it.
export function mountLobbyStage(panel) {
  const stage = document.createElement('div');
  stage.className = 'lobby-stage';
  stage.dataset.lobbyMode = 'background';
  panel.prepend(stage); // the side rail (P1-D) lives in the same panel
  return { stage, dispose: () => stage.remove() };
}
const panel = typeof document === 'undefined' ? null : document.getElementById('lobby');
if (panel) mountLobbyStage(panel);
