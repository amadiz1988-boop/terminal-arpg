// Operator hints for KRM error codes. Hints explain and suggest; they never
// change a verdict, retry an operation or grant authority.
import {failureSignature} from './krm-deployment-failures.mjs';

export const ERROR_HINTS_VERSION='krm-error-hints-v1';
const CONTINUATION_REASONS=Object.freeze({
  AUTHORITY_TOOLING_SHA_NOT_RELEASE_PIN:['authority 的 tooling_sha 與 release 封存的 executor_exact_sha 不同','重新發布該 release 的 named admission，讓 tooling_sha 等於封存 pin'],
  SOURCE_NOT_CLEAN:['工具 worktree 有未提交或未追蹤檔案','用乾淨的 canonical clone 執行；git status 必須為空'],
  REPOSITORY_CHANGED:['origin 不是 canonical repository','把 origin 指回 canonical GitHub repository'],
  HEAD_NOT_PUBLISHED_TOOLING_REF:['HEAD 尚未發布到 tooling ref，remote 也不包含它','git fetch origin 後切到 origin/main 最新，或先推送 HEAD'],
  CONTINUATION_FACTS_MISSING:['無法從 Git 證明 pin 到 HEAD 的關係','確認 pinned SHA 已存在本機（git fetch origin），HEAD 為目前 checkout'],
  PIN_NOT_ANCESTOR_OF_HEAD:['封存 pin 不在 HEAD 的歷史中','切到包含 pin 的 main；若 main 被改寫，需重新 seal release'],
  RELEASE_CONTENT_CHANGED:['pin 之後的合併改到 release 內容或非工具檔','檢查 details.rejected；內容變更需重新 seal，非工具檔需移到獨立 release'],
  FINGERPRINT_OR_DIFF_UNBOUND:['executor 指紋或 diff 雜湊無法計算','確認 Git 可讀且工作目錄完整'],
});
const RULES=Object.freeze([
  [/EXECUTOR_CHANGED$/,'目前 executor 檔案的指紋與 release 封存值不同','切回封存的 executor_exact_sha，或改用已發布且只改工具的 main'],
  [/TOOLING_CONTINUATION_RECORD/,'收據中的工具延續紀錄無法由 Git 重新證明','保留收據；確認對應 commit 仍在 canonical repo（git fetch origin）'],
  [/RETAINED_TOOLING/,'封存的 executor/abort/dashboard helper 檔案在延續範圍外被改動','只允許延續 diff 內的檔案變動；還原其他工具檔'],
  [/MAIN_EXACT_PIN/,'工具 HEAD 不乾淨、不是 canonical repo，或尚未發布到 main','git fetch origin；HEAD 需為已推送到 origin/main 的 commit 且 tree 乾淨'],
  [/RELEASE_NOT_ADMITTED/,'authority ref 沒有這個 release 的 ACTIVE admission','執行 named admission 發布，digest/owner/product_version 須與 release 相同'],
  [/CANONICAL_AUTHORITY_REQUIRED|AUTHORITY_SCHEMA/,'authority 檔案 schema、狀態或 tooling_ref 不符','檢查 canonical-deployment-authority-v2 檔案與 release 的 tooling ref'],
  [/AUTHORITY_PARENT_CHANGED|AUTHORITY_COMMIT_INVALID|REF_AMBIGUOUS|REF_SHA/,'authority 或 tooling ref 在讀取期間變動或無法解析','git fetch origin 後重跑；不要手改 ref'],
  [/REPOSITORY_CHANGED/,'origin 不是 canonical repository','把 origin 指回 canonical GitHub repository'],
  [/GIT_(AUTHORITY_UNAVAILABLE|FAILED)|GIT_ENV/,'Git 指令失敗或有外部 GIT_* 環境變數','等待其他 git 程序結束、清除 GIT_* 環境變數後重跑；不要結束 git 程序'],
  [/EXECUTOR_EXACT_SHA_MISMATCH/,'工具 HEAD 與 release 封存的 executor_exact_sha 不同，且未證明為只改工具的延續','執行 v2-preflight --collect-all true，依 git.* 列的 reason 修正（clean、published、tooling_diff）'],
  [/FINITE_ARCHIVE|ARCHIVE_PLAN|COPY_PLAN|ARCHIVE_CAP/,'封存計畫缺少或超過核准的 archive limits','以 archivePlanOnly 重新產生 copy_plan/archive_plan，並用原核准 limits 執行 krm-seal-capacity plan'],
  [/RELEASE_(OWNER|DATA|DIGEST)|SEAL|DIGEST/,'release data 封存或 digest 不一致','用 seal 工具重新產生 release data；不要手改 JSON'],
  [/(^|_)LEASE|FENCE|PENDING/,'lease、pending、owner 或 fence 與目前狀態不一致','以 lease.json 的 lease_id/fence 重下參數；確認沒有其他 owner 持有 lease'],
  [/LOCK/,'executor.lock.json 存在或被其他程序持有','確認沒有執行中的 executor；需要時走 governed stale-lock recovery'],
  [/ROLLBACK|PREIMAGE/,'rollback 備份或 preimage 不完整','重新產生 preimage 備份，確認每個變更都有可還原的前像'],
  [/CAPACITY|STORAGE/,'容量計畫缺少或未通過','執行 storage-budget-guard 並保存 PASS 結果'],
  [/RUNTIME|PID|SINGLE_RUNTIME|SERVICE_OWNERSHIP|OWNERSHIP/,'服務程序身分或數量與基線不同','執行 runtime-guard，確認 login/char/map/dashboard 各一'],
  [/HEALTH/,'健康檢查未通過或讀回失敗','檢查 8788 Dashboard 與 rAthena 服務，再重跑 health'],
  [/PROVENANCE|VERIFIER/,'驗收 verifier provenance 與 authority 不一致','確認收據內 executor_sha/fingerprint 與 authority 或延續紀錄一致'],
  [/CONSOLE_ERRORS/,'瀏覽器有非 Cloudflare 來源的 console error','修正該錯誤；只有 Cloudflare 來源的錯誤會被忽略並記錄'],
  [/ACCEPTANCE|BROWSER|USER_VISUAL/,'驗收證據缺漏、雜湊不符或 gate 為 false','重新產生驗收檔，desktop/mobile/browser gate 需全數 pass'],
  [/TERMINAL|FINAL_RECEIPT|FINAL_MANIFEST/,'終結序列或 final receipt 不完整','先執行 finalize 的唯讀檢查；不要手改 receipt/journal/state'],
  [/STALE_BRANCH/,'候選分支的基底不是目前 Production','以目前 Production 基底重建候選'],
  [/SECRET/,'必要的 secret key 不存在','補齊環境中的 secret key 名稱（只檢查存在，不讀值）'],
  [/SCHEMA_MIGRATION|DATABASE|SQL/,'資料庫 schema 或 SQL 狀態與 release 合約不同','確認 schema_before 與實際 DB 一致；SQL 走 migration'],
  [/HASH|CHANGED|DRIFT|MISMATCH/,'證據檔雜湊或內容在封存後變動','找出變動來源；重新產生證據，不要手改 state/lease/journal/receipt'],
  [/INVALID_JSON|Unexpected token|JSON/,'輸入檔不是有效 JSON','確認檔案未截斷且無多餘 BOM'],
  [/Cannot read properties|is not a function|undefined/,'輸入缺少必要欄位','對照該 action 的必要參數與輸入 schema'],
]);
const codeOf=e=>typeof e==='string'?e:String(e?.message??e);
export function errorHint(error){
  const code=codeOf(error),details=typeof error==='object'&&error?.details?error.details:undefined;
  const reason=details?.reason&&CONTINUATION_REASONS[details.reason];
  if(reason)return {hint_version:ERROR_HINTS_VERSION,cause:reason[0],fix:reason[1],details};
  const rule=RULES.find(([r])=>r.test(code));
  if(rule)return {hint_version:ERROR_HINTS_VERSION,cause:rule[1],fix:rule[2],...(details?{details}:{})};
  const signature=failureSignature(code.split(':')[0]);
  return {hint_version:ERROR_HINTS_VERSION,cause:signature.cause_class==='UNCLASSIFIED'?'未分類錯誤':signature.cause_class,
    fix:signature.remediation_id==='BOUNDED_DIAGNOSIS_REQUIRED'?'以 krm-preflight-report 收集全部失敗後逐項定位':signature.remediation_id,...(details?{details}:{})};
}
// Collect every failing transition; rows keep their original shape and the
// hinted view is derived on demand.
export function failureCollector(){
  const errors=[],details=new WeakMap();
  const run=(transition,fn)=>{
    try{return fn();}catch(e){const row={transition,error_code:e?.message??String(e)};if(e?.details)details.set(row,e.details);errors.push(row);}
  };
  return {errors,run,failures:()=>errors.map(r=>withHint(details.has(r)?{...r,details:details.get(r)}:r))};
}
export function withHint(row){
  const code=row.error_code??row.error;
  return {...row,...errorHint(row.details?{message:code,details:row.details}:code)};
}
