// Pure RBL numeric effects (Renderer/Effects/Damage.js is byte-identical in b6ee6af5 and 00018f7; Engine/MapEngine/Entity.js lines are 00018f7's).
// Positions are offsets in RO world units; views project them, not re-time them.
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

// The per-frame half of damageFx, written into `out` ({ position: [x, y, z], scale, opacity, duration, visible }): a frame that
// passes its own scratch builds nothing. Damage.js:563-660 writes the same values into SpriteRenderer's fields.
export function damageFxMotion(effect, elapsedMs, out) {
  // enemy is the ENEMY bit (Damage.js:338-341): OR-ed onto the type, it picks colour and delay, never the motion.
  const { type, final = false, enemy = false } = effect;
  const title = type === 'combo' || type === 'blueCombo';
  const miss = type === 'miss' || type === 'lucky';
  const duration = miss ? MISS_MS : type === 'combo' && !enemy ? TITLE_MS : DAMAGE_MS; // Damage.js:358-368
  const p = Math.max(0, Math.min(1, elapsedMs / duration));
  const position = out.position;
  let scale;
  position[0] = position[1] = 0;
  if (title) {
    scale = Math.min(p, .05) * 70; // Renderer/Effects/Damage.js:574
    position[2] = 7 + p; // Renderer/Effects/Damage.js:581-583
  } else if (miss) {
    scale = .5; position[2] = 3.5 + p * 7; // Renderer/Effects/Damage.js:634-649
  } else if (type === 'heal') {
    scale = Math.max((1 - p * 2) * 3, .8); // Renderer/Effects/Damage.js:628
    position[2] = 2 + (p < .4 ? 0 : (p - .4) * 5); // Renderer/Effects/Damage.js:629-631
  } else {
    scale = (1 - p) * 4; // Renderer/Effects/Damage.js:588
    position[0] = p * 4; position[1] = -p * 4; // Renderer/Effects/Damage.js:610-611
    position[2] = 2 + Math.sin(-Math.PI / 2 + Math.PI * (.5 + p * 1.5)) * 5; // Renderer/Effects/Damage.js:593,615
  }
  out.scale = scale; out.duration = duration;
  out.opacity = 1 - p; // Renderer/Effects/Damage.js:660
  out.visible = elapsedMs >= 0 && elapsedMs <= duration && !(title && !final && p > .15); // Damage.js:548-553,577-579
  return out;
}

export function damageFx(effect, elapsedMs) {
  const { type, enemy = false } = effect;
  const bg = enemy ? null : type === 'critical' ? CRIT_BG : type === 'blueCombo' ? BLUE_BG : null; // Damage.js:358-413 else-if chain
  return damageFxMotion(effect, elapsedMs, {
    position: [0, 0, 0], scale: 0, opacity: 0, duration: 0, visible: false,
    color: type === 'heal' ? [...GREEN] : enemy ? [...RED] : type === 'critical' || type === 'combo' ? [...YELLOW] : [...WHITE],
    background: bg ? { ...bg, offset: [...bg.offset], color: [...bg.color] } : null,
    // Damage.js:424-430: a number that is 0 keeps its type and takes msg.spr #0 for its texture. LUCKY is an attachment (msg.act,
    // Engine/MapEngine/Entity.js:834-843): still text until it is extracted.
    sprite: type === 'miss' || effect.miss === true ? MISS_SPRITE : null,
  });
}

export function damageFxForCue(cue) {
  const f = cue.facts;
  // Damage.js:338-341 marks any number attached to a PC. Lucky is an attachment (Entity.js:834-843), not a Damage.add.
  const attachedTo = cue.entity === f?.t ? f?.tk : cue.entity === f?.s ? f?.sk : null;
  const enemy = cue.kind !== 'lucky' && attachedTo === 'pc';
  let type;
  if (cue.kind === 'lucky') type = 'lucky'; // Engine/MapEngine/Entity.js:834-843 (attachment TODO; motion Damage.js:643-649)
  else if (cue.kind === 'combo') type = cue.blue ? 'blueCombo' : 'combo'; // Entity.js:764-797,1700-1709
  else if (cue.kind === 'heal') type = 'heal'; // Engine/MapEngine/Entity.js:1479-1480
  else if (cue.kind === 'hit') {
    if (!cue.damage) type = 'miss'; // Engine/MapEngine/Entity.js:716 (on the attacker); Damage.js:338 MISS when its caller passed no type
    else type = f?.skl > 0 && cue.blue ? 'blueCombo' : 'damage'; // Engine/MapEngine/Entity.js:1686-1696
    // Entity.js:737-741,754-755 pass TYPE.CRIT whatever the amount and Damage.js:338 keeps it: a critical that deals 0 is still a critical.
    if (!(f?.skl > 0) && (f?.ty === 10 || f?.ty === 13)) type = 'critical';
  } else return null;
  // Damage.js:424-430: an amount of 0 draws msg.spr #0 where the digits would be, under its type's colour, backdrop and motion.
  const miss = type === 'miss' || (type === 'critical' && !cue.damage);
  return { type, enemy, miss, text: miss ? 'MISS' : type === 'lucky' ? 'LUCKY' : String(cue.damage), entity: cue.entity, final: cue.final === true };
}
