# Comments

Anyone with read access can see anchored discussion threads on a document's canvas; signed-in users with write access (owner, editor, or a signed-in viewer holding a valid share link) can start threads, reply, mention participants, move pins, and resolve/reopen. A thread anchors to the object under the chosen point, or to the fixed canvas position, and survives the anchored object's deletion.

## Sub-features

- `thread-create` — arm the comment tool, then click an object or blank canvas.
- `reply` — add a message in the thread popover.
- `mention` — press "標記人名"; typing `@` alone opens nothing (up to 20 per message).
- `move` — drag a pin; dropping it on an object re-anchors it there. Owner and editor move any thread, a viewer only their own.
- `resolve` / `reopen` — toggle a thread's status.
- `panel` — list, search and filter threads.
- `thread-menu` — "討論串選項" in the popover marks a thread unread or read (an unread pin is filled purple), copies a `?thread=<id>` link, and deletes the thread after a confirmation (its starter or the document owner only).
- `readonly-view` — a reader without write access sees threads but no tool or composer.

## How to get to it (user POV)

- The "新增留言 C" button (bottom toolbar; floating for a viewer), or the `C` key, arms the tool. Click the canvas, or press Enter to use the selected object or view centre. Escape disarms.
- Canvas pins labeled "開啟討論串 N" open the thread popover (dialog "討論串"; "新增留言" while drafting). A pin does not open the list. Neither a pin nor a panel card changes the zoom; a second click closes the popover. A drag opens nothing.
- The "新增留言 C" tool opens the "留言面板" list. The "留言討論" button in the collaboration bar is shown only on the share viewer and below 781px. Pressing the armed tool again (or `C`) closes it. It shows unresolved threads until "篩選留言" picks another filter.

## Driving it with Playwright

Preconditions:

- A document is open as the owner, with one node created (see `formal-canvas.md`).

- **Start a thread.** Click "新增留言 C", wait for `aria-pressed="true"`, then `page.mouse.click(x, y)`. Fill `getByLabel('留言內容')` and press Enter. The "討論串" dialog shows the message.
- **Reply.** Fill "留言內容" again inside the dialog and press Enter.
- **Mention.** Press "標記人名" and pick a `getByRole('option')`. The list holds the owner, editors, and viewers who have opened the comments.
- **Move.** Drag the pin with `page.mouse`; confirm `anchor` through `GET /api/documents/<id>/comments`.
- **Resolve.** Click "解決討論" in the dialog or on the selected panel card (only that card has the button); the dialog reads "已解決" and the card leaves the default list.
- **Panel.** `getByLabel('搜尋留言')` and "篩選留言" (全部 / 未解決 / 已解決).
- **Readonly confirmation.** In an anonymous `/share#<token>` context, the panel shows "匿名觀看者可閱讀討論…" and there is no "新增留言 C" button or "留言內容" field.

## Gotchas

- Deleting the anchored object does **not** delete the thread; its panel card shows "錨點物件已不存在".
- The dev server needs `SUPABASE_JWT_SECRET` (`jwtSecret` in `.local-supabase/credentials.json`) for realtime comment tickets.
- `useCommentStream` catches up from the database, so reload rather than assuming comments are broken when a realtime event is missed.
