import { fail } from '@/lib/documents'
import { readJsonObject } from '@/lib/http'
import { ownerOperation, uuid } from '@/lib/sharing'

type Context = {
   params: Promise<{
      id: string
   }>
}
export const GET = async (request: Request, { params }: Context) => {
   return ownerOperation(request, (await params).id, 'document_access_settings', {})
}
export const POST = async (request: Request, { params }: Context) => {
   const body = await readJsonObject(request)
   if (!uuid(body?.userId)) return fail('VALIDATION_FAILED', 422)
   return ownerOperation(request, (await params).id, 'set_document_editor', {
      editor_id: body.userId,
      enable: true,
   })
}
