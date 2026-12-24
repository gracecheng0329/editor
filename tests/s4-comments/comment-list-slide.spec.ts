import { expect, type Page, test } from '@playwright/test'
import { registeredUser } from '../s1/sharing-fixtures'

/** Resolves the selected card and follows the top edge of the card under it, frame by frame. */
const resolveAndTrack = (page: Page, body: string) =>
   page.evaluate(async (text) => {
      const cards = [...document.querySelectorAll<HTMLElement>('.comment-panel .thread-card')]
      const below = cards.find((card) => card.textContent?.includes(text))
      const button = document.querySelector<HTMLButtonElement>('.comment-panel .thread-resolve')
      if (!below || !button) throw new Error('Nothing to resolve or to follow')
      const tops = [below.getBoundingClientRect().top]
      button.click()
      for (let frame = 0; frame < 40; frame++) {
         await new Promise(requestAnimationFrame)
         tops.push(below.getBoundingClientRect().top)
      }
      return tops
   }, body)

test('cards under a resolved one slide up, unless motion is reduced', async ({ browser }) => {
   const owner = await registeredUser(true, 'Slide owner')
   const origin = 'http://127.0.0.1:3103'
   const context = await browser.newContext()
   try {
      await context.addCookies(owner.browserCookies().map((cookie) => ({ ...cookie, url: origin })))
      const created = await context.request.post('/api/documents', {
         headers: { Origin: origin },
         data: { title: 'Slide' },
      })
      const { id } = await created.json()
      for (const body of ['third', 'second', 'first'])
         await context.request.post(`/api/documents/${id}/comments`, {
            headers: { Origin: origin },
            data: { body, anchor: { type: 'world', x: 400, y: 300 } },
         })
      const page = await context.newPage()
      await page.goto(`/documents/${id}`)
      await page.getByRole('button', { name: '留言討論' }).click()
      const panel = page.getByRole('complementary', { name: '留言面板' })
      const select = (body: string) =>
         panel.locator('.thread-open').filter({ hasText: body }).click()

      await select('first')
      const slid = await resolveAndTrack(page, 'second')
      await expect(panel.locator('.thread-card')).toHaveCount(2)
      const [from, to] = [slid[0], slid[slid.length - 1]]
      expect(from - to).toBeGreaterThan(50)
      expect(slid.filter((top) => top < from - 2 && top > to + 2).length).toBeGreaterThan(2)

      await page.emulateMedia({ reducedMotion: 'reduce' })
      await select('second')
      const jumped = await resolveAndTrack(page, 'third')
      const [start, end] = [jumped[0], jumped[jumped.length - 1]]
      expect(start - end).toBeGreaterThan(50)
      expect(jumped.filter((top) => top < start - 2 && top > end + 2)).toEqual([])
   } finally {
      await context.close()
      await owner.cleanup()
   }
})
