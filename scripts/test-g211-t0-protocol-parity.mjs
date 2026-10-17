// G8L-211 T0: protocol parity. The same wire script goes to the real Native notify hub and to the Web fake hub;
// the answers are compared frame by frame (kind, key order, reason/urgency, f key set and value types, control
// lines) plus the protocol values the Web relies on (frame.v: bag shape inv.n / inv.d absent|empty|count, logout
// resident flag, combat base aid zero|set). Volatile values follow rules instead of equality: epoch is one non-empty
// string per run, ts is a wall clock near now, seq is +1 per character (the relay resyncs on any other step), a full
// is at most 1200 bytes (Native max_frame_bytes).
// Contract: docs/g211/notify-wire-protocol.md. Native: src/map/persistent_agent_notify{,_tcp}.hpp.
//
// Default (CI, no Native; part of npm run test:g211-notify): FakeHub (scripts/g211-notify-fixtures.mjs) behind a
// loopback wire adapter is compared with the committed Native transcript scripts/fixtures/g211-t0-native-transcript.json.
// PASS = every known difference is verdict ACCEPTABLE with a note, and the differences are exactly that list, both the
// native and the fake side of each one. A new or changed difference fails; a re-recorded one is UNREVIEWED until a
// person reviews it, so it never becomes "known" by itself.
//
// Native mode (optional, needs the pinned Native build, see "Reproducing Native mode"): G211_T0_NATIVE_DRIVER=<module>
// exporting start() -> {port,cid,nonResidentCid,build}, triggers {hp,jump,buffs,unload} and stop(); it owns the
// isolated stack. Every difference is a FAIL. G211_T0_OUT=<dir> writes native-raw.json, native.json, fake.json and
// diffs.json; G211_T0_RECORD=1 rewrites the committed transcript. G211_T0_FROM_RAW=<native-raw.json> rewrites it from
// an earlier raw capture without Native (use it when the normalization gains a field), keeping recordedAt and build.
//
// Reproducing Native mode (the driver is NOT in the repo: it holds machine paths and test secrets, and the task folder
// it lives in is cleaned after merge, AGENTS storage rule 7). To redo a capture, rebuild a driver with this contract:
//   1. Build Native at the commit in the transcript's "native.commit"
//      (sha256 of login/char/map exes and DLLs are recorded there); never use the canonical stack or ports
//      3307/5122/6122/6901/8788/39112 (the script and the driver refuse them).
//   2. Start an isolated stack on spare ports (the 2026-10-17 run used its own MariaDB on 3308, schema test_g211_t0,
//      ports 49210-49219) with one resident test character (cid 921911, aid 2921911, 8 equipped items, no farm) and one
//      unused character id (921912); start() returns the notify hub TCP port and those ids.
//   3. triggers map to the same inputs the fake gets: hp = lose 10 hp, jump = warp to (190,205), buffs = grow the state
//      past 1200 bytes (level/stats/zeny/buffs; S16 is recorded but not compared), unload = fixture_unload (logout).
//      Native decides everything; the 2026-10-17 driver sent test_fixture_atcommand rows through the admin/test transport.
//   4. G211_T0_NATIVE_DRIVER=<driver.mjs> G211_T0_OUT=<dir> node scripts/test-g211-t0-protocol-parity.mjs, then
//      review the DIFF lines; put verdict ACCEPTABLE + note on the justified ones in the transcript file.
//   The 2026-10-17 capture (driver, setup, native.py, trace-server.mjs port guard) is in E:/codex-task-data/g211-t0/ and
//   E:/codex-task-data/g211-reconnect-bench-20261017/ until cleanup; native-raw.json of that run was used to re-derive
//   the committed transcript with G211_T0_FROM_RAW.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { FakeHub, serveFakeHubWire } from './g211-notify-fixtures.mjs';
import { base as combatFixtureBase } from './fixtures/g285-combat-frame.mjs';

const RECORDED_CIDS = { cid: 921911, nonResidentCid: 921912, nonResidentCid2: 921913 }; // the Native run behind the committed transcript
const GOLDEN = new URL('./fixtures/g211-t0-native-transcript.json', import.meta.url);
const FORBIDDEN_PORTS = new Set([3307, 5122, 6122, 6901, 8788, 39112]);
const MAX_FRAME_BYTES = 1200;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ---- wire client ----
class Wire {
  constructor(target, name) { Object.assign(this, { target, name, buffer: '', keepalive: 0, closed: false }); }
  open() {
    if (FORBIDDEN_PORTS.has(this.target.port)) throw Error('FORBIDDEN_PORT ' + this.target.port);
    return new Promise((resolve, reject) => {
      this.socket = net.connect({ host: '127.0.0.1', port: this.target.port }, resolve);
      this.socket.setEncoding('utf8');
      this.socket.on('error', reject);
      this.socket.on('data', (chunk) => {
        this.buffer += chunk;
        for (let i = this.buffer.indexOf('\n'); i >= 0; i = this.buffer.indexOf('\n')) {
          const line = this.buffer.slice(0, i).replace(/\r$/, '');
          this.buffer = this.buffer.slice(i + 1);
          // The hub drops a node after 15 s of upstream silence; keepalive PONGs are transport hygiene, not script output.
          if (line === 'PONG' && this.keepalive > 0) { this.keepalive -= 1; continue; }
          this.target.inbox.push({ conn: this.name, at: Date.now(), line });
        }
      });
      this.socket.on('close', () => { this.closed = true; });
      if (this.target.heartbeat) this.timer = setInterval(() => { if (!this.closed && !this.keepalive) { this.keepalive += 1; this.socket.write('PING\n'); } }, 4000);
    });
  }
  send(line) { this.socket.write(line + '\n'); }
  async close() {
    clearInterval(this.timer);
    if (this.closed) return;
    const done = new Promise((r) => this.socket.once('close', r));
    this.socket.end(); this.socket.destroy();
    await done;
  }
}

// ---- fake hub on the wire: serveFakeHubWire feeds each line to the FakeHub Native line parser ----
function fakeTarget(cids) {
  // The Native test character carries a bag (S01 full has inv) and no farm session (farm null); the others are not resident.
  // Same bag as the Native transcript (8 equipped items): n and the detail delta are locked against it (v.inv).
  const items = [[1201, 2], [2101, 32], [2220, 256], [2301, 16], [2401, 64], [2501, 4], [2607, 8], [2607, 128]];
  const inv = { gen: 1, n: items.length, d: items.map(([id, eq], i) => ({ i, id, n: 1, eq })) };
  const hub = new FakeHub({ aid: 2921911, nonResident: [cids.nonResidentCid, cids.nonResidentCid2], f: { phase: 'AUTO_FARM', hp: [10, 10], resident: true, inv } });
  const state = { hp: [10, 10] };
  const buffs = Array.from({ length: 48 }, (_, i) => ({ sc: 10 + i, ms: 240000 + i }));
  const equip = Array.from({ length: 16 }, (_, i) => [2 ** i, 1101 + i, 0]);
  return {
    name: 'fake', heartbeat: false, ...cids, hub,
    async start() { this.server = await serveFakeHubWire(hub); this.port = this.server.address().port; },
    async stop() { for (const s of this.server.sockets) s.destroy(); await new Promise((r) => this.server.close(r)); },
    triggers: {
      hp: () => { state.hp = [state.hp[0] - 10, state.hp[1]]; hub.push(cids.cid, { hp: state.hp }); return { api: 'push hp' }; },
      jump: () => { hub.teleport(cids.cid, { x: 190, y: 205 }); return { api: 'teleport x,y (full r=MAP)' }; },
      buffs: () => { hub.push(cids.cid, { buffs, equip, name: 'G211T0Hero'.padEnd(23, 'x') }); return { api: 'push buffs/equip (state over 1200 bytes)' }; },
      unload: () => { hub.unload(cids.cid); return { api: 'unload (gone NOT_RESIDENT, delta RELEASED, gone FORGET)' }; },
    },
  };
}

// ---- the script ----
// Connections A, B, C. R = resident test character, N = not resident, N2 = another unused id for malformed lines.
// RESYNC steps realign both hubs after a step where they diverged (explicit SUB = documented takeover).
const STEPS = [
  { id: 'S01_SUB_RESIDENT', run: async (t) => { await t.open('A'); t.send('A', 'SUB R tokA'); } },
  { id: 'S02_SUB_REPEAT_SAME_TOKEN', run: (t) => t.send('A', 'SUB R tokA') },
  { id: 'S03_SUB_NOT_RESIDENT', run: (t) => t.send('A', 'SUB N tokN') },
  { id: 'S04_SAME_TOKEN_SECOND_CONNECTION', run: async (t) => { await t.open('B'); t.send('B', 'SUB R tokA'); } },
  { id: 'S05_TAKEOVER_NEW_TOKEN', run: (t) => t.send('A', 'SUB R tokB') },
  { id: 'S06_RESUME_NOT_HOLDER', run: (t) => t.send('B', 'RESUME R tokA 1') },
  { id: 'S06R_RESYNC', run: (t) => t.send('A', 'SUB R tokB') },
  { id: 'S07_RESUME_HOLDER', run: (t) => t.send('A', 'RESUME R tokB 5') },
  { id: 'S08_UNSUB_STALE_THEN_RESUME_OTHER', run: (t) => { t.send('B', 'UNSUB R tokZ'); t.send('B', 'RESUME R tokC 0'); } },
  { id: 'S08R_RESYNC', run: (t) => t.send('A', 'SUB R tokB') },
  { id: 'S09_UNSUB_HOLDER_THEN_RESUME_FREE', run: (t) => { t.send('A', 'UNSUB R tokB'); t.send('B', 'RESUME R tokC 0'); } },
  { id: 'S09R_RESYNC', run: (t) => t.send('A', 'SUB R tokB') },
  { id: 'S10_SNAP_OWNER', run: (t) => t.send('A', 'SNAP R') },
  { id: 'S11_SNAP_NOT_OWNER', run: (t) => t.send('B', 'SNAP R') },
  { id: 'S12_UNKNOWN_AND_MALFORMED', run: (t) => { for (const l of ['HELLO world', 'SUB', 'SUB 0 tokA', 'SUB abc tokA', 'SUB 4294967296 tokA', 'SUB N2 bad*token', 'RESUME N2 tokA 01', 'SNAP']) t.send('A', l); } },
  { id: 'S12R_RESYNC', run: (t) => t.send('A', 'SUB R tokB') },
  { id: 'S13_PING', run: async (t) => { await t.quietKeepalive('A'); t.send('A', 'PING'); } },
  { id: 'S14_HP_CHANGE', trigger: 'hp' },
  { id: 'S15_POSITION_CHANGE', trigger: 'jump' },
  // Recorded, not compared frame by frame: Native gets dozens of game commands here, the fake one push.
  { id: 'S16_BIG_STATE', trigger: 'buffs', compare: false },
  { id: 'S16R_FULL_AFTER_BIG_STATE', run: (t) => t.send('A', 'SUB R tokB') },
  { id: 'S17_CLOSE_HOLDER_THEN_RESUME', run: async (t) => { await t.closeConn('A'); await t.open('C'); t.send('C', 'RESUME R tokD 0'); } },
  { id: 'S18_LOGOUT', trigger: 'unload' },
];

async function runScript(target) {
  const conns = new Map();
  target.inbox = [];
  const cidText = (text) => text.replace(/\bN2\b/g, String(target.nonResidentCid2)).replace(/\bN\b/g, String(target.nonResidentCid)).replace(/\bR\b/g, String(target.cid));
  const t = {
    open: async (name) => { const w = new Wire(target, name); await w.open(); conns.set(name, w); },
    send: (name, line) => conns.get(name).send(cidText(line)),
    closeConn: async (name) => { await conns.get(name).close(); conns.delete(name); },
    quietKeepalive: async (name) => { for (let i = 0; i < 40 && conns.get(name).keepalive; i++) await sleep(50); },
  };
  const startedAt = Date.now();
  const steps = [];
  try {
    for (const step of STEPS) {
      const from = target.inbox.length, at = Date.now();
      const meta = step.trigger ? await target.triggers[step.trigger]() : (await step.run(t), undefined);
      // Collect until the hub is quiet (Native flushes every 100 ms, SNAP/MAP fulls debounce 200 ms, HP coalesces 300 ms).
      let last = Date.now();
      for (let seen = from; Date.now() - last < (step.trigger ? 900 : 700) && Date.now() - at < 6000;) {
        await sleep(50);
        if (target.inbox.length !== seen) { seen = target.inbox.length; last = Date.now(); }
      }
      steps.push({ id: step.id, meta, lines: target.inbox.slice(from) });
    }
  } finally {
    for (const w of conns.values()) await w.close();
  }
  return { startedAt, endedAt: Date.now(), steps };
}

// ---- normalisation and rules ----
const typeOf = (v) => (v === null ? 'null' : Array.isArray(v) ? 'array' : typeof v);
function normalize(run, cids) {
  const sym = (cid) => ({ [cids.cid]: 'R', [cids.nonResidentCid]: 'N', [cids.nonResidentCid2]: 'N2' })[cid] ?? String(cid);
  const rules = [];
  const epochs = new Set(), seqs = new Map();
  const steps = run.steps.map((step) => ({
    id: step.id,
    frames: step.lines.map(({ conn, at, line }) => {
      const control = /^(TAKEN|REJECT) (\S+) (\S+)$/.exec(line);
      if (control) return { conn, kind: control[1], cid: sym(Number(control[2])), token: control[3] };
      if (line === 'PONG') return { conn, kind: 'PONG' };
      let o;
      try { o = JSON.parse(line); } catch { return { conn, kind: 'RAW', text: line.slice(0, 120) }; }
      const kind = o.t === 'combat' ? 'combat:' + o.k : String(o.t);
      const frame = { conn, kind, cid: sym(o.cid), keys: Object.keys(o), types: Object.fromEntries(Object.entries(o).filter(([k]) => k !== 'f').map(([k, v]) => [k, typeOf(v)])) };
      if ('r' in o) frame.r = o.r;
      if ('u' in o) frame.u = o.u;
      if (o.f && typeof o.f === 'object') frame.f = Object.fromEntries(Object.keys(o.f).sort().map((k) => [k, typeOf(o.f[k])]));
      if (o.t === 'full') frame.over1200 = Buffer.byteLength(line) > MAX_FRAME_BYTES;
      // Protocol values the Web relies on, compared exactly (not just by type): bag shape (r14e4 unlocks the bag only
      // from a full whose inv.d is an array; MAP full has no d so the bag is not rebuilt), the logout resident flag,
      // and a combat base for a character that is not resident (aid 0). The number of bag items sent stays visible.
      const v = {};
      if (o.f?.inv && typeof o.f.inv === 'object') v.inv = { n: o.f.inv.n, d: !('d' in o.f.inv) ? 'absent' : Array.isArray(o.f.inv.d) ? (o.f.inv.d.length || 'empty') : typeOf(o.f.inv.d) };
      if (o.f && 'resident' in o.f) v.resident = o.f.resident;
      if (o.t === 'combat' && 'aid' in o) v.aid = o.aid === 0 ? 'zero' : 'set';
      if (Object.keys(v).length) frame.v = v;
      // Natural HP/SP regeneration: a coalesced VITALS delta nobody asked for. Timing-dependent, so it is listed
      // per step but kept out of the frame-by-frame comparison.
      if (o.t === 'delta' && o.u === 'co' && o.r === 'VITALS' && o.f && Object.keys(o.f).every((k) => k === 'hp' || k === 'sp')) frame.regen = true;
      // Volatile values: checked by rule, never compared.
      const where = `${step.id}/${conn}/${kind}`;
      if (typeof o.epoch !== 'string' || !o.epoch) rules.push(`${where}: epoch not a non-empty string`); else epochs.add(o.epoch);
      if (!Number.isSafeInteger(o.ts) || o.ts < run.startedAt - 1000 || o.ts > at + 1000) rules.push(`${where}: ts ${o.ts} not a wall clock between run start and arrival`);
      if (['full', 'delta', 'gone'].includes(o.t)) {
        if (!Number.isSafeInteger(o.seq)) rules.push(`${where}: seq not an integer`);
        // The relay treats seq !== last + 1 as a gap and resyncs, so the rule is +1 per character, not just "rising".
        else { const prev = seqs.get(o.cid); if (prev !== undefined && o.seq !== prev + 1) rules.push(`${where}: seq ${o.seq} after ${prev} (must be +1 per character)`); seqs.set(o.cid, o.seq); }
      }
      if (frame.over1200) rules.push(`${where}: full is ${Buffer.byteLength(line)} bytes > ${MAX_FRAME_BYTES}`);
      return frame;
    }),
  }));
  if (epochs.size > 1) rules.push(`epoch changed during one run: ${epochs.size} values`);
  return { steps, rules };
}

// ---- comparison ----
const streams = (frames, conn) => ({
  wire: frames.filter((f) => f.conn === conn && !f.kind.startsWith('combat:') && !f.regen),
  combat: frames.filter((f) => f.conn === conn && f.kind.startsWith('combat:')),
});
function compare(native, fake) {
  const diffs = [];
  const fakeSteps = new Map(fake.steps.map((s) => [s.id, s]));
  const skip = new Set(STEPS.filter((s) => s.compare === false).map((s) => s.id));
  for (const ns of native.steps) {
    if (skip.has(ns.id)) continue;
    const fs_ = fakeSteps.get(ns.id) ?? { frames: [] };
    const conns = [...new Set([...ns.frames, ...fs_.frames].map((f) => f.conn))].sort();
    for (const conn of conns) {
      const n = streams(ns.frames, conn), f = streams(fs_.frames, conn);
      for (const stream of ['wire', 'combat']) {
        const base = `${ns.id}|${conn}|${stream}`;
        const nk = n[stream].map(describe), fk = f[stream].map(describe);
        if (JSON.stringify(nk) !== JSON.stringify(fk)) diffs.push({ id: `${base}|frames`, native: nk, fake: fk });
        // Field details for the leading frames that line up (same kind and cid/token).
        for (let i = 0; i < Math.min(nk.length, fk.length) && nk[i] === fk[i]; i++) {
          const a = n[stream][i], b = f[stream][i], at = `${base}|${i}:${a.kind}`;
          if (JSON.stringify(a.keys) !== JSON.stringify(b.keys)) diffs.push({ id: `${at}|keys`, native: a.keys, fake: b.keys });
          if (JSON.stringify(a.types) !== JSON.stringify(b.types)) diffs.push({ id: `${at}|types`, native: a.types, fake: b.types });
          for (const k of ['r', 'u', 'over1200']) if (a[k] !== b[k]) diffs.push({ id: `${at}|${k}`, native: a[k] ?? null, fake: b[k] ?? null });
          if (JSON.stringify(a.v ?? null) !== JSON.stringify(b.v ?? null)) diffs.push({ id: `${at}|v`, native: a.v ?? null, fake: b.v ?? null });
          if (a.f || b.f) {
            const af = a.f ?? {}, bf = b.f ?? {};
            const onlyNative = Object.keys(af).filter((k) => !(k in bf)), onlyFake = Object.keys(bf).filter((k) => !(k in af));
            if (onlyNative.length || onlyFake.length) diffs.push({ id: `${at}|f.keys`, native: onlyNative, fake: onlyFake });
            const types = Object.keys(af).filter((k) => k in bf && af[k] !== bf[k]).map((k) => `${k}:${af[k]}/${bf[k]}`);
            if (types.length) diffs.push({ id: `${at}|f.types`, native: types, fake: types });
          }
        }
      }
    }
  }
  // The combat-frame fixture (scripts/fixtures/g285-combat-frame.mjs) is the fake for t:"combat"; check its base shape.
  const nativeBase = native.steps.flatMap((s) => s.frames).find((f) => f.kind === 'combat:base' && f.cid === 'R');
  if (nativeBase) {
    const fixture = combatFixtureBase();
    if (JSON.stringify(nativeBase.keys) !== JSON.stringify(Object.keys(fixture))) diffs.push({ id: 'FIXTURE_G285|combat:base|keys', native: nativeBase.keys, fake: Object.keys(fixture) });
    const types = Object.fromEntries(Object.entries(fixture).map(([k, v]) => [k, typeOf(v)]));
    if (JSON.stringify(Object.entries(nativeBase.types).sort()) !== JSON.stringify(Object.entries(types).sort())) diffs.push({ id: 'FIXTURE_G285|combat:base|types', native: nativeBase.types, fake: types });
  }
  return diffs;
}
const describe = (f) => (['TAKEN', 'REJECT'].includes(f.kind) ? `${f.kind} ${f.cid} ${f.token}` : f.cid ? `${f.kind} ${f.cid}` : f.kind);

// ---- main ----
const OUT = process.env.G211_T0_OUT ? path.resolve(process.env.G211_T0_OUT) : null;
const write = (name, value) => { if (OUT) { fs.mkdirSync(OUT, { recursive: true }); fs.writeFileSync(path.join(OUT, name), JSON.stringify(value, null, 2) + '\n'); } };
const golden = fs.existsSync(GOLDEN) ? JSON.parse(fs.readFileSync(GOLDEN, 'utf8')) : null;
// One line per step and per difference: reviewable diffs, no deep indentation.
const serializeTranscript = (g) => '{\n' + Object.entries(g).map(([k, v]) => `"${k}": ` + (Array.isArray(v) && v.length && typeof v[0] === 'object'
  ? '[\n' + v.map((x) => '  ' + JSON.stringify(x)).join(',\n') + '\n]' : JSON.stringify(v))).join(',\n') + '\n}\n';

// Rewrites the committed transcript. A difference id that is not already in the file is written as UNREVIEWED:
// the CI self-check fails until a person sets verdict ACCEPTABLE and a note (a new difference never becomes known by itself).
function writeGolden({ native, fake, diffs, build, recordedAt }) {
  const known = new Map((golden?.knownDiffs ?? []).map((d) => [d.id, d]));
  fs.writeFileSync(GOLDEN, serializeTranscript({
    note: 'G8L-211 T0 normalized Native transcript (volatile values removed). Regenerate with the Native driver and G211_T0_RECORD=1.',
    recordedAt, native: build, steps: native.steps, rules: native.rules, knownFakeRules: fake.rules,
    knownDiffs: diffs.map((d) => ({ ...d, verdict: known.get(d.id)?.verdict ?? 'UNREVIEWED', note: known.get(d.id)?.note ?? '' })),
  }));
}

async function runFake(cids) {
  const target = fakeTarget(cids);
  await target.start();
  try { return normalize(await runScript(target), cids); } finally { await target.stop(); }
}

if (process.env.G211_T0_NATIVE_DRIVER) {
  const driver = await import(pathToFileURL(path.resolve(process.env.G211_T0_NATIVE_DRIVER)).href);
  let exitCode = 1;
  try {
    const info = await driver.start();
    if (FORBIDDEN_PORTS.has(info.port)) throw Error('FORBIDDEN_PORT ' + info.port);
    const cids = { cid: info.cid, nonResidentCid: info.nonResidentCid, nonResidentCid2: info.nonResidentCid + 1 };
    const fake = await runFake(cids);
    const rawNative = await runScript({ name: 'native', heartbeat: true, port: info.port, ...cids, triggers: driver.triggers });
    const native = normalize(rawNative, cids);
    const diffs = compare(native, fake);
    write('native-raw.json', rawNative);
    write('native.json', native);
    write('fake.json', fake);
    write('diffs.json', { native: info.build ?? null, diffs, nativeRules: native.rules, fakeRules: fake.rules });
    if (process.env.G211_T0_RECORD === '1') writeGolden({ native, fake, diffs, build: info.build ?? null, recordedAt: new Date().toISOString() });
    const count = (side, pick = () => true) => side.steps.reduce((n, s) => n + s.frames.filter(pick).length, 0);
    console.log(`T0 native=${count(native)} frames (regen ${count(native, (f) => f.regen)}) fake=${count(fake)} frames diffs=${diffs.length} nativeRules=${native.rules.length} fakeRules=${fake.rules.length}`);
    for (const d of diffs) console.log('DIFF ' + d.id + ' native=' + JSON.stringify(d.native) + ' fake=' + JSON.stringify(d.fake));
    for (const r of native.rules) console.log('NATIVE_RULE ' + r);
    for (const r of fake.rules) console.log('FAKE_RULE ' + r);
    exitCode = diffs.length || native.rules.length || fake.rules.length ? 1 : 0;
    console.log(exitCode ? 'T0_PROTOCOL_PARITY_FAIL' : 'T0_PROTOCOL_PARITY_PASS');
  } finally {
    await driver.stop();
  }
  process.exit(exitCode);
} else if (process.env.G211_T0_FROM_RAW) {
  // Re-normalize an existing raw Native capture (native-raw.json written by a Native run with G211_T0_OUT) into the
  // committed transcript, e.g. after the normalization gained a field. No Native needed; recordedAt/build are kept.
  assert.ok(golden, 'missing ' + GOLDEN.pathname);
  const raw = JSON.parse(fs.readFileSync(path.resolve(process.env.G211_T0_FROM_RAW), 'utf8'));
  const fake = await runFake(RECORDED_CIDS);
  const native = normalize(raw, RECORDED_CIDS);
  const diffs = compare(native, fake);
  writeGolden({ native, fake, diffs, build: golden.native, recordedAt: golden.recordedAt });
  console.log(`T0 transcript rewritten from raw: ${diffs.length} differences, ${diffs.filter((d) => !golden.knownDiffs.some((k) => k.id === d.id)).length} new (UNREVIEWED)`);
} else {
  // CI self-check: no Native. The fake must differ from the recorded Native transcript exactly as reviewed.
  assert.ok(golden, 'missing ' + GOLDEN.pathname);
  // Only reviewed, explained differences may stand. A freshly recorded one is UNREVIEWED and fails here until a person
  // marks it ACCEPTABLE with a note; FAKE_WRONG / NATIVE_WRONG mean the fake or Native still has to be fixed.
  const unreviewed = golden.knownDiffs.filter((d) => d.verdict !== 'ACCEPTABLE' || !String(d.note ?? '').trim()).map((d) => `${d.id} [${d.verdict}]`);
  assert.deepEqual(unreviewed, [], 'known differences must be ACCEPTABLE with a note (review them in scripts/fixtures/g211-t0-native-transcript.json)');
  assert.deepEqual(golden.rules, [], 'the recorded Native transcript violates the protocol rules');
  const cids = RECORDED_CIDS;
  const fake = await runFake(cids);
  const again = await runFake(cids);
  assert.deepEqual(again.steps, fake.steps, 'fake transcript must be deterministic');
  const diffs = compare(golden, fake);
  write('fake.json', fake); write('diffs.json', { diffs, fakeRules: fake.rules });
  const want = golden.knownDiffs.map((d) => d.id).sort(), got = diffs.map((d) => d.id).sort();
  const added = got.filter((id) => !want.includes(id)), gone = want.filter((id) => !got.includes(id));
  for (const id of added) console.log('NEW_DIFF ' + id + ' ' + JSON.stringify(diffs.find((d) => d.id === id)));
  for (const id of gone) console.log('RESOLVED_DIFF ' + id + ' (update scripts/fixtures/g211-t0-native-transcript.json)');
  assert.deepEqual({ added, gone }, { added: [], gone: [] }, 'fake vs Native differences changed');
  // Both sides of every known difference are pinned: a difference that stays the same id but changes either side
  // (e.g. the fake drops a field Native has, so the "only Native" list grows) is a new difference.
  for (const d of golden.knownDiffs) assert.equal(JSON.stringify({ native: diffs.find((x) => x.id === d.id).native, fake: diffs.find((x) => x.id === d.id).fake }), JSON.stringify({ native: d.native, fake: d.fake }), 'native/fake sides of ' + d.id + ' changed');
  const fakeRules = golden.knownFakeRules ?? [];
  assert.deepEqual(fake.rules, fakeRules, 'fake rule violations changed');
  console.log(`T0 fake self-check PASS: ${diffs.length} reviewed differences vs Native ${golden.native?.commit?.slice(0, 8) ?? 'UNKNOWN'} (FAKE_WRONG ${golden.knownDiffs.filter((d) => d.verdict === 'FAKE_WRONG').length}, NATIVE_WRONG ${golden.knownDiffs.filter((d) => d.verdict === 'NATIVE_WRONG').length}, ACCEPTABLE ${golden.knownDiffs.filter((d) => d.verdict === 'ACCEPTABLE').length})`);
}
