import { spawn } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const origin = process.env.RO_DEMO_ORIGIN ?? 'http://127.0.0.1:8788';
const chrome = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const profile = mkdtempSync(join(tmpdir(), 'ro-login-ui-'));
const debugPort = 19458;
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

let debuggerReady = false;
for (let attempt = 0; attempt < 40; attempt += 1) {
  try {
    if ((await fetch(`http://127.0.0.1:${debugPort}/json/version`)).ok) {
      debuggerReady = true;
      break;
    }
  } catch {}
  await new Promise((resolve) => setTimeout(resolve, 100));
}
if (!debuggerReady) throw new Error('Chrome debugging endpoint unavailable');

try {
  const target = await fetch(
    `http://127.0.0.1:${debugPort}/json/new?about:blank`,
    { method: 'PUT' },
  ).then((response) => response.json());
  const socket = new WebSocket(target.webSocketDebuggerUrl);
  let requestId = 0;
  const pending = new Map();
  const errors = [];
  socket.onmessage = (event) => {
    const message = JSON.parse(event.data);
    if (message.id && pending.has(message.id)) {
      pending.get(message.id)(message);
      pending.delete(message.id);
    }
    if (message.method === 'Runtime.exceptionThrown')
      errors.push(message.params?.exceptionDetails?.text ?? 'runtime error');
    if (message.method === 'Log.entryAdded' && message.params?.entry?.level === 'error')
      errors.push(message.params.entry.text);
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
    (await call('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true })).result
      .result.value;
  const ready = async () => {
    for (let attempt = 0; attempt < 50; attempt += 1) {
      if (await evaluate("document.querySelector('#loginServerStatus')?.textContent === '伺服器正常'"))
        return;
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    throw new Error('login UI did not become ready');
  };

  await call('Runtime.enable');
  await call('Log.enable');
  await call('Page.enable');
  await call('Emulation.setDeviceMetricsOverride', {
    width: 390,
    height: 844,
    deviceScaleFactor: 1,
    mobile: true,
  });
  await call('Page.navigate', { url: origin });
  await ready();

  const backgrounds = new Set();
  for (let attempt = 0; attempt < 16; attempt += 1) {
    backgrounds.add(
      await evaluate(
        "[...document.querySelector('#auth').classList].find(x=>x.startsWith('login-background-'))",
      ),
    );
    if (backgrounds.size >= 2) break;
    await call('Page.reload', { ignoreCache: true });
    await ready();
  }
  const layout = await evaluate(`(() => {
    const card = document.querySelector('#loginForm').getBoundingClientRect();
    const resources = performance.getEntriesByType('resource').map(x => new URL(x.name).origin);
    return {
      width: innerWidth,
      documentWidth: document.documentElement.scrollWidth,
      cardLeft: card.left,
      cardRight: card.right,
      cardHeight: card.height,
      stageWidth: document.querySelector('.ro-login-stage').getBoundingClientRect().width,
      stageHeight: document.querySelector('.ro-login-stage').getBoundingClientRect().height,
      stageBackground: getComputedStyle(document.querySelector('.ro-login-stage')).backgroundImage,
      server: document.querySelector('#loginServerStatus').textContent,
      serverState: document.querySelector('#loginServerStatus').dataset.state,
      confirmation: document.querySelector('#loginSubmit').textContent.trim(),
      loginButtonWidth: document.querySelector('#loginSubmit').getBoundingClientRect().width,
      loginButtonHeight: document.querySelector('#loginSubmit').getBoundingClientRect().height,
      loginButtonDisabled: document.querySelector('#loginSubmit').disabled,
      legacyOptions: document.querySelectorAll('.ro-login-options').length,
      discordText: (document.querySelector('#discordLoginButton span')?.textContent || '').trim(),
      googleText: (document.querySelector('#googleLoginButton span')?.textContent || '').trim(),
      oauthButtonHeights: [...document.querySelectorAll('.ro-login-oauth-buttons button')].map((button) => button.getBoundingClientRect().height),
      registrationWording: document.querySelector('#loginForm').textContent.includes('建立帳號') && !document.querySelector('.ro-login-oauth-hint')?.textContent.includes('首次登入自動建立帳號'),
      serverValue: document.querySelector('#loginForm input[name=server]')?.value,
      duplicateLogoCount: document.querySelectorAll('.classic-logo').length,
      loginSexCount: document.querySelectorAll('#loginForm [name=sex]').length,
      createSexCount: document.querySelectorAll('#characterForm [name=createSex]').length,
      createJobCount: document.querySelectorAll('#characterForm [name=targetJob]').length,
      createJobValues: [...document.querySelectorAll('#characterForm [name=targetJob]')].map(
        (input) => input.value,
      ),
      defaultTargetJob: document.querySelector('#characterForm [name=targetJob]:checked')?.value,
      hairInputType: document.querySelector('#hair').type,
      hairColorInputType: document.querySelector('#hairColor').type,
      appearanceButtonCount: document.querySelectorAll('#characterForm .appearance-stepper button').length,
      musicControlType: document.querySelector('#authAudio')?.type,
      musicAudioState: document.querySelector('#authAudio')?.dataset.audioState,
      musicLegacyControls: document.querySelectorAll('#authMusicToggle, #authMusicVolume').length,
      physicalMusicVolume: document.querySelector('#bgm').volume,
      combatSoundRequestCount: performance.getEntriesByType('resource').filter(
        (entry) => entry.name.includes('/ro/client/sfx/official/'),
      ).length,
      crossOriginResources: resources.filter(x => x !== location.origin),
    };
  })()`);
  const femalePreview = await evaluate(`(() => {
    const female = document.querySelector('[name=createSex][value=F]');
    female.checked = true;
    female.dispatchEvent(new Event('change', { bubbles: true }));
    return document.querySelector('#createPaperdoll').getAttribute('src');
  })()`);
  const appearanceControls = await evaluate(`(() => {
    document.querySelector('#hairNext').click();
    document.querySelector('#hairColorPrev').click();
    return {
      hair: document.querySelector('#hair').value,
      hairLabel: document.querySelector('#hairValue').textContent,
      hairColor: document.querySelector('#hairColor').value,
      hairColorLabel: document.querySelector('#hairColorValue').textContent,
      paperdoll: document.querySelector('#createPaperdoll').getAttribute('src'),
      previousAsset: getComputedStyle(document.querySelector('#hairPrev')).backgroundImage,
      nextAsset: getComputedStyle(document.querySelector('#hairNext')).backgroundImage,
    };
  })()`);
  const screenshot = await call('Page.captureScreenshot', {
    format: 'png',
    captureBeyondViewport: false,
  });
  writeFileSync('tmp/login-ui-mobile.png', Buffer.from(screenshot.result.data, 'base64'));
  const missingCharacterRecovery = await evaluate(`(async () => {
    const originalFetch = window.fetch;
    window.fetch = async (input, options) => {
      const path = new URL(typeof input === 'string' ? input : input.url, location.href).pathname;
      if (path === '/api/session') return new Response(JSON.stringify({account:{username:'stale_session',sex:'F',characterName:'StaleCharacter'}}),{status:200,headers:{'content-type':'application/json'}});
      if (path === '/api/preferences') return new Response(JSON.stringify({preferences:{musicEnabled:true,soundEnabled:true,musicVolume:20,soundVolume:35}}),{status:200,headers:{'content-type':'application/json'}});
      return originalFetch(input, options);
    };
    try {
      await enter();
      return {
        characterFormVisible: !document.querySelector('#characterForm').classList.contains('hidden'),
        selectVisible: !document.querySelector('#characterSelectForm').classList.contains('hidden'),
        selectState: document.querySelector('#characterSelectForm').dataset.state,
        emptySlotVisible: !document.querySelector('#emptyCharacterSlot').hidden,
        createVisible: !document.querySelector('#selectCreate').hidden,
        enterHidden: document.querySelector('#selectEnter').hidden,
        releaseHidden: document.querySelector('#selectRelease').hidden,
        selectedSex: document.querySelector('[name=createSex]:checked')?.value,
        message: document.querySelector('#characterError').textContent,
      };
    } finally {
      window.fetch = originalFetch;
    }
  })()`);
  const characterSelectDeferredLoads = await evaluate(`(async () => {
    const originalFetch = window.fetch;
    const requestedPaths = [];
    performance.clearResourceTimings();
    window.fetch = async (input, options) => {
      const path = new URL(typeof input === 'string' ? input : input.url, location.href).pathname;
      requestedPaths.push(path);
      if (path === '/api/session') return new Response(JSON.stringify({account:{username:'select_session',sex:'M',characterId:1,characterName:'MobileHero',classId:0,hair:1,hairColor:0,baseLevel:1,jobLevel:1},character:{baseExp:1,jobExp:1,zeny:0,str:1,agi:1,vit:1,int:1,dex:1,luk:1,hp:40,maxHp:40,sp:11,maxSp:11,map:'prontera'}}),{status:200,headers:{'content-type':'application/json'}});
      if (path === '/api/health') return new Response(JSON.stringify({ok:true}),{status:200,headers:{'content-type':'application/json'}});
      if (path === '/api/preferences') return new Response(JSON.stringify({preferences:{musicEnabled:true,soundEnabled:true,musicVolume:20,soundVolume:35}}),{status:200,headers:{'content-type':'application/json'}});
      return originalFetch(input, options);
    };
    try {
      await enter();
      return {
        characterSelectVisible: !document.querySelector('#characterSelectForm').classList.contains('hidden'),
        requestedPaths,
        gameAssetRequests: performance.getEntriesByType('resource').filter(
          (entry) => entry.name.includes('/ro/client/sfx/official/') || entry.name.includes('/ro/client/damage/'),
        ).length,
        error: null,
      };
    } catch (error) {
      return {
        characterSelectVisible: !document.querySelector('#characterSelectForm').classList.contains('hidden'),
        requestedPaths,
        error: String(error && error.message ? error.message : error),
      };
    } finally {
      window.fetch = originalFetch;
    }
  })()`);
  const pass =
    backgrounds.size >= 2 &&
    [...backgrounds].every((background) =>
      /^login-background-lofi-(0[1-9]|10)$/.test(background),
    ) &&
    layout.documentWidth <= layout.width &&
    layout.cardLeft >= 0 &&
    layout.cardRight <= layout.width &&
    layout.cardHeight <= 844 &&
    layout.stageWidth > 0 &&
    Math.abs(layout.stageWidth / layout.stageHeight - 280 / 105) < 0.02 &&
    !String(layout.stageBackground).includes('win_login.png') &&
    layout.server === '伺服器正常' &&
    layout.serverState === 'ok' &&
    layout.confirmation === '登入' &&
    layout.loginButtonWidth >= 48 &&
    layout.loginButtonHeight >= 18 &&
    layout.legacyOptions === 0 &&
    layout.discordText === 'Discord 登入' &&
    layout.googleText === 'Google 登入' &&
    layout.oauthButtonHeights.length === 2 &&
    layout.oauthButtonHeights.every((height) => height >= 44) &&
    layout.registrationWording === false &&
    layout.serverValue === 'ghost-island' &&
    layout.loginButtonDisabled === false &&
    layout.duplicateLogoCount === 0 &&
    layout.loginSexCount === 0 &&
    layout.createSexCount === 2 &&
    layout.createJobCount === 10 &&
    layout.createJobValues.join(',') ===
      'swordman,mage,archer,acolyte,merchant,thief,supernovice,taekwon,gunslinger,ninja' &&
    layout.defaultTargetJob === undefined &&
    layout.hairInputType === 'hidden' &&
    layout.hairColorInputType === 'hidden' &&
    layout.appearanceButtonCount === 4 &&
    layout.musicControlType === 'button' &&
    ['on', 'muted'].includes(layout.musicAudioState) &&
    layout.musicLegacyControls === 0 &&
    Math.abs(layout.physicalMusicVolume - 0.1) < 0.001 &&
    layout.combatSoundRequestCount === 40 &&
    femalePreview.includes('novice-female-hair-1.png') &&
    appearanceControls.hair === '2' &&
    appearanceControls.hairLabel === '2 / 42' &&
    appearanceControls.hairColor === '8' &&
    appearanceControls.hairColorLabel === '9 / 9' &&
    appearanceControls.paperdoll.includes('novice-female-hair-2.png') &&
    appearanceControls.previousAsset === 'none' &&
    appearanceControls.nextAsset === 'none' &&
    missingCharacterRecovery.characterFormVisible === false &&
    missingCharacterRecovery.selectVisible === true &&
    missingCharacterRecovery.selectState === 'empty' &&
    missingCharacterRecovery.emptySlotVisible === true &&
    missingCharacterRecovery.createVisible === true &&
    missingCharacterRecovery.enterHidden === true &&
    missingCharacterRecovery.releaseHidden === true &&
    missingCharacterRecovery.selectedSex === 'F' &&
    characterSelectDeferredLoads.characterSelectVisible === true &&
    !characterSelectDeferredLoads.requestedPaths.includes('/api/characters') &&
    !characterSelectDeferredLoads.requestedPaths.includes('/api/state') &&
    !characterSelectDeferredLoads.requestedPaths.includes('/api/events') &&
    !characterSelectDeferredLoads.requestedPaths.includes('/api/social') &&
    characterSelectDeferredLoads.gameAssetRequests === 0 &&
    layout.crossOriginResources.length === 0 &&
    errors.length === 0;
  console.log(
    JSON.stringify(
      {
        result: pass ? 'LOGIN_UI_PASS' : 'LOGIN_UI_FAIL',
        backgrounds: [...backgrounds],
        mobile: layout,
        femalePreview,
        appearanceControls,
        missingCharacterRecovery,
        characterSelectDeferredLoads,
        screenshot: 'tmp/login-ui-mobile.png',
        errors,
      },
      null,
      2,
    ),
  );
  if (!pass) throw new Error('login UI validation failed');
  await call('Browser.close');
} finally {
  browser.unref();
}
