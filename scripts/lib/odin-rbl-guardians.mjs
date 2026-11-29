// G8L-211 gap 20 (user 11/04 Q4, DECISIONS 11/04 18:09): the guardian that follows the hero is drawn as a player paperdoll at half size. Who it is
// comes from the 11/02 roster (docs/project-control/odin-rbl-guardian-specs.json, copied unchanged from ghost-island-research
// runs/2026-11-02-paperdoll/roster/specs.json + hero_specs.json); this file turns each spec into what Legacy needs, by Legacy's own name tables:
//   job   the client body file name (인간족/몸통/여/<job>_여) -> the job id whose JobNameTable name it is;
//   hair  [n, colour] = head file n_여 + palette 머리n_여_colour (the HairIndexTable id whose file is n); a string = an accessory from the client
//         (악세사리/여/여_<name>) on the plain head 15;
//   acc   악세사리/여/여_<name>; robe  로브/<name>/여/<job>_여.
// A name Legacy's tables do not list (a client costume file with no view id) is loaded by its file name: it takes a reserved id and the
// tables get one more row, in the same form as the rows they have (HatTable '_<name>', RobeTable '<name>', JobNameTable + PalNameTable '<name>').
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { rblKey } from '../../ops/ro-stack/dashboard/rbl-client-static.mjs';
import { clientFile, sha256 } from './odin-rbl-assets.mjs';
import { DB, tables } from './odin-rbl-paperdoll.mjs';
import { guardianPalette, readFirstLayers, readSpr } from './odin-rbl-guardian-pal.mjs';

export const SPECS_PATH = 'docs/project-control/odin-rbl-guardian-specs.json';
export const RESERVED_VIEW_BASE = 900000; // hat and robe view ids Legacy has no row for (its own ids stay far below)
export const PALETTE_BASE = 100; // body palette numbers of the guardians' own palettes (the client's are 0..8)
const SEX = 0; // the roster is all female
const HEAD_DEFAULT = [15, 0];
const MAX_HATS = 3; // accessory3 (drawn first), accessory2, accessory (drawn last): Legacy's EntityRender head layers

const decoder = new TextDecoder('euc-kr');
const text = latin1 => decoder.decode(Buffer.from(latin1, 'latin1'));
const reverse = table => {
  const names = new Map();
  for (const [id, name] of Object.entries(table)) if (typeof name === 'string' && !names.has(text(name))) names.set(text(name), Number(id));
  return names;
};

// utf8 path (lower case, '/') -> Legacy's key, for the manifest rows.
export const pathIndex = manifest => new Map([...manifest.rows].map(([key, row]) => [row.path.replaceAll('\\', '/').toLowerCase(), key]));

// A spec's parts as client file names (no id yet): what the roster's render.py build_char/robe_part asked for.
export function specParts(spec) {
  const hair = spec.hair ?? HEAD_DEFAULT;
  const head = typeof hair[0] === 'number' ? { style: hair[0], color: hair[1] } : { style: HEAD_DEFAULT[0], color: HEAD_DEFAULT[1] };
  const hats = [...(typeof hair[0] === 'number' ? [] : hair.map(name => `여_${name}`)),
    ...(spec.acc ?? []).map(name => (name.startsWith('=') ? name.slice(1) : name.startsWith('여_') ? name : `여_${name}`))];
  return { job: spec.job, head, hats, robes: [...(spec.robe ?? [])], colors: spec.colors ?? null };
}

// One spec against the client: the files it needs (found keys, missing utf8 paths) and the ids Legacy names them by (null: no row yet).
export function resolveSpec(spec, { index, ids }) {
  const { job, head, hats, robes } = specParts(spec);
  const found = [], missing = [];
  const need = (rel, ext) => {
    const path = `data/${rel}.${ext}`;
    const key = index.get(path.toLowerCase());
    if (key) found.push(key); else missing.push(path);
    return key ?? null;
  };
  const pair = rel => [need(rel, 'spr'), need(rel, 'act')];
  const [bodySpr] = pair(`sprite/인간족/몸통/여/${job}_여`);
  pair(`sprite/인간족/머리통/여/${head.style}_여`);
  if (head.color) need(`palette/머리/머리${head.style}_여_${head.color}`, 'pal');
  const hatRows = hats.map(name => {
    const [spr] = pair(`sprite/악세사리/여/${name}`);
    const act = index.get(`data/sprite/악세사리/여/${name}.act`.toLowerCase()) ?? null;
    return { name, spr, act, id: name.startsWith('여_') ? ids.hat.get(name.slice(1)) ?? null : null };
  });
  const robeRows = robes.map(name => {
    const folder = `sprite/로브/${name}`;
    const act = need(`${folder}/여/${job}_여`, 'act');
    // The robe's sprite is the job's own (여/<job>_여) or the folder's single one (DB.getRobePathNoSex), as the roster's robe_part takes it.
    const own = index.get(`data/${folder}/여/${job}_여.spr`.toLowerCase());
    if (own) found.push(own); else need(`${folder}/${name}`, 'spr');
    return { name, key: act, id: ids.robe.get(name) ?? null };
  });
  return { found, missing, bodySpr, hatRows, robeRows, jobId: ids.job.get(job) ?? null, head };
}

// The HairIndexTable id whose head file is `style` (DB.getHeadPath: HairIndexTable[sex][id] || id).
export function hairId(style) {
  const row = tables.HairIndexTable[SEX];
  const mapped = row.findIndex((file, id) => (file || id) === style);
  if (mapped >= 0) return mapped;
  if (style >= row.length) return style;
  throw new Error(`no hair id draws head ${style}`);
}

export function legacyIds() {
  return { hat: reverse(tables.HatTable), robe: reverse(tables.RobeTable), job: reverse(tables.ClassTable) };
}

// Everything a deploy needs for the guardians the lobby can name: `versions` {lobby version id: spec key}. Reserved ids are taken in name
// order, so the same specs always give the same ids. Throws when a part is missing from the client (the lobby would show a broken guardian).
export function guardianAssets({ repo, manifest, clientRoot, specs = JSON.parse(readFileSync(join(repo, SPECS_PATH), 'utf8')) }) {
  const index = pathIndex(manifest);
  const ids = legacyIds();
  const used = [...new Set(Object.values(specs.versions))].sort();
  const resolved = new Map(used.map(key => [key, resolveSpec(specs.specs[key], { index, ids })]));
  const names = { hat: {}, robe: {}, job: {} };
  // 1) rows the tables lack: reserved ids, in name order.
  const lastSegment = key => key.split('/').pop().replace(/\.(spr|act)$/, '');
  let nextHat = RESERVED_VIEW_BASE, nextRobe = RESERVED_VIEW_BASE;
  const reserved = { hat: new Map(), robe: new Map() };
  const aliases = new Map();
  const jobFree = [];
  for (let id = 4361; id >= 4001; id--) if (!(id in tables.ClassTable) && !(id in tables.PaletteTable) && !Object.values(tables.JobId).includes(id)) jobFree.push(id);
  const allHats = new Map(), allRobes = new Map(), allJobs = new Map();
  for (const [key, parts] of resolved) {
    for (const hat of parts.hatRows) if (hat.id === null) allHats.set(hat.name, { spr: hat.spr, act: hat.act });
    for (const robe of parts.robeRows) if (robe.id === null) allRobes.set(robe.name, robe.key);
    if (parts.jobId === null) allJobs.set(specs.specs[key].job, parts.bodySpr);
  }
  for (const name of [...allHats.keys()].sort()) {
    const id = nextHat++;
    const { spr, act } = allHats.get(name);
    const base = lastSegment(spr);
    if (name.startsWith('여_')) {
      if (!base.startsWith('¿©')) throw new Error(`not a female accessory: ${name}`);
      tables.HatTable[id] = names.hat[id] = base.slice(2);
    } else {
      // The file is not named 여<name>, which is the only form Legacy's getHatPath builds: the tree answers that form with the same bytes.
      tables.HatTable[id] = names.hat[id] = `_${base}`;
      for (const [from, ext] of [[spr, 'spr'], [act, 'act']]) {
        const alias = rblKey(DB.getHatPath(id, SEX) + `.${ext}`);
        manifest.rows.set(alias, manifest.rows.get(from));
        aliases.set(from, alias);
      }
    }
    reserved.hat.set(name, id);
  }
  for (const name of [...allRobes.keys()].sort()) {
    const id = nextRobe++;
    tables.RobeTable[id] = names.robe[id] = allRobes.get(name).split('/')[3];
    reserved.robe.set(name, id);
  }
  for (const job of [...allJobs.keys()].sort()) {
    const id = jobFree.shift();
    const base = lastSegment(allJobs.get(job));
    if (!base.endsWith('_\xbf\xa9')) throw new Error(`not a female body: ${job}`);
    tables.ClassTable[id] = tables.PaletteTable[id] = names.job[id] = base.slice(0, -3);
    allJobs.set(job, id);
  }
  // 2) per guardian: the Entity fields, the files, the generated palette.
  const looks = {}, found = new Set(), generated = [], rows = [];
  let palette = PALETTE_BASE;
  for (const key of used) {
    const spec = specs.specs[key], parts = resolved.get(key);
    const problems = parts.missing;
    if (problems.length) throw new Error(`guardian ${key}: not in the client: ${problems.join(', ')}`);
    if (parts.hatRows.length > MAX_HATS) throw new Error(`guardian ${key}: ${parts.hatRows.length} accessories, Legacy draws ${MAX_HATS}`);
    const job = parts.jobId ?? allJobs.get(spec.job);
    const hat = parts.hatRows.map(row => row.id ?? reserved.hat.get(row.name));
    const robe = parts.robeRows.map(row => row.id ?? reserved.robe.get(row.name));
    if (robe.length > 1) throw new Error(`guardian ${key}: more than one robe`);
    // The first accessory is the lowest layer: Legacy draws accessory3, then accessory2, then accessory.
    const [bottom = 0, middle = 0, top = 0] = hat;
    const look = { job, head: hairId(parts.head.style), accessory3: bottom, accessory2: middle, accessory: top,
      headpalette: parts.head.color, bodypalette: 0, robe: robe[0] ?? 0 };
    for (const file of parts.found) found.add(aliases.get(file) ?? file);
    if (spec.colors) {
      look.bodypalette = palette++;
      const bodyKey = rblKey(DB.getBodyPalPath(job, look.bodypalette, SEX));
      if (manifest.rows.has(bodyKey)) throw new Error(`guardian palette name taken: ${bodyKey}`);
      const read = path => readFileSync(clientFile(clientRoot, manifest.rows.get(index.get(path.toLowerCase()))));
      const bodyBase = `data/sprite/인간족/몸통/여/${spec.job}_여`.toLowerCase();
      const spr = readSpr(read(`${bodyBase}.spr`));
      const layers = readFirstLayers(read(`${bodyBase}.act`));
      const pals = [];
      for (let p = 0; p <= 8; p++) { const path = `data/palette/몸/${spec.job}_여_${p}.pal`.toLowerCase(); if (index.has(path)) pals.push(read(path)); }
      const bytes = guardianPalette({ spr, layers, pals, colors: spec.colors });
      generated.push({ key: bodyKey, bytes, label: `${key}: ${spec.job} ${spec.colors.join(' ')}` });
    }
    looks[key] = { zh: spec.zh, look };
    rows.push({ key, zh: spec.zh, job: spec.job, jobId: job, hats: hat, robe: robe[0] ?? 0, bodypalette: look.bodypalette });
  }
  return { looks, names, found: [...found].sort(), generated, rows, versions: specs.versions };
}

// The manifest row of a generated file: the generator's object writer takes `bytes` before it asks the client.
export const generatedRow = ({ key, bytes, label }) => ({ path: `generated\\guardian\\${key.split('/').pop()}`, safe: key, source: 'generated', size: bytes.length,
  sha256: sha256(bytes), winner: true, bytes, label });
