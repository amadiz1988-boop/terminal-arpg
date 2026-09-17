import { spawn } from 'node:child_process';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const origin = process.env.RO_LIVE_ORIGIN ?? 'https://play.g8land.com';
const username = process.env.RO_LIVE_TEST_USER ?? 'jobtest_thief';
const fixturePath =
  process.env.RO_LIVE_TEST_FIXTURE ??
  'C:\\Users\\Administrator\\.codex\\.chatgpt-projects\\g-p-6a9bcb57afdc8191966436643af8acdf\\terminal-arpg\\.local\\ro-stack\\multiplayer-test-v2-credentials.json';
const password = process.env.RO_LIVE_TEST_PASSWORD ??
  JSON.parse(readFileSync(fixturePath, 'utf8')).password;
const debugPort = Number(process.env.RO_LIVE_DEBUG_PORT ?? 19461);
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const chrome = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const profile = mkdtempSync(join(tmpdir(), 'ro-ui3-live-'));
const browser = spawn(
  chrome,
  [
    '--headless=new',
    '--disable-gpu',
    '--no-sandbox',
    `--remote-debugging-port=${debugPort}`,
    `--user-data-dir=${profile}`,
    'about:blank',
  ],
  { windowsHide: true },
);

let socket;
const result = { origin, username, desktop: null, mobile: null, persistence: null };
try {
  let ready = false;
  for (let attempt = 0; attempt < 80; attempt += 1) {
    try {
      if ((await fetch(`http://127.0.0.1:${debugPort}/json/version`)).ok) {
        ready = true;
        break;
      }
    } catch {}
    await sleep(100);
  }
  if (!ready) throw new Error('Chrome debugging endpoint unavailable');

  const target = await fetch(
    `http://127.0.0.1:${debugPort}/json/new?about:blank`,
    { method: 'PUT' },
  ).then((response) => response.json());
  socket = new WebSocket(target.webSocketDebuggerUrl);
  let requestId = 0;
  const pending = new Map();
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
  const evaluate = async (expression) =>
    (await call('Runtime.evaluate', {
      expression,
      returnByValue: true,
      awaitPromise: true,
    })).result.result.value;
  const waitFor = async (read, predicate = Boolean, timeout = 45000) => {
    const deadline = Date.now() + timeout;
    let value;
    while (Date.now() < deadline) {
      value = await read();
      if (predicate(value)) return value;
      await sleep(100);
    }
    return null;
  };

  await call('Runtime.enable');
  await call('Page.enable');

  const login = async () => {
    await waitFor(() =>
      evaluate(
        "Boolean(document.querySelector('#loginForm') && document.querySelector('#loginServerStatus')?.textContent === '伺服器正常')",
      ),
    );
    await evaluate(`(() => {
      const u=document.querySelector('#username'), p=document.querySelector('#password');
      u.value=${JSON.stringify(username)};
      p.value=${JSON.stringify(password)};
      u.dispatchEvent(new Event('input',{bubbles:true}));
      p.dispatchEvent(new Event('input',{bubbles:true}));
      document.querySelector('#loginForm').requestSubmit();
      return true;
    })()`);
    const selected = await waitFor(
      () =>
        evaluate(
          "!document.querySelector('#characterSelectForm')?.classList.contains('hidden') && document.querySelector('#selectCharacterName')?.textContent.length > 0",
        ),
    );
    if (!selected)
      throw new Error(
        'login did not reach character selection',
      );
    await evaluate(
      "document.querySelector('#characterSelectForm').requestSubmit()",
    );
    const inGame = await waitFor(() =>
      evaluate(
        "!document.querySelector('#game')?.classList.contains('hidden') && document.querySelector('#accountName')?.textContent.includes('帳號：')",
      ),
    );
    if (!inGame) throw new Error('did not enter the game view');
  };

  const probe = () =>
    evaluate(`(async () => {
      const state = await fetch('/api/state?view=lean', { credentials: 'same-origin' })
        .then((response) => response.json())
        .catch(() => null);
      const adminRoute = await fetch('/admin/observatory.html', { credentials: 'same-origin' })
        .then((response) => response.status)
        .catch(() => -1);
      const quick = document.querySelector('#quickAudio');
      const bgm = document.querySelector('#bgm');
      const admin = document.querySelector('#adminObservatoryLink');
      const prefs = () => { try { return JSON.parse(localStorage.getItem('ro-audio') || '{}'); } catch { return {}; } };
      const audioState = () => (typeof audioPrefs === 'undefined' ? null : audioPrefs);
      const game = document.querySelector('#game');
      game?.classList.remove('hidden');
      const headerRow = document.querySelector('#game header.brand')?.lastElementChild;
      const headerOrder = headerRow
        ? [...headerRow.children].filter((el) => !el.hidden && el.id).map((el) => el.id)
        : [];
      const quickRect = quick?.getBoundingClientRect();
      const lampRect = document.querySelector('#worldLamp')?.getBoundingClientRect();
      const logoutRect = document.querySelector('#logout')?.getBoundingClientRect();
      const controlsLaidOut = Boolean(
        quickRect?.width > 0 && lampRect?.width > 0 && logoutRect?.width > 0,
      );
      const badge = document.querySelector('#controllerBadge');
      const panel = document.querySelector('#canaryPanel');
      const badgeVisible = badge && !badge.hidden;
      const snapshot = {
        adminSurface: state?.account?.adminSurface,
        adminLinkPresent: admin !== null,
        adminRouteStatus: adminRoute,
        speakerIcon: Boolean(quick?.querySelector('.quick-audio-speaker')),
        speakerMutedGlyph: Boolean(quick?.querySelector('.quick-audio-mute')),
        textGone: (quick?.textContent || '').trim() === '',
        iconStateBefore: quick?.dataset.audioState,
        bgmBefore: bgm?.muted,
        prefsBefore: prefs().muted,
        headerOrder,
        controlsLaidOut,
        lampBetweenMuteAndLogout: Boolean(
          quickRect && lampRect && logoutRect &&
          lampRect.left >= quickRect.right - 1 &&
          logoutRect.left >= lampRect.right - 1,
        ),
        muteToLogoutGap: quickRect && logoutRect ? Math.round(logoutRect.left - quickRect.right) : null,
        headerOverflow: headerRow ? headerRow.scrollWidth - headerRow.clientWidth : null,
        docOverflow: document.documentElement.scrollWidth - window.innerWidth,
        automation: {
          panelHidden: panel ? panel.hidden : null,
          badgeHidden: badge ? badge.hidden : null,
          badgeText: badge ? badge.textContent.trim() : null,
          visibleText: badgeVisible ? badge.textContent.trim() : '',
          canaryControlsVisible: Boolean(
            (document.querySelector('#canaryClaim') && !document.querySelector('#canaryClaim').hidden) ||
            (document.querySelector('#canaryRelease') && !document.querySelector('#canaryRelease').hidden),
          ),
        },
      };
      quick.click();
      await new Promise((r) => setTimeout(r, 200));
      snapshot.afterMute = {
        iconState: quick.dataset.audioState,
        ariaPressed: quick.getAttribute('aria-pressed'),
        bgmMuted: bgm.muted,
        sfxMuted: audioState()?.muted === true && audioState()?.soundEnabled === true,
        musicPrefPreserved: audioState()?.musicEnabled === true,
        storedMuted: prefs().muted,
        muteGlyphVisible: getComputedStyle(quick.querySelector('.quick-audio-mute')).display !== 'none',
        waveHidden: getComputedStyle(quick.querySelector('.quick-audio-wave')).display === 'none',
      };
      quick.click();
      await new Promise((r) => setTimeout(r, 200));
      snapshot.afterRestore = {
        iconState: quick.dataset.audioState,
        ariaPressed: quick.getAttribute('aria-pressed'),
        bgmMuted: bgm.muted,
        muted: audioState()?.muted,
        storedMuted: prefs().muted,
      };
      return snapshot;
    })()`);

  const runViewport = async (width, height, mobile) => {
    await call('Emulation.setDeviceMetricsOverride', {
      width,
      height,
      deviceScaleFactor: 1,
      mobile,
    });
    await call('Page.navigate', { url: origin });
    await login();
    return probe();
  };

  result.mobile = await runViewport(390, 844, true);

  result.desktop = await runViewport(1280, 800, false);

  // Task A: confirm the exposed helper maps only the authoritative SERVER_AGENT
  // automation vocabulary to natural Chinese and hides unresolved states.
  result.automationModel = await evaluate(`(() => {
    const fn = window.playerAutomationStatus;
    if (typeof fn !== 'function') return { missing: true };
    const call = (status) => { try { return fn(status); } catch (error) { return 'THREW:' + error.message; } };
    return {
      missing: false,
      allUnknown: call({ available: true, controller: 'OPENKORE', controlOwner: null, ownershipState: null, runtimeState: null, agentMode: null, liveStatus: null }),
      unavailable: call({ available: false }),
      openkore: call({ available: true, controller: 'OPENKORE', agentMode: 'AUTO_FARM', liveStatus: null }),
      unknownOwner: call({ available: true, controller: 'UNKNOWN', agentMode: null, liveStatus: null }),
      farm: call({ available: true, controller: 'SERVER_AGENT', agentMode: 'AUTO_FARM', liveStatus: { phase: 'AUTO_FARM' } }),
      supply: call({ available: true, controller: 'SERVER_AGENT', agentMode: 'AUTO_FARM', liveStatus: { phase: 'SUPPLY' } }),
      navigate: call({ available: true, controller: 'SERVER_AGENT', agentMode: 'AUTO_FARM', liveStatus: { phase: 'RETURN_TO_FARM' } }),
      idle: call({ available: true, controller: 'SERVER_AGENT', agentMode: 'PERSISTENT_IDLE', liveStatus: { phase: 'IDLE' } }),
    };
  })()`);

  // Persistence: mute, reload, resume the same account, confirm the icon stays muted.
  await evaluate(
    "document.querySelector('#quickAudio').dataset.audioState === 'muted' ? true : (document.querySelector('#quickAudio').click(), true)",
  );
  await sleep(300);
  const storedBeforeReload = await evaluate(
    "JSON.parse(localStorage.getItem('ro-audio')||'{}').muted",
  );
  await call('Page.reload', { ignoreCache: true });
  await login();
  result.persistence = await evaluate(`(async () => {
    const quick = document.querySelector('#quickAudio');
    const bgm = document.querySelector('#bgm');
    const muted = JSON.parse(localStorage.getItem('ro-audio')||'{}').muted;
    const restored = { iconState: quick.dataset.audioState, bgmMuted: bgm.muted, storedMuted: muted };
    quick.click();
    await new Promise((r) => setTimeout(r, 200));
    return { storedBeforeReload: ${JSON.stringify(storedBeforeReload)}, ...restored, afterReset: quick.dataset.audioState, bgmAfterReset: bgm.muted };
  })()`);

  const failures = [];
  for (const [name, snapshot] of [
    ['mobile', result.mobile],
    ['desktop', result.desktop],
  ]) {
    if (!snapshot) {
      failures.push(`${name}: no data`);
      continue;
    }
    if (snapshot.adminSurface !== false)
      failures.push(`${name}: adminSurface=${snapshot.adminSurface} for public player`);
    if (snapshot.adminLinkPresent)
      failures.push(`${name}: admin link rendered for public player`);
    if (snapshot.adminRouteStatus !== 404)
      failures.push(`${name}: /admin/ route status ${snapshot.adminRouteStatus}`);
    if (!snapshot.speakerIcon || !snapshot.speakerMutedGlyph || !snapshot.textGone)
      failures.push(`${name}: speaker icon missing`);
    if (snapshot.headerOrder?.join(',') !== 'quickAudio,worldLamp,logout')
      failures.push(
        `${name}: header order is ${snapshot.headerOrder?.join(' -> ') ?? 'missing'}`,
      );
    if (!snapshot.controlsLaidOut)
      failures.push(`${name}: header controls did not lay out`);
    if (!snapshot.lampBetweenMuteAndLogout)
      failures.push(`${name}: server status is not between mute and logout`);
    if (snapshot.muteToLogoutGap !== null && snapshot.muteToLogoutGap < 8)
      failures.push(
        `${name}: mute and logout are not visually separated (${snapshot.muteToLogoutGap}px)`,
      );
    if (snapshot.headerOverflow !== null && snapshot.headerOverflow > 1)
      failures.push(
        `${name}: header row overflows by ${snapshot.headerOverflow}px`,
      );
    if (snapshot.docOverflow > 1)
      failures.push(
        `${name}: page overflows horizontally by ${snapshot.docOverflow}px`,
      );
    const automation = snapshot.automation ?? {};
    if (
      /UNKNOWN|控制來源|擁有權|control_owner|ownership_state|runtime_state|agent_mode|SERVER_AGENT|OPENKORE/.test(
        automation.visibleText ?? '',
      )
    )
      failures.push(
        `${name}: raw automation label exposed to player: ${automation.visibleText}`,
      );
    const playerStatuses = [
      '狀態：自動戰鬥中',
      '狀態：恢復中',
      '狀態：等待復活',
      '狀態：前往補給',
      '狀態：前往掛機地圖',
      '狀態：停止中',
      '狀態：已停止',
      '狀態：任務進行中',
    ];
    if (automation.visibleText && !playerStatuses.includes(automation.visibleText))
      failures.push(
        `${name}: player automation status is not natural Chinese: ${automation.visibleText}`,
      );
    if (automation.panelHidden && !automation.badgeHidden)
      failures.push(`${name}: hidden automation strip still shows its badge`);
    if (snapshot.afterMute?.iconState !== 'muted' || snapshot.afterMute?.ariaPressed !== 'true')
      failures.push(`${name}: mute click did not set muted icon state`);
    if (snapshot.afterMute?.bgmMuted !== true)
      failures.push(`${name}: mute click did not mute BGM`);
    if (snapshot.afterMute?.sfxMuted !== true)
      failures.push(`${name}: mute click did not mute SFX while preserving sound pref`);
    if (!snapshot.afterMute?.muteGlyphVisible || !snapshot.afterMute?.waveHidden)
      failures.push(`${name}: muted glyph state not distinguishable`);
    if (snapshot.afterRestore?.iconState !== 'on' || snapshot.afterRestore?.bgmMuted !== false)
      failures.push(`${name}: second click did not restore audio`);
  }
  const model = result.automationModel;
  if (model?.missing) failures.push('player automation status helper is not exposed');
  else if (model) {
    for (const key of ['allUnknown', 'unavailable', 'openkore', 'unknownOwner'])
      if (model[key] !== null)
        failures.push(
          `unresolved ${key} automation state must hide the strip (got ${JSON.stringify(model[key])})`,
        );
    const expected = {
      farm: '狀態：自動戰鬥中',
      supply: '狀態：前往補給',
      navigate: '狀態：前往掛機地圖',
      idle: '狀態：已停止',
    };
    for (const [key, value] of Object.entries(expected))
      if (model[key] !== value)
        failures.push(
          `automation ${key} label expected ${value}, got ${JSON.stringify(model[key])}`,
        );
  }
  const persistence = result.persistence;
  if (
    persistence?.storedBeforeReload !== true ||
    persistence?.storedMuted !== true ||
    persistence?.iconState !== 'muted' ||
    persistence?.bgmMuted !== true
  )
    failures.push(
      `reload did not preserve mute preference: ${JSON.stringify(persistence)}`,
    );
  if (persistence?.afterReset !== 'on')
    failures.push('mute reset after reload failed');

  result.failures = failures;
  if (failures.length) throw new Error(failures.join('\n'));
  console.log('UI3 LIVE player acceptance: PASS');
  console.log(JSON.stringify(result, null, 2));
} finally {
  try {
    socket?.close();
  } catch {}
  browser.kill();
}
