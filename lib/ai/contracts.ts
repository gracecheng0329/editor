export const AI_MODES = ['auto', 'architecture', 'flowchart', 'text'] as const
export type AiMode = (typeof AI_MODES)[number]
export const AI_LANGUAGES = ['繁體中文', 'English', '日本語'] as const

export const AI_NODE_KINDS = [
   'service',
   'database',
   'queue',
   'client',
   'storage',
   'external',
   'group',
   'generic',
] as const
export type AiNodeKind = (typeof AI_NODE_KINDS)[number]
export const AI_NODE_SHAPES = ['rectangle', 'rounded', 'ellipse', 'diamond'] as const
export type AiNodeShape = (typeof AI_NODE_SHAPES)[number]

export type AiDiagramNode = {
   id: string
   label: string
   description?: string
   kind?: AiNodeKind
   x: number
   y: number
   shape?: AiNodeShape
}
export type AiDiagramEdge = { id?: string; from: string; to: string; label?: string }
export type AiDiagram = { nodes: AiDiagramNode[]; edges: AiDiagramEdge[] }
export type AiArtifact =
   | { id: string; kind: 'text'; status: 'ready' | 'inserted'; text: string; sourceRequestId: string }
   | {
        id: string
        kind: 'diagram'
        status: 'ready' | 'inserted'
        diagram: AiDiagram
        sourceRequestId: string
     }
export type AiChatMessage = {
   id: string
   role: 'user' | 'assistant'
   content: string
   mode: AiMode
   createdAt: string
   artifact?: AiArtifact
}
export type AiCanvasContext = {
   title?: string
   text?: string
   nodes?: Array<Pick<AiDiagramNode, 'id' | 'label' | 'kind' | 'x' | 'y'>>
   edges?: AiDiagramEdge[]
}
export type AiGenerateRequest = {
   clientRequestId: string
   message: string
   mode: AiMode
   language?: string
   context?: { selection?: AiCanvasContext; page?: AiCanvasContext }
}

const isObject = (value: unknown): value is Record<string, unknown> =>
   value !== null && typeof value === 'object' && !Array.isArray(value)
const string = (value: unknown, maximum: number, minimum = 0) =>
   typeof value === 'string' && value.length >= minimum && value.length <= maximum ? value : null
const number = (value: unknown) =>
   typeof value === 'number' && Number.isFinite(value) && value >= -10_000 && value <= 10_000
      ? value
      : null
const identifier = (value: unknown) => {
   const result = string(value, 64, 1)
   return result && /^[A-Za-z0-9_-]+$/.test(result) ? result : null
}
const requestId = (value: unknown) => {
   const result = string(value, 64, 1)
   return result && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(result)
      ? result
      : null
}

export const readDiagram = (value: unknown): AiDiagram | null => {
   if (!isObject(value) || !Array.isArray(value.nodes) || !Array.isArray(value.edges)) return null
   if (value.nodes.length < 1 || value.nodes.length > 30 || value.edges.length > 60) return null
   if (JSON.stringify(value).length > 30_000) return null
   const nodes: AiDiagramNode[] = []
   const ids = new Set<string>()
   for (const raw of value.nodes) {
      if (!isObject(raw)) return null
      const id = identifier(raw.id)
      const label = string(raw.label, 160, 1)
      const x = number(raw.x)
      const y = number(raw.y)
      const description = raw.description === undefined ? undefined : string(raw.description, 500)
      const kind = raw.kind === undefined ? undefined : raw.kind
      const shape = raw.shape === undefined ? undefined : raw.shape
      if (
         !id ||
         !label ||
         x === null ||
         y === null ||
         description === null ||
         (kind !== undefined && !AI_NODE_KINDS.includes(kind as AiNodeKind)) ||
         (shape !== undefined && !AI_NODE_SHAPES.includes(shape as AiNodeShape)) ||
         ids.has(id)
      )
         return null
      ids.add(id)
      nodes.push({ id, label, x, y, ...(description ? { description } : {}), ...(kind ? { kind: kind as AiNodeKind } : {}), ...(shape ? { shape: shape as AiNodeShape } : {}) })
   }
   const edges: AiDiagramEdge[] = []
   for (const raw of value.edges) {
      if (!isObject(raw)) return null
      const from = identifier(raw.from)
      const to = identifier(raw.to)
      const id = raw.id === undefined ? undefined : identifier(raw.id)
      const label = raw.label === undefined ? undefined : string(raw.label, 160)
      if (!from || !to || from === to || !ids.has(from) || !ids.has(to) || id === null || label === null)
         return null
      edges.push({ from, to, ...(id ? { id } : {}), ...(label ? { label } : {}) })
   }
   return { nodes, edges }
}

const readContext = (value: unknown): AiCanvasContext | null => {
   if (!isObject(value)) return null
   const title = value.title === undefined ? undefined : string(value.title, 200)
   const text = value.text === undefined ? undefined : string(value.text, 8000)
   if (title === null || text === null) return null
   if (value.nodes === undefined && value.edges === undefined) return { ...(title ? { title } : {}), ...(text ? { text } : {}) }
   if (
      Array.isArray(value.nodes) &&
      value.nodes.length === 0 &&
      (value.edges === undefined || (Array.isArray(value.edges) && value.edges.length === 0))
   )
      return { ...(title ? { title } : {}), ...(text ? { text } : {}) }
   const diagram = readDiagram({ nodes: value.nodes ?? [], edges: value.edges ?? [] })
   if (!diagram) return null
   return { ...(title ? { title } : {}), ...(text ? { text } : {}), ...diagram }
}

export const readGenerateRequest = (value: unknown): AiGenerateRequest | null => {
   if (!isObject(value)) return null
   const clientRequestId = requestId(value.clientRequestId)
   const message = string(value.message, 4000, 1)
   const mode = value.mode
   const language = value.language === undefined ? undefined : string(value.language, 35, 1)
   if (
      !clientRequestId ||
      !message ||
      !AI_MODES.includes(mode as AiMode) ||
      language === null ||
      (language !== undefined && !AI_LANGUAGES.includes(language as (typeof AI_LANGUAGES)[number]))
   )
      return null
   let context: AiGenerateRequest['context']
   if (value.context !== undefined) {
      if (!isObject(value.context)) return null
      const selection = value.context.selection === undefined ? undefined : readContext(value.context.selection)
      const page = value.context.page === undefined ? undefined : readContext(value.context.page)
      if (selection === null || page === null || (selection === undefined && page === undefined)) return null
      const encoded = JSON.stringify({ ...(selection ? { selection } : {}), ...(page ? { page } : {}) })
      if (encoded.length > 16_384) return null
      context = { ...(selection ? { selection } : {}), ...(page ? { page } : {}) }
   }
   return { clientRequestId, message, mode: mode as AiMode, ...(language ? { language } : {}), ...(context ? { context } : {}) }
}

export const readArtifactInsertion = (value: unknown) => {
   if (!isObject(value) || value.status !== 'inserted') return null
   const artifactId = requestId(value.artifactId)
   return artifactId ? { artifactId, status: 'inserted' as const } : null
}
