import { spawn } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const origin = process.env.RO_DEMO_ORIGIN ?? 'http://127.0.0.1:8788';
const dashboardSource = await readFile('ops/ro-stack/dashboard.mjs', 'utf8');
const clientSource = await readFile('ops/ro-stack/dashboard/app.js', 'utf8');
const dashboardHtml = await readFile('ops/ro-stack/dashboard/index.html', 'utf8');
if (!dashboardSource.includes('damageFloatScale: 500'))
  throw new Error('server damage float scale default is not 500%');
if (!dashboardSource.includes('damage_float_scale SMALLINT UNSIGNED NOT NULL DEFAULT 500'))
  throw new Error('database damage float scale default is not 500%');
if (!clientSource.includes('damageFloatScale: 500'))
  throw new Error('client damage float scale default is not 500%');
if (!/id="damageFloatScale"[\s\S]*?value="500"[\s\S]*?>500%<\/output>/.test(dashboardHtml))
  throw new Error('damage float scale control default is not 500%');
const fixture = JSON.parse(
  await readFile(
    '.local/ro-stack/multiplayer-test-v2-credentials.json',
    'utf8',
  ),
);
const profile = mkdtempSync(join(tmpdir(), 'ro-damage-floats-ui-'));
const port = 19542;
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
async function waitFor(read, predicate = Boolean, timeout = 45000, delay = 50) {
  const deadline = Date.now() + timeout;
  let value;
  while (Date.now() < deadline) {
    value = await read();
    if (predicate(value)) return value;
    await sleep(delay);
  }
  throw new Error(`wait timed out: ${JSON.stringify(value)}`);
}

let socket;
let evaluate;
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
  evaluate = async (expression) =>
    (
      await call('Runtime.evaluate', {
        expression,
        awaitPromise: true,
        returnByValue: true,
      })
    ).result.result.value;

  await call('Runtime.enable');
  await call('Page.enable');
  await call('Page.addScriptToEvaluateOnNewDocument', {
    source: `(() => {
      window.__mediaPlayCalls=[];
      window.__combatSoundEvents=[];
      document.addEventListener('ro-combat-sound',event=>{
        window.__combatSoundEvents.push({...event.detail,at:performance.now()});
      });
      const original=HTMLMediaElement.prototype.play;
      HTMLMediaElement.prototype.play=function(){
        const record={src:this.src,muted:this.muted,volume:this.volume,resolved:null,at:performance.now()};
        window.__mediaPlayCalls.push(record);
        const result=original.call(this);
        if(result?.then) result.then(()=>{record.resolved=true;},error=>{record.resolved=false;record.error=String(error);});
        return result;
      };
    })()`,
  });
  await call('Emulation.setDeviceMetricsOverride', {
    width: 390,
    height: 844,
    deviceScaleFactor: 1,
    mobile: true,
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
  await evaluate(`(() => {
    if (!currentRunning && !document.querySelector('#start').disabled)
      document.querySelector('#start').click();
  })()`);
  await waitFor(() => evaluate('currentRunning === true'), Boolean, 45000, 100);
  await evaluate(`fetch('/api/preferences', {
    method:'POST',headers:{'content-type':'application/json'},
    body:JSON.stringify({damageFloatsEnabled:true,damageFloatScale:50,damageFloatOpacity:100,damageFloatWeight:800,damageFloatFont:'classic',damageFloatPositionX:72,damageFloatPositionY:72,damageFloatArc:100})
  })`);
  await evaluate('loadAccountAudio()');
  await evaluate("document.querySelector('[data-tab=system]').click()");
  await waitFor(() =>
    evaluate("Boolean(document.querySelector('#damageFloatScale'))"),
  );
  const initialPreference = await waitFor(
    () =>
      evaluate(
        "fetch('/api/preferences').then(r=>r.json()).then(v=>v.preferences)",
      ),
    (value) =>
      value.damageFloatScale === 50 &&
      value.damageFloatPositionX === 72 &&
      value.damageFloatPositionY === 72 &&
      value.damageFloatArc === 100,
  );
  await evaluate(`(() => {
    const soundToggle=document.querySelector('#soundToggle');
    if(!soundToggle.checked){soundToggle.checked=true;soundToggle.dispatchEvent(new Event('change',{bubbles:true}));}
    const soundVolume=document.querySelector('#soundVolume');
    soundVolume.value='35';
    soundVolume.dispatchEvent(new Event('input',{bubbles:true}));
    const toggle=document.querySelector('#damageFloatToggle');
    if(!toggle.checked){toggle.checked=true;toggle.dispatchEvent(new Event('change',{bubbles:true}));}
    const slider=document.querySelector('#damageFloatScale');
    slider.value='80';
    slider.dispatchEvent(new Event('input',{bubbles:true}));
    const opacity=document.querySelector('#damageFloatOpacity');
    opacity.value='65';
    opacity.dispatchEvent(new Event('input',{bubbles:true}));
    const weight=document.querySelector('#damageFloatWeight');
    weight.value='600';
    weight.dispatchEvent(new Event('change',{bubbles:true}));
    const font=document.querySelector('#damageFloatFont');
    font.value='consolas';
    font.dispatchEvent(new Event('change',{bubbles:true}));
    const positionX=document.querySelector('#damageFloatPositionX');
    positionX.value='35';
    positionX.dispatchEvent(new Event('input',{bubbles:true}));
    const positionY=document.querySelector('#damageFloatPositionY');
    positionY.value='55';
    positionY.dispatchEvent(new Event('input',{bubbles:true}));
    const arc=document.querySelector('#damageFloatArc');
    arc.value='140';
    arc.dispatchEvent(new Event('input',{bubbles:true}));
    document.querySelector('#damageFloatPreview').scrollIntoView({block:'center'});
  })()`);
  await call('Input.dispatchMouseEvent', {
    type: 'mousePressed',
    x: 2,
    y: 2,
    button: 'left',
    clickCount: 1,
  });
  await call('Input.dispatchMouseEvent', {
    type: 'mouseReleased',
    x: 2,
    y: 2,
    button: 'left',
    clickCount: 1,
  });
  await sleep(500);
  await evaluate('window.__mediaPlayCalls=[]');
  const preference = await waitFor(
    () =>
      evaluate(
        "fetch('/api/preferences').then(r=>r.json()).then(v=>v.preferences)",
      ),
    (value) =>
      value.damageFloatsEnabled &&
      value.damageFloatScale === 80 &&
      value.damageFloatOpacity === 65 &&
      value.damageFloatWeight === 600 &&
      value.damageFloatFont === 'consolas' &&
      value.damageFloatPositionX === 35 &&
      value.damageFloatPositionY === 55 &&
      value.damageFloatArc === 140,
  );
  const directPosition = await evaluate(`(() => {
    const preview=document.querySelector('#damageFloatPreview').getBoundingClientRect();
    const reference=document.querySelector('.damage-preview-reference').getBoundingClientRect();
    return {
      startX:reference.left+reference.width/2,
      startY:reference.top+reference.height/2,
      endX:preview.left+preview.width*0.44,
      endY:preview.top+preview.height*0.63
    };
  })()`);
  await call('Input.dispatchMouseEvent', {
    type: 'mousePressed',
    x: directPosition.startX,
    y: directPosition.startY,
    button: 'left',
    clickCount: 1,
  });
  await call('Input.dispatchMouseEvent', {
    type: 'mouseMoved',
    x: directPosition.endX,
    y: directPosition.endY,
    button: 'left',
  });
  await call('Input.dispatchMouseEvent', {
    type: 'mouseReleased',
    x: directPosition.endX,
    y: directPosition.endY,
    button: 'left',
    clickCount: 1,
  });
  await waitFor(
    () =>
      evaluate(
        "fetch('/api/preferences').then(r=>r.json()).then(v=>v.preferences)",
      ),
    (value) =>
      value.damageFloatPositionX === 44 && value.damageFloatPositionY === 63,
  );
  await sleep(100);
  const resizeHandle = await evaluate(`(() => {
    const rect=document.querySelector('#damagePreviewResizeHandle').getBoundingClientRect();
    return {x:rect.left+rect.width/2,y:rect.top+rect.height/2};
  })()`);
  await call('Input.dispatchMouseEvent', {
    type: 'mousePressed',
    x: resizeHandle.x,
    y: resizeHandle.y,
    button: 'left',
    clickCount: 1,
  });
  await call('Input.dispatchMouseEvent', {
    type: 'mouseMoved',
    x: resizeHandle.x + 14,
    y: resizeHandle.y + 14,
    button: 'left',
  });
  await call('Input.dispatchMouseEvent', {
    type: 'mouseReleased',
    x: resizeHandle.x + 14,
    y: resizeHandle.y + 14,
    button: 'left',
    clickCount: 1,
  });
  const directManipulation = await waitFor(
    () =>
      evaluate(`fetch('/api/preferences').then(r=>r.json()).then(v=>({
        preferences:v.preferences,
        scaleSlider:Number(document.querySelector('#damageFloatScale').value),
        scaleOutput:document.querySelector('#damageFloatScaleValue').textContent,
        positionXSlider:Number(document.querySelector('#damageFloatPositionX').value),
        positionYSlider:Number(document.querySelector('#damageFloatPositionY').value),
        resizeAria:Number(document.querySelector('#damagePreviewResizeHandle').getAttribute('aria-valuenow'))
      }))`),
    (value) => value.preferences.damageFloatScale === 130,
  );
  await evaluate(`(() => {
    for(const [id,value] of [['damageFloatScale',80],['damageFloatPositionX',35],['damageFloatPositionY',55]]){
      const input=document.querySelector('#'+id);
      input.value=String(value);
      input.dispatchEvent(new Event('input',{bubbles:true}));
    }
  })()`);
  await waitFor(
    () =>
      evaluate(
        "fetch('/api/preferences').then(r=>r.json()).then(v=>v.preferences)",
      ),
    (value) =>
      value.damageFloatScale === 80 &&
      value.damageFloatPositionX === 35 &&
      value.damageFloatPositionY === 55,
  );
  const settingsScreenshot = await call('Page.captureScreenshot', {
    format: 'png',
    captureBeyondViewport: false,
  });
  await writeFile(
    'tmp/damage-visual-settings-mobile.png',
    Buffer.from(settingsScreenshot.result.data, 'base64'),
  );
  await evaluate(`(() => {
    document.querySelector('[data-tab=hunt]').click();
    const combat=document.querySelector('.combat-window');
    window.scrollTo(0,combat.getBoundingClientRect().top+window.scrollY-52);
  })()`);
  const combatViewport = await waitFor(
    () =>
      evaluate(`(() => {
        const rect=document.querySelector('.combat-window').getBoundingClientRect();
        return {top:rect.top,bottom:rect.bottom,height:innerHeight,scrollY};
      })()`),
    (value) =>
      value.scrollY > 0 && value.top < value.height && value.bottom > 0,
  );
  await evaluate(
    `renderEventDelta(['[100/100] You attack Monster Poring (1002) (Dmg: 169*2) (Delay: 340ms)'],false)`,
  );
  const firstDamage = await waitFor(
    () =>
      evaluate(`(() => {
        const node=document.querySelector('.damage-float.segment,.damage-float.critical,.damage-float.miss');
        if(!node) return null;
        const rect=node.getBoundingClientRect();
        const combat=document.querySelector('.combat-window').getBoundingClientRect();
        return {kind:node.dataset.damageKind,combatEventId:node.dataset.combatEventId,hitIndex:Number(node.dataset.hitIndex),x:rect.x,y:rect.y,scrollY,combatTop:combat.top,combatBottom:combat.bottom};
      })()`),
    Boolean,
    45000,
    25,
  );
  if (firstDamage.y < 0 || firstDamage.y > 844) {
    await evaluate(`(() => {
      const combat=document.querySelector('.combat-window');
      window.scrollTo(0,combat.getBoundingClientRect().top+window.scrollY-52);
    })()`);
  }
  const segment = await waitFor(
    () =>
      evaluate(`(() => {
        const node=document.querySelector('.damage-float.segment');
        if(!node) return null;
        const rect=node.getBoundingClientRect();
        if(rect.bottom<0 || rect.top>innerHeight) return null;
        window.__damageFloatTestNode=node;
        return {text:node.textContent,x:rect.x,y:rect.y,font:getComputedStyle(node).fontSize};
      })()`),
    Boolean,
    45000,
    25,
  );
  await sleep(280);
  const moved = await evaluate(`(() => {
    const node=window.__damageFloatTestNode;
    if(!node?.isConnected) return null;
    const rect=node.getBoundingClientRect();
    return {x:rect.x,y:rect.y};
  })()`);
  const total = await waitFor(
    () =>
      evaluate(`(() => {
        const node=document.querySelector('.damage-float.total');
        if(!node) return null;
        const rect=node.getBoundingClientRect();
        return rect.bottom>=0 && rect.top<=innerHeight
          ? {text:node.textContent,font:getComputedStyle(node).fontSize,y:rect.y}
          : null;
      })()`),
    Boolean,
    45000,
    25,
  );
  const totalScreenshot = await call('Page.captureScreenshot', {
    format: 'png',
    captureBeyondViewport: false,
  });
  await writeFile(
    'tmp/damage-floats-total-mobile.png',
    Buffer.from(totalScreenshot.result.data, 'base64'),
  );
  // G8L-211 odin-audio W4: combat sound is no longer read from LOG text. An ATTACK_ACT goes through the page's own
  // combat listener path (combatLogReady.handle -> combat-timeline -> combat-audio.mjs); the character must hold a
  // short sword and its state look must have arrived (decision q5). Files: attack_short_sword.wav / _hit_sword.wav
  // (decision q4), the double attack's second number 200 ms after the first (RBL Entity.js:96, :785-814).
  const injectCombat = (events) =>
    evaluate(`(async () => {
      const log = await combatLogReady;
      const cid = nativeLogCharacterId, aid = Number(gameEntryBootstrap?.character?.accountId), now = Date.now();
      const epoch = window.__w4Epoch ||= '00000000-0000-4000-8000-' + String(now).padStart(12, '0').slice(-12);
      // Until N-LOOK (#177) puts the look in the state stream the page has none (decision q5: silent); the manual run
      // gives the logged-in character the thief + Knife look the assertions are about.
      lastState.character.look ??= { job: 6, sex: 1, weapon: 1201, shield: 0 };
      const context = { characterId: cid, generation: nativeLogGeneration, taken: false };
      if (!window.__w4Base) { log.handle({ v: 1, t: 'combat', cid, aid, epoch, ts: now, k: 'base', cs: 0, replay: 0, older: 0 }, context); window.__w4Base = true; }
      const ids = [];
      const ev = ${JSON.stringify(events)}.map(([eventType, facts]) => {
        const cs = window.__w4Cs = (window.__w4Cs || 0) + 1;
        ids.push(epoch + ':' + cs);
        return { cs, cursor: String(cs), eventId: epoch + ':' + cs, producerSequence: String(cs), executionEpoch: '3', eventType,
          map: nativeLogMap, atMs: now, source: eventType === 'ATTACK_ACT' ? 'rathena.clif.damage' : 'rathena.mob.dead',
          facts: eventType === 'ATTACK_ACT' ? { s: aid, t: 110000123, sk: 'pc', tk: 'mob', sc: 0, tc: 1002, amo: 432, dmo: 288,
            dmg: 100, dmg2: 0, div: 1, ty: 0, skl: 0, lv: 0, ...facts, ...(facts.sk === 'mob' ? { t: aid } : {}) } : facts };
      });
      log.handle({ v: 1, t: 'combat', cid, aid, epoch, ts: now, k: 'ev', ev }, context);
      return ids;
    })()`);
  const soundsOf = (eventId) =>
    evaluate(`window.__combatSoundEvents.filter(entry=>entry.combatEventId===${JSON.stringify(eventId)})
      .map(entry=>({key:entry.key,combatEventId:entry.combatEventId,hitIndex:entry.hitIndex,cueIndex:entry.cueIndex,
        backend:entry.backend,volume:entry.volume,started:entry.started===true,whenMs:entry.whenMs,at:entry.at}))`);
  await evaluate('window.__combatSoundEvents=[]');
  const [singleAttackId] = await injectCombat([['ATTACK_ACT', { dmg: 169 }]]);
  const attackAudio = await waitFor(
    () => soundsOf(singleAttackId).then(entries => entries.filter(entry => entry.key === '_hit_sword.wav')),
    (entries) => entries.some((entry) => entry.started === true),
  );
  const attackFloat = await waitFor(
    () => evaluate(`(() => { const node=document.querySelector('.damage-float[data-combat-event-id=${JSON.stringify(singleAttackId)}]');
      return node ? {combatEventId:node.dataset.combatEventId,hitIndex:Number(node.dataset.hitIndex)} : null; })()`),
    Boolean,
  );
  const soundSyncedToFloat = attackAudio.some(
    (entry) =>
      entry.started === true &&
      entry.combatEventId === attackFloat.combatEventId &&
      Number(entry.hitIndex) === Number(attackFloat.hitIndex),
  );
  await evaluate('window.__combatSoundEvents=[]');
  const [doubleAttackEventId] = await injectCombat([['ATTACK_ACT', { ty: 8, div: 2, dmg: 24 }]]);
  const doubleAttackAudio = await waitFor(
    () => soundsOf(doubleAttackEventId),
    (entries) =>
      entries.some((entry) => entry.key === 'attack_short_sword.wav' && entry.started) &&
      entries.filter((entry) => entry.key === '_hit_sword.wav' && entry.started).length >= 2 &&
      entries.filter((entry) => entry.key === 'poring_damage.wav' && entry.started).length >= 2,
  );
  const doubleDaggerHits = doubleAttackAudio.filter(
      (entry) => entry.key === '_hit_sword.wav' && entry.started,
    ),
    doublePoringHits = doubleAttackAudio.filter(
      (entry) => entry.key === 'poring_damage.wav' && entry.started,
    ),
    doubleAttackIntervals = {
      dagger: doubleDaggerHits[1].whenMs - doubleDaggerHits[0].whenMs,
      poring: doublePoringHits[1].whenMs - doublePoringHits[0].whenMs,
    },
    doubleAttackEventIds = new Set(
      [...doubleDaggerHits, ...doublePoringHits].map(
        (entry) => entry.combatEventId,
      ),
    );
  const combatTimingSource = await evaluate(
    "fetch('/combat-timeline.mjs').then(response=>response.text()).then(source=>source.includes('const C_MULTIHIT_DELAY = 200;'))",
  );
  await evaluate('window.__combatSoundEvents=[]');
  const [monsterAttackId, killId] = await injectCombat([
    ['ATTACK_ACT', { s: 110000124, sk: 'mob', tk: 'pc', sc: 1007, tc: 0, dmg: 8 }],
    ['MONSTER_KILL', { mobId: 1002, entityId: 110000123, attribution: 'RATHENA_FINAL_KILL_CREDIT', evidenceKind: 'MOB_DEAD_FINAL' }],
  ]);
  const monsterCombatAudio = await waitFor(
    () => Promise.all([soundsOf(monsterAttackId), soundsOf(killId)]).then(([a, b]) => [...a, ...b]),
    (entries) =>
      entries.some((entry) => entry.key === 'fabre_attack.wav' && entry.started) &&
      entries.some((entry) => /^player_.*\.wav$/.test(entry.key) && entry.started) &&
      entries.some((entry) => entry.key === 'poring_die.wav' && entry.started),
  );
  await evaluate(`(() => {
    window.__combatSoundEvents=[];
    document.querySelector('[data-tab=system]').click();
    document.querySelector('[data-tab=hunt]').click();
    renderEventDelta([
      '[100/100] You use Red Potion',
      '[100/100] You use Fly Wing',
      '[100/100] Item Jellopy picked up',
      '[100/100] You gained 10 Zeny',
      '[100/100] Base Level up'
    ],false);
  })()`);
  const interfaceAudio = await waitFor(
    () =>
      evaluate(`window.__combatSoundEvents.map(entry=>({
        key:entry.key,backend:entry.backend,started:entry.started
      }))`),
    (entries) =>
      entries.some((entry) => entry.key === 'uiTab' && entry.started) &&
      entries.some(
        (entry) => entry.key === 'itemDrinkPotion' && entry.started,
      ) &&
      entries.some((entry) => entry.key === 'flyWing' && entry.started) &&
      entries.some((entry) => entry.key === 'itemPickup' && entry.started) &&
      entries.some((entry) => entry.key === 'getCoin' && entry.started) &&
      entries.some((entry) => entry.key === 'levelUp' && entry.started),
  );
  // A natural critical is rare. Exercise that rendering branch only after a
  // real combat hit and its paired sound have both been observed.
  await evaluate(
    `renderEventDelta(['[100/100] You attack Monster CriticalProbe (999) (Dmg: 259!) (Delay: 340ms)'],false)`,
  );
  const critical = await waitFor(
    () =>
      evaluate(`(() => {
        const node=document.querySelector('.damage-float.critical');
        if(!node) return null;
        const rect=node.getBoundingClientRect();
        if(rect.bottom<0 || rect.top>innerHeight) return null;
        const style=getComputedStyle(node,'::before');
        const ray=document.querySelector('.official-hit-rays img');
        const rayStyle=ray?getComputedStyle(ray):null;
        return {text:node.textContent,font:getComputedStyle(node).fontSize,background:style.backgroundImage,clipPath:style.clipPath,y:rect.y,official:document.documentElement.classList.contains('official-damage-assets'),digitCount:node.querySelectorAll('.official-damage-digit').length,backgroundAsset:node.querySelector('.official-critical-background')?.getAttribute('src')||'',rayCount:document.querySelectorAll('.official-hit-rays img').length,rayWidth:rayStyle?parseFloat(rayStyle.width):0,rayHeight:rayStyle?parseFloat(rayStyle.height):0,damageSize:parseFloat(getComputedStyle(document.querySelector('#damageFloatLayer')).getPropertyValue('--damage-float-size'))};
      })()`),
    Boolean,
    45000,
    25,
  );
  const screenshot = await call('Page.captureScreenshot', {
    format: 'png',
    captureBeyondViewport: false,
  });
  await writeFile(
    'tmp/damage-floats-mobile.png',
    Buffer.from(screenshot.result.data, 'base64'),
  );
  await evaluate(`(() => {
    document.querySelector('[data-tab=system]').click();
    const scale=document.querySelector('#damageFloatScale');
    scale.value='1000';
    scale.dispatchEvent(new Event('input',{bubbles:true}));
    const positionX=document.querySelector('#damageFloatPositionX');
    positionX.value='50';
    positionX.dispatchEvent(new Event('input',{bubbles:true}));
    const positionY=document.querySelector('#damageFloatPositionY');
    positionY.value='50';
    positionY.dispatchEvent(new Event('input',{bubbles:true}));
    const arc=document.querySelector('#damageFloatArc');
    arc.value='50';
    arc.dispatchEvent(new Event('input',{bubbles:true}));
    document.querySelector('#damageFloatPreview').scrollIntoView({block:'center'});
  })()`);
  await waitFor(
    () =>
      evaluate(
        "fetch('/api/preferences').then(r=>r.json()).then(v=>v.preferences)",
      ),
    (value) =>
      value.damageFloatScale === 1000 &&
      value.damageFloatPositionX === 50 &&
      value.damageFloatPositionY === 50 &&
      value.damageFloatArc === 50,
  );
  await sleep(250);
  const maxPreviewScreenshot = await call('Page.captureScreenshot', {
    format: 'png',
    captureBeyondViewport: false,
  });
  await writeFile(
    'tmp/damage-visual-max-preview-mobile.png',
    Buffer.from(maxPreviewScreenshot.result.data, 'base64'),
  );
  await evaluate(`(() => {
    document.querySelector('[data-tab=hunt]').click();
    const combat=document.querySelector('.combat-window');
    window.scrollTo(0,combat.getBoundingClientRect().top+window.scrollY-52);
    renderEventDelta(['[100/100] You attack Monster MaximumProbe (999) (Dmg: 60) (Delay: 340ms)'],false);
  })()`);
  const maximumSizeVisibility = await waitFor(
    () =>
      evaluate(`(() => {
        const nodes=[...document.querySelectorAll('.damage-float.segment')];
        const node=nodes.reverse().find(entry=>entry.textContent==='60');
        if(!node) return null;
        const rect=node.getBoundingClientRect();
        const combat=document.querySelector('.damage-float-layer').getBoundingClientRect();
        const visibleWidth=Math.max(0,Math.min(rect.right,combat.right)-Math.max(rect.left,combat.left));
        const visibleHeight=Math.max(0,Math.min(rect.bottom,combat.bottom)-Math.max(rect.top,combat.top));
        return {font:getComputedStyle(node).fontSize,rect:{left:rect.left,top:rect.top,right:rect.right,bottom:rect.bottom,width:rect.width,height:rect.height},combat:{left:combat.left,top:combat.top,right:combat.right,bottom:combat.bottom},visibleRatio:rect.width&&rect.height?(visibleWidth*visibleHeight)/(rect.width*rect.height):0};
      })()`),
    (value) => value?.font === '280px' && value.visibleRatio >= 0.8,
  );
  const layer = await evaluate(`(() => {
    const node=document.querySelector('#damageFloatLayer');
    const style=getComputedStyle(node);
    const preview=document.querySelector('#damageFloatPreview');
    const sample=preview.querySelector('.damage-preview.segment');
    const criticalSample=preview.querySelector('.damage-preview.critical');
    const reference=preview.querySelector('.damage-preview-reference');
    const markers=[...preview.querySelectorAll('.damage-preview-marker')];
    return {
      pointerEvents:style.pointerEvents,
      overflow:style.overflow,
      fontSizeVariable:node.style.getPropertyValue('--damage-float-size'),
      opacityVariable:node.style.getPropertyValue('--damage-float-opacity'),
      weightVariable:node.style.getPropertyValue('--damage-float-weight'),
      familyVariable:node.style.getPropertyValue('--damage-float-family'),
      sliderMaximum:document.querySelector('#damageFloatScale').max,
      positionXValue:document.querySelector('#damageFloatPositionXValue').textContent,
      positionYValue:document.querySelector('#damageFloatPositionYValue').textContent,
      arcValue:document.querySelector('#damageFloatArcValue').textContent,
      previewFont:getComputedStyle(sample).fontSize,
      previewOpacity:getComputedStyle(sample).opacity,
      previewOpacityVariable:preview.style.getPropertyValue('--damage-float-opacity'),
      previewWeight:getComputedStyle(sample).fontWeight,
      previewFamily:getComputedStyle(sample).fontFamily,
      previewCriticalBackground:getComputedStyle(criticalSample,'::before').backgroundImage,
      previewOverflow:getComputedStyle(preview).overflow,
      markerCount:markers.length,
      pathPoints:document.querySelector('#damagePreviewPathLine').getAttribute('points'),
      referenceFont:getComputedStyle(reference).fontSize,
      activeCount:node.childElementCount,
      viewportWidth:document.documentElement.scrollWidth,
      clientWidth:document.documentElement.clientWidth
    };
  })()`);
  const arcMoved =
    moved &&
    (Math.abs(Number(moved.x) - Number(segment.x)) > 5 ||
      Math.abs(Number(moved.y) - Number(segment.y)) > 5);
  const pass =
    initialPreference.damageFloatScale === 50 &&
    initialPreference.damageFloatOpacity === 100 &&
    initialPreference.damageFloatPositionX === 72 &&
    initialPreference.damageFloatPositionY === 72 &&
    initialPreference.damageFloatArc === 100 &&
    preference.damageFloatScale === 80 &&
    preference.damageFloatOpacity === 65 &&
    preference.damageFloatWeight === 600 &&
    preference.damageFloatFont === 'consolas' &&
    preference.damageFloatPositionX === 35 &&
    preference.damageFloatPositionY === 55 &&
    preference.damageFloatArc === 140 &&
    directManipulation.preferences.damageFloatPositionX === 44 &&
    directManipulation.preferences.damageFloatPositionY === 63 &&
    directManipulation.preferences.damageFloatScale === 130 &&
    directManipulation.scaleSlider === 130 &&
    directManipulation.scaleOutput === '130%' &&
    directManipulation.positionXSlider === 44 &&
    directManipulation.positionYSlider === 63 &&
    directManipulation.resizeAria === 130 &&
    segment.font === '22.4px' &&
    Number(segment.text) > 0 &&
    arcMoved &&
    Number(total.text) > 0 &&
    Number(critical.text) > 0 &&
    (critical.official
      ? critical.digitCount === 3 &&
        critical.backgroundAsset.endsWith('/critical-bg.png') &&
        critical.rayCount === 8 &&
        Math.abs(critical.rayWidth / critical.damageSize - 0.42) < 0.02 &&
        Math.abs(critical.rayHeight / critical.damageSize - 7.5) < 0.02
      : critical.background !== 'none' && critical.clipPath !== 'none') &&
    attackAudio.some(
      (entry) => entry.started === true && Number(entry.volume) === 0.35,
    ) &&
    soundSyncedToFloat &&
    doubleAttackAudio.filter(
      (entry) =>
        entry.combatEventId === doubleAttackEventId &&
        entry.key === 'attack_short_sword.wav' &&
        entry.started,
    ).length === 1 &&
    doubleDaggerHits.length === 2 &&
    doublePoringHits.length === 2 &&
    doubleDaggerHits.map((entry) => Number(entry.hitIndex)).join(',') ===
      '0,1' &&
    doublePoringHits.map((entry) => Number(entry.hitIndex)).join(',') ===
      '0,1' &&
    doubleAttackEventIds.size === 1 &&
    combatTimingSource === true &&
    doubleAttackIntervals.dagger === 200 &&
    doubleAttackIntervals.poring === 200 &&
    monsterCombatAudio.some(
      (entry) => entry.key === 'fabre_attack.wav' && entry.started,
    ) &&
    monsterCombatAudio.some(
      (entry) => /^player_.*.wav$/.test(entry.key) && entry.started,
    ) &&
    monsterCombatAudio.some(
      (entry) => entry.key === 'poring_die.wav' && entry.started,
    ) &&
    interfaceAudio.some((entry) => entry.key === 'uiTab' && entry.started) &&
    interfaceAudio.some(
      (entry) => entry.key === 'itemDrinkPotion' && entry.started,
    ) &&
    interfaceAudio.some((entry) => entry.key === 'flyWing' && entry.started) &&
    interfaceAudio.some(
      (entry) => entry.key === 'itemPickup' && entry.started,
    ) &&
    interfaceAudio.some((entry) => entry.key === 'getCoin' && entry.started) &&
    interfaceAudio.some((entry) => entry.key === 'levelUp' && entry.started) &&
    layer.pointerEvents === 'none' &&
    layer.fontSizeVariable === '280px' &&
    layer.opacityVariable === '0.65' &&
    layer.weightVariable === '600' &&
    layer.familyVariable.includes('Consolas') &&
    layer.sliderMaximum === '1000' &&
    layer.positionXValue === '50%' &&
    layer.positionYValue === '50%' &&
    layer.arcValue === '50%' &&
    layer.previewFont === '280px' &&
    layer.previewOpacityVariable === '0.65' &&
    layer.previewWeight === '600' &&
    layer.previewFamily.includes('Consolas') &&
    layer.previewCriticalBackground !== 'none' &&
    layer.previewOverflow === 'hidden' &&
    layer.markerCount === 3 &&
    layer.pathPoints.split(' ').length === 3 &&
    layer.referenceFont === '280px' &&
    maximumSizeVisibility.visibleRatio >= 0.8 &&
    layer.activeCount <= 18 &&
    layer.viewportWidth === layer.clientWidth &&
    errors.length === 0;
  console.log(
    JSON.stringify(
      {
        result: pass ? 'DAMAGE_FLOATS_UI_PASS' : 'DAMAGE_FLOATS_UI_FAIL',
        viewport: '390x844',
        combatViewport,
        firstDamage,
        initialPreference,
        preference,
        directManipulation,
        segment,
        moved,
        arcMoved,
        total,
        critical,
        attackAudio,
        soundSyncedToFloat,
        doubleAttackAudio,
        doubleAttackIntervals,
        combatTimingSource,
        monsterCombatAudio,
        interfaceAudio,
        layer,
        maximumSizeVisibility,
        screenshots: [
          'tmp/damage-visual-settings-mobile.png',
          'tmp/damage-floats-total-mobile.png',
          'tmp/damage-floats-mobile.png',
          'tmp/damage-visual-max-preview-mobile.png',
        ],
        errors,
      },
      null,
      2,
    ),
  );
  if (!pass) throw new Error('damage floats UI validation failed');
} finally {
  if (evaluate) {
    await evaluate(`fetch('/api/preferences', {
      method:'POST',headers:{'content-type':'application/json'},
      body:JSON.stringify({damageFloatsEnabled:true,damageFloatScale:50,damageFloatOpacity:100,damageFloatWeight:800,damageFloatFont:'classic',damageFloatPositionX:72,damageFloatPositionY:72,damageFloatArc:100})
    }).catch(()=>{})`).catch(() => {});
  }
  socket?.close();
  browser.kill();
}
