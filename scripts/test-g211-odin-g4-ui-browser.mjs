// G8L-211 Odin G4 (UI), real Chromium on the real page: the 更多 menu shows the whole damage number preview frame (W-PREVIEW-CROP),
// and the Odin Eye switch can be found and switched by its accessible name at every width. Rules and numbers: lib/odin-g4-ui-browser-checks.mjs.
// ODIN_G4_CPU=<rate> slows the page's CPU (CDP) for the load reruns; ODIN_G4_LOG=1 prints every measurement.
import test from 'node:test';
import {menuChecks, toggleChecks} from './lib/odin-g4-ui-browser-checks.mjs';

const log = process.env.ODIN_G4_LOG ? row => console.log(`[g4] ${JSON.stringify(row)}`) : undefined;

test('更多 menu: no control and no side of the damage number preview frame is cut off', {timeout: 240000}, () => menuChecks({log}));
test('Odin Eye switch: found by role and name 奧丁之眼, switched by tap and by keyboard, at every width', {timeout: 240000}, () => toggleChecks({log}));
