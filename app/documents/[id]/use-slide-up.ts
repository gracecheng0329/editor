import { useLayoutEffect, useRef } from 'react'

/** Slides the list's cards up from where they were when a card above them goes away. */
export const useSlideUp = () => {
   const list = useRef<HTMLDivElement>(null)
   const tops = useRef(new Map<string, number>())
   // After every render, so a card that only grew is measured before the next removal.
   useLayoutEffect(() => {
      const root = list.current
      if (!root) return
      const isStill = window.matchMedia('(prefers-reduced-motion: reduce)').matches
      const next = new Map<string, number>()
      for (const card of root.querySelectorAll<HTMLElement>('[data-thread-id]')) {
         const id = card.dataset.threadId ?? ''
         // Layout offsets, which neither scrolling nor a running slide changes.
         const top = card.offsetTop - root.offsetTop
         const from = tops.current.get(id)
         next.set(id, top)
         if (!isStill && from !== undefined && from > top)
            card.animate(
               [{ transform: `translateY(${from - top}px)` }, { transform: 'translateY(0)' }],
               { duration: 220, easing: 'ease-out' },
            )
      }
      tops.current = next
   })
   return list
}
