import { defineConfig } from '@playwright/test'
import { remoteTarget } from './scripts/portfolio-acceptance.mjs'

// Remote execution never imports local credentials or starts a substitute frontend.
if (process.env.S19_LOCAL === '1')
   throw new Error('Use the separate local config for local services')
const target = remoteTarget()

export default defineConfig({
   testDir: './tests/portfolio',
   outputDir: './test-results/portfolio-remote',
   workers: 1,
   retries: 0,
   timeout: 180_000,
   reporter: 'list',
   expect: { timeout: 15_000 },
   use: {
      baseURL: target.appOrigin,
      browserName: 'chromium',
      channel: 'chrome',
      viewport: { width: 1440, height: 1000 },
      trace: 'off',
      screenshot: 'off',
      video: 'off',
      actionTimeout: 15_000,
   },
})
