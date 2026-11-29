'use client'

import { useCallback, useEffect, useState } from 'react'
import { type AccessSettingsData, readAccessSettings, readShareToken } from '@/lib/document-data'
import { useLatestRequest } from '@/lib/use-latest-request'

type AccessSettingsProps = { id: string }

export const AccessSettings = ({ id }: AccessSettingsProps) => {
   const [settings, setSettings] = useState<AccessSettingsData | null>(null)
   const [userId, setUserId] = useState('')
   const [link, setLink] = useState('')
   const [error, setError] = useState('')
   const [isBusy, setIsBusy] = useState(false)
   const startRequest = useLatestRequest()
   const path = `/api/documents/${encodeURIComponent(id)}`
   const editorsPath = `/api/docs/${encodeURIComponent(id)}/editors`
   const load = useCallback(async () => {
      const signal = startRequest()
      try {
         const response = await fetch(editorsPath, { cache: 'no-store', signal })
         if (!response.ok) throw new Error('無法載入存取設定，請再試一次。')
         const value: unknown = await response.json()
         if (!signal.aborted) {
            setSettings(readAccessSettings(value))
            setError('')
         }
      } catch {
         if (!signal.aborted) setError('無法載入存取設定，請再試一次。')
      }
   }, [editorsPath, startRequest])
   useEffect(() => {
      void Promise.resolve().then(load)
   }, [load])
   const change = async (action: 'share' | 'disable' | 'invite' | 'revoke', editorId?: string) => {
      if (isBusy) return
      setIsBusy(true)
      setError('')
      try {
         let endpoint: string
         if (action === 'share' || action === 'disable') endpoint = `${path}/share`
         else if (action === 'invite') endpoint = editorsPath
         else {
            if (!editorId) throw new Error('缺少編輯者 ID。')
            endpoint = `${editorsPath}/${encodeURIComponent(editorId)}`
         }
         const response = await fetch(endpoint, {
            method: action === 'disable' || action === 'revoke' ? 'DELETE' : 'POST',
            headers: { 'Content-Type': 'application/json' },
            ...(action === 'invite' ? { body: JSON.stringify({ userId: userId.trim() }) } : {}),
         })
         if (!response.ok)
            throw new Error(
               response.status === 422
                  ? '無法邀請，請確認對方已完成 GitHub 登入，並貼上「我的文件」顯示的完整協作邀請 ID。'
                  : '操作未完成，請再試一次。',
            )
         if (action === 'share') {
            const result: unknown = await response.json()
            setLink(`${window.location.origin}/share#${readShareToken(result)}`)
         }
         if (action === 'disable') setLink('')
         if (action === 'invite') setUserId('')
         await load()
      } catch (failure) {
         setError(failure instanceof Error ? failure.message : '操作未完成，請再試一次。')
      } finally {
         setIsBusy(false)
      }
   }
   return (
      <section aria-label='文件存取設定'>
         <h2>分享與編輯者</h2>
         {error && (
            <p role='alert'>
               {error}{' '}
               <button type='button' className='plain-button' onClick={() => void load()}>
                  重新載入設定
               </button>
            </p>
         )}
         {!settings && !error && <p role='status'>正在載入存取設定…</p>}
         {settings && (
            <>
               <p>
                  {settings.enabled
                     ? '觀看連結已啟用。重新產生會立即使舊連結失效。'
                     : '尚未啟用觀看連結。'}
               </p>
               <button
                  type='button'
                  className='primary-button'
                  disabled={isBusy}
                  onClick={() => void change('share')}
               >
                  {settings.enabled ? '重新產生觀看連結' : '啟用觀看連結'}
               </button>
               {settings.enabled && (
                  <button
                     type='button'
                     className='plain-button'
                     disabled={isBusy}
                     onClick={() => void change('disable')}
                  >
                     撤銷觀看連結
                  </button>
               )}
               {link && (
                  <p>
                     <label htmlFor='share-link'>觀看連結</label>
                     <input
                        id='share-link'
                        readOnly
                        value={link}
                        onFocus={(event) => event.target.select()}
                     />
                     <small>請複製保存；這份完整連結只在產生時顯示。</small>
                  </p>
               )}
               <form
                  className='document-form'
                  onSubmit={(event) => {
                     event.preventDefault()
                     void change('invite')
                  }}
               >
                  <label htmlFor='editor-invite'>編輯者的協作邀請 ID</label>
                  <p>請對方完成 GitHub 登入，從「我的文件」複製完整的協作邀請 ID。</p>
                  <div>
                     <input
                        id='editor-invite'
                        value={userId}
                        maxLength={36}
                        required
                        onChange={(event) => setUserId(event.target.value)}
                     />
                     <button type='submit' className='primary-button' disabled={isBusy}>
                        授予編輯資格
                     </button>
                  </div>
               </form>
               <ul>
                  {settings.editors.map((editor) => (
                     <li key={editor.user_id}>
                        <span>{editor.display_name}</span>{' '}
                        <code className='invitation-id'>{editor.user_id}</code>
                        <button
                           type='button'
                           className='plain-button'
                           disabled={isBusy}
                           onClick={() => void change('revoke', editor.user_id)}
                        >
                           撤銷編輯資格
                        </button>
                     </li>
                  ))}
               </ul>
            </>
         )}
      </section>
   )
}
