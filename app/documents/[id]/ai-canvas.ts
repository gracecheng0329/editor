'use client'

import {
   createShapeId,
   type Editor,
   renderPlaintextFromRichText,
   type TLArrowShape,
   type TLShape,
   toRichText,
} from 'tldraw'
import type { ArchitectureNode, NodeKind } from '@/app/web/whiteboard/architecture-shape'
import { type AiCanvasContext, type AiDiagram, readDiagram } from '@/lib/ai/contracts'

export type { AiCanvasContext, AiDiagram } from '@/lib/ai/contracts'

export type AiCanvasNode = {
   id: string
   label: string
   description?: string
   kind?: NodeKind
   x?: number
   y?: number
   shape?: 'rectangle' | 'diamond' | 'ellipse'
}
export type AiCanvasEdge = { from: string; to: string; label?: string }

const MAX_NODES = 30
const MAX_EDGES = 60
const MAX_TEXT = 8_000

const text = (editor: Editor, shape: TLShape) => {
   if (shape.type === 'architecture-node')
      return `${shape.props.title}\n${shape.props.subtitle}`.trim()
   if (shape.type === 'text' || shape.type === 'arrow' || shape.type === 'geo')
      return renderPlaintextFromRichText(editor, shape.props.richText)
   return ''
}

const serialise = (editor: Editor, shapes: TLShape[]) => {
   const supported = shapes.filter((shape) =>
      ['architecture-node', 'geo', 'text', 'arrow'].includes(shape.type),
   )
   const nodes = supported
      .filter((shape) => shape.type !== 'arrow')
      .map(
         (shape): AiCanvasNode => ({
            id: shape.id,
            label: text(editor, shape).slice(0, 500) || shape.type,
            ...(shape.type === 'architecture-node' ? { kind: shape.props.kind } : {}),
            x: Math.round(shape.x),
            y: Math.round(shape.y),
            ...(shape.type === 'geo' && shape.props.geo === 'diamond' ? { shape: 'diamond' } : {}),
         }),
      )
   const originalIds = new Map(nodes.map((node, index) => [node.id, `n${index + 1}`]))
   const included = new Set(nodes.map((node) => node.id))
   const edges = supported
      .filter((shape): shape is TLArrowShape => shape.type === 'arrow')
      .flatMap((arrow) => {
         const bindings = editor.getBindingsFromShape(arrow, 'arrow')
         const from = bindings.find((binding) => binding.props.terminal === 'start')?.toId
         const to = bindings.find((binding) => binding.props.terminal === 'end')?.toId
         return from && to && included.has(from) && included.has(to)
            ? [{ from, to, label: text(editor, arrow).slice(0, 160) || undefined }]
            : []
      })
   const contextNodes = nodes.map((node) => ({
      ...node,
      id: originalIds.get(node.id) ?? node.id,
      label: node.label.slice(0, 160),
      // Canvas storage nodes have no AI-contract counterpart; preserve their role without leaking props.
      ...(node.kind === 'storage' ? { kind: 'generic' as const } : {}),
   }))
   const contextEdges = edges.map((edge) => ({
      ...edge,
      from: originalIds.get(edge.from) ?? edge.from,
      to: originalIds.get(edge.to) ?? edge.to,
   }))
   const chars = [
      ...contextNodes.map((node) => node.label),
      ...contextEdges.map((edge) => edge.label ?? ''),
   ].join('').length
   if (nodes.length > MAX_NODES || edges.length > MAX_EDGES || chars > MAX_TEXT)
      throw new Error(
         `附件超過限制（最多 ${MAX_NODES} 個節點、${MAX_EDGES} 條連線與 ${MAX_TEXT} 字元）。`,
      )
   return { nodes: contextNodes, edges: contextEdges }
}

/** Creates the deliberately small, non-store context accepted by the AI API. */
export const createAiCanvasContext = (
   editor: Editor,
   scope: 'selection' | 'page',
): AiCanvasContext => {
   const shapes = scope === 'selection' ? editor.getSelectedShapes() : editor.getCurrentPageShapes()
   return { [scope]: serialise(editor, shapes) }
}

const nextPoint = (editor: Editor) => {
   const viewport = editor.getViewportPageBounds()
   const existing = editor.getCurrentPageShapes()
   const candidate = { x: viewport.x + 48, y: viewport.y + 48 }
   // Prefer a visible corner; a small stagger avoids repeatedly covering an earlier AI result.
   return {
      x: candidate.x + (existing.length % 4) * 34,
      y: candidate.y + (existing.length % 3) * 28,
   }
}

/** Inserts only validated native records; the caller persists artifact status afterwards. */
export const insertAiDiagram = (editor: Editor, artifactId: string, diagram: AiDiagram) => {
   const validated = readDiagram(diagram)
   if (!validated) throw new Error('圖表超過畫布插入限制。')
   if (editor.getCurrentPageShapes().some((shape) => shape.meta.aiArtifactId === artifactId))
      return false
   const origin = nextPoint(editor)
   const ids = new Map<string, ReturnType<typeof createShapeId>>()
   editor.markHistoryStoppingPoint('insert-ai-artifact')
   editor.run(() => {
      validated.nodes.forEach((node, index) => {
         const id = createShapeId()
         ids.set(node.id, id)
         const x = origin.x + (node.x ?? (index % 4) * 250)
         const y = origin.y + (node.y ?? Math.floor(index / 4) * 150)
         const meta = { aiArtifactId: artifactId }
         if (
            node.kind &&
            ['client', 'service', 'database', 'storage', 'queue'].includes(node.kind)
         ) {
            editor.createShape<ArchitectureNode>({
               id,
               type: 'architecture-node',
               x,
               y,
               meta,
               props: {
                  w: 216,
                  h: 98,
                  title: node.label,
                  subtitle: node.description ?? '',
                  kind: node.kind as NodeKind,
               },
            })
         } else {
            editor.createShape({
               id,
               type: 'geo',
               x,
               y,
               meta,
               props: {
                  w: 180,
                  h: 86,
                  geo: node.shape === 'rounded' ? 'rectangle' : (node.shape ?? 'rectangle'),
                  richText: toRichText(node.label),
               },
            })
         }
      })
      validated.edges.forEach((edge) => {
         const fromId = ids.get(edge.from)
         const toId = ids.get(edge.to)
         const from = fromId && editor.getShapePageBounds(fromId)
         const to = toId && editor.getShapePageBounds(toId)
         if (!fromId || !toId || !from || !to) return
         const id = createShapeId()
         editor.createShape({
            id,
            type: 'arrow',
            x: from.center.x,
            y: from.center.y,
            meta: { aiArtifactId: artifactId },
            props: {
               start: { x: 0, y: 0 },
               end: { x: to.center.x - from.center.x, y: to.center.y - from.center.y },
               richText: toRichText(edge.label ?? ''),
               arrowheadStart: 'none',
               arrowheadEnd: 'arrow',
               kind: 'elbow',
            },
         })
         editor.createBindings([
            {
               type: 'arrow',
               fromId: id,
               toId: fromId,
               props: {
                  terminal: 'start',
                  normalizedAnchor: { x: 0.5, y: 0.5 },
                  isExact: false,
                  isPrecise: false,
               },
            },
            {
               type: 'arrow',
               fromId: id,
               toId: toId,
               props: {
                  terminal: 'end',
                  normalizedAnchor: { x: 0.5, y: 0.5 },
                  isExact: false,
                  isPrecise: false,
               },
            },
         ])
      })
      editor.select(...[...ids.values()])
   })
   editor.zoomToSelection({ animation: { duration: 180 } })
   return true
}

export const insertAiText = (editor: Editor, artifactId: string, value: string) => {
   if (!value || value.length > 12_000) throw new Error('文字草稿格式無效。')
   if (editor.getCurrentPageShapes().some((shape) => shape.meta.aiArtifactId === artifactId))
      return false
   const point = nextPoint(editor)
   const id = createShapeId()
   editor.markHistoryStoppingPoint('insert-ai-artifact')
   editor.createShape({
      id,
      type: 'text',
      x: point.x,
      y: point.y,
      meta: { aiArtifactId: artifactId },
      props: { richText: toRichText(value), w: 420, autoSize: false },
   })
   editor.select(id)
   editor.zoomToSelection({ animation: { duration: 180 } })
   return true
}
