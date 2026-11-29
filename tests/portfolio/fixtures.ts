import { execFileSync } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'
import { cpus, totalmem } from 'node:os'
import { type BrowserContext, test as base, expect, type Page } from '@playwright/test'
import {
   canonicalCanvas,
   remoteAuthCookies,
   remoteTarget,
} from '../../scripts/portfolio-acceptance.mjs'

export const isLocal = process.env.S19_LOCAL === '1'
export const target = isLocal
   ? {
        mode: 'local-services',
        frontendMode: process.env.S2_PRODUCTION === '1' ? 'production-build' : 'development',
        appOrigin: 'http://127.0.0.1:3102',
        workerOrigin: 'http://127.0.0.1:8789',
        appCommit: execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim(),
        workerVersion: 'local-workerd',
        regions: 'local workerd/SQLite and Supabase containers',
        network: 'loopback; no throttling; no WAN',
     }
   : remoteTarget()

type Participants = { contexts: BrowserContext[]; pages: Page[]; errors: string[] }
export const test = base.extend<{ participants: Participants; sessionCount: number }>({
   sessionCount: [3, { option: true }],
   participants: async ({ browser, sessionCount }, use) => {
      const contexts: BrowserContext[] = []
      const cleanups: (() => Promise<void>)[] = []
      const errors: string[] = []
      try {
         const localUsers = isLocal
            ? await Promise.all(
                 Array.from({ length: 2 }, async (_, index) => {
                    const { registeredUser } = await import('../s1/sharing-fixtures')
                    const user = await registeredUser(true, `Portfolio ${index}`)
                    cleanups.push(user.cleanup)
                    return user
                 }),
              )
            : []
         for (let index = 0; index < sessionCount; index++) {
            const context = await browser.newContext({
               baseURL: target.appOrigin,
               viewport: { width: 1440, height: 1000 },
            })
            contexts.push(context)
            if (isLocal) {
               await context.addCookies(
                  localUsers[index % 2]
                     .browserCookies()
                     .map((cookie) => ({ ...cookie, url: target.appOrigin })),
               )
            } else {
               // Only this project's Auth cookies are transferred from the in-app login helper.
               const state = JSON.parse(
                  readFileSync(`.s2-remote/${index % 2 === 0 ? 'owner' : 'editor'}.json`, 'utf8'),
               )
               await context.addCookies(remoteAuthCookies(state, target))
            }
         }
         const pages = await Promise.all(contexts.map((context) => context.newPage()))
         for (const page of pages) page.on('pageerror', (error) => errors.push(error.message))
         // Read stable invitation IDs from the product; never trust stored identity metadata.
         const ids = await Promise.all(
            pages.slice(0, 2).map(async (page) => {
               await page.goto('/documents')
               await expect(page.locator('.invitation-id')).toBeVisible()
               return page.locator('.invitation-id').textContent()
            }),
         )
         expect(ids[0]).not.toBe(ids[1])
         await use({ contexts, pages, errors })
      } finally {
         await Promise.all(contexts.map((context) => context.close()))
         await Promise.all(cleanups.map((cleanup) => cleanup()))
      }
   },
})

export const saved = (page: Page) => expect(page.getByLabel('保存狀態')).toHaveText('已確認持久化')
export const openTools = async (page: Page) => {
   if (!(await page.getByLabel('節點工具', { exact: true }).isVisible()))
      await page.getByRole('button', { name: '物件與連線', exact: true }).click()
}
export const addNode = async (page: Page, name: string) => {
   await openTools(page)
   await page.getByLabel('新增節點名稱').fill(name)
   await page.getByRole('button', { name: '新增節點', exact: true }).click()
}
export const canvasState = async (page: Page) =>
   canonicalCanvas(
      await Promise.all(
         ['畫布節點', '畫布連線', '畫布筆畫'].map((label) =>
            page.getByLabel(label).getByRole('listitem').allTextContents(),
         ),
      ),
   )
export const createSharedDocument = async (pages: Page[]) => {
   const [owner, editor] = pages
   await editor.goto('/documents')
   const editorId = await editor.locator('.invitation-id').textContent()
   if (!editorId) throw new Error('Editor invitation ID is unavailable')
   await owner.goto('/documents')
   const title = `Portfolio acceptance ${crypto.randomUUID()}`
   await owner.getByLabel('新文件標題').fill(title)
   await owner.getByRole('button', { name: '建立文件', exact: true }).click()
   await owner.getByRole('link').filter({ hasText: title }).click({ timeout: 15_000 })
   await owner.getByRole('button', { name: '分享', exact: true }).click()
   await owner.getByLabel('編輯者的協作邀請 ID').fill(editorId)
   await owner.getByRole('button', { name: '授予編輯資格', exact: true }).click()
   await expect(owner.getByLabel('文件存取設定')).toContainText(editorId)
   await owner.getByRole('button', { name: '啟用觀看連結', exact: true }).click()
   const shareLink = await owner.getByLabel('觀看連結', { exact: true }).inputValue()
   await owner.keyboard.press('Escape')
   const path = new URL(owner.url()).pathname
   await Promise.all(pages.slice(1).map((page) => page.goto(path)))
   await Promise.all(pages.map(openTools))
   await Promise.all(pages.map(saved))
   return { path, shareLink }
}
export const evidence = (path: string, browserVersion: string, result: object) => {
   writeFileSync(
      path,
      JSON.stringify(
         {
            date: new Date().toISOString(),
            ...target,
            browser: browserVersion,
            node: process.version,
            cpu: cpus()[0].model,
            cores: cpus().length,
            memoryGiB: totalmem() / 1024 ** 3,
            packages: Object.fromEntries(
               ['next', 'react', 'tldraw', '@tldraw/sync', '@supabase/supabase-js'].map((name) => [
                  name,
                  JSON.parse(readFileSync(`node_modules/${name}/package.json`, 'utf8')).version,
               ]),
            ),
            ...result,
         },
         null,
         2,
      ),
      { mode: 0o600 },
   )
}
