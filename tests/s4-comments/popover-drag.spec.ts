import { expect, test } from '@playwright/test'
import { registeredUser } from '../s1/sharing-fixtures'

test('the popover drags away from its pin and reopens beside it', async ({ browser }) => {
   const owner = await registeredUser(true, 'Drag owner')
   const origin = 'http://127.0.0.1:3103'
   const context = await browser.newContext()
   try {
      await context.addCookies(owner.browserCookies().map((cookie) => ({ ...cookie, url: origin })))
      const created = await context.request.post('/api/documents', {
         headers: { Origin: origin },
         data: { title: 'Drag' },
      })
      const { id } = await created.json()
      await context.request.post(`/api/documents/${id}/comments`, {
         headers: { Origin: origin },
         data: { body: 'opopo', mentions: [], anchor: { type: 'world', x: 300, y: 250 } },
      })
      const page = await context.newPage()
      await page.goto(`/documents/${id}`)
      const pin = page.getByRole('button', { name: /^開啟討論串/ })
      const dialog = page.getByRole('dialog', { name: '討論串' })
      await pin.click()
      const beside = await dialog.boundingBox()
      const pinBox = await pin.boundingBox()
      const title = await dialog.getByRole('heading', { name: '留言' }).boundingBox()
      if (!beside || !title) throw new Error('Popover is not visible')

      // A click that wobbles is not a drag.
      await page.mouse.move(title.x + 5, title.y + 5)
      await page.mouse.down()
      await page.mouse.move(title.x + 7, title.y + 6)
      await page.mouse.up()
      expect(await dialog.boundingBox()).toEqual(beside)

      await page.mouse.move(title.x + 5, title.y + 5)
      await page.mouse.down()
      await page.mouse.move(title.x + 205, title.y + 125, { steps: 5 })
      await page.mouse.up()
      await expect
         .poll(() => dialog.boundingBox())
         .toEqual({ ...beside, x: beside.x + 200, y: beside.y + 120 })
      expect(await pin.boundingBox()).toEqual(pinBox)

      // Neither a smaller window nor a taller box pushes it off the canvas.
      const moved = await dialog.getByRole('heading', { name: '留言' }).boundingBox()
      if (!moved) throw new Error('Popover title is not visible')
      await page.mouse.move(moved.x + 5, moved.y + 5)
      await page.mouse.down()
      await page.mouse.move(1270, 710, { steps: 5 })
      await page.mouse.up()
      const isInWindow = async () => {
         const box = await dialog.boundingBox()
         const size = page.viewportSize()
         if (!box || !size) return false
         // Sizes are fractional; positions are clamped in whole pixels.
         return box.x + box.width < size.width + 1 && box.y + box.height < size.height + 1
      }
      await page.setViewportSize({ width: 1000, height: 600 })
      await expect.poll(isInWindow).toBe(true)
      await dialog.getByLabel('留言內容', { exact: true }).fill('a\nb\nc\nd\ne')
      await expect.poll(isInWindow).toBe(true)

      // A long unbroken message stays inside the popover while it is edited.
      await dialog.getByRole('button', { name: '留言選項' }).click()
      await page.getByRole('menuitem', { name: /編輯/ }).click()
      const editor = dialog.getByLabel('編輯留言內容')
      await editor.fill('x'.repeat(300))
      const outer = await dialog.boundingBox()
      const inner = await editor.boundingBox()
      if (!outer || !inner) throw new Error('Editor is not visible')
      expect(inner.x).toBeGreaterThanOrEqual(outer.x)
      expect(inner.x + inner.width).toBeLessThanOrEqual(outer.x + outer.width)
      await dialog.getByRole('button', { name: '取消' }).click()
      await expect(dialog.getByText('opopo')).toBeVisible()
      await page.setViewportSize({ width: 1280, height: 720 })
      // The unsent reply is kept, and would make the reopened box taller.
      await dialog.getByLabel('留言內容', { exact: true }).fill('')

      await pin.click()
      await expect(dialog).toHaveCount(0)
      await pin.click()
      await expect.poll(() => dialog.boundingBox()).toEqual(beside)
   } finally {
      await context.close()
      await owner.cleanup()
   }
})
