# G8L-211 E0 — Sight CTR §6 提案／Web 鏡像

狀態：E0 定稿列規格；Web W-SIGHT-1 transport、W-SIGHT-2 實體表／core 已實作；Native producer、odin_eye 指令、eye provider 已由 Native #264 合併（`4d4e563d`），契約已同步；S11-A 接線（`dashboard/odin-sight-link.mjs`：送端、監聽、`f.eye` 分流、session 生命週期、待開保留區）已實作。N-LOOK 及 W-SIGHT-3 畫面繪製（S11-B/C）未實作。

## 依據與四表定義

原碼親查基準為共享唯讀 Native snapshot `337321ad88e2918d084107ea6c9744ffb24b2099`（Web flow pin）；bit 另比對較新 snapshot `42d82e0f1784d6d62d57d1d53efe7c3608b7ff4e` 的 enum。未寫 Native checkout。設計稿的舊行號／SQL-before-append／bit 不直接當現況。較新 CTR:375–388 已是 memory fence＋combat_outlet_remember 接受後 append、無 SQL；其 `persistent_agent_notify.cpp:656–663` 為既有100 ms flush來源。

Flow checker另有已查明的版本差異：337321ad snapshot缺既有registry的 `verb:CMD`，檢查會報該舊列STALE；42d82e0f snapshot有CMD且檢查通過。這不是Sight producer證據，本批不擅改既有Native pin。

指定 `new-feature-via-tongtui` 在本機已查的 repo、使用者 skills、g211-tools 目錄找不到，不能聲稱已讀該技能。以下採 Native 已存在 `tools/pa-command-contract/TT-N.md:3,82`、四份 JSON 的實際結構及 `gen-cmd-contract.py` 原碼，不採 DESIGN §4 把 handler 算成第四表的解讀。若該技能另有版本，整合時須補核對。

既有四表是 `command-actions.json`、`notify-fields.json`、`reason-codes.json`、`reject-sites.json`。第四表是受理後拒絕呼叫點的效果分類，不是 handler 清單。實際 generator 的 `--write` 會為新拒絕點先填 U/UNCLASSIFIED，仍需人工稽核，不能把靜態抽取當 R0 證明（`gen-cmd-contract.py:632–644`）。

## §6.1 信封與生命週期

- 共用既有 owner hub、SUB/RESUME/UNSUB/TAKEN、既有 `/api/state-stream`，不新增路由或 hub 控制行。
- Native JSON 信封 `{v:1,t:"sight",cid,aid,epoch,k,ts,ss}`；`ss` 只屬此 lane，不讀寫 state `seq`，不進 state ring、不做歷史 replay。`cid` 是訂閱角色 ID；事件 `id/s/t` 是原碼 `bl.id`，不得誤用新版封包的 PC `GID=char_id`（clif.cpp:1107–1111、1271–1275、1383–1387）。
- `base`：`ss:0,why:"OPEN"|"MAP"|"REBASE"|"OWNER",map,self:{…in 欄位}`；其後先送可見單位的 `in`。同 owner 的新 base 重置 sight 序號；epoch 是 Native 實例識別。
- `ev`：`ev:[…]` 保留事件順序，`ss` 在同 base 內遞增。
- `end`：`why:"CLOSE"|"OWNER"|"GONE"`。owner 改變（含同 token 重連的 owner 事件）都清旗標／ring；新 owner 必須重新送 on，不繼承開眼。
- `odin_eye {on:boolean,viewerToken:string}` 規劃走既有 command/M1 通道；驗角色擁有權、resident SERVER_AGENT、目前 owner token，成功 dirty `eye:{on}`；on 排 base，off 排 end。每角色 2/s admission，未知欄位拒絕。這不是本批新增的可呼叫 action。
- 捕捉只限開眼的 `sd != nullptr && sd->fd == 0` 代理；角色實體只收 PC/MOB/NPC 與寵物／生命體／傭兵／元素精靈（G8L-211 M1：kd "pet"\|"hom"\|"mer"\|"elem"，只顯示不互動，照 clif_spawn／clif_getareachar_unit 同樣擋 JT_INVISIBLE 與 cloak；部署順序同樣 Web 先、Native 後：舊 Web 收到這四個 kd 會拒整幀。G8L-211 H4：NPC 只顯示不互動；隱形、停用、隱藏的動態 NPC、warp 與 JT_INVISIBLE／JT_FAKENPC／JT_WARPNPC／JT_HIDDEN_WARP_NPC 類不送，照 clif_spawn／clif_getareachar_unit；部署順序 Web 先、Native 後：舊 Web 收到 kd "npc" 會拒整幀）；另收下表明列的地面技能單位 unit/unitdel 與地上掉落物 item/itemdel（G8L-211 H3：只顯示不互動，點了不送封包；不是新增寵物等角色實體）。維持原廠收件人、隱身、chat、ally 與 HP 可見性。0 capture SQL、0 新 timer，flush 使用既有 100 ms tick。

## §6.2 事件列及親查原碼

所有行號都指 `337321ad88e2918d084107ea6c9744ffb24b2099/src/map/`，不是設計稿行號。每事件都有 `at`＝伺服器 wall-clock ms；`t0`、戰鬥 `at` 需將原始 tick 換到相同 wall clock，不能直接把 `client_tick` 當 Unix ms。Native 時鐘轉換仍待實作／測試。

| e | JSON 欄位（另皆有 at） | 親查來源與語意 |
|---|---|---|
| in / spawn | id,kd:"pc"\|"mob"\|"npc"\|"pet"\|"hom"\|"mer"\|"elem",cls,x,y,dir,st:0\|1\|2,spd,opt,lv,nm?,hp?,mhp?,look?:12-tuple,sz?:0\|1\|2（只 npc：nd->size；1/2 由 Web 接 NOTIFY_EFFECT2 421/423，照 clif.cpp `clif_spawn`／`clif_getareachar_unit` 的 EF_BABYBODY2／EF_GIANTBODY2）,gu?,gev?（有公會才送：入場封包的 GUID／GEmblemVer；旗子 NPC 是 flagemblem 的公會；Web 轉 Legacy 的 GUID／GEmblemVer 再依此要徽章 Entity.js:275-282）,src:"spawn" | clif.cpp:1683–1703 `clif_spawn`；1216–1317 `clif_spawn_unit` 的來源、外觀、座標與條件 HP。不是 DB NEARBY。 |
| in / sight | 同上，src:"sight"；走路時 w?:{tx,ty,t0} | clif.cpp:5670–5697 insight；5037–5074 先過隱身／NPC／cloak 過濾，再選 idle 或 walking；1044–1154 idle 欄位；1372–1454 walking 的 status、外觀、MoveData、tick。 |
| mv | id,fx,fy,tx,ty,t0 | clif.cpp:2069–2091 `clif_move`→walking，1417 MoveData，1399 moveStartTime；自己 walkok 見2056–2066。不是從兩次座標猜移動。 |
| stop | id,x,y | clif.cpp:2207–2221 `clif_fixpos`／ZC_STOPMOVE。 |
| out | id,why:0..4 | clif.cpp:955–985 clear single/area：0出視野、1死亡、2登出、3傳送、4假死；5612–5664 outsight 兩方向均受 session/visibility 條件限制。 |
| act | s,t,amo,dmo,dmg,dmg2,div,ty | clif.cpp:5244–5318 `clif_damage`：5248–5274 delay/幻覺/同步修正，5276–5305 最終封包值與 hide_woe_damage；不得用未修正參數洩漏傷害。 |
| skl | s,t,sk,lv,amo,dmo,dmg,div,ty | clif.cpp:6059–6111 `clif_skill_damage`；6065–6098 最終 skill/tick/動作與 disguise 發送。非傷害／地面技能走下表 use/gnd，不混為傷害。 |
| hp | id,hp,mhp | clif.cpp:19975–19986 0x977；5126–5133、mob.cpp:2840–2860、3956–3971 呼叫端均維持設定、地圖、dmglog／距離條件，不能對全部人送全部 HP。 |
| look | id,look[12]（完整取代） | clif.cpp:3973–4095 先更新 view_data 並限制 GM-hidden；4104–4116 sprite change；同 N-LOOK 的 tuple 共用轉換，不另建格式。自己外觀走 state look，不重複送。 |
| base 全量 | map,self，後續 in | clif.cpp:10857–10859 原本的 area 枚舉；5582–5606 `clif_getareachar`（跳過自己）；不是定時 SQL 快照。 |

### 11/04 17:24 補件：特效／狀態事件列

依工作單條件更新及 `g211-odin-fx-plan/PLAN.md:178–196` 納入 E0；以下仍是未實作的 Native 轉譯契約，W1 一律不解碼。所有列另有 `at`（同一 server wall clock）；duration `ms` 不是絕對時間。不能沿用舊 DESIGN「v1 不收特效／地面技能」的排除條款。

| e | JSON 欄位（另皆有 at） | 親查 clif.cpp／原廠收件語意 |
|---|---|---|
| cast | s,t,x,y,sk,ms,el | 5940–5973 `ZC_USESKILL_ACK`：srcId、dstId（無目標為0）、目標格、skillId、delayTime、已正規化 element。AREA；disguise 為 AREA_WOS＋SELF。不能把 ms 當技能等級或 Unix 時間。 |
| cancel | id | 5983–5989 `ZC_DISPEL` 的 gid；AREA。取消同 id 的詠唱，不假造技能或目標。 |
| use | s,t,sk,val,ok | 6171–6197 `ZC_USE_SKILL`：srcAID（可為0）、targetAID、SKID、封包 level（實為 heal/效果值，經型別上限裁切）、result。AREA／disguise SELF；val 不是技能等級。 |
| gnd | s,sk,lv,x,y | 6205–6223 `ZC_NOTIFY_GROUNDSKILL` 的 AID、SKID、level、xPos/yPos；at 從 startTime/client_tick(tick) 換到同 wall clock，不能直接當 Unix ms。AREA／disguise SELF。 |
| unit | id,x,y,kind,src | 5438–5515 `clif_getareachar_skillunit`，id＝unit->id，src＝group->src_id，kind＝最終封包 unit_id（非 skill_id）。保留 guildaura return、歌舞／ranged 替代與 visible=false→UNT_DUMMYSKILL；依呼叫者 target 發送，不擴成全 AREA、不揭露隱藏陷阱的原 kind。 |
| unitdel | id | 5540–5546 SELF `clif_clearchar_skillunit` 與5556–5562 AREA `clif_skill_delunit`，ZC_SKILL_DISAPPEAR 只有 unit.id；不是 PLAN 合併列暗示的 x/y/kind/src，不補造缺欄。 |
| opt | id,body,health,effect | 4389–4437 `ZC_STATE_CHANGE`：AID、bodyState=opt1、healthState=opt2、effectState=option。保留 AREA_WOS／SELF／指定 target 與 disguise/invisible 改寫，只取收件人最終允許的值。 |
| sc | id,type,on,ms? | 6480–6531 `clif_status_change_sub`：id、EFST type（不是內部 SC enum）、flag；0x983/0x43f 才有 duration，照最終封包保留含<=0→9999修正；0x196無duration時省略ms，不假造剩餘時間。6543–6569保留EFST過濾及不可見PC→SELF、其他PC→AREA、非PC→AREA_WOS。 |
| fx | id,ef | 9713–9729 `clif_specialeffect`／0x1f3 `ZC_NOTIFY_EFFECT2` 的 bl.id、type；沿用實際 target 與 disguise SELF，不擴散 SELF 特效。9733–9739 direct-fd single 與9749起帶值 EFFECT3不是本列已覆蓋的證據，另行實作／驗收前不宣稱支援。 |
| emo | id,emo | 9420–9427 `ZC_EMOTION` 的 GID、最終轉型 type；AREA。 |
| rec | kind,amt | 6848–6855 `ZC_RECOVERY` 的 type（HP=5、SP=7）、經封包型別上限裁切的 amount；SELF，只屬本觀看角色，不附假目標id、不廣播他人回復。 |
| slide | id,x,y | clif.cpp:10124–10142 `clif_slide`／ZC_HIGHJUMP 0x01ff 的 srcId、x、y（`clif_blown` 擊退＝slide 後接 STOPMOVE，見 stop 列；backslide 也走它）。AREA／disguise SELF。封包沒有方向欄，不補造；Legacy `onEntityJump`（Entity.js:455–468）只重設路線並把實體放到該格。clif_snap／ZC_FASTMOVE 0x08d2 不是擊退，本列不涵蓋。 |
| misc | id,ty | clif.cpp:4387–4396 `clif_misceffect`／0x019b `ZC_NOTIFY_EFFECT` 的 bl.id、type（0 升級、1 職業升級、2／3 精煉失敗／成功、5／6 製藥成功／失敗、7～9 超級初學者／跆拳升級；pc.cpp:8362,8417、clif.cpp:22848,22879 呼叫）。AREA。ty 是 misceffect 型別，不是效果 ID（效果 ID 是 `fx`）；Legacy `onSpecialEffect`（Skill.js:63–86）自己對表。**Native 尚未擷取**（clif_sight.inc:240–253 白名單沒有 0x019b）：Web 只備路由，見 REPORT「Native 工作單」。 |
| mvp | id | clif.cpp:8598–8606 `clif_mvp_effect`／0x010c `ZC_MVP` 的 AID（得到 MVP 的角色）。AREA。Legacy `onEntityMvpReward`（Entity.js:2782–2788）畫 EF_MVP。**Native 尚未擷取**（白名單沒有 0x010c），同上。 |
| hat | id,on,ids | clif.cpp:21538–21569 `clif_hat_effects`／0x0a3b `ZC_EQUIPMENT_EFFECT`（Legacy `ZC.HAT_EFFECT`）的 AID、status（`on`＝0\|1）、效果 id 清單 `ids`（1～128 個 uint16；超過算 lost、不截斷）。送出時機照原廠三處：進視野 clif.cpp:5162（`clif_getareachar_unit` 尾端 SELF）、出生 clif.cpp:1775（`clif_spawn` 尾端 AREA）、腳本 `hateffect` 單筆開關 clif.cpp:21573–21590（`clif_hat_effect_single` AREA，開 on=1、關 on=0）；基線／REBASE 對每個可見單位與自己補同一個 `clif_hat_effects`。MF_NOCOSTUME 地圖、空集合原廠不送。Legacy `onHatEffects`（Entity.js:2907–2965）加／拆效果。Native 實作見 ghost-island-rathena `clif_sight.inc` `case 0x0a3b`。 |
| item | id,nid,idf,x,y,sx,sy,n,src:"fall"\|"sight",eff?,mode? | G8L-211 H3 地上物品（只顯示）。`src:"fall"`：clif.cpp:879–938 `clif_dropflooritem`（map.cpp:2018 `map_addflooritem` 呼叫，AREA :937）的 0x0add `packet_dropflooritem`：ITAID→id、ITID（`client_nameid`，clif.cpp:151–159 AliasName 的 view_id）→nid、IsIdentified→idf、xPos/yPos、subX/subY→sx/sy、count→n；PACKETVER≥20180418 另有 showdropeffect/dropeffectmode→eff/mode（怪物掉落 canShowEffect 才有，物品 DropEffect 照 itemdb）。`src:"sight"`：clif.cpp:5416–5430 `clif_getareachar_item`（SELF :5429）的 0x009d `ZC_ITEM_ENTRY`，進視野（:5700 insight BL_ITEM）與 base／REBASE（`clif_sight.inc` baseline 照 :5611 `clif_getareachar` 的 BL_ITEM 分支）。物品快取與角色、技能單位共用每 viewer 4096 上限（超過記 lost，不截斷）。Legacy `onItemSpamInGround`／`onItemExistInGround`（Engine/MapEngine/Item.js:39–58）→ `ItemObject.add`（Renderer/ItemObject.js:35–69，名稱 msgstringtable 183「%s : %d 個」只在滑鼠指上時顯示，原廠預設）。 |
| itemdel | id | clif.cpp:944–955 `clif_clearflooritem` 的 0x00a1 `ZC_ITEM_DISAPPEAR`（只有 ITAID）：撿起（pc.cpp:6330 `map_clearflooritem`，先 :6322 `clif_takeitem` 的 act ty 1）、到期（map.cpp:1692 `map_clearflooritem_timer`）AREA :951；離開視野（clif.cpp:5656 outsight BL_ITEM）SELF :953。只對這個 viewer 看過的物品送（沒看過的不送）。Legacy `onItemInGroundVanish`（Item.js:65–67）。 |
| petact | id,v | G8L-211 M1：clif.cpp:8386 `clif_pet_emotion` 的 0x1aa `ZC_PET_ACT`（GID, data），AREA：進圖時的寵物台詞（clif.cpp:10968）與主人送 CZ_PET_ACT（:14792）。只對這個 viewer 看得到的寵物送。Web 只把 v<5000（表情，Legacy Pet.js:284 `onPetAction` data/10）交給 Legacy；v≥5000 是寵物台詞，屬 M3 對話泡泡，本批不畫。瞬時事件，掉了不排 REBASE。 |
| petstate | id,ty:3\|4,v | G8L-211 M1：clif.cpp:8308 `clif_send_petdata` 的 0x1a4 `ZC_CHANGESTATE_PET`（type, GID, data）。只送畫得出來的兩種：3 配件（AREA：pet.cpp 裝卸配件；寵物出生時 clif.cpp:1770 `clif_spawn` AREA、進入視野時 :5157 `clif_getareachar_unit` SELF 補送，base 也照補），4 表演（pet.cpp:940 AREA）。0/1/2/5/6 是主人自己的 UI（SELF），不送。Legacy Pet.js:209 `onPetInformationUpdate`（3 換 `DB.getPetEquipPath` 的 .act，4 播表演動作）。 |
| in.lv | lv（in及base.self內） | 1092／1164 idle、1311 spawn、1419 walking 的 clevel；取 `clif_setlevel` 的客戶端可見值（1028起受client_limit_unit_lv限制），不繞過限制讀未裁切真實等級。 |

unit 的技能單位 ID 與 PC/MOB 角色實體分開管理；unitdel只刪對應技能單位。base重新建立時兩者及短期cast/sc等舊狀態須重置，避免跨owner／map殘留；如何從原廠可見枚舉補齊當前技能／狀態仍須Native producer測試證明，不能把這份規格當已完成的全量producer。上述事件沿用S1/S2/S3可達的原廠發送路徑；direct-fd-only路徑不以「多列轉譯」冒充已捕捉。

`look[12]` 與 N-LOOK L0 定稿共用，順序為 `[job,hair,weapon,shield,head_bottom,head_top,head_mid,hair_color,clothes_color,robe,sex,body]`（L0 LOOK-CONTRACT.md:18–37；親查 clif.cpp:1133–1163、1185–1193）。body必須取該PACKETVER的封包值，不直接套用vd原值。W1 不解碼 tuple。`nm/hp/mhp` 只在原廠已允許／有值時帶，不補造。

### 捕捉點不能直接貼設計稿偽碼

- S1 `clif_send_sub`：clif.cpp:415–417 inactive return 早於419–422的 va_arg 取 buf/len/src/type。不能在原 return 上使用未初始化變數；須在開眼代理分支安全取參數，並保留424–457的 AREA_WOS/WOC/WOSC、dynamic NPC、ally/intravision 過濾，再捕捉；正常 socket 路徑不變。
- S2 SELF：clif.cpp:625–631，inactive 代理只捕捉，不碰 WFIFO。
- S3 session gate：clif.cpp:390–392、5590、5622、5656、5681、5694。只能讓開眼代理經過該視野路徑，不可全域取消 session 驗證。後續 visibility 檢查照舊。
- S4 HP：上述三個呼叫端在原廠決定收件者後捕捉；不能只改0x977的 fd 寫入函式便宣稱代理路徑完整。

## §6.3 Native lane 有界規格（尚未實作）

ring 每開眼角色256事件；每 frame 至多32事件且4096 B；每 pass 在 combat 後獨立至多256 frames／262144 B。送前 `has_room(cid, bytes+1)`，無空間保留待下輪。未送的同 id mv/stop 可用最新取代；hp留最新；未送 in＋out(0)可互消；act/skl不可合併。滿時丟最舊並計數，丟失實體狀態需下一輪 base(REBASE)。每觀看者120 events/s先合併，再優先丟與自己無關的戰鬥事件並計數。這些是 Native 實作驗收規格，未據此改 Web cap，也沒有聲稱已量測 N1000。

Web 仍用 inclusive 512 KiB：pending＋完整 UTF-8 SSE frame bytes <= cap 就寫；write(false)仍已接受。超過只關該 viewer，最後 viewer離開沿用UNSUB。無 drain replay、無 sight SNAP／讀取。原廠類比只在策略：`src/common/socket.cpp:265` WFIFO_MAX 是1MiB（不是Web數值），917–927超出只set_eof該連線。

## §6.4 四表逐欄列規格（不是 generated JSON）

| 既有表／實際結構依據 | 本功能定稿的未來列 | 來源／產生責任 |
|---|---|---|
| command-actions.json `actions[action]`（129–166） | `odin_eye`；規劃 handler/handlers=`src/map/persistent_agent_player.cpp::process_odin_eye`（提案位置，尚不存在）；admissionCodes/codes＝實作抽取到的拒絕碼；resultFrame、approx、terminalWriters、terminalStates、terminalFixture 由真實結果路徑產生，不手填。 | 未來先加 conf/persistent_agent_commands.json 及真實 dispatch/handler；權限＝帳號/角色owner＋viewerToken當前owner，on:boolean/token:string，2/s。handler不是第四表。 |
| notify-fields.json `fields[]`（129–160） | key=`eye`, bit=`SIGHT`, bitValue=`1048576`, shape=`object:inline`（規劃以inline JSON表示 `{on:boolean}`，符合 `tt_contract.py:711–732`，不是自創schema）；source規劃=`src/map/persistent_agent_notify.cpp::notify_provider`，worstBytes＝離線 harness 實測。 | N-LOOK 先取 bit19（524288），SIGHT次取bit20。較新 enum persistent_agent_notify.hpp:61–62 已有 SKILL=18、ALL_FIELDS=(1u<<19)-1；未來一起擴為(1u<<21)-1，非設計稿18/19。實作前整合時再防 bit 衝突。 |
| reason-codes.json `codes[code]`（129–158） | `ODIN_EYE_STALE_VIEWER`、`ODIN_EYE_NOT_RESIDENT`；kind=REJECT，effect=R0（須驗證拒絕發生在旗標/ring/dirty變更前）；sources＝實際handler、actions包含odin_eye，audience依法定義產生。前者不另顯示文字，後者玩家語意「角色不在線，無法開啟奧丁之眼」。 | generator依真實拒絕字面值和reject-sites效果分類產生；既有通用 admission 拒絕沿用，不捏造成功原因碼。 |
| reject-sites.json `sites[] {key,rule,why}`（3–22） | 未來實際兩處受理後拒絕呼叫點：`檔案::process_odin_eye::實際callee::ODIN_EYE_STALE_VIEWER`、`…::ODIN_EYE_NOT_RESIDENT`，rule=R0、why要記錄「驗證在任何效果前」。key與callee/重複序號須以generator實際輸出為準。若實作在admission前拒絕，不能捏造ACCEPTED拒絕點。 | generator先發現site，人工審查；本功能無新map-exit pushSites/pushNotSent。未實作前不填假key。 |

額外既有檔 `conf/persistent_agent_commands.json` 是命令註冊來源，不把它誤算成上述四表之一。Web sync 現況還拷貝 result-sites/standby-reasons 等共7檔（`scripts/g211-tt/sync-native-contract.mjs:10–14`），「四表」不代表應刪其他產物。

## §6.5 產生與 consumer 交接

本批沒有改 `docs/g211/native-contract/*.json` 或 Native generated artifacts，也沒有假 producer flow。Web flow僅登記真正的relay sight與SSE send:sight；browser缺席和Native未開以明確orphan理由標記，未放寬guard／cap／pins。

Native真正實作後（在獲准的Native工作樹，不能在唯讀主checkout）：
1. `python -I tools/pa-command-contract/gen-cmd-contract.py --write --measure --output <outside-repo-dir>`，確認測量／人工分類後依Native既有流程採納產物。
2. `python -I tools/pa-command-contract/gen-cmd-contract.py --check`，以及TT-N列的provider-size、command結果、owner/capture/時鐘/overflow/HP可見性與line-delete變異consumer；不以靜態抽取代替行為驗證。
3. Native合併取得固定SHA後，`node scripts/g211-tt/sync-native-contract.mjs --native <repo> --ref <merged-SHA>`，再跑Web TT表／reason text產生器及consumer；不能對未實作的main同步宣稱odin_eye已存在。
4. `NATIVE_REPO=<readonly-repo> NATIVE_REF=<fixed-SHA> node scripts/check-flow-registry.mjs`，Native producer真的存在才登記來源並移除該orphan。W-SIGHT-3實作browser listener後才移除send:sight缺口。

roBrowser `b6ee6af5` 親查對照：`src/Engine/MapEngine/Entity.js:111–141` 依GID更新或新增；283–395 vanish後先removeGID再延後動畫；402–413用封包時間walkTo；`src/Renderer/EntityManager.js:428–439` 延後回收仍直接delete GID，未檢查目前映射身分。W2 保留獨立渲染生命週期並比對物件身分，避免回收舊屍體刪掉重用GID的新實體；PC重現時移除同GID的永久舊屍體。

## W-SIGHT-2 消費介面／場景收斂

- `dashboard/odin-entities.js` 的 `createEntityStore()`：`base(frame)`、`apply(event)`、`get(id)`、`values(serverMs)`；active GID、retired 渲染物件、ground `units` 分開。額外 cast/cancel/use/gnd/opt/sc/fx/emo/rec 保存最新值／狀態，不從動畫推算 HP 或擅造到期事件。use只附到已知目標；unitdel不會刪同ID的角色。
- `dashboard/rift-viewer/rift-core.js` 的 `applySightEvent(store,event)` 是唯一事件套用入口；`createTimeline()（預設＝combat-timeline playbackDelayMs，200 ms）` 接 `ingest(frame,localArrivalMs)`，既有render pass呼叫 `view(localMs)`／`due(localMs)`。無新timer、fetch或LOG parser。ss重複忽略、gap／queue滿等待base；pending、展開後cue及未取出的ready共用4096上限，超限清場並以view().blocked/lost揭露等待與丟棄數。base清實體／unit／cue，end立即清場。
- 保序與拒絕：pending 僅依 lane 到達順序套用，base 是屏障；後到的較早 `at` 不得越過 base／先到事件，`at` 只決定何時可呈現。收件端與直接 store.apply 共用逐 kind 必要欄位驗證（含 look 完整12-tuple、in.w、base.self）；無效列／未知 typed `e` 不拋例外，累計 `diagnostics.rejected`、保存 `lastReason`。timeline 回 false、清待播場景並累計 lost，blocked 等下一個 base；未知 envelope `k` 仍只回 false、不污染現有 lane。診斷計數於該 store 生命週期累計，base 不清掉錯誤證據。
- 展開前預算：rAthena `clif.cpp:5244,6059` 的 div 參數為 signed int16，`battle.hpp:100` 亦為 int16，正值型別上界32767（不是技能數值政策、沒有32段 clamp）；超出此範圍不呼叫 planner，記 `attack_div`。保留負數／0原值交原planner處理、不取絕對值。每次呼叫 planner 前以「motion＋每手每段 hurt＋hit 上界」預留 cue 槽，超出剩餘量記 `expansion_budget`；可保守拒絕但不截斷數字。Web maxQueued 可調低但硬上限4096；ev列在建立pending項前檢查剩餘量，直接store.apply亦有4096展開上限。這是Web配置上限，不冒充Native原廠多段上限。
- ST `e4902ed21` 的 `createServerClock` 已收斂在現行 `combat-timeline.mjs:32`；core直接重匯出，不另抄一份clock。act/skl用同模組 `expandAttackAct`，沿用雙手／多段／技能的數字與最後一擊延遲；death額外200ms。cue帶source/target物件身分，GID重用後仍指向原受擊物件。
- 移動依from/to/t0及spd插值，對角時間1.414、怪物初始最多快轉一格。此切片沒有地圖碰撞／A*資料，提供的是端點路徑的時間插值，**不宣稱已重現繞障礙路徑**；W-SIGHT-3接既有地圖素材時須接客戶端路徑求解，不能以NEARBY推理位置。
- 與 `feat/G8L-211-odin-combat-scene` 收斂：其示意站位改讀 `view().entities` 的x/y/cls/look/identity，交戰高亮由act/skl的s/t取得；既有ATTACK_ACT的LOG／聲音仍由combat-timeline單一排程，不把同一戰鬥的sight數字再灌入ATTACK_ACT造成雙播。W2未修改odin-eye.js、app.js、index.html；場景PR整合時在這三個接線熱點改用上述介面。本PR只新增資料模組與靜態發布登記，沒有第二套場景或按鈕。
