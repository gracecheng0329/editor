'use client'

import { useEffect, useRef, useState } from 'react'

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
         <textarea
            ref={input}
            aria-label='編輯留言內容'
            value={body}
            maxLength={5000}
            // Text typed after Save would be thrown away.
            readOnly={isBusy}
            onChange={(event) => setBody(event.target.value)}
            onKeyDown={handleKeyDown}
         />
         <div>
            <button type='button' onClick={onCancel}>
               取消
            </button>
            <button type='button' disabled={!canSave} onClick={() => onSave(body.trim())}>
               儲存
            </button>
         </div>
      </div>
   )
}
