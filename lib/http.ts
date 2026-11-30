const isJsonObject = (value: unknown): value is Record<string, unknown> =>
   value !== null && typeof value === 'object' && !Array.isArray(value)

export const readJsonObject = async (request: Request): Promise<Record<string, unknown> | null> => {
   const value: unknown = await request.json().catch(() => null)
   return isJsonObject(value) ? value : null
}

export const readTextBodyLimited = async (request: Request, maximumBytes: number) => {
   const reader = request.body?.getReader()
   if (!reader) return ''
   const chunks: Uint8Array[] = []
   let totalBytes = 0
   for (;;) {
      const { value, done } = await reader.read()
      if (done) break
      totalBytes += value.byteLength
      if (totalBytes > maximumBytes) {
         await reader.cancel().catch(() => undefined)
         return null
      }
      chunks.push(value)
   }
   const body = new Uint8Array(totalBytes)
   let offset = 0
   for (const chunk of chunks) {
      body.set(chunk, offset)
      offset += chunk.byteLength
   }
   return new TextDecoder().decode(body)
}

export const requestOrigin = (request: Request) => {
   const url = new URL(request.url)
   // Next normalizes request.url's hostname; retain the incoming browser authority.
   return `${url.protocol}//${request.headers.get('host') ?? url.host}`
}
export const validOrigin = (request: Request) => {
   const origin = request.headers.get('origin')
   if (!origin) return true
   try {
      return new URL(origin).origin === requestOrigin(request)
   } catch {
      return false
   }
}
