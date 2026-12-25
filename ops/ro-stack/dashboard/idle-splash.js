// G8L-211 idle-splash（使用者 11/27）：掛機遊戲開啟時的 logo 開場動畫，移植自 g8land-hub public/splash.js（同流程、同時序），logo 右下的「Hub」改成「IDLE」。
//   光粒子旋進來重組成晶圓 → 閃光＋光環、深色底座浮現 → 金色 G8LAND 從左飛入、IDLE 從右飛入 → 席次色塊落成底座彩條 → 換完整 logo → 主畫面第一個可見內容載好就淡出。
//   每次開啟只播一次（sessionStorage idleSplash）；系統設「減少動態」只淡入淡出；CSS 只動位移、縮放、透明度；整層 pointer-events:none，不擋既有載入。
//   自動化瀏覽器（navigator.webdriver，Playwright 等）預設不播，免得蓋住既有畫面測試；要錄開場就加 ?splash=1。
//   樣式在 idle-splash.css（index.html <link>）：正式機 CSP style-src 'self' 不准 <style> 注入與 inline style。
//   素材由 scripts/gen-idle-splash-logo.py 產生（app-icon/idle-splash.webp）。
//   G8L-211 odin-smooth（使用者 12/05）：底座彩條同時是「開場預載」（opening-preload.mjs：大廳第一位女神＋自己角色的地圖）的讀條，照 g8land-hub
//   public/splash.js:43-44、:61-67（第 j 格等進度 ≥ j/57 才落下），進度是實際下載位元組；彩條下方多一個百分比（Hub 沒有）。沒有預載（省流量模式、
//   沒東西要載、模組沒載到）時彩條照原動畫、不顯示百分比。下載沒完 logo 停在最後畫面等到全部下載完（web-perf-bisect r2，使用者 12/09：沒有時間上限）；
//   使用者 12/26（「是不是卡住了…突然跳很多…一百趴都沒看到就進遊戲」）：樣式、這支和 logo 圖由 static-content.mjs 直接寫進首頁，第一次畫面就有字和小圓點在動；
//   一開始的程式檔也算進度；畫面上的數字追著真實進度走（不超過、不倒退、不瞬間跳），到 100% 停 HOLD 毫秒才淡出；SLOW 毫秒沒有新的位元組就說「網路比較慢」。
//   退路：單檔失敗預載自己跳過；整體 STALL 毫秒完全沒進度（預載位元組、頁面任何一個資源載完、文件還在讀都算進度）才放行。
(function(){var d=document,R=d.documentElement;if(navigator.webdriver&&!/[?&]splash=1(&|$)/.test(location.search))return;try{if(sessionStorage.getItem("idleSplash"))return;sessionStorage.setItem("idleSplash","1")}catch{return}
var calm=matchMedia("(prefers-reduced-motion:reduce)").matches,el=d.createElement("div"),L="/app-icon/idle-splash.webp?v=1";el.id="splash";el.setAttribute("aria-hidden","true");
el.innerHTML='<div class="sp-bg"></div><canvas></canvas><div class="sp-box"><img class="sp-band" src="'+L+'" alt=""><img class="sp-idle" src="'+L+'" alt=""><div class="sp-shine"></div><img class="sp-full" src="'+L+'" alt=""><b class="sp-pct"></b></div><p class="sp-note"><span class="sp-say"></span><i></i><i></i><i></i></p>';d.body.appendChild(el);
var box=el.querySelector(".sp-box"),cv=el.querySelector("canvas"),g=cv.getContext("2d"),cs=getComputedStyle(R),V=function(n,x){return cs.getPropertyValue(n).trim()||x},
W=innerWidth,H=innerHeight,dpr=Math.min(2,devicePixelRatio||1),seed=11,rnd=function(){seed=(seed*16807)%2147483647;return seed/2147483647},
/* 顏色取不到（樣式表被擋或沒載到）就用同一組預設值，不讓 addColorStop 丟錯 */
hue=["--sp-c1","--sp-c2","--sp-c3","--sp-c4","--sp-c5"].map(function(n,i){return V(n,["#e5484d","#3fb950","#4c8dff","#e9b949","#f08a3c"][i])}),lit=V("--sp-cell","#f4f0fa"),glow=V("--sp-glow","#ffe9b0"),tile=V("--sp-tile","#1e1238"),tile2=V("--sp-tile2","#5a34a8"),pc=["--sp-p1","--sp-p2","--sp-p3","--sp-p4"].map(function(n,i){return V(n,["#a4afb2","#28c8c8","#1b9e4b","#1f4fa8"][i])}),t0=performance.now(),done=false,P=[],
T=function(ms,c){setTimeout(function(){el.classList.add(c)},ms)};
/* 開場音效（沿用 Hub 的 splash.mp3）：和 t0 同時起播，1.05 秒的銅管重擊對上晶圓組好的閃光（FLY）。
   音量／靜音沿用掛機遊戲既有偏好 localStorage "ro-audio"（muted 總靜音、soundEnabled 音效開關、soundVolume、masterVolume，同 audio-prefs.mjs）；
   預設值（音效 50、總音量 100）對到 Hub 原版預設音量。減少動態、靜音都不建音效。play() 被瀏覽器擋就安靜放棄、不補播；晚到的起播時跳到現在的秒數；out() 時淡出停掉 */
var au=null,sfxAt=-1;
try{var ap=JSON.parse(localStorage.getItem("ro-audio")||"{}")||{},num=function(x,dflt){return Number.isFinite(x)?Math.min(100,Math.max(0,x)):dflt},
sv=num(ap.soundVolume,50),mv=num(ap.masterVolume,100),gv=Math.min(100,15*(sv/50)*(mv/100));
if(!calm&&!ap.muted&&ap.soundEnabled!==false&&gv>0){au=new Audio("/assets/ui-themes/idle-splash/splash.ec5c19095b01ce15.mp3");au.preload="auto";au.volume=Math.min(1,Math.pow(gv/100,1.6)*.9*6);
au.addEventListener("playing",function(){sfxAt=performance.now()-t0;var lag=sfxAt/1000-au.currentTime;if(lag>.08&&!done&&sfxAt<2500)try{au.currentTime=sfxAt/1000}catch{}},{once:true});
var pr=au.play();if(pr&&pr.catch)pr.catch(function(){au=null})}}catch{au=null}
function hush(){var a=au;if(!a)return;au=null;var v=a.volume,n=0,f=setInterval(function(){n++;try{a.volume=Math.max(0,v*(1-n/6))}catch{}if(n>=6){clearInterval(f);try{a.pause()}catch{}}},40)}
cv.width=W*dpr;cv.height=H*dpr;g.scale(dpr,dpr);
/* 晶圓在 logo 圖上的位置：圓心 (50.2%, 44.5%)、半徑 40.2%（量 icon-512.png 得到的），粒子重組後剛好落在 logo 的晶圓上 */
var B=156,bx=(W-B)/2,by=(H-B)/2,cx=bx+B*.502,cy=by+B*.445,rad=B*.402,N=19,S=rad*2/N,far=Math.max(W,H)*.62;
for(var y=0;y<N;y++)for(var x=0;x<N;x++){var dx=x+.5-N/2,dy=y+.5-N/2;if(dx*dx+dy*dy>(N/2-.15)*(N/2-.15))continue;
var a=rnd()*6.283,r=far*(.55+rnd()*.6);P.push({tx:cx+dx*S,ty:cy+dy*S,ox:Math.cos(a)*r,oy:Math.sin(a)*r,d:rnd()*.32+Math.sqrt(dx*dx+dy*dy)/N*.22,sw:(rnd()<.5?-1:1)*(1.1+rnd()*1.3),c:rnd()<.1?hue[rnd()*5|0]:lit,z:.7+rnd()*.9})}
/* 發光用的小圖：先畫好一顆，之後每顆粒子貼一次（比每顆算陰影快很多） */
var sp=d.createElement("canvas"),sg=sp.getContext("2d");sp.width=sp.height=48;var gr=sg.createRadialGradient(24,24,0,24,24,24);gr.addColorStop(0,"#fff");gr.addColorStop(.25,glow);gr.addColorStop(1,"transparent");sg.globalAlpha=.9;sg.fillStyle=gr;sg.fillRect(0,0,48,48);
/* 席次歸位：底座彩條在 logo 圖上是 x 14.8%～85.2%、y 89.8%～94.1%，四段比例 2：8：51：52（量 icon-512.png）。切成 57 格，每格一顆從晶圓落下來 */
var SEAT=[],NS=57,sw0=B*.704/NS,bar0=bx+B*.148,barY=by+B*.898,barH=B*.043,cut=[1,5,30,57],SE0=1300,SE1=1300+520;
for(var j=0;j<NS;j++){var src=P[(rnd()*P.length)|0],ci=j<cut[0]?0:j<cut[1]?1:j<cut[2]?2:3;SEAT.push({sx:src.tx,sy:src.ty,ex:bar0+sw0*(j+.5),ey:barY+barH/2,c:pc[ci],d:j/NS*.62+rnd()*.1})}
var FLY=1050,ease=function(k){return 1-Math.pow(1-k,3)},DUR=(SE1-SE0)*.3,nr=0,last=0,full=false,pct=-1,WAIT={loaded:0,total:0,sized:false,done:false};
/* 預載進度：null＝沒有預載（彩條照原動畫）；模組還沒執行（文件還在載）先當作「還不知道要載多少」 */
function pre(){try{var o=window.roOpeningPreload;return o?o.progress():d.readyState==="complete"?null:WAIT}catch{return null}}
/* 真實進度 real（0～1）：頁面自己的檔（code：程式、樣式、登入圖、清單，載完一個算一個）接著預載清單的位元組，同一條。總量中途變了（清單出來、舞台多了工作、換一輪），
   已經走過的不倒退，剩下的路按剩下的位元組分。CODE、LIST 是清單出來前的估計，差一點只影響前段走多快。
   畫面上的 shown 追 real：平常每秒最多 RATE；全部載完後 LAST 毫秒內走到底 */
var CODE=5.4e6,LIST=14e6,RATE=.6,LAST=450,HOLD=300,SLOW=4000,code=0,real=0,shown=0,was=false,seen=0,at=t0,end=0,rest=0,hund=0,moved=t0,ps=el.querySelector(".sp-pct"),say=el.querySelector(".sp-say");
function step(now){var pv=pre(),dt=Math.min(100,Math.max(0,now-at))/1000;at=now;
if(!pv||(pv.done&&!(pv.total>0)&&pct<0)){real=shown=1;pct=-1;ps.textContent="";say.textContent="正在準備";return pv}
var n=pv.sized?pv.loaded:Math.min(code,CODE),T=pv.sized?pv.total:CODE+LIST;
if(pv.sized!==was){was=pv.sized;seen=0}
if(n>seen&&T>seen){real+=(1-real)*Math.min(1,(n-seen)/(T-seen));moved=now}seen=n;
if(pv.done)real=1;else real=Math.min(real,.99);
if(pv.done&&!end){end=now;rest=1-shown}
shown=d.hidden?real:Math.min(real,shown+Math.min(Math.max((real-shown)*4,.08),RATE)*dt);
if(end&&!d.hidden)shown=Math.min(1,Math.max(shown,1-rest*(1-(now-end)/LAST)));
if(shown>=1&&!hund)hund=now;
var pn=Math.floor(shown*100+1e-6);if(pn>pct){pct=pn;el.setAttribute("data-pct",pct);ps.textContent=pct+"%"}
var s=pv.done?"準備好了":now-moved>SLOW&&!(pv.sized&&n>=T)?"網路比較慢，還在下載":!pv.sized?"正在準備":n<T?"正在下載畫面":"正在整理畫面";if(say.textContent!==s)say.textContent=s;
return pv}
function paint(now){var t=now-t0,i,p;
/* 飛行中不整張清掉，只蓋一層半透明的「擦掉」→ 粒子後面留拖尾 */
g.globalCompositeOperation="destination-out";g.globalAlpha=t<FLY+120?.3:1;g.fillRect(0,0,W,H);
/* 深色底座畫在同一張 canvas、粒子的下面（晶圓組好前後浮現、微微放大到位），這樣字飛進來時晶圓還在 */
var tk=Math.max(0,Math.min(1,(t-FLY+150)/380));if(tk>0){var ts=B*(.86+.14*ease(tk)),tx=bx+(B-ts)/2,ty=by+(B-ts)/2;g.globalCompositeOperation="source-over";g.globalAlpha=tk;g.fillStyle=tile;g.beginPath();if(g.roundRect)g.roundRect(tx,ty,ts,ts,ts*.22);else g.rect(tx,ty,ts,ts);g.fill();
/* 金字落定的那一下，紫色底從中間亮起來再沉回去 */
var pk=(t-FLY-480)/520;if(pk>0&&pk<1){var pg=g.createRadialGradient(cx,cy,0,cx,cy,B*.6);pg.addColorStop(0,tile2);pg.addColorStop(1,"transparent");g.save();g.clip();g.globalAlpha=Math.sin(pk*3.1416)*.85;g.fillStyle=pg;g.fillRect(bx,by,B,B);g.restore()}}
for(i=0;i<P.length;i++){p=P[i];var k=Math.max(0,Math.min(1,(t/FLY-p.d)/(1-.54))),e=ease(k),q=1-e,an=q*p.sw,co=Math.cos(an),si=Math.sin(an),
x=p.tx+(p.ox*co-p.oy*si)*q,y=p.ty+(p.ox*si+p.oy*co)*q;
if(k<=0)continue;
if(e<.985){g.globalCompositeOperation="lighter";g.globalAlpha=Math.min(1,k*3)*(.35+.65*q);var gs=(7+15*q)*p.z;g.drawImage(sp,x-gs/2,y-gs/2,gs,gs)}
g.globalCompositeOperation="source-over";g.globalAlpha=.25+.75*e;g.fillStyle=p.c;var s=(S-1.2)*(.45+.55*e);g.fillRect(x-s/2,y-s/2,s,s)}
/* 席次歸位：每顆沿著往外鼓的弧線落到自己的位置，落定後就是彩條的一格 */
step(now);
if(t>SE0)while(nr<NS&&shown>=(nr+1)/NS){p=SEAT[nr++];p.at=Math.max(SE0+(SE1-SE0)*p.d,t);last=Math.max(last,p.at)}
if(t>SE0)for(i=0;i<NS;i++){p=SEAT[i];if(p.at==null)continue;var sk=Math.max(0,Math.min(1,(t-p.at)/DUR));if(sk<=0)continue;var se=sk*sk*(3-2*sk),mx=(p.sx+p.ex)/2+(p.ex-cx)*.9,my=(p.sy+p.ey)/2-B*.08,u=1-se,
sx=u*u*p.sx+2*u*se*mx+se*se*p.ex,sy=u*u*p.sy+2*u*se*my+se*se*p.ey;
if(sk<1){g.globalCompositeOperation="lighter";g.globalAlpha=.55;g.drawImage(sp,sx-7,sy-7,14,14)}
g.globalCompositeOperation="source-over";g.globalAlpha=1;g.fillStyle=p.c;var sw=sk<1?S-1:sw0+.6,sh=sk<1?S-1:barH;g.fillRect(sx-sw/2,sy-sh/2,sw,sh)}
/* 彩條落滿才換成完整 logo（原本固定在 SE1+260；沒有預載時落滿得更早，時間不變） */
if(!full&&nr>=NS&&t>=SE1+260&&t>=last+DUR+100){full=true;el.classList.add("s4")}
/* 組好的瞬間：整片晶圓閃一下＋一圈光環往外擴散 */
var f=(t-FLY)/420;if(f>0&&f<1){g.globalCompositeOperation="lighter";g.globalAlpha=(1-f)*.55;g.fillStyle=glow;g.beginPath();g.arc(cx,cy,rad,0,6.283);g.fill();
g.globalAlpha=(1-f)*.8;g.strokeStyle=glow;g.lineWidth=2.5*(1-f)+.5;g.beginPath();g.arc(cx,cy,rad*(1+f*1.5),0,6.283);g.stroke()}
if(!done&&(t<SE1+600||!full))requestAnimationFrame(paint)}
if(calm){full=true;el.classList.add("s4")}else{requestAnimationFrame(paint);T(FLY+80,"s2");T(FLY+470,"s2b");T(FLY+300,"s3")}
/* 「可以看了」＝掛機遊戲主畫面第一個可見內容載好：未登入時是登入頁（#auth）——隨機挑的登入背景圖（#auth::before 的 background-image）載完、登入表單已畫出（#loginSubmit）；
   已登入還原（#auth 被隱藏）時是主畫面 #game 顯示出來。兩種都要 document 讀完（complete）。上限 MAX 到了不管有沒有好都收 */
var bgImg=null,bgUrl="";
function ready(){if(d.readyState!=="complete")return false;var a_=d.getElementById("auth");
if(a_&&!a_.classList.contains("hidden")){if(!d.getElementById("loginSubmit")||!/login-background-/.test(a_.className))return false;
var m=/url\(["']?([^"')]+)["']?\)/.exec(getComputedStyle(a_,"::before").backgroundImage||"");if(!m)return false;
if(m[1]!==bgUrl){bgUrl=m[1];bgImg=new Image();bgImg.src=bgUrl}return bgImg.complete&&bgImg.naturalWidth>0}
var gm=d.getElementById("game");return !!gm&&!gm.classList.contains("hidden")}
function out(){if(done)return;done=true;hush();if(full)el.classList.add("s4");box.style.opacity="0";
el.classList.add("sp-out");setTimeout(function(){el.remove()},calm?260:560)}
/* 預載還在跑就等它（彩條停在目前進度），沒有時間上限；STALL 毫秒整體沒進度才放行。沒有預載時和原本一樣（MIN 之後主畫面好了就收、MAX 一定收）。
   STALL＝20 秒：預載的位元組逐塊計，只有「Legacy 自己一支檔案下載中、其他什麼都沒載完」或建圖（hold）時看不到進度；
   最大一支地圖檔（世界樹 yggdrasil01.gnd 3.4 MB）在約 1.4 Mbps 的手機網路要 20 秒，短於這個會把慢但在動的線路當斷線 */
var MIN=calm?500:SE1+700,MAX=4200,STALL=20000,beat=t0,sig="",po=null;
try{po=new PerformanceObserver(function(l){beat=moved=performance.now();l.getEntries().forEach(function(e){code+=(/\.(?:m?js|css)(?:\?|$)/.test(e.name)?e.decodedBodySize:e.encodedBodySize)||0})});po.observe({type:"resource",buffered:true})}catch{}
var iv=setInterval(function(){var n=performance.now(),t=n-t0,pv=step(n),busy=!!pv&&!pv.done,s=pv?pv.loaded+"/"+pv.total+"/"+pv.sized:"";if(s!==sig||d.readyState!=="complete"){sig=s;beat=n}
if(busy?n-beat>=STALL:((pct<0||(hund&&n-hund>=HOLD))&&(t>=MAX||(t>=MIN&&ready()&&full)))){clearInterval(iv);try{if(po)po.disconnect()}catch{}out()}},60);
})()
