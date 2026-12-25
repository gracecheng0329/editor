'use client'

import { useRef, useState } from 'react'
import { CommentAvatar } from './comment-avatar'
import type { CommentThread, Point } from './comment-types'

const DRAG_THRESHOLD = 4

type CommentPinProps = {
   thread: CommentThread
   number: number
   position: Point
   isSelected: boolean
   isUnread: boolean
   onOpen: () => void
   /** Positions are client coordinates, adjusted to the pin's centre. */
   onDrag: (client: Point) => void
   onDrop: (client: Point) => void
   onDragCancel: () => void
}

export const CommentPin = ({
   thread,
   number,
   position,
   isSelected,
   isUnread,
   onOpen,
   onDrag,
   onDrop,
   onDragCancel,
}: CommentPinProps) => {
   const [isDragging, setIsDragging] = useState(false)
   const press = useRef<{ x: number; y: number; centre: Point } | null>(null)
   const wasDragged = useRef(false)
   const first = thread.messages[0]
   const handlePointerEnd = () => {
      press.current = null
      setIsDragging(false)
   }
   const handlePointerDown = (event: React.PointerEvent<HTMLButtonElement>) => {
      wasDragged.current = false
      if (event.button !== 0 || !thread.canResolve) return
      const bounds = event.currentTarget.getBoundingClientRect()
      press.current = {
         x: event.clientX,
         y: event.clientY,
         centre: { x: bounds.x + bounds.width / 2, y: bounds.y + bounds.height / 2 },
      }
      event.currentTarget.setPointerCapture(event.pointerId)
   }
   const centreAt = (
      start: { x: number; y: number; centre: Point },
      event: React.PointerEvent,
   ) => ({
      x: start.centre.x + event.clientX - start.x,
      y: start.centre.y + event.clientY - start.y,
   })
   const handlePointerMove = (event: React.PointerEvent) => {
      const start = press.current
      if (!start) return
      const distance = Math.hypot(event.clientX - start.x, event.clientY - start.y)
      if (!wasDragged.current && distance <= DRAG_THRESHOLD) return
      wasDragged.current = true
      setIsDragging(true)
      onDrag(centreAt(start, event))
   }
   const handlePointerUp = (event: React.PointerEvent) => {
      const start = press.current
      if (start && wasDragged.current) onDrop(centreAt(start, event))
      handlePointerEnd()
   }
   const handlePointerCancel = () => {
      handlePointerEnd()
      onDragCancel()
   }
   return (
      <button
         type='button'
         className={`comment-pin ${isSelected ? 'selected' : ''} ${thread.status === 'resolved' ? 'resolved' : ''} ${isDragging ? 'dragging' : ''} ${isUnread ? 'unread' : ''}`}
         style={{ left: position.x, top: position.y }}
         aria-label={`開啟討論串 ${number}`}
         aria-expanded={isSelected}
         aria-description={isUnread ? '未讀' : undefined}
         onPointerDown={handlePointerDown}
         onPointerMove={handlePointerMove}
         onPointerUp={handlePointerUp}
         onPointerCancel={handlePointerCancel}
         onClick={() => {
            // The click that follows a drag must not also open the thread.
            if (!wasDragged.current) onOpen()
            wasDragged.current = false
         }}
      >
         <CommentAvatar name={first?.author ?? '?'} id={first?.authorId} />
      </button>
   )
}
