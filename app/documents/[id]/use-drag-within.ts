import { useEffect, useRef, useState } from 'react'

type Position = { left: number; top: number }

/** A press that moves less than this is a click, not a drag. */
const DRAG_THRESHOLD = 4

const keptInside = ({ left, top }: Position, element: HTMLElement): Position => {
   const parent = element.offsetParent
   if (!parent) return { left, top }
   const within = (value: number, max: number) => Math.max(0, Math.min(value, max))
   return {
      left: within(left, parent.clientWidth - element.offsetWidth),
      top: within(top, parent.clientHeight - element.offsetHeight),
   }
}

/** Lets a floating box be dragged by its handle, staying inside its positioned parent. */
export const useDragWithin = (box: React.RefObject<HTMLElement | null>) => {
   const [draggedTo, setDraggedTo] = useState<Position | null>(null)
   // The pointer and the box as they were when pressed.
   const grab = useRef<(Position & { x: number; y: number; isDragging: boolean }) | null>(null)
   // The box can grow, or the window shrink, after it was dropped.
   useEffect(() => {
      const element = box.current
      if (!element) return
      const observer = new ResizeObserver(() =>
         setDraggedTo((current) => {
            if (!current) return current
            const next = keptInside(current, element)
            return next.left === current.left && next.top === current.top ? current : next
         }),
      )
      observer.observe(element)
      if (element.offsetParent) observer.observe(element.offsetParent)
      return () => observer.disconnect()
   }, [box])
   const handlePointerDown = (event: React.PointerEvent<HTMLElement>) => {
      const element = box.current
      if (event.button !== 0 || !element) return
      // The handle's buttons and menu keep their own clicks.
      if ((event.target as HTMLElement).closest('button, .comment-menu')) return
      // Keeps focus where it is and stops the drag from selecting text.
      event.preventDefault()
      event.currentTarget.setPointerCapture(event.pointerId)
      grab.current = {
         x: event.clientX,
         y: event.clientY,
         left: element.offsetLeft,
         top: element.offsetTop,
         isDragging: false,
      }
   }
   const handlePointerMove = (event: React.PointerEvent) => {
      const element = box.current
      const start = grab.current
      if (!element || !start) return
      const moved = { x: event.clientX - start.x, y: event.clientY - start.y }
      if (!start.isDragging && Math.hypot(moved.x, moved.y) < DRAG_THRESHOLD) return
      start.isDragging = true
      const next = { left: start.left + moved.x, top: start.top + moved.y }
      setDraggedTo(keptInside(next, element))
   }
   const handleLostPointerCapture = () => {
      grab.current = null
   }
   return {
      draggedTo,
      handleProps: {
         onPointerDown: handlePointerDown,
         onPointerMove: handlePointerMove,
         onLostPointerCapture: handleLostPointerCapture,
      },
   }
}
