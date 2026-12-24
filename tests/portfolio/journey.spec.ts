import { expect, type WebSocketRoute } from '@playwright/test'
import { addNode, createSharedDocument, evidence, openTools, saved, target, test } from './fixtures'

test('portfolio: create, share, invite, collaborate, reconnect, discuss, preview and restore', async ({
   participants,
   browser,
}, testInfo) => {
   const { contexts, pages, errors } = participants
   const [owner, editor, stale] = pages
   const anonymous = await browser.newContext({ baseURL: target.appOrigin })
   const sockets: WebSocketRoute[][] = [[], []]
   const offline = new Set<number>()
   let completed = false
   try {
      const socketPattern = `${target.workerOrigin.replace(/^http/, 'ws')}/**`
      for (const [index, page] of [editor, stale].entries()) {
         await page.routeWebSocket(socketPattern, (client) => {
            if (offline.has(index)) {
               void client.close()
               return
            }
            const server = client.connectToServer()
            sockets[index].push(client, server)
         })
      }
      const { path, shareLink } = await createSharedDocument(pages)
      await addNode(owner, 'Baseline service')
      await expect(editor.getByLabel('畫布節點')).toContainText('Baseline service', {
         timeout: 2000,
      })
      const viewer = await anonymous.newPage()
      viewer.on('pageerror', (error) => errors.push(error.message))
      await viewer.goto(shareLink)
      await expect(viewer.getByText('觀看者・唯讀', { exact: true }).first()).toBeVisible()
      await expect(viewer.locator('.architecture-node')).toContainText('Baseline service')
      await expect(viewer.getByRole('button', { name: '新增節點', exact: true })).toHaveCount(0)
      await saved(owner)

      offline.add(0)
      await contexts[1].setOffline(true)
      await Promise.all(sockets[0].splice(0).map((socket) => socket.close()))
      await expect(editor.getByLabel('保存狀態')).toHaveText('離線／待同步')
      await addNode(editor, 'Offline service')
      await addNode(owner, 'Online service')
      await expect(editor.getByLabel('保存狀態')).not.toHaveText('已確認持久化')
      offline.delete(0)
      const reconnectStarted = performance.now()
      await contexts[1].setOffline(false)
      await expect(editor.getByLabel('同步狀態')).toHaveText('已連線', { timeout: 10_000 })
      expect(performance.now() - reconnectStarted).toBeLessThanOrEqual(10_000)
      await Promise.all(
         [owner, editor].map(async (page) => {
            await expect(page.getByLabel('畫布節點')).toContainText('Offline service', {
               timeout: 5000,
            })
            await expect(page.getByLabel('畫布節點')).toContainText('Online service', {
               timeout: 5000,
            })
            await saved(page)
         }),
      )

      await Promise.all(
         [owner, editor].map((page) =>
            page.getByRole('button', { name: '留言討論', exact: true }).click(),
         ),
      )
      await Promise.all(
         [owner, editor].map((page) =>
            expect(page.getByText('即時更新已連線', { exact: true })).toBeVisible(),
         ),
      )
      await owner.getByRole('button', { name: '新增留言 C', exact: true }).click()
      await owner.keyboard.press('Enter')
      await owner.getByLabel('留言內容').fill('Review the service boundary')
      await owner.getByRole('button', { name: '送出留言', exact: true }).click()
      const thread = editor
         .locator('.thread-card')
         .filter({ hasText: 'Review the service boundary' })
      await expect(thread).toBeVisible({ timeout: 2000 })
      await thread.locator('.thread-open').click()
      await editor.getByLabel('留言內容').fill('Boundary reviewed')
      await editor.getByRole('button', { name: '送出留言', exact: true }).click()
      await expect(owner.locator('.thread-card')).toContainText('1 則回覆', { timeout: 2000 })
      await thread.getByRole('button', { name: '解決討論', exact: true }).click()
      // A resolved thread leaves the default list.
      await expect(owner.locator('.thread-card')).toHaveCount(0)
      await Promise.all(
         [owner, editor].map((page) =>
            page.getByRole('button', { name: '關閉留言面板', exact: true }).click(),
         ),
      )

      await owner.getByRole('button', { name: '版本歷史', exact: true }).click()
      await owner.getByLabel('里程碑名稱', { exact: true }).fill('Portfolio baseline')
      await owner.getByRole('button', { name: '建立里程碑', exact: true }).click()
      await expect(
         owner.locator('.version-item').filter({ hasText: 'Portfolio baseline' }),
      ).toBeVisible()
      await owner.getByRole('button', { name: '關閉側欄', exact: true }).click()
      await openTools(owner)
      await addNode(owner, 'After milestone')
      await expect(editor.getByLabel('畫布節點')).toContainText('After milestone')
      await Promise.all(pages.map(saved))
      await owner.getByRole('button', { name: '版本歷史', exact: true }).click()
      await owner.locator('.version-item').filter({ hasText: 'Portfolio baseline' }).click()
      await expect(owner.locator('.milestone-preview')).toContainText('Baseline service')
      await expect(owner.locator('.milestone-preview')).not.toContainText('After milestone')
      await expect(editor.getByLabel('畫布節點')).toContainText('After milestone')
      await owner.keyboard.press('Escape')

      offline.add(1)
      await contexts[2].setOffline(true)
      await Promise.all(sockets[1].splice(0).map((socket) => socket.close()))
      await expect(stale.getByLabel('保存狀態')).toHaveText('離線／待同步')
      await addNode(stale, 'Old generation draft')
      await owner.getByRole('button', { name: '還原 Portfolio baseline', exact: true }).click()
      await owner
         .getByRole('dialog', { name: '還原版本' })
         .getByRole('button', { name: '還原', exact: true })
         .click()
      await expect(editor.getByLabel('畫布節點')).not.toContainText('After milestone')
      offline.delete(1)
      await contexts[2].setOffline(false)
      await expect(stale.getByLabel('待同步內容已保留')).toBeVisible()
      await expect(stale.getByLabel('畫布節點')).toContainText('Old generation draft')
      await expect(owner.getByLabel('版本面板')).toContainText('還原前快照')
      await owner.reload()
      await openTools(owner)
      await expect(owner.getByLabel('畫布節點')).toContainText('Baseline service')
      await expect(owner.getByLabel('畫布節點')).not.toContainText('Old generation draft')
      await expect(owner.getByLabel('畫布節點')).not.toContainText('After milestone')
      await saved(owner)
      await owner.getByRole('button', { name: '留言討論', exact: true }).click()
      await owner.getByRole('button', { name: '篩選留言', exact: true }).click()
      await owner.getByRole('button', { name: '已解決', exact: true }).click()
      await owner.locator('.thread-card .thread-open').click()
      await expect(owner.getByRole('dialog', { name: '討論串' })).toContainText('Boundary reviewed')
      expect((await anonymous.request.get(`/api${path}`)).status()).toBe(401)
      expect(errors).toEqual([])
      completed = true
   } finally {
      evidence(testInfo.outputPath('journey.json'), browser.version(), {
         completed,
         errors,
         scope: 'Core journey only; see AC evidence matrix for remaining contracts',
      })
      await anonymous.close()
   }
})
