# AI assistant

A draggable chat launcher, overlaid on the formal canvas for owners/editors only (never for read-only viewers or `/prototype`), talks to Cloudflare Workers AI and can insert its replies as either a text note or a generated node/connection diagram onto the real canvas.

## Sub-features

- `open-close` — the launcher opens/closes the chat panel without obstructing the canvas underneath.
- `send` — a message streams a reply (or arrives as one JSON result if the backend didn't stream).
- `insert-text` / `insert-diagram` — an artifact in a reply gets inserted onto the canvas as a sticky/node graph.
- `history` — chat history is private per document and per editor, and can be cleared.
- `rate-limit` — a 429 response surfaces as "本日免費用量已用完或已達請求上限，請明天再試。" rather than a generic error.

## How to get to it (user POV)

- A purple circular launcher (Sparkles icon), draggable, bottom-right by default on `/documents/<id>` — present only when signed in as owner/editor with an active sync session; absent for viewers, `/share`, and `/prototype`.
- Clicking (not dragging) it opens the "AI 助理" panel; its own "關閉 AI 助理" button closes it and returns focus to the launcher.
- Inside the panel: a mode select (自動/架構圖/流程圖/文字), a reply-language select, an attach-canvas-context select (不附畫布/附選取內容/附目前頁面), the message textarea, and "送出".
- "清除" clears this document's AI chat history after a confirm dialog.

## Driving it with Playwright

Preconditions:

- A document is open as owner/editor (editor-only chat history is private — don't assume an owner's and an invited editor's histories are the same).
- `CF_AI_ACCOUNT_ID`/`CF_AI_API_TOKEN` are set server-side if you intend to prove an actual generated reply; without them, `送出` will fail with "AI 暫時無法回應，請重試。" — still useful for proving `open-close` and the error path, but say so in the proof rather than reporting a full round-trip that didn't happen.

- **Open.** `await page.getByRole('button', { name: '開啟 AI 助理' }).click()`. `aside[aria-label="AI 助理"]` appears; the canvas underneath (`.tl-canvas`) is still visible and interactive (this is the exact regression this feature file guards — see Gotchas).
- **Send a message.** `await page.getByLabel('AI 訊息').fill('畫一個有 API Gateway 和資料庫的簡單架構圖')` then set mode if relevant (`await page.getByLabel('AI 模式').selectOption('architecture')`) and `await page.getByRole('button', { name: '送出' }).click()`. The user's message appears immediately; an assistant message (streamed text, then a final artifact block titled "圖表草稿" or "文字草稿") follows.
- **Insert the artifact.** `await page.getByRole('button', { name: '插入畫布' }).click()`. The button's label becomes "已插入"; the new node(s) appear in `page.getByRole('list', { name: '畫布節點' })` (see `formal-canvas.md`).
- **Reopen and confirm history.** Close with `await page.getByRole('button', { name: '關閉 AI 助理' }).click()`, confirm `await expect(page.getByRole('button', { name: '開啟 AI 助理' })).toBeFocused()`, then reopen — the prior message and inserted-artifact state persist.
- **Clear history.** `await page.getByRole('button', { name: '清除 AI 對話' }).click()`; accept the native `confirm()` dialog (`page.on('dialog', d => d.accept())` registered before the click). The message list empties.
- **Proof.** Screenshot the open panel with an inserted artifact to `ai-assistant-panel.png`, and the canvas node list showing the inserted node to `ai-assistant-inserted-node.png`.

## Gotchas

- **The regression this feature exists to catch:** the launcher button and the panel both sit directly over tldraw's canvas, which has its own capture-phase pointer handling for pan/select/draw gestures. Every other canvas overlay in this codebase (`app/web/whiteboard/workspace-ui.tsx`, `architecture-shape.tsx`, `workspace-surfaces.tsx`) calls `event.stopPropagation()` on `onPointerDown` for exactly this reason — `app/documents/[id]/ai-chat.tsx` does the same on its launcher and panel. If a future edit to this file drops that, clicking the launcher will silently do nothing (no error, no console output) — this is the first thing to check if `open-close` fails.
- The launcher's position persists in `localStorage` per browser profile (`archly:ai-launcher-position:v1`) — a fresh Playwright context starts it bottom-right; don't assume a fixed pixel position across runs with reused profiles.
- Streamed replies arrive as SSE (`text/event-stream`); if the backend instead returns a single JSON body (no `CF_AI_*` configured, or a non-streaming path), there's no `正在生成…` status — don't wait for it as a precondition for the final message appearing.
- `429` reads as a daily/per-request free-tier limit, not a generic failure — don't retry it in a loop expecting it to clear during the same verification run.
