# Coding style 與 convention 套用紀錄

日期：2026-11-29。依 [Next.js Coding Style](../next-coding-style.md) 與 [Frontend Coding Convention](../frontend-guidelines.md) 調整專案的 JavaScript、TypeScript、React、測試及 CSS。

## 變更

- 盤點既有 121 個程式與樣式檔，將 196 個 function declaration、1 個 function expression 與 13 個物件方法改成箭頭函式，調整相依宣告順序。一般函式改寫後沒有直接使用 `this`／`arguments` 的差異，內部模組匯入也沒有循環。
- Next.js 元件以具名常數宣告，再於模組末尾 default export；具體化主要元件的 props 型別，統一布林狀態與事件處理函式命名。
- 對六個一般 interface 改用 type；保留 tldraw／Window 的兩個宣告擴充，以及 SDK／Durable Object 的 27 個 class methods，維持宣告合併、繼承與 prototype 契約。
- 依 Biome 統一格式及 imports。修正忽略規則中副檔名集合的空白，讓文件、設定與歷史 JSON 驗證資料沿用原本的排除意圖。
- 原型路由保留 Server Component，將瀏覽器畫布載入移至路由內的 Client Component；一般文件導覽使用 Link。
- 將文件、分享與存取設定的回應視為 unknown，通過資料驗證後才更新 UI；共用讀取生命週期在重試及卸載時取消舊請求，避免過期回應覆蓋新狀態。
- API 以共用 JSON 物件讀取函式縮窄輸入，保留各端點的欄位驗證、授權及 HTTP 回應契約。
- 文件建立／改名提供操作中的防重送；補齊載入狀態、分享畫布載入前的已驗證中繼資料，以及輸入法組字中的快捷鍵保護。
- 修正同步 Worker 既有的三項型別錯誤：驗證版本索引 JSON 物件、標示還原流程回傳型別，以及在交易閉包前確認非空 schema。

## 自動驗證

| 檢查 | 指令／設定 | 結果 |
| --- | --- | --- |
| 完整風格與格式 | `pnpm exec biome check . --error-on-warnings` | 交付前更新 |
| Lint | `pnpm lint` | 交付前更新 |
| 前端型別 | `pnpm exec tsc --noEmit` | 交付前更新 |
| G0／同步 Worker 型別 | `pnpm exec tsc -p g0/tsconfig.json`、`pnpm exec tsc -p sync/tsconfig.json` | 交付前更新 |
| Node 測試 | `node --test scripts/test-coding-style.mjs scripts/test-document-data.mjs scripts/test-http.mjs scripts/test-local-github-oauth.mjs scripts/test-s1-preflight.mjs` | 14 passed |
| S1 文件／存取／請求生命週期 | `pnpm exec playwright test --config playwright.s1.config.ts` | 17 passed |
| G0 畫布同步驗證 | `pnpm exec playwright test --config playwright.g0.config.ts` | 交付前更新 |
| S2 多人同步／版本 | `pnpm exec playwright test --config playwright.s2.config.ts` | 交付前更新 |
| S3 筆畫與復原 | `pnpm exec playwright test --config playwright.s3.config.ts` | 交付前更新 |
| S4 留言與恢復 | `pnpm exec playwright test --config playwright.s4-comments.config.ts` | 交付前更新 |
| S4 Realtime 授權 | `pnpm exec playwright test --config playwright.s4.config.ts` | 交付前更新 |
| Production build | `pnpm exec next build --webpack` | 交付前更新 |
| 差異空白 | `git diff --check` | 交付前更新 |

新增回歸涵蓋：不符合契約的回應、分享角色與 token 驗證、JSON 輸入縮窄、防重送、取消過期分享請求、延遲畫布載入時的中繼資料，以及 Dialog 的輸入法組字行為。風格測試會掃描專案原始碼、檢查 Next.js 入口匯出、文件連結及範例語法。

## 環境與限制

- S1 使用本機 Auth／Postgres 與同步 Worker；設定明確指定本機同步網址與 origin。初次畫布編譯等待使用有界的條件驗證。
- 瀏覽器測試使用本機 Chrome 與隔離測試身分，不能取代真實 GitHub OAuth 雙帳號驗收。
- 預設 Turbopack build 在 CSS loader 子程序綁定 port 時收到 `Operation not permitted`，沙箱外重試仍遇到相同限制；production build 改用專案既有的 Webpack 路徑。
- 本次依使用者指示保持未提交。
