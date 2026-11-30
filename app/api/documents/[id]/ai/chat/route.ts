import { NextResponse } from 'next/server'
import { fail, identity } from '@/lib/documents'
import { readArtifactInsertion } from '@/lib/ai/contracts'
import { readTextBodyLimited, validOrigin } from '@/lib/http'

const isUuid = (value: string) =>
   /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value)

type RouteContext = { params: Promise<{ id: string }> }

const authorized = async (context: RouteContext) => {
   const { client, user } = await identity()
   if (!user) return { response: fail('UNAUTHENTICATED', 401) as Response }
   const { id } = await context.params
   if (!isUuid(id)) return { response: fail('NOT_FOUND', 404) as Response }
   return { client, user, documentId: id }
}

export const GET = async (_request: Request, context: RouteContext) => {
   try {
      const auth = await authorized(context)
      if ('response' in auth) return auth.response
      const { data, error } = await auth.client.rpc('ai_chat_history', {
         p_document_id: auth.documentId,
      })
      if (error) return error.code === 'P0002' ? fail('NOT_FOUND', 404) : fail('SERVICE_UNAVAILABLE', 503)
      return NextResponse.json(data, { headers: { 'Cache-Control': 'private, no-store' } })
   } catch {
      return fail('SERVICE_UNAVAILABLE', 503)
   }
}

export const DELETE = async (request: Request, context: RouteContext) => {
   if (!validOrigin(request)) return fail('FORBIDDEN', 403)
   try {
      const auth = await authorized(context)
      if ('response' in auth) return auth.response
      const { error } = await auth.client.rpc('clear_ai_chat', { p_document_id: auth.documentId })
      if (error) return error.code === 'P0002' ? fail('NOT_FOUND', 404) : fail('SERVICE_UNAVAILABLE', 503)
      return new Response(null, { status: 204, headers: { 'Cache-Control': 'no-store' } })
   } catch {
      return fail('SERVICE_UNAVAILABLE', 503)
   }
}

export const PATCH = async (request: Request, context: RouteContext) => {
   if (!validOrigin(request)) return fail('FORBIDDEN', 403)
   if (Number(request.headers.get('content-length') ?? 0) > 1024)
      return fail('PAYLOAD_TOO_LARGE', 413)
   try {
      const auth = await authorized(context)
      if ('response' in auth) return auth.response
      const body = await readTextBodyLimited(request, 1024)
      if (body === null) return fail('PAYLOAD_TOO_LARGE', 413)
      let input: unknown = null
      try {
         input = JSON.parse(body) as unknown
      } catch {}
      const parsed = readArtifactInsertion(input)
      if (!parsed) return fail('VALIDATION_FAILED', 422)
      const { data, error } = await auth.client.rpc('mark_ai_artifact_inserted', {
         p_document_id: auth.documentId,
         p_artifact_id: parsed.artifactId,
      })
      if (error) return error.code === 'P0002' ? fail('NOT_FOUND', 404) : fail('SERVICE_UNAVAILABLE', 503)
      return NextResponse.json({ artifact: data }, { headers: { 'Cache-Control': 'no-store' } })
   } catch {
      return fail('SERVICE_UNAVAILABLE', 503)
   }
}
