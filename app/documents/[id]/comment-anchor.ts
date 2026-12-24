import type { Editor, TLShape, TLShapeId } from 'tldraw'
import type { CommentAnchor, NewCommentAnchor, Point } from './comment-types'

export const COMMENT_TOOL_EVENT = 'archly:comment-tool'

/** Anchors to the object when one is given, otherwise to the fixed canvas position. */
const anchorAt = (editor: Editor, page: Point, shape?: TLShape): NewCommentAnchor => {
   if (!shape) return { type: 'world', x: page.x, y: page.y }
   const offset = editor.getShapePageTransform(shape).clone().invert().applyToPoint(page)
   return {
      type: 'object',
      objectId: shape.id,
      offset: { x: offset.x, y: offset.y },
      world: { x: page.x, y: page.y },
   }
}

export const anchorUnderPoint = (editor: Editor, page: Point) => {
   const shape = editor.getShapeAtPoint(page, {
      hitInside: true,
      filter: (candidate) => !candidate.isLocked,
   })
   return anchorAt(editor, page, shape)
}

export const anchorPagePoint = (
   editor: Editor,
   anchor: CommentAnchor | NewCommentAnchor,
   lastKnown?: Point,
): Point => {
   if (anchor.type === 'world') return { x: anchor.x, y: anchor.y }
   const shape = editor.getShape(anchor.objectId as TLShapeId)
   return shape
      ? editor.getShapePageTransform(shape).applyToPoint(anchor.offset)
      : (lastKnown ?? anchor.world)
}

/** Position relative to the canvas viewport, which is what the overlay is laid out in. */
export const overlayPoint = (editor: Editor, page: Point): Point => {
   const screen = editor.pageToScreen(page)
   const viewport = editor.getViewportScreenBounds()
   return { x: screen.x - viewport.x, y: screen.y - viewport.y }
}
