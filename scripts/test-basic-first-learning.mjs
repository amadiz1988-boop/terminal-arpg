import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import vm from 'node:vm';

const appPath = 'ops/ro-stack/dashboard/app.js';
const app = readFileSync(new URL('../' + appPath, import.meta.url), 'utf8');
const renderer = app.slice(app.indexOf('function fillSkillDetail('), app.indexOf('async function loadSkillTrees('));
const owner = app.slice(app.indexOf('function agentOwnsCharacter('), app.indexOf('// Player-facing automation status.'));
const basic = { id: 1, handle: 'NV_BASIC', name: '基本技能', maxLevel: 9, requires: [], targetType: 'Passive' };

// In-memory DOM contract only; no browser, server, credential or disk fixture.
class Element {
  constructor(tag) {
    this.tag = tag; this.children = []; this.dataset = {}; this.events = {};
    this.attributes = {}; this.classList = { add() {}, remove() {} };
  }
  append(...children) { this.children.push(...children); }
  replaceChildren(...children) { this.children = children; this.replacements = (this.replacements ?? 0) + 1; }
  addEventListener(name, fn) { this.events[name] = fn; }
  setAttribute(name, value) { this.attributes[name] = value; }
  showModal() { this.open = true; }
  close() { this.open = false; }
  focus() {}
}
function descendants(node) { return [node, ...node.children.flatMap(descendants)]; }
function fixture({ skill = basic, serverAgent = true, available = true } = {}) {
  const list = new Element('div');
  const context = vm.createContext({
    controllerState: { available, controller: serverAgent ? 'SERVER_AGENT' : 'OPENKORE' },
    skillTreeData: { jobs: { '0': { skills: [skill] } } }, skillTreeLayouts: {},
    skillUiAssets: { emptySlot: { dataUrl: 'fixture' } },
    skillLayoutSections: () => [], skillResourceState: () => ({ text: '', ready: true }),
    window: {}, document: { createElement: tag => new Element(tag) },
    $: selector => selector === '#skillList' ? list : descendants(list).find(e => '#' + e.id === selector),
    lastSkillTreeSignature: '', skillControlsOpen: false, openSkillDescriptions: new Set(), roAssetDebug: false,
  });
  vm.runInContext(owner + '\n' + renderer, context);
  const draw = derived => context.renderSkillTree({ classId: 0 }, derived);
  const controls = () => {
    const all = descendants(list);
    const legacy = all.find(e => e.tag === 'button' && e.dataset.skillId === skill.id && !e.className);
    const tile = all.find(e => e.className === 'skill-tree-add');
    all.find(e => e.className === 'skill-tree-icon-button').events.click();
    return [legacy, tile, all.find(e => e.id === 'skillDetailAdd')];
  };
  return { context, list, draw, controls };
}
const empty = { skillPoint: 9, basicSkillLevel: 0, basicSkillUpgradable: 0, skills: [] };
const row = (level, upgradable) => ({ ...empty, basicSkillLevel: level, skills: [{ ...basic, level, upgradable }] });
const cases = [
  ['absent Basic row is requestable', {}, empty, false],
  ['present zero-level explicit denial remains disabled', {}, row(0, 0), true],
  ['present unknown hint retains old denial', {}, row(0, undefined), true],
  ['present approval remains requestable', {}, row(1, 1), false],
  ['zero points disables', {}, { ...empty, skillPoint: 0 }, true],
  ['cap reached disables', {}, row(9, 1), true],
  ['missing id disables', { skill: { ...basic, id: 0 } }, empty, true],
  ['wrong Basic id cannot use absent hint exception', { skill: { ...basic, id: 2 } }, empty, true],
  ['zero configured cap disables', { skill: { ...basic, maxLevel: 0 } }, empty, true],
  ['unrelated absent skill remains disabled', { skill: { ...basic, id: 2, handle: 'SM_SWORD' } }, empty, true],
  ['legacy missing Basic remains disabled', { serverAgent: false }, empty, true],
  ['legacy approved Basic is unchanged', { serverAgent: false }, row(1, 1), false],
  ['other learned skill approval is unchanged', { skill: { ...basic, id: 2, handle: 'SM_SWORD' } },
    { ...empty, skills: [{ id: 2, handle: 'SM_SWORD', level: 1, upgradable: 1 }] }, false],
  ['unavailable controller does not enable exception', { available: false }, empty, true],
  ['missing row above level zero retains denial', {}, { ...empty, basicSkillLevel: 1 }, true],
];
for (const [name, options, state, disabled] of cases) test(name + ' in controls/tile/detail', () => {
  const f = fixture(options), before = JSON.stringify(state);
  f.draw(state);
  assert.deepEqual(f.controls().map(e => e.disabled), [disabled, disabled, disabled]);
  assert.equal(JSON.stringify(state), before, 'render never fabricates a learned row or upgrade approval');
});

test('signature refreshes on authority and absent-to-explicit-denial without point/level change', () => {
  const f = fixture({ serverAgent: false });
  f.draw(empty); assert.equal(f.controls()[1].disabled, true);
  f.context.controllerState.controller = 'SERVER_AGENT';
  f.draw(empty); assert.equal(f.list.replacements, 2); assert.equal(f.controls()[1].disabled, false);
  f.draw(row(0, 0)); assert.equal(f.list.replacements, 3); assert.equal(f.controls()[1].disabled, true);
  f.draw(row(0, 0)); assert.equal(f.list.replacements, 3, 'unchanged projection does not rebuild');
});

test('confirmed first level and point readback refresh both renderers and detail', () => {
  const f = fixture(); f.draw(empty); f.controls();
  const oldDialog = descendants(f.list).find(e => e.id === 'skillDetailDialog');
  f.draw({ ...row(1, 1), skillPoint: 8 });
  assert.equal(oldDialog.open, false);
  assert.equal(f.list.replacements, 2);
  assert.deepEqual(f.controls().map(e => e.disabled), [false, false, false]);
  assert.equal(descendants(f.list).find(e => e.id === 'basicSkillLevel').textContent, 'Lv.1');
  assert.equal(descendants(f.list).find(e => e.className === 'skill-tree-level').textContent, '1');
  f.draw({ ...row(1, 1), skillPoint: 0 });
  assert.deepEqual(f.controls().map(e => e.disabled), [true, true, true]);
});

test('existing explicit request, server confirmation and rollback handler is unchanged after EOL normalization', () => {
  const parent = execFileSync('git', ['show', '635f1385bb1ce728222523aeb099a0e028d6e0ba:' + appPath], {
    cwd: new URL('..', import.meta.url), encoding: 'utf8', maxBuffer: 2 * 1024 * 1024,
  });
  const handler = source => source.slice(source.indexOf("$('#skillList').onclick ="), source.indexOf("$('#skillList').onchange ="));
  assert.ok(handler(app).includes("api('/api/skill-point'"));
  assert.ok(handler(app).includes('waitForLive('));
  assert.equal(handler(app).replaceAll('\r\n', '\n'), handler(parent).replaceAll('\r\n', '\n'));
});
