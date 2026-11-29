# Next.js Coding Style

本文件規定本專案 Next.js App Router、React 與 TypeScript 的程式寫法，供撰寫及 review 時參考。架構、產品行為與交付要求見 [Frontend Coding Convention](frontend-guidelines.md)；格式以 [Biome 設定](../biome.json) 為準。

以下是新增及修改程式時的預設風格。沿用既有模組時，調整範圍集中在這次需求；偏離規則需在變更說明交代原因。

## 1. 檔名與匯出

| 類別 | 寫法 |
| --- | --- |
| Next.js 入口 | 保留 `page.tsx`、`layout.tsx`、`route.ts` 等特殊檔名 |
| 一般檔案 | kebab-case，例如 `document-toolbar.tsx`、`comment-stream.ts` |
| 元件、props 與資料型別 | PascalCase，例如 `DocumentToolbar`、`DocumentToolbarProps` |
| 函式與變數 | camelCase，例如 `renameDocument`、`documentTitle` |
| 自訂 Hook | `use` 開頭，例如 `useCommentStream` |
| 事件 props | `on` 開頭，例如 `onRename` |
| 本地事件處理函式 | `handle` 開頭，例如 `handleRename` |
| 布林值 | 表達條件，例如 `isPending`、`canEdit`、`hasComments` |

- 一般元件及共用函式以 `export const Name = (…) => …` 具名匯出；Next.js 要求的 page、layout、loading、error 等元件先以具名常數定義箭頭函式，再於檔案最後 `export default Name`。
- 元件名稱描述畫面用途，例如 `DocumentPage`、`DocumentLoading`，讓錯誤堆疊與搜尋結果可辨識。
- 使用 `type` 描述一般 props、資料形狀與 union；需要宣告合併或擴充既有介面時使用 `interface`。
- 需要被多個模組引用的型別才匯出；同一檔案內的輔助型別就近宣告。

## 2. 模組與元件順序

模組依序放置：directive、imports、型別、固定常數、輔助函式、主要元件／匯出函式，以及必要的 default export。箭頭函式使用 `const` 宣告，相依函式先定義再使用。

- `'use client'`、檔案層級 `'use server'` 放在 imports 之前；僅在需要對應邊界的檔案宣告。
- imports 排序交給 Biome；型別使用 `import type`，相鄰模組用相對路徑，共用模組用 `@/`。
- 元件、自訂 Hook、服務函式、事件處理函式與回呼統一使用箭頭函式；需要非同步操作時使用 `async (…) => …`。
- 單一運算式可直接回傳；直接回傳物件 literal 時加括號。多步操作使用大括號與明確的 `return`。
- 元件內依序放置 Hooks、推導值、事件處理函式與 JSX。所有 Hooks 都在條件式 early return 之前呼叫。
- props 在參數中解構；只有單一元件使用的 props 型別放在元件附近。

```tsx
'use client'

import { useState } from 'react'

type DocumentToolbarProps = {
   canEdit: boolean
   onRename: () => void
}

export const DocumentToolbar = ({ canEdit, onRename }: DocumentToolbarProps) => {
   const [isExpanded, setIsExpanded] = useState(false)
   const toggleLabel = isExpanded ? '收合工具列' : '展開工具列'

   const handleToggle = () => {
      setIsExpanded((previous) => !previous)
   }

   return (
      <div className='document-toolbar'>
         <button type='button' aria-expanded={isExpanded} onClick={handleToggle}>
            {toggleLabel}
         </button>
         {isExpanded && (
            <button type='button' disabled={!canEdit} onClick={onRename}>
               重新命名
            </button>
         )}
      </div>
   )
}
```

## 3. ES6 與更新語法

優先使用 ES2015（ES6）及更新的標準語法，讓資料轉換、預設值與非同步流程可直接閱讀。語法選擇以清楚表達意圖為準；元件與主要函式的宣告方式延續前節規則。

| 語法／能力 | 使用規則 |
| --- | --- |
| `const`／`let` | 預設用 `const`；需要重新賦值才用 `let`，取代 `var`。`const` 固定的是綁定，物件內容仍可能被修改 |
| 箭頭函式 | 作為函式實作的預設寫法；需要動態 `this` 或建構語意的第三方介面，依介面契約採用一般函式並記錄原因 |
| 解構與預設參數 | 取出實際使用的欄位，必要時重新命名；預設參數與解構預設值處理 `undefined` |
| Template literal | 插入變數或組合多行字串；動態 URL 的路徑片段使用 `encodeURIComponent`，query 使用 `URLSearchParams` |
| 物件屬性簡寫 | 屬性與變數同名時使用簡寫，例如 `{ id, title }` |
| Rest／spread | 使用 `...` 表達剩餘參數或淺層複製；更新巢狀資料時逐層建立新物件 |
| ES modules | 產品程式使用 `import`／`export`，型別使用 `import type`；工具腳本依其 runtime 與副檔名處理 |
| `async`／`await` | 明確等待非同步操作；互相獨立且皆須成功的操作用 `Promise.all`，逐筆依賴的操作用 `for…of` 搭配 `await` |
| Optional chaining `?.` | 存取契約允許缺少的欄位；必填輸入仍先在邊界驗證 |
| Nullish coalescing `??` | 只有 `null`／`undefined` 才套用預設值時使用，保留 `0`、`false` 與空字串的原本語意 |
| `map`／`filter`／`find`／`some` | 依轉換、篩選、搜尋或條件判斷選擇對應方法；需要提前退出或依序等待時使用迴圈 |
| `Set`／`Map` | 依唯一值集合或鍵值查找的需求選擇；傳入 Client 的資料另外符合 React 序列化契約 |

例如以解構、預設參數、`??` 與屬性簡寫表達預設值，保留呼叫端明確傳入的 `false`、`0` 與空字串：

```ts
type ViewOptions = {
   showComments?: boolean
   zoom?: number
   label?: string | null
}

export const normalizeViewOptions = (options: ViewOptions = {}) => {
   const { showComments = false, zoom = 1, label } = options

   return { showComments, zoom, label: label ?? '未命名文件' }
}
```

例如用陣列方法轉換資料，以 spread 回傳新物件；spread 是淺拷貝，巢狀物件仍會共享參照：

```ts
type DocumentSummary = {
   id: string
   title: string
   canEdit: boolean
}

export const buildEditableLinks = (documents: readonly DocumentSummary[]) =>
   documents
      .filter(({ canEdit }) => canEdit)
      .map(({ id, title }) => ({ id, title, href: `/documents/${encodeURIComponent(id)}` }))

export const renameDocument = (document: DocumentSummary, title: string) => ({ ...document, title })
```

### 語法轉譯與 runtime 相容性

- 以 [tsconfig.json](../tsconfig.json)、[Next.js 設定](../next.config.ts) 與部署環境共同判斷支援範圍；使用較新語法前，確認編譯器能處理。
- TypeScript 的 `target` 與 `lib` 分別描述編譯目標與型別可用範圍；Next.js 的實際語法轉譯依框架工具鏈及瀏覽器目標處理。`lib` 提供型別宣告，runtime API 另需確認實際支援。
- 使用 `toSorted()`、`toReversed()`、`Promise.withResolvers()` 等較新 API 前，核對目標瀏覽器或服務端 runtime；需要相容性策略時使用既有替代方案，或明確安排 polyfill。
- React props 與 state 的陣列排序使用有支援保證的 `toSorted()`，或以 `[...items].sort(compareFn)` 複製後排序。
- 新語法採用已標準化且工具鏈支援的功能；實驗性提案需先有明確的專案決策。

相容性細節查閱本機 `node_modules/next/dist/docs/03-architecture/supported-browsers.md`。本節只定義使用方式；ViewOptions 等範例資料的值域仍由產品契約驗證。

## 4. JSX 與 props

- 多行 JSX 用括號包住，純文字用一般 JSX 文字節點；屬性引號及換行交給 Biome。
- 短的二選一畫面使用單層 ternary；多種狀態使用 early return、具名變數或子元件。
- 使用 `&&` 顯示條件內容時，左側使用明確布林值，例如 `comments.length > 0`。
- 列表使用資料的穩定 ID 作為 `key`；可重新排序、插入或刪除的項目保留一致的資料識別。
- 簡單事件可直接傳函式；含驗證、非同步或多步操作的事件拆成具名處理函式。
- props 描述元件需要的最小資料；呼叫端明確列出重要 props，DOM 屬性轉交以型別限制範圍。
- 按鈕明確設定 `type`，圖示按鈕提供名稱，欄位以 `label` 或等效可及性名稱標示。

## 5. Page、Layout 與非同步資料

- 頁面組合預設留在 Server Component；互動區域使用獨立 Client Component。
- 動態路由的 `params`、頁面的 `searchParams` 按目前版本的 Promise 介面處理；在需要值的函式中 `await`。
- layout 的 props 明確標示 `children` 型別；共用 layout 專注於跨頁面保留的介面與組合。
- 先定義有意義的載入 UI，再以 `Suspense` 包住需要等待的子樹，讓靜態部分可以先呈現。
- Server Component 需要本專案資料時直接呼叫服務函式；讀取、授權與錯誤處理沿用資料層契約。

以下範例展示 Promise 路由參數與載入邊界；資料讀取可放在 `DocumentHeading` 或其呼叫的服務函式。

```tsx
import { Suspense } from 'react'

type DocumentPageProps = {
   params: Promise<{ id: string }>
}

const DocumentHeading = async ({ params }: DocumentPageProps) => {
   const { id } = await params

   return <h1>文件 {id}</h1>
}

const DocumentPage = ({ params }: DocumentPageProps) => {
   return (
      <main>
         <Suspense fallback={<p role='status'>正在載入文件…</p>}>
            <DocumentHeading params={params} />
         </Suspense>
      </main>
   )
}

export default DocumentPage
```

本專案的 Cache Components 選項見 [next.config.ts](../next.config.ts)。新增快取時，依 convention 記錄隔離、期限與失效策略，並查閱本機 `node_modules/next/dist/docs/01-app/01-getting-started/08-caching.md`。

## 6. 狀態、事件與 TypeScript

- 推導值直接由 props 或 state 計算；使用 state 表達需要獨立變更的資訊。
- 更新依賴上一個 state 時，使用 setter 的函式形式。
- 互斥流程使用 discriminated union，讓每個狀態只帶需要的資料。
- 在輸入邊界縮窄 `unknown`；以具名型別描述驗證後的資料與回傳結果。
- 純函式與 React 元件的回傳型別可交由推導；服務邊界或公開契約需要穩定形狀時明確標註。
- Effect 用來同步外部資源，並回傳清理函式；訂閱、計時器與請求各自處理釋放或過期結果。

```ts
export type SaveState =
   | { status: 'idle' }
   | { status: 'saving' }
   | { status: 'saved'; revision: number }
   | { status: 'error'; message: string }
```

此型別只示範狀態寫法；「已保存」的產品判定沿用現有服務端保存契約。

## 7. Route Handler 與錯誤流程

- `route.ts` 以 HTTP method 名稱具名匯出箭頭函式，例如 `export const GET = (…) => …`；非同步處理使用 `export const PATCH = async (…) => …`。
- 一般請求與 JSON 回應可用原生 `Request`、`Response.json()`；需要 Next.js 擴充能力時使用 `NextRequest`、`NextResponse`。
- 流程依序表達來源／輸入檢查、身分與目標資源授權、服務呼叫、HTTP 回應；採用 early return 降低巢狀層級。
- 預期的拒絕或驗證失敗使用明確的結果與狀態碼；既有端點延續原本的 error code 與回應結構。
- `try/catch` 只包需要轉換錯誤的操作。讓 `redirect()`、`notFound()` 等框架控制流程能向上傳遞。
- 前端驗證提供即時回饋，服務端仍驗證每個受保護操作。

例如 `app/api/health/route.ts` 的靜態 JSON 回應寫法：

```ts
export const GET = () => Response.json({ status: 'ok' })
```

## 8. Loading、Error 與 Not Found

| 檔案／API | 寫法與用途 |
| --- | --- |
| `loading.tsx`／`Suspense` fallback | 提供對應區域的載入提示；fallback 保持可直接渲染 |
| `error.tsx` | Client Component，處理邊界內未預期的渲染錯誤並提供恢復操作 |
| `not-found.tsx`／`notFound()` | 處理契約判定的資源不存在；呼叫點保留框架控制流程 |

以下 `error.tsx` 範例依目前安裝版本使用 `retry`；升級時核對本機 `node_modules/next/dist/docs/01-app/03-api-reference/03-file-conventions/error.md`。使用者看到的錯誤文字保持安全且可操作，詳細診斷透過專案的錯誤記錄流程處理。

```tsx
'use client'

type DocumentErrorProps = {
   error: unknown
   retry: () => void
}

const DocumentError = ({ retry }: DocumentErrorProps) => {
   return (
      <section role='alert'>
         <h2>文件暫時無法載入</h2>
         <button type='button' onClick={retry}>
            重新嘗試
         </button>
      </section>
   )
}

export default DocumentError
```

事件處理函式與外部訂閱的錯誤由各自流程處理，再更新畫面狀態。

## 9. 導覽、樣式與註解

- 一般站內頁面導覽使用 `Link`；按鈕負責操作，連結負責導覽。OAuth 等需完整瀏覽器跳轉的流程沿用既有入口。
- 圖片依需求使用 `Image`，指定尺寸或合適的 `fill` 容器；`alt` 描述用途，純裝飾圖片使用空字串。
- 延續現有 CSS／Tailwind 寫法與樣式變數，依元件用途命名 class；只有動態值才需要的樣式可用 inline style。
- 以具名條件表達 class 的切換，當條件變複雜時抽出具體的樣式變數或元件。
- 註解說明外部限制、相容性或取捨；與 issue 或 ADR 有關時附可追溯的依據。

## 驗證與參考

新增或修改範例時，更新 [Coding style 與文件測試](../scripts/test-coding-style.mjs)，並檢查程式區塊的語法與 Biome 格式。實際產品程式的測試與 build 要求見 [convention](frontend-guidelines.md)。

框架 API 優先查閱安裝版本的 `node_modules/next/dist/docs/`。線上參考：[Server and Client Components](https://nextjs.org/docs/app/getting-started/server-and-client-components)、[Layouts and Pages](https://nextjs.org/docs/app/getting-started/layouts-and-pages)、[Route Handlers](https://nextjs.org/docs/app/getting-started/route-handlers)。
