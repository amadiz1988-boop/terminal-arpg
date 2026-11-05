// Memory-only mutations through Node's real module loader. Never write mutated product files.
import assert from 'node:assert/strict';
import test from 'node:test';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const eye = '/ops/ro-stack/dashboard/odin-eye.js';
const engine = '/ops/ro-stack/dashboard/odin-fx-engine.mjs';
const app = '/ops/ro-stack/dashboard/app.js';
const mutations = [
  { name: 'eye-cue-disconnected', file: eye,
    test: 'FX normal ATTACK_ACT creates four F11 quads without F12 or effect sound',
    edits: [['fx?.onCue(cue);', 'void cue;']] },
  { name: 'critical-predicate-reversed', file: engine,
    test: 'FX critical ty10 has 12 instances and ef_hit2 once at the numeric hit tick',
    edits: [['(f.ty === 10 || f.ty === 13) && remember(hits,', '(f.ty !== 10 && f.ty !== 13) && remember(hits,']] },
  { name: 'cap-discards-newest', file: engine,
    test: 'FX cap96 all-self evicts the oldest eligible start tick immediately',
    edits: [['a.start < b.start || (a.start === b.start && a.order < b.order)', 'a.start > b.start || (a.start === b.start && a.order > b.order)']] },
  { name: 'destroy-without-release', file: eye,
    test: 'FX lifecycle destroy balances texture buffer and program resources',
    // destroy also invokes finishClose. Remove BOTH release paths for that caller only.
    edits: [['function finishClose() {\n      fx?.clear();', 'function finishClose(releaseFx = true) {\n      if (releaseFx) fx?.clear();'],
      ['finishClose(); fx?.destroy();', 'finishClose(false);']] },
  { name: 'after-pass-disconnected', file: eye,
    test: 'FX before/after passes consume one update snapshot and never duplicate a quad',
    edits: [['drawFx(ctx, false);', '/* mutation: omit after-entity FX pass */']] },
  { name: 'F11-dedupe-disconnected', file: engine,
    test: 'FX multihit event dedupes F11 once but F12 once for each real timeline hit',
    edits: [['if (remember(events, cue.eventId)) spawn(0, cue.entity, start, related);', 'spawn(0, cue.entity, start, related);']] },
  { name: 'expired-instance-retained', file: engine,
    test: 'FX lifecycle expiry balances texture buffer and program resources',
    edits: [['if (i.failed || t >= i.end)', 'if (i.failed)']] },
  { name: 'sound-decode-valid-guard-disconnected', file: '/ops/ro-stack/dashboard/combat-audio.mjs',
    test: 'FX audio async decode after close cannot start a source',
    edits: [['if (!valid()) return; // Effect owner may have closed/expired while decoding its buffer.', '/* mutation: async decode ignores owner validity */']] },
  // The real app.js is read as text by lib/odin-fx-app-fixture.mjs, so these two mutate fs.readFileSync output.
  { name: 'app-eye-cue-line-deleted', file: app, via: 'read',
    test: 'FX real app cue wiring critical ty10 reaches ef_hit2 once through shared volume and mute',
    edits: [['  odinDamageView?.onCombatCue?.(cue);\n', '']] },
  { name: 'app-play-effect-disconnected', file: app, via: 'read',
    test: 'FX real app cue wiring critical ty10 reaches ef_hit2 once through shared volume and mute',
    edits: [['combatCueSinks?.effectSound.play(wav, tick, valid)', 'void [wav, tick, valid]']] },
];

function run(name, mutation) {
  const hook = mutation ? `
    import { registerHooks, syncBuiltinESMExports } from 'node:module';
    import fs from 'node:fs';
    const mutation = ${JSON.stringify(mutation)};
    const mutate = source => {
      for (const [from, to] of mutation.edits) {
        if (source.split(from).length !== 2) throw new Error('MUTANT_ANCHOR_DRIFT ' + mutation.name);
        source = source.replace(from, () => to);
      }
      console.log('MUTANT_APPLIED ' + mutation.name);
      return source;
    };
    if (mutation.via === 'read') {
      const read = fs.readFileSync;
      fs.readFileSync = function (file, ...rest) {
        const out = read.call(this, file, ...rest);
        const name = (file instanceof URL ? file.pathname : String(file)).split(String.fromCharCode(92)).join('/');
        return typeof out === 'string' && name.toLowerCase().endsWith(mutation.file) ? mutate(out) : out;
      };
      syncBuiltinESMExports();
    } else registerHooks({ load(url, context, nextLoad) {
      const result = nextLoad(url, context);
      if (!new URL(url).pathname.endsWith(mutation.file)) return result;
      const source = typeof result.source === 'string' ? result.source : Buffer.from(result.source).toString('utf8');
      return { ...result, source: mutate(source) };
    }});
  ` : '';
  const args = ['--test', '--test-name-pattern', `^${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`];
  if (hook) args.push('--import', 'data:text/javascript,' + encodeURIComponent(hook));
  args.push('scripts/test-g211-fx-eye.mjs');
  const env = { ...process.env, NODE_OPTIONS: '--max-old-space-size=1024' };
  // A nested --test invocation must not inherit its parent's worker-context marker.
  delete env.NODE_TEST_CONTEXT;
  const child = spawnSync(process.execPath, args, { cwd: root, encoding: 'utf8', windowsHide: true,
    timeout: 60000, maxBuffer: 2 * 1024 * 1024, env });
  return { status: child.status, signal: child.signal, error: child.error, output: child.stdout + child.stderr };
}

void test('FX all memory mutants die from their targeted public behavior assertion', { timeout: 600000 }, () => {
  // Targeted controls remain independently attributable even when another matrix case is legitimately red.
  // Do not let an unrelated baseline AssertionError masquerade as a mutation kill.
  const reports = mutations.map(mutation => {
    const control = run(mutation.test, null);
    const child = run(mutation.test, mutation);
    const applied = child.output.includes('MUTANT_APPLIED ' + mutation.name);
    const killed = control.status === 0 && !control.error && control.output.includes(mutation.test) && child.status === 1 && !child.error && !child.signal && applied &&
      /AssertionError/.test(child.output) && !/SyntaxError|ReferenceError|TypeError|MUTANT_ANCHOR_DRIFT|ETIMEDOUT|timed out|testTimeoutFailure/.test(child.output);
    console.log(`${killed ? 'KILLED' : 'NOT_KILLED'} ${mutation.name} control=${control.status} child=${child.status} MUTANT_APPLIED=${applied}`);
    console.log(`CONTROL\n${control.output}\nMUTANT\n${child.output}`);
    return { mutation, control, child, killed };
  });
  for (const { mutation, control, child, killed } of reports) {
    assert.equal(control.error, undefined, `${mutation.name}: control process error`);
    assert.equal(control.status, 0, `${mutation.name}: targeted control must pass\n${control.output}`);
    assert.equal(child.error, undefined, `${mutation.name}: no timeout/process error`);
    assert.equal(child.signal, null, `${mutation.name}: no process signal`);
    assert.equal(child.status, 1, `${mutation.name}: mutated child status must be exactly 1`);
    assert.ok(child.output.includes('MUTANT_APPLIED ' + mutation.name), `${mutation.name}: loader must confirm application`);
    assert.match(child.output, /AssertionError/, `${mutation.name}: a real behavior assertion must kill it`);
    assert.doesNotMatch(child.output, /SyntaxError|ReferenceError|TypeError|MUTANT_ANCHOR_DRIFT|ETIMEDOUT|timed out|testTimeoutFailure/);
    assert.ok(killed, `${mutation.name}: not killed by its intended assertion`);
  }
});
