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

/**
 * Which messages this reader has seen, remembered in this browser only. Until the comment list
 * arrives there is no reader to remember them for, so nothing counts as unread.
 */
export const useReadComments = (documentId: string, data: CommentList | null) => {
   const key = data ? `archly:comments-read:${documentId}:${data.viewerId ?? 'anonymous'}` : null
   const [read, setRead] = useState<{ key: string; ids: Set<string> } | null>(null)
   const viewerId = data?.viewerId
   useEffect(() => {
      if (!key) return
      const load = () => setRead({ key, ids: readStored(key) })
      load()
      // Another tab of the same document may have read something.
      window.addEventListener('storage', load)
      return () => window.removeEventListener('storage', load)
   }, [key])
   const ids = read && read.key === key ? read.ids : null
   const isUnread = (thread: CommentThread) =>
      ids !== null &&
      thread.messages.some((message) => message.authorId !== viewerId && !ids.has(message.id))
   const markRead = useCallback(
      (threads: CommentThread[]) => {
         if (!key) return
         const stored = readStored(key)
         const size = stored.size
         for (const thread of threads) for (const { id } of thread.messages) stored.add(id)
         if (stored.size === size) return
         setRead({ key, ids: stored })
         try {
            localStorage.setItem(key, JSON.stringify([...stored]))
         } catch {
            // Storage is full or blocked; the mark then lasts until the page closes.
         }
      },
      [key],
   )
   return { isUnread, markRead }
}
