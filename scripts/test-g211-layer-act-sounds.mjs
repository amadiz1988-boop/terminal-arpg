// G8L-211 W3 r2：各圖層 ACT 聲音事件＋RBL WeaponAction 資料表。
// 期望來源：RBL b6ee6af5 的原檔行為（EntityRender.js:778-780 每圖層播 sound；EntityAction.js:96-100 攻擊動作選擇；
// DBManager.js getWeaponAction／getAttackSlice／isDualWeapon／getPCAttackMotion）。
// 單元測試用縮小版「原檔文字」驗證產生器確實是執行原文；資料測試讀已提交產生物（不需要 GRF／網路，CI 可跑）。
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { decodeAct } from './lib/ro-client-image.mjs';
import { LAYER_CATEGORIES, groupedActionEvents, layerCategory } from './lib/ro-act-sounds.mjs';
import { LayerCensus, compactJson, sigIdOf, suffixKey, weaponActSuffix } from './lib/ro-layer-census.mjs';
import { jobLayerRows } from './lib/ro-job-layers.mjs';
import { PINNED_FILES, RBL_COMMIT, createRblRuntime, extractStaticMethod, gitBlobSha, readPinnedFile } from './lib/ro-rbl-source.mjs';
import { buildWeaponActionTables, loadRblFromFiles } from './lib/ro-weapon-action.mjs';

const json = (path) => JSON.parse(readFileSync(new URL(`../docs/ro-asset-index/${path}`, import.meta.url), 'utf8'));
const i32 = (value) => { const b = Buffer.alloc(4); b.writeInt32LE(value); return b; };
const f32 = (value) => { const b = Buffer.alloc(4); b.writeFloatLE(value); return b; };

// 依 RBL Action.js 欄位順序組 ACT（與 test-g211-act-sounds.mjs 相同格式）。
function buildAct({ actions, sounds = [], intervals = [] }) {
  const count = Buffer.alloc(2);
  count.writeUInt16LE(actions.length);
  const parts = [Buffer.from('AC'), Buffer.from([4, 2]), count, Buffer.alloc(10)];
  for (const action of actions) {
    parts.push(i32(action.length));
    for (const sound of action) parts.push(Buffer.alloc(32), i32(0), i32(sound), i32(0));
  }
  parts.push(i32(sounds.length));
  for (const name of sounds) parts.push(Buffer.concat([Buffer.from(name, 'latin1'), Buffer.alloc(40)]).subarray(0, 40));
  for (const interval of intervals) parts.push(f32(interval));
  return Buffer.concat(parts);
}

// ── 縮小版 RBL 原檔文字（與原檔同寫法：import／export default／new (function(){})()／tab 縮排的 static 方法）──
const MINI = {
  'src/DB/Jobs/JobConst.js': String.raw`export default { NOVICE: 0, THIEF: 6, ASSASSIN: 12, MONK: 15 };`,
  'src/DB/Items/WeaponType.js': String.raw`export default { NONE: 0, SHORTSWORD: 1, SWORD: 2, TWOHANDSWORD: 3, BOW: 11, KNUKLE: 12, KATAR: 16, LAST: 24, SHORTSWORD_SHORTSWORD: 25, SWORD_AXE: 30, MAX: 103 };`,
  'src/DB/Items/WeaponTypeExpansion.js': String.raw`import WeaponType from './WeaponType.js';
const WeaponTypeExpansion = {};
WeaponTypeExpansion[31] = WeaponType.SHORTSWORD;
WeaponTypeExpansion[96] = WeaponType.NOT_EXIST;
export default WeaponTypeExpansion;`,
  'src/DB/Jobs/WeaponAction.js': String.raw`import JobId from './JobConst.js';
import WeaponType from 'DB/Items/WeaponType.js';
const WeaponAction = {};
WeaponAction[JobId.NOVICE] = [
	new (function () {
		this[WeaponType.NONE] = 0;
		this[WeaponType.SHORTSWORD] = 2;
	})(),
	new (function () {
		this[WeaponType.NONE] = 0;
		this[WeaponType.SHORTSWORD] = 1;
	})()
];
WeaponAction[JobId.THIEF] = new (function () {
	this[WeaponType.NONE] = 0;
	this[WeaponType.SHORTSWORD] = 1;
	this[WeaponType.BOW] = 2;
})();
function duplicateEntry(origin) {
	const value = WeaponAction[origin];
	for (let i = 1, count = arguments.length; i < count; ++i) {
		WeaponAction[arguments[i]] = value;
	}
}
duplicateEntry(JobId.THIEF, JobId.ASSASSIN);
export default WeaponAction;`,
  'src/DB/Jobs/JobNameTable.js': String.raw`import JobId from './JobConst.js';
const JobNameTable = {};
JobNameTable[JobId.THIEF] = '\xB5\xB5\xB5\xCF';
export default JobNameTable;`,
  'src/DB/Jobs/WeaponJobTable.js': String.raw`import JobId from './JobConst.js';
const WeaponJobTable = {};
WeaponJobTable[JobId.THIEF] = '\xB5\xB5\xB5\xCF';
export default WeaponJobTable;`,
  'src/DB/Items/WeaponTable.js': String.raw`import WeaponType from './WeaponType.js';
const WeaponName = {};
WeaponName[WeaponType.NONE] = '';
WeaponName[WeaponType.SHORTSWORD] = '_\xB4\xDC\xB0\xCB';
WeaponName[WeaponType.BOW] = '_\xC8\xB0';
export default WeaponName;`,
  'src/DB/Items/WeaponTrailTable.js': String.raw`import WeaponType from './WeaponType.js';
const WeaponTrail = {};
WeaponTrail[WeaponType.SHORTSWORD] = '_\xB4\xDC\xB0\xCB_\xB0\xCB\xB1\xA4'; //_dagger_trail
export default WeaponTrail;`,
  'src/DB/Items/ShieldTable.js': String.raw`export default { 1: '\xB0\xA1\xB5\xE5' };`,
  'src/DB/DBManager.js': String.raw`class DB {
	static getWeaponType(itemID, realType = false) {
		const id = Number(itemID);
		if (isNaN(id) || id < 0) {
			return WeaponType.NONE;
		}
		if (realType && id in WeaponTypeExpansion) {
			return WeaponTypeExpansion[id]; // } 註解裡的大括號不能干擾配對
		}
		return id < WeaponType.MAX ? id : WeaponType.NONE;
	}

	static getWeaponAction(id, job, sex) {
		const type = DB.getWeaponType(id, true);
		if (job in WeaponAction) {
			if (WeaponAction[job] instanceof Array) {
				if (type in WeaponAction[job][sex]) {
					return WeaponAction[job][sex][type];
				}
			} else if (type in WeaponAction[job]) {
				return WeaponAction[job][type];
			}
		}
		return 0;
	}

	static getAttackSlice(job, weapon) {
		const type = DB.getWeaponType(weapon, true);
		switch (job) {
			case JobId.MONK:
				if (type === WeaponType.KNUKLE || type === WeaponType.NONE) {
					return { frame: 0, length: 5 };
				}
				break;
		}
		return null;
	}

	static isDualWeapon(job, sex, weaponType) {
		let dualWeapon = false;
		const note = '}{';
		switch (job) {
			case JobId.THIEF:
				if (weaponType === WeaponType.BOW) {
					dualWeapon = true;
				}
				break;
		}
		return dualWeapon && note.length === 2;
	}

	static getPCAttackMotion(job, sex, itemID, isDualWeapon) {
		if (isDualWeapon) {
			switch (job) {
				case JobId.THIEF:
					return 5.75;
			}
		} else {
			switch (job) {
				case JobId.ASSASSIN:
					switch (DB.getWeaponType(itemID)) {
						case WeaponType.KATAR:
							return 3.0;
					}
					break;
			}
		}
		return 6;
	}
}`,
};
const miniFiles = () => Object.fromEntries(Object.entries(MINI).map(([path, text]) => [path, Buffer.from(text, 'latin1')]));

test('git blob SHA and pinned-file verification (原檔位元組必須是固定版本)', () => {
  assert.equal(gitBlobSha(Buffer.from('hello\n')), 'ce013625030ba8dba906f756967f9e9ca394464a'); // git hash-object 的已知值
  const root = mkdtempSync(join(tmpdir(), 'rbl-pin-'));
  mkdirSync(join(root, 'src/DB/Jobs'), { recursive: true });
  writeFileSync(join(root, 'src/DB/Jobs/WeaponAction.js'), 'not the pinned file\n');
  assert.throws(() => readPinnedFile('src/DB/Jobs/WeaponAction.js', root), /SHA 不符/);
  rmSync(root, { recursive: true, force: true });
  assert.throws(() => readPinnedFile('src/DB/NotPinned.js'), /未固定/);
});

test('extractStaticMethod pairs braces across strings and comments', () => {
  const method = extractStaticMethod(MINI['src/DB/DBManager.js'], 'isDualWeapon');
  assert.ok(method.startsWith('\tstatic isDualWeapon(') && method.endsWith('}'));
  assert.ok(method.includes("const note = '}{';") && !method.includes('getPCAttackMotion'));
  assert.throws(() => extractStaticMethod(MINI['src/DB/DBManager.js'], 'missing'), /找不到/);
});

test('module runtime runs the original text in one realm (import/export default, instanceof Array across modules)', () => {
  const runtime = createRblRuntime(miniFiles());
  const action = runtime.run('src/DB/Jobs/WeaponAction.js');
  assert.ok(Array.isArray(action[0]) && action[0].length === 2);
  assert.equal(action[12], action[6], 'duplicateEntry 共用同一表');
  assert.equal(runtime.run('src/DB/Jobs/WeaponAction.js'), action, '同一模組只執行一次');
});

test('weapon-action tables are produced by executing the RBL functions (mini original text)', () => {
  const out = buildWeaponActionTables(loadRblFromFiles(miniFiles()));
  const { tables, jobs } = out.weaponAction;
  assert.deepEqual(tables[jobs[6]], { 1: 1, 11: 2 }); // 盜賊：短劍→ATTACK2、弓→ATTACK3
  assert.equal(jobs[12], jobs[6]);
  assert.deepEqual(jobs[0].map((ref) => tables[ref]), [{ 1: 2 }, { 1: 1 }]); // [0]=女 [1]=男，男女相反
  assert.equal(jobs[15], undefined, '沒有 WeaponAction 的職業不出現（＝全 0）');
  assert.deepEqual(out.attackSlice[15], { 0: { frame: 0, length: 5 }, 12: { frame: 0, length: 5 } });
  assert.deepEqual(out.dualWeapon[6], { 0: [11], 1: [11] });
  const assassin = out.pcAttackMotion.byJob[12];
  assert.deepEqual(assassin, [[0, 0, 3, [16]], [1, 0, 3, [16]]]);
  assert.deepEqual(out.pcAttackMotion.byJob[6][0].slice(2), [5.75, 'all']);
  assert.equal(out.paths.weaponClass[6], '도둑');
  assert.deepEqual([out.paths.weaponSuffix[0], out.paths.weaponSuffix[1]], ['', '_단검']);
  assert.equal(out.paths.weaponTrailSuffix[1], '_단검_검광');
  assert.equal(out.paths.shieldSuffix[1], '가드');
  assert.deepEqual(out.source.files['src/DB/Jobs/WeaponAction.js'], gitBlobSha(miniFiles()['src/DB/Jobs/WeaponAction.js']));
  assert.deepEqual(Object.keys(out.source.files).sort(), Object.keys(PINNED_FILES).sort());
});

test('layerCategory / weaponActSuffix / suffixKey', () => {
  assert.equal(layerCategory('data\\sprite\\인간족\\몸통\\남\\도둑_남.act'), 'body');
  assert.equal(layerCategory('data\\sprite\\인간족\\머리통\\남\\1_남.act'), 'head');
  assert.equal(layerCategory('data\\sprite\\인간족\\도둑\\도둑_남_단검.act'), 'weapon');
  assert.equal(layerCategory('data\\sprite\\방패\\검사\\검사_남_가드.act'), 'shield');
  assert.equal(layerCategory('data\\sprite\\로브\\x\\남\\y_남.act'), 'robe');
  assert.equal(layerCategory('data\\sprite\\악세사리\\남\\남_x.act'), 'accessory');
  assert.equal(layerCategory('data\\sprite\\몬스터\\poring.act'), null);
  assert.deepEqual(weaponActSuffix('data\\sprite\\인간족\\arch_mage\\arch_mage_여_1530_검광.act'), { sex: '여', suffix: '_1530_검광' });
  assert.equal(weaponActSuffix('data\\sprite\\인간족\\도둑\\readme.act'), null);
  assert.equal(suffixKey('_1530_검광'), '_#_검광');
  assert.deepEqual([...LAYER_CATEGORIES], ['body', 'head', 'weapon', 'shield', 'robe', 'accessory']);
});

test('groupedActionEvents: groups identical actions, frameMs = interval×25, bad sound index is an error', () => {
  const quiet = [-1, -1];
  const loud = [-1, 1];
  const act = decodeAct(buildAct({ sounds: ['a.wav', 'b.wav'], intervals: [4, 4, 4, 2], actions: [quiet, loud, loud, [0, -1]] }));
  assert.deepEqual(groupedActionEvents(act), [
    { actions: [1, 2], frameMs: 100, frames: 2, events: [[1, 'b.wav']] },
    { actions: [3], frameMs: 50, frames: 2, events: [[0, 'a.wav']] },
  ]);
  const bad = decodeAct(buildAct({ sounds: ['a.wav'], intervals: [4], actions: [[3]] }));
  assert.throws(() => groupedActionEvents(bad), /超出聲音表/);
});

test('LayerCensus: per-layer tally, attack-motion files, duplicate path is an error, variant conflicts reported', () => {
  const sound = (name) => decodeAct(buildAct({ sounds: [name], intervals: Array(96).fill(4), actions: Array.from({ length: 96 }, (_, index) => (index === 80 ? [-1, 0] : [-1])) }));
  const silent = decodeAct(buildAct({ intervals: [4], actions: [[-1]] }));
  const census = new LayerCensus();
  const body = 'data\\sprite\\인간족\\몸통\\남\\도둑_남.act';
  const dagger = 'data\\sprite\\인간족\\도둑\\도둑_남_단검.act';
  assert.equal(census.add(body, sound('attack_short_sword.wav')), true);
  assert.equal(census.add(dagger, silent), true);
  assert.equal(census.add('data\\sprite\\몬스터\\poring.act', silent), false);
  assert.throws(() => census.add(body, silent), /重複/);
  census.addVariant(body, 'data.grf', sound('attack_sword.wav'));
  const result = census.result({ '_단검': ['WeaponTable:SHORTSWORD'] });
  assert.equal(result.census.body.withSound, 1);
  assert.deepEqual(result.census.body.actsWithAttackFile, { 'ATTACK2:attack_short_sword.wav': 1 });
  assert.deepEqual(result.weaponSuffixCensus['_단검'], { acts: 1, withSound: 0, withAttackSound: 0, files: {}, weaponTable: ['WeaponTable:SHORTSWORD'] });
  assert.equal(result.acts.weapon[dagger], undefined, '沒有聲音的 ACT 不列');
  const sig = result.acts.body[body];
  assert.equal(result.sigs[sig][0].actions[0], 80);
  assert.deepEqual(result.variantConflicts.map(({ path, source, winnerSig }) => ({ path, source, winnerSig })), [{ path: body, source: 'data.grf', winnerSig: sig }]);
  assert.equal(sigIdOf(result.sigs[sig]), sig);
});

test('jobLayerRows: no weapon layer when bare-handed (RBL getWeaponPath id 0 → null), paths follow RBL rules', () => {
  const paths = { weaponClass: { 6: '도둑' }, weaponSuffix: { 0: '', 1: '_단검' }, weaponTrailSuffix: { 1: '_단검_검광' }, shieldSuffix: { 1: '가드' } };
  const known = new Map([
    ['data\\sprite\\인간족\\몸통\\남\\도둑_남.act', 'data\\sprite\\인간족\\몸통\\남\\도둑_남.act'],
    ['data\\sprite\\인간족\\도둑\\도둑_남_단검.act', 'data\\sprite\\인간족\\도둑\\도둑_남_단검.act'],
    ['data\\sprite\\인간족\\도둑\\도둑_남_단검_검광.act', 'data\\sprite\\인간족\\도둑\\도둑_남_단검_검광.act'],
    ['data\\sprite\\방패\\도둑\\도둑_남_가드.act', 'data\\sprite\\방패\\도둑\\도둑_남_가드.act'],
  ]);
  const rows = jobLayerRows({
    bodyRecords: [{ jobId: 6, jobKey: 'thief', sex: 'male', act: 'data\\sprite\\인간족\\몸통\\남\\도둑_남.act' }, { jobId: 6, jobKey: 'thief', sex: 'female', act: 'data\\sprite\\인간족\\몸통\\여\\없음.act' }],
    paths, weaponTypeIds: [0, 1], exists: (path) => known.get(path) ?? null, sigOf: (layer, path) => (path.includes('단검_검광') ? 'sigX' : undefined),
  });
  assert.deepEqual(rows.unresolved, ['data\\sprite\\인간족\\몸통\\여\\없음.act']);
  assert.deepEqual(rows.weapons.map(({ type, act }) => [type, act]), [[0, null], [1, 'data\\sprite\\인간족\\도둑\\도둑_남_단검.act']]);
  assert.deepEqual(rows.trails.map(({ sig }) => sig), ['sigX']);
  assert.deepEqual(rows.shields.map(({ shield, sig }) => [shield, sig]), [[1, null]]);
  assert.equal(rows.bodies[0].sig, null);
});

test('compactJson is lossless and deterministic', () => {
  const value = { a: [1, 2, 3], long: { x: 'x'.repeat(60), y: ['y'.repeat(60), 'z'.repeat(30)] }, gone: undefined };
  const text = compactJson(value);
  assert.deepEqual(JSON.parse(text), JSON.parse(JSON.stringify(value)));
  assert.equal(compactJson(value), text);
  assert.ok(text.split('\n').length > 3 && text.includes('"a": [1,2,3]'));
});

// ── 已提交產生物 ──
const action = json('weapon-action.json');
const layers = json('layer-act-sounds.json');
const bodyAtk = json('body-act-atk.json');

test('weapon-action.json: pinned RBL commit and blob SHAs equal the pins in the generator', () => {
  assert.equal(action.schema, 'weapon-action-1');
  assert.equal(action.source.commit, RBL_COMMIT);
  assert.deepEqual(action.source.files, PINNED_FILES);
  assert.deepEqual(action.attackActions, { ATTACK1: 5, ATTACK2: 10, ATTACK3: 11 }); // EntityAction.js:159-174
});

test('weapon-action.json structure: every job refs a table, values are ATTACK2/3, keys are weapon types', () => {
  const typeIds = new Set(Object.values(action.weaponType));
  const { tables, jobs } = action.weaponAction;
  assert.ok(Object.keys(jobs).length >= 150);
  for (const [job, ref] of Object.entries(jobs)) {
    assert.ok(Object.keys(action.jobNames).includes(job), `job ${job} has a name`);
    for (const one of Array.isArray(ref) ? ref : [ref]) assert.ok(tables[one], `${job} → ${one}`);
    if (Array.isArray(ref)) assert.equal(ref.length, 2, '女／男雙表');
  }
  for (const table of Object.values(tables)) {
    for (const [type, value] of Object.entries(table)) {
      assert.ok(typeIds.has(Number(type)) && Number(type) <= action.weaponType.SWORD_AXE);
      assert.ok(value === 1 || value === 2, '0（ATTACK1）省略不存');
    }
  }
  for (const rows of Object.values(action.pcAttackMotion.byJob)) for (const [sex, dual, motion, types] of rows) {
    assert.ok((sex === 0 || sex === 1) && (dual === 0 || dual === 1) && motion !== action.pcAttackMotion.default);
    assert.ok(types === 'all' || (Array.isArray(types) && types.every((type) => typeIds.has(type))));
  }
  for (const id of Object.keys(action.paths.weaponSuffix)) assert.ok(typeIds.has(Number(id)));
});

test('weapon-action.json pinned values (RBL WeaponAction.js / DBManager.js)', () => {
  const { tables, jobs } = action.weaponAction;
  const T = action.weaponType;
  const thief = tables[jobs[6]];
  assert.equal(thief[T.SHORTSWORD], 1, '盜賊短劍→ATTACK2（動作 10）');
  assert.equal(thief[T.BOW], 2, '盜賊弓→ATTACK3（動作 11）');
  assert.equal(thief[T.NONE], undefined, '空手→ATTACK1（動作 5）');
  const [novice, noviceMale] = jobs[0].map((ref) => tables[ref]);
  assert.equal(novice[T.SHORTSWORD], 2, '初心者女短劍→ATTACK3');
  assert.equal(noviceMale[T.SHORTSWORD], 1, '初心者男短劍→ATTACK2');
  assert.deepEqual(action.attackSlice[15][T.KNUKLE], { frame: 0, length: 5 }); // MONK 拳套／空手
  assert.deepEqual(action.dualWeapon[6], { 0: [T.BOW], 1: [T.BOW] });
  assert.deepEqual(action.pcAttackMotion.byJob[12].find((row) => row[3].includes?.(T.KATAR)).slice(2, 3), [3]); // ASSASSIN 卡達爾 3.0
  assert.equal(action.paths.weaponClass[6], '도둑');
  assert.equal(action.paths.weaponSuffix[T.SHORTSWORD], '_단검');
  assert.equal(action.paths.weaponSuffix[T.NONE], '', '空手＝沒有武器層（getWeaponPath id 0 → null）');
});

test('layer-act-sounds.json structure: sig refs resolve, events fit inside their action, counts agree', () => {
  assert.equal(layers.schema, 'layer-act-sounds-1');
  assert.deepEqual(Object.keys(layers.census), [...LAYER_CATEGORIES]);
  for (const layer of LAYER_CATEGORIES) {
    assert.equal(Object.keys(layers.acts[layer]).length, layers.census[layer].withSound, layer);
    for (const [path, sig] of Object.entries(layers.acts[layer])) {
      assert.equal(layerCategory(path), layer, path);
      assert.ok(layers.sigs[sig], `${path} → ${sig}`);
    }
  }
  for (const [id, groups] of Object.entries(layers.sigs)) {
    assert.equal(sigIdOf(groups), id);
    const seen = new Set();
    for (const group of groups) {
      assert.ok(group.frameMs > 0 && group.frames > 0);
      for (const action of group.actions) { assert.ok(Number.isInteger(action) && action >= 0 && !seen.has(action)); seen.add(action); }
      for (const [frame, file] of group.events) {
        assert.ok(frame >= 0 && frame < group.frames, `${id} frame ${frame}`);
        assert.notEqual(file, 'atk', '玩家圖層 ACT 沒有 atk 佔位（只有怪物／NPC 有）');
        assert.match(file, /\.wav$/i);
      }
    }
  }
  for (const conflict of layers.variantConflicts) assert.notEqual(conflict.sig, conflict.winnerSig);
  assert.ok(layers.census.head.acts === 84 && layers.census.head.withSound === 0);
  assert.equal(layers.census.shield.withSound, 0, '盾 ACT 全部沒有聲音');
});

test('layer-act-sounds.json links the existing appearance jobMap to body/weapon/shield ACT rows', () => {
  const { bodies, weapons, trails, shields, unresolved } = layers.jobLayers;
  assert.deepEqual(unresolved, []);
  assert.equal(layers.source.appearanceBodyRecords, 50);
  assert.equal(bodies.length, 50);
  assert.equal(new Set(bodies.map((row) => `${row.jobId}:${row.sex}`)).size, 50);
  const key = (id) => bodies.find((row) => row.jobId === id).jobKey;
  assert.deepEqual([key(0), key(6), key(4114), key(13)], ['novice', 'thief', 'ninja_cash_mount', 'knight_normal_mount']); // tests/ops/ro-appearance-r4.test.ts 同值
  for (const row of bodies) {
    assert.equal(layerCategory(row.act), 'body');
    assert.equal(row.sig, layers.acts.body[row.act] ?? null);
  }
  for (const row of [...weapons, ...trails, ...shields]) {
    assert.ok(bodies.some((body) => body.jobId === row.jobId && body.sex === (row.sex ? 'male' : 'female')));
    if (row.act) assert.equal(row.sig, layers.acts[layerCategory(row.act)][row.act] ?? null);
  }
  const bareHanded = weapons.filter((row) => row.type === action.weaponType.NONE);
  assert.equal(bareHanded.length, 50);
  assert.ok(bareHanded.every((row) => row.act === null && row.sig === null), '空手時沒有武器層');
});

test('pinned: thief male body ACT — short sword swing is ATTACK2 frame 4 (attack_short_sword.wav), bow is ATTACK3 frame 3, bare ATTACK1 is silent', () => {
  const body = layers.jobLayers.bodies.find((row) => row.jobId === 6 && row.sex === 'male');
  assert.equal(body.act, 'data\\sprite\\인간족\\몸통\\남\\도둑_남.act');
  const groups = layers.sigs[body.sig];
  const eventsOf = (motion) => groups.filter((group) => group.actions.some((action) => Math.floor(action / 8) === motion));
  const pick = (motion) => eventsOf(motion).map((group) => ({ actions: group.actions, frameMs: group.frameMs, events: group.events }));
  assert.deepEqual(pick(10), [{ actions: [80, 81, 82, 83, 84, 85, 86, 87], frameMs: 100, events: [[4, 'attack_short_sword.wav']] }]);
  assert.deepEqual(pick(11), [{ actions: [88, 89, 90, 91, 92, 93, 94, 95], frameMs: 100, events: [[3, 'attack_bow.wav']] }]);
  assert.deepEqual(pick(5), [], 'ATTACK1 無聲');
  // 盜賊男短劍普攻＝WeaponAction 短劍→ATTACK2＝動作 10；武器層（도둑_남_단검.act）存在但沒有聲音事件，聲音只來自身體層。
  const dagger = layers.jobLayers.weapons.find((row) => row.jobId === 6 && row.sex === 1 && row.type === action.weaponType.SHORTSWORD);
  assert.equal(dagger.act, 'data\\sprite\\인간족\\도둑\\도둑_남_단검.act');
  assert.equal(dagger.sig, null);
  const motionOfSwing = action.attackActions[['ATTACK1', 'ATTACK2', 'ATTACK3'][action.weaponAction.tables[action.weaponAction.jobs[6]][action.weaponType.SHORTSWORD] ?? 0]];
  assert.equal(motionOfSwing, 10);
});

test('census answers: dagger / two-hand sword / katar weapon ACTs carry no sound; weapon-ACT sounds exist only for numbered 3rd-class views', () => {
  const census = layers.weaponSuffixCensus;
  for (const suffix of ['_단검', '_양손검', '_카타르_카타르', '_검', '_창', '_도끼', '_클럽', '_롯드', '_활', '_책', '_너클']) {
    assert.ok(census[suffix].acts > 0 && census[suffix].withSound === 0, suffix);
  }
  const named = Object.entries(census).filter(([key, entry]) => entry.withSound && key !== '_#' && key !== '_#_검광');
  assert.deepEqual(named.map(([key]) => key), ['_캔디케인롯드']);
  const withSound = Object.values(census).reduce((sum, entry) => sum + entry.withSound, 0);
  assert.equal(withSound, layers.census.weapon.withSound);
  const files = Object.keys(layers.census.weapon.actsWithFile).sort();
  assert.deepEqual(files, ['attack_axe.wav', 'attack_mace.wav', 'attack_rod.wav', 'attack_short_sword.wav', 'attack_sword.wav', 'attack_twohand_sword.wav']);
  // 披風：聲音是身體聲音的複本（6214 個 ACT）；頭飾 ACT 只有 4 個有聲音。
  assert.equal(layers.census.robe.withSound, 6214);
  assert.equal(layers.census.accessory.withSound, 4);
});

test('cross-check with r1 body-act-atk.json: ATTACK1/2/3 events agree for every body ACT that has one source', () => {
  const byPath = new Map();
  for (const [key, entry] of Object.entries(bodyAtk.bodies)) {
    const path = key.slice(0, key.lastIndexOf('@'));
    byPath.set(path, byPath.has(path) ? null : entry);
  }
  let compared = 0;
  for (const [path, entry] of byPath) {
    if (!entry) continue;
    const sig = layers.acts.body[path];
    const groups = sig ? layers.sigs[sig] : [];
    for (const [name, motion] of [['attack1', 5], ['attack2', 10], ['attack3', 11]]) {
      const group = groups.find((one) => one.actions.includes(motion * 8));
      const expected = entry[name]?.events.map((event) => [event.frame, event.file]) ?? [];
      assert.deepEqual(group?.events ?? [], expected, `${path} ${name}`);
      compared += 1;
    }
  }
  assert.ok(compared > 1000);
});
