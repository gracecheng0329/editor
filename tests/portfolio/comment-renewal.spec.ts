import { expect } from '@playwright/test'
import { openCommentList } from '../comment-list'
import { createSharedDocument, target, test } from './fixtures'

test.use({ sessionCount: 5 })
test('five discussion sessions receive concurrent comments before and after ticket renewal', async ({
   participants,
}) => {
   const { pages, contexts } = participants
   const tickets = pages.map(() => 0)
   pages.forEach((page, index) => {
      page.on('response', (response) => {
         if (response.url().endsWith('/comments/ticket') && response.status() === 200)
            tickets[index]++
      })
   })
   const { path } = await createSharedDocument(pages)
   await Promise.all(
      pages.map(async (page) => {
         await openCommentList(page)
         await expect(page.getByText('即時更新已連線', { exact: true })).toBeVisible()
      }),
   )
   const sendRound = async (round: string) => {
      await Promise.all(
         contexts.map(async (context, session) => {
            const body = `Concurrent comments ${round} ${session}`
            const sent = performance.now()
            const response = await context.request.post(`/api${path}/comments`, {
               headers: { Origin: target.appOrigin },
               data: { body, anchor: { type: 'world', x: session, y: 0 } },
            })
            expect(response.status()).toBe(201)
            await Promise.all(
               pages.map((page) =>
                  expect(
                     page.locator('.comment-message').getByText(body, { exact: true }),
                  ).toBeVisible({ timeout: Math.max(1, 2000 - (performance.now() - sent)) }),
               ),
            )
         }),
      )
   }
   await sendRound('initial')
   await expect.poll(() => tickets.every((count) => count >= 2), { timeout: 30_000 }).toBe(true)
   await sendRound('renewed')
   expect(participants.errors).toEqual([])
})
