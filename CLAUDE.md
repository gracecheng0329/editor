## Project

Archly ("多人協作架構白板") is a collaborative system-architecture whiteboard: Next.js App Router + tldraw canvas, with Cloudflare Durable Objects as the canvas sync authority and Supabase (Auth/Postgres/Realtime) as the product-data authority. Full product context lives in `README.md` (setup, env vars, test suites) and `CONTEXT.md` (goals, scope, delivery slices S1–S5). Domain vocabulary is defined in `GLOSSARY.md` — use its terms (Document/Canvas/Object/Node/Connection/Owner/Editor/Viewer/Share Link/Thread/Version Snapshot/Milestone/Canvas Generation/Pending Changes) verbatim in code, tests, and discussion; don't drift to synonyms the glossary avoids.

**Read before editing**: `AGENTS.md`, `GLOSSARY.md`, and any ADR under `docs/ADR/` touching the area you're changing. Architecture decisions are accepted-but-not-necessarily-implemented — `accepted` means the choice is locked, not that it's verified in code.

## Commands

```sh
pnpm install --frozen-lockfile   # install (pnpm 12.18.0 pinned in package.json)
pnpm dev --hostname 127.0.0.1    # dev server; /prototype works with no Supabase setup
pnpm lint                        # biome lint . --error-on-warnings
pnpm exec tsc --noEmit           # app type-check
pnpm exec tsc -p g0/tsconfig.json # G0 worker type-check (separate project)
pnpm exec next build --webpack   # production build (Turbopack has known build issues; use --webpack)
```

Local Supabase (required for login/document features; not required for `/prototype`):

```sh
node scripts/local-supabase.mjs up      # start local Supabase (Apple container, Apple silicon + macOS 26+ only)
pnpm db:migrate:local                   # apply supabase/migrations/* to local editor-supabase-db
node scripts/local-supabase.mjs status
node scripts/local-supabase.mjs stop    # keeps volumes/keys
```

Test suites (each is an isolated Playwright config; most need Chrome and a dedicated port — check the config before running):

```sh
pnpm exec playwright test --config playwright.s1.config.ts         # documents & access (needs local Supabase, port 3101)
pnpm exec playwright test --config playwright.s1-auth.config.ts    # auth UI only, one spec file, no sync worker (port 3102)
pnpm exec playwright test --config playwright.g0.config.ts         # canvas sync tech validation (no Supabase; ports 3100/8787/8788)
pnpm exec playwright test --config playwright.s2.config.ts         # realtime collaboration
pnpm exec playwright test --config playwright.s3.config.ts         # offline/freehand (shares s2's webServer, port 3102)
pnpm exec playwright test --config playwright.s2-remote.config.ts
pnpm exec playwright test --config playwright.s4.config.ts         # realtime harness only, no Next.js (port 8791)
pnpm exec playwright test --config playwright.s4-comments.config.ts
pnpm exec playwright test --config playwright.portfolio.config.ts  # full deployed-acceptance journeys
pnpm exec playwright test --config playwright.portfolio-local.config.ts
```

Run a single test file: add `tests/s1/document-title.spec.ts` (etc.) after the config flags above.

Script/tool-level tests (Node test runner, not Playwright):

```sh
node --test scripts/test-local-github-oauth.mjs scripts/test-s1-preflight.mjs
node --test scripts/test-coding-style.mjs            # validates README/docs code samples
node scripts/verify-local-supabase.mjs [--restart]    # needs local Supabase running
node scripts/s1-preflight.mjs http://127.0.0.1:3000 http://127.0.0.1:54321
python3 -m unittest discover -s scripts -p 'test_auto_pr.py'
```

G0 and S1 Next.js builds are isolated via env-gated `distDir` (`.next-g0`, `.next-s1`, `.next-s2-remote`) — see `next.config.ts`. Run type-check and browser tests sequentially, not in parallel, to avoid Next.js type-generation races.

## Architecture

### Authority split (ADR-0002)

- **Cloudflare Durable Object (SQLite-backed)** is the authoritative source for a document's current canvas content, revision, and active generation. `sync/worker.ts` is the production sync worker (`@tldraw/sync`); `g0/worker.ts` is the separate G0 technical-validation worker with its own `tsconfig.json`, excluded from the main `tsconfig.json`.
- **Postgres (Supabase)** is authoritative for document ownership, membership, share settings, comments, and version metadata. Realtime is a notification channel only, not a data store — missed notifications must be recoverable by re-reading Postgres.
- Canvas generation (ADR-0004) tracks restore boundaries: pending edits from a stale generation must be rejected, not replayed.

### Access control (ADR-0003)

Roles: **owner** (manages sharing/editors/restore) > **editor** (edits canvas, invited by owner, via their own user ID — see `docs/verification/id-invitations.md`) > **viewer** (read-only via a revocable/rotatable share token; can comment only when logged in). Share tokens never grant edit rights. Every protected Route Handler and long-lived connection (sync session, comment subscription) must independently verify identity + authorization server-side — client-side read-only rendering is not enforcement. Revocation must take effect for new requests immediately; existing connections may keep stale access for up to 60s.

### Directory map

```
app/                      Next.js routes (App Router)
  page.tsx                Marketing/login entry
  documents/              "My documents" list + document workspace
  documents/[id]/         Formal collaborative canvas: canvas.tsx, sync-canvas.tsx,
                           ai-chat.tsx/ai-canvas.ts (AI assistant), comments.tsx,
                           comment-stream.ts, access.tsx (sharing/editors), object-tools.tsx
  share/                  Anonymous/token-based read-only viewer (reader.tsx)
  prototype/              Local-only whiteboard demo; localStorage persistence,
                           NOT connected to Supabase/Durable Objects — keep its data
                           and the formal product's data strictly isolated
  g0/                     Dev-only canvas-sync technical validation (gated by G0_ENABLED=1)
  api/documents/          Route Handlers: CRUD, share, editors, comments, sync-session, ai/
  api/share/resolve/      Share-token resolution
  auth/                   GitHub OAuth login/callback/logout
lib/                      Shared server logic: documents.ts (identity/auth helpers),
                           sharing.ts, document-comments.ts, document-data.ts,
                           supabase/server.ts (SSR client), ai/ (provider.ts, contracts.ts)
sync/                     Production Cloudflare Worker (Durable Object, @tldraw/sync)
g0/                       Standalone G0 validation worker (own tsconfig, excluded from root)
supabase/migrations/      Postgres schema: documents, sharing, editors, comments, versions, ai_chat
scripts/                  Local service orchestration, migrations, OAuth preflight, acceptance tools
tests/s1/, s2/, s3/, s4*/, g0/, portfolio/, s2-remote/   Per-slice Playwright suites
docs/                     Specs, ADRs, verification/acceptance records, conventions
```

### Delivery slices (see CONTEXT.md)

Work is tracked against sequential slices: G0 (sync tech validation) → S1 (auth/documents/sharing) → S2 (live canvas collab) → S3 (offline/freehand) → S4 (comments) → S5 (version history/restore). Check `CONTEXT.md`'s status table and `docs/verification/*.md` before assuming a capability is production-verified — local test passes and `accepted` ADRs do not by themselves mean a feature is fully verified end-to-end (e.g. second-real-account invite/remote-deployment smoke is explicitly called out as outstanding).

### AI assistant feature (in progress on this branch)

`lib/ai/provider.ts` + `lib/ai/contracts.ts` wrap Cloudflare Workers AI (OpenAI-compatible) for a per-document chat/generate assistant (`app/api/documents/[id]/ai/chat`, `.../ai/generate`; UI in `app/documents/[id]/ai-chat.tsx` + `ai-canvas.ts`). Requires server-only `CF_AI_ACCOUNT_ID`/`CF_AI_API_TOKEN` (never `NEXT_PUBLIC_`); absent credentials disable AI generation without affecting other features. Server applies a per-user daily Workers AI neuron budget as app-level throttling, not a Cloudflare billing guarantee.

## Conventions

Full rules: `docs/frontend-guidelines.md` (delivery/review requirements, "must" vs "should") and `docs/next-coding-style.md` (syntax/formatting examples). Key points not obvious from skimming the code:

- **Formatting is Biome-owned** (`biome.json`): single quotes, no semicolons (ASI), 3-space indent, 100-col width, trailing commas. Don't hand-format — let Biome decide.
- **Naming**: kebab-case filenames (Next.js special files keep their framework names), PascalCase components/types, camelCase functions/vars, `use`-prefixed hooks, `on`-prefixed event props, `handle`-prefixed local handlers, boolean names read as conditions (`isSaving`, `canEdit`).
- **Named exports** by default; default export only where Next.js requires it (page/layout/loading/error), defined as a named const first then `export default Name` at file end.
- Server Components by default; `'use client'` only on subtrees that need interactivity/browser APIs. Secrets and private env vars stay server-side only.
- Route Handlers: named exports per HTTP method (`export const GET = ...`), order is input validation → identity/authorization → service call → response; only wrap in `try/catch` what needs error translation, let `redirect()`/`notFound()` propagate.
- Treat all external/HTTP/storage input as `unknown` and validate at the boundary; don't conflate TypeScript types with runtime validation.
- Before using/modifying a Next.js API, check the installed version's docs in `node_modules/next/dist/docs/` — this version has breaking changes from training-data Next.js assumptions (see the auto-regenerated block in `AGENTS.md`).
- Every change needs corresponding test coverage (unit for pure logic, integration for data/authz, Playwright for cross-page/keyboard/multi-user); bug fixes need a reproducing regression case.

## PR workflow

Before creating a PR or pushing to a branch with an open PR, run the Standards + Spec review per `.agents/skills/code-review/SKILL.md` against the target branch's pinned merge-base (parallel, independent passes — Standards vs. repo conventions, Spec vs. the linked issue). Record reviewed base/head and findings in the PR's Evidence section (`docs/auto-pr.md`, `.agents/skills/pr/SKILL.md`). GitHub Actions (`auto_pr.yml`) only auto-creates/syncs the PR shell (title from issue, Summary/Evidence/Merge Danger skeleton) from the branch's resolved issue number — it does not run or substitute for the local review, tests, lint, or build.

Issues/specs live in GitHub Issues (see `docs/agents/issue-tracker.md` for `gh` conventions and the five-label triage vocabulary in `docs/agents/triage-labels.md`).
