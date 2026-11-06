// The timing matrix of the optional guifei manifest, one public-entry case per cell, plus a registerHooks mutation per decision of the new reading. The registry runs in a child process
// (its module state is per import, the asset root is read at import) with a fetch that serves the real tree and layout and holds or fails only the responses a case names.
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {it} from 'vitest';

const CELLS = ['settled-before', 'started-after', 'started-during', 'failed', 'held', 'not-listed'] as const;

function run(cells: readonly string[], mutation: [string, string] | null = null) {
  return spawnSync(process.execPath, ['--input-type=module', '-e', `
    import assert from 'node:assert/strict';
    import fs from 'node:fs';
    import {registerHooks} from 'node:module';
    import {pathToFileURL} from 'node:url';
    const mutation = ${JSON.stringify(mutation)}, cells = ${JSON.stringify(cells)};
    let applied = 0;
    registerHooks({load(url, context, nextLoad) {
      const result = nextLoad(url, context);
      if (!mutation || !url.includes('/lobby-npc-registry.mjs')) return result;
      const source = String(result.source);
      if (source.split(mutation[0]).length !== 2) throw new Error('mutation anchor missing or not unique');
      applied++;
      return {...result, source: source.replace(mutation[0], mutation[1])};
    }});
    const {resolveAuctionAssetRoot} = await import('./scripts/lib/auction-asset-root.mjs');
    const root = resolveAuctionAssetRoot(), read = file => JSON.parse(fs.readFileSync(root + '/' + file));
    const realLayout = JSON.parse(fs.readFileSync('ops/ro-stack/dashboard/lobby-showcase-layout.json'));
    const GUIFEI_URL = 'npcs/lobby-guifei-manifest.json', LUCKY_URL = 'npcs/lobby-lucky-gods-manifest.json';
    const ID = 'guifei:v1', OTHERS = ['amaterasu:v1', 'otohime:v1', 'change:v1', 'zhinu:v1'];
    const deferred = () => { let resolve; const promise = new Promise(done => { resolve = done; }); return {promise, resolve}; };
    const guifeiManifest = read(GUIFEI_URL);
    const duplicate = read('npcs/lobby-batch25-manifest-r2.json').npcs.find(npc => npc.id === 'amaterasu:v1');
    assert.ok(duplicate, 'the duplicate comes from an actual older manifest');
    const answers = {
      normal: () => Response.json(guifeiManifest),
      duplicate: () => Response.json({npcs: [...guifeiManifest.npcs, duplicate]}),
      500: () => new Response('', {status: 500}),
      404: () => new Response('', {status: 404}),
      malformed: () => new Response('{invalid', {headers: {'content-type': 'application/json'}}),
    };
    // A fresh registry per case; replies[n] answers the n-th guifei request, a gate holds it until released.
    let fresh = 0;
    async function lobby({replies = ['normal'], layout = realLayout, holdLucky = false} = {}) {
      const state = {requests: 0, gates: replies.map(() => deferred()), seen: deferred(), luckyGate: deferred(), luckySeen: deferred()};
      globalThis.document = {querySelector: selector => selector === 'meta[name="auction-asset-root"]' ? {content: '/api/auction/assets/'} : null};
      globalThis.fetch = async url => {
        if (url === '/lobby-showcase-layout.json') return Response.json(layout);
        const file = url.slice('/api/auction/assets/'.length);
        if (file === GUIFEI_URL) {
          const n = state.requests++;
          state.seen.resolve();
          await state.gates[n].promise;
          return answers[replies[n]]();
        }
        if (file === LUCKY_URL && holdLucky) { state.luckySeen.resolve(); await state.luckyGate.promise; }
        return fs.existsSync(root + '/' + file) ? Response.json(read(file)) : new Response('', {status: 404});
      };
      const registry = await import(pathToFileURL(process.cwd() + '/ops/ro-stack/dashboard/lobby-npc-registry.mjs') + '?case=' + fresh++);
      return {registry, state, open: n => state.gates[n].resolve()};
    }
    const settle = () => new Promise(setImmediate);
    // Only a failsafe so a mutant that blocks fails on the assertion and not on the process timeout.
    const prompt = (promise, label) => Promise.race([promise, new Promise((_, reject) => setTimeout(() => reject(new assert.AssertionError({message: label + ' did not return'})), 8000).unref?.())]);
    const leaves = groups => groups.flatMap(group => group.groups ? leaves(group.groups) : [group]);
    const members = (groups, id) => leaves(groups).find(group => group.id === id)?.versions.map(item => item.id);
    const waiting = groups => leaves(groups).find(group => group.id === 'culture:east-guifei');
    const ALL = groups => groups.flatMap(group => group.versions.map(item => item.id));
    const defer = {deferKafra: true};

    const CASES = {
      // A list that finished while the response was out: one snapshot without her, the others in place; the folder that waits gets her from that request alone.
      'settled-before': async () => {
        const {registry, state, open} = await lobby();
        const listed = await prompt(registry.listGroups(undefined, defer), 'deferred list');
        assert.equal(state.requests, 1, 'a list that can hold her asks for her');
        assert.deepEqual(members(listed, 'culture:east'), OTHERS);
        assert.ok(!ALL(listed).includes(ID));
        const node = waiting(listed);
        assert.deepEqual([node.label, node.versions, node.pending, node.pendingMembers], ['楊貴妃', [], true, [ID]]);
        assert.deepEqual(leaves(listed).filter(group => group.ready && group.id !== 'culture:heroes').map(group => group.id), [node.id], 'of the folders she can touch only her row waits (英雄 has its own optional file)');
        open(0);
        const ready = await prompt(node.ready, 'waiting folder');
        assert.deepEqual([ready.label, ready.versions.map(item => item.id), ready.versions[0].label], ['楊貴妃', [ID], '楊貴妃']);
        assert.deepEqual(members(listed, 'culture:east'), OTHERS, 'a finished list is not rewritten');
      },
      // After the answer: she sits first in 東方, nothing waits, nothing is asked again.
      'started-after': async () => {
        const {registry, state, open} = await lobby();
        await registry.listGroups(undefined, defer);
        open(0);
        await waiting(await registry.listGroups(undefined, defer)).ready;
        for (const options of [defer, {}]) {
          const listed = await registry.listGroups(undefined, options);
          assert.deepEqual(members(listed, 'culture:east'), [ID, ...OTHERS]);
          assert.equal(waiting(listed), undefined);
        }
        assert.equal((await registry.pick(ID))?.id, ID);
        assert.equal(state.requests, 1);
      },
      // Started while out, finished after the answer. A deferred list keeps what its entry saw even when the answer comes while it builds; a complete list uses the one answer everywhere (the duplicate leaves).
      'started-during': async () => {
        const {registry, state, open} = await lobby({replies: ['duplicate'], holdLucky: true});
        const building = registry.listGroups(undefined, defer);
        await state.luckySeen.promise;
        const complete = registry.listGroups();
        await state.seen.promise;
        open(0);
        await settle();
        state.luckyGate.resolve();
        const [listed, whole] = await Promise.all([prompt(building, 'deferred list'), prompt(complete, 'complete list')]);
        assert.deepEqual(members(listed, 'culture:east'), OTHERS, 'entry snapshot: no guifei, duplicate old entry kept');
        assert.deepEqual((await waiting(listed).ready).versions.map(item => item.id), [ID]);
        assert.deepEqual(members(whole, 'culture:east'), [ID, ...OTHERS.slice(1)], 'one answer: guifei in, duplicate out');
        assert.equal(waiting(whole), undefined);
        assert.equal(state.requests, 1);
      },
      // 5xx is forgotten and retried by the next action; a failed snapshot never borrows the retry. 404 and non-JSON are answers, kept for the page life.
      failed: async () => {
        const {registry, state, open} = await lobby({replies: ['500', '500', 'normal']});
        const failed = await registry.listGroups(undefined, defer);
        open(0);
        assert.equal(await waiting(failed).ready, null, 'failure settles as nothing');
        open(1);
        assert.equal(await registry.pick(ID), null, 'a failed read picks nothing');
        const retry = await registry.listGroups(undefined, defer);
        assert.deepEqual(members(retry, 'culture:east'), OTHERS);
        assert.equal(state.requests, 3, 'each next action asks again');
        open(2);
        assert.deepEqual((await waiting(retry).ready).versions.map(item => item.id), [ID]);
        assert.deepEqual(members(failed, 'culture:east'), OTHERS);
        assert.deepEqual(members(await registry.listGroups(undefined, defer), 'culture:east'), [ID, ...OTHERS]);
        for (const answer of ['404', 'malformed']) {
          const {registry, state, open} = await lobby({replies: [answer]});
          const first = await registry.listGroups(undefined, defer);
          open(0);
          assert.equal(await waiting(first).ready, null, answer);
          const next = await registry.listGroups(undefined, defer);
          assert.deepEqual(members(next, 'culture:east'), OTHERS, answer);
          assert.equal(waiting(next), undefined, answer);
          assert.equal(state.requests, 1, answer + ' is kept');
        }
      },
      // Never answered: deferred lists and every other choice keep working, only a choice of her waits.
      held: async () => {
        const {registry, state} = await lobby();
        for (let i = 0; i < 2; i++) {
          const listed = await prompt(registry.listGroups(undefined, defer), 'deferred list');
          assert.deepEqual(members(listed, 'culture:east'), OTHERS);
          assert.equal(members(listed, 'culture:xian').length, 3);
          assert.ok(ALL(listed).includes('draconia:v3'));
          assert.ok(waiting(listed));
        }
        assert.equal(state.requests, 1, 'one request while it is out');
        for (const id of ['draconia:v3', 'dracolina:v1', 'otohime:v1', 'blueberry:v1', 'rotate']) assert.ok((await prompt(registry.pick(id), 'pick ' + id))?.id, id);
        let done = false;
        void registry.pick(ID).then(() => { done = true; });
        void registry.listGroups().then(() => { done = true; });
        await settle(); await settle();
        assert.equal(done, false, 'a choice of her and a complete list wait for her answer');
      },
      // Entries that cannot show her do not ask; a pick waits only when it resolves to her.
      'not-listed': async () => {
        const quiet = await lobby();
        await quiet.registry.listGroups([{id: 'draconia'}], defer);
        await quiet.registry.pick('draconia:v3');
        await quiet.registry.pick('rotate');
        assert.equal(quiet.state.requests, 0);
        const without = structuredClone(realLayout);
        for (const group of without.lobbyGroups) group.members = group.members.filter(id => id !== ID);
        const off = await lobby({layout: without});
        const listed = await off.registry.listGroups(undefined, defer);
        assert.equal(off.state.requests, 0);
        assert.equal(waiting(listed), undefined);
        const preferred = await lobby({layout: {...realLayout, defaultShowcase: ID}});
        let picked;
        const rotate = preferred.registry.pick('rotate').then(show => { picked = show; });
        await preferred.state.seen.promise;
        await settle();
        assert.equal(picked, undefined, 'rotate onto her waits for her answer');
        preferred.open(0);
        await rotate;
        assert.equal(picked.id, ID);
      },
    };
    for (const cell of cells) {
      await CASES[cell]();
      console.log('CELL_OK', cell);
    }
    if (mutation) assert.ok(applied > 0);
    process.exit(0);
  `], {cwd: fileURLToPath(new URL('../../', import.meta.url)), encoding: 'utf8', timeout: 60000, env: {...process.env, NODE_OPTIONS: '--max-old-space-size=1024'}});
}

it.each(CELLS)('timing cell: %s', cell => {
  const result = run([cell]);
  assert.equal(result.status, 0, result.stdout + result.stderr);
  assert.match(result.stdout, new RegExp('CELL_OK ' + cell));
}, 90000);

const MUTATIONS: Array<[string, string, string]> = [
  ['call site: listGroups no longer captures', "const {guifei, guifeiReady} = await captureGuifei({start: wantsGuifei, wait: wantsGuifei && !options.deferKafra});", 'const guifei = null, guifeiReady = null;'],
  ['call site: pick no longer captures', "const {guifei} = await captureGuifei({wait: id === GUIFEI || id === 'rotate' && layout?.defaultShowcase === GUIFEI});", 'const guifei = null;'],
  ['call site: the showcase list ignores the snapshot', '...(Array.isArray(guifei?.npcs) ? guifei.npcs : [])', ''],
  ['call site: cultures drop the waiting folder', 'return [...build(group, shows), ...guifeiFolder(group)];', 'return build(group, shows);'],
  ['read: the other manifest file', "loadOptionalJson('lobby-guifei', 'npcs/lobby-guifei-manifest.json')", "loadOptionalJson('lobby-guifei', 'npcs/lobby-guifei-manifest-x.json')"],
  ['load: same promise makes a new request record', 'if (guifeiRequest?.promise !== promise) {', 'if (true) {'],
  ['load: never records a request', 'if (guifeiRequest?.promise !== promise) {', 'if (false) {'],
  ['load: the record never settles', 'guifeiRequest = request;\n    void promise.then(value => { request.value = value; request.settled = true; });', 'guifeiRequest = request;'],
  ['load: settled without its value', 'guifeiRequest = request;\n    void promise.then(value => { request.value = value; request.settled = true; });', 'guifeiRequest = request;\n    void promise.then(() => { request.settled = true; });'],
  ['capture: always starts', 'const request = start || wait ? loadGuifei() : guifeiRequest;', 'const request = loadGuifei();'],
  ['capture: never starts', 'const request = start || wait ? loadGuifei() : guifeiRequest;', 'const request = guifeiRequest;'],
  ['capture: start alone does not start', 'const request = start || wait ? loadGuifei() : guifeiRequest;', 'const request = wait ? loadGuifei() : guifeiRequest;'],
  ['capture: wait alone does not start', 'const request = start || wait ? loadGuifei() : guifeiRequest;', 'const request = start ? loadGuifei() : guifeiRequest;'],
  ['capture: never waits', 'const guifei = wait ? await request.promise : request?.settled ? request.value : null;', 'const guifei = request?.settled ? request.value : null;'],
  ['capture: always waits', 'const guifei = wait ? await request.promise : request?.settled ? request.value : null;', 'const guifei = await request?.promise;'],
  ['capture: settled read is dropped', 'const guifei = wait ? await request.promise : request?.settled ? request.value : null;', 'const guifei = wait ? await request.promise : null;'],
  ['capture: no ready promise', 'guifeiReady: request && !request.settled ? request.promise : null', 'guifeiReady: null'],
  ['capture: ready even after the answer', 'guifeiReady: request && !request.settled ? request.promise : null', 'guifeiReady: request ? request.promise : null'],
  ['list: asks even when she is not listed', 'const wantsGuifei = mayHoldHeroes && cultureMemberIds(await loadLayout()).includes(GUIFEI);', 'const wantsGuifei = mayHoldHeroes;'],
  ['list: asks for every list', 'const wantsGuifei = mayHoldHeroes && cultureMemberIds(await loadLayout()).includes(GUIFEI);', 'const wantsGuifei = cultureMemberIds(await loadLayout()).includes(GUIFEI);'],
  ['list: deferred lists wait', 'wait: wantsGuifei && !options.deferKafra', 'wait: wantsGuifei'],
  ['list: complete lists do not wait', 'wait: wantsGuifei && !options.deferKafra', 'wait: false'],
  ['list: the snapshot is not handed down', 'Object.freeze({...options, heroes, heroesReady, guifei, guifeiReady})', 'Object.freeze({...options, heroes, heroesReady, guifeiReady})'],
  ['list: the waiting answer is not handed down', 'Object.freeze({...options, heroes, heroesReady, guifei, guifeiReady})', 'Object.freeze({...options, heroes, heroesReady, guifei})'],
  ['pick: never waits for her', "wait: id === GUIFEI || id === 'rotate' && layout?.defaultShowcase === GUIFEI", 'wait: false'],
  ['pick: waits for everything', "wait: id === GUIFEI || id === 'rotate' && layout?.defaultShowcase === GUIFEI", 'wait: true'],
  ['pick: rotate onto her does not wait', "wait: id === GUIFEI || id === 'rotate' && layout?.defaultShowcase === GUIFEI", 'wait: id === GUIFEI'],
  ['pick: rotate always waits', "wait: id === GUIFEI || id === 'rotate' && layout?.defaultShowcase === GUIFEI", "wait: id === GUIFEI || id === 'rotate'"],
  ['folder: no row without an answer check', 'if (!guifeiReady || !group.members.includes(GUIFEI)) return [];', 'if (!group.members.includes(GUIFEI)) return [];'],
  ['folder: on every group', 'if (!guifeiReady || !group.members.includes(GUIFEI)) return [];', 'if (!guifeiReady) return [];'],
  ['folder: the answer is dropped', 'guifeiReady.then(value => draconiaShowcases(layout, [GUIFEI], heroes, value))', 'guifeiReady.then(() => draconiaShowcases(layout, [GUIFEI], heroes, null))'],
  ['folder: pendingMembers missing', 'pending: true, pendingMembers: [GUIFEI], ready', 'pending: true, ready'],
];

it.each(MUTATIONS)('kills mutation: %s', (label, from, to) => {
  const result = run(CELLS, [from, to]);
  assert.notEqual(result.status, 0, label + ' survived\n' + result.stdout);
  assert.ok(!result.stderr.includes('mutation anchor missing'), label + ': anchor missing');
  console.log('MUTANT_KILLED', label, (result.stdout.match(/CELL_OK \S+/g) ?? []).join(' '), result.status === null ? 'timeout' : (result.stderr.match(/AssertionError[^\n]*/)?.[0] ?? result.stderr.split('\n')[0]));
}, 90000);
