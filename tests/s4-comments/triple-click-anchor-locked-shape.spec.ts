import { expect, test } from '@playwright/test'
import { registeredUser } from '../s1/sharing-fixtures'

// Regression for: the triple-click handler's `info.target === 'shape'` branch called
// `editor.select(info.shape.id)` unconditionally, without tldraw's own native
// click-to-select rule (SelectTool's Idle state only selects a hit shape when
// `editor.options.selectLockedShapes || !hitShape.isLocked`; a normal click never
// selects a locked shape unless the app opts into `selectLockedShapes`, which this
// app doesn't). This test confirms current, correct, real-click behaviour: triple-
// clicking a locked shape ends up world-anchored, not selected or object-anchored.
//
// Note on reach: tldraw's own SelectTool click-to-select path never actually
// reaches our handler with `target: 'shape'` -- real pointer_down events always
// dispatch with `target: 'canvas'` (see useCanvasEvents.ts); tldraw reclassifies a
// shape hit to `target: 'shape'` only inside SelectTool.Idle's own method
// recursion, which never re-emits through `editor.on('event', ...)`. The one real
// path that *does* emit `target: 'shape'` through that bus is the active-text-
// editing overlay (useEditablePlainText's handleInputPointerDown), which only
// fires while `editor.getEditingShapeId() !== null` -- and this handler's own
// earlier `editingShapeId !== null` guard (added in a prior fix round, see above)
// always intercepts that case first. So the `info.target === 'shape'` branch this
// test targets is presently unreachable by any real user gesture; this test can't
// turn red without the fix the way the other triple-click specs can for theirs.
// The fix is still correct, directed, and harmless defense-in-depth -- it matters
// if that reachability gap is ever closed by a later change -- and this test keeps
// documenting/locking in the correct current behaviour either way.
test('triple-clicking a locked shape does not select it or anchor a comment to it', async ({
   browser,
}) => {
   const owner = await registeredUser(true, 'Locked shape owner')
   const origin = 'http://127.0.0.1:3103'
   const context = await browser.newContext()
   try {
      await context.addCookies(owner.browserCookies().map((cookie) => ({ ...cookie, url: origin })))
      const created = await context.request.post('/api/documents', {
         headers: { Origin: origin },
         data: { title: 'Locked shape target' },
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

      // Create a text shape via the real toolbar (same gesture as the sibling
      // text-editing spec), exit editing, then lock it with tldraw's own default
      // `shift+l` toggle-lock keyboard shortcut -- a real, reachable editor action
      // (wired up by useKeyboardShortcuts, which stays mounted even with hideUi) --
      // since this app exposes no lock UI of its own to drive this setup through.
      await page.getByRole('button', { name: '文字 T', exact: true }).click()
      await page.mouse.move(x, y)
      await page.mouse.down()
      await page.mouse.up()

      const shape = page.locator('.tl-shape').first()
      const editingLabel = shape.locator('[data-isediting="true"]')
      await expect(editingLabel).toBeVisible()
      await page.keyboard.type('Locked shape')
      await page.keyboard.press('Escape')

      const shapeBox = await shape.boundingBox()
      if (!shapeBox) throw new Error('Shape is not visible after exiting edit mode')
      const shapeX = shapeBox.x + shapeBox.width / 2
      const shapeY = shapeBox.y + shapeBox.height / 2

      // The shape tool's Pointing state leaves the newly created text shape
      // selected once editing completes, so it's already selected here -- an
      // extra click would instead re-enter edit mode (text shapes open for edit
      // on a single click while already selected). Lock it directly with
      // tldraw's own default `shift+l` toggle-lock shortcut. toggleLock deselects
      // on lock, so selection is empty again going into the triple-click below.
      await page.keyboard.press('Shift+L')
      // The `討論位置` select only renders while the panel is open; open it briefly
      // to confirm locking actually cleared the selection, then close it again
      // before triple-clicking (same pattern the sibling specs use). The option's
      // `disabled` state is asserted via its DOM property rather than
      // `toBeDisabled()`: Playwright's actionability check for a closed <select>'s
      // <option> elements doesn't reliably reflect the disabled attribute.
      await toggleButton.click()
      const objectOption = page.getByRole('option', { name: '目前選取物件' })
      await expect(objectOption).toHaveJSProperty('disabled', true)
      await closeButton.click()
      await expect(panel).toHaveCount(0)

      // Triple-click the now-locked shape.
      await page.mouse.move(shapeX, shapeY)
      await page.mouse.down()
      await page.mouse.up()
      await page.waitForTimeout(40)
      await page.mouse.move(shapeX, shapeY)
      await page.mouse.down()
      await page.mouse.up()
      await page.waitForTimeout(40)
      await page.mouse.move(shapeX, shapeY)
      await page.mouse.down()
      await page.mouse.up()

      await expect(panel).toBeVisible()
      // A real click never selects a locked shape, so the composer must fall back
      // to the click-point world anchor, not the object-anchor heading.
      await expect(page.getByText('在點擊位置新增討論')).toBeVisible()
      await expect(page.getByText('在選取物件上新增討論')).toHaveCount(0)
      await expect(page.getByLabel('討論位置')).toHaveValue('world')
      // Selection state must be unaffected by the triple click: the locked shape
      // still isn't selected, so the object-anchor option is still disabled.
      await expect(objectOption).toHaveJSProperty('disabled', true)
   } finally {
      await context.close()
      await owner.cleanup()
   }
})
