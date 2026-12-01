// G8L-211 P1-F: 角色 overlay behaviour in a real browser (avatar opens it, three sub pages, skill data on first open of 技能, Esc / outside, original handlers).
import test from 'node:test';
import fs from 'node:fs';
import {characterSheetChecks} from './lib/character-sheet-browser-checks.mjs';

test('character overlay', {timeout: 240000}, () => {
  const shots = process.env.CHARACTER_SHEET_SHOTS;
  if (shots) fs.mkdirSync(shots, {recursive: true});
  return characterSheetChecks({shots});
});
