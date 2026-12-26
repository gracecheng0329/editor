'use client'

import { CircleCheck, X } from 'lucide-react'
import { Fragment, useEffect, useRef, useState } from 'react'
import { CommentAvatar } from './comment-avatar'
import { CommentByline } from './comment-byline'
import { CommentMenu } from './comment-menu'
import { CommentMessageEditor } from './comment-message-editor'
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
   isUnread: boolean
   /** A short confirmation of the last menu action. */
   notice: string
   onToggleRead: (thread: CommentThread) => void
   onCopyLink: (thread: CommentThread) => void
   /** Absent when the reader may not delete the thread. */
   onDelete?: () => void
   /** Whose messages can be edited; null when the reader cannot write. */
   editorId: string | null
   /** Resolves to false when the change was refused, which keeps the editor open. */
   onEditMessage: (message: CommentMessage, body: string) => Promise<boolean>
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
   isUnread,
   notice,
   onToggleRead,
   onCopyLink,
   onDelete,
   editorId,
   onEditMessage,
   onToggleStatus,
   onClose,
   children,
}: CommentPopoverProps) => {
   const root = useRef<HTMLDivElement>(null)
   // Read during the first render, before the composer takes focus.
   const [opener] = useState(() => document.activeElement)
   const [editingId, setEditingId] = useState<string | null>(null)
   // Where the reader dragged it. Closing forgets it, so it reopens beside its pin.
   const [draggedTo, setDraggedTo] = useState<{ left: number; top: number } | null>(null)
   const grab = useRef<{ x: number; y: number } | null>(null)
   const handleDragStart = (event: React.PointerEvent<HTMLElement>) => {
      const element = root.current
      if (event.button !== 0 || !element) return
      // The header's buttons and menu keep their own clicks.
      if ((event.target as HTMLElement).closest('button, .comment-menu')) return
      // Keeps focus where it is and stops the drag from selecting text.
      event.preventDefault()
      event.currentTarget.setPointerCapture(event.pointerId)
      grab.current = {
         x: event.clientX - element.offsetLeft,
         y: event.clientY - element.offsetTop,
      }
   }
   const handleDrag = (event: React.PointerEvent) => {
      const element = root.current
      const parent = element?.offsetParent
      if (!grab.current || !element || !parent) return
      const within = (value: number, max: number) => Math.max(0, Math.min(value, max))
      setDraggedTo({
         left: within(event.clientX - grab.current.x, parent.clientWidth - element.offsetWidth),
         top: within(event.clientY - grab.current.y, parent.clientHeight - element.offsetHeight),
      })
   }
   const handleSave = async (message: CommentMessage, body: string) => {
      if (body !== message.body && !(await onEditMessage(message, body))) return
      // Another message may have been opened for editing while this one was saving.
      setEditingId((current) => (current === message.id ? null : current))
   }
   const lastEditedId = useRef<string | null>(null)
   useEffect(() => {
      const previous = lastEditedId.current
      lastEditedId.current = editingId
      if (editingId || !previous || document.activeElement !== document.body) return
      root.current?.querySelector<HTMLElement>(`[data-message='${previous}'] button`)?.focus()
   }, [editingId])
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
         style={draggedTo ?? position}
         onKeyDown={(event) => {
            if (event.key === 'Escape') onClose()
         }}
      >
         <header
            onPointerDown={handleDragStart}
            onPointerMove={handleDrag}
            onLostPointerCapture={() => {
               grab.current = null
            }}
         >
            <h2>留言</h2>
            {thread && (
               <span className='thread-status'>
                  {thread.status === 'resolved' ? '已解決' : '討論中'}
               </span>
            )}
            {thread && (
               <CommentMenu
                  label='討論串選項'
                  items={[
                     {
                        label: isUnread ? '標為已讀' : '標為未讀',
                        onSelect: () => onToggleRead(thread),
                     },
                     { label: '複製連結', onSelect: () => onCopyLink(thread) },
                     ...(onDelete ? [{ label: '刪除討論串…', onSelect: onDelete }] : []),
                  ]}
               />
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
         {notice && <output className='popover-notice'>{notice}</output>}
         {thread && (
            <div className='popover-messages'>
               {thread.messages.map((message) => (
                  <div className='comment-message' data-message={message.id} key={message.id}>
                     <CommentAvatar name={message.author} id={message.authorId} />
                     <div>
                        <CommentByline author={message.author} createdAt={message.createdAt} />
                        {editingId === message.id ? (
                           <CommentMessageEditor
                              initialBody={message.body}
                              isBusy={isBusy}
                              onSave={(body) => void handleSave(message, body)}
                              onCancel={() => setEditingId(null)}
                           />
                        ) : (
                           <MessageBody message={message} />
                        )}
                     </div>
                     {editorId !== null && message.authorId === editorId && (
                        <CommentMenu
                           label='留言選項'
                           items={[{ label: '編輯', onSelect: () => setEditingId(message.id) }]}
                        />
                     )}
                  </div>
               ))}
            </div>
         )}
         {children}
      </div>
   )
}
