import { useEffect, useLayoutEffect, useRef } from 'react'

/**
 * Slides the list's cards from where they were on screen when one of them goes away. That is
 * usually up; at the end of a scrolled list the cards above come down into the gap instead.
 */
export const useSlideUp = () => {
   const list = useRef<HTMLDivElement>(null)
   const tops = useRef(new Map<string, number>())
   const scrolled = useRef(0)

   useEffect(() => {
      const root = list.current
      if (!root) return
      const handleScroll = () => {
         scrolled.current = root.scrollTop
      }
      root.addEventListener('scroll', handleScroll)
      return () => root.removeEventListener('scroll', handleScroll)
   }, [])
   // After every render, so a card that only grew is measured before the next removal.
   useLayoutEffect(() => {
      const root = list.current
      if (!root) return
      // A removal can make the browser scroll back. Its scroll event has not fired yet, so
      // `scrolled` still says where the reader was.
      const scrollTop = root.scrollTop
      const cards = [...root.querySelectorAll<HTMLElement>('[data-thread-id]')].map((element) => ({
         element,
         id: element.dataset.threadId ?? '',
         // Layout offsets, which a running slide does not change.
         top: element.offsetTop - root.offsetTop,
      }))
      const next = new Map(cards.map(({ id, top }) => [id, top]))
      const hasRemoval = [...tops.current.keys()].some((id) => !next.has(id))
      if (hasRemoval && !window.matchMedia('(prefers-reduced-motion: reduce)').matches)
         for (const { element, id, top } of cards) {
            const from = tops.current.get(id)
            if (from === undefined) continue
            const distance = from - scrolled.current - (top - scrollTop)
            if (distance)
               element.animate(
                  [{ transform: `translateY(${distance}px)` }, { transform: 'translateY(0)' }],
                  // Added to a slide still running, so the card does not jump.
                  { duration: 220, easing: 'ease-out', composite: 'add' },
               )
         }
      tops.current = next
      scrolled.current = scrollTop
   })
   return list
}
