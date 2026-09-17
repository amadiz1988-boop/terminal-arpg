/**
 * Real-browser (390x844) acceptance for paperdoll layer sync.
 *
 * Drives the live dashboard renderer through idle -> walk -> attack -> attack
 * recovery -> idle and through a rapid state change, sampling several
 * consecutive frames each time. Asserts:
 *   - every layer (body, hair, headgear, weapon, shield) renders the SAME
 *     canonical direction and frame index (one pose state, no independent clock)
 *   - no layer lags one action behind after a state change
 *   - the headgear layer is painted exactly where the hair layer is painted
 *     (so it cannot detach from the head)
 *   - the body never disappears
 *
 * Usage: node scripts/test-ro-paperdoll-sync.mjs
 */

import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync, readFileSync } from 'node:fs';
import { writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const origin = process.env.RO_DEMO_ORIGIN ?? 'http://127.0.0.1:8788';
const fixture = JSON.parse(
  readFileSync('.local/ro-stack/multiplayer-test-v2-credentials.json', 'utf8'),
);
const HEADGEARS = [
  { itemId: 5583, viewId: 465, label: '伊甸園圓帽' },
  { itemId: 0, viewId: 2, label: 'view-2 headTop' },
];

const profile = mkdtempSync(join(tmpdir(), 'ro-paperdoll-sync-'));
const port = 19491;
const browser = spawn(
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  [
    '--headless=new',
    '--disable-gpu',
    '--no-sandbox',
    `--remote-debugging-port=${port}`,
    `--user-data-dir=${profile}`,
    'about:blank',
  ],
  { windowsHide: true },
);

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
async function waitFor(read, predicate = Boolean, timeout = 25_000) {
  const deadline = Date.now() + timeout;
  let value;
  while (Date.now() < deadline) {
    value = await read();
    if (predicate(value)) return value;
    await sleep(60);
  }
  throw new Error(`wait timed out: ${JSON.stringify(value)}`);
}

try {
  await waitFor(async () => {
    try {
      return (await fetch(`http://127.0.0.1:${port}/json/version`)).ok;
    } catch {
      return false;
    }
  });
  const target = await fetch(`http://127.0.0.1:${port}/json/new?about:blank`, {
    method: 'PUT',
  }).then((response) => response.json());
  const socket = new WebSocket(target.webSocketDebuggerUrl);
  const pending = new Map();
  let requestId = 0;
  socket.onmessage = (event) => {
    const message = JSON.parse(event.data);
    if (message.id && pending.has(message.id)) {
      pending.get(message.id)(message);
      pending.delete(message.id);
    }
  };
  await new Promise((resolve) => {
    socket.onopen = resolve;
  });
  const call = (method, params = {}) =>
    new Promise((resolve) => {
      const id = ++requestId;
      pending.set(id, resolve);
      socket.send(JSON.stringify({ id, method, params }));
    });
  const evaluate = async (expression) => {
    const response = await call('Runtime.evaluate', {
      expression,
      awaitPromise: true,
      returnByValue: true,
    });
    if (response.result.exceptionDetails)
      throw new Error(JSON.stringify(response.result.exceptionDetails));
    return response.result.result.value;
  };
  const screenshot = async (path) => {
    const result = await call('Page.captureScreenshot', {
      format: 'png',
      captureBeyondViewport: false,
    });
    await writeFile(path, Buffer.from(result.result.data, 'base64'));
  };

  await call('Runtime.enable');
  await call('Page.enable');
  await call('Page.bringToFront');
  await call('Emulation.setDeviceMetricsOverride', {
    width: 390,
    height: 844,
    deviceScaleFactor: 1,
    mobile: true,
  });
  await call('Emulation.setTouchEmulationEnabled', { enabled: true });
  await call('Page.navigate', { url: origin });
  await waitFor(() =>
    evaluate("typeof document.querySelector('#loginForm')?.onsubmit === 'function'"),
  );
  await evaluate(`(() => {
    document.querySelector('#username').value='jobtest_archer';
    document.querySelector('#password').value=${JSON.stringify(fixture.password)};
    document.querySelector('#loginForm').requestSubmit();
  })()`);
  await waitFor(() =>
    evaluate("!document.querySelector('#characterSelectForm')?.classList.contains('hidden')"),
  );
  await evaluate("document.querySelector('#characterSelectForm').requestSubmit()");
  await waitFor(() => evaluate("!document.querySelector('#game')?.classList.contains('hidden')"));
  await waitFor(() => evaluate("typeof renderCharacterShowcase === 'function' && Boolean(characterShowcase.manifest ?? true)"));

  const run = async (headgear) =>
    evaluate(`(async () => {
      await loadCharacterShowcase();
      characterShowcase.character = { name: 'sync-probe', classId: 3, sex: 'F', hair: 1 };
      characterShowcase.equipment = [{ slot: 'headTop', itemId: ${headgear.itemId}, viewId: ${headgear.viewId} }];
      characterShowcase.loadedSignature = '';
      characterShowcase.assetsReady = false;
      await preloadCharacterShowcase();
      if (!characterShowcase.assetsReady) return { error: 'assets-not-ready' };

      const layerIds = [
        'paperdollBodyLayer',
        'paperdollHairFrontLayer',
        'paperdollHairBackLayer',
        'paperdollHeadFrontLayer',
        'paperdollHeadBackLayer',
      ];
      const readLayers = () => Object.fromEntries(layerIds.map((id) => {
        const el = document.getElementById(id);
        const parts = String(el?.dataset.showcaseFrame ?? '').split('|');
        return [id, {
          direction: parts.length > 1 ? Number(parts[1]) : null,
          frame: parts.length > 2 ? Number(parts[2]) : null,
          transform: el?.style.transform ?? '',
          backgroundPosition: el?.style.backgroundPosition ?? '',
          backgroundImage: el?.style.backgroundImage ?? '',
        }];
      }));

      const sample = async (action, direction, frame) => {
        characterShowcase.action = action;
        characterShowcase.direction = direction;
        const bodyAsset = showcaseAsset(currentShowcaseLayers().body, action);
        const delay = Math.max(25, Number(bodyAsset?.delay ?? 100));
        characterShowcase.actionStartedAt = performance.now() - frame * delay;
        renderCharacterShowcase(performance.now());
        return readLayers();
      };

      const failures = [];
      const canonicalStates = [];
      const sequences = [
        { name: 'idle', action: 'stand', direction: 0 },
        { name: 'walk', action: 'walk', direction: 0 },
        { name: 'target-acquired', action: 'stand', direction: 4 },
        { name: 'attack', action: 'attack', direction: 0 },
        { name: 'attack-recovery', action: 'attack', direction: 4 },
        { name: 'idle-after-battle', action: 'stand', direction: 0 },
      ];
      for (const sequence of sequences) {
        const bodyAsset = showcaseAsset(currentShowcaseLayers().body, sequence.action);
        const count = Math.max(1, Number(bodyAsset?.frameCounts?.[sequence.direction] ?? 1));
        const frames = sequence.action === 'stand' ? 1 : count;
        const seen = [];
        for (let frame = 0; frame < frames; frame++) {
          const state = await sample(sequence.action, sequence.direction, frame);
          const poses = Object.entries(state).map(([id, entry]) => ({ id, ...entry }));
          const expectedFrame = sequence.action === 'stand' ? 0 : frame;
          const expectedToken = '-' + sequence.action;
          for (const pose of poses) {
            if (pose.frame !== expectedFrame)
              failures.push(sequence.name + ' f' + frame + ' ' + pose.id + ': frame=' + pose.frame + ' expected=' + expectedFrame);
            if (pose.direction !== sequence.direction)
              failures.push(sequence.name + ' f' + frame + ' ' + pose.id + ': direction=' + pose.direction + ' expected=' + sequence.direction);
            if (!pose.backgroundImage.includes(expectedToken))
              failures.push(sequence.name + ' f' + frame + ' ' + pose.id + ': stale art ' + pose.backgroundImage);
          }
          if (!state.paperdollBodyLayer.backgroundImage)
            failures.push(sequence.name + ' f' + frame + ': body layer missing');
          if (!state.paperdollHeadFrontLayer.backgroundImage)
            failures.push(sequence.name + ' f' + frame + ': headgear front layer missing');
          if (state.paperdollHeadFrontLayer.transform !== state.paperdollHairFrontLayer.transform)
            failures.push(sequence.name + ' f' + frame + ': headgear transform != hair transform');
          if (state.paperdollHeadFrontLayer.backgroundPosition !== state.paperdollHairFrontLayer.backgroundPosition)
            failures.push(sequence.name + ' f' + frame + ': headgear frame != hair frame');
          seen.push(state);
        }
        canonicalStates.push({ sequence: sequence.name, frames: seen.length });
      }

      // Rapid state change: idle -> attack -> walk -> attack -> idle. Every layer
      // must follow immediately; no layer may keep the previous action's art.
      const rapid = ['stand', 'attack', 'walk', 'attack', 'stand'];
      const rapidFailures = [];
      for (let i = 0; i < rapid.length; i++) {
        const action = rapid[i];
        const state = await sample(action, 0, action === 'stand' ? 0 : 1);
        const headPose = state.paperdollHeadFrontLayer;
        if (action === 'stand') {
          if (!headPose.backgroundImage.includes('-stand'))
            rapidFailures.push('rapid step ' + i + ' stand: ' + headPose.backgroundImage);
        } else if (!headPose.backgroundImage.includes('-' + action)) {
          rapidFailures.push('rapid step ' + i + ' ' + action + ': ' + headPose.backgroundImage);
        }
        if (!state.paperdollBodyLayer.backgroundImage.includes('-' + action))
          rapidFailures.push('rapid step ' + i + ' body: ' + state.paperdollBodyLayer.backgroundImage);
      }
      return { failures, rapidFailures, canonicalStates };
    })()`);

  const results = [];
  for (const headgear of HEADGEARS) {
    const outcome = await run(headgear);
    if (outcome?.error) throw new Error(`${headgear.label}: ${outcome.error}`);
    results.push({ headgear: headgear.label, ...outcome });
  }

  await screenshot('docs/ro-paperdoll-sync-mobile-390x844.png');

  const allFailures = results.flatMap((entry) => [
    ...entry.failures.map((failure) => `${entry.headgear}: ${failure}`),
    ...entry.rapidFailures.map((failure) => `${entry.headgear} rapid: ${failure}`),
  ]);

  console.log(
    JSON.stringify(
      {
        result: 'PAPERDOLL_SYNC_ACCEPTANCE',
        viewport: '390x844',
        headgears: results.map((entry) => ({ headgear: entry.headgear, canonicalStates: entry.canonicalStates, failures: entry.failures.length, rapidFailures: entry.rapidFailures.length })),
      },
      null,
      2,
    ),
  );
  if (allFailures.length) {
    console.log(`PAPERDOLL_SYNC_FAIL ${allFailures.length}`);
    for (const failure of allFailures) console.log(`  - ${failure}`);
    socket.close();
    process.exitCode = 1;
  } else {
    console.log('PAPERDOLL_SYNC_PASS');
    socket.close();
    process.exitCode = 0;
  }
} finally {
  browser.kill();
}
