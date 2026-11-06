// The timing matrix of the optional dongzhuo2 manifest, one public-entry case per cell, plus a registerHooks mutation per decision of the new reading. The registry runs in a child process
// (its module state is per import, the asset root is read at import) with a fetch that serves the real tree and layout and holds or fails only the responses a case names.
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {appendFileSync} from 'node:fs';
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
    const DONGZHUO2_URL = 'npcs/lobby-dongzhuo2-manifest.json', LUCKY_URL = 'npcs/lobby-lucky-gods-manifest.json';
    const ID = 'dongzhuo2:v1', OTHERS = ['lubu:v1', 'zhuge:v1'];
    const deferred = () => { let resolve; const promise = new Promise(done => { resolve = done; }); return {promise, resolve}; };
    const dongzhuo2Manifest = read(DONGZHUO2_URL);
    const duplicate = read('npcs/lobby-batch25-manifest-r2.json').npcs.find(npc => npc.id === 'lubu:v1');
    assert.ok(duplicate, 'the duplicate comes from an actual older manifest');
    const answers = {
      normal: () => Response.json(dongzhuo2Manifest),
      duplicate: () => Response.json({npcs: [...dongzhuo2Manifest.npcs, duplicate]}),
      500: () => new Response('', {status: 500}),
      404: () => new Response('', {status: 404}),
      malformed: () => new Response('{invalid', {headers: {'content-type': 'application/json'}}),
    };
    // A fresh registry per case; replies[n] answers the n-th dongzhuo2 request, a gate holds it until released.
    let fresh = 0;
    async function lobby({replies = ['normal'], layout = realLayout, holdLucky = false} = {}) {
      const state = {requests: 0, gates: replies.map(() => deferred()), seen: deferred(), luckyGate: deferred(), luckySeen: deferred()};
      globalThis.document = {querySelector: selector => selector === 'meta[name="auction-asset-root"]' ? {content: '/api/auction/assets/'} : null};
      globalThis.fetch = async url => {
        if (url === '/lobby-showcase-layout.json') return Response.json(layout);
        const file = url.slice('/api/auction/assets/'.length);
        if (file === DONGZHUO2_URL) {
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
    const waiting = groups => leaves(groups).find(group => group.id === 'culture:three-kingdoms-dongzhuo2');
    const ALL = groups => groups.flatMap(group => group.versions.map(item => item.id));
    const defer = {deferKafra: true};

    const CASES = {
      // A list that finished while the response was out: one snapshot without her, the others in place; the folder that waits gets her from that request alone.
      'settled-before': async () => {
        const {registry, state, open} = await lobby();
        const listed = await prompt(registry.listGroups(undefined, defer), 'deferred list');
        assert.equal(state.requests, 1, 'a list that can hold her asks for her');
        assert.deepEqual(members(listed, 'culture:three-kingdoms'), OTHERS);
        assert.ok(!ALL(listed).includes(ID));
        const node = waiting(listed);
        assert.deepEqual([node.label, node.versions, node.pending, node.pendingMembers], ['董卓', [], true, [ID]]);
        assert.deepEqual(leaves(listed).filter(group => group.ready && group.id !== 'culture:heroes').map(group => group.id), [node.id], 'of the folders she can touch only her row waits (英雄 has its own optional file)');
        open(0);
        const ready = await prompt(node.ready, 'waiting folder');
        assert.deepEqual([ready.label, ready.versions.map(item => item.id), ready.versions[0].label], ['董卓', [ID], '董卓']);
        assert.deepEqual(members(listed, 'culture:three-kingdoms'), OTHERS, 'a finished list is not rewritten');
      },
      // After the answer: she sits first in 三國, nothing waits, nothing is asked again.
      'started-after': async () => {
        const {registry, state, open} = await lobby();
        await registry.listGroups(undefined, defer);
        open(0);
        await waiting(await registry.listGroups(undefined, defer)).ready;
        for (const options of [defer, {}]) {
          const listed = await registry.listGroups(undefined, options);
          assert.deepEqual(members(listed, 'culture:three-kingdoms'), [ID, ...OTHERS]);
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
        assert.deepEqual(members(listed, 'culture:three-kingdoms'), OTHERS, 'entry snapshot: no dongzhuo2, duplicate old entry kept');
        assert.deepEqual((await waiting(listed).ready).versions.map(item => item.id), [ID]);
        assert.deepEqual(members(whole, 'culture:three-kingdoms'), [ID, ...OTHERS.slice(1)], 'one answer: dongzhuo2 in, duplicate out');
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
        assert.deepEqual(members(retry, 'culture:three-kingdoms'), OTHERS);
        assert.equal(state.requests, 3, 'each next action asks again');
        open(2);
        assert.deepEqual((await waiting(retry).ready).versions.map(item => item.id), [ID]);
        assert.deepEqual(members(failed, 'culture:three-kingdoms'), OTHERS);
        assert.deepEqual(members(await registry.listGroups(undefined, defer), 'culture:three-kingdoms'), [ID, ...OTHERS]);
        for (const answer of ['404', 'malformed']) {
          const {registry, state, open} = await lobby({replies: [answer]});
          const first = await registry.listGroups(undefined, defer);
          open(0);
          assert.equal(await waiting(first).ready, null, answer);
          const next = await registry.listGroups(undefined, defer);
          assert.deepEqual(members(next, 'culture:three-kingdoms'), OTHERS, answer);
          assert.equal(waiting(next), undefined, answer);
          assert.equal(state.requests, 1, answer + ' is kept');
        }
      },
      // Never answered: deferred lists and every other choice keep working, only a choice of her waits.
      held: async () => {
        const {registry, state} = await lobby();
        for (let i = 0; i < 2; i++) {
          const listed = await prompt(registry.listGroups(undefined, defer), 'deferred list');
          assert.deepEqual(members(listed, 'culture:three-kingdoms'), OTHERS);
          assert.ok(ALL(listed).includes('draconia:v3'));
          assert.ok(waiting(listed));
        }
        assert.equal(state.requests, 1, 'one request while it is out');
        for (const id of ['draconia:v3', 'dracolina:v1', 'zhuge:v1', 'rotate']) assert.ok((await prompt(registry.pick(id), 'pick ' + id))?.id, id);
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
  ['call site: listGroups no longer captures', "const {dongzhuo2, dongzhuo2Ready} = await captureDongzhuo2({start: wantsDongzhuo2, wait: wantsDongzhuo2 && !options.deferKafra});", 'const dongzhuo2 = null, dongzhuo2Ready = null;'],
  ['call site: pick no longer captures', "const {dongzhuo2} = await captureDongzhuo2({wait: id === DONGZHUO2 || id === 'rotate' && layout?.defaultShowcase === DONGZHUO2});", 'const dongzhuo2 = null;'],
  ['call site: the showcase list ignores the snapshot', '...(Array.isArray(dongzhuo2?.npcs) ? dongzhuo2.npcs : [])', ''],
  ['call site: cultures drop the waiting folder', 'return [...build(group, shows), ...dongzhuo2Folder(group)];', 'return build(group, shows);'],
  ['read: the other manifest file', "loadOptionalJson('lobby-dongzhuo2', 'npcs/lobby-dongzhuo2-manifest.json')", "loadOptionalJson('lobby-dongzhuo2', 'npcs/lobby-dongzhuo2-manifest-x.json')"],
  ['load: same promise makes a new request record', 'if (dongzhuo2Request?.promise !== promise) {', 'if (true) {'],
  ['load: never records a request', 'if (dongzhuo2Request?.promise !== promise) {', 'if (false) {'],
  ['load: the record never settles', 'dongzhuo2Request = request;\n    void promise.then(value => { request.value = value; request.settled = true; });', 'dongzhuo2Request = request;'],
  ['load: settled without its value', 'dongzhuo2Request = request;\n    void promise.then(value => { request.value = value; request.settled = true; });', 'dongzhuo2Request = request;\n    void promise.then(() => { request.settled = true; });'],
  ['capture: always starts', 'const request = start || wait ? loadDongzhuo2() : dongzhuo2Request;', 'const request = loadDongzhuo2();'],
  ['capture: never starts', 'const request = start || wait ? loadDongzhuo2() : dongzhuo2Request;', 'const request = dongzhuo2Request;'],
  ['capture: start alone does not start', 'const request = start || wait ? loadDongzhuo2() : dongzhuo2Request;', 'const request = wait ? loadDongzhuo2() : dongzhuo2Request;'],
  ['capture: wait alone does not start', 'const request = start || wait ? loadDongzhuo2() : dongzhuo2Request;', 'const request = start ? loadDongzhuo2() : dongzhuo2Request;'],
  ['capture: never waits', 'const dongzhuo2 = wait ? await request.promise : request?.settled ? request.value : null;', 'const dongzhuo2 = request?.settled ? request.value : null;'],
  ['capture: always waits', 'const dongzhuo2 = wait ? await request.promise : request?.settled ? request.value : null;', 'const dongzhuo2 = await request?.promise;'],
  ['capture: settled read is dropped', 'const dongzhuo2 = wait ? await request.promise : request?.settled ? request.value : null;', 'const dongzhuo2 = wait ? await request.promise : null;'],
  ['capture: no ready promise', 'dongzhuo2Ready: request && !request.settled ? request.promise : null', 'dongzhuo2Ready: null'],
  ['capture: ready even after the answer', 'dongzhuo2Ready: request && !request.settled ? request.promise : null', 'dongzhuo2Ready: request ? request.promise : null'],
  ['list: asks even when she is not listed', 'const wantsDongzhuo2 = mayHoldHeroes && cultureMemberIds(await loadLayout()).includes(DONGZHUO2);', 'const wantsDongzhuo2 = mayHoldHeroes;'],
  ['list: asks for every list', 'const wantsDongzhuo2 = mayHoldHeroes && cultureMemberIds(await loadLayout()).includes(DONGZHUO2);', 'const wantsDongzhuo2 = cultureMemberIds(await loadLayout()).includes(DONGZHUO2);'],
  ['list: deferred lists wait', 'wait: wantsDongzhuo2 && !options.deferKafra', 'wait: wantsDongzhuo2'],
  ['list: complete lists do not wait', 'wait: wantsDongzhuo2 && !options.deferKafra', 'wait: false'],
  ['list: the snapshot is not handed down', 'Object.freeze({...options, heroes, heroesReady, dongzhuo2, dongzhuo2Ready})', 'Object.freeze({...options, heroes, heroesReady, dongzhuo2Ready})'],
  ['list: the waiting answer is not handed down', 'Object.freeze({...options, heroes, heroesReady, dongzhuo2, dongzhuo2Ready})', 'Object.freeze({...options, heroes, heroesReady, dongzhuo2})'],
  ['pick: never waits for her', "wait: id === DONGZHUO2 || id === 'rotate' && layout?.defaultShowcase === DONGZHUO2", 'wait: false'],
  ['pick: waits for everything', "wait: id === DONGZHUO2 || id === 'rotate' && layout?.defaultShowcase === DONGZHUO2", 'wait: true'],
  ['pick: rotate onto her does not wait', "wait: id === DONGZHUO2 || id === 'rotate' && layout?.defaultShowcase === DONGZHUO2", 'wait: id === DONGZHUO2'],
  ['pick: rotate always waits', "wait: id === DONGZHUO2 || id === 'rotate' && layout?.defaultShowcase === DONGZHUO2", "wait: id === DONGZHUO2 || id === 'rotate'"],
  ['folder: no row without an answer check', 'if (!dongzhuo2Ready || !group.members.includes(DONGZHUO2)) return [];', 'if (!group.members.includes(DONGZHUO2)) return [];'],
  ['folder: on every group', 'if (!dongzhuo2Ready || !group.members.includes(DONGZHUO2)) return [];', 'if (!dongzhuo2Ready) return [];'],
  ['folder: the answer is dropped', 'dongzhuo2Ready.then(value => draconiaShowcases(layout, [DONGZHUO2], heroes, value))', 'dongzhuo2Ready.then(() => draconiaShowcases(layout, [DONGZHUO2], heroes, null))'],
  ['folder: pendingMembers missing', 'pending: true, pendingMembers: [DONGZHUO2], ready', 'pending: true, ready'],
];

it.each(MUTATIONS)('kills mutation: %s', (label, from, to) => {
  const result = run(CELLS, [from, to]);
  assert.notEqual(result.status, 0, label + ' survived\n' + result.stdout);
  assert.ok(!result.stderr.includes('mutation anchor missing'), label + ': anchor missing');
  if (process.env.LOBBY_MUTANT_LOG) appendFileSync(process.env.LOBBY_MUTANT_LOG, `KILLED ${label}: ${(result.stdout.match(/CELL_OK \S+/g) ?? []).join(' ')} ${result.status === null ? 'timeout' : (result.stderr.match(/AssertionError[^\n]*/)?.[0] ?? result.stderr.split('\n')[0])}\n`);
}, 90000);
