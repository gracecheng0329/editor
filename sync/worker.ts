import { DurableObject } from 'cloudflare:workers'
import { DurableObjectSqliteSyncWrapper, SQLiteSyncStorage, TLSocketRoom } from '@tldraw/sync-core'
import type { TLRecord } from '@tldraw/tlschema'
import { canvasSchema } from '../packages/canvas/schema'

type Env = {
   ROOMS: DurableObjectNamespace<CanvasRoom>
   SUPABASE_URL: string
   SUPABASE_ANON_KEY: string
   SUPABASE_SERVICE_ROLE_KEY: string
   APP_ORIGIN: string
   ROOM_SIGNING_SECRET: string
   VERSION_SIGNING_KEY_ID: 'local' | 'acceptance' | 'production'
   VERSION_SIGNING_SECRET: string
   TEST_CONTROL_SECRET?: string
   SESSION_LEASE_MS?: string
}
type Access = {
   userId: string
   role: 'owner' | 'editor' | 'viewer'
   expiresAt: number
   roomId: string
   documentId: string
   generation: number
}
const noStore = { 'Cache-Control': 'private, no-store' }
const maxSessionLeaseMs = 60000
const automaticSnapshotDelayMs = 120000
const automaticRetryDelaysMs = [10000, 30000, 60000, 120000, 300000]
const versionRetentionMs = 30 * 24 * 60 * 60 * 1000
const preRestoreProtectionMs = 7 * 24 * 60 * 60 * 1000
const cleanupIntervalMs = 24 * 60 * 60 * 1000
const sessionLeaseMs = (env: Env) => {
   const configured = Number(env.SESSION_LEASE_MS)
   return Number.isFinite(configured) && configured > 0
      ? Math.min(configured, maxSessionLeaseMs)
      : maxSessionLeaseMs
}
const authorizeShare = async (
   request: Request,
   env: Env,
   documentId: string,
): Promise<Access | Response> => {
   const token = request.headers.get('X-Share-Token')
   if (!token || !/^[A-Za-z0-9_-]{43}$/.test(token))
      return new Response('Not found', { status: 404 })
   const response = await fetch(`${env.SUPABASE_URL}/rest/v1/rpc/resolve_document_share_room`, {
      method: 'POST',
      headers: {
         apikey: env.SUPABASE_ANON_KEY,
         Authorization: `Bearer ${env.SUPABASE_ANON_KEY}`,
         'Content-Type': 'application/json',
      },
      body: JSON.stringify({ share_token: token }),
   })
   if (!response.ok) return new Response('Authorization unavailable', { status: 503 })
   const room: {
      id?: string
      room_id?: string
   } | null = await response.json()
   if (
      !room ||
      room.id !== documentId ||
      typeof room.room_id !== 'string' ||
      !/^[0-9a-f-]{36}$/.test(room.room_id)
   )
      return new Response('Not found', { status: 404 })
   return {
      userId: crypto.randomUUID(),
      role: 'viewer',
      expiresAt: Date.now() + sessionLeaseMs(env),
      roomId: room.room_id,
      documentId,
      generation: 0,
   }
}
const authorize = async (
   request: Request,
   env: Env,
   documentId: string,
): Promise<Access | Response> => {
   if (request.headers.has('X-Share-Token')) return authorizeShare(request, env, documentId)
   const token = request.headers.get('Authorization')?.replace(/^Bearer /, '')
   if (!token || token.length > 8192) return new Response('Unauthorized', { status: 401 })
   const headers = { apikey: env.SUPABASE_ANON_KEY, Authorization: `Bearer ${token}` }
   // Auth verifies the signature/expiry; RLS additionally verifies the live session
   // and document membership, including logged-out access tokens.
   const auth = await fetch(`${env.SUPABASE_URL}/auth/v1/user`, { headers })
   if (!auth.ok) return new Response('Unauthorized', { status: auth.status >= 500 ? 503 : 401 })
   const user: {
      id: string
   } = await auth.json()
   const result = await fetch(
      `${env.SUPABASE_URL}/rest/v1/documents?id=eq.${documentId}&select=id,room_id,owner_id`,
      { headers },
   )
   if (!result.ok) return new Response('Authorization unavailable', { status: 503 })
   const documents: {
      room_id: string
      owner_id: string
   }[] = await result.json()
   if (documents.length !== 1) return new Response('Not found', { status: 404 })
   const expiry = JSON.parse(atob(token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/'))).exp
   if (!Number.isFinite(expiry) || expiry * 1000 <= Date.now())
      return new Response('Unauthorized', { status: 401 })
   return {
      userId: user.id,
      role: documents[0].owner_id === user.id ? 'owner' : 'editor',
      expiresAt: Math.min(expiry * 1000, Date.now() + sessionLeaseMs(env)),
      roomId: documents[0].room_id,
      documentId,
      generation: 0,
   }
}
const encode = (bytes: Uint8Array) => {
   return btoa(String.fromCharCode(...bytes))
      .replaceAll('+', '-')
      .replaceAll('/', '_')
      .replaceAll('=', '')
}
const allowedOrigins = (env: Env) => {
   return env.APP_ORIGIN.split(',')
      .map((origin) => origin.trim())
      .filter(Boolean)
}
const decode = (value: string) => {
   return Uint8Array.from(atob(value.replaceAll('-', '+').replaceAll('_', '/')), (char) =>
      char.charCodeAt(0),
   )
}
const signingKey = async (env: Env) => {
   return crypto.subtle.importKey(
      'raw',
      new TextEncoder().encode(env.ROOM_SIGNING_SECRET),
      { name: 'HMAC', hash: 'SHA-256' },
      false,
      ['sign', 'verify'],
   )
}
const signVersion = async (payloadText: string, env: Env) => {
   const key = await crypto.subtle.importKey(
      'raw',
      new TextEncoder().encode(env.VERSION_SIGNING_SECRET),
      { name: 'HMAC', hash: 'SHA-256' },
      false,
      ['sign'],
   )
   const signature = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(payloadText))
   return [...new Uint8Array(signature)].map((byte) => byte.toString(16).padStart(2, '0')).join('')
}
const canonicalJson = (value: unknown): string => {
   if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`
   if (value && typeof value === 'object') {
      const entries = Object.entries(value as Record<string, unknown>).sort(([a], [b]) =>
         a.localeCompare(b),
      )
      return `{${entries.map(([key, item]) => `${JSON.stringify(key)}:${canonicalJson(item)}`).join(',')}}`
   }
   return JSON.stringify(value)
}
const supportedCanvasSchema = (schema: unknown) => {
   if (!schema || typeof schema !== 'object' || !('sequences' in schema)) return null
   const expected = canvasSchema.serialize()
   const value = schema as {
      schemaVersion?: unknown
      sequences?: Record<string, unknown>
   }
   if (!value.sequences || typeof value.sequences !== 'object') return null
   if (canonicalJson(schema) === canonicalJson(expected)) return expected
   const architectureNodeSequence = 'com.tldraw.shape.architecture-node'
   if (
      value.schemaVersion === expected.schemaVersion &&
      !Object.hasOwn(value.sequences, architectureNodeSequence) &&
      expected.sequences[architectureNodeSequence] === 0 &&
      canonicalJson({
         ...value,
         sequences: { ...value.sequences, [architectureNodeSequence]: 0 },
      }) === canonicalJson(expected)
   )
      return expected
   return null
}
const supportedSnapshot = (
   snapshot: unknown,
   sdkVersion: unknown,
): snapshot is {
   store: Record<string, TLRecord>
   schema: unknown
} => {
   if (
      sdkVersion !== '5.5.2' ||
      !snapshot ||
      typeof snapshot !== 'object' ||
      !('store' in snapshot) ||
      !('schema' in snapshot) ||
      !snapshot.store ||
      typeof snapshot.store !== 'object' ||
      !snapshot.schema ||
      typeof snapshot.schema !== 'object'
   )
      return false
   const schema = supportedCanvasSchema(snapshot.schema)
   if (!schema) return false
   try {
      const isolatedRoom = new TLSocketRoom<TLRecord>({ schema: canvasSchema })
      isolatedRoom.loadSnapshot({
         store: snapshot.store as Record<string, TLRecord>,
         schema,
      })
      return true
   } catch {
      return false
   }
}
const persistSnapshotIndex = async (payload: Record<string, unknown>, env: Env) => {
   const payloadText = JSON.stringify(payload)
   const response = await fetch(`${env.SUPABASE_URL}/rest/v1/rpc/store_document_snapshot`, {
      method: 'POST',
      headers: {
         apikey: env.SUPABASE_SERVICE_ROLE_KEY,
         Authorization: `Bearer ${env.SUPABASE_SERVICE_ROLE_KEY}`,
         'Content-Type': 'application/json',
      },
      body: JSON.stringify({
         target_key_id: env.VERSION_SIGNING_KEY_ID,
         payload_text: payloadText,
         signature_hex: await signVersion(payloadText, env),
      }),
   })
   if (!response.ok) {
      const details = await response.text()
      if (details.includes('VERSION_LIMIT')) throw new Error('VERSION_LIMIT')
      if (details.includes('VERSION_OPERATION_CONFLICT')) throw new Error('OPERATION_CONFLICT')
      throw new Error('VERSION_INDEX_UNAVAILABLE')
   }
   return response.json()
}
const recordGenerationIndex = async (
   env: Env,
   documentId: string,
   operationId: string,
   generation: number,
) => {
   const response = await fetch(
      `${env.SUPABASE_URL}/rest/v1/rpc/record_document_canvas_generation`,
      {
         method: 'POST',
         headers: {
            apikey: env.SUPABASE_SERVICE_ROLE_KEY,
            Authorization: `Bearer ${env.SUPABASE_SERVICE_ROLE_KEY}`,
            'Content-Type': 'application/json',
         },
         body: JSON.stringify({
            target_doc: documentId,
            target_operation: operationId,
            target_generation: generation,
         }),
      },
   )
   if (!response.ok) throw new Error('GENERATION_INDEX_UNAVAILABLE')
}
const deterministicId = async (input: string) => {
   const digest = new Uint8Array(
      await crypto.subtle.digest('SHA-256', new TextEncoder().encode(input)),
   ).slice(0, 16)
   digest[6] = (digest[6] & 0x0f) | 0x50
   digest[8] = (digest[8] & 0x3f) | 0x80
   const hex = [...digest].map((byte) => byte.toString(16).padStart(2, '0')).join('')
   return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`
}
const deterministicVersionId = async (documentId: string, generation: number, revision: number) => {
   return deterministicId(`automatic:${documentId}:${generation}:${revision}`)
}
const readVersionIndex = async (
   request: Request,
   access: Access,
   env: Env,
   versionId: string | null,
   cors: HeadersInit,
) => {
   const token = request.headers.get('Authorization')?.replace(/^Bearer /, '')
   const shareToken = request.headers.get('X-Share-Token')
   const response = await fetch(`${env.SUPABASE_URL}/rest/v1/rpc/read_document_versions`, {
      method: 'POST',
      headers: {
         apikey: env.SUPABASE_ANON_KEY,
         Authorization: `Bearer ${token ?? env.SUPABASE_ANON_KEY}`,
         'Content-Type': 'application/json',
      },
      body: JSON.stringify({
         target_doc: access.documentId,
         version_id: versionId,
         share_token: shareToken,
      }),
   })
   if (response.status === 404)
      return Response.json({ error: 'VERSION_NOT_FOUND' }, { status: 404, headers: cors })
   if (!response.ok)
      return Response.json({ error: 'VERSION_INDEX_UNAVAILABLE' }, { status: 503, headers: cors })
   const value = (await response.json()) as Record<string, unknown>
   if (value.error === 'VERSION_GONE') return Response.json(value, { status: 410, headers: cors })
   if (value.error === 'VERSION_NOT_FOUND')
      return Response.json(value, { status: 404, headers: cors })
   if (
      versionId &&
      (value.sdkVersion !== '5.5.2' || !supportedSnapshot(value.snapshot, value.sdkVersion))
   )
      return Response.json(
         { error: 'SNAPSHOT_INCOMPATIBLE', supportedSdkVersion: '5.5.2' },
         { status: 409, headers: cors },
      )
   return Response.json(value, { headers: cors })
}
const issueTicket = async (access: Access, env: Env) => {
   const payload = encode(new TextEncoder().encode(JSON.stringify(access)))
   const signature = await crypto.subtle.sign(
      'HMAC',
      await signingKey(env),
      new TextEncoder().encode(payload),
   )
   return `${payload}.${encode(new Uint8Array(signature))}`
}
const currentSession = async (
   access: Access,
   env: Env,
): Promise<
   | {
        generation: number
     }
   | Response
> => {
   const request = new Request(`http://canvas.internal/documents/${access.documentId}/session`, {
      method: 'POST',
      headers: { 'X-Canvas-Access': JSON.stringify(access) },
   })
   const response = await env.ROOMS.get(env.ROOMS.idFromName(access.roomId)).fetch(request)
   if (!response.ok) return response
   const result = (await response.json()) as {
      generation?: unknown
   }
   if (!Number.isSafeInteger(result.generation) || (result.generation as number) < 0)
      return new Response('Invalid room generation', { status: 503 })
   return { generation: result.generation as number }
}
const verifyTicket = async (
   request: Request,
   env: Env,
   documentId: string,
): Promise<Access | Response> => {
   try {
      const token = new URL(request.url).searchParams.get('ticket') ?? ''
      if (token.length > 2048) throw new Error('Invalid ticket')
      const [payload, signature, extra] = token.split('.')
      if (
         !payload ||
         !signature ||
         extra !== undefined ||
         !(await crypto.subtle.verify(
            'HMAC',
            await signingKey(env),
            decode(signature),
            new TextEncoder().encode(payload),
         ))
      )
         throw new Error('Invalid ticket')
      const access: Access = JSON.parse(new TextDecoder().decode(decode(payload)))
      if (
         access.documentId !== documentId ||
         !['owner', 'editor', 'viewer'].includes(access.role) ||
         !Number.isSafeInteger(access.generation) ||
         access.generation < 0 ||
         !Number.isFinite(access.expiresAt) ||
         access.expiresAt <= Date.now() ||
         access.expiresAt > Date.now() + 60000
      )
         throw new Error('Invalid scope')
      return access
   } catch {
      return new Response('Unauthorized', { status: 401 })
   }
}
const worker = {
   fetch: async (request: Request, env: Env) => {
      const url = new URL(request.url)
      if (url.pathname === '/health') return new Response('ready', { headers: noStore })
      const generationControl = /^\/__test\/documents\/([0-9a-f-]{36})\/generation$/.exec(
         url.pathname,
      )
      if (generationControl) {
         if (
            !env.TEST_CONTROL_SECRET ||
            request.headers.get('X-Test-Control-Secret') !== env.TEST_CONTROL_SECRET
         )
            return new Response('Not found', { status: 404, headers: noStore })
         if (request.method !== 'POST')
            return new Response('Method not allowed', { status: 405, headers: noStore })
         const access = await authorize(request, env, generationControl[1])
         if (access instanceof Response)
            return new Response(access.body, { status: access.status, headers: noStore })
         if (access.role !== 'owner')
            return new Response('Forbidden', { status: 403, headers: noStore })
         const internal = new Request(
            `http://canvas.internal/documents/${generationControl[1]}/__test/generation`,
            {
               method: 'POST',
               headers: {
                  'X-Canvas-Access': JSON.stringify(access),
                  'X-Test-Control-Secret': env.TEST_CONTROL_SECRET,
               },
            },
         )
         return env.ROOMS.get(env.ROOMS.idFromName(access.roomId)).fetch(internal)
      }
      const automaticSnapshotControl =
         /^\/__test\/documents\/([0-9a-f-]{36})\/automatic-snapshot$/.exec(url.pathname)
      if (automaticSnapshotControl) {
         if (
            !env.TEST_CONTROL_SECRET ||
            request.headers.get('X-Test-Control-Secret') !== env.TEST_CONTROL_SECRET
         )
            return new Response('Not found', { status: 404, headers: noStore })
         if (request.method !== 'POST')
            return new Response('Method not allowed', { status: 405, headers: noStore })
         const access = await authorize(request, env, automaticSnapshotControl[1])
         if (access instanceof Response)
            return new Response(access.body, { status: access.status, headers: noStore })
         if (access.role !== 'owner')
            return new Response('Forbidden', { status: 403, headers: noStore })
         const internal = new Request(
            `http://canvas.internal/documents/${automaticSnapshotControl[1]}/__test/automatic-snapshot`,
            {
               method: 'POST',
               headers: {
                  'X-Canvas-Access': JSON.stringify(access),
                  'X-Test-Control-Secret': env.TEST_CONTROL_SECRET,
               },
            },
         )
         return env.ROOMS.get(env.ROOMS.idFromName(access.roomId)).fetch(internal)
      }
      const s5TestControl = /^\/__test\/documents\/([0-9a-f-]{36})\/(failure|alarm|age)$/.exec(
         url.pathname,
      )
      if (s5TestControl) {
         if (
            !env.TEST_CONTROL_SECRET ||
            request.headers.get('X-Test-Control-Secret') !== env.TEST_CONTROL_SECRET
         )
            return new Response('Not found', { status: 404, headers: noStore })
         if (request.method !== 'POST')
            return new Response('Method not allowed', { status: 405, headers: noStore })
         const access = await authorize(request, env, s5TestControl[1])
         if (access instanceof Response)
            return new Response(access.body, { status: access.status, headers: noStore })
         if (access.role !== 'owner')
            return new Response('Forbidden', { status: 403, headers: noStore })
         const internal = new Request(
            `http://canvas.internal/documents/${s5TestControl[1]}/__test/${s5TestControl[2]}`,
            {
               method: 'POST',
               headers: {
                  'X-Canvas-Access': JSON.stringify(access),
                  'X-Test-Control-Secret': env.TEST_CONTROL_SECRET,
                  'Content-Type': request.headers.get('Content-Type') ?? 'application/json',
               },
               body: await request.text(),
            },
         )
         return env.ROOMS.get(env.ROOMS.idFromName(access.roomId)).fetch(internal)
      }
      const match =
         /^\/documents\/([0-9a-f-]{36})(?:\/(checkpoint|session|versions|restore))?$/.exec(
            url.pathname,
         )
      const origins = allowedOrigins(env)
      const origin = request.headers.get('Origin')
      // A browser address-bar visit to the session API is a document navigation, not an API call.
      // Send it to the actual document UI; API clients still need POST + auth.
      const isNavigation = request.headers.get('Sec-Fetch-Mode') === 'navigate'
      if (match?.[2] === 'session' && request.method === 'GET' && (isNavigation || !origin)) {
         return new Response(null, {
            status: 302,
            headers: {
               ...noStore,
               Location: new URL(`/documents/${match[1]}`, origins[0]).toString(),
            },
         })
      }
      if (!origin || !origins.includes(origin))
         return new Response('Forbidden', { status: 403, headers: noStore })
      const cors = { ...noStore, 'Access-Control-Allow-Origin': origin, Vary: 'Origin' }
      if (request.method === 'OPTIONS')
         return new Response(null, {
            status: 204,
            headers: {
               ...cors,
               'Access-Control-Allow-Methods': 'GET, POST',
               'Access-Control-Allow-Headers': 'Authorization, Content-Type, X-Share-Token',
            },
         })
      if (!match) return new Response('Not found', { status: 404, headers: cors })
      try {
         let access = await (match[2]
            ? authorize(request, env, match[1])
            : verifyTicket(request, env, match[1]))
         if (access instanceof Response)
            return new Response(access.body, { status: access.status, headers: cors })
         if (match[2] === 'session') {
            if (request.method !== 'POST')
               return new Response('Method not allowed', { status: 405, headers: cors })
            const session = await currentSession(access, env)
            if (session instanceof Response)
               return new Response(session.body, { status: session.status, headers: cors })
            access = { ...access, generation: session.generation }
            return Response.json(
               {
                  ticket: await issueTicket(access, env),
                  generation: access.generation,
                  expiresAt: access.expiresAt,
               },
               { headers: cors },
            )
         }
         if (match[2] === 'versions') {
            if (request.method !== 'GET' && request.method !== 'POST')
               return new Response('Method not allowed', { status: 405, headers: cors })
            if (request.method === 'POST' && access.role === 'viewer')
               return Response.json({ error: 'FORBIDDEN' }, { status: 403, headers: cors })
            if (request.method === 'GET') {
               const versionId = url.searchParams.get('id')
               if (versionId && !/^[0-9a-f-]{36}$/.test(versionId))
                  return Response.json(
                     { error: 'VERSION_NOT_FOUND' },
                     { status: 404, headers: cors },
                  )
               const indexed = await readVersionIndex(request, access, env, versionId, cors)
               if (!indexed.ok || versionId) return indexed
               const session = await currentSession(access, env)
               if (session instanceof Response)
                  return new Response(session.body, { status: session.status, headers: cors })
               access = { ...access, generation: session.generation }
               const status = await env.ROOMS.get(env.ROOMS.idFromName(access.roomId)).fetch(
                  new Request(`http://canvas.internal/documents/${match[1]}/versions/status`, {
                     headers: { 'X-Canvas-Access': JSON.stringify(access) },
                  }),
               )
               if (!status.ok)
                  return new Response(status.body, { status: status.status, headers: cors })
               const index: unknown = await indexed.json()
               if (!index || typeof index !== 'object' || Array.isArray(index))
                  return new Response('Invalid version index', { status: 503, headers: cors })
               return Response.json(
                  { ...index, automaticSnapshot: await status.json() },
                  { headers: cors },
               )
            }
            const session = await currentSession(access, env)
            if (session instanceof Response)
               return new Response(session.body, { status: session.status, headers: cors })
            access = { ...access, generation: session.generation }
            const internal = new Request(`http://canvas.internal/documents/${match[1]}/versions`, {
               method: 'POST',
               headers: {
                  'X-Canvas-Access': JSON.stringify(access),
                  'Content-Type': 'application/json',
               },
               body: await request.text(),
            })
            const room = env.ROOMS.get(env.ROOMS.idFromName(access.roomId))
            const response = await room.fetch(internal)
            if (!response.ok)
               return new Response(response.body, {
                  status: response.status,
                  headers: { ...cors, 'Content-Type': 'application/json' },
               })
            let version = (await response.json()) as Record<string, unknown>
            if (version.duplicate) {
               const detail = await room.fetch(
                  new Request(
                     `http://canvas.internal/documents/${match[1]}/versions?id=${version.id}`,
                     {
                        headers: { 'X-Canvas-Access': JSON.stringify(access) },
                     },
                  ),
               )
               if (!detail.ok)
                  return new Response(detail.body, {
                     status: detail.status,
                     headers: { ...cors, 'Content-Type': 'application/json' },
                  })
               version = (await detail.json()) as Record<string, unknown>
            }
            const snapshot = version.snapshot as Record<string, unknown> | undefined
            const payload = {
               id: version.id,
               documentId: version.documentId,
               kind: version.kind,
               name: version.name,
               createdBy: version.createdBy,
               createdAt: version.createdAt,
               schema: version.schema ?? snapshot?.schema,
               sdkVersion: version.sdkVersion,
               generation: version.generation,
               revision: version.revision,
               snapshot,
            }
            const payloadText = JSON.stringify(payload)
            const token = request.headers.get('Authorization')?.replace(/^Bearer /, '')
            const stored = await fetch(`${env.SUPABASE_URL}/rest/v1/rpc/store_document_version`, {
               method: 'POST',
               headers: {
                  apikey: env.SUPABASE_ANON_KEY,
                  Authorization: `Bearer ${token}`,
                  'Content-Type': 'application/json',
               },
               body: JSON.stringify({
                  target_key_id: env.VERSION_SIGNING_KEY_ID,
                  payload_text: payloadText,
                  signature_hex: await signVersion(payloadText, env),
               }),
            })
            if (!stored.ok) {
               const error = (await stored.json().catch(() => null)) as {
                  message?: string
               } | null
               if (error?.message === 'VERSION_OPERATION_CONFLICT')
                  return Response.json(
                     { error: 'OPERATION_CONFLICT' },
                     { status: 409, headers: cors },
                  )
               return Response.json(
                  { error: 'VERSION_INDEX_UNAVAILABLE' },
                  { status: 503, headers: cors },
               )
            }
            const persisted = (await stored.json()) as Record<string, unknown>
            return Response.json(persisted, {
               status: persisted.duplicate ? 200 : 201,
               headers: cors,
            })
         }
         if (match[2] === 'restore') {
            if (access.role !== 'owner')
               return Response.json({ error: 'FORBIDDEN' }, { status: 403, headers: cors })
            if (request.method !== 'GET' && request.method !== 'POST')
               return new Response('Method not allowed', { status: 405, headers: cors })
            const session = await currentSession(access, env)
            if (session instanceof Response)
               return new Response(session.body, { status: session.status, headers: cors })
            access = { ...access, generation: session.generation }
            const room = env.ROOMS.get(env.ROOMS.idFromName(access.roomId))
            if (request.method === 'GET') {
               const operationId = url.searchParams.get('operationId')
               if (!operationId || !/^[0-9a-f-]{36}$/.test(operationId))
                  return Response.json(
                     { error: 'OPERATION_NOT_FOUND' },
                     { status: 404, headers: cors },
                  )
               const result = await room.fetch(
                  new Request(
                     `http://canvas.internal/documents/${match[1]}/restore?operationId=${encodeURIComponent(operationId)}`,
                     { headers: { 'X-Canvas-Access': JSON.stringify(access) } },
                  ),
               )
               return new Response(result.body, {
                  status: result.status,
                  headers: { ...cors, 'Content-Type': 'application/json' },
               })
            }
            const body = await request.text()
            if (body.length > 4096)
               return Response.json({ error: 'VALIDATION_FAILED' }, { status: 422, headers: cors })
            let command: {
               operationId?: unknown
               versionId?: unknown
            }
            try {
               command = JSON.parse(body)
            } catch {
               return Response.json({ error: 'VALIDATION_FAILED' }, { status: 422, headers: cors })
            }
            if (
               !command ||
               typeof command.operationId !== 'string' ||
               !/^[0-9a-f-]{36}$/.test(command.operationId) ||
               typeof command.versionId !== 'string' ||
               !/^[0-9a-f-]{36}$/.test(command.versionId)
            )
               return Response.json({ error: 'VALIDATION_FAILED' }, { status: 422, headers: cors })
            const existing = await room.fetch(
               new Request(
                  `http://canvas.internal/documents/${match[1]}/restore?operationId=${encodeURIComponent(command.operationId)}`,
                  { headers: { 'X-Canvas-Access': JSON.stringify(access) } },
               ),
            )
            let source: Record<string, unknown> | null = null
            if (existing.status === 404) {
               const indexed = await readVersionIndex(request, access, env, command.versionId, cors)
               if (!indexed.ok)
                  return new Response(indexed.body, {
                     status: indexed.status,
                     headers: { ...cors, 'Content-Type': 'application/json' },
                  })
               source = (await indexed.json()) as Record<string, unknown>
               if (
                  source.documentId !== match[1] ||
                  typeof source.snapshot !== 'object' ||
                  !supportedSnapshot(source.snapshot, source.sdkVersion)
               )
                  return Response.json(
                     { error: 'SNAPSHOT_INCOMPATIBLE', supportedSdkVersion: '5.5.2' },
                     { status: 409, headers: cors },
                  )
            } else if (!existing.ok) {
               return new Response(existing.body, {
                  status: existing.status,
                  headers: { ...cors, 'Content-Type': 'application/json' },
               })
            }
            const internal = new Request(`http://canvas.internal/documents/${match[1]}/restore`, {
               method: 'POST',
               headers: {
                  'X-Canvas-Access': JSON.stringify(access),
                  'Content-Type': 'application/json',
               },
               body: JSON.stringify({
                  operationId: command.operationId,
                  versionId: command.versionId,
                  source: source && {
                     kind: source.kind,
                     generation: source.generation,
                     revision: source.revision,
                     sdkVersion: source.sdkVersion,
                  },
               }),
            })
            const result = await room.fetch(internal)
            return new Response(result.body, {
               status: result.status,
               headers: { ...cors, 'Content-Type': 'application/json' },
            })
         }
         if (match[2] === 'checkpoint' && request.method === 'POST') {
            if (access.role === 'viewer')
               return Response.json({ error: 'FORBIDDEN' }, { status: 403, headers: cors })
            const session = await currentSession(access, env)
            if (session instanceof Response)
               return new Response(session.body, { status: session.status, headers: cors })
            access = { ...access, generation: session.generation }
         }
         // Room identifiers come from the authorized document row, never a client-supplied room.
         const internal = new Request(request)
         internal.headers.set('X-Canvas-Access', JSON.stringify(access))
         const response = await env.ROOMS.get(env.ROOMS.idFromName(access.roomId)).fetch(internal)
         if (response.status === 101)
            return new Response(null, {
               status: 101,
               webSocket: response.webSocket,
               headers: noStore,
            })
         return new Response(response.body, {
            status: response.status,
            headers: { ...Object.fromEntries(response.headers), ...cors },
         })
      } catch {
         return new Response('Service unavailable', { status: 503, headers: cors })
      }
   },
}
export class CanvasRoom extends DurableObject<Env> {
   private readonly instanceId = crypto.randomUUID()
   private room: TLSocketRoom<TLRecord>
   private sqlite: SQLiteSyncStorage<TLRecord>
   private suppressAutoSnapshot = false
   private autoSnapshotRunning = false
   private restoreFlight: {
      operationId: string
      promise: Promise<unknown>
   } | null = null
   constructor(ctx: DurableObjectState, env: Env) {
      super(ctx, env)
      this.sqlite = new SQLiteSyncStorage({ sql: new DurableObjectSqliteSyncWrapper(ctx.storage) })
      ctx.storage.sql.exec(
         'CREATE TABLE IF NOT EXISTS canvas_state (id INTEGER PRIMARY KEY CHECK(id = 1), generation INTEGER NOT NULL)',
      )
      ctx.storage.sql.exec(
         'CREATE TABLE IF NOT EXISTS canvas_room_meta (id INTEGER PRIMARY KEY CHECK(id = 1), document_id TEXT NOT NULL)',
      )
      ctx.storage.sql.exec(`CREATE TABLE IF NOT EXISTS canvas_versions (
         id TEXT PRIMARY KEY, document_id TEXT NOT NULL, kind TEXT NOT NULL,
         name TEXT NOT NULL, created_by TEXT NOT NULL, created_at TEXT NOT NULL,
         schema_json TEXT NOT NULL, sdk_version TEXT NOT NULL, generation INTEGER NOT NULL,
         revision INTEGER NOT NULL, snapshot_json TEXT NOT NULL
      )`)
      ctx.storage.sql.exec('INSERT OR IGNORE INTO canvas_state (id, generation) VALUES (1, 0)')
      ctx.storage.sql.exec(`CREATE TABLE IF NOT EXISTS canvas_snapshot_schedule (
         id INTEGER PRIMARY KEY CHECK(id = 1), generation INTEGER NOT NULL,
         covered_revision INTEGER NOT NULL, auto_due_at INTEGER, retry_at INTEGER,
         retry_count INTEGER NOT NULL DEFAULT 0, last_error TEXT, last_attempt_at INTEGER,
         cleanup_at INTEGER NOT NULL
      )`)
      ctx.storage.sql.exec(
         'INSERT OR IGNORE INTO canvas_snapshot_schedule (id, generation, covered_revision, cleanup_at) VALUES (1, 0, 0, ?)',
         Date.now() + cleanupIntervalMs,
      )
      ctx.storage.sql.exec(`CREATE TABLE IF NOT EXISTS canvas_restore_operations (
         id TEXT PRIMARY KEY, version_id TEXT NOT NULL, status TEXT NOT NULL,
         generation_before INTEGER NOT NULL, pre_restore_version_id TEXT NOT NULL,
         created_by TEXT NOT NULL, created_at TEXT NOT NULL, expires_at INTEGER NOT NULL,
         result_json TEXT, last_error TEXT, retry_at INTEGER,
         retry_count INTEGER NOT NULL DEFAULT 0
      )`)
      ctx.storage.sql.exec(`CREATE TABLE IF NOT EXISTS canvas_test_controls (
         id INTEGER PRIMARY KEY CHECK(id = 1),
         fail_automatic_index INTEGER NOT NULL DEFAULT 0,
         fail_pre_restore_index INTEGER NOT NULL DEFAULT 0,
         fail_generation_index INTEGER NOT NULL DEFAULT 0
      )`)
      ctx.storage.sql.exec('INSERT OR IGNORE INTO canvas_test_controls (id) VALUES (1)')
      try {
         ctx.storage.sql.exec('ALTER TABLE canvas_restore_operations ADD COLUMN retry_at INTEGER')
      } catch {}
      try {
         ctx.storage.sql.exec(
            'ALTER TABLE canvas_restore_operations ADD COLUMN retry_count INTEGER NOT NULL DEFAULT 0',
         )
      } catch {}
      ctx.storage.sql.exec(
         "CREATE UNIQUE INDEX IF NOT EXISTS canvas_one_active_restore ON canvas_restore_operations ((1)) WHERE status IN ('preparing', 'prepared')",
      )
      this.room = new TLSocketRoom({ storage: this.sqlite, schema: canvasSchema })
      const storedSchema = this.sqlite.getSnapshot().schema
      const normalizedSchema = supportedCanvasSchema(storedSchema)
      if (!normalizedSchema) throw new Error('SNAPSHOT_INCOMPATIBLE')
      if (canonicalJson(storedSchema) !== canonicalJson(normalizedSchema))
         this.sqlite.transaction((transaction) => transaction.setSchema(normalizedSchema))
      this.sqlite.onChange(({ documentClock }) => this.onDocumentChange(documentClock))
      void this.reconcileAutoSnapshotSchedule()
   }
   private get generation() {
      return this.ctx.storage.sql
         .exec<{
            generation: number
         }>('SELECT generation FROM canvas_state WHERE id = 1')
         .one().generation
   }
   private get documentId() {
      return this.ctx.storage.sql
         .exec<{
            document_id: string
         }>('SELECT document_id FROM canvas_room_meta WHERE id = 1')
         .toArray()[0]?.document_id
   }
   private async onDocumentChange(documentClock: number) {
      if (this.suppressAutoSnapshot || documentClock <= 0) return
      const generation = this.generation
      const state = this.ctx.storage.sql
         .exec<{
            generation: number
            covered_revision: number
            auto_due_at: number | null
            retry_at: number | null
            cleanup_at: number
         }>(
            'SELECT generation, covered_revision, auto_due_at, retry_at, cleanup_at FROM canvas_snapshot_schedule WHERE id = 1',
         )
         .one()
      if (generation !== state.generation) {
         this.ctx.storage.sql.exec(
            'UPDATE canvas_snapshot_schedule SET generation = ?, covered_revision = 0, auto_due_at = NULL, retry_at = NULL, retry_count = 0, last_error = NULL, cleanup_at = ? WHERE id = 1',
            generation,
            Date.now() + cleanupIntervalMs,
         )
      }
      const current = this.ctx.storage.sql
         .exec<{
            covered_revision: number
            auto_due_at: number | null
         }>('SELECT covered_revision, auto_due_at FROM canvas_snapshot_schedule WHERE id = 1')
         .one()
      const isNewlyPending =
         documentClock > current.covered_revision && current.auto_due_at === null
      if (isNewlyPending) {
         this.ctx.storage.sql.exec(
            'UPDATE canvas_snapshot_schedule SET auto_due_at = ? WHERE id = 1',
            Date.now() + automaticSnapshotDelayMs,
         )
      }
      await this.scheduleAlarm()
      if (isNewlyPending) this.broadcastVersionsChanged()
   }
   private async reconcileAutoSnapshotSchedule() {
      const revision = this.sqlite.getSnapshot().documentClock ?? 0
      const state = this.ctx.storage.sql
         .exec<{
            generation: number
            covered_revision: number
            auto_due_at: number | null
         }>(
            'SELECT generation, covered_revision, auto_due_at FROM canvas_snapshot_schedule WHERE id = 1',
         )
         .one()
      if (state.generation !== this.generation) {
         this.ctx.storage.sql.exec(
            'UPDATE canvas_snapshot_schedule SET generation = ?, covered_revision = 0, auto_due_at = NULL, retry_at = NULL, retry_count = 0 WHERE id = 1',
            this.generation,
         )
      }
      const isNewlyPending = revision > state.covered_revision && state.auto_due_at === null
      if (isNewlyPending) {
         this.ctx.storage.sql.exec(
            'UPDATE canvas_snapshot_schedule SET auto_due_at = ? WHERE id = 1',
            Date.now() + automaticSnapshotDelayMs,
         )
      }
      await this.scheduleAlarm()
      if (isNewlyPending) this.broadcastVersionsChanged()
   }
   private async scheduleAlarm() {
      const state = this.ctx.storage.sql
         .exec<{
            auto_due_at: number | null
            retry_at: number | null
            cleanup_at: number
            restore_retry_at: number | null
         }>(`SELECT auto_due_at, retry_at, cleanup_at,
             (SELECT MIN(retry_at) FROM canvas_restore_operations
              WHERE status IN ('preparing', 'prepared', 'index-pending')
                AND retry_at IS NOT NULL) AS restore_retry_at
             FROM canvas_snapshot_schedule WHERE id = 1`)
         .one()
      const deadlines = [
         state.auto_due_at,
         state.retry_at,
         state.cleanup_at,
         state.restore_retry_at,
      ].filter((value): value is number => value !== null)
      await this.ctx.storage.setAlarm(Math.min(...deadlines))
   }
   private broadcastVersionsChanged() {
      for (const session of this.room.getSessions()) {
         if (session.isConnected)
            this.room.sendCustomMessage(session.sessionId, { type: 'versions_changed' })
      }
   }
   private async serializeRestore<T>(operationId: string, work: () => Promise<T>): Promise<T> {
      const running = this.restoreFlight
      if (running) {
         if (running.operationId !== operationId) throw new Error('RESTORE_BUSY')
         return (await running.promise) as T
      }
      const promise = Promise.resolve().then(work)
      this.restoreFlight = { operationId, promise }
      try {
         return await promise
      } catch (error) {
         const operation = this.restoreOperation(operationId)
         if (operation && ['preparing', 'prepared'].includes(operation.status)) {
            const code = error instanceof Error ? error.message : 'RESTORE_RECOVERY_REQUIRED'
            this.ctx.storage.sql.exec(
               "UPDATE canvas_restore_operations SET status = 'failed', last_error = ?, retry_at = NULL WHERE id = ?",
               code,
               operationId,
            )
            await this.ctx.storage.sync()
            try {
               await this.pruneIndexedVersions([operation.pre_restore_version_id])
               this.ctx.storage.sql.exec(
                  'DELETE FROM canvas_versions WHERE id = ? AND document_id = ?',
                  operation.pre_restore_version_id,
                  this.documentId,
               )
               await this.ctx.storage.sync()
               this.broadcastVersionsChanged()
            } catch {}
            throw new Error('RESTORE_FAILED')
         }
         if (operation?.status === 'index-pending') {
            const retryCount = operation.retry_count ?? 0
            const delay =
               automaticRetryDelaysMs[Math.min(retryCount, automaticRetryDelaysMs.length - 1)]
            this.ctx.storage.sql.exec(
               'UPDATE canvas_restore_operations SET last_error = ?, retry_at = ?, retry_count = retry_count + 1 WHERE id = ?',
               error instanceof Error ? error.message : 'GENERATION_INDEX_UNAVAILABLE',
               Date.now() + delay,
               operationId,
            )
            await this.ctx.storage.sync()
            await this.scheduleAlarm()
         }
         throw error
      } finally {
         if (this.restoreFlight?.promise === promise) this.restoreFlight = null
      }
   }
   private consumeTestFailure(point: 'automatic-index' | 'pre-restore-index' | 'generation-index') {
      if (!this.env.TEST_CONTROL_SECRET) return false
      const columns = {
         'automatic-index': 'fail_automatic_index',
         'pre-restore-index': 'fail_pre_restore_index',
         'generation-index': 'fail_generation_index',
      }
      const column = columns[point]
      const enabled = this.ctx.storage.sql
         .exec<{
            enabled: number
         }>(`SELECT ${column} AS enabled FROM canvas_test_controls WHERE id = 1`)
         .one().enabled
      if (!enabled) return false
      this.ctx.storage.sql.exec(`UPDATE canvas_test_controls SET ${column} = 0 WHERE id = 1`)
      return true
   }
   private async pruneIndexedVersions(ids: string[]) {
      const documentId = this.documentId
      if (!documentId) return
      const response = await fetch(`${this.env.SUPABASE_URL}/rest/v1/rpc/prune_document_versions`, {
         method: 'POST',
         headers: {
            apikey: this.env.SUPABASE_SERVICE_ROLE_KEY,
            Authorization: `Bearer ${this.env.SUPABASE_SERVICE_ROLE_KEY}`,
            'Content-Type': 'application/json',
         },
         body: JSON.stringify({ target_doc: documentId, version_ids: ids }),
      })
      if (!response.ok) throw new Error('VERSION_INDEX_UNAVAILABLE')
   }
   private async cleanVersions(
      now: number,
      reserveKind?: 'automatic' | 'pre-restore',
      extraPinnedVersionId?: string,
   ) {
      if (!this.documentId) return
      const rows = this.ctx.storage.sql
         .exec<{
            id: string
            kind: string
            created_at: string
         }>(
            'SELECT id, kind, created_at FROM canvas_versions WHERE document_id = ?',
            this.documentId,
         )
         .toArray()
      const pins = this.ctx.storage.sql
         .exec<{
            version_id: string
            pre_restore_version_id: string
         }>(
            "SELECT version_id, pre_restore_version_id FROM canvas_restore_operations WHERE status IN ('preparing', 'prepared')",
         )
         .toArray()
         .flatMap((operation) => [operation.version_id, operation.pre_restore_version_id])
      const pinned = new Set(pins)
      if (extraPinnedVersionId) pinned.add(extraPinnedVersionId)
      const remove = new Set<string>()
      for (const kind of ['automatic', 'pre-restore'] as const) {
         const versions = rows.filter((row) => row.kind === kind)
         for (const row of versions) {
            if (now - Date.parse(row.created_at) >= versionRetentionMs && !pinned.has(row.id))
               remove.add(row.id)
         }
         const remaining = versions.filter((row) => !remove.has(row.id))
         const limit = kind === 'automatic' ? 100 : 50
         let overflow = remaining.length + (reserveKind === kind ? 1 : 0) - limit
         if (overflow <= 0) continue
         const candidates = remaining
            .filter(
               (row) =>
                  !pinned.has(row.id) &&
                  (kind !== 'pre-restore' ||
                     now - Date.parse(row.created_at) >= preRestoreProtectionMs),
            )
            .sort(
               (left, right) =>
                  Date.parse(left.created_at) - Date.parse(right.created_at) ||
                  left.id.localeCompare(right.id),
            )
         for (const row of candidates) {
            if (overflow <= 0) break
            remove.add(row.id)
            overflow -= 1
         }
         if (overflow > 0 && reserveKind === kind) throw new Error('VERSION_LIMIT')
      }
      const ids = [...remove]
      if (ids.length) {
         await this.pruneIndexedVersions(ids)
         for (const id of ids)
            this.ctx.storage.sql.exec('DELETE FROM canvas_versions WHERE id = ?', id)
         await this.ctx.storage.sync()
         this.broadcastVersionsChanged()
      } else {
         await this.pruneIndexedVersions([])
      }
   }
   private captureVersionSnapshot() {
      const captured = this.sqlite.getSnapshot()
      if (!captured.schema) throw new Error('SNAPSHOT_INCOMPATIBLE')
      const snapshot = {
         store: Object.fromEntries(captured.documents.map(({ state }) => [state.id, state])),
         schema: captured.schema,
      }
      if (!supportedSnapshot(snapshot, '5.5.2')) throw new Error('SNAPSHOT_INCOMPATIBLE')
      return { captured, snapshot }
   }
   private async makeAutomaticSnapshot() {
      if (!this.documentId || this.autoSnapshotRunning) return
      this.autoSnapshotRunning = true
      try {
         const state = this.ctx.storage.sql
            .exec<{
               generation: number
               covered_revision: number
            }>('SELECT generation, covered_revision FROM canvas_snapshot_schedule WHERE id = 1')
            .one()
         const currentGeneration = this.generation
         const { captured, snapshot } = this.captureVersionSnapshot()
         const revision = captured.documentClock ?? 0
         if (revision <= state.covered_revision && state.generation === currentGeneration) {
            this.ctx.storage.sql.exec(
               'UPDATE canvas_snapshot_schedule SET auto_due_at = NULL, retry_at = NULL, retry_count = 0 WHERE id = 1',
            )
            return
         }
         await this.cleanVersions(Date.now(), 'automatic')
         const id = await deterministicVersionId(this.documentId, currentGeneration, revision)
         let version = this.ctx.storage.sql
            .exec<{
               id: string
               created_at: string
               snapshot_json: string
            }>(
               'SELECT id, created_at, snapshot_json FROM canvas_versions WHERE id = ? AND document_id = ?',
               id,
               this.documentId,
            )
            .toArray()[0]
         if (!version) {
            const createdAt = new Date().toISOString()
            const snapshotText = JSON.stringify(snapshot)
            this.ctx.storage.sql.exec(
               'INSERT INTO canvas_versions (id, document_id, kind, name, created_by, created_at, schema_json, sdk_version, generation, revision, snapshot_json) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
               id,
               this.documentId,
               'automatic',
               '自動快照',
               'system',
               createdAt,
               JSON.stringify(captured.schema),
               '5.5.2',
               currentGeneration,
               revision,
               snapshotText,
            )
            await this.ctx.storage.sync()
            version = { id, created_at: createdAt, snapshot_json: snapshotText }
         }
         const payload = {
            id,
            documentId: this.documentId,
            kind: 'automatic',
            name: '自動快照',
            createdBy: null,
            createdAt: version.created_at,
            schema: captured.schema,
            sdkVersion: '5.5.2',
            generation: currentGeneration,
            revision,
            snapshot: JSON.parse(version.snapshot_json),
         }
         if (this.consumeTestFailure('automatic-index'))
            throw new Error('VERSION_INDEX_UNAVAILABLE')
         await persistSnapshotIndex(payload, this.env)
         const latestRevision = this.sqlite.getSnapshot().documentClock ?? revision
         this.ctx.storage.sql.exec(
            'UPDATE canvas_snapshot_schedule SET generation = ?, covered_revision = ?, auto_due_at = ?, retry_at = NULL, retry_count = 0, last_error = NULL, last_attempt_at = ?, cleanup_at = ? WHERE id = 1',
            currentGeneration,
            revision,
            latestRevision > revision ? Date.now() + automaticSnapshotDelayMs : null,
            Date.now(),
            Date.now() + cleanupIntervalMs,
         )
         await this.ctx.storage.sync()
         this.broadcastVersionsChanged()
      } finally {
         this.autoSnapshotRunning = false
      }
   }
   private async recordAutomaticFailure(error: unknown, attemptedRevision: number) {
      const state = this.ctx.storage.sql
         .exec<{
            retry_count: number
         }>('SELECT retry_count FROM canvas_snapshot_schedule WHERE id = 1')
         .one()
      const delay =
         automaticRetryDelaysMs[Math.min(state.retry_count, automaticRetryDelaysMs.length - 1)]
      const code = error instanceof Error ? error.message : 'VERSION_INDEX_UNAVAILABLE'
      const currentRevision = this.sqlite.getSnapshot().documentClock ?? attemptedRevision
      this.ctx.storage.sql.exec(
         'UPDATE canvas_snapshot_schedule SET auto_due_at = ?, retry_at = ?, retry_count = retry_count + 1, last_error = ?, last_attempt_at = ? WHERE id = 1',
         currentRevision > attemptedRevision ? Date.now() + automaticSnapshotDelayMs : null,
         Date.now() + delay,
         code,
         Date.now(),
      )
      await this.ctx.storage.sync()
      this.broadcastVersionsChanged()
   }
   private async automaticSnapshotStatus() {
      const state = this.ctx.storage.sql
         .exec<{
            generation: number
            covered_revision: number
            auto_due_at: number | null
            retry_at: number | null
            retry_count: number
            last_error: string | null
         }>(
            'SELECT generation, covered_revision, auto_due_at, retry_at, retry_count, last_error FROM canvas_snapshot_schedule WHERE id = 1',
         )
         .one()
      return {
         status: state.last_error
            ? 'retrying'
            : state.auto_due_at || state.retry_at
              ? 'pending'
              : 'saved',
         generation: state.generation,
         coveredRevision: state.covered_revision,
         nextAttemptAt: state.retry_at ?? state.auto_due_at,
         retryCount: state.retry_count,
         error: state.last_error,
      }
   }
   private restoreOperation(operationId: string) {
      return this.ctx.storage.sql
         .exec<{
            id: string
            version_id: string
            status: string
            generation_before: number
            pre_restore_version_id: string
            created_by: string
            created_at: string
            expires_at: number
            result_json: string | null
            retry_count: number
         }>('SELECT * FROM canvas_restore_operations WHERE id = ?', operationId)
         .toArray()[0]
   }
   private async prepareRestore(
      access: Access,
      command: {
         operationId: string
         versionId: string
         source?: {
            kind?: unknown
            generation?: unknown
            revision?: unknown
            sdkVersion?: unknown
         }
      },
   ) {
      const existing = this.restoreOperation(command.operationId)
      if (existing) {
         if (existing.version_id !== command.versionId) throw new Error('OPERATION_CONFLICT')
         if (existing.expires_at <= Date.now() && existing.status !== 'index-pending')
            throw new Error('OPERATION_EXPIRED')
         return this.resumeRestore(command.operationId)
      }
      const active = this.ctx.storage.sql
         .exec<{
            id: string
         }>(
            "SELECT id FROM canvas_restore_operations WHERE status IN ('preparing', 'prepared') LIMIT 1",
         )
         .toArray()[0]
      if (active) throw new Error('RESTORE_BUSY')
      const target = this.ctx.storage.sql
         .exec<{
            kind: string
            created_at: string
            sdk_version: string
            generation: number
            revision: number
            snapshot_json: string
         }>(
            'SELECT kind, created_at, sdk_version, generation, revision, snapshot_json FROM canvas_versions WHERE id = ? AND document_id = ?',
            command.versionId,
            access.documentId,
         )
         .toArray()[0]
      if (!target) throw new Error('VERSION_NOT_FOUND')
      if (
         command.source?.kind !== target.kind ||
         command.source?.generation !== target.generation ||
         command.source?.revision !== target.revision ||
         command.source?.sdkVersion !== target.sdk_version
      )
         throw new Error('SNAPSHOT_INCOMPATIBLE')
      if (
         (target.kind === 'automatic' || target.kind === 'pre-restore') &&
         Date.now() - Date.parse(target.created_at) >= versionRetentionMs
      )
         throw new Error('VERSION_GONE')
      if (!supportedSnapshot(JSON.parse(target.snapshot_json), target.sdk_version))
         throw new Error('SNAPSHOT_INCOMPATIBLE')
      const preRestoreVersionId = await deterministicId(
         `pre-restore:${access.documentId}:${command.operationId}`,
      )
      this.ctx.storage.sql.exec(
         "INSERT INTO canvas_restore_operations (id, version_id, status, generation_before, pre_restore_version_id, created_by, created_at, expires_at, retry_at) VALUES (?, ?, 'preparing', ?, ?, ?, ?, ?, ?)",
         command.operationId,
         command.versionId,
         this.generation,
         preRestoreVersionId,
         access.userId,
         new Date().toISOString(),
         Date.now() + versionRetentionMs,
         Date.now() + automaticRetryDelaysMs[0],
      )
      await this.ctx.storage.sync()
      await this.scheduleAlarm()
      try {
         await this.cleanVersions(Date.now(), 'pre-restore', command.versionId)
      } catch (error) {
         if (error instanceof Error && error.message === 'VERSION_LIMIT') {
            this.ctx.storage.sql.exec(
               'DELETE FROM canvas_restore_operations WHERE id = ?',
               command.operationId,
            )
            await this.ctx.storage.sync()
         }
         throw error
      }
      return this.resumeRestore(command.operationId)
   }
   private async resumeRestore(operationId: string): Promise<Record<string, unknown>> {
      const operation = this.restoreOperation(operationId)
      if (!operation) throw new Error('OPERATION_NOT_FOUND')
      if (operation.expires_at <= Date.now() && operation.status !== 'index-pending') {
         this.ctx.storage.sql.exec(
            "UPDATE canvas_restore_operations SET status = 'expired', result_json = NULL, last_error = NULL, retry_at = NULL WHERE id = ?",
            operationId,
         )
         await this.ctx.storage.sync()
         throw new Error('OPERATION_EXPIRED')
      }
      if (operation.status === 'succeeded') return JSON.parse(operation.result_json ?? '{}')
      if (operation.status === 'index-pending') {
         const result = JSON.parse(operation.result_json ?? '{}') as Record<string, unknown>
         if (this.consumeTestFailure('generation-index'))
            throw new Error('GENERATION_INDEX_UNAVAILABLE')
         await recordGenerationIndex(
            this.env,
            this.documentId,
            operationId,
            result.generation as number,
         )
         result.status = 'succeeded'
         this.ctx.storage.sql.exec(
            "UPDATE canvas_restore_operations SET status = 'succeeded', result_json = ?, last_error = NULL, retry_at = NULL, retry_count = 0, expires_at = ? WHERE id = ?",
            JSON.stringify(result),
            Date.now() + versionRetentionMs,
            operationId,
         )
         await this.ctx.storage.sync()
         this.broadcastVersionsChanged()
         return result
      }
      if (operation.status === 'failed') throw new Error('RESTORE_FAILED')
      if (operation.status === 'preparing') {
         await this.cleanVersions(Date.now(), 'pre-restore', operation.version_id)
         const existingSnapshot = this.ctx.storage.sql
            .exec<{
               created_at: string
            }>(
               'SELECT created_at FROM canvas_versions WHERE id = ? AND document_id = ?',
               operation.pre_restore_version_id,
               this.documentId,
            )
            .toArray()[0]
         if (!existingSnapshot) {
            const { captured, snapshot } = this.captureVersionSnapshot()
            const createdAt = new Date().toISOString()
            const revision = captured.documentClock ?? 0
            this.ctx.storage.sql.exec(
               'INSERT INTO canvas_versions (id, document_id, kind, name, created_by, created_at, schema_json, sdk_version, generation, revision, snapshot_json) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
               operation.pre_restore_version_id,
               this.documentId,
               'pre-restore',
               '還原前快照',
               operation.created_by,
               createdAt,
               JSON.stringify(captured.schema),
               '5.5.2',
               this.generation,
               revision,
               JSON.stringify(snapshot),
            )
            this.ctx.storage.sql.exec(
               "UPDATE canvas_restore_operations SET status = 'prepared' WHERE id = ?",
               operationId,
            )
            await this.ctx.storage.sync()
            this.broadcastVersionsChanged()
         } else {
            this.ctx.storage.sql.exec(
               "UPDATE canvas_restore_operations SET status = 'prepared' WHERE id = ?",
               operationId,
            )
            await this.ctx.storage.sync()
         }
      }
      const prepared = this.restoreOperation(operationId)
      if (prepared?.status !== 'prepared') throw new Error('RESTORE_RECOVERY_REQUIRED')
      const target = this.ctx.storage.sql
         .exec<{
            schema_json: string
            sdk_version: string
            generation: number
            revision: number
            snapshot_json: string
         }>(
            'SELECT schema_json, sdk_version, generation, revision, snapshot_json FROM canvas_versions WHERE id = ? AND document_id = ?',
            prepared.version_id,
            this.documentId,
         )
         .toArray()[0]
      const before = this.ctx.storage.sql
         .exec<{
            schema_json: string
            sdk_version: string
            generation: number
            revision: number
            snapshot_json: string
            created_at: string
         }>(
            'SELECT schema_json, sdk_version, generation, revision, snapshot_json, created_at FROM canvas_versions WHERE id = ? AND document_id = ?',
            prepared.pre_restore_version_id,
            this.documentId,
         )
         .toArray()[0]
      if (!target || !before) throw new Error('RESTORE_RECOVERY_REQUIRED')
      const beforePayload = {
         id: prepared.pre_restore_version_id,
         documentId: this.documentId,
         kind: 'pre-restore',
         name: '還原前快照',
         createdBy: prepared.created_by,
         createdAt: before.created_at,
         schema: JSON.parse(before.schema_json),
         sdkVersion: before.sdk_version,
         generation: before.generation,
         revision: before.revision,
         snapshot: JSON.parse(before.snapshot_json),
      }
      if (this.consumeTestFailure('pre-restore-index')) throw new Error('VERSION_INDEX_UNAVAILABLE')
      await persistSnapshotIndex(beforePayload, this.env)
      if (this.generation !== prepared.generation_before) throw new Error('GENERATION_MISMATCH')
      const result = {
         operationId,
         versionId: prepared.version_id,
         preRestoreVersionId: prepared.pre_restore_version_id,
         generation: prepared.generation_before + 1,
         status: 'index-pending',
      }
      const storedSnapshot = JSON.parse(target.snapshot_json) as Record<string, unknown>
      if (!supportedSnapshot(storedSnapshot, target.sdk_version))
         throw new Error('SNAPSHOT_INCOMPATIBLE')
      const schema = supportedCanvasSchema(storedSnapshot.schema)
      if (!schema) throw new Error('SNAPSHOT_INCOMPATIBLE')
      const snapshot = { ...storedSnapshot, schema }
      this.suppressAutoSnapshot = true
      try {
         this.ctx.storage.transactionSync(() => {
            this.room.loadSnapshot(snapshot)
            this.ctx.storage.sql.exec(
               'UPDATE canvas_state SET generation = ? WHERE id = 1',
               result.generation,
            )
            this.ctx.storage.sql.exec(
               "UPDATE canvas_restore_operations SET status = 'index-pending', result_json = ?, last_error = NULL, retry_at = ?, retry_count = 0 WHERE id = ?",
               JSON.stringify(result),
               Date.now() + automaticRetryDelaysMs[0],
               operationId,
            )
            this.ctx.storage.sql.exec(
               'UPDATE canvas_snapshot_schedule SET generation = ?, covered_revision = ?, auto_due_at = NULL, retry_at = NULL, retry_count = 0, last_error = NULL WHERE id = 1',
               result.generation,
               this.sqlite.getSnapshot().documentClock ?? 0,
            )
         })
      } finally {
         this.suppressAutoSnapshot = false
      }
      await this.ctx.storage.sync()
      await this.scheduleAlarm()
      for (const session of this.room.getSessions()) this.room.closeSession(session.sessionId)
      return this.resumeRestore(operationId)
   }
   private async triggerAutomaticSnapshot() {
      this.ctx.storage.sql.exec(
         'UPDATE canvas_snapshot_schedule SET auto_due_at = ? WHERE id = 1',
         Date.now(),
      )
      const attemptedRevision = this.sqlite.getSnapshot().documentClock ?? 0
      try {
         await this.makeAutomaticSnapshot()
      } catch (error) {
         await this.recordAutomaticFailure(error, attemptedRevision)
         throw error
      }
      await this.scheduleAlarm()
      return this.automaticSnapshotStatus()
   }
   async alarm() {
      const now = Date.now()
      const active = this.ctx.storage.sql
         .exec<{
            id: string
         }>(
            "SELECT id FROM canvas_restore_operations WHERE status IN ('preparing', 'prepared', 'index-pending') AND (retry_at IS NULL OR retry_at <= ?) ORDER BY created_at LIMIT 1",
            now,
         )
         .toArray()[0]
      if (active) {
         try {
            await this.serializeRestore(active.id, () => this.resumeRestore(active.id))
         } catch (error) {
            this.ctx.storage.sql.exec(
               'UPDATE canvas_restore_operations SET last_error = ? WHERE id = ?',
               error instanceof Error ? error.message : 'RESTORE_RECOVERY_REQUIRED',
               active.id,
            )
         }
      }
      const schedule = this.ctx.storage.sql
         .exec<{
            auto_due_at: number | null
            retry_at: number | null
            cleanup_at: number
         }>('SELECT auto_due_at, retry_at, cleanup_at FROM canvas_snapshot_schedule WHERE id = 1')
         .one()
      if (schedule.cleanup_at <= now) {
         try {
            await this.cleanVersions(now)
            this.ctx.storage.sql.exec(
               "UPDATE canvas_restore_operations SET status = 'expired', result_json = NULL, last_error = NULL, retry_at = NULL WHERE expires_at <= ? AND status <> 'index-pending'",
               now,
            )
            this.ctx.storage.sql.exec(
               'UPDATE canvas_snapshot_schedule SET cleanup_at = ? WHERE id = 1',
               now + cleanupIntervalMs,
            )
         } catch {
            this.ctx.storage.sql.exec(
               'UPDATE canvas_snapshot_schedule SET cleanup_at = ? WHERE id = 1',
               now + automaticRetryDelaysMs[0],
            )
         }
      }
      if (
         !active &&
         ((schedule.auto_due_at ?? Infinity) <= now || (schedule.retry_at ?? Infinity) <= now)
      ) {
         const attemptedRevision = this.sqlite.getSnapshot().documentClock ?? 0
         try {
            await this.makeAutomaticSnapshot()
         } catch (error) {
            await this.recordAutomaticFailure(error, attemptedRevision)
         }
      }
      await this.scheduleAlarm()
   }
   async fetch(request: Request) {
      const accessHeader = request.headers.get('X-Canvas-Access')
      if (!accessHeader) return new Response('Unauthorized', { status: 401 })
      const access: Access = JSON.parse(accessHeader)
      const url = new URL(request.url)
      const existingDocument = this.ctx.storage.sql
         .exec<{
            document_id: string
         }>('SELECT document_id FROM canvas_room_meta WHERE id = 1')
         .toArray()[0]?.document_id
      if (existingDocument && existingDocument !== access.documentId)
         return new Response('Not found', { status: 404, headers: noStore })
      this.ctx.storage.sql.exec(
         'INSERT OR IGNORE INTO canvas_room_meta (id, document_id) VALUES (1, ?)',
         access.documentId,
      )
      await this.reconcileAutoSnapshotSchedule()
      const generation = this.ctx.storage.sql
         .exec<{
            generation: number
         }>('SELECT generation FROM canvas_state WHERE id = 1')
         .one().generation
      if (url.pathname.endsWith('/__test/generation')) {
         if (
            !this.env.TEST_CONTROL_SECRET ||
            request.headers.get('X-Test-Control-Secret') !== this.env.TEST_CONTROL_SECRET
         )
            return new Response('Not found', { status: 404 })
         if (request.method !== 'POST') return new Response('Method not allowed', { status: 405 })
         if (access.role !== 'owner') return new Response('Forbidden', { status: 403 })
         const nextGeneration = generation + 1
         this.ctx.storage.sql.exec(
            'UPDATE canvas_state SET generation = ? WHERE id = 1',
            nextGeneration,
         )
         return Response.json({ generation: nextGeneration }, { headers: noStore })
      }
      if (url.pathname.endsWith('/__test/automatic-snapshot')) {
         if (
            !this.env.TEST_CONTROL_SECRET ||
            request.headers.get('X-Test-Control-Secret') !== this.env.TEST_CONTROL_SECRET
         )
            return new Response('Not found', { status: 404 })
         if (request.method !== 'POST') return new Response('Method not allowed', { status: 405 })
         if (access.role !== 'owner') return new Response('Forbidden', { status: 403 })
         try {
            return Response.json(await this.triggerAutomaticSnapshot(), { headers: noStore })
         } catch (error) {
            const code = error instanceof Error ? error.message : 'VERSION_INDEX_UNAVAILABLE'
            return Response.json({ error: code }, { status: 503, headers: noStore })
         }
      }
      if (url.pathname.endsWith('/__test/failure')) {
         if (
            !this.env.TEST_CONTROL_SECRET ||
            request.headers.get('X-Test-Control-Secret') !== this.env.TEST_CONTROL_SECRET
         )
            return new Response('Not found', { status: 404, headers: noStore })
         if (request.method !== 'POST') return new Response('Method not allowed', { status: 405 })
         if (access.role !== 'owner') return new Response('Forbidden', { status: 403 })
         const body = (await request.json().catch(() => null)) as {
            point?: unknown
         } | null
         const columns: Record<string, string> = {
            'automatic-index': 'fail_automatic_index',
            'pre-restore-index': 'fail_pre_restore_index',
            'generation-index': 'fail_generation_index',
         }
         const column = typeof body?.point === 'string' ? columns[body.point] : undefined
         if (!column)
            return Response.json({ error: 'VALIDATION_FAILED' }, { status: 422, headers: noStore })
         this.ctx.storage.sql.exec(`UPDATE canvas_test_controls SET ${column} = 1 WHERE id = 1`)
         await this.ctx.storage.sync()
         return Response.json({ armed: body?.point }, { headers: noStore })
      }
      if (url.pathname.endsWith('/__test/alarm')) {
         if (
            !this.env.TEST_CONTROL_SECRET ||
            request.headers.get('X-Test-Control-Secret') !== this.env.TEST_CONTROL_SECRET
         )
            return new Response('Not found', { status: 404, headers: noStore })
         if (request.method !== 'POST') return new Response('Method not allowed', { status: 405 })
         if (access.role !== 'owner') return new Response('Forbidden', { status: 403 })
         const body = (await request.json().catch(() => null)) as {
            force?: unknown
         } | null
         const now = Date.now()
         if (body?.force === 'automatic') {
            this.ctx.storage.sql.exec(
               'UPDATE canvas_snapshot_schedule SET auto_due_at = ?, retry_at = ? WHERE id = 1',
               now,
               now,
            )
         } else if (body?.force === 'restore') {
            this.ctx.storage.sql.exec(
               "UPDATE canvas_restore_operations SET retry_at = ? WHERE status = 'index-pending'",
               now,
            )
         } else if (body?.force === 'cleanup') {
            this.ctx.storage.sql.exec(
               'UPDATE canvas_snapshot_schedule SET cleanup_at = ? WHERE id = 1',
               now,
            )
         } else if (body?.force !== undefined) {
            return Response.json({ error: 'VALIDATION_FAILED' }, { status: 422, headers: noStore })
         }
         await this.ctx.storage.sync()
         await this.alarm()
         return Response.json({ status: 'complete' }, { headers: noStore })
      }
      if (url.pathname.endsWith('/__test/age')) {
         if (
            !this.env.TEST_CONTROL_SECRET ||
            request.headers.get('X-Test-Control-Secret') !== this.env.TEST_CONTROL_SECRET
         )
            return new Response('Not found', { status: 404, headers: noStore })
         if (request.method !== 'POST') return new Response('Method not allowed', { status: 405 })
         if (access.role !== 'owner') return new Response('Forbidden', { status: 403 })
         const body = (await request.json().catch(() => null)) as {
            versionId?: unknown
            ageMs?: unknown
         } | null
         if (
            typeof body?.versionId !== 'string' ||
            !/^[0-9a-f-]{36}$/.test(body.versionId) ||
            typeof body.ageMs !== 'number' ||
            !Number.isSafeInteger(body.ageMs) ||
            body.ageMs < 0 ||
            body.ageMs > 365 * 24 * 60 * 60 * 1000
         )
            return Response.json({ error: 'VALIDATION_FAILED' }, { status: 422, headers: noStore })
         const updated = this.ctx.storage.sql.exec(
            "UPDATE canvas_versions SET created_at = ? WHERE id = ? AND document_id = ? AND kind IN ('automatic', 'pre-restore')",
            new Date(Date.now() - body.ageMs).toISOString(),
            body.versionId,
            access.documentId,
         )
         if (updated.rowsWritten === 0)
            return Response.json({ error: 'VERSION_NOT_FOUND' }, { status: 404, headers: noStore })
         await this.ctx.storage.sync()
         return Response.json({ aged: body.versionId }, { headers: noStore })
      }
      if (url.pathname.endsWith('/session')) {
         if (request.method !== 'POST') return new Response('Method not allowed', { status: 405 })
         return Response.json({ generation }, { headers: noStore })
      }
      if (access.generation !== generation)
         return Response.json(
            { code: 'GENERATION_MISMATCH', generation },
            { status: 409, headers: noStore },
         )
      if (url.pathname.endsWith('/versions/status')) {
         if (request.method !== 'GET') return new Response('Method not allowed', { status: 405 })
         return Response.json(await this.automaticSnapshotStatus(), { headers: noStore })
      }
      if (url.pathname.endsWith('/restore')) {
         if (access.role !== 'owner') return Response.json({ error: 'FORBIDDEN' }, { status: 403 })
         try {
            if (request.method === 'GET') {
               const operationId = url.searchParams.get('operationId') ?? ''
               if (!/^[0-9a-f-]{36}$/.test(operationId)) throw new Error('OPERATION_NOT_FOUND')
               const operation = this.restoreOperation(operationId)
               if (!operation || operation.created_by !== access.userId)
                  throw new Error('OPERATION_NOT_FOUND')
               return Response.json(
                  await this.serializeRestore(operationId, () => this.resumeRestore(operationId)),
                  { headers: noStore },
               )
            }
            if (request.method !== 'POST')
               return new Response('Method not allowed', { status: 405, headers: noStore })
            const body = await request.text()
            if (body.length > 4096) throw new Error('VALIDATION_FAILED')
            const command = JSON.parse(body) as {
               operationId?: unknown
               versionId?: unknown
               source?: {
                  kind?: unknown
                  generation?: unknown
                  revision?: unknown
                  sdkVersion?: unknown
               }
            }
            if (
               !command ||
               typeof command.operationId !== 'string' ||
               !/^[0-9a-f-]{36}$/.test(command.operationId) ||
               typeof command.versionId !== 'string' ||
               !/^[0-9a-f-]{36}$/.test(command.versionId)
            )
               throw new Error('VALIDATION_FAILED')
            return Response.json(
               await this.serializeRestore(command.operationId, () =>
                  this.prepareRestore(access, {
                     operationId: command.operationId as string,
                     versionId: command.versionId as string,
                     source: command.source,
                  }),
               ),
               { headers: noStore },
            )
         } catch (error) {
            const code = error instanceof Error ? error.message : 'RESTORE_RECOVERY_REQUIRED'
            const status =
               code === 'VERSION_NOT_FOUND' || code === 'OPERATION_NOT_FOUND'
                  ? 404
                  : code === 'VERSION_GONE' || code === 'OPERATION_EXPIRED'
                    ? 410
                    : code === 'VALIDATION_FAILED'
                      ? 422
                      : code === 'RESTORE_BUSY' ||
                          code === 'VERSION_LIMIT' ||
                          code === 'OPERATION_CONFLICT' ||
                          code === 'RESTORE_FAILED' ||
                          code === 'GENERATION_MISMATCH' ||
                          code === 'SNAPSHOT_INCOMPATIBLE'
                        ? 409
                        : 503
            return Response.json({ error: code }, { status, headers: noStore })
         }
      }
      if (url.pathname.endsWith('/versions')) {
         if (request.method === 'GET') {
            const versionId = url.searchParams.get('id')
            if (versionId) {
               const version = this.ctx.storage.sql
                  .exec<{
                     metadata: string
                     snapshot_json: string
                  }>(
                     `SELECT json_object('id', id, 'documentId', document_id, 'kind', kind,
                     'name', name, 'createdBy', created_by, 'createdAt', created_at,
                     'sdkVersion', sdk_version, 'generation', generation, 'revision', revision) AS metadata,
                     snapshot_json FROM canvas_versions WHERE id = ? AND document_id = ?`,
                     versionId,
                     access.documentId,
                  )
                  .toArray()[0]
               if (!version)
                  return Response.json(
                     { error: 'VERSION_NOT_FOUND' },
                     { status: 404, headers: noStore },
                  )
               if (JSON.parse(version.metadata).sdkVersion !== '5.5.2')
                  return Response.json(
                     { error: 'SNAPSHOT_INCOMPATIBLE', supportedSdkVersion: '5.5.2' },
                     { status: 409, headers: noStore },
                  )
               return Response.json(
                  { ...JSON.parse(version.metadata), snapshot: JSON.parse(version.snapshot_json) },
                  { headers: noStore },
               )
            }
            const rows = this.ctx.storage.sql
               .exec<{
                  id: string
                  document_id: string
                  kind: string
                  name: string
                  created_by: string
                  created_at: string
                  sdk_version: string
                  generation: number
                  revision: number
               }>(
                  'SELECT id, document_id, kind, name, created_by, created_at, sdk_version, generation, revision FROM canvas_versions WHERE document_id = ? ORDER BY created_at DESC',
                  access.documentId,
               )
               .toArray()
            return Response.json({ versions: rows }, { headers: noStore })
         }
         if (request.method !== 'POST')
            return new Response('Method not allowed', { status: 405, headers: noStore })
         if (access.role === 'viewer')
            return Response.json({ error: 'FORBIDDEN' }, { status: 403, headers: noStore })
         const activeRestore = this.ctx.storage.sql
            .exec<{
               id: string
            }>(
               "SELECT id FROM canvas_restore_operations WHERE status IN ('preparing', 'prepared') LIMIT 1",
            )
            .toArray()[0]
         if (activeRestore)
            return Response.json({ error: 'RESTORE_BUSY' }, { status: 409, headers: noStore })
         const input = (await request.json().catch(() => null)) as {
            name?: unknown
            operationId?: unknown
            [key: string]: unknown
         } | null
         const name = typeof input?.name === 'string' ? input.name.trim() : ''
         if (
            !name ||
            name.length > 120 ||
            typeof input?.operationId !== 'string' ||
            !/^[0-9a-f-]{36}$/.test(input.operationId) ||
            Object.keys(input ?? {}).some((key) => !['name', 'operationId'].includes(key))
         )
            return Response.json({ error: 'VALIDATION_FAILED' }, { status: 422, headers: noStore })
         await this.cleanVersions(Date.now())
         const found = this.ctx.storage.sql
            .exec<{
               id: string
               document_id: string
               name: string
            }>('SELECT id, document_id, name FROM canvas_versions WHERE id = ?', input.operationId)
            .toArray()[0]
         if (found) {
            if (found.name !== name || found.document_id !== access.documentId)
               return Response.json(
                  { error: 'OPERATION_CONFLICT' },
                  { status: 409, headers: noStore },
               )
            await this.ctx.storage.sync()
            return Response.json({ id: found.id, duplicate: true }, { headers: noStore })
         }
         const count = this.ctx.storage.sql
            .exec<{
               count: number
            }>(
               "SELECT COUNT(*) AS count FROM canvas_versions WHERE document_id = ? AND kind = 'milestone'",
               access.documentId,
            )
            .one().count
         if (count >= 50)
            return Response.json({ error: 'VERSION_LIMIT' }, { status: 409, headers: noStore })
         const captured = this.sqlite.getSnapshot()
         const snapshot = {
            store: Object.fromEntries(captured.documents.map(({ state }) => [state.id, state])),
            schema: captured.schema,
         }
         const createdAt = new Date().toISOString()
         this.ctx.storage.sql.exec(
            'INSERT INTO canvas_versions (id, document_id, kind, name, created_by, created_at, schema_json, sdk_version, generation, revision, snapshot_json) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
            input.operationId,
            access.documentId,
            'milestone',
            name,
            access.userId,
            createdAt,
            JSON.stringify(captured.schema),
            '5.5.2',
            generation,
            captured.documentClock ?? 0,
            JSON.stringify(snapshot),
         )
         await this.ctx.storage.sync()
         this.broadcastVersionsChanged()
         return Response.json(
            {
               id: input.operationId,
               documentId: access.documentId,
               kind: 'milestone',
               name,
               createdBy: access.userId,
               createdAt,
               schema: captured.schema,
               sdkVersion: '5.5.2',
               generation,
               revision: captured.documentClock ?? 0,
               snapshot,
            },
            { status: 201, headers: noStore },
         )
      }
      if (url.pathname.endsWith('/checkpoint')) {
         if (request.method !== 'POST') return new Response('Method not allowed', { status: 405 })
         const activeRestore = this.ctx.storage.sql
            .exec<{
               id: string
            }>(
               "SELECT id FROM canvas_restore_operations WHERE status IN ('preparing', 'prepared') LIMIT 1",
            )
            .toArray()[0]
         if (activeRestore)
            return Response.json({ error: 'RESTORE_BUSY' }, { status: 409, headers: noStore })
         // Capture authoritative accepted records before waiting for physical durability.
         // A later local edit cannot be covered by this earlier checkpoint.
         const captured = this.sqlite.getSnapshot()
         const store = Object.fromEntries(captured.documents.map(({ state }) => [state.id, state]))
         await this.ctx.storage.sync()
         return Response.json({
            instanceId: this.instanceId,
            generation,
            revision: captured.documentClock ?? 0,
            snapshot: { store, schema: captured.schema },
         })
      }
      const sessionId = url.searchParams.get('sessionId')
      if (
         request.method !== 'GET' ||
         request.headers.get('Upgrade')?.toLowerCase() !== 'websocket' ||
         !sessionId ||
         sessionId.length > 128
      )
         return new Response('WebSocket required', { status: 400 })
      const activeRestore = this.ctx.storage.sql
         .exec<{
            id: string
         }>(
            "SELECT id FROM canvas_restore_operations WHERE status IN ('preparing', 'prepared') LIMIT 1",
         )
         .toArray()[0]
      if (activeRestore)
         return Response.json({ error: 'RESTORE_BUSY' }, { status: 409, headers: noStore })
      const { 0: client, 1: server } = new WebSocketPair()
      server.accept()
      this.room.handleSocketConnect({
         sessionId,
         socket: {
            send: (data) => server.send(data),
            close: (code, reason) => server.close(code, reason),
            get readyState() {
               return server.readyState
            },
         },
         isReadonly: access.role === 'viewer',
         objectAccess: 'read',
      })
      server.addEventListener('message', (event) => {
         const activeRestore = this.ctx.storage.sql
            .exec<{
               id: string
            }>(
               "SELECT id FROM canvas_restore_operations WHERE status IN ('preparing', 'prepared') LIMIT 1",
            )
            .toArray()[0]
         if (activeRestore) {
            server.close(1013, 'Restore in progress')
            return
         }
         if (access.expiresAt <= Date.now()) {
            server.close(1008, 'Session expired')
            return
         }
         this.room.handleSocketMessage(sessionId, event.data)
      })
      server.addEventListener('error', () => this.room.handleSocketError(sessionId))
      const expiry = setTimeout(
         () => server.close(1008, 'Session expired'),
         Math.min(access.expiresAt - Date.now(), 2147483647),
      )
      server.addEventListener('close', () => {
         clearTimeout(expiry)
         this.room.handleSocketClose(sessionId)
      })
      return new Response(null, { status: 101, webSocket: client })
   }
}

export default worker
