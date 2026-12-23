import { expect, test } from '@playwright/test'
import { registeredUser } from '../s1/sharing-fixtures'

// Regression for: triple-click sets `pendingClickPoint`, the panel is closed via the
// main toggle button (not the X button) rather than submitted, and later reopened via
// the same toggle to post an ordinary comment with no further triple-click. The
// composer must fall back to the current viewport center, not silently anchor at the
// stale triple-click point from the earlier, abandoned session.
test('closing the panel via the toggle button clears a stale triple-click anchor', async ({
   browser,
   request,
}) => {
   const owner = await registeredUser(true, 'Stale anchor owner')
   const origin = 'http://127.0.0.1:3103'
   const context = await browser.newContext()
   try {
      await context.addCookies(owner.browserCookies().map((cookie) => ({ ...cookie, url: origin })))
      const created = await context.request.post('/api/documents', {
         headers: { Origin: origin },
         data: { title: 'Stale anchor target' },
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
      const clickX = bounds.x + bounds.width - 120
      const clickY = bounds.y + 200
      const centerX = bounds.x + bounds.width / 2
      const centerY = bounds.y + bounds.height / 2
      expect(Math.hypot(clickX - centerX, clickY - centerY)).toBeGreaterThan(150)

      const toggleButton = page.getByRole('button', { name: '留言討論' })
      const closeButton = page.getByRole('button', { name: '關閉留言面板', exact: true })
      const panel = page.getByRole('complementary', { name: '留言面板' })

      // Prime `data?.canWrite` (the triple-click detector is gated on it loading
      // asynchronously), then close via the X button so the canvas starts clean.
      await toggleButton.click()
      await expect(page.getByText('即時更新已連線')).toBeVisible()
      await closeButton.click()
      await expect(panel).toHaveCount(0)

      // Triple-click sets pendingClickPoint and auto-opens the panel.
      await page.mouse.move(clickX, clickY)
      await page.mouse.down()
      await page.mouse.up()
      await page.waitForTimeout(40)
      await page.mouse.down()
      await page.mouse.up()
      await page.waitForTimeout(40)
      await page.mouse.down()
      await page.mouse.up()

      await expect(panel).toBeVisible()
      await expect(page.getByText('在點擊位置新增討論')).toBeVisible()

      // Close via the toggle button -- the more commonly used way to close the
      // panel, and NOT the X button exercised by the sibling spec.
      await toggleButton.click()
      await expect(panel).toHaveCount(0)

      // Reopen via the same toggle, with no further triple-click in this session.
      await toggleButton.click()
      await expect(panel).toBeVisible()
      await expect(page.getByText('在目前畫面中心新增討論')).toBeVisible()
      await expect(page.getByText('在點擊位置新增討論')).toHaveCount(0)

      const body = `Stale anchor regression ${crypto.randomUUID()}`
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

      // Reload so the pin's screen position comes from the persisted world anchor,
      // not from in-memory pendingClickPoint state.
      await page.reload()
      await expect(page.getByLabel('文件畫布')).toBeVisible()
      await toggleButton.click()
      const pin = page.locator('.comment-pin').first()
      await expect(pin).toBeVisible()
      const pinBox = await pin.boundingBox()
      if (!pinBox) throw new Error('Comment pin is not visible after reload')
      const pinCenterX = pinBox.x + pinBox.width / 2
      const pinCenterY = pinBox.y + pinBox.height / 2

      // The anchor must land near the viewport center (the fresh fallback), not
      // near the stale triple-click point from the abandoned earlier session.
      expect(Math.hypot(pinCenterX - centerX, pinCenterY - centerY)).toBeLessThan(40)
      expect(Math.hypot(pinCenterX - clickX, pinCenterY - clickY)).toBeGreaterThan(100)
   } finally {
      await context.close()
      await owner.cleanup()
   }
})
