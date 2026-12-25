import { expect, test } from '@playwright/test'
import { registeredUser } from '../s1/sharing-fixtures'

test('the settings menu hides comments and marks them all as read', async ({ browser }) => {
   const owner = await registeredUser(true, 'Menu owner')
   const editor = await registeredUser(true, 'Menu editor')
   const origin = 'http://127.0.0.1:3103'
   const context = await browser.newContext()
   const other = await browser.newContext()
   try {
      await context.addCookies(owner.browserCookies().map((cookie) => ({ ...cookie, url: origin })))
      await other.addCookies(editor.browserCookies().map((cookie) => ({ ...cookie, url: origin })))
      const created = await context.request.post('/api/documents', {
         headers: { Origin: origin },
         data: { title: 'Menu' },
      })
      const { id } = await created.json()
      await owner.client.rpc('set_document_editor', {
         target_id: id,
         editor_id: editor.id,
         enable: true,
      })
      const comment = async (request: typeof context.request, x: number, body: string) => {
         const response = await request.post(`/api/documents/${id}/comments`, {
            headers: { Origin: origin },
            data: { body, mentions: [], anchor: { type: 'world', x, y: 300 } },
         })
         expect(response.status()).toBe(201)
      }
      await comment(context.request, 200, 'my own')
      await comment(other.request, 400, 'first from the editor')
      await comment(other.request, 600, 'second from the editor')

      const page = await context.newPage()
      await page.goto(`/documents/${id}`)
      const panel = page.getByRole('complementary', { name: '留言面板' })
      const pins = page.getByRole('button', { name: /^開啟討論串/ })
      const dialog = page.getByRole('dialog', { name: '討論串' })
      const unread = panel.getByText('未讀', { exact: true })
      const settings = panel.getByRole('button', { name: '留言設定' })
      const markAll = panel.getByRole('menuitem', { name: '全部標為已讀' })
      await page.getByRole('button', { name: '留言討論' }).click()
      // One's own comment is never unread.
      await expect(unread).toHaveCount(2)

      // Opening a thread reads it.
      await panel.locator('.thread-open').filter({ hasText: 'first from' }).click()
      await expect(unread).toHaveCount(1)

      await settings.click()
      await markAll.click()
      await expect(unread).toHaveCount(0)
      await settings.click()
      await expect(markAll).toBeDisabled()
      await page.keyboard.press('Escape')
      await expect(panel.getByRole('menu')).toHaveCount(0)
      await expect(settings).toBeFocused()

      // Hiding takes the pins and the popover away and leaves the list.
      await expect(pins).toHaveCount(3)
      await settings.click()
      await panel.getByRole('menuitem', { name: /隱藏留言/ }).click()
      await expect(pins).toHaveCount(0)
      await expect(dialog).toHaveCount(0)
      await expect(panel.locator('.thread-card')).toHaveCount(3)
      await page.keyboard.press('Shift+C')
      await expect(pins).toHaveCount(3)
      await page.keyboard.press('Shift+C')
      await expect(pins).toHaveCount(0)
      // The shortcut is not the comment tool's.
      await expect(page.getByRole('button', { name: '新增留言 C' })).toHaveAttribute(
         'aria-pressed',
         'false',
      )
      // Opening a thread from the list brings the comments back.
      await panel.locator('.thread-open').filter({ hasText: 'my own' }).click()
      await expect(pins).toHaveCount(3)
      await expect(dialog).toBeVisible()

      // Typing a capital C in the search box is only typing.
      await panel.getByLabel('搜尋留言').press('Shift+C')
      await expect(pins).toHaveCount(3)

      // Read marks survive a reload; a new reply is unread again.
      await page.reload()
      await page.getByRole('button', { name: '留言討論' }).click()
      await expect(panel.locator('.thread-card')).toHaveCount(3)
      await expect(unread).toHaveCount(0)
      await comment(other.request, 800, 'a later one')
      await expect(unread).toHaveCount(1, { timeout: 30_000 })
   } finally {
      await context.close()
      await other.close()
      await owner.cleanup()
      await editor.cleanup()
   }
})
