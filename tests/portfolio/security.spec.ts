import { expect, test } from '@playwright/test'
import { evidence, isLocal, target } from './fixtures'

test('deployment smoke: OAuth routing, API and WebSocket origin and anonymous rejection', async ({
   request,
   browser,
}, testInfo) => {
   const documentId = crypto.randomUUID()
   const headers = { Origin: target.appOrigin }
   const workerPath = `${target.workerOrigin}/documents/${documentId}`
   const checks: string[] = []
   const health = await request.get(`${target.workerOrigin}/health`)
   expect(health.status()).toBe(200)
   expect(await health.text()).toBe('ready')
   expect(health.headers()['cache-control']).toContain('no-store')
   checks.push('Worker health')
   const cors = await request.fetch(workerPath, {
      method: 'OPTIONS',
      headers: { ...headers, 'Access-Control-Request-Method': 'GET' },
   })
   expect(cors.status()).toBe(204)
   expect(cors.headers()['access-control-allow-origin']).toBe(target.appOrigin)
   checks.push('Exact CORS origin')
   const denied = await request.post(`${workerPath}/checkpoint`, { headers })
   expect(denied.status()).toBe(401)
   const untrusted = await request.post(`${workerPath}/checkpoint`, {
      headers: { Origin: 'https://untrusted.example' },
   })
   expect(untrusted.status()).toBe(403)
   const websocket = await request.get(`${workerPath}?ticket=invalid&sessionId=portfolio`, {
      headers: {
         ...headers,
         Upgrade: 'websocket',
         Connection: 'Upgrade',
         'Sec-WebSocket-Version': '13',
         'Sec-WebSocket-Key': 'dGhlIHNhbXBsZSBub25jZQ==',
      },
   })
   expect(websocket.status()).toBe(401)
   checks.push('Anonymous checkpoint, untrusted Origin and forged WebSocket rejected')
   for (const control of ['generation', 'alarm', 'failure', 'age']) {
      expect(
         (
            await request.post(`${target.workerOrigin}/__test/documents/${documentId}/${control}`, {
               headers,
            })
         ).status(),
      ).toBe(404)
   }
   checks.push('Unauthenticated test controls unavailable')
   if (!isLocal) {
      expect((await request.get('/g0')).status()).toBe(404)
      const login = await request.get('/auth/login', { maxRedirects: 0 })
      expect([302, 303, 307]).toContain(login.status())
      const auth = new URL(login.headers().location)
      expect(auth.origin).toBe(process.env.S19_SUPABASE_ORIGIN)
      expect(auth.pathname).toBe('/auth/v1/authorize')
      expect(auth.searchParams.get('provider')).toBe('github')
      expect(auth.searchParams.get('redirect_to')).toBe(`${target.appOrigin}/auth/callback`)
      checks.push('Product login targets configured Supabase GitHub provider and callback')
   }
   evidence(testInfo.outputPath('security.json'), browser.version(), {
      completed: true,
      checks,
      workerColo: health.headers()['cf-ray']?.split('-').at(-1) ?? 'local',
      scope: 'Public deployment smoke only; authorized refusal and RLS/Realtime require other suites',
   })
})
