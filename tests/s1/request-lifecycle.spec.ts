import { expect, type Route, test } from '@playwright/test'
import { registeredUser } from './sharing-fixtures'

test('a malformed document list displays an error instead of rendering unvalidated data', async ({
   browser,
}) => {
   const owner = await registeredUser()
   const context = await browser.newContext()
   try {
      await context.addCookies(
         owner.browserCookies().map((cookie) => ({ ...cookie, url: 'http://127.0.0.1:3101' })),
      )
      const page = await context.newPage()
      await page.route('**/api/documents', (route) => route.fulfill({ json: { unexpected: [] } }))
      await page.goto('/documents')
      await expect(page.getByRole('main').getByRole('alert')).toContainText('無法載入文件')
      await expect(page.getByText('尚無文件')).toHaveCount(0)
   } finally {
      await context.close()
      await owner.cleanup()
   }
})

test('verified share metadata stays visible while the canvas bundle is loading', async ({
   page,
}) => {
   let isCanvasHeld = false
   await page.route(/\/_next\/.*sync-canvas/, () => {
      isCanvasHeld = true
   })
   await page.route('**/api/share/resolve', (route) =>
      route.fulfill({
         json: { id: 'shared-document', title: 'Verified architecture', role: 'viewer' },
      }),
   )
   await page.goto('/share#valid-share')
   await expect.poll(() => isCanvasHeld).toBe(true)
   await expect(page.getByRole('heading', { name: 'Verified architecture' })).toBeVisible()
   await expect(page.getByText('觀看者・唯讀', { exact: true })).toBeVisible()
   await expect(page.getByRole('status')).toHaveText('正在載入分享畫布…')
})

test('creating a document stays disabled while the server response is pending', async ({
   browser,
}) => {
   const owner = await registeredUser()
   const context = await browser.newContext()
   try {
      await context.addCookies(
         owner.browserCookies().map((cookie) => ({ ...cookie, url: 'http://127.0.0.1:3101' })),
      )
      const page = await context.newPage()
      let finishRequest: Route | undefined
      let count = 0
      await page.route('**/api/documents', async (route) => {
         if (route.request().method() === 'POST') {
            count++
            finishRequest = route
         } else await route.fulfill({ json: [] })
      })
      await page.goto('/documents')
      await page.getByLabel('新文件標題').fill('Pending document')
      await page.getByRole('button', { name: '建立文件', exact: true }).click()
      await expect(page.getByRole('button', { name: '建立文件', exact: true })).toBeDisabled()
      await page
         .locator('form.document-form')
         .evaluate((form) =>
            form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })),
         )
      expect(count).toBe(1)
      expect(finishRequest).toBeDefined()
      await finishRequest?.fulfill({
         status: 201,
         json: { id: 'created', title: 'Pending document' },
      })
      await expect(page.getByRole('button', { name: '建立文件', exact: true })).toBeEnabled()
   } finally {
      await context.close()
      await owner.cleanup()
   }
})

test('changing a share hash cancels the previous read and preserves the new rejection', async ({
   page,
}) => {
   let heldRead: Route | undefined
   await page.route('**/api/share/resolve', async (route) => {
      if (route.request().postDataJSON().token === 'old-share') heldRead = route
      else await route.fulfill({ status: 404, json: { error: 'NOT_FOUND' } })
   })
   await page.goto('/share#old-share')
   await expect.poll(() => Boolean(heldRead)).toBe(true)
   const request = heldRead?.request()
   const cancelled = page.waitForEvent('requestfailed', { predicate: (value) => value === request })
   await page.evaluate(() => {
      window.location.hash = 'revoked-share'
   })
   await cancelled
   await expect(page.getByRole('main').getByRole('alert')).toContainText('分享連結無效或已撤銷')
   await heldRead?.fulfill({ json: { id: 'old-document', title: 'Old document', role: 'viewer' } })
   await expect(page.getByRole('main').getByRole('alert')).toContainText('分享連結無效或已撤銷')
   await expect(page.locator('.formal-workspace')).toHaveCount(0)
})
