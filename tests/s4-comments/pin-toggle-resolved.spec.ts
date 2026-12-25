import { expect, test } from '@playwright/test'
import { openCommentList } from '../comment-list'
import { registeredUser } from '../s1/sharing-fixtures'

test('a pin toggles only its thread without zooming, and the list keeps to open threads', async ({
   browser,
}) => {
   const owner = await registeredUser(true, 'Toggle owner')
   const origin = 'http://127.0.0.1:3103'
   const context = await browser.newContext()
   try {
      await context.addCookies(owner.browserCookies().map((cookie) => ({ ...cookie, url: origin })))
      const created = await context.request.post('/api/documents', {
         headers: { Origin: origin },
         data: { title: 'Toggle' },
      })
      const { id } = await created.json()
      const page = await context.newPage()
      await page.goto(`/documents/${id}`)
      const tool = page.getByRole('button', { name: '新增留言 C' })
      const dialog = page.getByRole('dialog', { name: '討論串' })
      const panel = page.getByRole('complementary', { name: '留言面板' })
      const resolve = panel.getByRole('button', { name: '解決討論' })
      const addNote = async (x: number, y: number) => {
         await page.getByTitle('便利貼 (N)').click()
         await page.mouse.click(x, y)
         // The note's text editor mounts a moment later and takes the keyboard.
         const noteText = page.locator('.ProseMirror')
         await expect(noteText).toBeFocused()
         await page.keyboard.press('Escape')
         await expect(noteText).toHaveCount(0)
         await page.getByRole('button', { name: '選取 V' }).click()
      }
      const addComment = async (x: number, y: number, body: string) => {
         await tool.click()
         await page.mouse.click(x, y)
         await page.getByLabel('留言內容').fill(body)
         await page.keyboard.press('Enter')
         await expect(dialog.getByText(body)).toBeVisible()
         await page.getByRole('button', { name: '關閉討論串' }).click()
      }
      await expect(page.getByLabel('保存狀態')).toHaveText('已確認持久化')
      // Off centre, so that zooming to the object would move its pin.
      await addNote(450, 300)
      await addComment(470, 320, 'on the note')
      await addComment(700, 550, 'on the canvas')
      const { threads } = await (await context.request.get(`/api/documents/${id}/comments`)).json()
      expect(threads.map((thread: { anchor: { type: string } }) => thread.anchor.type)).toEqual([
         'world',
         'object',
      ])

      await panel.getByRole('button', { name: '關閉留言面板' }).click()

      const pin = page.getByRole('button', { name: '開啟討論串 1' })
      const before = await pin.boundingBox()
      await pin.click()
      await expect(dialog).toBeVisible()
      // Longer than the camera animation, so that a zoom would have finished.
      await page.waitForTimeout(600)
      expect(await pin.boundingBox()).toEqual(before)
      await expect(panel).toHaveCount(0)
      // The comment tool closes the open thread as it opens the list, so open it again.
      await openCommentList(page)
      await expect(panel.locator('.thread-card')).toHaveCount(2)
      await pin.click()
      await expect(resolve).toHaveCount(1)
      const panelBox = await panel.boundingBox()
      const closeBox = await panel.getByRole('button', { name: '關閉留言面板' }).boundingBox()
      if (!panelBox || !closeBox) throw new Error('Comment panel header is not visible')
      expect(closeBox.x + closeBox.width).toBeLessThanOrEqual(panelBox.x + panelBox.width)
      await expect(panel.locator('.thread-card.selected .thread-resolve')).toBeVisible()

      await pin.click()
      await expect(dialog).toHaveCount(0)
      await expect(panel).toBeVisible()
      await expect(resolve).toHaveCount(0)

      // A card in the list opens its thread at the zoom the reader chose.
      await panel.locator('.thread-open').filter({ hasText: 'on the note' }).click()
      await expect(dialog).toBeVisible()
      await page.waitForTimeout(600)
      expect(await pin.boundingBox()).toEqual(before)
      await pin.click()

      await pin.click()
      // A refused change puts the card back and says so.
      await page.route('**/comments/threads/*', (route) =>
         route.fulfill({ status: 503, body: '{}' }),
      )
      await resolve.click()
      await expect(panel.getByRole('alert')).toContainText('無法變更討論狀態')
      await expect(panel.locator('.thread-card')).toHaveCount(2)
      await page.unroute('**/comments/threads/*')

      // The card leaves on the click, while the server has yet to answer.
      let release = () => {}
      const gate = new Promise<void>((done) => {
         release = done
      })
      await page.route('**/comments/threads/*', async (route) => {
         await gate
         await route.continue()
      })
      await resolve.click()
      await expect(panel.locator('.thread-card')).toHaveCount(1)
      await expect(dialog.getByText('已解決', { exact: true })).toBeVisible()
      // An accepted change stays, even when the read that follows it fails.
      await page.route('**/api/documents/*/comments', (route) =>
         route.request().method() === 'GET'
            ? route.fulfill({ status: 503, body: '{}' })
            : route.continue(),
      )
      release()
      await expect(dialog.getByRole('button', { name: '重新開啟討論' })).toBeEnabled()
      await expect(panel.getByRole('alert')).toContainText('無法載入討論')
      await expect(panel.locator('.thread-card')).toHaveCount(1)
      await page.unroute('**/api/documents/*/comments')
      await page.unroute('**/comments/threads/*')
      await expect(panel.locator('.thread-card')).toContainText('on the canvas')
      await panel.getByRole('button', { name: '篩選留言' }).click()
      await panel.getByRole('button', { name: '已解決' }).click()
      await expect(panel.locator('.thread-card')).toContainText('on the note')
   } finally {
      await context.close()
      await owner.cleanup()
   }
})
