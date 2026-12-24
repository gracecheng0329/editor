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
   onOpen: () => void
   /** Receives the pointer position in client coordinates, adjusted to the pin's centre. */
   onMove: (client: Point) => void
}

export const CommentPin = ({
   thread,
   number,
   position,
   isSelected,
   onOpen,
   onMove,
}: CommentPinProps) => {
   const [delta, setDelta] = useState<Point | null>(null)
   const press = useRef<{ x: number; y: number; centre: Point } | null>(null)
   const wasDragged = useRef(false)
   const first = thread.messages[0]
   const handlePointerEnd = () => {
      press.current = null
      setDelta(null)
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
   const handlePointerMove = (event: React.PointerEvent) => {
      const start = press.current
      if (!start) return
      const next = { x: event.clientX - start.x, y: event.clientY - start.y }
      if (!delta && Math.hypot(next.x, next.y) <= DRAG_THRESHOLD) return
      wasDragged.current = true
      setDelta(next)
   }
   const handlePointerUp = (event: React.PointerEvent) => {
      const start = press.current
      if (start && wasDragged.current)
         onMove({
            x: start.centre.x + event.clientX - start.x,
            y: start.centre.y + event.clientY - start.y,
         })
      handlePointerEnd()
   }
   return (
      <button
         type='button'
         className={`comment-pin ${isSelected ? 'selected' : ''} ${thread.status === 'resolved' ? 'resolved' : ''} ${delta ? 'dragging' : ''}`}
         style={{ left: position.x + (delta?.x ?? 0), top: position.y + (delta?.y ?? 0) }}
         aria-label={`開啟討論串 ${number}`}
         onPointerDown={handlePointerDown}
         onPointerMove={handlePointerMove}
         onPointerUp={handlePointerUp}
         onPointerCancel={handlePointerEnd}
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
