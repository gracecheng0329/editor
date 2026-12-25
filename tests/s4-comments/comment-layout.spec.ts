import { expect, type Page, test } from '@playwright/test'
import { openCommentList } from '../comment-list'
import { registeredUser } from '../s1/sharing-fixtures'

/** Every bottom bar button's box size and icon height; one entry means they all match. */
const barShapes = async (page: Page) => {
   const shapes = await page.locator('.bottom-bar button:visible').evaluateAll((buttons) =>
      buttons.map((button) => {
         const box = button.getBoundingClientRect()
         const icon = button.querySelector('svg')?.getBoundingClientRect()
         return `${box.width}x${box.height} icon ${icon?.width} at ${icon?.y}`
      }),
   )
   return new Set(shapes).size
}

test('the bottom bar lines up, and the list fits the screen it opens on', async ({ browser }) => {
   const owner = await registeredUser(true, 'Layout owner')
   const origin = 'http://127.0.0.1:3103'
   const context = await browser.newContext({ viewport: { width: 1280, height: 800 } })
   try {
      await context.addCookies(owner.browserCookies().map((cookie) => ({ ...cookie, url: origin })))
      const created = await context.request.post('/api/documents', {
         headers: { Origin: origin },
         data: { title: 'Layout' },
      })
      const { id } = await created.json()
      // Where the list opens on this window.
      const response = await context.request.post(`/api/documents/${id}/comments`, {
         headers: { Origin: origin },
         data: { body: 'by the edge', mentions: [], anchor: { type: 'world', x: 1150, y: 300 } },
      })
      expect(response.status()).toBe(201)
      const page = await context.newPage()
      await page.goto(`/documents/${id}`)
      const tool = page.getByRole('button', { name: '新增留言 C' })
      const panel = page.getByRole('complementary', { name: '留言面板' })
      const pin = page.getByRole('button', { name: '開啟討論串 1' })
      await expect(pin).toBeVisible()
      expect(await barShapes(page)).toBe(1)

      // The bar's own list button is left for screens where the tool cannot open the list.
      const listButton = page.getByRole('button', { name: '留言討論' })
      await expect(listButton).toBeHidden()
      await page.setViewportSize({ width: 390, height: 800 })
      await expect(listButton).toBeVisible()
      await page.setViewportSize({ width: 1280, height: 720 })

      // With the list unreadable there is no tool, so the button stays to reach the retry.
      const retry = panel.getByRole('button', { name: '重新連線留言' })
      await page.route('**/comments', (route) =>
         route.request().method() === 'GET'
            ? route.fulfill({ status: 503, body: '{}' })
            : route.continue(),
      )
      await page.reload()
      await listButton.click()
      await expect(retry).toBeVisible()
      await page.unroute('**/comments')
      await retry.click()
      await expect(tool).toBeVisible()
      await expect(listButton).toBeHidden()
      // A healthy list has no status line under it.
      await expect(retry).toHaveCount(0)
      await panel.getByRole('button', { name: '關閉留言面板' }).click()

      // A card brings its anchor out from under the list.
      await openCommentList(page)
      await expect(panel).toBeVisible()
      const list = await panel.boundingBox()
      if (!list) throw new Error('Comment list is not visible')
      expect(list.width).toBe(264)
      await panel.locator('.thread-open').click()
      await expect.poll(async () => (await pin.boundingBox())?.x).toBeLessThan(list.x - 40)

      // The tool opens the list, and pressing it again closes both; so does its key.
      await page.getByRole('button', { name: '關閉討論串' }).click()
      await panel.getByRole('button', { name: '關閉留言面板' }).click()
      for (const press of [() => tool.click(), () => page.keyboard.press('c')]) {
         await press()
         await expect(panel).toBeVisible()
         await expect(tool).toHaveAttribute('aria-pressed', 'true')
         await press()
         await expect(panel).toHaveCount(0)
         await expect(tool).toHaveAttribute('aria-pressed', 'false')
      }

      // On a phone the list would cover the canvas, so the tool leaves it closed.
      await page.setViewportSize({ width: 390, height: 800 })
      expect(await barShapes(page)).toBe(1)
      await tool.click()
      await expect(tool).toHaveAttribute('aria-pressed', 'true')
      await expect(panel).toHaveCount(0)
   } finally {
      await context.close()
      await owner.cleanup()
   }
})
