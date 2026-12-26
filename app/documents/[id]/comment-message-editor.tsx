'use client'

import { Check, X } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { CommentInput } from './comment-input'

type CommentMessageEditorProps = {
   initialBody: string
   isBusy: boolean
   onSave: (body: string) => void
   onCancel: () => void
}

export const CommentMessageEditor = ({
   initialBody,
   isBusy,
   onSave,
   onCancel,
}: CommentMessageEditorProps) => {
   const [body, setBody] = useState(initialBody)
   const input = useRef<HTMLTextAreaElement>(null)
   const canSave = !isBusy && body.trim().length > 0
   useEffect(() => {
      const element = input.current
      element?.focus()
      element?.setSelectionRange(element.value.length, element.value.length)
   }, [])
   const handleKeyDown = (event: React.KeyboardEvent) => {
      if (event.nativeEvent.isComposing) return
      if (event.key === 'Escape') {
         // Only the edit is abandoned; the thread stays open.
         event.stopPropagation()
         onCancel()
         return
      }
      if (event.key !== 'Enter' || event.shiftKey) return
      event.preventDefault()
      if (canSave) onSave(body.trim())
   }
   return (
      <div className='message-editor'>
         <CommentInput
            ref={input}
            aria-label='編輯留言內容'
            value={body}
            maxLength={5000}
            // Text typed after Save would be thrown away.
            readOnly={isBusy}
            onChange={(event) => setBody(event.target.value)}
            onKeyDown={handleKeyDown}
            isCompact
            actions={
               <>
                  <button
                     type='button'
                     className='composer-cancel'
                     aria-label='取消'
                     onClick={onCancel}
                  >
                     <X size={17} />
                  </button>
                  <button
                     type='button'
                     className='composer-send'
                     aria-label='儲存'
                     disabled={!canSave}
                     onClick={() => onSave(body.trim())}
                  >
                     <Check size={17} />
                  </button>
               </>
            }
         />
      </div>
   )
}
