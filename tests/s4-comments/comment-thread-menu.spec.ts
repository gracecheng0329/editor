import { type APIRequestContext, expect, type Locator, test } from '@playwright/test'
import { registeredUser } from '../s1/sharing-fixtures'

const PURPLE = 'rgb(134, 83, 232)'
const origin = 'http://127.0.0.1:3103'
const fill = (pin: Locator) => pin.evaluate((element) => getComputedStyle(element).backgroundColor)

test('the thread menu marks unread, copies a link and deletes the thread', async ({ browser }) => {
   const owner = await registeredUser(true, 'Thread owner')
   const editor = await registeredUser(true, 'Thread editor')
   const context = await browser.newContext()
   const other = await browser.newContext()
   const anonymous = await browser.newContext()
   try {
      await context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin })
      await context.addCookies(owner.browserCookies().map((cookie) => ({ ...cookie, url: origin })))
      await other.addCookies(editor.browserCookies().map((cookie) => ({ ...cookie, url: origin })))
      const created = await context.request.post('/api/documents', {
         headers: { Origin: origin },
         data: { title: 'Thread menu' },
      })
      const { id } = await created.json()
      await owner.client.rpc('set_document_editor', {
         target_id: id,
         editor_id: editor.id,
         enable: true,
      })
      const comment = async (request: APIRequestContext, x: number, body: string) => {
         const response = await request.post(`/api/documents/${id}/comments`, {
            headers: { Origin: origin },
            data: { body, mentions: [], anchor: { type: 'world', x, y: 300 } },
         })
         expect(response.status()).toBe(201)
         return (await response.json()).id as string
      }
      const mine = await comment(context.request, 300, 'from the owner')
      const theirs = await comment(other.request, 600, 'from the editor')
      const remove = (request: APIRequestContext, threadId: string) =>
         request.delete(`/api/documents/${id}/comments/threads/${threadId}`, {
            headers: { Origin: origin },
            data: {},
         })
      // Only the person who started a thread, or the document owner, may delete it.
      expect((await remove(other.request, mine)).status()).toBe(403)
      expect((await remove(anonymous.request, mine)).status()).toBe(401)

      const page = await context.newPage()
      await page.goto(`/documents/${id}`)
      const ownPin = page.getByRole('button', { name: '開啟討論串 1' })
      const otherPin = page.getByRole('button', { name: '開啟討論串 2' })
      const dialog = page.getByRole('dialog', { name: '討論串', exact: true })
      const options = dialog.getByRole('button', { name: '討論串選項' })
      const choose = async (name: string) => {
         await options.click()
         await dialog.getByRole('menuitem', { name }).click()
      }

      // An unread thread's pin is filled; opening it reads it.
      await expect.poll(() => fill(otherPin)).toBe(PURPLE)
      expect(await fill(ownPin)).not.toBe(PURPLE)
      await otherPin.click()
      await expect.poll(() => fill(otherPin)).not.toBe(PURPLE)

      // Marked unread by hand, it stays so while still open, and across a reload.
      await choose('標為未讀')
      await expect.poll(() => fill(otherPin)).toBe(PURPLE)
      await page.reload()
      await expect.poll(() => fill(otherPin)).toBe(PURPLE)
      await otherPin.click()
      await expect.poll(() => fill(otherPin)).not.toBe(PURPLE)
      await otherPin.click()

      // One's own thread can be flagged too, and unflagged from the same menu.
      await ownPin.click()
      await choose('標為未讀')
      await expect.poll(() => fill(ownPin)).toBe(PURPLE)
      await choose('標為已讀')
      await expect.poll(() => fill(ownPin)).not.toBe(PURPLE)

      // The copied link opens the same thread.
      await choose('複製連結')
      await expect(dialog.getByRole('status')).toHaveText('已複製連結')
      const link = await page.evaluate(() => navigator.clipboard.readText())
      expect(link).toBe(`${origin}/documents/${id}?thread=${mine}`)
      const linked = await context.newPage()
      await linked.goto(link)
      await expect(linked.getByRole('dialog', { name: '討論串' })).toContainText('from the owner')
      await expect(linked).toHaveURL(`${origin}/documents/${id}`)
      await linked.close()

      // A signed-out reader of a Share Link follows a link to a thread, without a delete choice.
      const share = await owner.client.rpc('set_document_share', { target_id: id, enable: true })
      const viewer = await anonymous.newPage()
      await viewer.goto(`/share?thread=${theirs}#${share.data.token}`)
      const viewerDialog = viewer.getByRole('dialog', { name: '討論串' })
      await expect(viewerDialog).toContainText('from the editor')
      await viewerDialog.getByRole('button', { name: '討論串選項' }).click()
      await expect(viewerDialog.getByRole('menuitem')).toHaveCount(2)

      // The editor is offered deletion only on the thread they started.
      const editorPage = await other.newPage()
      await editorPage.goto(`/documents/${id}`)
      const editorDialog = editorPage.getByRole('dialog', { name: '討論串' })
      await editorPage.getByRole('button', { name: '開啟討論串 1' }).click()
      await editorDialog.getByRole('button', { name: '討論串選項' }).click()
      await expect(editorDialog.getByRole('menuitem', { name: '刪除討論串…' })).toHaveCount(0)

      // Only the author gets the message menu, and only the author may change the text.
      await expect(editorDialog.getByRole('button', { name: '留言選項' })).toHaveCount(0)
      const list = async () =>
         (await (await context.request.get(`/api/documents/${id}/comments`)).json()).threads
      const message = (await list()).find((thread: { id: string }) => thread.id === mine)
         .messages[0]
      const rewrite = (request: APIRequestContext, body: string) =>
         request.patch(`/api/documents/${id}/comments/threads/${mine}/messages/${message.id}`, {
            headers: { Origin: origin },
            data: { body },
         })
      expect((await rewrite(other.request, 'not mine')).status()).toBe(403)
      expect((await rewrite(anonymous.request, 'nobody')).status()).toBe(401)
      expect((await rewrite(context.request, '   ')).status()).toBe(422)

      await page.reload()
      await ownPin.click()
      const edit = async () => {
         await dialog.getByRole('button', { name: '留言選項' }).click()
         await dialog.getByRole('menuitem', { name: '編輯' }).click()
      }
      const input = dialog.getByRole('textbox', { name: '編輯留言內容' })
      // Escape abandons the edit and leaves the thread open.
      await edit()
      await expect(input).toHaveValue('from the owner')
      await input.fill('thrown away')
      await input.press('Escape')
      await expect(input).toHaveCount(0)
      await expect(dialog).toContainText('from the owner')
      // A refused edit keeps what was typed.
      await page.route('**/messages/*', (route) => route.fulfill({ status: 503, body: '{}' }))
      await edit()
      await input.fill('rewritten')
      await input.press('Enter')
      await expect(dialog.getByRole('alert')).toContainText('留言沒有更新')
      await expect(input).toHaveValue('rewritten')
      await page.unroute('**/messages/*')
      await dialog.getByRole('button', { name: '儲存' }).click()
      await expect(input).toHaveCount(0)
      // Focus returns to the menu the edit came from.
      await expect(dialog.getByRole('button', { name: '留言選項' })).toBeFocused()

      // A slow save must not close an editor opened on another message meanwhile.
      await context.request.post(`/api/documents/${id}/comments/threads/${mine}/replies`, {
         headers: { Origin: origin },
         data: { body: 'second', mentions: [] },
      })
      await expect(dialog).toContainText('second')
      const held = Promise.withResolvers<void>()
      await page.route('**/messages/*', async (route) => {
         await held.promise
         await route.continue()
      })
      const menus = dialog.getByRole('button', { name: '留言選項' })
      await menus.first().click()
      await dialog.getByRole('menuitem', { name: '編輯' }).click()
      await input.fill('rewritten once more')
      await input.press('Enter')
      await menus.last().click()
      await dialog.getByRole('menuitem', { name: '編輯' }).click()
      await expect(input).toHaveValue('second')
      held.resolve()
      await expect(dialog).toContainText('rewritten once more')
      await expect(input).toHaveValue('second')
      await input.press('Escape')
      await page.unroute('**/messages/*')
      await expect(dialog).toContainText('rewritten')
      // Everyone else sees the new text.
      await editorPage.reload()
      await editorPage.getByRole('button', { name: '開啟討論串 1' }).click()
      await expect(editorDialog).toContainText('rewritten')
      await ownPin.click()

      // Deleting asks first. Turning sharing on remounts the owner's canvas at its own pace, so
      // start this part from a fresh page.
      await page.reload()
      await otherPin.click()
      await choose('刪除討論串…')
      const confirm = page.getByRole('dialog', { name: '刪除討論串' })
      await confirm.getByRole('button', { name: '取消' }).click()
      await expect(otherPin).toBeVisible()
      await choose('刪除討論串…')
      // An update arriving behind the dialog must not pull focus off the button about to be used.
      await confirm.getByRole('button', { name: '刪除', exact: true }).focus()
      await other.request.post(`/api/documents/${id}/comments/threads/${theirs}/replies`, {
         headers: { Origin: origin },
         data: { body: 'arrives meanwhile', mentions: [] },
      })
      await expect(dialog).toContainText('arrives meanwhile')
      await expect(confirm.getByRole('button', { name: '刪除', exact: true })).toBeFocused()
      await confirm.getByRole('button', { name: '刪除', exact: true }).click()
      await expect(otherPin).toHaveCount(0)
      await expect(dialog).toHaveCount(0)
      // Everyone else sees it go, and a link to it says so.
      await expect(editorPage.getByRole('button', { name: /^開啟討論串/ })).toHaveCount(1)
      await page.goto(`/documents/${id}?thread=${theirs}`)
      await expect(page.getByRole('alert').filter({ hasText: '可能已被刪除' })).toBeVisible()
   } finally {
      await context.close()
      await other.close()
      await anonymous.close()
      await owner.cleanup()
      await editor.cleanup()
   }
})

test('editing drops only the mention whose name was removed', async ({ browser }) => {
   const owner = await registeredUser(true, 'Ann')
   const editor = await registeredUser(true, 'Anna')
   const origin = 'http://127.0.0.1:3103'
   const context = await browser.newContext()
   try {
      await context.addCookies(owner.browserCookies().map((cookie) => ({ ...cookie, url: origin })))
      const headers = { Origin: origin }
      const created = await context.request.post('/api/documents', {
         headers,
         data: { title: 'Mention edit' },
      })
      const { id } = await created.json()
      await owner.client.rpc('set_document_editor', {
         target_id: id,
         editor_id: editor.id,
         enable: true,
      })
      const base = `/api/documents/${id}/comments`
      const { id: threadId } = await (
         await context.request.post(base, {
            headers,
            data: {
               body: '@Ann @Anna hi',
               mentions: [owner.id, editor.id],
               anchor: { type: 'world', x: 0, y: 0 },
            },
         })
      ).json()
      const read = async () => (await (await context.request.get(base)).json()).threads[0]
      const message = (await read()).messages[0]
      const edited = await context.request.patch(
         `${base}/threads/${threadId}/messages/${message.id}`,
         { headers, data: { body: '@Anna hi' } },
      )
      expect(edited.status()).toBe(200)
      expect((await read()).messages[0].mentions.map((p: { name: string }) => p.name)).toEqual([
         'Anna',
      ])
   } finally {
      await context.close()
      await Promise.all([owner.cleanup(), editor.cleanup()])
   }
})
