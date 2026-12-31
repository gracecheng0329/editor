'use client'

import Link from 'next/link'
import { useCallback, useEffect, useState } from 'react'
import { ModalFrame } from '@/app/web/whiteboard/workspace-surfaces'
import { type DocumentAccess, readDocumentAccess, readDocumentTitle } from '@/lib/document-data'
import { useLatestRequest } from '@/lib/use-latest-request'
import { AccessSettings } from './access'
import { DocumentCanvas } from './canvas'

type DocumentShellProps = { id: string; userName: string }

export const DocumentShell = ({ id, userName }: DocumentShellProps) => {
   const [document, setDocument] = useState<DocumentAccess | null>(null)
   const [title, setTitle] = useState('')
   const [error, setError] = useState('')
   const [isSharing, setIsSharing] = useState(false)
   const [isSaving, setIsSaving] = useState(false)
   const startRequest = useLatestRequest()
   const handleCloseSharing = useCallback(() => setIsSharing(false), [])
   const load = useCallback(async () => {
      const signal = startRequest()
      try {
         const response = await fetch(`/api/documents/${encodeURIComponent(id)}`, {
            cache: 'no-store',
            signal,
         })
         if (signal.aborted) return
         if (!response.ok) {
            setDocument(null)
            setError(
               response.status === 404
                  ? '找不到文件。'
                  : response.status === 401
                    ? '請先登入。'
                    : '無法載入文件，請再試一次。',
            )
            return
         }
         const result: unknown = await response.json()
         if (signal.aborted) return
         const value = readDocumentAccess(result)
         setDocument(value)
         setTitle(value.title)
         setError('')
      } catch {
         if (signal.aborted) return
         setDocument(null)
         setError('無法載入文件，請再試一次。')
      }
   }, [id, startRequest])
   useEffect(() => {
      void Promise.resolve().then(load)
   }, [load])
   const handleRename = async () => {
      if (isSaving) return
      setError('')
      if (title === document?.title) return
      setIsSaving(true)
      try {
         const response = await fetch(`/api/documents/${encodeURIComponent(id)}`, {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ title }),
         })
         if (!response.ok) {
            setError(response.status === 422 ? '請輸入文件標題。' : '儲存失敗，請再試一次。')
            return
         }
         const result: unknown = await response.json()
         const savedTitle = readDocumentTitle(result)
         setDocument({ title: savedTitle, role: 'owner' })
         setTitle(savedTitle)
      } catch {
         setError('儲存失敗，請再試一次。')
      } finally {
         setIsSaving(false)
      }
   }
   if (!document)
      return (
         <main className='product-page'>
            <Link href='/documents' prefetch={false}>
               ← 我的文件
            </Link>
            <section className='document-content'>
               {error ? (
                  <p role='alert'>
                     {error}{' '}
                     <button type='button' onClick={() => void load()}>
                        重試
                     </button>
                  </p>
               ) : (
                  <p role='status'>正在載入文件…</p>
               )}
            </section>
         </main>
      )
   return (
      <main className='formal-workspace'>
         <DocumentCanvas
            id={id}
            workspace={{
               title: document.title,
               role: document.role,
               isSharing: isSharing,
               userName,
               heading: (
                  <div className='document-heading'>
                     {document.role === 'owner' ? (
                        <input
                           className='document-title-input'
                           aria-label='文件標題'
                           value={title}
                           maxLength={200}
                           readOnly={isSaving}
                           onChange={(event) => setTitle(event.target.value)}
                           onBlur={() => void handleRename()}
                           onKeyDown={(event) => {
                              // 229 is Safari's Enter that only confirms an IME candidate.
                              if (event.nativeEvent.isComposing || event.keyCode === 229) return
                              if (event.key === 'Enter') event.currentTarget.blur()
                           }}
                        />
                     ) : (
                        <h1>{document.title}</h1>
                     )}
                     {error && <p role='alert'>{error}</p>}
                  </div>
               ),
               onShare: () => setIsSharing(true),
            }}
         />
         {isSharing && (
            <ModalFrame title='分享與編輯者' onClose={handleCloseSharing}>
               <div className='share-modal-body'>
                  {document.role === 'owner' ? (
                     <AccessSettings id={id} />
                  ) : (
                     <p>你具有編輯資格；分享與編輯者權限由擁有者管理。</p>
                  )}
               </div>
            </ModalFrame>
         )}
      </main>
   )
}
