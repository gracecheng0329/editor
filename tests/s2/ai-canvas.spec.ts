import { expect } from '@playwright/test'
import { addNode, selectNode, test } from './canvas-fixtures'

/** The fixture only replaces the AI HTTP provider; canvas writes use the real sync room. */
test('validated AI diagram inserts native bound shapes and one undo removes the batch', async ({
   participants: { alice },
}) => {
   await alice.route('**/ai/chat', async (route) => {
      if (route.request().method() === 'GET')
         await route.fulfill({
            json: { conversation: { id: 'c', documentId: 'd', updatedAt: '' }, messages: [] },
         })
      else if (route.request().method() === 'PATCH')
         await route.fulfill({ json: { artifact: { status: 'inserted' } } })
      else await route.fulfill({ status: 204 })
   })
   await alice.route('**/ai/generate', async (route) => {
      const request = route.request().postDataJSON() as { mode: string }
      const architecture = request.mode === 'architecture'
      await route.fulfill({
         headers: { 'content-type': 'application/json' },
         json: {
            requestId: architecture ? 'architecture-request' : 'flowchart-request',
            message: {
               id: architecture ? 'architecture-message' : 'flowchart-message',
               role: 'assistant',
               content: architecture ? '架構圖草稿' : '流程圖草稿',
               mode: request.mode,
               createdAt: '',
               artifact: {
                  id: architecture
                     ? '123e4567-e89b-12d3-a456-426614174002'
                     : '123e4567-e89b-12d3-a456-426614174000',
                  kind: 'diagram',
                  status: 'ready',
                  sourceRequestId: architecture ? 'architecture-request' : 'flowchart-request',
                  diagram: {
                     nodes: architecture
                        ? [
                             { id: 'client', label: 'Web 客戶端', x: 0, y: 0, kind: 'client' },
                             { id: 'service', label: '訂單 API', x: 260, y: 0, kind: 'service' },
                             {
                                id: 'database',
                                label: '訂單資料庫',
                                x: 520,
                                y: 0,
                                kind: 'database',
                             },
                          ]
                        : [
                             { id: 'start', label: '開始', x: 0, y: 0, shape: 'ellipse' },
                             {
                                id: 'decision',
                                label: '是否通過？',
                                x: 240,
                                y: 0,
                                shape: 'diamond',
                             },
                          ],
                     edges: architecture
                        ? [
                             { from: 'client', to: 'service', label: 'HTTPS' },
                             { from: 'service', to: 'database', label: 'SQL' },
                          ]
                        : [{ from: 'start', to: 'decision', label: '下一步' }],
                  },
               },
            },
         },
      })
   })
   await addNode(alice, 'PREEXISTING')
   await selectNode(alice, 'PREEXISTING')
   await alice.getByRole('button', { name: '開啟 AI 助理' }).click()
   await alice.getByLabel('AI 模式').selectOption('flowchart')
   await alice.getByLabel('畫布附件').selectOption('selection')
   await alice.getByLabel('AI 訊息').fill('建立審核流程')
   await alice.getByRole('button', { name: '送出' }).click()
   await alice.getByRole('button', { name: '插入畫布' }).click()
   await expect(alice.getByRole('button', { name: '已插入' })).toBeDisabled()
   await expect(alice.getByLabel('畫布節點')).toContainText('PREEXISTING')
   await expect(alice.getByLabel('畫布連線')).toContainText('下一步')
   const canvas = alice.locator('.tl-canvas').first()
   await expect(canvas.getByText('開始', { exact: true })).toBeVisible()
   await alice.getByRole('button', { name: '關閉 AI 助理' }).click()
   await alice.getByRole('button', { name: '復原我的操作' }).click()
   await expect(alice.getByRole('button', { name: '重做我的操作' })).toBeEnabled()
   await expect(alice.getByLabel('畫布節點')).toContainText('PREEXISTING')
   await expect(alice.getByLabel('畫布連線')).not.toContainText('下一步')
   await expect(canvas.getByText('開始', { exact: true })).toHaveCount(0)

   await alice.getByRole('button', { name: '開啟 AI 助理' }).click()
   await alice.getByLabel('AI 模式').selectOption('architecture')
   await alice.getByLabel('AI 訊息').fill('建立 Web、API 與資料庫架構')
   await alice.getByRole('button', { name: '送出' }).click()
   await alice.getByRole('button', { name: '插入畫布' }).click()
   await expect(alice.getByLabel('畫布節點')).toContainText('Web 客戶端')
   await expect(alice.getByLabel('畫布節點')).toContainText('訂單 API')
   await expect(alice.getByLabel('畫布連線')).toContainText('訂單 API')
})

test('streamed AI text becomes an editable native canvas shape', async ({
   participants: { alice },
}) => {
   await alice.route('**/ai/chat', async (route) => {
      if (route.request().method() === 'GET')
         await route.fulfill({ json: { conversation: null, messages: [] } })
      else if (route.request().method() === 'PATCH')
         await route.fulfill({ json: { artifact: { status: 'inserted' } } })
      else await route.fulfill({ status: 204 })
   })
   await alice.route('**/ai/generate', async (route) => {
      const requestId = 'text-request'
      const artifactId = '123e4567-e89b-12d3-a456-426614174003'
      const message = {
         id: 'text-message',
         role: 'assistant',
         content: '先驗證輸入，再儲存資料。',
         mode: 'text',
         createdAt: '',
         artifact: {
            id: artifactId,
            kind: 'text',
            status: 'ready',
            text: '先驗證輸入，再儲存資料。',
            sourceRequestId: requestId,
         },
      }
      await route.fulfill({
         headers: { 'content-type': 'text/event-stream; charset=utf-8' },
         body: `event: text-delta\ndata: {"delta":"先驗證輸入，再儲存資料。"}\n\nevent: result\ndata: ${JSON.stringify({ message })}\n\n`,
      })
   })
   await alice.getByRole('button', { name: '開啟 AI 助理' }).click()
   await alice.getByLabel('AI 模式').selectOption('text')
   await alice.getByLabel('AI 訊息').fill('說明建立資料前應做的檢查')
   await alice.getByRole('button', { name: '送出' }).click()
   await expect(alice.getByText('先驗證輸入，再儲存資料。').first()).toBeVisible()
   await alice.getByRole('button', { name: '插入畫布' }).click()
   await expect(alice.getByLabel('畫布文字')).toContainText('先驗證輸入，再儲存資料。')
})

test.describe('AI chat session', () => {
   test.use({ objectPanel: false })

   test('AI chat starts empty on each opening and drops the previous conversation before sending', async ({
      participants: { alice },
   }) => {
      const calls: string[] = []
      await alice.route('**/ai/chat', async (route) => {
         calls.push(route.request().method())
         if (route.request().method() === 'GET')
            await route.fulfill({
               json: {
                  conversation: null,
                  messages: [
                     {
                        id: 'old',
                        role: 'user',
                        content: '上次的訊息',
                        mode: 'text',
                        createdAt: '',
                     },
                  ],
               },
            })
         else await route.fulfill({ status: 204 })
      })
      await alice.route('**/ai/generate', async (route) => {
         calls.push('generate')
         await route.fulfill({
            json: {
               message: {
                  id: `reply-${calls.length}`,
                  role: 'assistant',
                  content: '收到',
                  mode: 'auto',
                  createdAt: '',
               },
            },
         })
      })
      const launcher = alice.getByRole('button', { name: '開啟 AI 助理' })
      const panel = alice.getByRole('complementary', { name: 'AI 助理' })
      const send = async (text: string) => {
         await alice.getByLabel('AI 訊息').fill(text)
         await alice.getByRole('button', { name: '送出' }).click()
         await expect(panel.getByRole('article').getByText(text)).toBeVisible()
         await expect(alice.getByRole('button', { name: '停止' })).toHaveCount(0)
      }

      await launcher.click()
      await expect(
         panel.getByRole('button', { name: '畫一個簡單的三層式網頁服務架構' }),
      ).toBeVisible()
      await send('第一則')
      await send('第二則')
      expect(calls).toEqual(['DELETE', 'generate', 'generate'])

      await alice.getByRole('button', { name: '關閉 AI 助理' }).click()
      await launcher.click()
      await expect(panel.getByRole('article')).toHaveCount(0)
      await send('重開之後')
      expect(calls).toEqual(['DELETE', 'generate', 'generate', 'DELETE', 'generate'])

      await alice.reload()
      await launcher.click()
      await expect(panel.getByRole('article')).toHaveCount(0)
      await send('重新開始')
      expect(calls).toEqual([
         'DELETE',
         'generate',
         'generate',
         'DELETE',
         'generate',
         'DELETE',
         'generate',
      ])
   })
})
