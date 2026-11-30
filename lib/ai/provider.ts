import 'server-only'

import { createOpenAICompatible } from '@ai-sdk/openai-compatible'

const DEFAULT_MODEL = '@cf/meta/llama-3.3-70b-instruct-fp8-fast'
const AI_ACCOUNT_ID = process.env.CF_AI_ACCOUNT_ID
const AI_API_TOKEN = process.env.CF_AI_API_TOKEN
type JsonValue = null | boolean | number | string | JsonValue[] | { [key: string]: JsonValue }

export const AI_MODEL = process.env.CF_AI_MODEL || DEFAULT_MODEL
export const AI_MAX_GENERATION_MS = 90_000

export const cloudflareModel = () => {
   if (!AI_ACCOUNT_ID || !AI_API_TOKEN) throw new Error('AI_PROVIDER_NOT_CONFIGURED')
   const provider = createOpenAICompatible({
      name: 'cloudflareWorkersAI',
      baseURL: `https://api.cloudflare.com/client/v4/accounts/${AI_ACCOUNT_ID}/ai/v1`,
      apiKey: AI_API_TOKEN,
      includeUsage: true,
      supportsStructuredOutputs: true,
   })
   return provider(AI_MODEL)
}

export const structuredJson = (schema: { [key: string]: JsonValue }) => ({
   cloudflareWorkersAI: {
      response_format: {
         type: 'json_schema',
         json_schema: schema,
      },
   },
}) satisfies Record<string, JsonValue>

