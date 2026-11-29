import { randomBytes } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { defineConfig } from '@playwright/test'

const credentials = JSON.parse(
   readFileSync(process.env.S1_CREDENTIALS_FILE ?? '.local-supabase/credentials.json', 'utf8'),
)
process.env.SYNC_TEST_SECRET ??= randomBytes(32).toString('hex')

export default defineConfig({
   testDir: './tests/s1',
   workers: 1,
   retries: 0,
   reporter: 'list',
   use: { baseURL: 'http://127.0.0.1:3101', browserName: 'chromium', channel: 'chrome' },
   webServer: [
      {
         command: 'node scripts/sync-worker.mjs',
         url: 'http://127.0.0.1:8789/health',
         reuseExistingServer: false,
         timeout: 60_000,
         env: {
            SYNC_TEST_SECRET: process.env.SYNC_TEST_SECRET,
            SYNC_SERVICE_ROLE_KEY: credentials.serviceKey,
            NEXT_PUBLIC_SUPABASE_ANON_KEY: credentials.anonKey,
            APP_ORIGIN: 'http://127.0.0.1:3101',
         },
      },
      {
         command:
            'node node_modules/next/dist/bin/next dev --webpack --hostname 127.0.0.1 --port 3101',
         url: 'http://127.0.0.1:3101',
         reuseExistingServer: false,
         timeout: 120_000,
         env: {
            S1_ENABLED: '1',
            NEXT_PUBLIC_SUPABASE_URL: 'http://127.0.0.1:54321',
            NEXT_PUBLIC_SUPABASE_ANON_KEY: credentials.anonKey,
            NEXT_PUBLIC_SYNC_URL: 'http://127.0.0.1:8789',
         },
      },
   ],
})
