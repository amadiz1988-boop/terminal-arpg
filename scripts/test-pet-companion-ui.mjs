import { spawn } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const origin = process.env.RO_DEMO_ORIGIN ?? 'http://127.0.0.1:8788';
const requestedRendererSource = new URL(origin).searchParams.get('petRendererSource');
const expectedRendererSource = ['local-v1', 'grok-preview', 'grok-v1'].includes(requestedRendererSource)
  ? requestedRendererSource
  : 'grok-v1';
const screenshotVariant = expectedRendererSource === 'local-v1' ? '' : `-${expectedRendererSource}`;
// Bulbasaur is rebuilt as ro-style-v2 for every renderer source.
const expectedBulbasaurIdlePath = '/assets/pets/bulbasaur/ro-v2/idle.webp';
const fixture = JSON.parse(
  await readFile(
    '.local/ro-stack/multiplayer-test-v2-credentials.json',
    'utf8',
  ),
);
const profile = mkdtempSync(join(tmpdir(), 'ro-pet-companion-ui-'));
const port = 19691;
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
const sleep = (milliseconds) =>
  new Promise((resolve) => setTimeout(resolve, milliseconds));

async function waitFor(read, predicate = Boolean, timeout = 30_000) {
  const deadline = Date.now() + timeout;
  let value;
  while (Date.now() < deadline) {
    value = await read();
    if (predicate(value)) return value;
    await sleep(100);
  }
  throw new Error(`wait timed out: ${JSON.stringify(value)}`);
}

let socket;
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
  socket = new WebSocket(target.webSocketDebuggerUrl);
  const pending = new Map();
  const errors = [];
  let requestId = 0;
  socket.onmessage = (event) => {
    const message = JSON.parse(event.data);
    if (message.id && pending.has(message.id)) {
      pending.get(message.id)(message);
      pending.delete(message.id);
    }
    if (message.method === 'Runtime.exceptionThrown')
      errors.push(message.params?.exceptionDetails?.text ?? 'runtime error');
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
    (
      await call('Runtime.evaluate', {
        expression,
        awaitPromise: true,
        returnByValue: true,
      })
    ).result.result.value;

  await call('Runtime.enable');
  await call('Page.enable');
  await call('Emulation.setEmulatedMedia', {
    features: [{ name: 'prefers-reduced-motion', value: 'no-preference' }],
  });
  await call('Emulation.setDeviceMetricsOverride', {
    width: 1280,
    height: 900,
    deviceScaleFactor: 1,
    mobile: false,
  });
  await call('Page.navigate', { url: origin });
  await waitFor(() =>
    evaluate(
      "typeof document.querySelector('#loginForm')?.onsubmit === 'function'",
    ),
  );
  await evaluate(`(() => {
    document.querySelector('#username').value='jobtest_thief';
    document.querySelector('#password').value=${JSON.stringify(fixture.password)};
    document.querySelector('#loginForm').requestSubmit();
  })()`);
  await waitFor(() =>
    evaluate(
      "!document.querySelector('#characterSelectForm')?.classList.contains('hidden')",
    ),
  );
  await evaluate(
    "document.querySelector('#characterSelectForm').requestSubmit()",
  );
  await waitFor(() =>
    evaluate("!document.querySelector('#game')?.classList.contains('hidden')"),
  );
  await waitFor(() =>
    evaluate("document.querySelector('.pet-companion')?.dataset.anchor"),
  );
  const originalPreferences = await evaluate(
    "fetch('/api/preferences').then(response=>response.json()).then(data=>data.preferences)",
  );
  await evaluate(`window.PetCompanionSettings.update({
    pet_companion_enabled:true,
    pet_companion_species:'bulbasaur',
    pet_companion_size:72,
    pet_activity_level:'normal',
    pet_idle_sleep_enabled:true,
    pet_reduce_activity_in_log:true
  },'user')`);
  await sleep(350);
  await evaluate(`(() => {
    const control=document.querySelector('#petCompanionToggle');
    control.checked=false;
    control.dispatchEvent(new Event('change',{bubbles:true}));
  })()`);
  await sleep(80);
  const suspended = await evaluate(`(() => ({
    hidden:document.querySelector('#petCompanion').hidden,
    state:window.__petCompanionTest.readState(),
    startPresent:!!document.querySelector('#start')
  }))()`);
  await evaluate(`(() => {
    const control=document.querySelector('#petCompanionToggle');
    control.checked=true;
    control.dispatchEvent(new Event('change',{bubbles:true}));
  })()`);
  const resumed = await waitFor(
    () => evaluate(`(() => ({
      hidden:document.querySelector('#petCompanion').hidden,
      state:window.__petCompanionTest.readState()
    }))()`),
    (value) => !value.hidden && value.state.listenersAttached,
  );
  const sizeChecks = [];
  for (const [size, expectedMode] of [
    [72, 'normal'],
    [88, 'normal'],
    [104, 'normal'],
    [200, 'normal'],
    [300, 'large'],
    [500, 'large'],
    [800, 'showcase'],
    [1200, 'showcase'],
  ]) {
    await evaluate(`(() => {
      const control=document.querySelector('#petCompanionSize');
      control.value='${size}';
      control.dispatchEvent(new Event('input',{bubbles:true}));
    })()`);
    await sleep(180);
    await evaluate("window.__petCompanionTest.placeAtTargetForTest()");
    await evaluate("window.__petCompanionTest.setAnimationForTest('idle')");
    sizeChecks.push(
      await evaluate(`(() => {
        const sprite=document.querySelector('.pet-sprite');
        const style=getComputedStyle(sprite);
        const pet=document.querySelector('.pet-companion');
        const rect=pet.getBoundingClientRect();
        const hitbox=getComputedStyle(document.querySelector('.pet-hitbox'));
        const state=window.__petCompanionTest.readState();
        const start=document.querySelector('#start').getBoundingClientRect();
        const gameRect=document.querySelector('#game').getBoundingClientRect();
        const focalCenter=rect.left+rect.width/2;
        const withinGameContent=pet.dataset.petSizeMode==='showcase'
          ? focalCenter>=gameRect.left&&focalCenter<=gameRect.right
          : rect.left>=gameRect.left-1&&rect.right<=gameRect.right+1;
        return {requested:${size},expectedMode:'${expectedMode}',width:parseFloat(style.width),height:parseFloat(style.height),rendererSource:pet.dataset.petRendererSource,mode:pet.dataset.petSizeMode,dock:pet.dataset.petDock,opacity:parseFloat(getComputedStyle(document.querySelector('.pet-facing')).opacity),hitboxWidth:parseFloat(hitbox.width),partialOut:rect.left<0||rect.right>innerWidth||rect.top<0||rect.bottom>innerHeight,focalCenterVisible:focalCenter>=0&&focalCenter<=innerWidth,withinGameContent,gameLeft:gameRect.left,gameRight:gameRect.right,petLeft:rect.left,petRight:rect.right,hardOverlap:state.hardOverlap,noteVisible:!document.querySelector('#petShowcaseSizeNote').hidden,primaryControlProtected:!document.elementFromPoint(start.left+start.width/2,start.top+start.height/2)?.closest('#petCompanion')};
      })()`),
    );
    if ([72, 88, 104].includes(size)) {
      const comparisonShot = await call('Page.captureScreenshot', {
        format: 'png',
        captureBeyondViewport: false,
      });
      await writeFile(
        `tmp/pet-ab-desktop-${size}${screenshotVariant}.png`,
        Buffer.from(comparisonShot.result.data, 'base64'),
      );
    }
    if (size === 1200) {
      const showcaseShot = await call('Page.captureScreenshot', {
        format: 'png',
        captureBeyondViewport: false,
      });
      await writeFile(
        `tmp/pet-size-aware-desktop-1200${screenshotVariant}.png`,
        Buffer.from(showcaseShot.result.data, 'base64'),
      );
    }
  }
  const showcaseSuppression = await evaluate(`(() => {
    const hook=window.__petCompanionTest;
    hook.resetBehaviorMetrics();
    for(let index=0;index<6;index+=1) hook.followForTest('dynamic',false);
    return hook.readState().behaviorMetrics;
  })()`);
  await evaluate("window.PetCompanionSettings.update({pet_companion_size:300},'user')");
  await sleep(180);
  const largeSuppression = await evaluate(`(() => {
    const hook=window.__petCompanionTest;
    hook.placeAtTargetForTest();
    hook.resetBehaviorMetrics();
    for(let index=0;index<6;index+=1) hook.followForTest('dynamic',false);
    return hook.readState().behaviorMetrics;
  })()`);
  await evaluate("window.__petCompanionTest.setInteractionFadeForTest(true)");
  await sleep(220);
  const interactionFade = await evaluate(`({
    retreating:window.__petCompanionTest.readState().retreating,
    opacity:parseFloat(getComputedStyle(document.querySelector('.pet-facing')).opacity)
  })`);
  await evaluate("window.PetCompanionSettings.update({pet_companion_size:72},'user')");
  await sleep(180);
  const activityChecks = {};
  for (const level of ['quiet', 'normal', 'lively']) {
    activityChecks[level] = await evaluate(`(() => {
      const control=document.querySelector('#petActivityLevel');
      control.value='${level}';
      control.dispatchEvent(new Event('change',{bubbles:true}));
      const hook=window.__petCompanionTest;
      return {
        profile:hook.readState().activityProfile,
        distance60:hook.movementForDistance(60,false),
        distance250:hook.movementForDistance(250,false),
        ambient:hook.readState().ambientTimerActive
      };
    })()`);
  }
  const fallbackChecks = await evaluate(`(() => {
    const hook=window.__petCompanionTest;
    const pet=document.querySelector('.pet-companion');
    const read=()=>({animation:pet.dataset.petAnimation,renderer:pet.dataset.petRenderer,fallback:pet.dataset.petFallback});
    hook.setAnimationForTest('run'); const run=read();
    hook.setAnimationForTest('pant'); const pant=read();
    hook.setAnimationForTest('sleep'); const sleep=read();
    hook.setAnimationForTest('idle'); const idle=read();
    return {run,pant,sleep,idle};
  })()`);
  const speciesChecks = await evaluate(`(async () => {
    const control=document.querySelector('#petCompanionSpecies');
    const pet=document.querySelector('.pet-companion');
    const sprite=document.querySelector('.pet-sprite');
    const shadow=document.querySelector('.pet-shadow');
    const label=control.closest('label').childNodes[0].textContent.trim();
    control.value='terasoid';
    control.dispatchEvent(new Event('change',{bubbles:true}));
    window.__petCompanionTest.setAnimationForTest('idle');
    window.__petCompanionTest.setInactiveFor(31000);
    const restingFrameStart=getComputedStyle(sprite).backgroundPositionX;
    await new Promise(resolve=>setTimeout(resolve,180));
    const restingFrameEnd=getComputedStyle(sprite).backgroundPositionX;
    const reused={};
    for(const animation of ['walk','run','pant','sleep']){
      window.__petCompanionTest.setAnimationForTest(animation);
      reused[animation]={
        renderer:pet.dataset.petRenderer,
        fallback:pet.dataset.petFallback,
        image:getComputedStyle(sprite).backgroundImage,
        animationName:getComputedStyle(sprite).animationName
      };
    }
    window.__petCompanionTest.setAnimationForTest('idle');
    const terasoid={
      label,
      species:pet.dataset.petSpecies,
      aria:pet.getAttribute('aria-label'),
      image:getComputedStyle(sprite).backgroundImage,
      shadow:getComputedStyle(shadow).display,
      resting:pet.dataset.resting,
      animationName:getComputedStyle(sprite).animationName,
      restingFrameStart,
      restingFrameEnd,
      reused
    };
    control.value='bulbasaur';
    control.dispatchEvent(new Event('change',{bubbles:true}));
    window.__petCompanionTest.setAnimationForTest('idle');
    const bulbasaur={
      species:pet.dataset.petSpecies,
      aria:pet.getAttribute('aria-label'),
      image:getComputedStyle(sprite).backgroundImage,
      shadow:getComputedStyle(shadow).display
    };
    return {terasoid,bulbasaur};
  })()`);
  await call('Emulation.setEmulatedMedia', {
    features: [{ name: 'prefers-reduced-motion', value: 'reduce' }],
  });
  const reducedMotionSpeciesCheck = await evaluate(`(async () => {
    const control=document.querySelector('#petCompanionSpecies');
    const sprite=document.querySelector('.pet-sprite');
    control.value='terasoid';
    control.dispatchEvent(new Event('change',{bubbles:true}));
    window.__petCompanionTest.setAnimationForTest('idle');
    const first=getComputedStyle(sprite).backgroundPositionX;
    await new Promise(resolve=>setTimeout(resolve,180));
    return {
      reduced:matchMedia('(prefers-reduced-motion: reduce)').matches,
      animationName:getComputedStyle(sprite).animationName,
      first,
      second:getComputedStyle(sprite).backgroundPositionX
    };
  })()`);
  const reducedMotionWalkCheck = await evaluate(`(async () => {
    const hook=window.__petCompanionTest;
    const destination=hook.readState();
    hook.setPositionForTest(destination.targetX-220,destination.targetY);
    const start=hook.readState();
    hook.followForTest('test',true);
    const immediate=hook.readState();
    await new Promise(resolve=>setTimeout(resolve,220));
    const progressing=hook.readState();
    const total=Math.hypot(progressing.targetX-start.x,progressing.targetY-start.y);
    const travelled=Math.hypot(progressing.x-start.x,progressing.y-start.y);
    return {
      animation:immediate.animation,
      immediateJump:Math.hypot(immediate.x-start.x,immediate.y-start.y),
      travelled,
      total,
      stillMoving:progressing.rafActive
    };
  })()`);
  await evaluate("window.__petCompanionTest.placeAtTargetForTest()");
  await call('Emulation.setEmulatedMedia', {
    features: [{ name: 'prefers-reduced-motion', value: 'no-preference' }],
  });
  await evaluate(`(() => {
    const control=document.querySelector('#petCompanionSpecies');
    control.value='bulbasaur';
    control.dispatchEvent(new Event('change',{bubbles:true}));
  })()`);
  const sleepDisabled = await evaluate(`(() => {
    window.PetCompanionSettings.update({pet_idle_sleep_enabled:false},'user');
    window.__petCompanionTest.setAnimationForTest('idle');
    window.__petCompanionTest.setInactiveFor(91000);
    return window.__petCompanionTest.readState().animation;
  })()`);
  await evaluate(`window.PetCompanionSettings.update({
    pet_companion_enabled:true,
    pet_companion_species:'bulbasaur',
    pet_companion_size:72,
    pet_activity_level:'normal',
    pet_idle_sleep_enabled:true,
    pet_reduce_activity_in_log:true
  },'user')`);

  const readPet = () =>
    evaluate(`(() => {
      const pet=document.querySelector('.pet-companion');
      const rect=pet.getBoundingClientRect();
      return {anchor:pet.dataset.anchor,animation:pet.dataset.animation,
        resting:pet.dataset.resting,x:rect.x,y:rect.y,width:rect.width,height:rect.height,
        count:document.querySelectorAll('.pet-companion').length};
    })()`);
  const switchPanel = async (tab, anchor) => {
    const before = await readPet();
    await evaluate(`document.querySelector('[data-tab="${tab}"]').click()`);
    await sleep(40);
    const during = await readPet();
    const after = await waitFor(
      readPet,
      (value) => value.anchor === anchor && value.animation === 'idle',
      20_000,
    );
    return { before, during, after };
  };

  const status = await switchPanel('character', 'status');
  const skills = await switchPanel('skills', 'skills');
  const equipment = await switchPanel('equipment', 'equipment');
  const samePetAcrossPanels =
    status.after.count === 1 &&
    skills.after.count === 1 &&
    equipment.after.count === 1;
  const equipmentDidNotTeleport =
    equipment.during.animation === 'walk' ||
    equipment.during.animation === 'run' ||
    (Math.abs(equipment.during.x - equipment.after.x) < 1 &&
      Math.abs(equipment.before.x - equipment.after.x) < 80);

  await evaluate(`(() => {
    document.querySelector('[data-tab="hunt"]').click();
    const log=document.querySelector('#log');
    log.scrollIntoView({block:'center'});
    log.dispatchEvent(new WheelEvent('wheel',{deltaY:120,bubbles:true}));
  })()`);
  const logFollow = await waitFor(
    readPet,
    (value) => value.anchor === 'combat-log' && value.animation === 'idle',
    10_000,
  );
  const logActivityReduction = await evaluate(`(() => {
    const hook=window.__petCompanionTest;
    window.PetCompanionSettings.update({pet_activity_level:'lively',pet_reduce_activity_in_log:true},'user');
    hook.setAnimationForTest('idle');
    hook.runAmbientForTest();
    const reduced=hook.readState().animation;
    window.PetCompanionSettings.update({pet_reduce_activity_in_log:false},'user');
    hook.setAnimationForTest('idle');
    hook.runAmbientForTest();
    const active=hook.readState().animation;
    window.PetCompanionSettings.update({pet_activity_level:'normal',pet_reduce_activity_in_log:true},'user');
    hook.setAnimationForTest('idle');
    return {reduced,active};
  })()`);
  await sleep(600);

  await evaluate(`(() => {
    const log=document.querySelector('#log');
    log.scrollTop=0;
    log.dispatchEvent(new WheelEvent('wheel',{deltaY:900,bubbles:true}));
    log.scrollTop=log.scrollHeight;
  })()`);
  await sleep(40);
  await evaluate(`(() => {
    const hook=window.__petCompanionTest;
    const destination=hook.readState();
    hook.setPositionForTest(destination.targetX-220,destination.targetY);
    hook.followForTest('test',true);
  })()`);
  await sleep(40);
  const fastScrollRun = await readPet();
  await evaluate("window.__petCompanionTest.placeAtTargetForTest()");
  await evaluate("window.__petCompanionTest.setAnimationForTest('pant')");
  const pant = await readPet();
  await evaluate("window.__petCompanionTest.setAnimationForTest('idle')");

  const inactivity = await evaluate(`(() => {
    window.__petCompanionTest.setInactiveFor(31000);
    const resting=document.querySelector('.pet-companion').dataset.resting;
    window.__petCompanionTest.setInactiveFor(91000);
    const sleeping=document.querySelector('.pet-companion').dataset.animation;
    window.dispatchEvent(new PointerEvent('pointerdown',{bubbles:true}));
    const wake=document.querySelector('.pet-companion').dataset.animation;
    return {resting,sleeping,wake};
  })()`);
  await sleep(800);
  await evaluate("document.querySelector('.pet-companion').click()");
  const clickReaction = await evaluate(`({
    animation:document.querySelector('.pet-companion').dataset.animation,
    message:document.querySelector('.pet-reaction-message').textContent,
    visible:!document.querySelector('.pet-reaction-message').hidden
  })`);

  const originalControls = await evaluate(`({
    activePanel:document.querySelector('.panel.active')?.id,
    startPresent:!!document.querySelector('#start'),
    stopPresent:!!document.querySelector('#stop'),
    startEnabled:!document.querySelector('#start').disabled,
    stopEnabled:!document.querySelector('#stop').disabled,
    minimap:!!document.querySelector('#minimap'),
    logHasContent:document.querySelector('#log').textContent.length>0
  })`);
  const desktopShot = await call('Page.captureScreenshot', {
    format: 'png',
    captureBeyondViewport: false,
  });
  await writeFile(
    `tmp/pet-companion-desktop${screenshotVariant}.png`,
    Buffer.from(desktopShot.result.data, 'base64'),
  );

  await call('Emulation.setDeviceMetricsOverride', {
    width: 390,
    height: 844,
    deviceScaleFactor: 1,
    mobile: true,
  });
  const mobileSizeChecks = [];
  for (const [size, expectedMode] of [
    [64, 'normal'],
    [72, 'normal'],
    [88, 'normal'],
    [160, 'normal'],
    [300, 'normal'],
    [500, 'normal'],
    [880, 'normal'],
  ]) {
    await evaluate(`window.PetCompanionSettings.update({pet_companion_size:${size}},'user')`);
    await sleep(180);
    await evaluate("window.__petCompanionTest.placeAtTargetForTest()");
    mobileSizeChecks.push(await evaluate(`(() => {
      const pet=document.querySelector('.pet-companion');
      const rect=pet.getBoundingClientRect();
      const hitbox=document.querySelector('.pet-hitbox');
      const sprite=document.querySelector('.pet-sprite');
      const spriteStyle=getComputedStyle(sprite);
      return {size:${size},expectedSize:${Math.min(size, 160)},expectedMode:'${expectedMode}',mode:pet.dataset.petSizeMode,dock:pet.dataset.petDock,animation:pet.dataset.animation,renderer:pet.dataset.petRenderer,rendererSource:pet.dataset.petRendererSource,spriteSize:parseFloat(spriteStyle.width),spriteDisplay:spriteStyle.display,spriteVisibility:spriteStyle.visibility,spriteOpacity:parseFloat(spriteStyle.opacity),spriteImage:spriteStyle.backgroundImage,spritePosition:spriteStyle.backgroundPosition,spriteBackgroundSize:spriteStyle.backgroundSize,petOpacity:parseFloat(getComputedStyle(pet).opacity),left:rect.left,right:rect.right,top:rect.top,bottom:rect.bottom,hitboxWidth:parseFloat(getComputedStyle(hitbox).width),partialOut:rect.left<0||rect.right>innerWidth||rect.top<0||rect.bottom>750,focalCenterVisible:rect.left+rect.width/2>=0&&rect.left+rect.width/2<=innerWidth,pageWidth:document.documentElement.scrollWidth,bottomProtected:!document.elementFromPoint(195,820)?.closest('#petCompanion')};
    })()`));
    if ([64, 72, 88].includes(size)) {
      await sleep(500);
      const comparisonShot = await call('Page.captureScreenshot', {
        format: 'png',
        captureBeyondViewport: false,
      });
      await writeFile(
        `tmp/pet-ab-mobile-${size}${screenshotVariant}.png`,
        Buffer.from(comparisonShot.result.data, 'base64'),
      );
    }
    if (size === 880) {
      const showcaseShot = await call('Page.captureScreenshot', {
        format: 'png',
        captureBeyondViewport: false,
      });
      await writeFile(
        `tmp/pet-size-aware-mobile-880${screenshotVariant}.png`,
        Buffer.from(showcaseShot.result.data, 'base64'),
      );
    }
  }
  await evaluate(
    "window.PetCompanionSettings.update({pet_companion_size:104},'user')",
  );
  await evaluate(`(() => {
    document.querySelector('[data-tab="inventory"]').click();
    window.scrollTo(0,document.documentElement.scrollHeight);
  })()`);
  const mobile = await waitFor(
    () =>
      evaluate(`(() => {
        const pet=document.querySelector('.pet-companion');
        const rect=pet.getBoundingClientRect();
        const controls=[...document.querySelectorAll('button,input,select,textarea,.equip-slot')]
          .filter(element=>!element.closest('#petCompanion'))
          .map(element=>element.getBoundingClientRect())
          .filter(item=>item.width&&item.height&&item.bottom>0&&item.top<innerHeight);
        const overlap=controls.reduce((sum,item)=>sum+Math.max(0,Math.min(rect.right,item.right)-Math.max(rect.left,item.left))*Math.max(0,Math.min(rect.bottom,item.bottom)-Math.max(rect.top,item.top)),0);
        return {anchor:pet.dataset.anchor,animation:pet.dataset.animation,
          left:rect.left,right:rect.right,top:rect.top,bottom:rect.bottom,
          width:document.documentElement.scrollWidth,viewport:innerWidth,overlap,
          spriteSize:parseFloat(getComputedStyle(document.querySelector('.pet-sprite')).width)};
      })()`),
    (value) => value.anchor === 'inventory' && value.animation === 'idle',
    10_000,
  );
  const mobileShot = await call('Page.captureScreenshot', {
    format: 'png',
    captureBeyondViewport: false,
  });
  await writeFile(
    `tmp/pet-companion-mobile${screenshotVariant}.png`,
    Buffer.from(mobileShot.result.data, 'base64'),
  );
  const mobileMaximum = await evaluate(`(() => {
    window.PetCompanionSettings.update({pet_companion_size:1200},'user');
    const pet=document.querySelector('.pet-companion');
    const hitbox=document.querySelector('.pet-hitbox');
    return {
      spriteSize:parseFloat(getComputedStyle(document.querySelector('.pet-sprite')).width),
      petPointerEvents:getComputedStyle(pet).pointerEvents,
      hitboxWidth:parseFloat(getComputedStyle(hitbox).width),
      hitboxPointerEvents:getComputedStyle(hitbox).pointerEvents
    };
  })()`);
  await evaluate("window.PetCompanionSettings.update({pet_companion_size:104},'user')");
  await evaluate(`(() => {
    document.querySelector('[data-tab="system"]').click();
    const control=document.querySelector('#petCompanionToggle');
    control.checked=false;
    control.dispatchEvent(new Event('change',{bubbles:true}));
  })()`);
  await sleep(80);
  const mobileDisabled = await evaluate(`(() => ({
    hidden:document.querySelector('#petCompanion').hidden,
    listeners:window.__petCompanionTest.readState().listenersAttached,
    pageWidth:document.documentElement.scrollWidth,
    viewportWidth:innerWidth
  }))()`);
  await evaluate(`(() => {
    const control=document.querySelector('#petCompanionToggle');
    control.checked=true;
    control.dispatchEvent(new Event('change',{bubbles:true}));
  })()`);
  const mobileResumed = await waitFor(
    () => evaluate(`(() => ({
      hidden:document.querySelector('#petCompanion').hidden,
      listeners:window.__petCompanionTest.readState().listenersAttached,
      size:parseFloat(getComputedStyle(document.querySelector('.pet-sprite')).width)
    }))()`),
    (value) => !value.hidden && value.listeners,
  );
  const settingsShot = await call('Page.captureScreenshot', {
    format: 'png',
    captureBeyondViewport: false,
  });
  await writeFile(
    `tmp/pet-settings-mobile${screenshotVariant}.png`,
    Buffer.from(settingsShot.result.data, 'base64'),
  );
  await sleep(350);
  const persistedPreferences = await evaluate(
    "fetch('/api/preferences').then(response=>response.json()).then(data=>data.preferences)",
  );
  const maximumPersisted = await evaluate(`fetch('/api/preferences', {
    method:'POST',
    headers:{'content-type':'application/json'},
    body:JSON.stringify({...${JSON.stringify(originalPreferences)},petCompanionSize:1200})
  }).then(response=>response.json()).then(data=>data.preferences.petCompanionSize)`);

  const pass =
    status.after.anchor === 'status' &&
    skills.after.anchor === 'skills' &&
    equipment.after.anchor === 'equipment' &&
    equipmentDidNotTeleport &&
    samePetAcrossPanels &&
    logFollow.anchor === 'combat-log' &&
    fastScrollRun.animation === 'run' &&
    pant.animation === 'pant' &&
    inactivity.resting === 'true' &&
    inactivity.sleeping === 'sleep' &&
    inactivity.wake === 'idle' &&
    clickReaction.animation === 'happy' &&
    clickReaction.visible &&
    originalControls.startPresent &&
    originalControls.stopPresent &&
    (originalControls.startEnabled || originalControls.stopEnabled) &&
    originalControls.minimap &&
    originalControls.logHasContent &&
    mobile.width <= mobile.viewport &&
    mobile.left >= 0 &&
    mobile.right <= 390 &&
    mobile.top >= 0 &&
    mobile.bottom <= 750 &&
    mobile.spriteSize === 104 &&
    mobile.overlap === 0 &&
    mobileMaximum.spriteSize === 160 &&
    mobileMaximum.petPointerEvents === 'none' &&
    mobileMaximum.hitboxWidth === 120 &&
    mobileMaximum.hitboxPointerEvents === 'auto' &&
    mobileDisabled.hidden &&
    !mobileDisabled.listeners &&
    mobileDisabled.pageWidth <= mobileDisabled.viewportWidth &&
    !mobileResumed.hidden &&
    mobileResumed.listeners &&
    mobileResumed.size === 104 &&
    suspended.hidden &&
    !suspended.state.listenersAttached &&
    !suspended.state.rafActive &&
    !suspended.state.observerActive &&
    !suspended.state.inactivityTimerActive &&
    suspended.startPresent &&
    !resumed.hidden &&
    resumed.state.listenersAttached &&
    resumed.state.observerActive &&
    resumed.state.inactivityTimerActive &&
    sizeChecks.every(
      (item) =>
        item.width === item.requested &&
        item.height === item.requested &&
        item.rendererSource === expectedRendererSource &&
        item.mode === item.expectedMode &&
        item.noteVisible === (item.requested > 500) &&
        item.withinGameContent &&
        item.primaryControlProtected &&
        !item.hardOverlap &&
        item.opacity >= 0.82 &&
        item.opacity <= 1 &&
        (item.mode !== 'large' || item.hitboxWidth <= 120) &&
        (item.mode !== 'showcase' ||
          (item.hitboxWidth <= 128 &&
            item.partialOut &&
            item.focalCenterVisible)),
    ) &&
    showcaseSuppression.suppressedFollows === 6 &&
    showcaseSuppression.pathStarts === 0 &&
    largeSuppression.suppressedFollows === 6 &&
    largeSuppression.pathStarts === 0 &&
    interactionFade.retreating &&
    interactionFade.opacity <= 0.7 &&
    mobileSizeChecks.every(
      (item) =>
        item.mode === item.expectedMode &&
        item.spriteSize === item.expectedSize &&
        item.pageWidth <= 390 &&
        item.bottomProtected &&
        !item.partialOut &&
        item.focalCenterVisible &&
        item.hitboxWidth <= 120,
    ) &&
    activityChecks.quiet.distance60 === 'idle' &&
    activityChecks.quiet.distance250 === 'walk' &&
    activityChecks.normal.distance60 === 'idle' &&
    activityChecks.normal.distance250 === 'walk' &&
    activityChecks.lively.distance60 === 'walk' &&
    activityChecks.lively.distance250 === 'run' &&
    !activityChecks.normal.ambient &&
    activityChecks.lively.ambient &&
    fallbackChecks.run.fallback === 'false' &&
    fallbackChecks.run.renderer === 'sprite' &&
    fallbackChecks.pant.fallback === 'false' &&
    fallbackChecks.pant.renderer === 'sprite' &&
    fallbackChecks.sleep.fallback === 'false' &&
    fallbackChecks.sleep.renderer === 'sprite' &&
    fallbackChecks.idle.fallback === 'false' &&
    fallbackChecks.idle.renderer === 'sprite' &&
    speciesChecks.terasoid.label === '寵物選擇（測試）' &&
    speciesChecks.terasoid.species === 'terasoid' &&
    speciesChecks.terasoid.aria === '和帖拉所伊朵互動' &&
    speciesChecks.terasoid.image.includes('/assets/pets/terasoid/ro-v2/idle.webp') &&
    speciesChecks.terasoid.shadow !== 'none' &&
    speciesChecks.terasoid.resting === 'true' &&
    speciesChecks.terasoid.animationName.includes('pet-sprite-frames') &&
    speciesChecks.terasoid.restingFrameStart !== speciesChecks.terasoid.restingFrameEnd &&
    speciesChecks.terasoid.reused.walk.renderer === 'sprite' &&
    speciesChecks.terasoid.reused.walk.fallback === 'false' &&
    speciesChecks.terasoid.reused.walk.image.includes('/assets/pets/terasoid/ro-v2/walk.webp') &&
    speciesChecks.terasoid.reused.walk.animationName === 'pet-sprite-variable' &&
    speciesChecks.terasoid.reused.run.renderer === 'sprite' &&
    speciesChecks.terasoid.reused.run.fallback === 'false' &&
    speciesChecks.terasoid.reused.run.image.includes('/assets/pets/terasoid/ro-v2/run.webp') &&
    speciesChecks.terasoid.reused.run.animationName === 'pet-sprite-variable' &&
    speciesChecks.terasoid.reused.pant.renderer === 'sprite' &&
    speciesChecks.terasoid.reused.pant.fallback === 'false' &&
    speciesChecks.terasoid.reused.pant.image.includes('/assets/pets/terasoid/ro-v2/pant.webp') &&
    speciesChecks.terasoid.reused.pant.animationName === 'pet-sprite-frames' &&
    speciesChecks.terasoid.reused.sleep.renderer === 'sprite' &&
    speciesChecks.terasoid.reused.sleep.fallback === 'false' &&
    speciesChecks.terasoid.reused.sleep.image.includes('/assets/pets/terasoid/ro-v2/sleep.webp') &&
    speciesChecks.terasoid.reused.sleep.animationName === 'pet-sprite-frames' &&
    speciesChecks.bulbasaur.species === 'bulbasaur' &&
    speciesChecks.bulbasaur.aria === '和妙蛙種子互動' &&
    speciesChecks.bulbasaur.image.includes(expectedBulbasaurIdlePath) &&
    speciesChecks.bulbasaur.shadow !== 'none' &&
    reducedMotionSpeciesCheck.reduced &&
    reducedMotionSpeciesCheck.animationName === 'pet-sprite-frames' &&
    reducedMotionSpeciesCheck.first !== reducedMotionSpeciesCheck.second &&
    reducedMotionWalkCheck.animation === 'walk' &&
    reducedMotionWalkCheck.immediateJump < 2 &&
    reducedMotionWalkCheck.travelled > 5 &&
    reducedMotionWalkCheck.travelled < reducedMotionWalkCheck.total &&
    reducedMotionWalkCheck.stillMoving &&
    sleepDisabled !== 'sleep' &&
    logActivityReduction.reduced === 'idle' &&
    logActivityReduction.active === 'happy' &&
    persistedPreferences.petCompanionEnabled === true &&
    persistedPreferences.petCompanionSize === 104 &&
    persistedPreferences.petActivityLevel === 'normal' &&
    persistedPreferences.petIdleSleepEnabled === true &&
    persistedPreferences.petReduceActivityInLog === true &&
    maximumPersisted === 1200 &&
    errors.length === 0;
  console.log(
    JSON.stringify(
      {
        result: pass ? 'PET_COMPANION_UI_PASS' : 'PET_COMPANION_UI_FAIL',
        origin,
        status,
        skills,
        equipment,
        samePetAcrossPanels,
        equipmentDidNotTeleport,
        logFollow,
        fastScrollRun,
        pant,
        inactivity,
        clickReaction,
        originalControls,
        mobile,
        settings: {
          suspended,
          resumed,
          sizeChecks,
          showcaseSuppression,
          largeSuppression,
          interactionFade,
          mobileSizeChecks,
          activityChecks,
          fallbackChecks,
          speciesChecks,
          reducedMotionSpeciesCheck,
          reducedMotionWalkCheck,
          sleepDisabled,
          logActivityReduction,
          persistedPreferences,
          mobileDisabled,
          mobileResumed,
          mobileMaximum,
          maximumPersisted,
        },
        screenshots: [
          `tmp/pet-companion-desktop${screenshotVariant}.png`,
          `tmp/pet-companion-mobile${screenshotVariant}.png`,
          `tmp/pet-settings-mobile${screenshotVariant}.png`,
          `tmp/pet-size-aware-desktop-1200${screenshotVariant}.png`,
          `tmp/pet-size-aware-mobile-880${screenshotVariant}.png`,
        ],
        errors,
      },
      null,
      2,
    ),
  );
  await evaluate(`fetch('/api/preferences', {
    method:'POST',
    headers:{'content-type':'application/json'},
    body:JSON.stringify(${JSON.stringify(originalPreferences)})
  })`);
  if (!pass) process.exitCode = 1;
} finally {
  socket?.close();
  browser.kill();
}
