// G8L-211 idle-splash（使用者 11/27）：掛機遊戲開啟時的 logo 開場動畫，移植自 g8land-hub public/splash.js（同流程、同時序），logo 右下的「Hub」改成「IDLE」。
//   光粒子旋進來重組成晶圓 → 閃光＋光環、深色底座浮現 → 金色 G8LAND 從左飛入、IDLE 從右飛入 → 席次色塊落成底座彩條 → 換完整 logo → 主畫面第一個可見內容載好就淡出。
//   每次開啟只播一次（sessionStorage idleSplash）；系統設「減少動態」只淡入淡出；CSS 只動位移、縮放、透明度；整層 pointer-events:none，不擋既有載入。
//   自動化瀏覽器（navigator.webdriver，Playwright 等）預設不播，免得蓋住既有畫面測試；要錄開場就加 ?splash=1。
//   素材由 scripts/gen-idle-splash-logo.py 產生（app-icon/idle-splash.webp）。
(function(){var d=document,R=d.documentElement;if(navigator.webdriver&&!/[?&]splash=1(&|$)/.test(location.search))return;try{if(sessionStorage.getItem("idleSplash"))return;sessionStorage.setItem("idleSplash","1")}catch{return}
var calm=matchMedia("(prefers-reduced-motion:reduce)").matches,el=d.createElement("div"),L="/app-icon/idle-splash.webp?v=1";el.id="splash";el.setAttribute("aria-hidden","true");
el.innerHTML='<div class="sp-bg"></div><canvas></canvas><div class="sp-box"><img class="sp-band" src="'+L+'" alt=""><img class="sp-idle" src="'+L+'" alt=""><div class="sp-shine"></div><img class="sp-full" src="'+L+'" alt=""></div>';var st=d.createElement("style");st.textContent=":root{--sp-bg:#1e1238;--sp-cell:#f4f0fa;--sp-tile:#1e1238;--sp-tile2:#5a34a8;--sp-p1:#a4afb2;--sp-p2:#28c8c8;--sp-p3:#1b9e4b;--sp-p4:#1f4fa8;--sp-glow:#ffe9b0;--sp-c1:#e5484d;--sp-c2:#3fb950;--sp-c3:#4c8dff;--sp-c4:#e9b949;--sp-c5:#f08a3c}\n#splash{position:fixed;inset:0;z-index:2147482000;display:grid;place-items:center;pointer-events:none}\n#splash .sp-bg{position:absolute;inset:0;background:var(--sp-bg);transition:opacity .42s ease}\n#splash>canvas{position:absolute;inset:0;width:100%;height:100%;display:block;transition:opacity .3s ease}\n#splash .sp-box{position:relative;width:156px;height:156px;transform-origin:0 0;transition:transform .5s cubic-bezier(.6,0,.2,1),opacity .46s ease;will-change:transform}\n#splash .sp-box>*{position:absolute;inset:0;width:100%;height:100%;display:block;border-radius:22%}\n#splash .sp-band{clip-path:inset(34% 0 46% 0);opacity:0;transform:translateX(-135%) scale(1.25);transition:opacity .16s ease,transform .46s cubic-bezier(.16,1,.3,1.12)}\n#splash .sp-idle{clip-path:inset(74% 0 12.9% 67.5%);opacity:0;transform:translateX(90%);transition:opacity .16s ease,transform .4s cubic-bezier(.16,1,.3,1.1)}\n#splash .sp-shine{clip-path:inset(34% 0 46% 0);overflow:hidden;mix-blend-mode:screen}\n#splash .sp-shine::before{content:'';position:absolute;inset:0;background:linear-gradient(105deg,transparent 38%,var(--sp-glow) 50%,transparent 62%);opacity:.75;transform:translateX(-110%);transition:transform .55s ease-out}\n#splash.s2b .sp-shine::before{transform:translateX(110%)}\n#splash .sp-full{opacity:0;transition:opacity .3s ease}\n#splash.s2 .sp-band,#splash.s3 .sp-idle{opacity:1;transform:none}\n#splash.s4 .sp-full{opacity:1}#splash.s4>canvas{opacity:0}\n#splash.sp-out .sp-bg{opacity:0}\n@media (prefers-reduced-motion:reduce){#splash .sp-box,#splash .sp-box>*{transition:opacity .2s ease;transform:none}}";d.head.appendChild(st);d.body.appendChild(el);
var box=el.querySelector(".sp-box"),cv=el.querySelector("canvas"),g=cv.getContext("2d"),cs=getComputedStyle(R),V=function(n){return cs.getPropertyValue(n).trim()},
W=innerWidth,H=innerHeight,dpr=Math.min(2,devicePixelRatio||1),seed=11,rnd=function(){seed=(seed*16807)%2147483647;return seed/2147483647},
hue=["--sp-c1","--sp-c2","--sp-c3","--sp-c4","--sp-c5"].map(V),lit=V("--sp-cell"),glow=V("--sp-glow"),tile=V("--sp-tile"),tile2=V("--sp-tile2"),pc=["--sp-p1","--sp-p2","--sp-p3","--sp-p4"].map(V),t0=performance.now(),done=false,P=[],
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
var FLY=1050,ease=function(k){return 1-Math.pow(1-k,3)};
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
if(t>SE0)for(i=0;i<NS;i++){p=SEAT[i];var sk=Math.max(0,Math.min(1,((t-SE0)/(SE1-SE0)-p.d)/.3));if(sk<=0)continue;var se=sk*sk*(3-2*sk),mx=(p.sx+p.ex)/2+(p.ex-cx)*.9,my=(p.sy+p.ey)/2-B*.08,u=1-se,
sx=u*u*p.sx+2*u*se*mx+se*se*p.ex,sy=u*u*p.sy+2*u*se*my+se*se*p.ey;
if(sk<1){g.globalCompositeOperation="lighter";g.globalAlpha=.55;g.drawImage(sp,sx-7,sy-7,14,14)}
g.globalCompositeOperation="source-over";g.globalAlpha=1;g.fillStyle=p.c;var sw=sk<1?S-1:sw0+.6,sh=sk<1?S-1:barH;g.fillRect(sx-sw/2,sy-sh/2,sw,sh)}
/* 組好的瞬間：整片晶圓閃一下＋一圈光環往外擴散 */
var f=(t-FLY)/420;if(f>0&&f<1){g.globalCompositeOperation="lighter";g.globalAlpha=(1-f)*.55;g.fillStyle=glow;g.beginPath();g.arc(cx,cy,rad,0,6.283);g.fill();
g.globalAlpha=(1-f)*.8;g.strokeStyle=glow;g.lineWidth=2.5*(1-f)+.5;g.beginPath();g.arc(cx,cy,rad*(1+f*1.5),0,6.283);g.stroke()}
if(!done&&t<SE1+600)requestAnimationFrame(paint)}
if(calm){el.classList.add("s4")}else{requestAnimationFrame(paint);T(FLY+80,"s2");T(FLY+470,"s2b");T(FLY+300,"s3");T(SE1+260,"s4")}
/* 「可以看了」＝掛機遊戲主畫面第一個可見內容載好：未登入時是登入頁（#auth）——隨機挑的登入背景圖（#auth::before 的 background-image）載完、登入表單已畫出（#loginSubmit）；
   已登入還原（#auth 被隱藏）時是主畫面 #game 顯示出來。兩種都要 document 讀完（complete）。上限 MAX 到了不管有沒有好都收 */
var bgImg=null,bgUrl="";
function ready(){if(d.readyState!=="complete")return false;var a_=d.getElementById("auth");
if(a_&&!a_.classList.contains("hidden")){if(!d.getElementById("loginSubmit")||!/login-background-/.test(a_.className))return false;
var m=/url\(["']?([^"')]+)["']?\)/.exec(getComputedStyle(a_,"::before").backgroundImage||"");if(!m)return false;
if(m[1]!==bgUrl){bgUrl=m[1];bgImg=new Image();bgImg.src=bgUrl}return bgImg.complete&&bgImg.naturalWidth>0}
var gm=d.getElementById("game");return !!gm&&!gm.classList.contains("hidden")}
function out(){if(done)return;done=true;hush();el.classList.add("s4");box.style.opacity="0";
el.classList.add("sp-out");setTimeout(function(){el.remove()},calm?260:560)}
var MIN=calm?500:SE1+700,MAX=4200,iv=setInterval(function(){var t=performance.now()-t0;if(t>=MAX||(t>=MIN&&ready())){clearInterval(iv);out()}},60);
})()
