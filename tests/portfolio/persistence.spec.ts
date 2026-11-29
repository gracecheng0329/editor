import { expect } from '@playwright/test'
import { addNode, canvasState, createSharedDocument, openTools, saved, test } from './fixtures'

test('reloaded peers retain the same canvas objects regardless of list insertion order', async ({
   participants,
}) => {
   const { pages } = participants
   await createSharedDocument(pages)
   for (let index = 0; index < 24; index++) await addNode(pages[0], `Persisted service ${index}`)
   await pages[0]
      .getByLabel('連線起點', { exact: true })
      .selectOption({ label: 'Persisted service 0' })
   await pages[0]
      .getByLabel('連線終點', { exact: true })
      .selectOption({ label: 'Persisted service 1' })
   await pages[0].getByRole('button', { name: '新增連線', exact: true }).click()
   await saved(pages[0])
   const reference = await canvasState(pages[0])
   expect(reference[0]).toHaveLength(24)
   expect(reference[1]).toHaveLength(1)
   await Promise.all(
      pages.map(async (page) => {
         await page.reload()
         await openTools(page)
         await expect.poll(() => canvasState(page)).toEqual(reference)
         await saved(page)
      }),
   )
   expect(participants.errors).toEqual([])
})
