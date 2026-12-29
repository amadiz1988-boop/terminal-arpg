// Failure injection changes test setup only; real loopback listeners must close without process.exit().
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';

const root = fileURLToPath(new URL('../../', import.meta.url));
const staticChecks = [
  ['top-bar-browser-checks', 'topBarChecks'],
  ['system-menu-browser-checks', 'systemMenuChecks'],
  ['character-sheet-browser-checks', 'characterSheetChecks'],
  ['chat-dock-browser-checks', 'chatDockChecks'],
];
const fixtureChecks = [
  ['lobby-bar-check', 'runLobbyBarChecks'],
  ['lobby-edge-measure', 'measureEdges'],
  ['side-rail-check', 'runSideRailChecks'],
  ['hub-return-card-check', 'runHubReturnCardChecks'],
  ['service-shell-exit-check', 'runServiceExitChecks'],
  ['lobby-nav-nikke-check', 'runNavNikkeChecks'],
  ['lobby-subject-check', 'runSubjectChecks'],
];

function childCheck(source, markers) {
  const child = spawnSync(process.execPath, ['--input-type=module', '-e', source], {
    cwd: root, encoding: 'utf8', timeout: 5000, windowsHide: true,
  });
  const output = `${child.stdout || ''}${child.stderr || ''}`;
  assert.equal(child.error, undefined, output || child.error?.message);
  assert.equal(child.status, 1, output);
  for (const marker of markers) assert.ok(output.includes(marker), `${marker}\n${output}`);
}

export function registerNotifyCleanupChecks(test) {
  const scripts = [
    ['glass launch', 'test-glass-pane-browser', [
      ['chromium.launch()', "Promise.reject(new Error('injected glass launch'))"],
    ], 'injected glass launch'],
    ['glass close', 'test-glass-pane-browser', [
      ['chromium.launch()', "Promise.resolve({async newPage() { throw new Error('injected body'); }, async close() { throw new Error('injected glass close'); }})"],
    ], 'injected glass close'],
    ['relay timeout', 'test-pa-notify-relay-backoff', [
      ['connectTimes.length >= 7', 'false'], [', 8000);', ', 20);'],
    ], 'connects in 8 s'],
    ['pump cleanup', 'test-job-change-service', [
      ["if(error.name!=='AbortError')throw error;", "throw new Error('injected pump cleanup');"],
    ], 'injected pump cleanup'],
  ];
  for (const [name, file, replacements, marker] of scripts) {
    test(`cleanup: ${name} still closes the real listener`, {timeout: 10000}, () => {
      childCheck(`
        import {registerHooks} from 'node:module';
        const target = new URL('./scripts/${file}.mjs', (process.cwd().startsWith('/') ? 'file://' : 'file:///') + process.cwd().replaceAll('\\\\', '/') + '/').href;
        registerHooks({load(url, context, next) {
          const loaded = next(url, context);
          if (url !== target) return loaded;
          let source = String(loaded.source);
          for (const [from, to] of ${JSON.stringify(replacements)}) {
            if (!source.includes(from)) throw new Error('missing injection boundary: ' + from);
            source = source.replace(from, to);
          }
          return {...loaded, source};
        }});
        try { await import(target); }
        catch (error) { console.error(error.message); process.exitCode = 1; }
      `, [marker]);
    });
  }
  for (const [name, entry] of [...staticChecks, ...fixtureChecks]) {
    const fixture = fixtureChecks.some(([candidate]) => candidate === name);
    for (const failure of fixture ? ['newContext', 'context.close'] : ['launch', 'browser.close']) {
      test(`cleanup: ${name} releases its listener after ${failure} rejects`, {timeout: 10000}, () => {
        childCheck(`
          import {registerHooks} from 'node:module';
          const target = new URL('./scripts/lib/${name}.mjs', (process.cwd().startsWith('/') ? 'file://' : 'file:///') + process.cwd().replaceAll('\\\\', '/') + '/').href;
          globalThis.__cleanupLaunch = async () => {
            if (${JSON.stringify(failure)} === 'launch') throw new Error('injected launch');
            return {
              async newPage() { throw new Error('injected body'); },
              async newContext() {
                if (${JSON.stringify(failure)} === 'newContext') throw new Error('injected newContext');
                return {
                  once() {},
                  async route() { throw new Error('injected body'); },
                  async unrouteAll() { console.error('unroute attempted'); throw new Error('injected unroute'); },
                  async close() {
                    console.error('context close attempted');
                    if (${JSON.stringify(fixture)}) throw new Error('injected context.close');
                  },
                };
              },
              async close() {
                console.error('browser close attempted');
                if (${JSON.stringify(failure)} === 'browser.close') {
                  console.error('injected browser.close');
                  throw new Error('injected browser.close');
                }
              },
            };
          };
          registerHooks({load(url, context, next) {
            const loaded = next(url, context);
            const acquisition = ${JSON.stringify(fixture)} ? target : new URL('./dashboard-browser-fixture.mjs', target).href;
            if (url !== acquisition) return loaded;
            let source = String(loaded.source).replaceAll('chromium.launch(', 'globalThis.__cleanupLaunch(');
            // Film generation precedes the lifecycle under test and is not needed to acquire a listener.
            source = source.replace('const films = await ensureSubjectFilms(mediaDir, {subjects});', 'const films = {};');
            return {...loaded, source};
          }});
          try { const module = await import(target); await module.${entry}(); }
          catch (error) { console.error(error.message); process.exitCode = 1; }
        `, [failure === 'context.close' ? 'context close attempted' : `injected ${failure}`,
          ...(fixture ? ['browser close attempted'] : [])]);
      });
    }
  }
  for (const boundary of ['http', 'client']) {
    test(`cleanup: latency rig releases partial ${boundary} setup`, {timeout: 10000}, () => {
      childCheck(`
        import {registerHooks} from 'node:module';
        const target = new URL('./scripts/g211-latency-harness.mjs', (process.cwd().startsWith('/') ? 'file://' : 'file:///') + process.cwd().replaceAll('\\\\', '/') + '/').href;
        registerHooks({load(url, context, next) {
          const loaded = next(url, context);
          if (url !== target) return loaded;
          const needle = ${JSON.stringify(boundary === 'http' ? 'const httpPort = await listen(http);' : "await waitFor((a) => a.type === 'full');")};
          return {...loaded, source: String(loaded.source).replace(needle, needle + " throw new Error('injected latency ${boundary}');")};
        }});
        try { const {createLatencyRig} = await import(target); await createLatencyRig(); }
        catch (error) { console.error(error.message); process.exitCode = 1; }
      `, [`injected latency ${boundary}`]);
    });
  }
}
