import { expect, test } from '@playwright/test'
import { registeredUser } from '../s1/sharing-fixtures'

test('the popover drags away from its pin and reopens beside it', async ({ browser }) => {
   const owner = await registeredUser(true, 'Drag owner')
   const origin = 'http://127.0.0.1:3103'
   const context = await browser.newContext()
   try {
      await context.addCookies(
         owner.browserCookies().map((cookie) => ({ ...cookie, url: origin })),
      )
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

      await page.mouse.move(title.x + 5, title.y + 5)
      await page.mouse.down()
      await page.mouse.move(title.x + 205, title.y + 125, { steps: 5 })
      await page.mouse.up()
      await expect
         .poll(() => dialog.boundingBox())
         .toEqual({ ...beside, x: beside.x + 200, y: beside.y + 120 })
      expect(await pin.boundingBox()).toEqual(pinBox)

      await pin.click()
      await expect(dialog).toHaveCount(0)
      await pin.click()
      await expect.poll(() => dialog.boundingBox()).toEqual(beside)
   } finally {
      await context.close()
      await owner.cleanup()
   }
})
