# S5 automatic snapshots and safe restore (#17, #18)

Local verification: 2026-11-26. Production smoke: 2026-11-28. Policy: [S5 version policy](../decisions/s5-version-policy-proposal.md).

## Behavior

The Durable Object schedules the first uncovered accepted revision 120 seconds after it arrives. Later edits do not move that deadline, and no revision means no snapshot. The schedule and retry state live in Durable Object SQLite and survive a runtime restart. Failed indexing remains visible as retrying and uses the accepted 10/30/60/120/300-second ladder, then retries every 300 seconds. A deterministic document/generation/revision ID prevents duplicate automatic snapshots.

Snapshots are signed by the Worker and indexed through the service-role RPC. The index stores the document schema, SDK version, generation, revision and snapshot. The only supported SDK version is tldraw/sync/tlschema 5.5.2. A legacy initial snapshot missing the registered architecture-node sequence at version zero is normalized to the current schema; other schema mismatches are rejected.

Cleanup runs daily and before version creation. It enforces 100 automatic snapshots and 30 days, 50 permanent milestones, and 50 pre-restore snapshots with seven-day automatic protection. An in-progress restore pins its source and pre-restore version. Automatic and pre-restore removals create 30-day tombstones; an authorized detail request returns `410 VERSION_GONE` while a tombstone is live.

Restore is owner-only at the Worker boundary. The Durable Object serializes restore operations, blocks writes while preparing the pre-restore snapshot, persists that snapshot before switching the canvas and generation, and records the result before updating the Postgres generation index. A failed pre-restore save leaves the current canvas writable and unchanged. A post-switch index failure keeps the new generation authoritative and is retried after restart with the same operation ID. Online clients load the new generation; offline edits remain local until the person downloads them or explicitly discards them and reloads.

## Local evidence

The regression first exposed an SQL name ambiguity in the tombstone lookup: a cleaned snapshot detail request returned `503 VERSION_INDEX_UNAVAILABLE` instead of `410 VERSION_GONE`. Migration `202611260001_fix_version_tombstone_lookup.sql` fixes the predicate, and the regression now observes the required 410 response.

The local migration runner applied the lifecycle and follow-up migrations successfully: `Local migrations applied or already current (17); existing rows retained.` The test-only alarm, failure, generation and age controls require the local secret and are absent from production bindings. They control scheduling and timestamps while snapshots, prune operations, tombstones and indexes still pass through the real Durable Object and local Supabase service.

```sh
node scripts/migrate-local-supabase.mjs
node node_modules/@playwright/test/cli.js test --config playwright.s2.config.ts tests/s2/restore.spec.ts
node node_modules/@playwright/test/cli.js test --config playwright.s2.config.ts tests/s2/versions.spec.ts
pnpm exec tsc --noEmit
pnpm exec biome lint 'app/documents/[id]/sync-canvas.tsx' 'app/documents/[id]/ui.tsx' app/web/whiteboard/workspace-ui.tsx sync/worker.ts tests/s2/restore.spec.ts tests/s2/versions.spec.ts scripts/sync-worker.mjs playwright.s2.config.ts --error-on-warnings
pnpm exec next build --webpack
git diff --check
```

Results: restore, authorization, collaboration, idempotency, retry/restart and retention suite **5 passed (1.0m)**; existing milestone preview/history browser contract **1 passed (27.6s)**; TypeScript, task-scoped Biome lint and Webpack production build passed. The tests cover no-change and duplicate automatic snapshots, retry status across restart, the 100/101 automatic limit, 30-day expiry and tombstone response, milestone 50/51, pre-restore 50/51 and the seven-day protection boundary, owner/editor/viewer/cross-document authorization, and the online/offline collaborator restore journey.

The automatic quota test uses the local generation control to create distinct generation-scoped snapshots from accepted canvas content, avoiding 101 increasingly large browser edits. The pre-restore test ages local metadata through the test-only endpoint and invokes the normal cleanup/index path. Neither test waits for a real retention period or mocks the saved snapshot result.

Whole-repository Biome lint still reports the pre-existing unreachable return in the user's local `app/documents/page.tsx` change; that file was not modified for S5.

## Production smoke

On 2026-11-28, the deployed Vercel Production app (`editor-gracecheng0329s-projects.vercel.app`) returned HTTP 200 and its configured Cloudflare Worker (`editor-canvas.yurisine7.workers.dev`) reported `ready` at `/health`. The Vercel deployment was `READY`.

Using an authenticated owner session, the smoke created a dedicated document, `S5 Remote Smoke 2026-11-28` (`faf1117d-3fe3-4e29-8c05-19142d424386`), and verified the owner canvas connected and reached `已確認持久化`. It then created the `S5 smoke baseline` milestone at revision 1, added a canvas node and waited for persistence, and observed the scheduled automatic snapshot at revision 2 in the remote version history.

Restoring the baseline created a remote `還原前快照` at revision 2. The pre-existing page with the unsent node switched to the generation-change protection screen and offered download or discard/reload, preserving its local pending content. A fresh page load connected to the authoritative canvas and showed confirmed persistence. The remote history retained the pre-restore snapshot, automatic snapshot and baseline milestone. The smoke document was left in the owner's workspace for inspection.

This production smoke verified the deployed owner workflow and stale-page protection. The direct stale-ticket rejection (`409`) remains covered by the local regression suite rather than a separate production API probe.

## Independent local demonstration

1. Open a document as owner and create a named milestone after the save status confirms persistence.
2. Open the document in separate editor and viewer contexts. Confirm neither role can call the restore endpoint; the editor also has no restore control.
3. Add and confirm an online edit, then take one editor offline and make an offline edit.
4. Restore the milestone as owner. Confirm the owner and online editor load the restored canvas, while the offline edit remains visible only on its original page with download and discard/reload controls.
5. Use the test alarm to force an automatic snapshot, restart the local Worker runtime, and confirm the version list and save status remain consistent.
