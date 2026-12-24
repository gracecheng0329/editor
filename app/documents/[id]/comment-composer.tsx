'use client'

import { ArrowUp, AtSign, Smile } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { flushSync } from 'react-dom'

type Person = { id: string; name: string }
type CommentComposerProps = {
   participants: Person[]
   placeholder: string
   isBusy: boolean
   /** Resolves true once the message is saved, so the draft can be cleared. */
   onSubmit: (body: string, mentions: string[]) => Promise<boolean>
}
type MentionQuery = { start: number; text: string }

const EMOJIS = ['👍', '🎉', '❤️', '😄', '🤔', '👀', '✅', '🙏']
const MAX_MENTIONS = 20

const mentionQueryAt = (value: string, caret: number): MentionQuery | null => {
   const match = /(?:^|\s)@([^\s@]*)$/.exec(value.slice(0, caret))
   return match ? { start: caret - match[1].length - 1, text: match[1] } : null
}

export const CommentComposer = ({
   participants,
   placeholder,
   isBusy,
   onSubmit,
}: CommentComposerProps) => {
   const [draft, setDraft] = useState('')
   const [picked, setPicked] = useState<Person[]>([])
   const [query, setQuery] = useState<MentionQuery | null>(null)
   const [highlight, setHighlight] = useState(0)
   const [isEmojiOpen, setIsEmojiOpen] = useState(false)
   const textarea = useRef<HTMLTextAreaElement>(null)
   const matches = query
      ? participants.filter((person) =>
           person.name.toLowerCase().includes(query.text.toLowerCase()),
        )
      : []

   useEffect(() => textarea.current?.focus(), [])

   const insert = (text: string, from: number, to: number) => {
      // The caret must be placed before the next keystroke, so render synchronously.
      flushSync(() => setDraft((current) => current.slice(0, from) + text + current.slice(to)))
      textarea.current?.focus()
      textarea.current?.setSelectionRange(from + text.length, from + text.length)
   }
   const insertAtCaret = (text: string) => {
      const from = textarea.current?.selectionStart ?? draft.length
      insert(text, from, textarea.current?.selectionEnd ?? from)
   }
   const pick = (person: Person) => {
      if (!query) return
      insert(`@${person.name} `, query.start, query.start + query.text.length + 1)
      setPicked((current) => [...current.filter((item) => item.id !== person.id), person])
      setQuery(null)
   }
   const openMentions = () => {
      const from = textarea.current?.selectionStart ?? draft.length
      const prefix = from > 0 && !/\s/.test(draft[from - 1]) ? ' @' : '@'
      insert(prefix, from, from)
      setQuery({ start: from + prefix.length - 1, text: '' })
      setHighlight(0)
   }
   const submit = async () => {
      const body = draft.trim()
      if (!body || isBusy) return
      // A mention only counts while its "@name" is still in the text.
      const mentions = picked
         .filter((person) => body.includes(`@${person.name}`))
         .map((person) => person.id)
         .slice(0, MAX_MENTIONS)
      const sent = draft
      if (!(await onSubmit(body, mentions))) return
      // Text typed while the request was in flight is a new draft; keep it.
      setDraft((current) => (current === sent ? '' : current))
      setPicked([])
      setQuery(null)
   }
   const handleKeyDown = (event: React.KeyboardEvent) => {
      // Enter confirms an IME composition (e.g. Zhuyin) before it means "send".
      if (event.nativeEvent.isComposing) return
      if (query && matches.length) {
         if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
            event.preventDefault()
            const step = event.key === 'ArrowDown' ? 1 : -1
            setHighlight((current) => (current + step + matches.length) % matches.length)
            return
         }
         if (event.key === 'Enter' || event.key === 'Tab') {
            event.preventDefault()
            pick(matches[highlight] ?? matches[0])
            return
         }
      }
      if (event.key === 'Escape' && (query || isEmojiOpen)) {
         event.stopPropagation()
         setQuery(null)
         setIsEmojiOpen(false)
         return
      }
      if (event.key === 'Enter' && !event.shiftKey) {
         event.preventDefault()
         void submit()
      }
   }

   return (
      <form
         className='comment-composer'
         onSubmit={(event) => {
            event.preventDefault()
            void submit()
         }}
      >
         <textarea
            ref={textarea}
            aria-label='留言內容'
            placeholder={placeholder}
            maxLength={5000}
            rows={2}
            value={draft}
            onKeyDown={handleKeyDown}
            onChange={(event) => {
               setDraft(event.target.value)
               setQuery(mentionQueryAt(event.target.value, event.target.selectionStart))
               setHighlight(0)
            }}
         />
         {query && (
            <div className='mention-list' role='listbox' aria-label='提及參與者'>
               {matches.map((person, index) => (
                  <button
                     type='button'
                     role='option'
                     aria-selected={index === highlight}
                     key={person.id}
                     // Keeps focus and the caret in the textarea.
                     onMouseDown={(event) => event.preventDefault()}
                     onClick={() => pick(person)}
                  >
                     {person.name}
                     <small>{person.id.slice(0, 8)}</small>
                  </button>
               ))}
               {!matches.length && <span>找不到參與者</span>}
            </div>
         )}
         {isEmojiOpen && (
            <div className='emoji-list'>
               {EMOJIS.map((emoji) => (
                  <button
                     type='button'
                     key={emoji}
                     onClick={() => {
                        insertAtCaret(emoji)
                        setIsEmojiOpen(false)
                     }}
                  >
                     {emoji}
                  </button>
               ))}
            </div>
         )}
         <div className='composer-footer'>
            <button
               type='button'
               className='icon-button'
               aria-label='插入表情符號'
               aria-expanded={isEmojiOpen}
               onClick={() => setIsEmojiOpen((open) => !open)}
            >
               <Smile size={17} />
            </button>
            <button
               type='button'
               className='icon-button'
               aria-label='標記人名'
               onClick={openMentions}
            >
               <AtSign size={17} />
            </button>
            <button
               type='submit'
               className='composer-send'
               aria-label='送出留言'
               disabled={!draft.trim() || isBusy}
            >
               <ArrowUp size={17} />
            </button>
         </div>
      </form>
   )
}
