'use client'

import { CircleCheck, X } from 'lucide-react'
import { Fragment, useEffect, useRef, useState } from 'react'
import { CommentAvatar } from './comment-avatar'
import { CommentByline } from './comment-byline'
import type { CommentMessage, CommentThread } from './comment-types'

const MessageBody = ({ message }: { message: CommentMessage }) => {
   const inline = message.mentions.filter((person) => message.body.includes(`@${person.name}`))
   // Longest first, so "@Ann Lee" is not split by a mention of "@Ann".
   const names = inline.map((person) => `@${person.name}`).sort((a, b) => b.length - a.length)
   const escaped = names.map((name) => name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
   const parts = names.length
      ? message.body.split(new RegExp(`(${escaped.join('|')})`))
      : [message.body]
   return (
      <>
         <p>
            {parts.map((part, index) => {
               const person = inline.find((item) => `@${item.name}` === part)
               const key = `${index}:${part}`
               return person ? (
                  <span className='mention' key={key} title={person.id}>
                     {part}
                  </span>
               ) : (
                  <Fragment key={key}>{part}</Fragment>
               )
            })}
         </p>
         {message.mentions
            .filter((person) => !inline.includes(person))
            .map((person) => (
               <span className='mention' key={person.id} title={person.id}>
                  @{person.name}
               </span>
            ))}
      </>
   )
}

type CommentPopoverProps = {
   thread: CommentThread | null
   position: { left: number; top: number }
   isBusy: boolean
   error: string
   onToggleStatus: (thread: CommentThread) => void
   onClose: () => void
   /** The composer, or the read-only note when the reader cannot write. */
   children: React.ReactNode
}

export const CommentPopover = ({
   thread,
   position,
   isBusy,
   error,
   onToggleStatus,
   onClose,
   children,
}: CommentPopoverProps) => {
   const root = useRef<HTMLDivElement>(null)
   // Read during the first render, before the composer takes focus.
   const [opener] = useState(() => document.activeElement)
   useEffect(() => {
      const element = root.current
      if (!element?.contains(document.activeElement)) element?.focus()
      return () => {
         const isFocusLost =
            document.activeElement === document.body || element?.contains(document.activeElement)
         if (isFocusLost && opener instanceof HTMLElement) opener.focus()
      }
   }, [opener])
   return (
      <div
         ref={root}
         tabIndex={-1}
         className='comment-popover floating-surface'
         role='dialog'
         aria-label={thread ? '討論串' : '新增留言'}
         style={position}
         onKeyDown={(event) => {
            if (event.key === 'Escape') onClose()
         }}
      >
         <header>
            <h2>留言</h2>
            {thread && (
               <span className='thread-status'>
                  {thread.status === 'resolved' ? '已解決' : '討論中'}
               </span>
            )}
            {thread?.canResolve && (
               <button
                  type='button'
                  className={`icon-button ${thread.status === 'resolved' ? 'is-active' : ''}`}
                  aria-label={thread.status === 'resolved' ? '重新開啟討論' : '解決討論'}
                  title={thread.status === 'resolved' ? '重新開啟討論' : '解決討論'}
                  disabled={isBusy}
                  onClick={() => onToggleStatus(thread)}
               >
                  <CircleCheck size={18} />
               </button>
            )}
            <button type='button' className='icon-button' aria-label='關閉討論串' onClick={onClose}>
               <X size={18} />
            </button>
         </header>
         {error && <p role='alert'>{error}</p>}
         {thread && (
            <div className='popover-messages'>
               {thread.messages.map((message) => (
                  <div className='comment-message' key={message.id}>
                     <CommentAvatar name={message.author} id={message.authorId} />
                     <div>
                        <CommentByline author={message.author} createdAt={message.createdAt} />
                        <MessageBody message={message} />
                     </div>
                  </div>
               ))}
            </div>
         )}
         {children}
      </div>
   )
}
