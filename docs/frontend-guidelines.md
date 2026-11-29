# Frontend Coding Convention

本文件定義 Archly 前端的撰寫與審查規範，適用於 Next.js 路由、React 元件、共用 TypeScript、樣式及相關測試。新功能、修正與重構皆須遵循；既有程式在被修改的範圍內逐步調整。

具體的 Next.js 程式排版、命名及元件範例見 [Next.js Coding Style](next-coding-style.md)。

「必須」是交付條件；「建議」是預設選擇。需要偏離時，在變更說明記錄具體原因、影響及驗證證據。產品行為以 [規格](specs/001-collaborative-architecture-whiteboard.md) 為準，架構以已接受的 [ADR](ADR/README.md) 為準；若發現衝突，先指出衝突並釐清決策。

## 1. 開始修改前

- **必須**先讀取 [AGENTS.md](../AGENTS.md)、[領域詞彙](../GLOSSARY.md) 與改動涉及的 ADR。程式碼、測試及文件使用相同領域用詞。
- **必須**以 [package.json](../package.json)、[tsconfig.json](../tsconfig.json)、[biome.json](../biome.json) 和 [next.config.ts](../next.config.ts) 作為版本、型別、格式及框架設定的來源。
- **必須**在使用或修改 Next.js API 前，讀取安裝版本附帶的 `node_modules/next/dist/docs/` 對應指南；升級依賴時重新核對相關規則。
- **必須**使用專案指定的 pnpm；先核對 `package.json` 是否已有對應 script，再執行或記錄指令。
- **建議**沿用鄰近模組的組織方式，讓變更集中在這次需求涉及的責任。

## 2. 命名、格式與匯入

| 項目 | 規範 | 範例 |
| --- | --- | --- |
| 新增的一般檔案與資料夾 | kebab-case；Next.js 特殊檔名依框架慣例 | `comment-stream.ts`、`document-toolbar.tsx`、`page.tsx` |
| React 元件與型別 | PascalCase，名稱描述用途 | `DocumentToolbar`、`DocumentAccess` |
| 函式與變數 | camelCase；函式以行為命名 | `revokeShareLink`、`documentTitle` |
| 自訂 Hook | 以 `use` 開頭，描述管理的行為 | `useCommentStream` |
| 布林值 | 名稱直接表達條件 | `isSaving`、`canEdit`、`hasPendingChanges` |
| 事件 props／處理函式 | props 使用 `on…`；本地處理函式使用 `handle…` | `onRename`、`handleRename` |
| 模組層固定常數 | 需要表達固定設定時使用 UPPER_SNAKE_CASE | `MAX_TITLE_LENGTH` |

- **必須**由 Biome 決定縮排、引號、分號、換行與 import 排序，格式選項只維護在設定檔。
- **建議**共用模組使用 `@/` 路徑，路由內相鄰模組使用相對路徑；型別匯入使用 `import type`。
- **建議**一般元件與函式使用具名匯出；框架要求 default export 的入口依框架規則。
- **必須**以具體領域名稱取代語意不明的名稱；註解解釋限制、取捨及原因。

## 3. 檔案與責任分工

- **建議**`page.tsx` 與 `layout.tsx` 負責路由資料、必要的頁面存取判斷及畫面組合。
- **建議**單一路由使用的元件、hooks 與輔助函式就近放置；出現具體共用需求時再抽到共用位置。
- **必須**讓 Route Handler 負責 HTTP 輸入驗證、身分與授權、狀態碼及回應；可重用的領域規則放入職責明確的服務函式。
- **建議**依「會因什麼原因改變」拆分模組；純展示元件透過 props 接收資料與事件，維持可獨立理解的介面。
- **建議**以明確的檔名表達資料或服務用途，避免把不同責任持續堆進通用 `utils.ts`。

沿用目前 `app/` 的路由結構、路由內 UI，以及 `lib/` 的共用邏輯；新增抽象需解決這次變更中的具體問題。

## 4. Server 與 Client Component

- **建議**頁面與 layout 維持 Server Component；需要事件、互動狀態或瀏覽器能力的子樹才建立 `'use client'` 邊界。
- **必須**將秘密、私密環境變數與服務端資料存取留在服務端；Client Component 只取得畫面需要的最小資料。
- **必須**讓 Server 傳入 Client 的資料符合 React 的序列化規則。Server Function 依框架支援方式傳遞，普通回呼留在 Client 邊界內。
- **必須**將 `window`、`localStorage` 等瀏覽器 API 的存取放在合適的執行階段；Client Component 的首次渲染也可能在服務端執行。
- **建議**只有瀏覽器可用的大型畫布，以 Client 入口按需載入並提供載入提示；採用 `ssr: false` 時將 dynamic 宣告放在 Client Component。
- **必須**依安裝版本的 API 處理 `params`、`searchParams`、`cookies()` 與 `headers()` 的非同步讀取。

實作時查閱本機 `01-app/01-getting-started/05-server-and-client-components.md`；外部參考為 [Next.js Server and Client Components](https://nextjs.org/docs/app/getting-started/server-and-client-components)。

## 5. 資料讀取、變更與快取

- **建議**適合在服務端取得的首屏資料由 Server Component 取得；呼叫本專案資料層時直接共用服務函式。
- **必須**讓請求失敗與空資料成為不同結果，讓 UI 能提供正確的訊息與重試方式。
- **必須**為 mutation 定義成功、拒絕與失敗的回應；畫面依服務端契約確認結果，再更新或重新讀取資料。
- **必須**在新增或修改快取時，交代快取內容、key 的隔離維度、有效期限及 mutation 後的失效方式。
- **必須**核對 `next.config.ts` 的 Cache Components 設定，依目前模型處理 `'use cache'`、`cacheLife`、請求期資料與 `Suspense` 邊界。
- **必須**在權限變更後確認私密資料仍受到保護；快取 key 包含文件 ID 或使用者 ID，仍需驗證當前請求的授權。
- **建議**可獨立執行的讀取並行處理；有依賴順序的操作依序執行。

快取細節以本機 `01-app/01-getting-started/08-caching.md` 為準；外部參考為 [Cache Components](https://nextjs.org/docs/app/api-reference/config/next-config-js/cacheComponents)。

## 6. 狀態、事件與副作用

- **建議**狀態放在使用它的最小共同範圍；需要可分享與重新整理後保留的篩選、排序及分頁條件優先使用 URL。
- **建議**由 props 或 state 可推導的值直接計算；互斥狀態以具名狀態或 discriminated union 表達。
- **必須**遵循 Hooks 呼叫順序與依賴規則，讓 Effect 同步外部系統；使用者觸發的操作由事件處理函式啟動。
- **必須**為訂閱、事件監聽及計時器提供清理；需要取消請求時使用 `AbortController` 或等效機制。
- **必須**在切換文件、卸載及快速重複請求時，忽略已過期的回應與串流事件。
- **必須**以伺服端權威狀態協調樂觀更新，定義失敗後的回復或重新讀取行為。
- **建議**在有量測證據或明確參照穩定性需求時使用 memoization，並記錄其解決的問題。

## 7. TypeScript、輸入與錯誤

- **必須**維持 strict 型別檢查；來自 HTTP、儲存或第三方服務的未驗證資料，以 `unknown` 接收並在邊界驗證。
- **必須**區分 TypeScript 的型別描述與執行期驗證；外部輸入同時檢查型別、長度、值域及產品限制。
- **建議**優先使用型別縮窄與明確的成功／失敗結果；型別斷言、非空斷言與檢查豁免需有可說明的前提。
- **必須**讓錯誤對應到可理解的 UI 與適當 HTTP 狀態；預期的使用者錯誤提供修正方式，未預期錯誤由對應邊界處理。
- **必須**在採用 catch fallback 時保留正確語意，例如區分未登入、無權限及服務不可用。
- **必須**在記錄錯誤時保留必要的操作脈絡，並排除憑證、完整分享 token 與其他敏感資料。

## 8. 身分與授權

- **必須**讓每個受保護的 Route Handler、Server Action 及長連線入口驗證身分與操作權限；可共用服務端授權函式。
- **必須**驗證請求者對目標文件的權限，將使用者提供的 ID、角色與其他欄位視為待驗證輸入。
- **必須**讓 UI 能力與服務端規則一致；可編輯與可觀看是不同權限。
- **必須**在撤權、登出與分享失效後，停止不再允許的讀寫及訂閱，並依產品規格處理已顯示或待同步的內容。

權限依 [ADR-0003](ADR/0003-share-capability-and-server-enforced-access.md) 與產品規格；框架安全細節查閱本機 `01-app/02-guides/data-security.md` 及 [Next.js Authentication](https://nextjs.org/docs/app/guides/authentication)。

## 9. 樣式、可及性與互動

- **建議**沿用現有 CSS／Tailwind 與共用視覺樣式；重複的視覺值在適當範圍抽成變數或共用樣式。
- **必須**讓共用與路由樣式具有可辨識的作用範圍，驗證桌面與窄視窗下的排版、捲動與遮擋。
- **必須**使用語意化的連結、按鈕與表單控制項；提供欄位標籤、圖示按鈕名稱、鍵盤操作與可見焦點。
- **必須**讓 Dialog 管理開啟與關閉的焦點、焦點範圍及 Escape 行為；全域快捷鍵需避開文字輸入與輸入法組字。
- **必須**定義載入、空資料、成功、失敗與無權限狀態；操作提供進行中及結果回饋，依需求防止重複提交。
- **必須**以文字或可及性語意傳達關鍵狀態；錯誤與動態通知使用適合的 `role` 或 live region。
- **建議**一般站內導航使用 `Link`，圖片依需求使用 `Image`；新增大型依賴時評估客戶端 bundle 與實際載入時機。

## 10. 畫布與即時協作

- **必須**依 [ADR-0001](ADR/0001-react-and-single-canvas-sync.md) 保留單一畫布同步引擎；前端狀態與資料副本需有明確的權威來源。
- **必須**依 [ADR-0002](ADR/0002-split-canvas-and-product-data-authority.md) 區分畫布與產品資料的權威，讓通知漏接後有符合契約的補讀方式。
- **必須**以服務端保存契約判斷「已保存」，並呈現斷線與待同步修改的狀態。
- **必須**依 [ADR-0004](ADR/0004-generation-based-version-restore.md) 處理畫布世代切換與舊世代拒寫，讓使用者能處理待同步修改。
- **必須**將正式文件與本機原型的資料、儲存及展示狀態隔離。

## 11. 測試與交付

- **必須**依 [AGENTS.md](../AGENTS.md) 為每次變更新增或更新相關測試，驗證使用者可觀察的行為與契約；bug 修正包含能重現問題的回歸情境。
- **建議**純邏輯使用小範圍測試；資料與授權使用整合測試；跨頁面、鍵盤及多人互動使用 Playwright。沿用現有測試工具與對應切片設定。
- **必須**為涉及的風險增加相應情境：拒絕存取、請求失敗、過期回應、斷線重連或撤權。
- **必須**使用隔離測試資料並在結束時清理；等待可觀察條件，依賴的服務與憑證在測試說明中列明。
- **必須**在交付說明列出實際執行的指令、結果及未驗證項目；每次完成變更後建立對應 commit。
- **必須**在建立或更新 PR 前遵循 [PR 流程](auto-pr.md)，完成指定基準上的 Standards／Spec review 並記錄證據。

依變更範圍選擇檢查；前端程式變更需執行 lint、型別檢查、相關測試及 build。同步 Worker 等其他範圍另使用其專屬設定，詳見 [驗證文件](../README.md#檢查與測試)。

```sh
pnpm lint
pnpm exec tsc --noEmit
pnpm build
```

文件變更驗證導覽入口、相對連結與內容正確性；目前 README 與本規範的本機連結測試為：

```sh
node --test scripts/test-coding-style.mjs
```

Playwright 須先依對應驗證文件準備服務；例如文件與權限切片使用 [S1 設定](../playwright.s1.config.ts)：

```sh
pnpm exec playwright test --config playwright.s1.config.ts
```

## Review checklist

- [ ] 命名、格式、型別及責任分工符合規範。
- [ ] Server／Client 邊界正確，敏感資料保留在服務端。
- [ ] 資料權威、快取隔離、mutation 更新及授權符合契約。
- [ ] 狀態轉換、過期回應、錯誤與資源清理有明確行為。
- [ ] 載入、空資料、無權限、鍵盤操作及焦點行為可驗證。
- [ ] 相關測試與檢查通過，限制及偏離規範的原因已記錄。
