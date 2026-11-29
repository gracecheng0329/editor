'use client'

import Link from 'next/link'
import { useCallback, useEffect, useState } from 'react'
import { type DocumentSummary, readDocumentList } from '@/lib/document-data'
import { useLatestRequest } from '@/lib/use-latest-request'

export const DocumentList = () => {
   const [documents, setDocuments] = useState<DocumentSummary[] | null>(null)
   const [title, setTitle] = useState('')
   const [error, setError] = useState('')
   const [isCreating, setIsCreating] = useState(false)
   const [isLoading, setIsLoading] = useState(true)
   const startRequest = useLatestRequest()
   const load = useCallback(async () => {
      const signal = startRequest()
      setIsLoading(true)
      try {
         const response = await fetch('/api/documents', { cache: 'no-store', signal })
         if (!response.ok) throw new Error()
         const value: unknown = await response.json()
         if (signal.aborted) return
         setDocuments(readDocumentList(value))
         setError('')
      } catch {
         if (!signal.aborted) setError('無法載入文件，請再試一次。')
      } finally {
         if (!signal.aborted) setIsLoading(false)
      }
   }, [startRequest])
   useEffect(() => {
      void Promise.resolve().then(load)
   }, [load])
   const handleCreate = async (event: React.FormEvent) => {
      event.preventDefault()
      if (isCreating) return
      setIsCreating(true)
      setError('')
      try {
         const response = await fetch('/api/documents', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ title }),
         })
         if (!response.ok) {
            setError(response.status === 422 ? '請輸入文件標題。' : '建立失敗，請再試一次。')
            return
         }
         setTitle('')
         await load()
      } catch {
         setError('建立失敗，請再試一次。')
      } finally {
         setIsCreating(false)
      }
   }
   return (
      <>
         <form onSubmit={handleCreate} className='document-form'>
            <label htmlFor='title'>新文件標題</label>
            <div>
               <input id='title' value={title} onChange={(e) => setTitle(e.target.value)} />
               <button type='submit' className='primary-button' disabled={isCreating}>
                  建立文件
               </button>
            </div>
         </form>
         {isLoading && <p role='status'>正在載入文件…</p>}
         {error && (
            <p role='alert' className='notice'>
               {error}{' '}
               <button type='button' className='plain-button' onClick={() => void load()}>
                  重試
               </button>
            </p>
         )}
         {documents &&
            (documents.length > 0 ? (
               <ul className='document-list'>
                  {documents.map((doc) => (
                     <li key={doc.id}>
                        <Link href={`/documents/${encodeURIComponent(doc.id)}`}>
                           {doc.title} <span>開啟 →</span>
                        </Link>
                     </li>
                  ))}
               </ul>
            ) : (
               <p>尚無文件，建立第一份文件開始吧。</p>
            ))}
      </>
   )
}
