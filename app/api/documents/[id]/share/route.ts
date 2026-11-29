import { ownerOperation } from '@/lib/sharing'

type Context = {
   params: Promise<{
      id: string
   }>
}
export const POST = async (request: Request, { params }: Context) => {
   const { id } = await params
   return ownerOperation(request, id, 'set_document_share', { enable: true })
}
export const DELETE = async (request: Request, { params }: Context) => {
   const { id } = await params
   return ownerOperation(request, id, 'set_document_share', { enable: false })
}
