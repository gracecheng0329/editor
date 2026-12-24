import { expect, test } from '@playwright/test'
import { registeredUser } from '../s1/sharing-fixtures'

// Regression for: triple-clicking inside actively-edited shape text -- the standard
// native-editor gesture to select a line -- was swallowed by the triple-click comment
// detector. tldraw's own text-editing surface re-dispatches every physical pointerdown
// inside it as a synthetic `pointer_down` event tagged `target: 'shape'`, identical to a
// real canvas click on that shape, and the editing sub-state doesn't change
// `getCurrentToolId()` (still `'select'`). Without an explicit edit-mode guard, three
// quick clicks while editing could reach the triple-click counter's threshold and call
// `setEditingShape(null)` + `select(...)`, kicking the user out of text editing and
// opening the comment panel instead of letting the click select text as usual.
test('triple-clicking inside actively-edited shape text does not exit edit mode or open the comment panel', async ({
   browser,
}) => {
   const owner = await registeredUser(true, 'Text edit owner')
   const origin = 'http://127.0.0.1:3103'
   const context = await browser.newContext()
   try {
      await context.addCookies(owner.browserCookies().map((cookie) => ({ ...cookie, url: origin })))
      const created = await context.request.post('/api/documents', {
         headers: { Origin: origin },
         data: { title: 'Text edit target' },
      })
      expect(created.status()).toBe(201)
      const document = await created.json()

      const page = await context.newPage()
      await page.goto(`/documents/${document.id}`)
      await expect(page.getByLabel('文件畫布')).toBeVisible()

      const panel = page.getByRole('complementary', { name: '留言面板' })
      const toggleButton = page.getByRole('button', { name: '留言討論' })
      const closeButton = page.getByRole('button', { name: '關閉留言面板', exact: true })

      // Prime `data?.canWrite` before relying on the triple-click detector (it's
      // gated on the comment stream's async load, same as the sibling specs).
      await toggleButton.click()
      await expect(page.getByText('即時更新已連線')).toBeVisible()
      await closeButton.click()
      await expect(panel).toHaveCount(0)

      const canvas = page.locator('.tl-canvas').first()
      await expect(canvas).toBeVisible()
      const bounds = await canvas.boundingBox()
      if (!bounds) throw new Error('Canvas drawing surface is not visible')
      const x = bounds.x + bounds.width - 200
      const y = bounds.y + 200

      // Switch to the text tool and click once (no drag) on the canvas: tldraw's
      // TextShapeTool.Pointing#complete creates a text shape AND immediately calls
      // startEditingShapeWithRichText, entering edit mode right away -- the same
      // real user gesture available from the drawing toolbar, not a dev-only panel.
      await page.getByRole('button', { name: '文字 T', exact: true }).click()
      await page.mouse.move(x, y)
      await page.mouse.down()
      await page.mouse.up()

      const shape = page.locator('.tl-shape').first()
      const editingLabel = shape.locator('[data-isediting="true"]')
      await expect(editingLabel).toBeVisible()

      await page.keyboard.type('Edit me')

      // Re-measure after typing: the autoSize text shape grows from the click
      // point, so the click/edit point above is no longer guaranteed to land
      // inside the (now wider) rendered text.
      const editedBox = await editingLabel.boundingBox()
      if (!editedBox) throw new Error('Editing text label is not visible after typing')
      const editX = editedBox.x + editedBox.width / 2
      const editY = editedBox.y + editedBox.height / 2

      // Triple-click inside the actively-edited text -- the standard native-editor
      // gesture to select a line. This must stay inside the text editor's own
      // click/selection handling, not reopen the comment panel or exit edit mode.
      await page.mouse.move(editX, editY)
      await page.mouse.down()
      await page.mouse.up()
      await page.waitForTimeout(40)
      await page.mouse.move(editX, editY)
      await page.mouse.down()
      await page.mouse.up()
      await page.waitForTimeout(40)
      await page.mouse.move(editX, editY)
      await page.mouse.down()
      await page.mouse.up()

      await expect(panel).toHaveCount(0)
      await expect(editingLabel).toHaveAttribute('data-isediting', 'true')
   } finally {
      await context.close()
      await owner.cleanup()
   }
})
