import { expect, test } from '@playwright/test'
import { registeredUser } from '../s1/sharing-fixtures'

// Regression for: the click-sequence counter only compared successive pointer_down
// positions, never checking whether the pointer moved significantly (a drag) between
// a pointer_down and its matching pointer_up. Three quick drag/nudge gestures landing
// near the same spot would wrongly be counted as three stationary clicks and open the
// comment panel mid-drag-workflow.
test('dragging near the same spot three times does not open the comment panel', async ({
   browser,
}) => {
   const owner = await registeredUser(true, 'Drag ignored owner')
   const origin = 'http://127.0.0.1:3103'
   const context = await browser.newContext()
   try {
      await context.addCookies(owner.browserCookies().map((cookie) => ({ ...cookie, url: origin })))
      const created = await context.request.post('/api/documents', {
         headers: { Origin: origin },
         data: { title: 'Drag ignored target' },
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
      const x = bounds.x + bounds.width - 120
      const y = bounds.y + 200

      const panel = page.getByRole('complementary', { name: '留言面板' })
      const toggleButton = page.getByRole('button', { name: '留言討論' })
      const closeButton = page.getByRole('button', { name: '關閉留言面板', exact: true })

      // Prime `data?.canWrite` before relying on the triple-click detector.
      await toggleButton.click()
      await expect(page.getByText('即時更新已連線')).toBeVisible()
      await closeButton.click()
      await expect(panel).toHaveCount(0)

      // Three quick drags (down, move well past the drag-distance threshold, up)
      // landing back near the same spot each time -- never a stationary click.
      for (let i = 0; i < 3; i++) {
         await page.mouse.move(x, y)
         await page.mouse.down()
         await page.mouse.move(x + 24, y + 24, { steps: 6 })
         await page.mouse.up()
         await page.waitForTimeout(40)
      }

      await expect(panel).toHaveCount(0)

      // Control: three genuinely stationary clicks at the same spot must still
      // open the panel, proving the drag sequence above didn't fail to open it
      // for some unrelated reason (wrong target, detector not armed, etc).
      await page.mouse.move(x, y)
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
   } finally {
      await context.close()
      await owner.cleanup()
   }
})
