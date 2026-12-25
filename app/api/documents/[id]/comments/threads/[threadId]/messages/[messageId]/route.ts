import { NextResponse } from 'next/server'
import { documentCommentAccess, rpcFailure, safeShareToken } from '@/lib/document-comments'
import { fail } from '@/lib/documents'
import { readJsonObject, validOrigin } from '@/lib/http'
import { uuid } from '@/lib/sharing'

export const PATCH = async (
   request: Request,
   {
      params,
   }: {
      params: Promise<{
         id: string
         threadId: string
         messageId: string
      }>
   },
) => {
   if (!validOrigin(request)) return fail('FORBIDDEN', 403)
   const { id, threadId, messageId } = await params
   if (!uuid(id) || !uuid(threadId) || !uuid(messageId)) return fail('NOT_FOUND', 404)
   const input = await readJsonObject(request)
   if (!input || Object.keys(input).some((key) => !['body', 'shareToken'].includes(key)))
      return fail('VALIDATION_FAILED', 422)
   const body = typeof input.body === 'string' ? input.body.trim() : ''
   if (!body || body.length > 5000) return fail('VALIDATION_FAILED', 422)
   const shareToken = safeShareToken(input.shareToken)
   try {
      const access = await documentCommentAccess(request, id, shareToken)
      if (!access.user || !access.sessionActive) return fail('UNAUTHENTICATED', 401)
      if (!access.role) return fail('FORBIDDEN', 403)
      const { data, error } = await access.client.rpc('edit_document_comment_message', {
         target_doc: id,
         target_thread: threadId,
         target_message: messageId,
         body,
         share_token: shareToken,
      })
      if (error) return rpcFailure(error)
      return NextResponse.json(data, { headers: { 'Cache-Control': 'no-store' } })
   } catch {
      return fail('SERVICE_UNAVAILABLE', 503)
   }
}
