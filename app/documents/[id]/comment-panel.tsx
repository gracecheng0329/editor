'use client'

import { CircleCheck, ListFilter, MessageCircle, Search, X } from 'lucide-react'
import { useState } from 'react'
import { CommentAvatar } from './comment-avatar'
import { CommentByline } from './comment-byline'
import { CommentMenu } from './comment-menu'
import type { CommentThread } from './comment-types'
import { useSlideUp } from './use-slide-up'

const FILTERS = [
   { id: 'all', label: '全部' },
   { id: 'open', label: '未解決' },
   { id: 'resolved', label: '已解決' },
] as const

type CommentPanelProps = {
   threads: CommentThread[]
   activeThreadId: string | null
   missingThreadIds: Set<string>
   isBusy: boolean
   realtime: string
   error: string
   canWrite: boolean
   isHidden: boolean
   isUnread: (thread: CommentThread) => boolean
   onToggleHidden: () => void
   onMarkAllRead: () => void
   onReconnect: () => void
   onOpen: (thread: CommentThread) => void
   onToggleStatus: (thread: CommentThread) => void
   onClose: () => void
}

export const CommentPanel = ({
   threads,
   activeThreadId,
   missingThreadIds,
   isBusy,
   realtime,
   error,
   canWrite,
   isHidden,
   isUnread,
   onToggleHidden,
   onMarkAllRead,
   onReconnect,
   onOpen,
   onToggleStatus,
   onClose,
}: CommentPanelProps) => {
   const [search, setSearch] = useState('')
   const [filter, setFilter] = useState<(typeof FILTERS)[number]['id']>('open')
   const [isFilterOpen, setIsFilterOpen] = useState(false)
   const list = useSlideUp()
   const needle = search.trim().toLowerCase()
   const visible = threads
      // Threads arrive newest first; numbers follow creation order so they stay put.
      .map((thread, index) => ({ thread, number: threads.length - index }))
      .filter(
         ({ thread }) =>
            (filter === 'all' || thread.status === filter) &&
            thread.messages.some((message) =>
               `${message.author} ${message.body}`.toLowerCase().includes(needle),
            ),
      )
   return (
      <aside className='side-panel floating-surface comment-panel' aria-label='留言面板'>
         <header>
            <label className='comment-search'>
               <Search size={15} />
               <input
                  aria-label='搜尋留言'
                  placeholder='搜尋'
                  value={search}
                  onChange={(event) => setSearch(event.target.value)}
               />
            </label>
            <button
               type='button'
               className={`icon-button ${filter === 'open' ? '' : 'is-active'}`}
               aria-label='篩選留言'
               aria-expanded={isFilterOpen}
               onClick={() => setIsFilterOpen((open) => !open)}
            >
               <ListFilter size={18} />
            </button>
            <CommentMenu
               label='留言設定'
               items={[
                  {
                     label: isHidden ? '顯示留言' : '隱藏留言',
                     shortcut: '⇧C',
                     onSelect: onToggleHidden,
                  },
                  {
                     label: '全部標為已讀',
                     disabled: !threads.some(isUnread),
                     onSelect: onMarkAllRead,
                  },
               ]}
            />
            <button
               type='button'
               className='icon-button'
               aria-label='關閉留言面板'
               onClick={onClose}
            >
               <X size={18} />
            </button>
         </header>
         {isFilterOpen && (
            <div className='panel-tabs'>
               {FILTERS.map((option) => (
                  <button
                     type='button'
                     key={option.id}
                     className={filter === option.id ? 'selected' : ''}
                     aria-pressed={filter === option.id}
                     onClick={() => setFilter(option.id)}
                  >
                     {option.label}
                  </button>
               ))}
            </div>
         )}
         <div ref={list} className='thread-list'>
            {visible.map(({ thread, number }) => {
               const [first, ...replies] = thread.messages
               return (
                  <article
                     key={thread.id}
                     data-thread-id={thread.id}
                     className={`thread-card ${activeThreadId === thread.id ? 'selected' : ''}`}
                  >
                     <button type='button' className='thread-open' onClick={() => onOpen(thread)}>
                        <CommentAvatar name={first?.author ?? '?'} id={first?.authorId} />
                        <span className='thread-number'>
                           #{number}
                           {missingThreadIds.has(thread.id) && ' · 錨點物件已不存在'}
                           {thread.status === 'resolved' && ' · 已解決'}
                           {isUnread(thread) && <span className='thread-unread'>未讀</span>}
                        </span>
                        {first && (
                           <CommentByline author={first.author} createdAt={first.createdAt} />
                        )}
                        <span className='thread-excerpt'>{first?.body}</span>
                        <span className='thread-replies'>
                           {replies.length ? `${replies.length} 則回覆` : '回覆'}
                        </span>
                     </button>
                     {thread.canResolve && activeThreadId === thread.id && (
                        <button
                           type='button'
                           className={`icon-button thread-resolve ${thread.status === 'resolved' ? 'is-active' : ''}`}
                           aria-label={thread.status === 'resolved' ? '重新開啟討論' : '解決討論'}
                           title={thread.status === 'resolved' ? '重新開啟討論' : '解決討論'}
                           disabled={isBusy}
                           onClick={() => onToggleStatus(thread)}
                        >
                           <CircleCheck size={18} />
                        </button>
                     )}
                  </article>
               )
            })}
            {!visible.length && (
               <div className='panel-empty'>
                  <MessageCircle size={28} />
                  <h3>{threads.length ? '沒有符合的討論' : '讓討論從這裡開始'}</h3>
                  {!threads.length && canWrite && <p>選擇下方留言工具，再點畫布任一處。</p>}
               </div>
            )}
         </div>
         {/* Announced, not shown: a healthy connection needs no line of its own. */}
         <output className='comment-connection-status'>{realtime}</output>
         {error && (
            <footer className='comment-realtime-status'>
               <span role='alert'>{error}</span>
               <button type='button' onClick={onReconnect}>
                  重新連線留言
               </button>
            </footer>
         )}
         {!canWrite && (
            <div className='comment-readonly-note'>
               匿名觀看者可閱讀討論；登入並持有效分享連結後可留言或回覆。
            </div>
         )}
      </aside>
   )
}
