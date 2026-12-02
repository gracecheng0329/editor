---
name: verify
description: Drive the real Archly web app (Next.js + tldraw canvas, Supabase auth/data, a local Cloudflare-Worker-style sync backend) on a disposable local stack. Use when asked to verify, prove, demo, or screenshot a change to documents, the formal canvas, sharing, comments, or the AI assistant in the actual running app, not just via unit/type checks.
---

# Verify Archly

Archly's primary user-facing surface is the Next.js web app: the document list (`/documents`), the formal collaborative canvas (`/documents/[id]`), the read-only share viewer (`/share#<token>`), and the AI assistant overlay on the canvas. (`/prototype` and `/g0` are deliberately isolated local-only/dev-only surfaces — see `GLOSSARY.md` and `CONTEXT.md` — and are out of scope here.)

Driving this for real requires a logged-in Supabase identity and a running canvas-sync backend, so this skill launches a disposable full stack on dedicated ports, separate from both the maintainer's long-running `pnpm dev` and the project's own Playwright suites (which use ports 3100-3103 / 8787-8791 — see `playwright.*.config.ts`). **Do not reuse this skill's ports for anything else, and do not run it at the same time as the S1/S2/S4 Playwright suites** (see Gotchas).

## Launch

Prerequisites (one-time per machine, see `README.md`): Apple Silicon + macOS 26+, Apple's `container` tool installed, local Supabase up and migrated:

```sh
node scripts/local-supabase.mjs status   # if not "running"/"healthy":
node scripts/local-supabase.mjs up
pnpm db:migrate:local
```

Leave local Supabase running across verification runs — it's a shared local service other things may depend on; this skill never stops it.

Then start two disposable processes. Keep their PIDs; cleanup kills only these.

```sh
# 1. Local sync worker (Miniflare-hosted Durable Object), fixed ports 8789 (app)/8790 (test control) — hardcoded in scripts/sync-worker.mjs, not configurable.
ANON=$(python3 -c "import json;print(json.load(open('.local-supabase/credentials.json'))['anonKey'])")
SERVICE=$(python3 -c "import json;print(json.load(open('.local-supabase/credentials.json'))['serviceKey'])")
SECRET=$(node -e "console.log(require('crypto').randomBytes(32).toString('hex'))")
SYNC_TEST_SECRET="$SECRET" SYNC_SERVICE_ROLE_KEY="$SERVICE" NEXT_PUBLIC_SUPABASE_ANON_KEY="$ANON" \
  APP_ORIGIN="http://127.0.0.1:3108" node scripts/sync-worker.mjs &
# ready when: curl -sf http://127.0.0.1:8789/health

# 2. Next.js dev server on a dedicated verify port (3108 — free; not used by any playwright.*.config.ts)
S1_ENABLED=1 NEXT_PUBLIC_SUPABASE_URL="http://127.0.0.1:54321" NEXT_PUBLIC_SUPABASE_ANON_KEY="$ANON" \
  NEXT_PUBLIC_SYNC_URL="http://127.0.0.1:8789" \
  node node_modules/next/dist/bin/next dev --webpack --hostname 127.0.0.1 --port 3108 &
# ready when: curl -sf http://127.0.0.1:3108 returns 200
```

`S1_ENABLED=1` only routes the build to the `.next-s1` dist dir (see `next.config.ts`) so it doesn't collide with the maintainer's default `.next`. The AI assistant's chat/generate calls will 429/fail gracefully if `CF_AI_ACCOUNT_ID`/`CF_AI_API_TOKEN` aren't set in `.env.local` — the rest of the app is unaffected; note this in any AI-assistant proof.

## Doctor

Read-only, run first whenever something looks off:

```sh
node scripts/local-supabase.mjs status | grep -E 'Auth: healthy|REST: healthy'
curl -sf http://127.0.0.1:8789/health && echo sync-ok
curl -sf -o /dev/null -w '%{http_code}\n' http://127.0.0.1:3108   # expect 200
test -f .local-supabase/credentials.json && echo credentials-ok
command -v container >/dev/null && echo container-ok             # required for local-supabase + identity fixtures
```

## Drive

There is no real GitHub OAuth in this stack — authenticate with a disposable local identity (same technique `tests/s1/sharing-fixtures.ts` uses), then drive the browser with Playwright against real ARIA labels/roles. Never touch a real account or a document you didn't create.

**Create an identity** (prints JSON with session cookies for the verify origin, and the exact cleanup command):

```sh
node .claude/skills/verify/helpers/test-identity.mjs create --url http://127.0.0.1:3108
```

**Drive the browser** — write a short throw-away script under the repo root (not `/tmp`; Playwright/Node module resolution needs `node_modules` nearby) using `@playwright/test`'s `chromium` export, inject the identity's cookies via `context.addCookies(...)`, then use `page.getByRole`/`page.getByLabel` with the exact Traditional-Chinese labels from the feature files in `features/`. Example shape:

```js
import { chromium } from '@playwright/test'
const browser = await chromium.launch({ channel: 'chrome' })
const context = await browser.newContext({ viewport: { width: 1280, height: 900 } })
await context.addCookies(identity.cookies)
const page = await context.newPage()
await page.goto('http://127.0.0.1:3108/documents')
// ... getByLabel / getByRole actions from the matching features/*.md file
```

Delete the throw-away script when done; it is scaffolding, not a deliverable.

## Evidence

Screenshots and any other captured artifacts go in `.claude/skills/verify/artifacts/<feature>-<name>.png` (create the directory if missing). Name files after the feature and step, e.g. `auth-and-documents-canvas.png`. For mutations (document created, title renamed, share link rotated), also confirm the resulting state from a second read — reload the list, or query Supabase directly with the service-role client — not just the screen right after the action.

## Cleanup

```sh
kill <next-pid> <sync-worker-pid>     # only the two PIDs this run started — never pkill by name
node .claude/skills/verify/helpers/test-identity.mjs cleanup <userId>   # from the create output
```

Never stop local Supabase. Never delete `.claude/skills/verify/artifacts/` — that's the proof, not scratch state.

## Helpers

- `helpers/test-identity.mjs create [--url <origin>] [--no-github]` — creates a real Supabase Auth user (optionally with a seeded `github` identity row, matching how real users look), signs in, prints `{id, email, cookies, cleanup}` as JSON on stdout.
- `helpers/test-identity.mjs cleanup <userId>` — deletes the user's documents and the user itself.

## Gotchas

- `scripts/sync-worker.mjs` hardcodes ports 8789/8790 — it cannot run twice concurrently. Running this skill at the same time as the `playwright.s1/s2/s4*.config.ts` suites (which also start `sync-worker.mjs`) will fail with `EADDRINUSE`. `playwright.g0.config.ts` uses different ports (8787/8788) and doesn't conflict.
- The GitHub-identity row seeded by `test-identity.mjs create` makes the account look GitHub-authenticated in the UI; it does not exercise the real OAuth redirect flow (see `docs/verification/s1-oauth-deployment.md` for that).
- `/prototype` stores everything in `localStorage` and is never backed by Supabase/the sync worker — don't use it to verify any backend-dependent behavior.
- A share link's full token is only ever returned once, at creation (see `GLOSSARY.md`'s Share Link entry) — capture it from the API response immediately when verifying the sharing feature, not by re-reading the document later.

## Feature map

See `features/README.md` for the maintained list of user-facing features and how to drive each one. Keep it current with `/maintain-verification-skill`.
