// 主播說話（g211-weather-anchors/talk/talk.js 原樣搬進來，只有這兩行說明是新的；嘴型表照錄音稿的念法）。看不到就不要叫 play：stop 之後計時器全停、free 之後圖也放掉。
// 主播說話：字時間表＋注音韻母 → 嘴型。只換 CSS 圖塊，不用畫布、不碰 WebGL、沒有每格迴圈（只在該換嘴的時刻醒來）。
// 嘴型：a 大開、e 扁、o 圓、s 微開；兩個字母＝先後兩個嘴型（ㄨㄚ＝oa、ㄧㄤ＝ea）。L＝雙唇音，開口前一定閉。多音字照播報稿的念法。
const TABLE=`一e七e三a上a下ea不Lo中o之s乎o二s五o交ea亮ea今e仍s以e休o伴La低e作o佩Le使s來a侵e保La倍Le倒a偏Le停e偵s偶o備Le傷a儘e充o光oa克s免Le入o內e全o兩ea八La公o六o冰Le出o分Ls切e判La利e到a前e劃oa劇o力e加ea動o勢s勿o化oa北Le區o十s升s南a危o即e厚o原o受o叢o口o可s台a合s吉e同o向ea吸e吹o呈s周o呼o啟e噴Ls四s固o圍o團oa土o在a地e城s堅e堤e報La塔a塵s增s外oa多o夜e夢Ls大a天e太a央ea失s如o姜ea安a定e室s害a射s將ea專oa對o小ea少a局o層s屬o山a岩e岸a峰Ls島a崑o崙o工o差a已e巴La市s布Lo帶a常a底e度o建e弱o強ea形e彩a影e往oa後o德s心e必Le快oa息e您e感a意e態a慢La成s戴a戶o所o折s拉a持s捉o捕Lo捲o接e推o提e揚ea播Lo擇s擊e擾a攜e放La敏Le數o斐Le斗o新e斷oa方La於o旋o日s旺oa明Le星e是s時s晚oa普Lo景e晰e晴e暖oa暗a暫a暮Lo暴La曝Lo曠oa曬a最o會o月o有o朝a東o林e柱o格s森s業e極e樓o機e橫s櫻e歇e正s殊o殖s段oa每Le民Le氣e水o汶o沙a沿e波Lo注o洲o活o流o浪a浮Lo海a消ea深s清e減e測s港a溪e溫o滑oa漏o漠Lo漫La漸e濃o濕s濾o瀰Le火o灰o炎e為o無o然a熱s燈s爍o爾s牆ea物o特s狗o現e環oa瓣La生s用o由o留o異e當a瘋Ls發La白La百La的s盛s監e盤La目Lo直s相ea看a眼e眾o睛e短oa礁ea示s秋o移e積e空o穿oa窗oa立e範La築o簾e籲o米Le粒e約o紅o經e綠o緊e線e緣o緩oa繁La續o罕a罩a羅o群o肉o能s腳ea至s與o舞o船oa色s艾a芒La芬Ls花oa草a落o葉e蒸s蓋a蔽Le藍a藻a處o虹o蜃s蝕s螢e蟲o血e行e衝o表Lea被Le補Lo裝oa裡e襲e西e要ea見e視s觀oa解e觸o計e設s誤o說o請e諾o警e變Le谷o象ea貝Le賞a走o起e足o距o路o躲o車s較ea輛ea轉oa迅o迎e近e迷Le透o逐o這s速o造a進e遍Le過o道a達a遠o遭a遮s選o避Le邊Le郊ea部Lo醒e里e野e量ea金e銳o鎖o鏈e鏡e長a門Ls閃a閉Le開a間e關oa防La附Lo降ea陣s除o陸o陽ea隆o階e隨o險e隻s雙oa離e難a雨o雪o雲o零e雷e雹La電e需o霧o非Le靠a面Le音e響ea預o頭o頻Le顆s顯e風Ls颱a飄Lea飛Le食s飲e餅Le騰s體e高a鬼o黃oa點e龍o龜o巨o`;
export const SHAPE=new Map([...TABLE.matchAll(/(\p{Script=Han})(L?)([aeos]+)/gu)].map(m=>[m[1],[m[2],m[3]]]));
const HAN=/\p{Script=Han}/u,HOLD=.2,TAIL=.3;   // 最後一字、標點前的字最多張 TAIL 秒
/** 字時間表 → [[秒,嘴型],…]，'c'＝閉嘴。相同時刻的字平均攤開；停頓與結尾一定閉嘴。quiet＝音檔量出的靜音段 [[起,迄],…]，時間表有誤差時以它為準。 */
export function mouthKeys(text,starts,end=Infinity,quiet=[]){
  const n=text.length,all=[...text];let t=starts.slice(0,n);
  if(t.length===all.filter(c=>HAN.test(c)).length&&t.length!==n){let k=0;t=all.map(c=>HAN.test(c)?t[k++]:null)}   // 時間表只含字、不含標點
  const w=all.map((c,i)=>({c,t:t[i]})).filter(x=>x.t!=null&&HAN.test(x.c)),stop=new Set(all.map((c,i)=>HAN.test(c)&&all[i+1]&&!HAN.test(all[i+1])?t[i]:null));
  for(let i=0;i<w.length;){let j=i;while(j<w.length&&w[j].t-w[i].t<.03)j++;const to=j<w.length?w[j].t:w[i].t+.2*(j-i),a=w[i].t;for(let k=i;k<j;k++){if(stop.has(w[k].t))w[k].stop=1;w[k].t=a+(to-a)*(k-i)/(j-i)}i=j}
  const K=[],put=(t,s)=>{if(t<end-.02&&(!K.length||K.at(-1)[1]!==s))K.push([+t.toFixed(3),s])};
  w.forEach((x,i)=>{const [lip,s]=SHAPE.get(x.c)||['','s'],nx=w[i+1]?.t??Math.min(end,x.t+TAIL),d=nx-x.t,shut=Math.min(nx,x.t+(x.stop||!w[i+1]?TAIL:.45));
    let o=x.t;if(lip){put(x.t,'c');o+=Math.min(.05,d*.3)}
    if(s.length>1&&shut-o>.13){put(o,s[0]);put(o+(shut-o)*.36,s[1])}else put(o,s.at(-1));
    if(shut<nx-.06||!w[i+1])put(shut,'c');else if(d>=HOLD-.045)put(nx-.055,'c')});   // 字與字之間合一下；念得很快的字來不及就不合
  if(K.length&&K.at(-1)[1]!=='c')K.push([+Math.min(end,(w.at(-1).t+TAIL)).toFixed(3),'c']);
  for(const [a,b] of quiet){const i=K.findLastIndex(k=>k[0]<b);if(i<0)continue;const s=K[i][1],j=K.findIndex(k=>k[0]>=a),add=[[a,'c']];if(s!=='c'&&K[i+1]&&K[i+1][0]-b>.03)add.push([b,s]);K.splice(j<0?K.length:j,j<0?0:Math.max(0,i-j+1),...add)}
  return K.filter((k,i)=>!i||k[1]!==K[i-1][1])}
// 圖集先抓好；同一張只抓一次，抓不到下次再試
const shots=new Map();
export function picture(src){let p=shots.get(src);if(!p){const img=new Image();p={img,ready:false};p.done=new Promise(end=>{img.onload=()=>end(p.ready=true);img.onerror=()=>{shots.delete(src);end(false)}});shots.set(src,p);img.src=src}return p}
/** 主播的臉：圖集還沒到就先放小頭像（索引裡的 mini；沒有就代表色加名字第一個字），到了換成會動的，嘴接著現在這句。 */
export function portrait(box,h){const p=picture(h.img);let a=null,small=null,now=null,gone=false;
  const big=()=>{small?.remove();a=new Anchor(box,h,'')};
  if(p.ready)big();else{box.style.aspectRatio=h.face.join('/');small=document.createElement('span');small.className='wn-mini';if(h.mini)small.style.backgroundImage=`url(${h.mini})`;else{small.textContent=[...h.name??''][0]??'';small.style.background=h.color}
    box.append(small);void p.done.then(ok=>{if(!ok||gone)return;big();if(now){const {o,at}=now,late=o.audio?0:(performance.now()-at)/1e3;a.play({...o,starts:o.starts.map(t=>t-late)})}})}
  return{play(o){now={o,at:performance.now()};a?.play(o)},stop(){now=null;a?.stop()},free(){gone=true;now=null;small?.remove();a?.free()}}}
// 樣式在 odin-weather-news.css（.anc）：正式機的安全標頭不准程式塞 <style>
/** a＝talk.json 裡那一位。box 要有寬度；show 才載圖，free 釋放。 */
export class Anchor{
  constructor(box,a,dir){this.box=box;this.a=a;box.classList.add('anc');box.style.aspectRatio=a.face.join('/');const f=this.f=document.createElement('i'),[W,H]=a.size,[fw,fh]=a.face,at=(e,[x,y,w,h],[sx,sy])=>{e.style.cssText=`left:${x/fw*100}%;top:${y/fh*100}%;width:${w/fw*100}%;height:${h/fh*100}%;background-image:url(${dir+a.img});background-size:${W/w*100}% ${H/h*100}%;background-position:${W>w?sx/(W-w)*100:0}% ${sy/(H-h)*100}%`;f.append(e);return e};
    at(document.createElement('b'),[0,0,fw,fh],[0,0]).className='on';this.p={};for(const [k,[r,s]] of Object.entries(a.patch))this.p[k]=at(document.createElement('b'),r,s);box.append(f)}
  set(g,k){for(const n in this.p)if(n[0]===g)this.p[n].classList.toggle('on',n===k)}
  mouth(s){if(s==='c'&&this.sr)s='flat';if(s!==this.m){this.m=s;this.set('m','m-'+s)}}   // 嚴肅時閉嘴＝嘴角放平
  eye(s){this.set('e',s?`e-${this.sr?'s':''}${s}`:this.sr?'e-sopen':'')}
  blink(){clearTimeout(this.bt);this.bt=setTimeout(()=>{this.eye('half');this.bt=setTimeout(()=>{this.eye('shut');this.bt=setTimeout(()=>{this.eye('half');this.bt=setTimeout(()=>{this.eye('');this.blink()},50)},85)},45)},3000+Math.random()*3000)}
  /** audio 可省略（只跑字）：嘴照字的時間動，說完就閉。serious＝大型警報。 */
  play({text,starts,quiet,audio,serious=false}){this.stop();this.sr=serious;this.mouth('c');this.eye('');this.blink();
    const K=mouthKeys(text,starts,audio?.duration||Infinity,quiet),t0=performance.now(),now=()=>audio?audio.currentTime:(performance.now()-t0)/1e3;let last=-1;
    const go=()=>{clearTimeout(this.mt);const t=now();if(audio&&(audio.paused||audio.ended))return hush();
      if(audio&&t===last){this.mouth('c');this.mt=setTimeout(go,80);return}last=t;   // 聲音卡住沒前進＝閉嘴等
      let i=K.findLastIndex(k=>k[0]<=t+.012);this.mouth(i<0?'c':K[i][1]);if(i+1<K.length){this.box.classList.add('talk');this.mt=setTimeout(go,Math.max(15,(K[i+1][0]-t)*1e3))}else hush()},
    hush=()=>{clearTimeout(this.mt);this.mouth('c');this.box.classList.remove('talk')};
    this.hush=hush;if(audio){this.ac=new AbortController();const o={signal:this.ac.signal};for(const e of ['pause','ended','waiting','emptied','error'])audio.addEventListener(e,hush,o);for(const e of ['playing','seeked'])audio.addEventListener(e,()=>{last=-1;go()},o);if(!audio.paused)go()}else go()}
  stop(){this.ac?.abort();this.ac=null;clearTimeout(this.mt);clearTimeout(this.bt);this.sr=false;this.mouth('c');this.eye('');this.box.classList.remove('talk')}
  free(){this.stop();this.f.remove();this.p={}}
}
