import { NextResponse } from 'next/server'
import {
   documentCommentAccess,
   noAccess,
   rpcFailure,
   safeShareToken,
} from '@/lib/document-comments'
import { fail } from '@/lib/documents'
import { uuid } from '@/lib/sharing'

export const GET = async (
   request: Request,
   {
      params,
   }: {
      params: Promise<{
         id: string
      }>
   },
) => {
   const { id } = await params
   if (!uuid(id)) return fail('NOT_FOUND', 404)
   const url = new URL(request.url)
   const shareToken = safeShareToken(
      request.headers.get('x-document-share-token') ?? url.searchParams.get('shareToken'),
   )
   try {
      const access = await documentCommentAccess(request, id, shareToken)
      if (!access.role) return noAccess(access, shareToken)
      const { data, error } = await access.client.rpc('get_document_comment_sequence', {
         target_doc: id,
         share_token: shareToken,
      })
      if (error) return rpcFailure(error)
      return NextResponse.json(
         { sequence: Number(data) },
         { headers: { 'Cache-Control': 'private, no-store' } },
      )
   } catch {
      return fail('SERVICE_UNAVAILABLE', 503)
   }
}
