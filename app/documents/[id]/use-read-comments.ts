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
 * Which messages this user has seen, remembered in this browser only. Until the comment list
 * arrives there is no user to remember them for, so nothing counts as unread.
 */
export const useReadComments = (documentId: string, data: CommentList | null) => {
   const key = data ? `archly:comments-read:${documentId}:${data.userId ?? 'anonymous'}` : null
   const [read, setRead] = useState<{ key: string; ids: Set<string> } | null>(null)
   const userId = data?.userId
   // Only ever adds, so a mark survives a browser that refuses to store it.
   const remember = useCallback(
      (added: string[]) => {
         if (!key) return
         setRead((current) => {
            const held = current?.key === key ? current.ids : null
            const ids = new Set([...(held ?? []), ...readStored(key), ...added])
            if (held && ids.size === held.size) return current
            if (added.length) {
               try {
                  localStorage.setItem(key, JSON.stringify([...ids]))
               } catch {
                  // Storage is full or blocked; the mark then lasts until the page closes.
               }
            }
            return { key, ids }
         })
      },
      [key],
   )
   useEffect(() => {
      const load = () => remember([])
      load()
      // Another tab of the same document may have read something.
      window.addEventListener('storage', load)
      return () => window.removeEventListener('storage', load)
   }, [remember])
   const ids = read && read.key === key ? read.ids : null
   const isUnread = (thread: CommentThread) =>
      ids !== null &&
      thread.messages.some((message) => message.authorId !== userId && !ids.has(message.id))
   const markRead = useCallback(
      (threads: CommentThread[]) =>
         remember(threads.flatMap((thread) => thread.messages.map((message) => message.id))),
      [remember],
   )
   return { isUnread, markRead }
}
