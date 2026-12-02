# Formal canvas

Inside a document, an owner or editor creates and edits architecture nodes on the tldraw-based canvas, with changes syncing through the Durable-Object-backed worker and confirming as durably saved.

## Sub-features

- `create-node` — adds an architecture node shape with a given name.
- `edit-node` — renames and repositions the selected node.
- `delete-node` — removes the selected node (connections lose their endpoint, per `GLOSSARY.md`'s Connection entry — not re-verified here).
- `undo-redo` — personal undo/redo via the canvas controls (not the OS shortcut, to stay independent of focus).
- `save-confirmation` — the save-state indicator distinguishes "尚未確認保存" from "已確認持久化".

## How to get to it (user POV)

- Inside `/documents/<id>` as owner/editor, use the "節點工具" panel: fill a name and choose "新增節點".
- Select a node from the "畫布節點" list to edit, move, or delete it.
- Use "復原我的操作" / "重做我的操作" in the "個人復原" group.
- Read the "保存狀態" output in the status bar.

## Driving it with Playwright

Preconditions:

- A document exists and is open as the owner (see `auth-and-documents.md`'s Create/Open steps).
- The sync worker is healthy; `.tl-canvas` is visible.

- **Create a node.** `await page.getByLabel('新增節點名稱').fill('API Gateway')` then `await page.getByRole('button', { name: '新增節點' }).click()`. A list item under `page.getByRole('list', { name: '畫布節點' })` matching `API Gateway` appears.
- **Select and rename.** `await page.getByRole('button', { name: /選取 API Gateway/ }).click()` then fill `await page.getByLabel('選取節點名稱').fill('API Gateway v2')`. The list item's text updates to the new name.
- **Move.** `await page.getByRole('button', { name: '向右移動節點' }).click()`. The list item's `(x:…, y:…)` text changes.
- **Undo.** `await page.getByRole('button', { name: '復原我的操作' }).click()`. The position reverts; repeat to confirm multiple undos step back through create/rename/move in order.
- **Wait for save confirmation.** Poll `page.getByRole('status', { name: '保存狀態' })` (an `<output>`, so query via `page.locator('output[aria-label="保存狀態"]')`) until its text is `已確認持久化` (give it a few seconds — it polls the room's checkpoint endpoint on an interval).
- **Delete.** Select the node again and `await page.getByRole('button', { name: '刪除選取節點' }).click()`. The list item disappears.
- **Proof.** Screenshot after save-confirmation reads `已確認持久化`, and again after delete, to `formal-canvas-saved.png` / `formal-canvas-deleted.png`.

## Gotchas

- The save-state output never reaches `已確認持久化` while offline/disconnected — if it's stuck on `尚未確認保存`, check `output[aria-label="同步狀態"]` first; it probably reads `離線` and the fix is the sync worker, not the canvas code.
- Undo/redo here call `editor.undo()`/`editor.redo()` directly — they don't prove a browser-native Ctrl+Z works (that's a tldraw behavior, not this app's).
- `刪除選取節點` only appears once a node is selected; selecting via the list button is more reliable than clicking the shape on canvas (which needs real pointer coordinates).
