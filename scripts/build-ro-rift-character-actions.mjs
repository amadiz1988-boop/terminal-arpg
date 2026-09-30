#!/usr/bin/env node
// Builds rift-viewer combat action sheets (READYFIGHT, ATTACK1-3, SKILL,
// HURT, DIE) for first-job bodies, all hair styles and weapon layers, in the
// same 96x160 / origin 48,108 / anchor format as public/ro/client/showcase.
// Output is a private licensed-client derivative: public/ro/client/rift-actions.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { decodeAct, decodeSpr } from './lib/ro-client-image.mjs';
import { composeLayers, encodePng } from './lib/ro-act-compose.mjs';

const root = process.cwd();
const sourceDir = process.env.RO_CHARACTER_ACTION_SOURCE_DIR ?? path.join(root, 'tmp', 'ro-character-actions');
const outputDir = path.join(root, 'public', 'ro', 'client', 'rift-actions');
const FW = 96;
const FH = 160;
const OX = 48;
const OY = 108;
// roBrowserLegacy 6470972 EntityAction.js: PC action indices.
const ACTIONS = { readyFight: 4, attack1: 5, hurt: 6, die: 8, attack2: 10, attack3: 11, skill: 12 };
const sha256 = (bytes) => crypto.createHash('sha256').update(bytes).digest('hex');

// Renders every action of one ACT/SPR layer part into a single sheet: rows are
// (action, direction) pairs stacked in ACTIONS order, so one image per layer.
function buildLayer(actPath, sprPath, fileBase, part) {
  const act = decodeAct(fs.readFileSync(actPath));
  const spr = decodeSpr(fs.readFileSync(sprPath));
  const entries = [];
  for (const [name, index] of Object.entries(ACTIONS)) {
    const directions = act.actions.slice(index * 8, index * 8 + 8);
    if (directions.length !== 8 || directions.some((action) => !action.frames.length)) continue;
    entries.push({ name, directions });
  }
  if (!entries.length) return null;
  const columns = Math.max(...entries.flatMap((entry) => entry.directions.map((action) => action.frames.length)));
  const width = columns * FW;
  const height = entries.length * 8 * FH;
  const sheet = Buffer.alloc(width * height * 4);
  const frame = Buffer.alloc(FW * FH * 4);
  let drawn = false;
  entries.forEach((entry, actionIndex) =>
    entry.directions.forEach((action, direction) =>
      action.frames.forEach((actFrame, index) => {
        frame.fill(0);
        const marker = actFrame.layers.findIndex((layer) => layer.spriteIndex < 0);
        const layers = actFrame.layers.filter((layer, i) => {
          if (layer.spriteIndex < 0) return false;
          if (part === 'full') return true;
          if (part === 'back') return marker >= 0 && i < marker;
          return marker < 0 || i > marker;
        });
        if (layers.length) drawn = true;
        composeLayers(spr, layers, frame, FW, FH, OX, OY);
        const row = actionIndex * 8 + direction;
        for (let y = 0; y < FH; y += 1)
          frame.copy(sheet, ((row * FH + y) * width + index * FW) * 4, y * FW * 4, (y + 1) * FW * 4);
      })));
  if (!drawn) return null;
  const png = encodePng(width, height, sheet);
  const fileName = fileBase + (part === 'full' ? '' : '-' + part) + '.png';
  fs.writeFileSync(path.join(outputDir, fileName), png);
  const src = '/ro/client/rift-actions/' + fileName + '?v=' + sha256(png).slice(0, 16);
  return Object.fromEntries(entries.map((entry, actionIndex) => [entry.name, {
    src,
    row: actionIndex * 8,
    frameCounts: entry.directions.map((action) => action.frames.length),
    columns,
    delay: entry.directions[0].delay,
    anchors: entry.directions.map((action) => action.frames.map((f) => f.anchors?.[0] ?? null)),
  }]));
}

function splitLayer(actPath, sprPath, fileBase) {
  const back = buildLayer(actPath, sprPath, fileBase, 'back');
  const front = buildLayer(actPath, sprPath, fileBase, 'front');
  const output = {};
  for (const [name, entry] of Object.entries(front ?? {}))
    output[name] = { ...entry, frontSrc: entry.src, backSrc: back?.[name]?.src ?? null, backRow: back?.[name]?.row ?? null };
  return output;
}

const pair = (base) => [base + '.act', base + '.spr'];
fs.rmSync(outputDir, { recursive: true, force: true });
for (const dir of ['body', 'hair', 'weapon']) fs.mkdirSync(path.join(outputDir, dir), { recursive: true });
const manifest = {
  schemaVersion: 1,
  taskId: 'RIFT_VIEWER_CHARACTER_COMBAT_ACTIONS_V1',
  generatedAt: new Date().toISOString(),
  sourceArchive: { name: 'data0.grf', sha256: '913402ace1d3c67818b4f070650a07eb157a6d62df9e394d596d59b4c7e6678a' },
  actionIndexReference: 'roBrowserLegacy 6470972 src/Renderer/Entity/EntityAction.js (PC)',
  frameWidth: FW,
  frameHeight: FH,
  originX: OX,
  originY: OY,
  body: {},
  hair: {},
  weapon: {},
};
for (const sex of ['male', 'female']) {
  for (const file of fs.readdirSync(path.join(sourceDir, 'body', sex)).filter((name) => name.endsWith('.act'))) {
    const job = file.replace(/\.act$/, '');
    const [act, spr] = pair(path.join(sourceDir, 'body', sex, job));
    const key = job + '-' + sex;
    manifest.body[key] = buildLayer(act, spr, 'body/' + key, 'full') ?? {};
  }
  for (let style = 1; style <= 42; style += 1) {
    const [act, spr] = pair(path.join(sourceDir, 'hair', sex, String(style)));
    manifest.hair[sex + '-' + style] = splitLayer(act, spr, 'hair/' + sex + '-' + style);
  }
  const weaponDir = path.join(sourceDir, 'weapon', sex);
  for (const file of fs.readdirSync(weaponDir).filter((name) => name.endsWith('.act'))) {
    const [job, weapon] = file.replace(/\.act$/, '').split('-');
    const [act, spr] = pair(path.join(weaponDir, job + '-' + weapon));
    manifest.weapon[weapon] ??= {};
    manifest.weapon[weapon][job + '-' + sex] = splitLayer(act, spr, 'weapon/' + job + '-' + sex + '-' + weapon);
  }
}
fs.writeFileSync(path.join(outputDir, 'manifest.json'), JSON.stringify(manifest) + '\n');
console.log('RIFT_CHARACTER_ACTIONS_BUILT bodies=' + Object.keys(manifest.body).length + ' hair=' + Object.keys(manifest.hair).length + ' weapons=' + Object.values(manifest.weapon).reduce((n, v) => n + Object.keys(v).length, 0));
