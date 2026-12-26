'use client'

import { ArrowUp, AtSign, Smile } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import { CommentAvatar } from './comment-avatar'
import { CommentInput } from './comment-input'

type Person = { id: string; name: string }
export type CommentDraft = { text: string; picked: Person[] }
type CommentComposerProps = {
   participants: Person[]
   /** The reader's own name; unknown for a share-link viewer. */
   userName?: string
   /** Kept by the parent, so closing the popover does not discard unsent text. */
   savedDraft?: CommentDraft
   onDraftChange: (draft: CommentDraft) => void
   placeholder: string
   isBusy: boolean
   /** Resolves true once the message is saved, so the draft can be cleared. */
   onSubmit: (body: string, mentions: string[]) => Promise<boolean>
}
type MentionQuery = { start: number; text: string }

const EMOJIS = ['👍', '🎉', '❤️', '😄', '🤔', '👀', '✅', '🙏']
const MAX_MENTIONS = 20

/** The filter typed after the "@" that the mention button inserted at `start`. */
const mentionQueryAt = (value: string, start: number, caret: number): MentionQuery | null => {
   if (value[start] !== '@' || caret <= start) return null
   const text = value.slice(start + 1, caret)
   return /[@\n]/.test(text) ? null : { start, text }
}

/** A mention only counts while its "@name" is still in the text, longest names first. */
const mentionedIds = (body: string, picked: Person[]) => {
   let rest = body
   return [...picked]
      .sort((a, b) => b.name.length - a.name.length)
      .filter((person) => {
         const found = rest.includes(`@${person.name}`)
         rest = rest.replace(`@${person.name}`, '')
         return found
      })
      .map((person) => person.id)
      .slice(0, MAX_MENTIONS)
}

export const CommentComposer = ({
   participants,
   userName,
   savedDraft,
   onDraftChange,
   placeholder,
   isBusy,
   onSubmit,
}: CommentComposerProps) => {
   const [draft, setDraft] = useState(savedDraft?.text ?? '')
   const [picked, setPicked] = useState<Person[]>(savedDraft?.picked ?? [])
   const [query, setQuery] = useState<MentionQuery | null>(null)
   const [highlight, setHighlight] = useState(0)
   const [isEmojiOpen, setIsEmojiOpen] = useState(false)
   const textarea = useRef<HTMLTextAreaElement>(null)
   const matches = query
      ? participants.filter((person) =>
           person.name.toLowerCase().includes(query.text.toLowerCase()),
        )
      : []
   // Once the typed text has a space and matches nobody, it is ordinary text again.
   const isListOpen = query !== null && (matches.length > 0 || !/\s/.test(query.text))
   const self = participants.find((person) => person.name === userName)
   // An empty box is one line; emoji and mention appear once there is something typed.
   const hasText = draft.length > 0

   useEffect(() => textarea.current?.focus(), [])
   // Its button is gone with the text, so the picker must not come back with the next character.
   useEffect(() => {
      if (!hasText) setIsEmojiOpen(false)
   }, [hasText])
   useEffect(() => onDraftChange({ text: draft, picked }), [draft, picked, onDraftChange])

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
   const handleMentionButton = () => {
      const from = textarea.current?.selectionStart ?? draft.length
      const prefix = from > 0 && !/\s/.test(draft[from - 1]) ? ' @' : '@'
      insert(prefix, from, from)
      setQuery({ start: from + prefix.length - 1, text: '' })
      setHighlight(0)
   }
   const submit = async () => {
      const body = draft.trim()
      if (!body || isBusy) return
      const sent = draft
      if (!(await onSubmit(body, mentionedIds(body, picked)))) return
      // Text typed while the request was in flight is a new draft; keep it.
      setDraft((current) => (current === sent ? '' : current))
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
      if (event.key === 'Escape' && (isListOpen || isEmojiOpen)) {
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
         {userName && <CommentAvatar name={userName} id={self?.id} />}
         <CommentInput
            ref={textarea}
            aria-label='留言內容'
            placeholder={placeholder}
            maxLength={5000}
            value={draft}
            onKeyDown={handleKeyDown}
            onChange={(event) => {
               setDraft(event.target.value)
               const { value, selectionStart } = event.target
               // Typing "@" opens nothing; only the button does. Typing then filters.
               setQuery(
                  (current) => current && mentionQueryAt(value, current.start, selectionStart),
               )
               setHighlight(0)
            }}
            isCompact={!hasText}
            actions={
               <>
                  {hasText && (
                     <>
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
                           onClick={handleMentionButton}
                        >
                           <AtSign size={17} />
                        </button>
                     </>
                  )}
                  <button
                     type='submit'
                     className='composer-send'
                     aria-label='送出留言'
                     disabled={!draft.trim() || isBusy}
                  >
                     <ArrowUp size={17} />
                  </button>
               </>
            }
         >
            {isListOpen && (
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
         </CommentInput>
      </form>
   )
}
