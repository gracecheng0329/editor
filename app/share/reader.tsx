'use client'

import Link from 'next/link'
import { lazy, Suspense, useCallback, useEffect, useState } from 'react'
import { readSharedDocument, type SharedDocument } from '@/lib/document-data'
import { useLatestRequest } from '@/lib/use-latest-request'

type ResolvedShare = {
   document: SharedDocument
   token: string
}
// A share is resolved in an Effect, so this browser-only canvas first renders on the client.
const SharedSyncCanvas = lazy(() =>
   import('@/app/documents/[id]/sync-canvas').then((module) => ({
      default: module.SharedSyncCanvas,
   })),
)
export const ShareReader = () => {
   const [share, setShare] = useState<ResolvedShare | null>(null)
   const [error, setError] = useState('')
   const [isLoading, setIsLoading] = useState(true)
   const startRequest = useLatestRequest()
   const load = useCallback(async () => {
      const signal = startRequest()
      setShare(null)
      setError('')
      setIsLoading(true)
      try {
         const token = window.location.hash.slice(1)
         const response = await fetch('/api/share/resolve', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ token }),
            cache: 'no-store',
            signal,
         })
         if (signal.aborted) return
         if (!response.ok) {
            setError(
               response.status === 404
                  ? '分享連結無效或已撤銷。'
                  : '無法載入分享文件，請再試一次。',
            )
            setIsLoading(false)
            return
         }
         const value: unknown = await response.json()
         if (signal.aborted) return
         setShare({ document: readSharedDocument(value), token })
         setIsLoading(false)
      } catch {
         if (signal.aborted) return
         setError('無法載入分享文件，請再試一次。')
         setIsLoading(false)
      }
   }, [startRequest])
   useEffect(() => {
      void Promise.resolve().then(load)
      window.addEventListener('hashchange', load)
      return () => window.removeEventListener('hashchange', load)
   }, [load])
   if (share)
      return (
         <main className='formal-workspace'>
            <Suspense
               fallback={
                  <section className='document-content'>
                     <h1>{share.document.title}</h1>
                     <p>觀看者・唯讀</p>
                     <p role='status'>正在載入分享畫布…</p>
                  </section>
               }
            >
               <SharedSyncCanvas
                  key={`${share.document.id}:${share.token}`}
                  documentId={share.document.id}
                  shareToken={share.token}
                  title={share.document.title}
               />
            </Suspense>
         </main>
      )
   return (
      <main className='product-page'>
         <nav className='product-nav'>
            <Link href='/' className='product-brand'>
               ◈ Archly
            </Link>
            <Link href='/documents'>我的文件</Link>
         </nav>
         <section className='document-content'>
            {isLoading && <p role='status'>正在驗證分享連結…</p>}
            {error && <p role='alert'>{error}</p>}
            <button type='button' className='plain-button' onClick={() => void load()}>
               重新驗證連結
            </button>
         </section>
      </main>
   )
}
