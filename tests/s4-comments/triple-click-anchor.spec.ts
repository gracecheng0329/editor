import { expect, test } from '@playwright/test'
import { registeredUser } from '../s1/sharing-fixtures'

test('triple-click on blank canvas opens a comment anchored at the exact click point', async ({
   browser,
   request,
}) => {
   const owner = await registeredUser(true, 'Triple click owner')
   const origin = 'http://127.0.0.1:3103'
   const context = await browser.newContext()
   try {
      await context.addCookies(owner.browserCookies().map((cookie) => ({ ...cookie, url: origin })))
      const created = await context.request.post('/api/documents', {
         headers: { Origin: origin },
         data: { title: 'Triple click target' },
      })
      expect(created.status()).toBe(201)
      const document = await created.json()

      const page = await context.newPage()
      await page.goto(`/documents/${document.id}`)
      await expect(page.getByLabel('文件畫布')).toBeVisible()

      const canvas = page.locator('.tl-canvas').first()
      await expect(canvas).toBeVisible()
      const bounds = await canvas.boundingBox()
      if (!bounds) throw new Error('Canvas drawing surface is not visible')
      // Pick a point well off the viewport center, clear of the component library
      // (docked top-left), the canvas toolbar (docked bottom-center), and the
      // document header, so a center-anchored fallback (the regression this test
      // guards against) would land somewhere clearly different.
      const clickX = bounds.x + bounds.width - 120
      const clickY = bounds.y + 200
      const centerX = bounds.x + bounds.width / 2
      const centerY = bounds.y + bounds.height / 2
      expect(Math.hypot(clickX - centerX, clickY - centerY)).toBeGreaterThan(150)

      // The triple-click detector is only armed once `data?.canWrite` has loaded
      // (async over the comment stream). Open the panel once first so the test
      // doesn't race that load, then close it before triple-clicking the canvas.
      await page.getByRole('button', { name: '留言討論' }).click()
      await expect(page.getByText('即時更新已連線')).toBeVisible()
      await page.getByRole('button', { name: '關閉留言面板', exact: true }).click()
      await expect(page.getByRole('complementary', { name: '留言面板' })).toHaveCount(0)

      await page.mouse.move(clickX, clickY)
      await page.mouse.down()
      await page.mouse.up()
      await page.waitForTimeout(40)
      await page.mouse.down()
      await page.mouse.up()
      await page.waitForTimeout(40)
      await page.mouse.down()
      await page.mouse.up()

      await expect(page.getByRole('complementary', { name: '留言面板' })).toBeVisible()
      await expect(page.getByText('在點擊位置新增討論')).toBeVisible()
      await expect(page.getByLabel('討論位置')).toHaveValue('world')

      const body = `Triple-click anchor ${crypto.randomUUID()}`
      await page.getByLabel('留言內容').fill(body)
      const posted = page.waitForResponse(
         (response) =>
            new URL(response.url()).pathname === `/api/documents/${document.id}/comments` &&
            response.request().method() === 'POST',
      )
      await page.getByRole('button', { name: '送出留言' }).click()
      const postedResponse = await posted
      expect(postedResponse.status(), await postedResponse.text()).toBe(201)
      await expect(page.getByText(body)).toBeVisible()

      const stored = await request.get(`/api/documents/${document.id}/comments`, {
         headers: owner.headers,
      })
      expect(stored.status()).toBe(200)
      const thread = (await stored.json()).threads[0]
      expect(thread.anchor.type).toBe('world')
      expect(Number.isFinite(thread.anchor.x)).toBe(true)
      expect(Number.isFinite(thread.anchor.y)).toBe(true)

      // Reload so the pin's screen position comes from the persisted world anchor
      // (via editor.pageToScreen), not from the just-submitted pendingClickPoint state.
      await page.reload()
      await expect(page.getByLabel('文件畫布')).toBeVisible()
      await page.getByRole('button', { name: '留言討論' }).click()
      const pin = page.locator('.comment-pin').first()
      await expect(pin).toBeVisible()
      const pinBox = await pin.boundingBox()
      if (!pinBox) throw new Error('Comment pin is not visible after reload')
      const pinCenterX = pinBox.x + pinBox.width / 2
      const pinCenterY = pinBox.y + pinBox.height / 2

      expect(Math.hypot(pinCenterX - clickX, pinCenterY - clickY)).toBeLessThan(40)
      expect(Math.hypot(pinCenterX - centerX, pinCenterY - centerY)).toBeGreaterThan(100)
   } finally {
      await context.close()
      await owner.cleanup()
   }
})
