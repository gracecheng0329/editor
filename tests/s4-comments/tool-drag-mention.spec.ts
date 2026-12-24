import { expect, test } from '@playwright/test'
import { registeredUser } from '../s1/sharing-fixtures'

test('place a comment with the tool, mention a person, then drag the pin', async ({ browser }) => {
   const owner = await registeredUser(true, 'Pin owner')
   const editor = await registeredUser(true, 'Pin editor')
   const origin = 'http://127.0.0.1:3103'
   const context = await browser.newContext()
   try {
      await context.addCookies(owner.browserCookies().map((cookie) => ({ ...cookie, url: origin })))
      const created = await context.request.post('/api/documents', {
         headers: { Origin: origin },
         data: { title: 'Pins' },
      })
      const { id } = await created.json()
      await owner.client.rpc('set_document_editor', {
         target_id: id,
         editor_id: editor.id,
         enable: true,
      })
      const page = await context.newPage()
      await page.goto(`/documents/${id}`)
      const stored = async () =>
         (await (await context.request.get(`/api/documents/${id}/comments`)).json()).threads

      const tool = page.getByRole('button', { name: '新增留言 C' })
      await tool.click()
      await expect(tool).toHaveAttribute('aria-pressed', 'true')
      await page.mouse.click(700, 300)
      await expect(tool).toHaveAttribute('aria-pressed', 'false')

      // Typing straight after an insert must continue behind it.
      await page.getByRole('button', { name: '插入表情符號' }).click()
      await page.getByRole('button', { name: '👍' }).click()
      await page.getByLabel('留言內容').pressSequentially(' ok ')
      await expect(page.getByLabel('留言內容')).toHaveValue('👍 ok ')

      await page.getByRole('button', { name: '標記人名' }).click()
      await page.getByRole('option', { name: /Pin editor/ }).click()
      await page.getByLabel('留言內容').pressSequentially('please look')
      await page.keyboard.press('Enter')
      const dialog = page.getByRole('dialog', { name: '討論串' })
      await expect(dialog.getByTitle(editor.id)).toHaveText('@Pin editor')
      const [before] = await stored()
      expect(before.messages[0].mentions).toEqual([{ id: editor.id, name: 'Pin editor' }])
      await page.getByRole('button', { name: '關閉討論串' }).click()

      // The pin comes back from the stored anchor at the point that was clicked.
      await page.reload()
      const pin = page.getByRole('button', { name: '開啟討論串 1' })
      await expect(pin).toBeVisible()
      const box = await pin.boundingBox()
      if (!box) throw new Error('Comment pin is not visible')
      expect(Math.hypot(box.x + box.width / 2 - 700, box.y + box.height / 2 - 300)).toBeLessThan(5)
      const x = box.x + box.width / 2
      const y = box.y + box.height / 2
      await page.mouse.move(x, y)
      await page.mouse.down()
      await page.mouse.move(x + 150, y + 90, { steps: 8 })
      await page.mouse.up()
      await expect.poll(async () => (await stored())[0].anchor.x).toBeGreaterThan(before.anchor.x)
      // A drag moves the pin without opening its thread.
      await expect(dialog).toHaveCount(0)

      await page.reload()
      const moved = await page.getByRole('button', { name: '開啟討論串 1' }).boundingBox()
      if (!moved) throw new Error('Moved comment pin is not visible after reload')
      expect(Math.hypot(moved.x - box.x - 150, moved.y - box.y - 90)).toBeLessThan(10)
      await page.getByRole('button', { name: '開啟討論串 1' }).click()
      await expect(dialog).toBeVisible()
   } finally {
      await context.close()
      await editor.cleanup()
      await owner.cleanup()
   }
})
