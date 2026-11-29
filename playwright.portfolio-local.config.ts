import { readFileSync } from 'node:fs'
import { defineConfig } from '@playwright/test'
import local from './playwright.s2.config'

process.env.S19_LOCAL = '1'
process.env.G0_ENABLED = '0'
const credentials = JSON.parse(
   readFileSync(process.env.S1_CREDENTIALS_FILE ?? '.local-supabase/credentials.json', 'utf8'),
)
if (!Array.isArray(local.webServer)) throw new Error('Expected the local app and Worker services')
export default defineConfig({
   ...local,
   testDir: './tests/portfolio',
   outputDir: './test-results/portfolio-local',
   timeout: 180_000,
   webServer: local.webServer.map((server) =>
      server.url === 'http://127.0.0.1:3102'
         ? { ...server, env: { ...server.env, SUPABASE_JWT_SECRET: credentials.jwtSecret } }
         : server,
   ),
   use: {
      ...local.use,
      viewport: { width: 1440, height: 1000 },
      trace: 'off',
      screenshot: 'off',
      video: 'off',
      actionTimeout: 15_000,
   },
})
