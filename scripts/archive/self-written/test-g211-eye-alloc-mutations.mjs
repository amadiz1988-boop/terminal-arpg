// Memory-only mutations of the allocation gate (G8L-211 B0), through Node's real module loader. Never writes a mutated file.
// Two tables: PLAN 5.5 (product edits, each aimed at the case that must fail) and one generated mutant per decision, comparison,
// logical operator, negation, arithmetic operator, regex and statement of the meter and the scanner themselves.
// A mutant counts as KILLED only when the selected cases fail (exit 1, no SyntaxError/ReferenceError, the mutation really applied).
// A survivor is only ever excused by an entry of EQUIVALENT carrying its counter-example attempts (M70); reading code is not evidence.
import assert from 'node:assert/strict';
import test from 'node:test';
import { execFile, spawn } from 'node:child_process';
import { freemem } from 'node:os';
import { watchMemory } from './lib/odin-fx-hook-mutants.mjs';
import { appendFileSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

const root = fileURLToPath(new URL('../', import.meta.url));
const dash = '/ops/ro-stack/dashboard/';
const eye = dash + 'odin-eye.js', engine = dash + 'archive/self-written/odin-fx-engine.mjs', app = dash + 'app.js', damageView = dash + 'damage-fx-view.mjs';
const text = dash + 'odin-eye-text.js', scene = dash + 'archive/self-written/odin-combat-scene.mjs', damage = dash + 'odin-eye-damage.js', damageGl = dash + 'damage-fx-gl.mjs';
const METER = '/scripts/lib/odin-eye-alloc-meter.mjs', LINT = '/scripts/lib/odin-eye-alloc-lint.mjs', RATCHET = '/scripts/lib/odin-eye-alloc-ratchet.mjs';
const JOBS = Math.max(1, Math.min(2, Number(process.env.ODIN_ALLOC_MUTANT_JOBS ?? 2))), LIMIT_MS = Number(process.env.ODIN_ALLOC_MUTANT_TIMEOUT_MS ?? 90000);

const S = { B3: '^scene sampled into one answer', A: '^eye alloc idle open steady frame$', B: '^eye alloc at caps$', C: '^engine frame at the instance cap$', Ccue: '^engine cue frame$', D: '^beam text capture is bounded$',
  E: '^damage view frame with 36 numbers$', F: '^eye and scene identity per frame$', G: '^projection per call$', H: '^cue frame bound$', I: '^closed eye does no frame work$',
  B5D: '^B5 dedupe', B5S: '^B5 sound validity', B5X: '^engine frame lookups go to projectInto', LOG: '^damage view LOG frame with 36 numbers$', B2: '^lint contract B2', J: '^meter self-test', K: '^lint self-test', L: '^lint contract', M: '^increase ledger: (?!the write flow)' }; // the write flow cases spawn their own children, which a load hook does not reach

// PLAN 5.5 on main. The plan was written for the fixed code; where main already has the allocation, the mutant ADDS one more of the same kind.
// via: 'both' mutates the module the cases import AND the text the scanner reads through fs.
const PLAN = [
  { name: 'b6-glyph-array-copy', file: damageView, via: 'read', tests: ['^B6:'], edits: [['count = sprite ? 1 : text.length', 'count = sprite ? 1 : [...text].length']] },
  { name: 'b6-facts-entry-pairs', file: dash + 'player-combat-event.mjs', via: 'read', tests: ['^B6:'], edits: [['return {s:f.s,t:f.t,sk:f.sk,tk:f.tk,sc:f.sc,tc:f.tc,amo:f.amo,dmo:f.dmo,\n    dmg:f.dmg,dmg2:f.dmg2,div:f.div,ty:f.ty,skl:f.skl,lv:f.lv};', 'return Object.fromEntries(["s","t","sk","tk","sc","tc","amo","dmo","dmg","dmg2","div","ty","skl","lv"].map(k => [k, f[k]]));']] },
  { name: 'b6-queue-cue-copy', file: dash + 'combat-timeline.mjs', via: 'read', tests: ['^B6:'], edits: [['pending.push(cue);', 'pending.push({ ...cue });']] },
  { name: 'theme-allocs-again', file: eye, via: 'both', tests: [S.A, S.L], edits: [["}).join(',');", "}).map((x) => x).join(',');"]] },
  { name: 'beam-literal-again', file: eye, via: 'both', tests: [S.L], edits: [['for (const [k, al] of [[3.4, 0.05], [1.9, 0.08], [0.8, 0.13]]) {', 'void [[3.4, 0.05], [1.9, 0.08], [0.8, 0.13]];\n          for (const [k, al] of [[3.4, 0.05], [1.9, 0.08], [0.8, 0.13]]) {']] },
  { name: 'beam-gradient-per-frame', file: eye, via: 'both', tests: [S.A, S.B], edits: [['const bg = ctx.createRadialGradient(', 'ctx.createLinearGradient(0, 0, 0, 1);\n          const bg = ctx.createRadialGradient(']] },
  { name: 'rune-template-again', file: eye, via: 'both', tests: [S.B, S.L], edits: [['ctx.font = `bold ${r.size}px ${RF}`;', 'ctx.font = `bold ${String(r.size)}px ${RF}`;']] },
  { name: 'identity-stringify-again', file: eye, via: 'both', tests: [S.A, S.F], edits: [['const key = JSON.stringify([identity?.charId, identity?.session, identity?.heroId]);', 'const key = JSON.stringify([identity?.charId, identity?.session, identity?.heroId]); void JSON.stringify(key);']] },
  { name: 'identity-fresh-object', file: app, via: 'read', tests: [S.F], edits: [['combatIdentity: () => ({ charId: lastState?.character?.charId, heroId: gameEntryBootstrap?.character?.accountId, session: globalThis.stateWriter?.token() })', 'combatIdentity: () => ({ charId: lastState?.character?.charId, heroId: gameEntryBootstrap?.character?.accountId, session: String(globalThis.stateWriter?.token()) })']] },
  { name: 'mask-template-per-frame', file: eye, via: 'both', tests: [S.L], edits: [["const base = st.tex?.maskUrl ?", "void `url(${st.tex?.maskUrl})`; const base = st.tex?.maskUrl ?"]] },
  { name: 'filter-in-frame', file: eye, via: 'both', tests: [S.A, S.L], edits: [['      st.taken.length = kept;\n      grab(t);', '      st.taken.length = kept;\n      st.taken = st.taken.filter((span) => log.contains(span));\n      grab(t);']] },
  // B4 (PLAN T6/D5): the capture pass is throttled, reads the row rects only on events, takes 16 spans at most; dust lives in a pool of 256.
  { name: 'grab-every-frame', file: text, via: 'both', tests: [S.D], edits: [['if (t - passAt < EVERY_MS) return; startPass', 'startPass']] },
  { name: 'grab-reads-rows-in-frame', file: text, via: 'both', tests: [S.D], edits: [['      passAt = t;\n', '      passAt = t; measureRows();\n']] },
  { name: 'scroll-no-remeasure', file: eye, via: 'both', tests: ['^log scroll re-measures'], edits: [['function onScroll() { if (st.opened) rowsMoved(); }', 'function onScroll() { }']] },
  { name: 'taken-cap-removed', file: text, via: 'both', tests: [S.D], edits: [['MAX_TAKEN = 16', 'MAX_TAKEN = 64']] },
  { name: 'dust-unbounded', file: eye, via: 'both', tests: [S.D], edits: [['const DUST_MAX = 256;', 'const DUST_MAX = 4096;']] },
  // Q3: with the eye open a number is a GL quad (damage-fx-gl.mjs render); the four rows below are the same four leaks in that frame loop.
  // They edited the DOM number path of damage-fx-view.mjs, which an open eye's frame no longer runs (its render returns before it).
  { name: 'number-fresh-pose', file: damageGl, via: 'both', tests: [S.E, S.L], edits: [['      item.shown = place(item.number, item.x, item.y, scale, opacity);', '      item.shown = place(item.number, item.x, item.y, scale, opacity); void Object.assign({}, item);']] },
  { name: 'number-slice-in-render', file: damageGl, via: 'both', tests: [S.E, S.L], edits: [['    const count = list.length;\n    let kept = 0;', '    const count = list.length; void list.slice();\n    let kept = 0;']] },
  { name: 'number-rebuilt-per-frame', file: damageGl, via: 'both', tests: [S.E], edits: [['      const anchor = visible && item.number ? follow(item.effect.entity, item.hold) : null;', '      item.number = null; build(item);\n      const anchor = visible && item.number ? follow(item.effect.entity, item.hold) : null;']] },
  { name: 'number-drawn-twice-per-frame', file: damageGl, via: 'both', tests: [S.E], edits: [['      item.shown = place(item.number, item.x, item.y, scale, opacity);', '      place(item.number, item.x, item.y, scale, opacity);\n      item.shown = place(item.number, item.x, item.y, scale, opacity);']] },
  { name: 'project-closure', file: damage, via: 'both', tests: [S.L], edits: [['const live = safe(source.live);\n      if (!live) return null;', 'const live = safe(source.live); void safe(() => 0);\n      if (!live) return null;']] },
  { name: 'project-holds-every-frame', file: damage, via: 'both', tests: [S.G], edits: [['if (hold && !hold.sight && damageHolds.has(hold)) {', 'if (false) {']] },
  // B2 (PLAN 5.5 number-* / project-* / R8) on the LOG number view, which the Q3 rows above no longer reach (the eye-open frame never runs it).
  { name: 'log-number-slice-in-render', file: damageView, via: 'both', tests: [S.LOG, S.B2, S.L], edits: [['    const prefs = settings();\n    // Every pose is the number', '    const prefs = settings(); void active.slice();\n    // Every pose is the number']] },
  { name: 'log-number-fresh-pose', file: damageView, via: 'both', tests: [S.B2, S.L], edits: [['      damageFxInto(item.frame, item.effect, t - item.t);', '      damageFxInto(item.frame, item.effect, t - item.t); void [item.frame];']] },
  { name: 'log-number-string-opacity', file: damageView, via: 'both', tests: [S.LOG], edits: [['style.opacity = pose.opacity;', 'style.opacity = String(pose.opacity);']] },
  { name: 'log-number-dataset-per-frame', file: damageView, via: 'both', tests: [S.LOG], edits: [['style.opacity = pose.opacity; wrote = true; }', 'style.opacity = pose.opacity; item.node.dataset.damageScale = pose.scale; wrote = true; }']] },
  { name: 'log-write-unchanged', file: damageView, via: 'both', tests: [S.LOG], edits: [['      if (pose.left !== item.left || pose.top !== item.top || pose.scale !== item.scale) {', '      if (true) {']] },
  { name: 'log-takerecords-every-frame', file: damageView, via: 'both', tests: [S.LOG], edits: [['    if (wrote) containers.forEach(dropOwnWrites);', '    containers.forEach(dropOwnWrites);']] },
  { name: 'log-raf-closure', file: damageView, via: 'both', tests: [S.B2, S.L], edits: [['    requestFrame(tick);', '    requestFrame(() => tick());']] },
  { name: 'layers-fresh-object', file: app, via: 'read', tests: [S.L], edits: [['damageLayerFlags.log = !eye; damageLayerFlags.eye = eye; return damageLayerFlags;', 'return { log: !eye, eye };']] },
  { name: 'scene-fresh-object', file: scene, via: 'both', tests: [S.B3, S.L], edits: [['o.alpha=1-(t-h.t)/ODIN_STAGE.numberLife;', 'o.alpha=1-(t-h.t)/ODIN_STAGE.numberLife;void {...o};']] },
  // B3 (PLAN T8-T10): the scene, the hero's args and layers, the ground's view.
  { name: 'scene-into-filter', file: scene, via: 'both', tests: [S.B3, S.L], edits: [['const hits=state.hits,list=out.hits;let n=0;', 'const hits=state.hits.filter(h => h),list=out.hits;let n=0;']] },
  { name: 'scene-into-stand-fresh', file: scene, via: 'both', tests: [S.B3], edits: [['function standInto(stand,m) { stand.t=m?.until ?? 0; return stand; }', 'function standInto(stand,m) { return {action:\'stand\',t:m?.until ?? 0}; }']] },
  { name: 'hero-args-fresh', file: dash + 'archive/self-written/odin-combat-view.mjs', via: 'both', tests: [S.B3], edits: [['drawHero?.(ctx,t,heroArgs);', 'drawHero?.(ctx,t,{...heroArgs});']] },
  { name: 'atlas-record-per-frame', file: dash + 'archive/self-written/odin-combat-view.mjs', via: 'both', tests: [S.B3], edits: [['let record=images.get(file);', 'let record=null;']] },
  { name: 'hero-layer-closure', file: eye, via: 'both', tests: [S.L], edits: [['for (let i = 0; i < HERO_NAMES.length; i++) {', 'for (let i = 0; i < HERO_NAMES.length; i++) { void safe(() => 0);']] },
  { name: 'hero-layer-pairs', file: eye, via: 'both', tests: [S.L], edits: [['const name = HERO_NAMES[i], key = HERO_KEYS[i];', 'const [name, key] = [HERO_NAMES[i], HERO_KEYS[i]];']] },
  { name: 'ground-view-fresh', file: eye, via: 'both', tests: [S.L], edits: [['return ground.draw(ctx, groundView); }', 'return ground.draw(ctx, { ...groundView }); }']] },
  { name: 'anchor-fresh-per-layer', file: app, via: 'read', tests: [S.L], edits: [['  else { out.x = 0; out.y = 0; }\n  return out;\n}\n\nfunction paintShowcaseLayer', '  else { out.x = 0; out.y = 0; }\n  void { ...out };\n  return out;\n}\n\nfunction paintShowcaseLayer']] },
  { name: 'engine-anchor-per-instance', file: engine, via: 'both', tests: [S.C, S.Ccue], edits: [['if (held && heldToken && held.map === heldToken.map) {', 'if (false) {']] },
  { name: 'engine-update-filter', file: engine, via: 'both', tests: [S.C, S.L], edits: [['      let kept = 0;\n      const gen = generation, listed = active.length;', '      let kept = 0; void active.filter((i) => i);\n      const gen = generation, listed = active.length;']] },
  { name: 'engine-boxed-helper', file: engine, via: 'both', tests: [S.L], edits: [['      mixInto(w, 0, s.posx, d.posxSmooth);', '      void num(0); mixInto(w, 0, s.posx, d.posxSmooth);']] },
  { name: 'engine-playeffect-closure-per-instance', file: engine, via: 'both', tests: [S.H], edits: [['playEffect(name, when, validity(), cellOf);', 'playEffect(name, when, validity(), cellOf); playEffect(name, when, () => true, cellOf);']] },
  // B5 (PLAN X1/X2/X4): the dedupe key is numbers, the sound's validity one function per era, the frame lookup the engine's own anchor.
  { name: 'dedupe-ignores-segment', file: engine, via: 'both', tests: [S.B5D], edits: [['remember(hits, cue.eventId, 3, cue.segment, cue.hand, start)', 'remember(hits, cue.eventId, 3, 0, cue.hand, start)']] },
  { name: 'dedupe-ignores-hand', file: engine, via: 'both', tests: [S.B5D], edits: [['remember(hits, cue.eventId, 3, cue.segment, cue.hand, start)', 'remember(hits, cue.eventId, 3, cue.segment, 0, start)']] },
  { name: 'dedupe-ignores-start', file: engine, via: 'both', tests: [S.B5D], edits: [['remember(hits, cue.eventId, 3, cue.segment, cue.hand, start)', 'remember(hits, cue.eventId, 3, cue.segment, cue.hand, 0)']] },
  { name: 'sound-validity-closure-per-sound', file: engine, via: 'both', tests: [S.B5S], edits: [['if (validEra !== closes) {', 'if (true) {']] },
  { name: 'sound-validity-never-renewed', file: engine, via: 'both', tests: [S.B5S], edits: [['if (validEra !== closes) {', 'if (validEra === -1) {']] },
  { name: 'engine-frame-lookup-ignores-projectinto', file: engine, via: 'both', tests: [S.B5X], edits: [['return projectInto(out, instance.entity, offset, instance.attached ? undefined : instance.held);', 'return project(instance.entity, offset, instance.attached ? undefined : instance.held, true);']] },
  { name: 'anchor-spot-fresh-per-frame', file: engine, via: 'both', tests: [S.B5X], edits: [['let anchor = anchorSpots[anchorCount] ??= { x: 0, y: 0, held: undefined };', 'let anchor = anchorSpots[anchorCount] = { x: 0, y: 0, held: undefined };']] },
  { name: 'missing-by-effect-string-key', file: engine, via: 'both', tests: [S.Ccue], edits: [['missingByEffect.get(Number(effectId))', 'missingByEffect.get(String(effectId))']] },
  { name: 'meter-disabled', file: METER, via: 'load', tests: [S.J, S.A], edits: [['depth++;\n    try { return fn(); }', 'try { return fn(); }']] },
];

// ---------- generated mutants of the meter and the scanner ----------
const OPPOSITE = new Map([['===', '!=='], ['!==', '==='], ['==', '!='], ['!=', '=='], ['<', '<='], ['<=', '<'], ['>', '>='], ['>=', '>'], ['&&', '||'], ['||', '&&'], ['??', '&&'], ['+', '-'], ['-', '+'], ['++', '--'], ['--', '++']]);
export function generate(file) {
  const text = readFileSync(root + file, 'utf8'), source = ts.createSourceFile(file, text, ts.ScriptTarget.ES2022, true);
  const out = [], seen = new Map();
  const add = (kind, node, to, start = node.getStart(source), end = node.getEnd()) => {
    const line = source.getLineAndCharacterOfPosition(start).line + 1, id = `${file.split('/').pop()}:${line}:${kind}`;
    const n = (seen.get(id) ?? 0) + 1;
    seen.set(id, n);
    out.push({ name: n > 1 ? `${id}#${n}` : id, file, start, end, from: text.slice(start, end), to, edits: [[start, end, text.slice(start, end), to]] });
  };
  const visit = node => {
    const body = n => text.slice(n.getStart(source), n.getEnd());
    if (ts.isIfStatement(node)) add('if-negated', node.expression, `!(${body(node.expression)})`);
    if (ts.isConditionalExpression(node)) add('ternary-negated', node.condition, `!(${body(node.condition)})`);
    if (ts.isBinaryExpression(node) && OPPOSITE.has(node.operatorToken.getText(source))) add('op-' + node.operatorToken.getText(source), node.operatorToken, OPPOSITE.get(node.operatorToken.getText(source)));
    if ((ts.isPrefixUnaryExpression(node) || ts.isPostfixUnaryExpression(node)) && OPPOSITE.has(ts.tokenToString(node.operator))) {
      const token = ts.tokenToString(node.operator), at = ts.isPrefixUnaryExpression(node) ? node.getStart(source) : node.operand.getEnd();
      add('op-' + token, node, OPPOSITE.get(token) ?? '', at, at + 2);
    }
    if (ts.isPrefixUnaryExpression(node) && node.operator === ts.SyntaxKind.ExclamationToken) add('not-removed', node, body(node.operand));
    if (ts.isRegularExpressionLiteral(node)) add('regex-never', node, '/(?!)/');
    if (ts.isExpressionStatement(node)) add('statement-deleted', node, ';');
    if (ts.isReturnStatement(node) && node.expression) add('return-deleted', node, 'return;');
    if (ts.isThrowStatement(node)) add('throw-deleted', node, ';');
    ts.forEachChild(node, visit);
  };
  visit(source);
  return out;
}

// ---------- the runner ----------
function hookOf(mutation) {
  return `
    import { registerHooks, syncBuiltinESMExports } from 'node:module';
    import fs from 'node:fs';
    const mutation = ${JSON.stringify(mutation)};
    const mutate = source => {
      for (const [from, to, found, replacement] of mutation.edits.map(edit => edit.length === 4 ? edit : [edit[0], edit[1]])) {
        if (found !== undefined) {
          if (source.slice(from, to) !== found) throw new Error('MUTANT_ANCHOR_DRIFT ' + mutation.name);
          source = source.slice(0, from) + replacement + source.slice(to);
        } else {
          if (source.split(from).length !== 2) throw new Error('MUTANT_ANCHOR_DRIFT ' + mutation.name);
          source = source.replace(from, () => to);
        }
      }
      console.log('MUTANT_APPLIED ' + mutation.name);
      return source;
    };
    const via = mutation.via ?? 'load';
    if (via === 'read' || via === 'both') {
      const read = fs.readFileSync;
      fs.readFileSync = function (file, ...rest) {
        const out = read.call(this, file, ...rest);
        const name = (file instanceof URL ? file.pathname : String(file)).split(String.fromCharCode(92)).join('/');
        return typeof out === 'string' && name.toLowerCase().endsWith(mutation.file) ? mutate(out) : out;
      };
      syncBuiltinESMExports();
    }
    if (via === 'load' || via === 'both') registerHooks({ load(url, context, nextLoad) {
      const result = nextLoad(url, context);
      if (!new URL(url).pathname.endsWith(mutation.file)) return result;
      const source = typeof result.source === 'string' ? result.source : Buffer.from(result.source).toString('utf8');
      return { ...result, source: mutate(source) };
    }});
  `;
}
function run(patterns, mutation, label) {
  assert.ok(freemem() >= 4 * 2 ** 30, 'LOW_MEMORY: a batch needs 4 GiB available');
  const memoryHook = `setInterval(() => { if (process.memoryUsage().rss > 2 * 2 ** 30) { process.stderr.write('MEMHOG\\n'); process.exit(97); } }, 500).unref();`;
  const args = ['--test', '--test-reporter=spec', '--import', 'data:text/javascript,' + encodeURIComponent(memoryHook)];
  for (const pattern of patterns) args.push('--test-name-pattern', pattern);
  if (mutation) args.push('--import', 'data:text/javascript,' + encodeURIComponent(hookOf(mutation)));
  args.push('scripts/test-g211-eye-alloc.mjs');
  const env = { ...process.env, NODE_OPTIONS: '--max-old-space-size=1024' };
  delete env.NODE_TEST_CONTEXT; // a nested --test must not inherit its parent's worker marker
  for (const name of ['ODIN_ALLOC_WRITE', 'ODIN_ALLOC_INIT', 'ODIN_ALLOC_TARGET', 'ODIN_ALLOC_INCREASE_REASON', 'ODIN_ALLOC_BASELINE', 'ODIN_ALLOC_DATE']) delete env[name];
  return new Promise(resolve => {
    const child = spawn(process.execPath, args, { cwd: root, env, windowsHide: true });
    let output = '', timedOut = false, invalid = '', stopping = false;
    const stop = () => {
      if (stopping) return;
      stopping = true;
      // Only the PID just spawned above and its children; no process-name or command-line discovery.
      if (process.platform === 'win32') execFile('taskkill', ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true }, () => {});
      else child.kill('SIGKILL');
    };
    const watch = watchMemory(child, reason => { invalid = reason; stop(); });
    const timer = setTimeout(() => { timedOut = true; stop(); }, LIMIT_MS);
    const collect = chunk => { if (output.length < 4 * 2 ** 20) output += chunk; };
    child.stdout.on('data', collect); child.stderr.on('data', collect);
    child.on('error', error => { invalid = 'SPAWN_ERROR'; output += String(error); });
    child.on('close', (status, signal) => { clearTimeout(timer); watch.stop(); resolve({ label, status, signal, timedOut, invalid, output }); });
  });
}
const FATAL = /SyntaxError|ReferenceError|MUTANT_ANCHOR_DRIFT/;
function judge(mutation, result) {
  if (result.timedOut) return 'TIMEOUT';
  if (result.invalid || result.signal || result.status === 97 || /MEMHOG|out of memory|testTimeoutFailure|cancelledByParent/.test(result.output)) return 'INVALID';
  const applied = result.output.includes('MUTANT_APPLIED ' + mutation.name);
  const failed = [...result.output.matchAll(/^\s*✖ (.+?) \(/gm)].map(m => m[1]);
  if (!applied || FATAL.test(result.output) || result.status !== 1) return 'NOT_KILLED';
  const loadCrash = failed.some(name => name.endsWith('test-g211-eye-alloc.mjs')); // the file itself failed to load: every case is red
  const wanted = loadCrash || mutation.tests.some(pattern => failed.some(name => new RegExp(pattern).test(name)));
  return wanted ? (/AssertionError/.test(result.output) ? 'KILLED' : 'KILLED_CRASH') : 'NOT_KILLED';
}
async function pool(items, worker) {
  const results = Array.from({ length: items.length });
  let next = 0;
  await Promise.all(Array.from({ length: Math.max(1, JOBS) }, async () => {
    while (next < items.length) { const at = next++; results[at] = await worker(items[at]); }
  }));
  return results;
}
async function matrix(label, mutations, patternsOf) {
  const controls = new Map();
  for (const mutation of mutations) {
    const key = patternsOf(mutation).join('|');
    if (!controls.has(key)) controls.set(key, patternsOf(mutation));
  }
  const settled = new Map(await pool([...controls], async ([key, patterns]) => [key, await run(patterns, null, 'control')]));
  const rows = await pool(mutations, async mutation => {
    const result = await run(patternsOf(mutation), mutation, mutation.name);
    const verdict = judge(mutation, result);
    const line = verdict + " " + label + " " + mutation.name;
    console.log(line);
    if (process.env.ODIN_ALLOC_MUTANT_LOG) appendFileSync(process.env.ODIN_ALLOC_MUTANT_LOG, line + '\n' + (verdict.startsWith('KILLED') ? '' : result.output + '\n'));
    return { mutation, result, verdict };
  });
  return { controls: settled, rows };
}

// Mutants judged equivalent. Each needs the counter-example attempts that were run through the public entries (log under ODIN_ALLOC_EQUIVALENT_LOG).
const EQUIVALENT = new Map();

void test('alloc gate: PLAN 5.5 product mutants die from their intended case', { timeout: 1800000 }, async () => {
  const { controls, rows } = await matrix('plan', PLAN, mutation => mutation.tests);
  for (const [key, control] of controls) assert.ok(control.status === 0 && !control.timedOut, `the unmutated cases must pass: ${key}\n${control.output}`);
  const bad = rows.filter(row => !row.verdict.startsWith('KILLED')).map(row => `${row.verdict} ${row.mutation.name}`);
  assert.deepEqual(bad, [], 'every PLAN mutant is killed');
  assert.equal(rows.length, 52);
});

for (const [label, file, tests] of [['meter', METER, [S.J, S.A, S.Ccue]], ['lint', LINT, [S.K, S.L]], ['ratchet', RATCHET, [S.M]]]) {
  void test('alloc gate: every decision and statement of the ' + label + ' is mutated and killed', { timeout: 1800000 }, async () => {
    const mutations = generate(file).map(mutation => ({ ...mutation, via: 'load', tests }));
    assert.ok(mutations.length > 20, 'the generator found the decisions');
    const { controls, rows } = await matrix(label, mutations, () => tests);
    for (const [key, control] of controls) assert.ok(control.status === 0 && !control.timedOut, `the unmutated cases must pass: ${key}\n${control.output}`);
    const survivors = rows.filter(row => !row.verdict.startsWith('KILLED') && !EQUIVALENT.has(row.mutation.name)).map(row => row.verdict + ' ' + row.mutation.name + ': ' + row.mutation.from + ' -> ' + row.mutation.to);
    assert.deepEqual(survivors, [], label + ' mutants that survived');
  });
}
