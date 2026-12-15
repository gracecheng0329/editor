#!/usr/bin/env node
import { chromium } from '@playwright/test'
import { readFileSync } from 'node:fs'

const identityPath = process.argv[2] ?? '/tmp/session-identity.json'
const title = process.argv[3] ?? 'Local AI test'
const identity = JSON.parse(readFileSync(identityPath, 'utf8'))
const origin = identity.cookies[0]?.url ?? 'http://127.0.0.1:3108'

const browser = await chromium.launch({ channel: 'chrome', headless: false })
const context = await browser.newContext({ viewport: { width: 1280, height: 900 } })
await context.addCookies(identity.cookies)
const page = await context.newPage()

await page.goto(`${origin}/documents`)
await page.getByLabel('新文件標題').fill(title)
await page.getByRole('button', { name: '建立文件' }).click()
const link = page.getByRole('link', { name: new RegExp(title) })
await link.waitFor({ state: 'visible', timeout: 15000 })
await link.click()
await page.waitForURL(/\/documents\//)
await page.locator('.tl-canvas').first().waitFor({ state: 'visible', timeout: 20000 })

console.log('READY — browser window is open, left running for manual testing.')
console.log('Identity:', identity.id)
console.log('Cleanup when done:', identity.cleanup)

// Keep the process (and therefore the browser) alive until killed.
await new Promise(() => {})
