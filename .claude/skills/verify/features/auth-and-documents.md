# Auth & documents

A logged-in user creates, lists, opens, and renames private architecture documents from `/documents`. This is the foundation every other feature file assumes — most other recipes start by creating a document here.

## Sub-features

- `list` — `/documents` shows the signed-in user's owned and invited documents.
- `create` — a titled document is created and appears in the list immediately.
- `open` — opening a list entry loads the formal canvas at `/documents/<id>`.
- `rename` — the owner edits the title from the canvas header and it persists across reload.

## How to get to it (user POV)

- Visit `/documents` while signed in.
- Fill the "新文件標題" field and choose "建立文件".
- Choose a document's link (its title text) from the list.
- From inside a document, the owner edits the title input in the header; it saves on Enter or when focus leaves the input.

## Driving it with Playwright

Preconditions:

- The verify stack from `../SKILL.md` is up at `http://127.0.0.1:3108`.
- A fresh identity exists: `node .claude/skills/verify/helpers/test-identity.mjs create --url http://127.0.0.1:3108`.
- No document is titled `Verify proof doc` for this identity (it's new, so this always holds).

- **List (empty state).** Go to `/documents`. `await page.goto('http://127.0.0.1:3108/documents')`. The page shows "尚無文件，建立第一份文件開始吧。" and the "新文件標題" input.
- **Create.** Fill the title and submit. `await page.getByLabel('新文件標題').fill('Verify proof doc')` then `await page.getByRole('button', { name: '建立文件' }).click()`. A link named `Verify proof doc` appears in the list within ~2s (`await page.getByRole('link', { name: /Verify proof doc/ }).waitFor()`).
- **Open.** Choose the new link. `await page.getByRole('link', { name: /Verify proof doc/ }).click()`. The URL becomes `/documents/<id>` and `.tl-canvas` becomes visible (`await page.locator('.tl-canvas').first().waitFor({ state: 'visible' })`) — this is the formal canvas, not the `/prototype` demo.
- **Rename.** Edit the header title input (it's the only text input with an aria-label of "文件標題" when the role is owner) and press Enter (clicking elsewhere also saves). `await page.getByLabel('文件標題').fill('Verify proof doc (renamed)')` then `await page.getByLabel('文件標題').press('Enter')`. There is no success message; wait for the `PATCH /api/documents/<id>` response.
- **Confirm persistence.** Reload and recheck the title. `await page.reload()`; the header still reads `Verify proof doc (renamed)`.
- **Proof.** `await page.screenshot({ path: '.claude/skills/verify/artifacts/auth-and-documents-canvas.png' })` after the rename confirms.

## Gotchas

- `readOnly`/viewer sessions never see the "文件標題" input — they get a plain `<h1>`. If the fill fails, confirm the identity actually owns the document (role must be `owner`, not `viewer`/`editor`) rather than assuming the selector is wrong.
- The canvas needs the sync worker healthy (`curl -sf http://127.0.0.1:8789/health`) before `.tl-canvas` ever appears; a stalled worker shows "正在連接同步服務…" indefinitely instead of erroring.
- Clean up with `test-identity.mjs cleanup <userId>` — it deletes all of that user's documents, so you don't need to delete `Verify proof doc` by hand first.
