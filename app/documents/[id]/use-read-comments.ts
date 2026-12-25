import { useCallback, useEffect, useState } from 'react'
import type { CommentList, CommentThread } from './comment-types'

const readStored = (key: string) => {
   try {
      const stored: unknown = JSON.parse(localStorage.getItem(key) ?? '[]')
      return new Set(Array.isArray(stored) ? stored.filter((id) => typeof id === 'string') : [])
   } catch {
      return new Set<string>()
   }
}

// Stored beside message IDs for a thread the reader marked unread by hand.
const unreadKey = (threadId: string) => `unread:${threadId}`

/**
 * Which messages this user has seen, remembered in this browser only. Until the comment list
 * arrives there is no user to remember them for, so nothing counts as unread.
 */
export const useReadComments = (documentId: string, data: CommentList | null) => {
   const key = data ? `archly:comments-read:${documentId}:${data.userId ?? 'anonymous'}` : null
   const [read, setRead] = useState<{ key: string; ids: Set<string> } | null>(null)
   const userId = data?.userId
   useEffect(() => {
      if (!key) return
      const load = () => setRead({ key, ids: readStored(key) })
      load()
      // Another tab of the same document may have read something.
      window.addEventListener('storage', load)
      return () => window.removeEventListener('storage', load)
   }, [key])
   // Changes what the page holds first, so a mark survives a browser that refuses to store it.
   const update = useCallback(
      (change: (ids: Set<string>) => void) => {
         if (!key) return
         setRead((current) => {
            const held = current?.key === key ? current.ids : readStored(key)
            const ids = new Set(held)
            change(ids)
            if (ids.size === held.size && [...ids].every((id) => held.has(id))) return current
            try {
               localStorage.setItem(key, JSON.stringify([...ids]))
            } catch {
               // Storage is full or blocked; the mark then lasts until the page closes.
            }
            return { key, ids }
         })
      },
      [key],
   )
   const ids = read && read.key === key ? read.ids : null
   const isUnread = (thread: CommentThread) =>
      ids !== null &&
      (ids.has(unreadKey(thread.id)) ||
         thread.messages.some((message) => message.authorId !== userId && !ids.has(message.id)))
   const markRead = useCallback(
      (threads: CommentThread[]) =>
         update((ids) => {
            for (const thread of threads) {
               ids.delete(unreadKey(thread.id))
               for (const message of thread.messages) ids.add(message.id)
            }
         }),
      [update],
   )
   const markUnread = useCallback(
      (thread: CommentThread) => update((ids) => ids.add(unreadKey(thread.id))),
      [update],
   )
   return { isUnread, markRead, markUnread }
}
