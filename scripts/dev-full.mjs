#!/usr/bin/env node
import { randomBytes } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { spawn } from 'node:child_process'

const credentialsPath = process.env.S1_CREDENTIALS_FILE ?? '.local-supabase/credentials.json'
const credentials = JSON.parse(readFileSync(credentialsPath, 'utf8'))
const secret = randomBytes(32).toString('hex')
const appOrigin = process.env.APP_ORIGIN ?? 'http://127.0.0.1:3000'

const syncWorker = spawn('node', ['scripts/sync-worker.mjs'], {
   stdio: 'inherit',
   env: {
      ...process.env,
      SYNC_TEST_SECRET: secret,
      SYNC_SERVICE_ROLE_KEY: credentials.serviceKey,
      NEXT_PUBLIC_SUPABASE_ANON_KEY: credentials.anonKey,
      APP_ORIGIN: appOrigin,
   },
})

let next = null
let shuttingDown = false
const shutdown = (code) => {
   if (shuttingDown) return
   shuttingDown = true
   next?.kill('SIGTERM')
   syncWorker.kill('SIGTERM')
   process.exitCode = code ?? 0
}
process.on('SIGINT', () => shutdown(0))
process.on('SIGTERM', () => shutdown(0))
syncWorker.on('exit', (code) => {
   if (!next) shutdown(code ?? 1)
})

const waitForHealth = async (url, timeoutMs) => {
   const deadline = Date.now() + timeoutMs
   while (Date.now() < deadline) {
      try {
         const response = await fetch(url)
         if (response.ok) return
      } catch {}
      await new Promise((resolve) => setTimeout(resolve, 500))
   }
   throw new Error(`Timed out waiting for ${url}`)
}

try {
   await waitForHealth('http://127.0.0.1:8789/health', 30_000)
} catch (error) {
   console.error(error instanceof Error ? error.message : String(error))
   shutdown(1)
   process.exit(process.exitCode ?? 1)
}

next = spawn('node', ['node_modules/next/dist/bin/next', 'dev', '--hostname', '127.0.0.1'], {
   stdio: 'inherit',
   env: process.env,
})
next.on('exit', (code) => shutdown(code ?? 0))
