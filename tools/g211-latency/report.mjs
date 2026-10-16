import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

export async function writeMultiReport(r,scripts,out){
 const fmt=v=>v===null||v===undefined?'【資料不足，無法確認】':v;
 const lines=['# G8L-211 多角色正式環境量測','',`狀態：${r.status}。GM 情境：${r.scenario.status}。`,
 '',`目標：${r.meta.base}，PID ${r.meta.pid}；每輪每秒 CPU / 記憶體取樣，共 ${r.meta.durationSec} 秒。`,
 '',`新增角色：${r.provision?.newCharacterIds?.join(', ')??'完整續跑名單待最終核對'}；透過正常 UI 建立，測試旗標由既有 jobtest_ 規則設定。`,
 '', 'N 表示本次注入的不同測試角色觀看者；既存外部觀看者數量 UNKNOWN。每個角色一個獨立非持久 context，headless、空白 profile。登入狀態僅於記憶體傳遞，未寫入檔案。透過既有摺疊按鈕收合對話欄與 LOG，使 HP、SP、phase 同時位於 viewport；1280×800、390×844。所有輪次及重播使用同配置。',
 '', '| N | 寬度 | CPU 樣本 | CPU 正規化 avg/p95/max % | CPU 原始 avg/p95/max % | Working set avg/max MiB | Private avg/max MiB | req/s | response+stream+WS bytes | SSE 訊息/bytes | WS frames/bytes | taken=true |',
 '|---:|---:|---:|---|---|---|---|---:|---:|---|---|---:|'];
 for(const x of Object.values(r.rounds)){const s=x.server,c=x.client,t=v=>`${v.avg}/${v.p95}/${v.max}`;lines.push(`| ${x.viewers} | ${x.width} | ${s.samples} | ${t(s.cpuNormPct)} | ${t(s.cpuRawPct)} | ${s.workingSetMB.avg}/${s.workingSetMB.max} | ${s.privateMB.avg}/${s.privateMB.max} | ${c.reqPerSec} | ${c.bytes} | ${c.sseMessages}/${c.sseBytes} | ${c.wsFrames}/${c.wsBytes} | ${x.takenTrueCount} |`);}
 lines.push('','CPU 原始值為處理器時間增量除以經過時間，再乘 100；正規化值再除以邏輯處理器數。僅量測指定 Node PID。MiB=1048576 bytes；p95 使用 nearest rank。',
 '', '| N | 寬度 | 欄位 | 配對數/DB 欄位變化數 | p50 ms | p95 ms | max ms | 狀態 |',
 '|---:|---:|---|---|---:|---:|---:|---|');
 for(const x of Object.values(r.rounds))for(const [f,l]of Object.entries(x.latency))lines.push(`| ${x.viewers} | ${x.width} | ${f} | ${l.n}/${l.serverFieldChanges??0} | ${fmt(l.p50)} | ${fmt(l.p95)} | ${fmt(l.max)} | ${l.status} |`);
 lines.push('','延遲起點：每 100 ms SELECT 僅限名單內且 is_test=1 的 persistent_agent_live_status；比較上一筆實際欄位值，僅 HP、SP、runtime_phase 值改變才建立事件，採該變更列的 DB updated_at epoch。終點：同一角色同欄位值實際改變，在 requestAnimationFrame 確認元素位於 viewport 且可見後記錄。僅接受 15 秒內唯一的值配對。snapshot authoritativeAt 不參與配對。',
 '', '此為 DB 欄位變化到可見 DOM 的量測。Native 實際 HP/SP 變動至 DB exporter 的時間未量測。updated_at 是可覆寫欄位；兩次 SELECT 間已被覆寫的中間狀態無法還原，故不能宣稱精確的 map-server 事件端到端延遲。原始 changes、dom、匹配樣本、時鐘校準及最大輪詢間隔皆保留。headless requestAnimationFrame 為可見 DOM 時點，實體顯示器完成繪製時間未量測。',
 '', 'N=0 沒有 DOM 觀看者，HP/SP/phase 延遲為 NOT_APPLICABLE_NO_VIEWER，保留空值。欄位沒有樣本時保留 NOT_MEASURED。數據只計確實改變的欄位；座標變化、重複快照與計時器不計入。少於 20 筆會保留實際筆數，完整情境驗收仍為未完成。',
 '', '先前數字更正：390 寬 p50/p95=141/413 ms；1280 寬=114.5/307.5 ms。它們量的是 snapshot authoritativeAt == DB updated_at 到相符 snapshot 的 DOM mutation，即已抓取快照的交付延遲。它們沒有量到真正欄位狀態改變到 DOM 的端到端時間，不能與本輪欄位延遲混用。',
 '', `GM 預檢：HTTP ${r.scenario.preflight?.http??'UNKNOWN'}，${r.scenario.preflight?.error??r.scenario.preflight?.state??'UNKNOWN'}。未啟用正式環境設定或重啟服務。測試目標在每次 GM 呼叫前 SELECT 驗證 is_test=1，明確排除 150075。`,
 '', 'GM 驅動的 AFK→補給→待機固定情境：BLOCKED。新角色由正常建立流程自動進入 AUTO_FARM；本輪觀察自然遊戲行為，補給與每欄 20 筆不作保證。scenario.mjs 保存現有 GM 呼叫、前置身分驗證、最終命令狀態輪詢及 Native receipt，after-run.ps1 重用同名單與腳本。GM 通道停用時，無法完成使用者要求的相同 scripted state changes；本報告不宣稱前後版本情境驗收成立。',
 '', '流量：沿用 Playwright request/response/requestfinished 端點統計及 CDP SSE chunks、WS frames。只保留 path，不保留 query、cookie、header 值與 request body。bytes 為完成 HTTP response body+headers、SSE stream chunks 及 WS payload；不含 TCP/TLS、request payload 或其他用戶流量。暖機已建立 SSE 的起始請求數及標頭不重複計算。跨窗口未完成普通 HTTP response 不列 body。',
 '', '唯讀 viewer route 會阻擋登入以外的寫入，並停用瀏覽器 HTTP cache。每輪相同 10 秒暖機。測試觀測的 DB SELECT 也會增加 DB 負載；每輪使用相同 100ms cadence，N=0 沒有角色觀察 SQL。正常登入及 GET 有既存服務的 session/presence 等副作用。正式環境程式及設定沒有直接寫入。登入依同來源單筆 admission 規則依序提交，429 遵守 Retry-After；登入狀態只在記憶體快取。HTTP 統計窗口包含 sampler 啟動耗時，req/s 依實際窗口秒數計算；CPU 為獨立 sampler 的 60 筆每秒樣本。',
 '', `程式來源 SHA256：dashboard 前 ${r.source.dashboardShaBefore}；後 ${r.source.dashboardShaAfter??'PENDING'}。app.js 前 ${r.source.appShaBefore}；後 ${r.source.appShaAfter??'PENDING'}。使用者提供版本 ${r.source.userVersion}；部署目錄無 .git，獨立 git 驗證 UNKNOWN。`,
 '', `名單：${join(scripts,'roster.json')}。重播：${join(scripts,'after-run.ps1')}。情境：${join(scripts,'scenario.mjs')}。`,
 '', `清理：${JSON.stringify(r.cleanup)}。taken=true 總數：${r.takenTrueCount??Object.values(r.rounds).reduce((s,x)=>s+x.takenTrueCount,0)}。`,
 '', '| Review finding | 處置 | 理由 |','|---|---|---|',
 '| 先前快照交付延遲被解讀為欄位端到端延遲 | FIX_MINIMAL | 分欄比較實際值改變，保留時鐘、原始變化及配對。 |',
 '| GM 通道停用 | RETURN_TO_USER | 503 fixture_transport_disabled；設定及重啟均受明文禁止，未修改。 |',
 '| Native 變化至 exporter 未有事件時間證據 | RETURN_TO_USER | 將 DB 欄位量測與完整 Native 端到端驗收分開，保留未知。 |');
 if(r.meta.resumedAt)lines.push('',`續跑：${r.meta.resumedAt}。${r.meta.resumeReason} 保留輪次：N=0、N=1，兩種寬度各 60 筆；登入準備期修正未改動取樣、欄位配對、畫面配置或流量統計方法。`);
 for(const x of Object.values(r.rounds)){lines.push('',`## N=${x.viewers}，${x.width} 各端點`,'','| Path | Requests | req/s | bytes | failed |','|---|---:|---:|---:|---:|');for(const[p,e]of Object.entries(x.client.endpoints))lines.push(`| ${p} | ${e.count} | ${e.reqPerSec} | ${e.bytes} | ${e.failed} |`);}
 if(r.failure)lines.push('','中斷證據：'+JSON.stringify(r.failure));
 await writeFile(join(out,'RESULT.md'),lines.join('\n')+'\n');
}

export async function writeReport(r, scripts, out) {
  // Normalize retained samples to the same Node wall clock, including resumed runs.
  for(const [width,l] of Object.entries(r.latency)) {
    if(l.clock.appliedDbOffsetMs == null) {
      const file=join(out,`latency-${width}-samples.json`), samples=JSON.parse(await readFile(file,'utf8'));
      const offset=l.clock.db.offsetMs;
      for(const s of samples){delete s.previousPoll;s.tServerShared=s.tServer-offset;if(s.matched)s.domMs=Math.round((s.tDom-s.tServerShared)*10)/10;}
      const st=a=>{const b=[...a].sort((x,y)=>x-y),p=n=>b[Math.max(0,Math.ceil(n*b.length/100)-1)]??null;return {n:b.length,p50:p(50),p95:p(95),max:b.at(-1)??null,min:b[0]??null};};
      l.serverToDomMutationMs=st(samples.filter(s=>s.matched).map(s=>s.domMs));
      l.selfStateToDomMutationMs=st(samples.filter(s=>s.matched&&s.selfChanged).map(s=>s.domMs));
      l.clock.appliedDbOffsetMs=offset;
      await writeFile(file,JSON.stringify(samples,null,1));
    }
  }

  for (const l of Object.values(r.load)) {
    l.actualActiveViewers = l.browserStateAtEnd.filter(v=>v.inGame && !v.taken).length;
    l.status = l.actualActiveViewers === l.viewers ? 'MEASURED' : 'BLOCKED_REQUESTED_ACTIVE_VIEWERS';
  }
  r.status = r.failure || r.meta.levels.some(level=>r.load[level]?.server.samples!==r.meta.durationSec) || r.meta.widths.some(width=>!(r.latency[width]?.matchedSamples>=20)) || Object.values(r.load).some(l=>l.status !== 'MEASURED') ? 'PARTIAL' : 'COMPLETE';
  r.scopeNotes = ['Initial inherited account verifier selected character metadata after finding is_test=0. Corrected to early return before character SELECT. Non-test account never logged in or used for browser measurement.'];
  await writeFile(join(out,'RESULT.json'),JSON.stringify(r,null,1));
  const lines = [
    '# Production Dashboard 唯讀基準量測', '',
    `狀態：${r.status}。10 contexts 量測已完成；10 位持續觀看者的驗收受單角色連線接管限制。`, '',
    `時間：${r.meta.startedAt} 至 ${r.meta.finishedAt}，全程 ${r.meta.durationTotalSec} 秒。`,
    `目標：PID ${r.meta.pid}，${r.meta.base}。每級 ${r.meta.durationSec} 秒，每秒取樣一次。`, '',
    '| Viewers | 樣本 | CPU 正規化 avg / p95 / max % | CPU 原始 avg / p95 / max % | Working set avg / max MiB | Private avg / max MiB | Requests | req/s | Response + stream bytes | bytes/s | SSE messages / payload bytes | WS frames / bytes |',
    '|---:|---:|---|---|---|---|---:|---:|---:|---:|---|---|',
  ];
  const triple = s => `${s.avg} / ${s.p95} / ${s.max}`;
  for (const l of Object.values(r.load)) {
    const s=l.server,c=l.client;
    lines.push(`| ${l.viewers} | ${s.samples} | ${triple(s.cpuNormPct)} | ${triple(s.cpuRawPct)} | ${s.workingSetMB.avg} / ${s.workingSetMB.max} | ${s.privateMB.avg} / ${s.privateMB.max} | ${c.requests} | ${c.reqPerSec} | ${c.bytes} | ${c.bytesPerSec} | ${c.sseMessages} / ${c.sseBytes} | ${c.wsFrames} / ${c.wsBytes} |`);
  }
  for(const l of Object.values(r.load)) if(l.status!=='MEASURED') lines.push('', `**${l.viewers} viewers 限制：${l.viewers} 個 context 均進入 game，但結束時只有 ${l.actualActiveViewers} 個未被接管。其餘 ${l.viewers-l.actualActiveViewers} 個 taken=true。此列不可解讀為 ${l.viewers} 位持續觀看者的負載。**`);
  lines.push('', 'CPU 原始值 = 100 × CPU 時間增量 / 實際經過時間；正規化值再除以邏輯處理器數。CPU 與記憶體只涵蓋指定 Node PID，不含資料庫、Native、Chromium。MB 欄以 1 MiB = 1048576 bytes 計算。p95 採 nearest rank。', '',
    '| 寬度 | 精確配對樣本 / DB 更新 | 狀態時間戳至 DOM p50 / p95 / max ms | HP/SP/階段實際變更 | HP/SP/階段至 DOM 樣本 |',
    '|---:|---:|---|---:|---:|');
  for(const [w,l] of Object.entries(r.latency)) {
    const s=l.serverToDomMutationMs;
    lines.push(`| ${w} | ${l.matchedSamples} / ${l.serverChanges} | ${s.p50??'UNKNOWN'} / ${s.p95??'UNKNOWN'} / ${s.max??'UNKNOWN'} | ${l.selfChanges} | ${l.selfStateToDomMutationMs.n} |`);
  }
  lines.push('', '延遲方法：每 100 ms 執行指定測試角色的 SELECT，使用 MySQL UNIX_TIMESTAMP(updated_at) 取得伺服器 epoch。頁面 MutationObserver 經 exposeBinding 回傳時間與 minimapLive 的 authoritativeAt；僅接受 mapPosition、hpText、spText、location 的 mutation，且時間戳必須完全相等。每筆 DB 更新只計一次。獨立的 mapFreshness 本機計時 mutation 排除。', '',
    '此數據代表伺服器狀態快照到相關 DOM mutation 的延遲。HP/SP/階段未變化時，其變化延遲為【資料不足，無法確認】。DOM mutation 時點早於畫面完成繪製，不能作為實際顯示器呈現延遲。', '',
    '時鐘：Node 與 headless Chromium 位於同一台 Windows。每個寬度執行 8 次瀏覽器時鐘校準，採最短往返樣本的 midpoint offset；資料庫時鐘另行 SELECT 校驗。全部校準值在 RESULT.json。DB 輪詢僅記錄已觀察到的快照，兩次輪詢間被覆寫的狀態不納入；匹配不到的更新保留為 unmatched。', '',
    '流量：Playwright request/response/requestfinished/requestfailed 分別記錄起始、狀態、完成與失敗。端點僅保留 path，不保留 query/header/body。完成請求使用 request.sizes() 的 responseBodySize + responseHeadersSize；既有 SSE 連線使用 CDP Network.dataReceived，SSE payload bytes 另列，避免重複相加。WS 以 UTF-8 或 binary base64 解碼後 bytes 計數。', '',
    '跨窗口限制：warmup 已建立的 SSE 仍計流量，該連線的起始請求與標頭不重複計入。測量結束前尚未完成的普通 HTTP body 不計入，已記錄其 request。此為應用層估計，未包含 TCP/IP、TLS、HTTP chunk framing，也未捕獲其他客戶端。', '',
    '唯讀限制：只送 GET 與登入表單 POST /api/account。瀏覽器嘗試的其他寫入請求皆由工作目錄內的 Playwright route 中止，blockedWrites 記錄於 JSON。正常登入與 GET 觀看仍會觸發既有服務的 session/activity/presence 副作用；量測腳本未直接修改 Production 檔案或資料庫。路由攔截會停用瀏覽器 HTTP cache，已以 warmup 排除首次載入。此條件重跑時須保持一致。', '',
    'Viewers 為本次注入的獨立非持久 browser contexts。登入狀態只留記憶體，從已驗證測試帳號的登入 context 複製至全新 viewer context；登入 context 隨即關閉。10 viewers 在 3 個已驗證測試帳號間輪替，共用角色。dashboard.mjs:11855 明列每角色僅一條 active state-stream；結束檢查證實 7 個 context taken=true。指定 secrets 目錄僅有 7 個檔案，其中 4 個其他測試憑證檔各對應單帳號，完整名稱及欄位結構檢查不足以提供另外 7 個獨立測試角色。本次不新增帳號或更動單角色連線策略。既存外部 viewers 未關閉，0 代表本次注入 0；全站實際觀看人數為 UNKNOWN。', '',
    'Access log：檢查 dashboard.mjs 的 HTTP handler 與 logging 呼叫，未找到每次 HTTP 存取的 access log；目前 state.json 指向的 stdout/stderr 於各測量窗口只讀增量、統計新增 bytes 與 access 格式行數，結果在各級 processLogWindow。未複製原始 log 內容。', '',
    `版本：使用者指定 ${r.source.gitUserSupplied}。部署目錄沒有 .git，該 git 標籤獨立驗證狀態為 UNKNOWN。`,
    `dashboard.mjs SHA256 前：${r.source.sha256}；後：${r.source.sha256After}。`, '',
    '腳本：'+['measure.mjs','lib-common.mjs','lib-viewer.mjs','sample-load.ps1','verify-accounts.mjs','report.mjs'].map(x=>join(scripts,x)).join('、'), '',
    '截圖：'+Object.values(r.screenshots).join('、'), '',
    '原始證據：load-0.jsonl、load-1.jsonl、load-10.jsonl、latency-1280-samples.json、latency-390-samples.json、RESULT.json。', '',
    '| Review finding | 處置 | 證據與理由 |',
    '|---|---|---|',
    '| 非測試旗標後仍讀取角色 metadata | FIX_MINIMAL | 初次 verifier 輸出重現；inspectAccount 已先驗旗標並 early return。 |',
    '| SSE bytes 與 request 起始數遺漏 | FIX_MINIMAL | 原版只在 finished 計數；改為 request/response/finished 與 CDP stream chunks。 |',
    '| 無關 DOM mutation 配對 | FIX_MINIMAL | 原版找 payload 後任意 DOM；改為唯一快照時間、HP、座標及指定渲染節點。 |',
    '| DB 時區及共用時鐘 | FIX_MINIMAL | 改用 DB epoch，保留雙方校準並換算至 Node wall clock。 |',
    '| 10 位持續觀看者不足 | RETURN_TO_USER | 原始碼及 7 個 taken=true 證實單角色接管；需要另外 7 組不同測試角色憑證。 |',
    '| git 標籤獨立核實 | NO_FIX | 部署目錄沒有 .git，保留 UNKNOWN 與前後 SHA256，符合唯讀範圍。 |', '',
    '初次執行沿用的 verify-accounts.mjs 時，既有 inspectAccount 在 is_test=0 後仍 SELECT 了該帳號的角色 metadata。已修正為先驗證旗標並立即排除；該帳號未登入、未進行任何遊戲操作。完整量測僅使用 is_test=1 帳號。', '',
    '每級各 endpoint 的 count、req/s、bytes、failed 以及每個 viewer 的結果均見 RESULT.json。',
  );
  for(const l of Object.values(r.load)){
    lines.push('', `## ${l.viewers} viewers 各端點`, '', '| Path | Count | req/s | Response bytes | Failed |', '|---|---:|---:|---:|---:|');
    for(const [p,e] of Object.entries(l.client.endpoints))lines.push(`| ${p} | ${e.count} | ${e.perSec} | ${e.bytes} | ${e.failed} |`);
  }
  if(r.failure)lines.push('', '**量測中斷，詳見 RESULT.json failure 與已完成階段。**');
  await writeFile(join(out,'RESULT.md'),lines.join('\n')+'\n');
  await writeFile(join(out,'README.md'),[
    '# 重跑與部署前後比較', '',
    '在此工作目錄以 PowerShell 執行。先確認目標 PID 與 base URL，所有輸出放在指定 output directory。', '',
    '```powershell', `Set-Location '${scripts}'`, 'npm install', 'npx playwright install chromium',
    'node verify-accounts.mjs',
    `node measure.mjs --pid ${r.meta.pid} --base ${r.meta.base} --levels 0,1,10 --duration 60 --warmup 10 --latency-seconds ${r.meta.latencySeconds} --widths 1280,390 --out '${out}'`, '```', '',
    '部署後以新 PID 與相同參數重跑，--out 指向另一個本機資料夾，例如此目錄下 after-deploy；保留此 baseline 證據。可用 --accounts 指定以分號分隔的非機密 label，--latency-account 指定單一 label；預設為 test-accounts-20261015.json[1]。--skip-load 與 --skip-latency 用於單一階段診斷，完整報告請保持兩者皆執行。', '',
    '依賴：Node、PowerShell、mysql2、Playwright Chromium。憑證僅由 C:\\Users\\Administrator\\.ro-secrets 讀入記憶體；測試帳號先以 SELECT 查 web_account_flags.is_test=1，再讀取其角色。排除 character 150075；非測試帳號不讀取角色。DB 連線沿用既有 lib-common 的 runtime secrets.json，該檔只讀且任何值皆不輸出。', '',
    '環境參數：RO_SECRETS_DIR、RO_RUNTIME_DIR、RO_DB_HOST、RO_DB_PORT、RO_DB_USER、RO_DB_NAME。全部程式檔固定在此工作目錄，Production 目錄僅讀取。程序 finally 關閉 Chromium 與本次 sampler；Ctrl+C 同樣清理。', '',
    '比較 CPU avg/p95/max、working/private MiB、每 viewer 與 aggregate req/s、response/stream bytes/s、SSE/WS、各 path 頻率，以及相同寬度的延遲樣本數、未匹配比例、p50/p95/max。對齊帳號、角色、Native 活動、既存 viewers、時段、warmup、寫入阻擋與 cache 行為，並比對 source SHA256。樣本不足或角色沒有 HP/階段變化時保持 UNKNOWN。量測 10 位持續觀看者需 10 個不同角色的 is_test=1 帳號；將已授權憑證放在既有 test-accounts-20261015.json 的 accounts 陣列，腳本即可逐一唯讀驗證。', '',
    '完整量測途中失敗時，可在已有三組完整負載結果的相同 --out 使用 --skip-load --resume-load 接續延遲；程式檢查 PID、URL 及每級樣本數吻合，保留原始窗口與 resumedAt。此選項不操作 Production 服務。', '',
    'RESULT.json 為完整機器可讀結果，RESULT.md 為解讀與各端點表格；每秒 raw samples 與 bounded unique timestamp latency samples 可追溯統計。截圖只在 game 可見且密碼表單隱藏時儲存，檔名固定 screenshot-1280.png / screenshot-390.png。',
  ].join('\n')+'\n');
}
