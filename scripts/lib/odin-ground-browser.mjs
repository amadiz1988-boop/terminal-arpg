/* eslint-disable no-undef -- page.evaluate bodies run in the page, where f, w and roOdin* are globals */
// Real Canvas2D + manual animation clock. registerHooks keeps every mutation in memory.
import { readFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { chromium } from 'playwright';
const mutation = JSON.parse(process.env.ODIN_GROUND_MUTANT || 'null');
let anchorHits = 0;
const hook = registerHooks({ load(url, context, next) {
  const result = next(url, context);
  if (url.endsWith('/public/ro/data/odin-ground-index.json')) {
    const value=JSON.parse(String(result.source));
    if (mutation?.file==='odin-ground-index.json') {value.maps.dic_dun03=value.maps.dic_dun01;anchorHits++;}
    return {format:'module',source:`export default ${JSON.stringify(value)}`,shortCircuit:true};
  }
  if (!/\/dashboard\/odin-(?:eye|ground)\.js$/.test(url)) return result;
  let source = String(result.source);
  if (mutation && url.endsWith('/' + mutation.file)) {
    if (source.split(mutation.from).length !== 2) throw Error('MUTANT_ANCHOR ' + mutation.name);
    source = source.replace(mutation.from, mutation.to); anchorHits++;
  }
  return { format: 'module', source: `export default function install() {\n${source}\n}`, shortCircuit: true };
} });
const { default: eye } = await import('../../ops/ro-stack/dashboard/odin-eye.js');
let ground;
try { ({ default: ground } = await import('../../ops/ro-stack/dashboard/archive/self-written/odin-ground.js')); }
catch (error) { if (error.code !== 'ERR_MODULE_NOT_FOUND') throw error; }
let index;
try { ({ default:index } = await import('../../public/ro/data/odin-ground-index.json', {with:{type:'json'}})); }
catch(error) { if(error.code!=='ERR_MODULE_NOT_FOUND') throw error; }
hook.deregister();
if (mutation && anchorHits !== 1) throw Error('MUTANT_ANCHOR unapplied');
export async function launch() { return chromium.launch({ headless: true }); }
export async function pageFixture(browser, config = {}) {
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
  await page.setContent('<section class="panel"><section class="combat-window"><button></button><div id="log" style="width:390px;height:410px"></div></section></section>');
  await page.emulateMedia({ reducedMotion: 'reduce' });
  if (ground) await page.evaluate(ground);
  // index.html loads odin-eye-post.js and odin-eye-damage.js before odin-eye.js (#567); the page needs the same order.
  for (const name of ['odin-eye-post.js', 'odin-eye-damage.js', 'odin-eye-text.js', 'odin-fx-data.generated.js', 'odin-fx-gl.mjs', 'archive/self-written/odin-fx-engine.mjs']) await page.addScriptTag({ content: readFileSync(new URL('../../ops/ro-stack/dashboard/' + name, import.meta.url), 'utf8') });
  await page.evaluate(eye);
  await page.evaluate(async config => {
    const makeCanvas = (w, h) => { const c = document.createElement('canvas'); c.width = Math.ceil(w); c.height = Math.ceil(h); return c; };
    const tex = makeCanvas(32, 32), tg = tex.getContext('2d');
    // Independent four-colour UV oracle: top left red, top right green, bottom left blue, bottom right yellow.
    for (const [x, y, color] of [[0,0,'#ff0000'],[16,0,'#00ff00'],[0,16,'#0000ff'],[16,16,'#ffff00']]) { tg.fillStyle = color; tg.fillRect(x,y,16,16); }
    const blob = await new Promise(resolve => tex.toBlob(resolve,config.textureFormat==='webp'?'image/webp':'image/png',1));
    const fallback = makeCanvas(400,400); fallback.kind = 'minimap';
    const fg = fallback.getContext('2d'); fg.fillStyle = '#ff00ff'; fg.fillRect(0,0,400,400);
    const layout = { version:1, width:20, height:20, gatRatio:2,
      textures:[{path:'/ro/client/ground/textures/fixture.png',width:32,height:32}],
      tiles:[[0,0,1,0,1,0,0,1,1]], surfaces:Array(400).fill(0) };
    if(config.textureFormat==='webp') layout.textures[0].path='/ro/client/ground/textures/fixture.webp';
    Object.assign(layout, config.layout ?? {});
    const index = {version:1,maps:{prt_fild08:'/ro/client/ground/layouts/south.json',pay_fild01:'/ro/client/ground/layouts/pay.json',dic_dun02:'/ro/client/ground/layouts/dic.json',dic_dun03:'/ro/client/ground/layouts/dic.json'}};
    const requests = [], gates = [], bitmaps = [], draws = [], groundCanvases = [], files = {};
    let deferredResolve;
    const deferred = new Promise(resolve => { deferredResolve=resolve; });
    const fetcher = async (url, options = {}) => {
      requests.push({url,signal:options.signal});
      if (config.defer && url.endsWith(config.defer)) { deferredResolve(); await new Promise(resolve => gates.push(resolve)); }
      if (config.fail && url.endsWith(config.fail)) throw Error('fixture download failed');
      // A test's own bytes for one URL (the light pictures of test-odin-ground-light-web.mjs); every other picture is the fixture texture.
      if (Object.hasOwn(files, url)) return new Response(files[url]);
      if (/\.(png|webp)$/.test(url)) return new Response(blob);
      return new Response(JSON.stringify(url.endsWith('index.json') ? index : layout), {headers:{'Content-Type':'application/json'}});
    };
    const proto = CanvasRenderingContext2D.prototype, original = Reflect.get(proto,'drawImage');
    proto.drawImage = function(image, ...args) { draws.push({kind:image.kind ?? 'other',args}); return Reflect.apply(original,this,[image,...args]); };
    const provider = globalThis.roOdinGround?.create({fetch:fetcher,makeCanvas:(w,h)=>{const c=makeCanvas(w,h);groundCanvases.push(c);return c;},decode:async blob => {
      const bitmap = await createImageBitmap(blob); const rec = {closed:false}; bitmaps.push(rec); bitmap.kind = 'texture';
      if (config.deferDecode) { deferredResolve(); await new Promise(resolve=>gates.push(resolve)); }
      return {image:bitmap,width:bitmap.width,height:bitmap.height,close(){rec.closed=true;bitmap.close();}};
    }});
    let time = 1000, id = 0; const frames = new Map();
    const live = {map:'prt_fild08',playerX:20,playerY:20,players:[],monsters:[]};
    const eye = roOdinEye.mount({ground:provider,document,window:document.querySelector('.combat-window'),button:document.querySelector('button'),log:document.querySelector('#log'),
      storage:null,makeCanvas,now:()=>time,requestAnimationFrame:f=>{frames.set(++id,f);return id;},cancelAnimationFrame:i=>frames.delete(i),
      live:()=>live,map:()=>({width:40,height:40,background:{mode:'RO_ORIGINAL',image:fallback}})});
    const step = (ms=16) => {time+=ms;const due=[...frames.values()];frames.clear();for(const f of due)f();};
    globalThis.f = {eye,provider,live,requests,gates,bitmaps,draws,groundCanvases,files,step,makeCanvas,layout,frames,deferred,
      async open(){eye.open(false);step();await provider?.settled();step();},
      state:()=>provider?.state(), pixel:(canvas,x,y)=>[...canvas.getContext('2d').getImageData(x,y,1,1).data]};
  }, config);
  return page;
}
export const runtimeIndex = () => structuredClone(index);
