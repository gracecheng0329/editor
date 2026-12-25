'use client'

import { Ellipsis } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'

type CommentMenuItem = {
   label: string
   shortcut?: string
   disabled?: boolean
   onSelect: () => void
}

type CommentMenuProps = {
   /** The accessible name of the three-dot button and its menu. */
   label: string
   items: CommentMenuItem[]
}

export const CommentMenu = ({ label, items }: CommentMenuProps) => {
   const [isOpen, setIsOpen] = useState(false)
   const root = useRef<HTMLDivElement>(null)
   const trigger = useRef<HTMLButtonElement>(null)
   const close = () => {
      setIsOpen(false)
      trigger.current?.focus()
   }
   const enabledItems = () => [
      ...(root.current?.querySelectorAll<HTMLButtonElement>('[role=menuitem]:enabled') ?? []),
   ]
   useEffect(() => {
      if (!isOpen) return
      root.current?.querySelector<HTMLElement>('[role=menuitem]')?.focus()
      const handlePointerDown = (event: PointerEvent) => {
         if (!root.current?.contains(event.target as Node)) setIsOpen(false)
      }
      // Capture, because the canvas stops pointer events before they bubble to the window.
      window.addEventListener('pointerdown', handlePointerDown, true)
      return () => window.removeEventListener('pointerdown', handlePointerDown, true)
   }, [isOpen])
   const handleKeyDown = (event: React.KeyboardEvent) => {
      if (event.key === 'Escape' || event.key === 'Tab') {
         event.stopPropagation()
         close()
         return
      }
      const step = event.key === 'ArrowDown' ? 1 : event.key === 'ArrowUp' ? -1 : 0
      if (!step) return
      event.preventDefault()
      event.stopPropagation()
      const enabled = enabledItems()
      const index = enabled.indexOf(document.activeElement as HTMLButtonElement)
      enabled[(index + step + enabled.length) % enabled.length]?.focus()
   }
   const choose = (action: () => void) => () => {
      action()
      close()
   }
   return (
      <div ref={root} className='comment-menu'>
         <button
            ref={trigger}
            type='button'
            className={`icon-button ${isOpen ? 'is-active' : ''}`}
            aria-label={label}
            aria-haspopup='menu'
            aria-expanded={isOpen}
            onClick={() => setIsOpen((open) => !open)}
         >
            <Ellipsis size={18} />
         </button>
         {isOpen && (
            <div
               className='comment-menu-list floating-surface'
               role='menu'
               aria-label={label}
               onKeyDown={handleKeyDown}
            >
               {items.map((item) => (
                  <button
                     type='button'
                     role='menuitem'
                     key={item.label}
                     disabled={item.disabled}
                     onClick={choose(item.onSelect)}
                  >
                     {item.label}
                     {item.shortcut && <kbd>{item.shortcut}</kbd>}
                  </button>
               ))}
            </div>
         )}
      </div>
   )
}
