import { fail } from '@/lib/documents'
import { readJsonObject, validOrigin } from '@/lib/http'
import { createClient } from '@/lib/supabase/server'
export const POST = async (request: Request) => {
   if (!validOrigin(request)) return fail('FORBIDDEN', 403)
   try {
      const body = await readJsonObject(request)
      if (typeof body?.token !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(body.token))
         return fail('NOT_FOUND', 404)
      const client = await createClient()
      const { data, error } = await client.rpc('resolve_document_share', {
         share_token: body.token,
      })
      if (error) return fail('SERVICE_UNAVAILABLE', 503)
      return data ? Response.json(data) : fail('NOT_FOUND', 404)
   } catch {
      return fail('SERVICE_UNAVAILABLE', 503)
   }
}
