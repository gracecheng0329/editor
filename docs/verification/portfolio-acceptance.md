# 作品集部署與完整協作展示驗收

對應 [Issue #19](https://github.com/gracecheng0329/editor/issues/19)、[總規格](../specs/001-collaborative-architecture-whiteboard.md) 故事 42。這是可重現的發布驗收入口；單一 smoke、歷史切片通過或 issue 關閉，都不能代替完整 AC-01–AC-19 驗收。

## 環境與部署核對

2026-11-29 唯讀核對：

| 服務 | 實際目標 | 核對結果 |
| --- | --- | --- |
| 正式 Web | `https://editor-gracecheng0329s-projects.vercel.app` | Vercel `editor`，deployment `dpl_5FgzrMbRyFymHseG6CxUkx4MsBRU`，READY，commit `fa49c0435abed2b8c081fbc254ddecc54fac715a`，Functions 區域 `iad1` |
| 正式協作 | `https://editor-canvas.yurisine7.workers.dev` | Wrangler active version `ac94d467-dfac-4737-bf0e-1214567a3ea9`，100%；本輪 health 請求進入 NRT，這不是 DO placement 的證明 |
| 測試協作 | `sync/wrangler.acceptance.jsonc` | 獨立 `editor-canvas-acceptance` Worker、DO namespace 與版本簽章 key ID |
| 託管產品資料 | Supabase `editor-s1-test` | `gnmaayjhlnrlqcpxkjjw`，ACTIVE_HEALTHY，`ap-northeast-2`，Postgres 17；測試與正式 Worker 目前共用此專案 |
| 本機驗收 | `playwright.portfolio-local.config.ts` | Next `127.0.0.1:3102`、Miniflare `8789`、本機 Supabase `54321`；獨立測試身分與暫存 DO SQLite |

本輪未發版、購買服務、修改正式資料庫或變更部署保護。既有 production alias 可匿名進入產品，Vercel Preview 尚未配置相應環境變數。完整環境隔離仍有缺口：若使用 Preview，先配置測試 Supabase、精確 callback、獨立 Worker origin 及適用 tldraw 授權，不能讓 Preview 默認寫入正式資料。

正式 Worker 必須設定 `ROOM_SIGNING_SECRET`、`SUPABASE_ANON_KEY`、`VERSION_SIGNING_SECRET`、`SUPABASE_SERVICE_ROLE_KEY`，兩份 Wrangler 設定均把四者列為必要 secrets。`VERSION_SIGNING_KEY_ID` 對應 Postgres 私有簽章 key；不同環境使用不同值。不要部署 `TEST_CONTROL_SECRET`、本機 Node 重啟控制器或 G0 驗證入口。變數名稱的靜態檢查不能證明遠端 secret 已設定，須再核對 dashboard／`wrangler secret list` 與實際 smoke。

本輪 `wrangler secret list --config sync/wrangler.jsonc` 確認四者皆為 `secret_text`，沒有測試 secret；`deploy --dry-run` 成功（556.50 KiB／gzip 107.14 KiB），未發布。

Vercel 瀏覽器設定只有公開 Supabase URL／key、`NEXT_PUBLIC_SYNC_URL`、`NEXT_PUBLIC_TLDRAW_LICENSE_KEY`；service-role、JWT、房間及版本簽章 secret 不得加上 `NEXT_PUBLIC_`。Next 公開變數在 build 時內嵌，變更後須重建。tldraw key 本來就是公開的 client license；正式網域及到期日仍須由持有人確認，不能以關閉 SDK 檢查替代。[Next.js 環境變數](https://nextjs.org/docs/app/guides/environment-variables)、[tldraw license](https://tldraw.dev/sdk-features/license-key)。

## 本輪安全證據

正式 OAuth preflight **5 passed**：首頁、匿名文件清單拒絕、取消登入可重試、PKCE 目標與產品 callback、GitHub 回到 Supabase callback。正式部署 Playwright security smoke **1 passed (3.2s)**：Worker health、精確 CORS、匿名 checkpoint 401、不受信任 Origin 403、偽造 WebSocket 401、四種未授權測試控制端點 404、production `/g0` 404，以及登入導向正確專案。安全 smoke 不代表 viewer 合法同步拒寫或完整 RLS／Realtime 矩陣通過。

Supabase 線上檢查確認 `documents` 的 INSERT／SELECT／UPDATE RLS policies 與 `realtime.messages` 的 `document_comment_broadcast` SELECT policy 存在。Migrations 清單包含 S4 彙整 migration、版本、版本 RPC 加固、S5 lifecycle 與 tombstone 修正；名稱與本機逐檔 migration 不完全相同，不能單憑清單宣稱 schema 全部一致。

Security advisor 仍回報公開 SECURITY DEFINER RPC、private tables 無 policy，以及 leaked password protection 關閉。private schema 預設拒絕直讀是設計的一部分；分享解析與留言讀取需要 capability-aware RPC。是否安全仍以函式內驗權及直接服務測試為準，不能把所有 advisor findings 一律忽略或一律移除必要 RPC。密碼保護項未在本輪擅自變更；正式流程使用 GitHub OAuth。[Supabase advisor 說明](https://supabase.com/docs/guides/database/database-linter)。

## 本輪測試與失敗紀錄

- 工具 TDD：部署設定／負載判定測試先因缺少模組而失敗；最小實作後通過。必要 secrets 回歸先指出缺少 `ROOM_SIGNING_SECRET`，補齊兩份設定後通過。Auth cookie 篩選測試先因缺少對應匯出而失敗，實作後只接受指定 Supabase 專案的 cookies。
- `node --test scripts/test-coding-style.mjs scripts/test-portfolio-acceptance.mjs`：**14 passed**。包含文件相對連結、來源風格、缺漏／重複負載樣本、超標、Cookie 隔離及重載清單順序。
- 全專案 `pnpm lint`、前端 TypeScript、Worker TypeScript、Webpack production build、`git diff --check`：通過。
- Production build 搭配真實本機服務的核心旅程：**1 passed (13.7s)**，包含新建／分享／邀請、雙身分同步、同世代離線重連、留言回覆／解決、隔離預覽及第三會話舊世代保護。[JSON](portfolio-journey-2026-11-29.json)。
- 比較器修正後的 production 本機回歸：核心旅程、24 節點重載保存、五會話留言續期及安全 smoke **4 passed (51.6s)**。其中五會話留言續期測試約 27.1s；結果不包含 500 物件五分鐘負載。
- 正式 public security smoke：**1 passed (3.2s)**。[JSON](portfolio-security-2026-11-29.json)。
- 首次 AC-15 嘗試：**失敗**。500 物件已同步；第 0 輪五個畫布樣本為 163.9–232.2ms，但五則並行留言未於兩秒內出現，測試提前中止，沒有五分鐘、收斂或重載通過證據。[原始失敗 JSON](portfolio-load-2026-11-29-failed.json)。
- 最小五會話留言測試 `comment-renewal.spec.ts`：**1 passed (27.4s)**，沒有 500 物件負載，同時留言在訂閱續期前後皆可見。這排除「一般五會話必然失敗」的假設，沒有證明完整負載問題已修復。
- 完整五分鐘診斷：**失敗**，操作窗 300,000.76ms，實際記錄 1,500 次畫布操作與 150 則留言，停止後 685.29ms 收斂。六個畫布樣本及一個留言樣本未在期限內觀察到；另有 76 次畫布排程節奏超標。成功觀察到的畫布 max 1574.22ms／p95 880.39ms，留言 max 1991.82ms／p95 1896.74ms，**不含逾期樣本，不能當成整體通過**。[完整測量摘要](portfolio-load-full-2026-11-29.json) 包含逐次超標、原始檔位置與 SHA-256。

完整診斷的重載比較因 DOM 清單插入順序變化而失敗，不能由此判定資料遺失，也沒有 500 物件重載通過證據。比較已改為按公開清單的物件內容排序，保留每個物件與重複項目，另有 `persistence.spec.ts` 回歸。效能超標的根因尚未定位；不提高門檻、不以較小測試或再次通過掩蓋本次失敗。#19 仍有 AC-15、正式雙身分全旅程及累積跨服務驗收缺口。

先前工具失敗包括文件連結名稱還含「開啟」文字、Playwright 匯入 CLI 的 `import.meta` 不相容，以及 S2 本機設定未提供 Realtime 簽票 JWT secret。新作品集設定補上本機伺服器 secret，等待實際訂閱後才送出留言。開發模式另出現 Next 快取 JSON 解析與連線中止錯誤，因此切換到已成功建置的 production build；開發模式失敗不記為通過。沒有修改產品授權規則或提高兩秒門檻。

本輪測試的工作區另包含既有未提交的 `sync/worker.ts`、`tests/s2/share-viewer.spec.ts`、`tests/s2/workspace.spec.ts` 修改；本票保留它們且不納入提交。所有本機結果對應當時工作區，不能宣稱僅基底 commit 的乾淨 checkout 已通過。

## 重現與證據保存

安裝固定 lockfile、啟動本機 Supabase 並套用 migrations，再執行：

```sh
pnpm install --frozen-lockfile
node scripts/local-supabase.mjs up
pnpm db:migrate:local
node --test scripts/test-portfolio-acceptance.mjs
pnpm exec playwright test --config playwright.portfolio-local.config.ts journey.spec.ts security.spec.ts
```

正式環境使用獨立設定 `playwright.portfolio.config.ts`，不啟動本機替代前端、不匯入本機 admin credentials。先以 Vercel／Wrangler 查到的實際部署資訊填入私有 `.s2-remote/portfolio.env`：

```dotenv
S19_APP_ORIGIN=https://YOUR-LICENSED-APP.vercel.app
S19_WORKER_ORIGIN=https://YOUR-CONTROLLED-WORKER.workers.dev
S19_SUPABASE_ORIGIN=https://YOUR-PROJECT.supabase.co
S19_APP_COMMIT=FULL_40_CHARACTER_DEPLOYED_COMMIT
S19_WORKER_VERSION=DEPLOYED_WORKER_VERSION_UUID
S19_REGIONS="Web region; Worker ingress and DO placement if known; Postgres region"
S19_NETWORK="Execution location; connection type; throttling; observed RTT or explicit unmeasured status"
```

沿用 [內建瀏覽器登入助手](s2-remote.md#gpt-內登入本機開發前端真實遠端服務) 保存兩個不同 GitHub 身分到 `.s2-remote/owner.json`、`editor.json`。本機登入頁僅負責取得同一託管專案的合法 Auth session。正式測試把 Auth cookies 套用到指定產品 origin，從正式 `/documents` 讀取邀請 ID 確認身分不同；後續旅程全部操作正式頁面及服務。不要在 production 加入測試登入後門，不要按產品登出使已保存的 session 失效。

```sh
set -a
source .s2-remote/portfolio.env
set +a
pnpm exec playwright test --config playwright.portfolio.config.ts security.spec.ts
pnpm exec playwright test --config playwright.portfolio.config.ts journey.spec.ts
S19_LOAD=1 pnpm exec playwright test --config playwright.portfolio.config.ts load.spec.ts
```

每次執行前後核對 alias、App commit 及 Worker version 沒有改變。若變更，原結果只適用原部署。工具接受 HTTPS origins，拒絕 localhost、憑證、query／fragment、公開 demo sync 與未固定的 commit。這是輸入檢查；部署來源仍須以平台資訊核對。

結果在 `test-results/portfolio-local`／`portfolio-remote`，各 test 的 JSON 記錄日期、環境、瀏覽器／套件版本、CPU／記憶體、網路條件及完成狀態。本機執行包含未提交工具變更時，commit 只代表基底，不是已發布版本。失敗也保存 `completed: false`；不可重用舊通過檔案。Playwright 重跑同一 config 會清理該 outputDir，下一次前先把本次 JSON 留到私有 run 目錄。不要提交 storage state、Cookie、access token、分享 token、完整 snapshot 或網路 trace；預設 trace／影片／截圖關閉。

本機 fixtures 在結束時清理測試身分及其文件。正式核心旅程會建立一份新文件，保留供展示與查驗；不刪除現有使用者資料。資料清理需由擁有者按實際服務能力另行安排。

## 完整負載

測試固定五個桌面 Chromium contexts、兩個已驗證穩定身分（會話不等於身分）、300 節點／100 連線／100 筆畫。資料準備不計入五分鐘。每個會話每秒移動自己的節點；每十秒經正式 API 留言，五個實際留言面板均須看見內容。畫布變更也在另外四個會話驗證。全程使用真實同步與持久化，不操作 SDK 私有 store 或 mock 合併結果。

判定要求 1,500 個唯一畫布樣本、150 個唯一留言樣本、300 秒操作窗、每秒排程、所有遠端觀察不超過兩秒、停止後共同五秒期限內收斂、重載後畫布與 150 個討論串仍存在、保存狀態正確且無未處理瀏覽器錯誤。任何超標、中止、缺漏或重複樣本均失敗；`retries: 0`。工具修正後重跑時保留前次失敗及原因。這是指定條件的測試目標，**不是公開 SLA**。

本機完整負載：

```sh
set -a
source .local-supabase/app.env
set +a
G0_ENABLED=0 NEXT_PUBLIC_SYNC_URL=http://127.0.0.1:8789 pnpm exec next build --webpack
S2_PRODUCTION=1 S19_LOAD=1 pnpm exec playwright test --config playwright.portfolio-local.config.ts load.spec.ts
```

部署前負載應使用與部署相符的 production build／服務。開發模式的本機結果必須標明，不能冒充正式部署負載或以既有 [S4 API 留言負載](s4-14-load.json) 取代這次五會話 UI 留言觀察。

## 累積驗收對照

下表是可追溯入口；歷史結果以原文件日期／範圍為準。本輪正式全產品旅程、直接授權矩陣、服務重啟及完整負載尚未共同驗收，不將任何一列自動視為全域通過。

| AC | 公開測試入口 | 累積證據／仍需確認 |
| --- | --- | --- |
| 01 | `tests/s1/document-journey.spec.ts`、`tests/portfolio/journey.spec.ts` | [S1](s1-private-documents.md)；正式新建、私密與重載旅程 |
| 02 | `tests/s2/share-viewer.spec.ts`、`tests/s2/versions.spec.ts` | [分享觀看](s2-remote.md)；匿名／登入留言及歷史閱讀須一併確認 |
| 03 | `tests/s2/collaboration.spec.ts`、`tests/s2/connections.spec.ts` | [協作](s2-collaboration.md)；正式雙人兩秒同步 |
| 04 | `tests/s2/connections.spec.ts`、`tests/portfolio/load.spec.ts` | 同節點競爭、五秒收斂與無副本 |
| 05 | `tests/s3/offline.spec.ts`、`tests/portfolio/journey.spec.ts` | [離線](s3-offline-reconnect.md)；正式節點與筆畫重連 |
| 06 | `tests/s2/authorization.spec.ts`、`tests/s2/share-viewer.spec.ts`、`tests/s1/sharing.spec.ts` | API／合法同步寫入／RLS；本輪 public security smoke 只覆蓋未授權入口 |
| 07 | `tests/s4-comments/review.spec.ts`、`tests/portfolio/journey.spec.ts` | [留言](s4-comments.md)；物件錨點移動與刪除須保留切片驗證 |
| 08 | `tests/s4-comments/review.spec.ts`、`tests/s2/workspace.spec.ts` | 固定位置錨點、縮放與提及；核心旅程不替代此矩陣 |
| 09 | `tests/s2/versions.spec.ts`、`tests/portfolio/journey.spec.ts` | [S5](s5-versioning-restore.md)；隔離預覽不污染在線房間 |
| 10 | `tests/s2/restore.spec.ts`、`tests/portfolio/journey.spec.ts` | 三 contexts、舊世代保留提示與還原前快照；正式第三會話待驗收 |
| 11 | `tests/s2/revocation.spec.ts`、`tests/s4-comments/authorization.spec.ts` | [撤權](s2-revocation.md)；畫布／留言／有效分享降級一起驗收 |
| 12 | `tests/s2-remote/acceptance.spec.ts` prepare／verify、`tests/s2/versions.spec.ts` | [重啟程序](s2-remote.md)；實例 ID 必須改變，並補齊筆畫、留言及版本 |
| 13 | `tests/s4-comments/recovery.spec.ts` | [補讀](s4-recovery.md)；斷線補讀不得漏接或重複 |
| 14 | `tests/s3/undo-redo.spec.ts` | [S3](s3-strokes.md)；個人 undo 不影響他人 |
| 15 | `tests/portfolio/load.spec.ts` | 完整五分鐘畫布與留言 UI 負載；超標保留失敗 |
| 16 | `tests/s2/restore.spec.ts` | [S5](s5-versioning-restore.md)；排程、無修改不新增及恢復補建 |
| 17 | `tests/s3/offline.spec.ts`、`tests/s4-comments/review.spec.ts` | 刪節點後端點與留言錨點；跨切片不可各自通過便宣稱全通過 |
| 18 | `tests/s2/restore.spec.ts` | 還原操作重試、切換前後故障、索引補寫；故障注入僅本機服務邊界 |
| 19 | `tests/s4/realtime-subscription.spec.ts`、`tests/s4-comments/authorization.spec.ts` | [Realtime](s4-realtime.md)／[撤權](s4-remote.md)；直接訂閱及 60 秒撤權 |

既有 suites 重現入口：`playwright.s1.config.ts`、`playwright.s2.config.ts`、`playwright.s3.config.ts`、`playwright.s4-comments.config.ts`、`playwright.s4.config.ts`。各自的服務設定及測試邊界保持原樣；按順序執行，避免本機 ports／版本簽章 key 相撞。

## 獨立可操作展示

1. A、B 以不同 GitHub 帳號開啟正式 `/documents`，B 複製自己的協作邀請 ID。
2. A 建立文件、從「分享」授予 B 編輯資格，再啟用觀看連結。匿名視窗開啟連結，確認唯讀及即時閱讀。
3. A、B 各新增節點及連線，確認協作者與保存狀態；A 暫時斷網新增節點／筆畫，B 在線新增另一節點，恢復網路後確認雙方內容。
4. 按下方留言工具開啟留言列表（按 Esc 收起放置模式），A 留言、B 回覆及解決，雙方看見一致結果。
5. A 建立里程碑，繼續修改後預覽，確認預覽與目前畫布不同且 B 的畫布不被改動。
6. C 使用第三個已開啟會話，離線新增內容。A 還原里程碑；B 載入新世代，C 重連後保留本機內容並顯示下載／捨棄選項。確認還原前快照及原留言仍存在。

限制：不支援完全離線啟動／離線重載、離線留言或離線還原；版本只包含畫布，權限與留言不隨版本回退。可接受 schema／SDK 僅 tldraw 5.5.2 的已驗證集合，保留與配額見 [S5 政策](../decisions/s5-version-policy-proposal.md)。登入、授權、完整矩陣或負載任一缺項時，#19 維持未完成。
