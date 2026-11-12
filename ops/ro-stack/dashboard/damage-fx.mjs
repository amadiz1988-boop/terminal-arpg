// Pure RBL b6ee6af5 numeric effects. Positions are offsets in RO world units; views project them, not re-time them.
const DAMAGE_MS = 1500; // Renderer/Effects/Damage.js:344
const TITLE_MS = 3000; // Renderer/Effects/Damage.js:363-368 (yellow COMBO only)
const MISS_MS = 800; // Renderer/Effects/Damage.js:634-649 (also LUCKY)
const WHITE = [1, 1, 1]; // Renderer/Effects/Damage.js:416-420
const YELLOW = [.9, .9, .15]; // Renderer/Effects/Damage.js:363-373
const RED = [1, 0, 0]; // Renderer/Effects/Damage.js:339-341,358-362
const GREEN = [0, 1, 0]; // Renderer/Effects/Damage.js:353-357
// msg.spr #3 as extracted: Damage.js:378,382 draws the frame itself and multiplies by .66 when it renders. critical-bg.png is that
// frame already multiplied (record transform RGBx.66), so it would be darkened twice here; it stays for the settings reference only.
const CRIT_BG = { asset: 'msg-3.png', scale: .6, offset: [0, -6], color: [.66, .66, .66] }; // Damage.js:375-385
const BLUE_BG = { ...CRIT_BG, asset: 'bluemsg-3.png' }; // Renderer/Effects/Damage.js:403-413
const MISS_SPRITE = 'msg-0.png'; // Damage.js:72,423-430: msg.spr #0 at its own size instead of digits, tinted like any number
// Camera.js:122,275,539 rotateX(230 deg) + SpriteRenderer.vs Project(): view up = z*-cos(230) + y*-sin(230).
const CAMERA_UP_Z = -Math.cos(230 * Math.PI / 180), CAMERA_UP_Y = -Math.sin(230 * Math.PI / 180);
// SpriteRenderer.js:88-89 size/175*xSize(5) = size/35 cells; at PLAN F44's 1 cell = 35 px, texture px * effect scale = CSS px.
const PX_PER_CELL = 35;

// World offset -> screen px (y down). Camera zoom stays at the 1 cell = 35 px reference (Camera.js:538, Preferences zoom 125).
export function damageFxScreenOffset([x, y, z]) {
  return [x * PX_PER_CELL, -(z * CAMERA_UP_Z + y * CAMERA_UP_Y) * PX_PER_CELL];
}

export function damageFx(effect, elapsedMs) {
  // enemy is the ENEMY bit (Damage.js:338-341): OR-ed onto the type, it picks colour and delay, never the motion.
  const { type, final = false, enemy = false } = effect;
  const title = type === 'combo' || type === 'blueCombo';
  const miss = type === 'miss' || type === 'lucky';
  const duration = miss ? MISS_MS : type === 'combo' && !enemy ? TITLE_MS : DAMAGE_MS; // Damage.js:358-368
  const p = Math.max(0, Math.min(1, elapsedMs / duration));
  let position, scale;
  if (title) {
    scale = Math.min(p, .05) * 70; // Renderer/Effects/Damage.js:574
    position = [0, 0, 7 + p]; // Renderer/Effects/Damage.js:581-583
  } else if (miss) {
    scale = .5; position = [0, 0, 3.5 + p * 7]; // Renderer/Effects/Damage.js:634-649
  } else if (type === 'heal') {
    scale = Math.max((1 - p * 2) * 3, .8); // Renderer/Effects/Damage.js:628
    position = [0, 0, 2 + (p < .4 ? 0 : (p - .4) * 5)]; // Renderer/Effects/Damage.js:629-631
  } else {
    scale = (1 - p) * 4; // Renderer/Effects/Damage.js:588
    position = [p * 4, -p * 4, 2 + Math.sin(-Math.PI / 2 + Math.PI * (.5 + p * 1.5)) * 5]; // Damage.js:593,610-615
  }
  const bg = enemy ? null : type === 'critical' ? CRIT_BG : type === 'blueCombo' ? BLUE_BG : null; // Damage.js:358-413 else-if chain
  return {
    position, scale, opacity: 1 - p, duration, // Renderer/Effects/Damage.js:660
    visible: elapsedMs >= 0 && elapsedMs <= duration && !(title && !final && p > .15), // Damage.js:548-553,577-579
    color: type === 'heal' ? [...GREEN] : enemy ? [...RED] : type === 'critical' || type === 'combo' ? [...YELLOW] : [...WHITE],
    background: bg ? { ...bg, offset: [...bg.offset], color: [...bg.color] } : null,
    sprite: type === 'miss' ? MISS_SPRITE : null, // LUCKY is an attachment (msg.act, Entity.js:819-828): still text until it is extracted
  };
}

export function damageFxForCue(cue) {
  const f = cue.facts;
  // Damage.js:338-341 marks any number attached to a PC. Lucky is an attachment (Entity.js:819-828), not a Damage.add.
  const attachedTo = cue.entity === f?.t ? f?.tk : cue.entity === f?.s ? f?.sk : null;
  const enemy = cue.kind !== 'lucky' && attachedTo === 'pc';
  let type;
  if (cue.kind === 'lucky') type = 'lucky'; // Engine/MapEngine/Entity.js:819-828 (attachment TODO; motion Damage.js:643-649)
  else if (cue.kind === 'combo') type = cue.blue ? 'blueCombo' : 'combo'; // Entity.js:741-783,1676-1685
  else if (cue.kind === 'heal') type = 'heal'; // Engine/MapEngine/Entity.js:1455-1458
  else if (cue.kind === 'hit') {
    if (!cue.damage) type = 'miss'; // Engine/MapEngine/Entity.js:700,725
    else type = f?.skl > 0 ? (cue.blue ? 'blueCombo' : 'damage') : f?.ty === 10 || f?.ty === 13 ? 'critical' : 'damage'; // Entity.js:721,738,1661-1671
  } else return null;
  return { type, enemy, text: type === 'miss' ? 'MISS' : type === 'lucky' ? 'LUCKY' : String(cue.damage), entity: cue.entity, final: cue.final === true };
}
