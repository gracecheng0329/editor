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
      const panel = page.getByRole('complementary', { name: '留言面板' })
      await expect(panel).toHaveCount(0)
      await tool.click()
      await expect(tool).toHaveAttribute('aria-pressed', 'true')
      // The comment tool brings up the list.
      await expect(panel).toBeVisible()
      // Picking a drawing tool, even the one already current, puts the comment tool away.
      await page.getByRole('button', { name: '選取 V' }).click()
      await expect(tool).toHaveAttribute('aria-pressed', 'false')
      await tool.click()
      await expect(tool).toHaveAttribute('aria-pressed', 'true')
      await page.keyboard.press('p')
      await expect(tool).toHaveAttribute('aria-pressed', 'false')
      await tool.click()
      await page.mouse.click(700, 300)
      await expect(tool).toHaveAttribute('aria-pressed', 'false')

      // Emoji and mention wait for something to be typed.
      const emoji = page.getByRole('button', { name: '插入表情符號' })
      const mention = page.getByRole('button', { name: '標記人名' })
      await expect(emoji).toHaveCount(0)
      await expect(mention).toHaveCount(0)
      await page.getByLabel('留言內容').fill('x')
      await expect(mention).toBeVisible()
      await page.getByLabel('留言內容').press('Backspace')
      await expect(mention).toHaveCount(0)
      await page.getByLabel('留言內容').fill(' ')
      // An emptied box forgets its open picker.
      await emoji.click()
      await page.getByLabel('留言內容').fill('')
      await page.getByLabel('留言內容').fill(' ')
      await expect(emoji).toHaveAttribute('aria-expanded', 'false')

      // Typing straight after an insert must continue behind it.
      await emoji.click()
      await page.getByRole('button', { name: '👍' }).click()
      await page.getByLabel('留言內容').pressSequentially(' ok ')
      await expect(page.getByLabel('留言內容')).toHaveValue(' 👍 ok ')

      // Typing "@" is plain text; only the button offers people.
      await page.getByLabel('留言內容').fill('')
      await page.getByLabel('留言內容').pressSequentially('請@Pin e')
      await expect(page.getByRole('listbox', { name: '提及參與者' })).toHaveCount(0)
      // Unsent text survives closing the popover.
      await page.getByRole('button', { name: '關閉討論串' }).click()
      await tool.click()
      await page.mouse.click(700, 300)
      await expect(page.getByLabel('留言內容')).toHaveValue('請@Pin e')
      await page.getByLabel('留言內容').fill(' ')
      await mention.click()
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
      // A drag moves the pin without opening its thread or the list.
      await expect(dialog).toHaveCount(0)
      await expect(panel).toHaveCount(0)

      // An open popover travels with its pin while the pin is still held.
      await page.getByRole('button', { name: '開啟討論串 1' }).click()
      // A click on the pin opens its thread and leaves the list closed.
      await expect(dialog).toBeVisible()
      await expect(panel).toHaveCount(0)
      // The pin ignores drags until the previous move has reloaded.
      await expect(dialog.getByRole('button', { name: '解決討論' })).toBeEnabled()
      const popoverBefore = await dialog.boundingBox()
      const held = await page.getByRole('button', { name: '開啟討論串 1' }).boundingBox()
      if (!popoverBefore || !held) throw new Error('Pin or popover is not visible')
      await page.mouse.move(held.x + held.width / 2, held.y + held.height / 2)
      await page.mouse.down()
      await page.mouse.move(held.x + held.width / 2 - 60, held.y + held.height / 2 + 40, {
         steps: 6,
      })
      await expect
         .poll(async () => (await dialog.boundingBox())?.x)
         .toBeCloseTo(popoverBefore.x - 60, 0)
      // Put it back so the checks below keep their positions.
      await page.mouse.move(held.x + held.width / 2, held.y + held.height / 2, { steps: 6 })
      await page.mouse.up()
      await expect(dialog.getByRole('button', { name: '解決討論' })).toBeEnabled()

      // A request that starts mid-drag cancels the move instead of stranding the pin.
      let release = () => {}
      const gate = new Promise<void>((resolve) => {
         release = resolve
      })
      await page.route('**/comments/threads/*', async (route) => {
         await gate
         await route.continue()
      })
      const resting = await page.getByRole('button', { name: '開啟討論串 1' }).boundingBox()
      if (!resting) throw new Error('Pin is not visible')
      await page.mouse.move(resting.x + resting.width / 2, resting.y + resting.height / 2)
      await page.mouse.down()
      await page.mouse.move(resting.x - 80, resting.y + 60, { steps: 6 })
      await dialog.getByRole('button', { name: '解決討論' }).focus()
      await page.keyboard.press('Enter')
      await expect(dialog.getByRole('button', { name: '重新開啟討論' })).toBeDisabled()
      await page.mouse.up()
      await expect
         .poll(
            async () => (await page.getByRole('button', { name: '開啟討論串 1' }).boundingBox())?.x,
         )
         .toBeCloseTo(resting.x, 0)
      release()
      await dialog.getByRole('button', { name: '重新開啟討論' }).click()
      await expect(dialog.getByRole('button', { name: '解決討論' })).toBeEnabled()
      await page.unroute('**/comments/threads/*')
      await page.getByRole('button', { name: '關閉討論串' }).click()

      // The same account has the same colour in the collaborator list and on its comments.
      const other = await browser.newContext()
      try {
         await other.addCookies(
            editor.browserCookies().map((cookie) => ({ ...cookie, url: origin })),
         )
         const otherPage = await other.newPage()
         await otherPage.goto(`/documents/${id}`)
         const presence = page.locator('.workspace-collaborators li[title="Pin editor"]')
         await expect(presence).toBeVisible()
         await otherPage.getByRole('button', { name: '開啟討論串 1' }).click()
         await otherPage.getByLabel('留言內容').fill('on it')
         await otherPage.keyboard.press('Enter')
         await page.getByRole('button', { name: '開啟討論串 1' }).click()
         const reply = dialog.locator('.comment-message').filter({ hasText: 'on it' })
         const colour = (element: Element) => getComputedStyle(element).backgroundColor
         expect(await reply.locator('.comment-avatar').evaluate(colour)).toBe(
            await presence.evaluate(colour),
         )
         await page.getByRole('button', { name: '關閉討論串' }).click()
      } finally {
         await other.close()
      }

      // A refused move says so even with nothing open, and the pin goes back.
      await page.route('**/anchor', (route) => route.fulfill({ status: 503, body: '{}' }))
      await page.mouse.move(x + 150, y + 90)
      await page.mouse.down()
      await page.mouse.move(x + 260, y + 90, { steps: 8 })
      await page.mouse.up()
      await expect(page.getByRole('alert').filter({ hasText: '留言位置沒有移動' })).toBeVisible()
      await page.unroute('**/anchor')

      await page.reload()
      const moved = await page.getByRole('button', { name: '開啟討論串 1' }).boundingBox()
      if (!moved) throw new Error('Moved comment pin is not visible after reload')
      expect(Math.hypot(moved.x - box.x - 150, moved.y - box.y - 90)).toBeLessThan(10)
      await page.getByRole('button', { name: '開啟討論串 1' }).click()
      await expect(dialog).toBeVisible()
      await expect(panel).toHaveCount(0)
   } finally {
      await context.close()
      await editor.cleanup()
      await owner.cleanup()
   }
})
