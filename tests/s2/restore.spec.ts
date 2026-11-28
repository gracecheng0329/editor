import { expect, test } from '@playwright/test'
import { registeredUser } from '../s1/sharing-fixtures'
import { addNode, checkpointRecords, openObjectPanel } from './canvas-fixtures'

const appOrigin = 'http://127.0.0.1:3102'
const workerOrigin = 'http://127.0.0.1:8789'

test('owner restore is durable, idempotent, and rejects stale generations', async ({ browser }) => {
   test.setTimeout(60_000)
   const owner = await registeredUser(false)
   const context = await browser.newContext()
   try {
      await context.addCookies(
         owner.browserCookies().map((cookie) => ({ ...cookie, url: appOrigin })),
      )
      const created = await context.request.post('/api/documents', {
         headers: { Origin: appOrigin },
         data: { title: 'Restore contract' },
      })
      expect(created.status()).toBe(201)
      const document = await created.json()
      const page = await context.newPage()
      await page.goto(`/documents/${document.id}`)
      await openObjectPanel(page)

      const session = await context.request.get(`/api/documents/${document.id}/sync-session`)
      expect(session.status()).toBe(200)
      const { accessToken } = await session.json()
      const authHeaders = {
         Origin: appOrigin,
         Authorization: `Bearer ${accessToken}`,
      }
      const testHeaders = {
         ...authHeaders,
         'X-Test-Control-Secret': process.env.SYNC_TEST_SECRET ?? '',
      }
      const readVersions = async () => {
         const response = await context.request.get(
            `${workerOrigin}/documents/${document.id}/versions`,
            { headers: authHeaders },
         )
         expect(response.status()).toBe(200)
         return (await response.json()) as {
            versions: Array<{ id: string; kind: string }>
            automaticSnapshot: {
               status: string
               retryCount: number
               nextAttemptAt: number | null
            }
         }
      }
      const armFailure = (point: 'automatic-index' | 'pre-restore-index' | 'generation-index') =>
         context.request.post(`${workerOrigin}/__test/documents/${document.id}/failure`, {
            headers: { ...testHeaders, 'Content-Type': 'application/json' },
            data: { point },
         })
      const runAlarm = (force: 'automatic' | 'restore' | 'cleanup') =>
         context.request.post(`${workerOrigin}/__test/documents/${document.id}/alarm`, {
            headers: { ...testHeaders, 'Content-Type': 'application/json' },
            data: { force },
         })
      const ageVersion = (versionId: string, ageMs: number) =>
         context.request.post(`${workerOrigin}/__test/documents/${document.id}/age`, {
            headers: { ...testHeaders, 'Content-Type': 'application/json' },
            data: { versionId, ageMs },
         })
      const baseline = await checkpointRecords(page)
      const versionId = crypto.randomUUID()
      const milestone = await context.request.post(
         `${workerOrigin}/documents/${document.id}/versions`,
         {
            headers: { ...authHeaders, 'Content-Type': 'application/json' },
            data: { name: 'Before changes', operationId: versionId },
         },
      )
      expect(milestone.status(), await milestone.text()).toBe(201)
      expect(
         (await readVersions()).versions.filter((version) => version.kind === 'automatic'),
      ).toHaveLength(0)

      await addNode(page, 'Must be removed by restore')
      await expect(page.getByLabel('保存狀態')).toHaveText('已確認持久化')
      let schedule = (await readVersions()).automaticSnapshot
      expect(schedule.status).toBe('pending')
      expect(schedule.nextAttemptAt).not.toBeNull()
      const firstDueAt = schedule.nextAttemptAt
      await addNode(page, 'Continuous edit')
      await expect(page.getByLabel('保存狀態')).toHaveText('已確認持久化')
      schedule = (await readVersions()).automaticSnapshot
      expect(schedule.nextAttemptAt).toBe(firstDueAt)
      const changed = await checkpointRecords(page)
      expect(changed).not.toEqual(baseline)

      const armedAutomaticFailure = await armFailure('automatic-index')
      expect(armedAutomaticFailure.status()).toBe(200)
      const failedAlarm = await runAlarm('automatic')
      expect(failedAlarm.status()).toBe(200)
      schedule = (await readVersions()).automaticSnapshot
      expect(schedule).toMatchObject({ status: 'retrying', retryCount: 1 })
      expect(schedule.nextAttemptAt).toBeGreaterThan(Date.now())
      expect(
         (await readVersions()).versions.filter((version) => version.kind === 'automatic'),
      ).toHaveLength(0)

      const retryAt = schedule.nextAttemptAt
      const retryRestart = await fetch('http://127.0.0.1:8790/restart', {
         method: 'POST',
         headers: { Authorization: `Bearer ${process.env.SYNC_TEST_SECRET}` },
      })
      expect(retryRestart.status).toBe(200)
      const retryRuntimes = await retryRestart.json()
      expect(retryRuntimes.runtimeId).not.toBe(retryRuntimes.previousRuntimeId)
      schedule = (await readVersions()).automaticSnapshot
      expect(schedule).toMatchObject({ status: 'retrying', retryCount: 1, nextAttemptAt: retryAt })

      const recoveredAlarm = await runAlarm('automatic')
      expect(recoveredAlarm.status()).toBe(200)
      schedule = (await readVersions()).automaticSnapshot
      expect(schedule).toMatchObject({ status: 'saved', retryCount: 0, nextAttemptAt: null })
      expect(
         (await readVersions()).versions.filter((version) => version.kind === 'automatic'),
      ).toHaveLength(1)
      expect((await runAlarm('automatic')).status()).toBe(200)
      expect(
         (await readVersions()).versions.filter((version) => version.kind === 'automatic'),
      ).toHaveLength(1)

      const oldSession = await context.request.post(
         `${workerOrigin}/documents/${document.id}/session`,
         {
            headers: authHeaders,
         },
      )
      expect(oldSession.status()).toBe(200)
      const { ticket: staleTicket } = await oldSession.json()

      const operationId = crypto.randomUUID()
      const command = { versionId, operationId }
      const restore = () =>
         context.request.post(`${workerOrigin}/documents/${document.id}/restore`, {
            headers: { ...authHeaders, 'Content-Type': 'application/json' },
            data: command,
         })
      const armedPreRestoreFailure = await armFailure('pre-restore-index')
      expect(armedPreRestoreFailure.status()).toBe(200)
      const rejectedRestore = await context.request.post(
         `${workerOrigin}/documents/${document.id}/restore`,
         {
            headers: { ...authHeaders, 'Content-Type': 'application/json' },
            data: { versionId, operationId: crypto.randomUUID() },
         },
      )
      expect(rejectedRestore.status()).toBe(409)
      expect(await rejectedRestore.json()).toMatchObject({ error: 'RESTORE_FAILED' })
      expect(await checkpointRecords(page)).toEqual(changed)
      await addNode(page, 'Write after failed restore')
      await expect(page.getByLabel('保存狀態')).toHaveText('已確認持久化')

      const armedGenerationFailure = await armFailure('generation-index')
      expect(armedGenerationFailure.status()).toBe(200)
      const indexFailure = await restore()
      expect(indexFailure.status()).toBe(503)
      expect(await checkpointRecords(page)).toEqual(baseline)
      const restart = await fetch('http://127.0.0.1:8790/restart', {
         method: 'POST',
         headers: { Authorization: `Bearer ${process.env.SYNC_TEST_SECRET}` },
      })
      expect(restart.status).toBe(200)
      const runtimes = await restart.json()
      expect(runtimes.runtimeId).not.toBe(runtimes.previousRuntimeId)

      schedule = (await readVersions()).automaticSnapshot
      expect(schedule).toMatchObject({ status: 'saved', retryCount: 0, nextAttemptAt: null })
      expect(
         (await readVersions()).versions.filter((version) => version.kind === 'automatic'),
      ).toHaveLength(1)

      const restored = await restore()
      expect(restored.status(), await restored.text()).toBe(200)
      const result = await restored.json()
      expect(result).toMatchObject({
         operationId,
         versionId,
         generation: 1,
         status: 'succeeded',
      })
      expect(result.preRestoreVersionId).toMatch(/^[0-9a-f-]{36}$/)
      expect(await checkpointRecords(page)).toEqual(baseline)

      const replay = await restore()
      expect(replay.status(), await replay.text()).toBe(200)
      expect(await replay.json()).toEqual(result)
      const lookup = await context.request.get(
         `${workerOrigin}/documents/${document.id}/restore?operationId=${operationId}`,
         { headers: authHeaders },
      )
      expect(lookup.status()).toBe(200)
      expect(await lookup.json()).toEqual(result)

      const staleWrite = await context.request.get(
         `${workerOrigin}/documents/${document.id}?ticket=${encodeURIComponent(staleTicket)}`,
         { headers: { Origin: appOrigin } },
      )
      expect(staleWrite.status()).toBe(409)
      expect(await staleWrite.json()).toMatchObject({
         code: 'GENERATION_MISMATCH',
         generation: 1,
      })

      expect((await readVersions()).versions).toEqual(
         expect.arrayContaining([
            expect.objectContaining({ id: result.preRestoreVersionId, kind: 'pre-restore' }),
         ]),
      )

      const automaticId = (await readVersions()).versions.find(
         (version) => version.kind === 'automatic',
      )?.id
      expect(automaticId).toBeDefined()
      if (!automaticId) throw new Error('Expected an automatic snapshot')
      const beforeExpiry = await ageVersion(automaticId, 30 * 24 * 60 * 60 * 1000 - 10_000)
      expect(beforeExpiry.status()).toBe(200)
      expect((await runAlarm('cleanup')).status()).toBe(200)
      const stillAvailable = await context.request.get(
         `${workerOrigin}/documents/${document.id}/versions?id=${automaticId}`,
         { headers: authHeaders },
      )
      expect(stillAvailable.status()).toBe(200)
      const expired = await ageVersion(automaticId, 30 * 24 * 60 * 60 * 1000)
      expect(expired.status()).toBe(200)
      expect((await runAlarm('cleanup')).status()).toBe(200)
      const afterCleanup = await readVersions()
      expect(afterCleanup.versions.some((version) => version.id === automaticId)).toBe(false)
      const gone = await context.request.get(
         `${workerOrigin}/documents/${document.id}/versions?id=${automaticId}`,
         { headers: authHeaders },
      )
      const goneBody = await gone.text()
      expect(gone.status(), goneBody).toBe(410)
      expect(JSON.parse(goneBody)).toMatchObject({ error: 'VERSION_GONE' })
   } finally {
      await context.close()
      await owner.cleanup()
   }
})

test('restore reloads an online editor and retains a stale offline editor draft', async ({
   browser,
}) => {
   test.setTimeout(90_000)
   const owner = await registeredUser(true, 'Restore owner')
   const onlineEditor = await registeredUser(true, 'Online editor')
   const offlineEditor = await registeredUser(true, 'Offline editor')
   const ownerContext = await browser.newContext()
   const onlineContext = await browser.newContext()
   const offlineContext = await browser.newContext()
   let offline = false
   const offlineSockets: import('@playwright/test').WebSocketRoute[] = []
   try {
      await Promise.all([
         ownerContext.addCookies(
            owner.browserCookies().map((cookie) => ({ ...cookie, url: appOrigin })),
         ),
         onlineContext.addCookies(
            onlineEditor.browserCookies().map((cookie) => ({ ...cookie, url: appOrigin })),
         ),
         offlineContext.addCookies(
            offlineEditor.browserCookies().map((cookie) => ({ ...cookie, url: appOrigin })),
         ),
      ])
      const created = await ownerContext.request.post('/api/documents', {
         headers: { Origin: appOrigin },
         data: { title: 'Collaborative restore contract' },
      })
      expect(created.status()).toBe(201)
      const document = (await created.json()) as { id: string }
      for (const editor of [onlineEditor, offlineEditor]) {
         const granted = await ownerContext.request.post(`/api/documents/${document.id}/editors`, {
            headers: { Origin: appOrigin },
            data: { userId: editor.id },
         })
         expect(granted.status()).toBe(200)
      }

      const ownerPage = await ownerContext.newPage()
      const onlinePage = await onlineContext.newPage()
      const offlinePage = await offlineContext.newPage()
      await offlinePage.routeWebSocket(`${workerOrigin}/**`, (client) => {
         if (offline) {
            void client.close()
            return
         }
         const server = client.connectToServer()
         offlineSockets.push(client, server)
      })
      await Promise.all([
         ownerPage.goto(`/documents/${document.id}`),
         onlinePage.goto(`/documents/${document.id}`),
         offlinePage.goto(`/documents/${document.id}`),
      ])
      await Promise.all([
         openObjectPanel(ownerPage),
         openObjectPanel(onlinePage),
         openObjectPanel(offlinePage),
      ])
      await Promise.all([
         expect(ownerPage.getByLabel('保存狀態')).toHaveText('已確認持久化'),
         expect(onlinePage.getByLabel('保存狀態')).toHaveText('已確認持久化'),
         expect(offlinePage.getByLabel('保存狀態')).toHaveText('已確認持久化'),
      ])

      await addNode(ownerPage, 'Restore target')
      await expect(onlinePage.getByLabel('畫布節點')).toContainText('Restore target')
      await expect(offlinePage.getByLabel('畫布節點')).toContainText('Restore target')
      await expect(ownerPage.getByLabel('保存狀態')).toHaveText('已確認持久化')
      const session = await ownerContext.request.get(`/api/documents/${document.id}/sync-session`)
      expect(session.status()).toBe(200)
      const { accessToken } = await session.json()
      const authHeaders = { Origin: appOrigin, Authorization: `Bearer ${accessToken}` }
      const versionId = crypto.randomUUID()
      const milestone = await ownerContext.request.post(
         `${workerOrigin}/documents/${document.id}/versions`,
         {
            headers: { ...authHeaders, 'Content-Type': 'application/json' },
            data: { name: 'Restore target', operationId: versionId },
         },
      )
      expect(milestone.status(), await milestone.text()).toBe(201)

      const ownerCheckpoint = await checkpointRecords(ownerPage)
      const editorSession = await onlineContext.request.get(
         `/api/documents/${document.id}/sync-session`,
      )
      expect(editorSession.status()).toBe(200)
      const { accessToken: editorAccessToken } = await editorSession.json()
      const editorRestore = await onlineContext.request.post(
         `${workerOrigin}/documents/${document.id}/restore`,
         {
            headers: {
               Origin: appOrigin,
               Authorization: `Bearer ${editorAccessToken}`,
               'Content-Type': 'application/json',
            },
            data: { versionId, operationId: crypto.randomUUID() },
         },
      )
      expect(editorRestore.status()).toBe(403)

      const share = await owner.client.rpc('set_document_share', {
         target_id: document.id,
         enable: true,
      })
      expect(share.error).toBeNull()
      const viewerRestore = await ownerContext.request.post(
         `${workerOrigin}/documents/${document.id}/restore`,
         {
            headers: {
               Origin: appOrigin,
               'X-Share-Token': share.data.token,
               'Content-Type': 'application/json',
            },
            data: { versionId, operationId: crypto.randomUUID() },
         },
      )
      expect(viewerRestore.status()).toBe(403)
      expect(await checkpointRecords(ownerPage)).toEqual(ownerCheckpoint)

      const separateDocumentResponse = await ownerContext.request.post('/api/documents', {
         headers: { Origin: appOrigin },
         data: { title: 'Separate restore target' },
      })
      expect(separateDocumentResponse.status()).toBe(201)
      const separateDocument = (await separateDocumentResponse.json()) as { id: string }
      const separateSession = await ownerContext.request.get(
         `/api/documents/${separateDocument.id}/sync-session`,
      )
      expect(separateSession.status()).toBe(200)
      const { accessToken: separateAccessToken } = await separateSession.json()
      const crossDocumentRestore = await ownerContext.request.post(
         `${workerOrigin}/documents/${separateDocument.id}/restore`,
         {
            headers: {
               Origin: appOrigin,
               Authorization: `Bearer ${separateAccessToken}`,
               'Content-Type': 'application/json',
            },
            data: { versionId, operationId: crypto.randomUUID() },
         },
      )
      expect(crossDocumentRestore.status()).toBe(404)
      const separateTicket = await ownerContext.request.post(
         `${workerOrigin}/documents/${separateDocument.id}/session`,
         { headers: { Origin: appOrigin, Authorization: `Bearer ${separateAccessToken}` } },
      )
      expect(separateTicket.status()).toBe(200)
      expect(await separateTicket.json()).toMatchObject({ generation: 0 })

      await addNode(onlinePage, 'Online change to remove')
      await expect(ownerPage.getByLabel('畫布節點')).toContainText('Online change to remove')
      await expect(offlinePage.getByLabel('畫布節點')).toContainText('Online change to remove')
      await expect(onlinePage.getByLabel('保存狀態')).toHaveText('已確認持久化')
      await expect(ownerPage.getByLabel('保存狀態')).toHaveText('已確認持久化')

      offline = true
      await offlineContext.setOffline(true)
      await Promise.all(offlineSockets.splice(0).map((socket) => socket.close()))
      await expect(offlinePage.getByLabel('保存狀態')).toHaveText('離線／待同步')
      await addNode(offlinePage, 'Offline old generation')
      await expect(offlinePage.getByLabel('畫布節點')).toContainText('Offline old generation')
      await expect(offlinePage.getByLabel('保存狀態')).toHaveText('離線／待同步')

      const operationId = crypto.randomUUID()
      const restored = await ownerContext.request.post(
         `${workerOrigin}/documents/${document.id}/restore`,
         {
            headers: { ...authHeaders, 'Content-Type': 'application/json' },
            data: { versionId, operationId },
         },
      )
      expect(restored.status(), await restored.text()).toBe(200)
      expect(await restored.json()).toMatchObject({ generation: 1, status: 'succeeded' })

      await expect(ownerPage.getByLabel('畫布節點')).toContainText('Restore target', {
         timeout: 15_000,
      })
      await expect(ownerPage.getByLabel('畫布節點')).not.toContainText('Online change to remove', {
         timeout: 15_000,
      })
      await expect(onlinePage.getByLabel('畫布節點')).toContainText('Restore target', {
         timeout: 15_000,
      })
      await expect(onlinePage.getByLabel('畫布節點')).not.toContainText('Online change to remove', {
         timeout: 15_000,
      })

      offline = false
      await offlineContext.setOffline(false)
      await expect(offlinePage.getByLabel('待同步內容已保留')).toBeVisible({ timeout: 15_000 })
      await expect(offlinePage.getByLabel('畫布節點')).toContainText('Offline old generation')
      const authoritative = await checkpointRecords(ownerPage)
      expect(
         Object.values(authoritative).some(
            (record) =>
               record.typeName === 'shape' &&
               record.type === 'architecture-node' &&
               record.props.title === 'Offline old generation',
         ),
      ).toBe(false)
      await expect(
         offlinePage.getByRole('button', { name: '捨棄待同步內容並重新載入' }),
      ).toBeVisible()
   } finally {
      await Promise.all([ownerContext.close(), onlineContext.close(), offlineContext.close()])
      await Promise.all([owner.cleanup(), onlineEditor.cleanup(), offlineEditor.cleanup()])
   }
})

test('milestone retention rejects the fifty-first version without evicting older milestones', async ({
   browser,
}) => {
   test.setTimeout(90_000)
   const owner = await registeredUser(false, 'Milestone quota owner')
   const context = await browser.newContext()
   try {
      await context.addCookies(
         owner.browserCookies().map((cookie) => ({ ...cookie, url: appOrigin })),
      )
      const created = await context.request.post('/api/documents', {
         headers: { Origin: appOrigin },
         data: { title: 'Milestone quota contract' },
      })
      expect(created.status()).toBe(201)
      const document = (await created.json()) as { id: string }
      const session = await context.request.get(`/api/documents/${document.id}/sync-session`)
      expect(session.status()).toBe(200)
      const { accessToken } = await session.json()
      const headers = {
         Origin: appOrigin,
         Authorization: `Bearer ${accessToken}`,
         'Content-Type': 'application/json',
      }

      for (let index = 1; index <= 50; index += 1) {
         const milestone = await context.request.post(
            `${workerOrigin}/documents/${document.id}/versions`,
            {
               headers,
               data: { name: `Milestone ${index}`, operationId: crypto.randomUUID() },
            },
         )
         expect(milestone.status(), `milestone ${index}: ${await milestone.text()}`).toBe(201)
      }
      const overflow = await context.request.post(
         `${workerOrigin}/documents/${document.id}/versions`,
         {
            headers,
            data: { name: 'Milestone 51', operationId: crypto.randomUUID() },
         },
      )
      expect(overflow.status()).toBe(409)
      expect(await overflow.json()).toMatchObject({ error: 'VERSION_LIMIT' })
      const list = await context.request.get(`${workerOrigin}/documents/${document.id}/versions`, {
         headers,
      })
      expect(list.status()).toBe(200)
      expect(
         (await list.json()).versions.filter(
            (version: { kind: string }) => version.kind === 'milestone',
         ),
      ).toHaveLength(50)
   } finally {
      await context.close()
      await owner.cleanup()
   }
})

test('pre-restore snapshots protect the full quota until the seven-day boundary', async ({
   browser,
}) => {
   test.setTimeout(120_000)
   const owner = await registeredUser(false, 'Pre-restore quota owner')
   const context = await browser.newContext()
   try {
      await context.addCookies(
         owner.browserCookies().map((cookie) => ({ ...cookie, url: appOrigin })),
      )
      const created = await context.request.post('/api/documents', {
         headers: { Origin: appOrigin },
         data: { title: 'Pre-restore quota contract' },
      })
      expect(created.status()).toBe(201)
      const document = (await created.json()) as { id: string }
      const session = await context.request.get(`/api/documents/${document.id}/sync-session`)
      expect(session.status()).toBe(200)
      const { accessToken } = await session.json()
      const authHeaders = { Origin: appOrigin, Authorization: `Bearer ${accessToken}` }
      const versionId = crypto.randomUUID()
      const milestone = await context.request.post(
         `${workerOrigin}/documents/${document.id}/versions`,
         {
            headers: { ...authHeaders, 'Content-Type': 'application/json' },
            data: { name: 'Stable restore target', operationId: versionId },
         },
      )
      expect(milestone.status(), await milestone.text()).toBe(201)

      const restore = (operationId: string) =>
         context.request.post(`${workerOrigin}/documents/${document.id}/restore`, {
            headers: { ...authHeaders, 'Content-Type': 'application/json' },
            data: { versionId, operationId },
         })
      for (let index = 0; index < 50; index += 1) {
         const restored = await restore(crypto.randomUUID())
         expect(restored.status(), `restore ${index + 1}: ${await restored.text()}`).toBe(200)
      }

      const readVersions = async () => {
         const response = await context.request.get(
            `${workerOrigin}/documents/${document.id}/versions`,
            { headers: authHeaders },
         )
         expect(response.status()).toBe(200)
         return (await response.json()) as {
            versions: Array<{ id: string; kind: string; createdAt: string }>
         }
      }
      const preRestore = (await readVersions()).versions.filter(
         (version) => version.kind === 'pre-restore',
      )
      expect(preRestore).toHaveLength(50)
      const blockedAtSevenDaysMinus = await restore(crypto.randomUUID())
      expect(blockedAtSevenDaysMinus.status()).toBe(409)
      expect(await blockedAtSevenDaysMinus.json()).toMatchObject({ error: 'VERSION_LIMIT' })
      const currentSession = await context.request.post(
         `${workerOrigin}/documents/${document.id}/session`,
         { headers: authHeaders },
      )
      expect(currentSession.status()).toBe(200)
      expect(await currentSession.json()).toMatchObject({ generation: 50 })

      for (const version of preRestore) {
         const age = await context.request.post(
            `${workerOrigin}/__test/documents/${document.id}/age`,
            {
               headers: {
                  ...authHeaders,
                  'Content-Type': 'application/json',
                  'X-Test-Control-Secret': process.env.SYNC_TEST_SECRET ?? '',
               },
               data: { versionId: version.id, ageMs: 7 * 24 * 60 * 60 * 1000 - 10_000 },
            },
         )
         expect(age.status()).toBe(200)
      }
      const stillProtected = await restore(crypto.randomUUID())
      expect(stillProtected.status()).toBe(409)
      expect(await stillProtected.json()).toMatchObject({ error: 'VERSION_LIMIT' })

      preRestore.sort(
         (left, right) =>
            Date.parse(left.createdAt) - Date.parse(right.createdAt) ||
            left.id.localeCompare(right.id),
      )
      const oldest = preRestore[0]
      expect(oldest).toBeDefined()
      if (!oldest) throw new Error('Expected a pre-restore snapshot')
      const atBoundary = await context.request.post(
         `${workerOrigin}/__test/documents/${document.id}/age`,
         {
            headers: {
               ...authHeaders,
               'Content-Type': 'application/json',
               'X-Test-Control-Secret': process.env.SYNC_TEST_SECRET ?? '',
            },
            data: { versionId: oldest.id, ageMs: 7 * 24 * 60 * 60 * 1000 },
         },
      )
      expect(atBoundary.status()).toBe(200)
      const recovered = await restore(crypto.randomUUID())
      expect(recovered.status(), await recovered.text()).toBe(200)
      const afterBoundary = (await readVersions()).versions.filter(
         (version) => version.kind === 'pre-restore',
      )
      expect(afterBoundary).toHaveLength(50)
      expect(afterBoundary.some((version) => version.id === oldest.id)).toBe(false)
      const cleaned = await context.request.get(
         `${workerOrigin}/documents/${document.id}/versions?id=${oldest.id}`,
         { headers: authHeaders },
      )
      expect(cleaned.status()).toBe(410)
      expect(await cleaned.json()).toMatchObject({ error: 'VERSION_GONE' })
   } finally {
      await context.close()
      await owner.cleanup()
   }
})

test('automatic retention evicts the oldest snapshot at the one-hundred-version limit', async ({
   browser,
}) => {
   test.setTimeout(120_000)
   const owner = await registeredUser(false, 'Automatic quota owner')
   const context = await browser.newContext()
   try {
      await context.addCookies(
         owner.browserCookies().map((cookie) => ({ ...cookie, url: appOrigin })),
      )
      const created = await context.request.post('/api/documents', {
         headers: { Origin: appOrigin },
         data: { title: 'Automatic quota contract' },
      })
      expect(created.status()).toBe(201)
      const document = (await created.json()) as { id: string }
      const page = await context.newPage()
      await page.goto(`/documents/${document.id}`)
      await openObjectPanel(page)
      const session = await context.request.get(`/api/documents/${document.id}/sync-session`)
      expect(session.status()).toBe(200)
      const { accessToken } = await session.json()
      const authHeaders = { Origin: appOrigin, Authorization: `Bearer ${accessToken}` }
      const testHeaders = {
         ...authHeaders,
         'X-Test-Control-Secret': process.env.SYNC_TEST_SECRET ?? '',
         'Content-Type': 'application/json',
      }
      const runAutomaticSnapshot = () =>
         context.request.post(`${workerOrigin}/__test/documents/${document.id}/alarm`, {
            headers: testHeaders,
            data: { force: 'automatic' },
         })
      const readVersions = async () => {
         const response = await context.request.get(
            `${workerOrigin}/documents/${document.id}/versions`,
            { headers: authHeaders },
         )
         expect(response.status()).toBe(200)
         return (await response.json()) as {
            versions: Array<{
               id: string
               kind: string
               createdAt: string
               revision: number
               generation: number
            }>
            automaticSnapshot: { status: string; coveredRevision: number }
         }
      }

      await addNode(page, 'Accepted content')
      await expect(page.getByLabel('畫布節點')).toContainText('Accepted content')
      await expect(page.getByLabel('保存狀態')).toHaveText('已確認持久化')
      const firstSnapshot = await runAutomaticSnapshot()
      expect(firstSnapshot.status()).toBe(200)

      const bumpGeneration = () =>
         context.request.post(`${workerOrigin}/__test/documents/${document.id}/generation`, {
            headers: {
               ...authHeaders,
               'X-Test-Control-Secret': process.env.SYNC_TEST_SECRET ?? '',
            },
         })
      for (let generation = 1; generation < 100; generation += 1) {
         const bumped = await bumpGeneration()
         expect(bumped.status()).toBe(200)
         const snapshot = await runAutomaticSnapshot()
         expect(snapshot.status(), `generation ${generation}: ${await snapshot.text()}`).toBe(200)
      }

      const before = await readVersions()
      const automaticBefore = before.versions.filter((version) => version.kind === 'automatic')
      expect(automaticBefore).toHaveLength(100)
      const oldest = automaticBefore.sort(
         (left, right) =>
            Date.parse(left.createdAt) - Date.parse(right.createdAt) ||
            left.id.localeCompare(right.id),
      )[0]
      expect(oldest).toBeDefined()
      if (!oldest) throw new Error('Expected one hundred automatic snapshots')

      const bumped = await bumpGeneration()
      expect(bumped.status()).toBe(200)
      const finalSnapshot = await runAutomaticSnapshot()
      expect(finalSnapshot.status()).toBe(200)

      const after = await readVersions()
      const automaticAfter = after.versions.filter((version) => version.kind === 'automatic')
      expect(automaticAfter).toHaveLength(100)
      expect(automaticAfter.some((version) => version.id === oldest.id)).toBe(false)
      expect(after.automaticSnapshot.status).toBe('saved')
      expect(Math.max(...automaticAfter.map((version) => version.generation))).toBeGreaterThan(
         Math.max(...automaticBefore.map((version) => version.generation)),
      )
   } finally {
      await context.close()
      await owner.cleanup()
   }
})
