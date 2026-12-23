# Comments

Anyone with read access can see anchored discussion threads on a document's canvas; signed-in users with write access (owner, editor, or a signed-in viewer holding a valid share link) can start threads, reply, mention participants, and resolve/reopen. Threads anchor to either a selected object or a fixed point on the canvas (the current viewport's center at creation time) and survive the anchored object's deletion.

## Sub-features

- `thread-create-object` / `thread-create-world` — start a thread anchored to the selected shape, or to the current view center.
- `reply` — add a message to an existing thread.
- `mention` — attach up to 20 participant mentions to a message.
- `resolve` / `reopen` — toggle a thread's status.
- `readonly-view` — a reader without write access sees threads but not the composer.

## How to get to it (user POV)

- The "留言討論" icon button (message-circle icon) in the collaboration bar opens the "留言面板" side panel.
- Canvas pins labeled "開啟討論串 N" jump to and open a specific thread.
- The "討論位置" select picks object-vs-fixed-position anchoring for a *new* thread (hidden once replying).
- "提及參與者" adds mentions; the textarea plus "送出留言" posts.
- Each thread's own button toggles "解決討論" / "重新開啟討論" when the current user may resolve it.

## Driving it with Playwright

Preconditions:

- A document is open as the owner, with at least one node created (see `formal-canvas.md`) so the object-anchor path has something to select.

- **Open the panel.** `await page.getByRole('button', { name: '留言討論' }).click()`. `aside[aria-label="留言面板"]` appears, initially showing "讓討論從這裡開始" (empty state).
- **Start a fixed-position-anchored thread.** Leave "討論位置" at its default (the `world` option) and fill the composer: `await page.getByLabel('留言內容').fill('Does this need a cache layer?')` then `await page.getByRole('button', { name: '送出留言' }).click()`. A new thread card appears in the list with status "討論中".
- **Start an object-anchored thread.** Select a node on canvas first (reuse `formal-canvas.md`'s "選取 <name>" button), then in the composer set `await page.getByLabel('討論位置').selectOption('object')`, fill the textarea, and submit the same way. A canvas pin labeled `開啟討論串 2` (or the next index) appears near that node.
- **Reply.** Open a thread via its pin or the thread's own anchor button, then `await page.getByLabel('留言內容').fill('Good question — yes.')` and submit again. The composer heading reads "回覆討論串" while a thread is active; the new message appears under the existing one in the same thread card.
- **Mention a participant.** `await page.getByLabel('提及參與者').selectOption({ label: /.../ })` (match a real participant's name/ID suffix from the dropdown — there must be at least one other participant with activity on the document for this list to be non-empty). A `@name` chip appears above the textarea before you submit.
- **Resolve.** On a thread you're allowed to resolve, `await page.getByRole('button', { name: '解決討論' }).click()`. The thread's status flips to "已解決" with a resolved timestamp; the button now reads "重新開啟討論".
- **Readonly confirmation.** In an anonymous `/share#<token>` context (see `sharing-and-viewer.md`) *without* signing in, open the panel the same way. Threads are visible but the panel shows "匿名觀看者可閱讀討論；登入並持有效分享連結後可留言或回覆。" instead of a composer.
- **Proof.** Screenshot the panel with both threads and the resolved state to `comments-threads.png`, and the anonymous readonly panel to `comments-readonly.png`.

## Gotchas

- An object-anchored thread's canvas pin only renders while that object is within the current viewport (`anchorPositions.filter(visible)` in `app/documents/[id]/comments.tsx`) — zoom/pan to the node first if the pin seems missing.
- Deleting the anchored object does **not** delete the thread — it shows "錨點物件已不存在" instead of "物件留言" as the anchor label. Don't mistake that for a bug.
- `提及參與者`'s dropdown is populated from the realtime participant list, not every past commenter — if it's empty, have the second identity actually load the document first, in its own browser context.
- The comment-stream uses Supabase Realtime with a DB-backed catch-up read (`useCommentStream`); if `realtime` status in the panel doesn't say connected, reload rather than assuming comments are broken — missed realtime events are expected to be recoverable via reload, not instant.
