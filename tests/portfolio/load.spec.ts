import { expect, type Page } from '@playwright/test'
import { assessLoad } from '../../scripts/portfolio-acceptance.mjs'
import { openCommentList } from '../comment-list'
import {
   addNode,
   canvasState,
   createSharedDocument,
   evidence,
   openTools,
   saved,
   target,
   test,
} from './fixtures'

type Sample = { session: number; round: number; startedMs: number; visibleMs: number }
const drawStroke = async (page: Page, index: number) => {
   const bounds = await page.locator('.tl-canvas').first().boundingBox()
   if (!bounds) throw new Error('Canvas drawing surface is unavailable')
   const x = bounds.x + 420 + (index % 10) * 20
   const y = bounds.y + 160 + Math.floor(index / 10) * 20
   await page.mouse.move(x, y)
   await page.mouse.down()
   await page.mouse.move(x + 15, y + 10, { steps: 2 })
   await page.mouse.up()
}

test.use({ sessionCount: 5 })
test('AC-15 portfolio: five Chromium sessions, 500 objects, five minutes and live comments', async ({
   participants,
   browser,
}, testInfo) => {
   test.skip(
      process.env.S19_LOAD !== '1',
      'Explicit full workload: S19_LOAD=1; no reduced benchmark',
   )
   test.setTimeout(900_000)
   const { pages, contexts, errors } = participants
   const result = {
      operationWindowMs: 0,
      operations: [] as Sample[],
      comments: [] as Sample[],
      convergenceMs: Number.POSITIVE_INFINITY,
      reloaded: false,
      errors,
   }
   let completed = false
   try {
      const { path } = await createSharedDocument(pages)
      const author = pages[0]
      for (let index = 0; index < 300; index++) await addNode(author, `Load node ${index}`)
      for (let index = 0; index < 100; index++) {
         await author
            .getByLabel('連線起點', { exact: true })
            .selectOption({ label: `Load node ${index}` })
         await author
            .getByLabel('連線終點', { exact: true })
            .selectOption({ label: `Load node ${index + 100}` })
         await author.getByRole('button', { name: '新增連線', exact: true }).click()
      }
      await author.getByRole('button', { name: '自由手繪工具', exact: true }).click()
      for (let index = 0; index < 100; index++) await drawStroke(author, index)
      await Promise.all(
         pages.map(async (page, index) => {
            await expect(page.getByLabel('畫布節點').getByRole('listitem')).toHaveCount(300)
            await expect(page.getByLabel('畫布連線').getByRole('listitem')).toHaveCount(100)
            await expect(page.getByLabel('畫布筆畫').getByRole('listitem')).toHaveCount(100)
            // Before the selection, which the helper's Escape would clear.
            await openCommentList(page)
            await page.getByRole('button', { name: `選取 Load node ${index}`, exact: true }).click()
            await saved(page)
            await expect(page.getByText('即時更新已連線', { exact: true })).toBeVisible()
         }),
      )
      console.info('AC-15: 500 objects ready; starting the full 300-second window')
      const started = performance.now()
      let lastMutation = started
      const observations: Promise<void>[] = []
      for (let round = 0; round < 300; round++) {
         const delay = started + round * 1000 - performance.now()
         if (delay > 0) await new Promise((resolve) => setTimeout(resolve, delay))
         if (performance.now() - started >= 300_000) break
         const work = pages
            .map(async (page, session) => {
               const sent = performance.now()
               const sample = {
                  session,
                  round,
                  startedMs: sent - started,
                  visibleMs: Number.POSITIVE_INFINITY,
               }
               result.operations.push(sample)
               const x = 2000 + round * 10 + session
               await page.getByLabel('物件 x', { exact: true }).fill(String(x))
               lastMutation = performance.now()
               await Promise.all(
                  pages
                     .filter((peer) => peer !== page)
                     .map((peer) =>
                        expect(
                           peer.getByRole('button', {
                              name: `選取 Load node ${session}`,
                              exact: true,
                           }),
                        ).toContainText(`x:${x},`, {
                           timeout: Math.max(1, 2000 - (performance.now() - sent)),
                        }),
                     ),
               )
               sample.visibleMs = performance.now() - sent
            })
            .concat(
               round % 10 === 0
                  ? contexts.map(async (context, session) => {
                       const sent = performance.now()
                       const sample = {
                          session,
                          round,
                          startedMs: sent - started,
                          visibleMs: Number.POSITIVE_INFINITY,
                       }
                       result.comments.push(sample)
                       const body = `Portfolio load session ${session} round ${round}`
                       const response = await context.request.post(`/api${path}/comments`, {
                          headers: { Origin: target.appOrigin },
                          data: { body, anchor: { type: 'world', x: session, y: round } },
                       })
                       expect(response.status()).toBe(201)
                       lastMutation = performance.now()
                       await Promise.all(
                          pages.map((page) =>
                             expect(
                                page.locator('.comment-message').getByText(body, { exact: true }),
                             ).toBeVisible({
                                timeout: Math.max(1, 2000 - (performance.now() - sent)),
                             }),
                          ),
                       )
                       sample.visibleMs = performance.now() - sent
                    })
                  : [],
            )
         observations.push(
            ...work.map((observation, index) =>
               observation.catch(() => {
                  errors.push(
                     `Round ${round}, ${index < 5 ? 'canvas' : 'comment'} session ${index % 5}: deadline or service contract failed`,
                  )
               }),
            ),
         )
         if (round % 60 === 59) console.info(`AC-15: ${round + 1}/300 rounds observed`)
      }
      const remaining = started + 300_000 - performance.now()
      if (remaining > 0) await new Promise((resolve) => setTimeout(resolve, remaining))
      result.operationWindowMs = performance.now() - started
      await Promise.all(observations)
      const stopped = lastMutation
      const reference = await canvasState(pages[0])
      await Promise.all(
         pages.map(async (page) => {
            await expect
               .poll(() => canvasState(page), {
                  timeout: Math.max(1, 5000 - (performance.now() - stopped)),
               })
               .toEqual(reference)
            await expect(page.locator('.thread-card')).toHaveCount(150, {
               timeout: Math.max(1, 5000 - (performance.now() - stopped)),
            })
         }),
      )
      result.convergenceMs = performance.now() - stopped
      await Promise.all(pages.map(saved))
      await Promise.all(
         pages.map(async (page) => {
            await page.reload()
            await openTools(page)
            await expect.poll(() => canvasState(page)).toEqual(reference)
            await saved(page)
            await openCommentList(page)
            await expect(page.locator('.thread-card')).toHaveCount(150)
         }),
      )
      result.reloaded = true
      expect(assessLoad(result)).toEqual([])
      completed = true
   } finally {
      evidence(testInfo.outputPath('load.json'), browser.version(), {
         completed,
         ...result,
         failures: assessLoad(result),
         workload: {
            sessions: 5,
            identities: 2,
            nodes: 300,
            connections: 100,
            strokes: 100,
            durationSeconds: 300,
         },
         commentObservation: 'public API writes; actual discussion DOM in all five contexts',
      })
   }
})
