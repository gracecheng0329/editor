# Sharing & viewer

An owner manages a revocable read-only share link and grants/revokes editor access by collaboration-invite ID (the user's own Supabase user ID, shown on `/documents`). Viewers with a valid link reach a read-only canvas at `/share#<token>` without signing in; editors reach the full `/documents/<id>` canvas signed in.

## Sub-features

- `share-enable` / `share-rotate` / `share-revoke` — the view link's lifecycle; rotating/revoking invalidates the previous token.
- `editor-invite` / `editor-revoke` — granting and removing edit access by user ID.
- `viewer-access` — an anonymous browser with a valid link reaches the read-only canvas; an invalid/revoked one is denied.

## How to get to it (user POV)

- Owner opens a document, chooses "分享與編輯者" (the share button in the document header), which opens the "文件存取設定" panel.
- "啟用觀看連結" / "重新產生觀看連結" / "撤銷觀看連結" manage the link; the full link is shown once, in the "觀看連結" field, only right after generating it.
- "編輯者的協作邀請 ID" takes a pasted user ID and "授予編輯資格" grants it; each listed editor has its own "撤銷編輯資格" button.
- A viewer opens the full `/share#<token>` URL directly.

## Driving it with Playwright

Preconditions:

- A document exists, open as the owner (see `auth-and-documents.md`).
- A second identity exists for the editor-invite steps: a second `test-identity.mjs create` call, signed into its own browser context so you can read its user ID from `/documents`' "協作邀請 ID" code block (`page2.getByText(/^[0-9a-f-]{36}$/)` under that label, or just use the `id` the helper already printed — no need to read it from the UI at all).

- **Open access settings.** From inside the document, `await page.getByRole('button', { name: /分享/ }).click()` (the header's "onShare" button); the "文件存取設定" section appears.
- **Enable the link.** `await page.getByRole('button', { name: '啟用觀看連結' }).click()`. The "觀看連結" field appears; capture it now — `const link = await page.getByLabel('觀看連結').inputValue()` — it is shown only this once.
- **Viewer access, valid link.** In a *separate, cookie-less* browser context (`const viewerContext = await browser.newContext()`), `await viewerPage.goto(link)`. The canvas loads read-only: `.tl-canvas` is visible, and the header shows "觀看者・唯讀" rather than an owner/editor title form.
- **Rotate.** Back in the owner context, `await page.getByRole('button', { name: '重新產生觀看連結' }).click()` and capture the new link the same way.
- **Viewer access, revoked link.** Reload the *old* link in the viewer context (`await viewerPage.reload()`). Within ~60s the canvas is replaced by `section[aria-label="畫布存取已撤銷"]` with `role=alert` text containing "分享連結無效或已撤銷。" (new sync sessions are rejected immediately; an already-open connection has up to 60s per `GLOSSARY.md`'s Pending Changes note — don't treat a slower transition as a failure).
- **Invite an editor.** `await page.getByLabel('編輯者的協作邀請 ID').fill(secondIdentity.id)` then `await page.getByRole('button', { name: '授予編輯資格' }).click()`. A list item showing the second identity's display name and ID appears, with its own "撤銷編輯資格" button.
- **Confirm editor access.** In the second identity's own browser context, open the same `/documents/<id>` URL. The canvas loads with full editor controls (the "文件標題" input is absent — only owners rename — but "節點工具" and the AI assistant launcher are present).
- **Revoke the editor.** Back in the owner context, choose that editor's "撤銷編輯資格". The list item disappears; the second identity's next sync-session request is rejected the same way the revoked viewer link was.
- **Proof.** Screenshot the viewer's read-only canvas and the access-denied state to `sharing-and-viewer-readonly.png` / `sharing-and-viewer-revoked.png`.

## Gotchas

- The full share link is returned **only** in the `share`/`disable` POST response — re-opening "文件存取設定" later never shows it again (`GLOSSARY.md`'s Share Link entry). If you navigate away before capturing it, you must rotate again.
- `編輯者的協作邀請 ID` must be a real Supabase user ID for an identity that has signed in at least once — a made-up UUID will fail with 422 ("無法邀請，請確認對方已完成 GitHub 登入…").
- Don't reuse the owner's single-tab `page` object for the viewer/editor steps — use separate `browser.newContext()`s, or the owner's cookies leak into what's supposed to be an anonymous/second-identity session.
- Clean up both identities with `test-identity.mjs cleanup <id>` — the second identity's documents list will be empty (it only ever had editor access, never ownership), but delete the user record anyway.
