# Archly verification map

This directory is the maintained source for verifying the user-facing behavior of Archly's formal product surface (`/documents`, `/documents/[id]`, `/share`). Read `../SKILL.md` for how to launch the stack and drive the browser, then use the matching feature file below as the recipe.

## Baseline preconditions

- Local Supabase is up and migrated (`node scripts/local-supabase.mjs status`, `pnpm db:migrate:local`).
- The disposable sync worker and Next.js dev server from `../SKILL.md`'s Launch section are running on `127.0.0.1:8789` and `127.0.0.1:3108`.
- A fresh identity exists from `node .claude/skills/verify/helpers/test-identity.mjs create`.
- Run the Doctor checks in `../SKILL.md` first whenever something looks off.
- Never drive an instance this run didn't start, and never use a real account.

## Driving conventions

- Prefer `page.getByRole`/`page.getByLabel` with the exact Traditional-Chinese accessible names below over CSS selectors or coordinates.
- Every recipe assumes the owner identity unless it says otherwise (sharing and comments need a second, viewer identity).
- Restore nothing automatically — delete anything a recipe creates via the doc's own UI or `test-identity.mjs cleanup`, and keep proof artifacts.

## Proof and skip reporting

- Capture the user action and the resulting state, not only the final screen.
- For mutations (document created/renamed, share link rotated, comment posted), confirm from a second read — reload the page or list, don't trust the toast/status alone.
- Record which feature and entry point an artifact proves.
- Report an unreachable path with the attempted step and the unmet precondition; never report a skipped entry point as verified through a different path.

## Features

- [Auth & documents](./auth-and-documents.md) — disposable login, create/list/open/rename a private document.
- [Formal canvas](./formal-canvas.md) — nodes, connections, freehand strokes, undo/redo, save confirmation.
- [Sharing & viewer](./sharing-and-viewer.md) — share-link lifecycle, editor invites, the anonymous read-only viewer.
- [Comments](./comments.md) — anchored threads on objects or a fixed canvas position, mentions, resolve/reopen.
- [AI assistant](./ai-assistant.md) — the canvas-overlay chat that can insert generated diagrams/text.

Not yet mapped: version history / restore (`docs/ADR/0004-generation-based-version-restore.md`), offline reconnect (S3). Add a file here the next time either is verified.
