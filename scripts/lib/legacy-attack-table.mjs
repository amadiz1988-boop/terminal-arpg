// R4: roBrowserLegacy's PC attack tables, executed from its own source text (DB/DBManager.js getWeaponAction / getPCAttackMotion /
// isDualWeapon / getAttackSlice, DB/Jobs/WeaponAction.js), no copy: the methods are cut out of the file and run with the real JobId / WeaponType.
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
export async function loadLegacyAttackTable(root) {
  const src = join(root, 'src'), url = (...p) => pathToFileURL(join(src, ...p)).href;
  const tmp = mkdtempSync(join(tmpdir(), 'legacy-attack-'));
  const wa = readFileSync(join(src, 'DB/Jobs/WeaponAction.js'), 'utf8').replace(/from '\.\/JobConst\.js'/, `from '${url('DB/Jobs/JobConst.js')}'`).replace(/from 'DB\/Items\/WeaponType\.js'/, `from '${url('DB/Items/WeaponType.js')}'`);
  writeFileSync(join(tmp, 'WeaponAction.mjs'), wa);
  const WeaponAction = (await import(pathToFileURL(join(tmp, 'WeaponAction.mjs')).href)).default;
  const JobId = (await import(url('DB/Jobs/JobConst.js'))).default, WeaponType = (await import(url('DB/Items/WeaponType.js'))).default;
  const text = readFileSync(join(src, 'DB/DBManager.js'), 'utf8');
  const block = (start, open, close) => { // balanced slice from the first `start`
    const at = text.indexOf(start); if (at < 0) throw new Error(`Legacy 沒有 ${start}`);
    let depth = 0, i = text.indexOf(open, at);
    for (; i < text.length; i++) { if (text[i] === open) depth++; else if (text[i] === close && --depth === 0) break; }
    return text.slice(at, i + 1);
  };
  const dual = block('const ASSASSIN_DUAL_WEAPON_TYPES', '[', ']') + ');';
  const jobs = block('static S_JOBS_ASSASSIN', '[', ']') + ');';
  const body = [jobs, block('static isAssassin', '{', '}'), block('static getPCAttackMotion', '{', '}'), block('static isDualWeapon', '{', '}'), block('static getWeaponAction', '{', '}'), block('static getAttackSlice', '{', '}')]
    .join('\n').replace(/DB\.getWeaponType\(([^)]*)\)/g, 'DB.getWeaponType($1)');
  const make = new Function('JobId', 'WeaponType', 'WeaponAction', `${dual}\nclass DB { static getWeaponType(id){ return id; }\n${body}\n}\nreturn DB;`);
  return { DB: make(JobId, WeaponType, WeaponAction), JobId, WeaponType, WeaponAction };
}
