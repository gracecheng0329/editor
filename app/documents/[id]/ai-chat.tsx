'use client'

import { Bot, Sparkles, X } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { useEditor } from 'tldraw'
import {
   type AiCanvasContext,
   type AiDiagram,
   createAiCanvasContext,
   insertAiDiagram,
   insertAiText,
} from './ai-canvas'

type Mode = 'auto' | 'architecture' | 'flowchart' | 'text'
type Artifact = {
   id: string
   kind: 'text' | 'diagram'
   status: 'ready' | 'inserted'
   needsSync?: boolean
   text?: string
   diagram?: AiDiagram
}
type Message = {
   id: string
   role: 'user' | 'assistant'
   content: string
   mode: Mode
   createdAt: string
   artifact?: Artifact
}
type Position = { x: number; y: number }
const positionKey = 'archly:ai-launcher-position:v1'
const endpoint = (documentId: string) => `/api/documents/${encodeURIComponent(documentId)}/ai/chat`
const languages = [
   { value: '繁體中文', label: '繁體中文' },
   { value: 'English', label: 'English' },
   { value: '日本語', label: '日本語' },
]
// The breakpoint and both sizes match .ai-chat-launcher in globals.css.
const isNarrowScreen = () => window.matchMedia('(max-width: 600px)').matches
const launcherSize = () => (isNarrowScreen() ? 56 : 68)
const clamp = (position: Position) => ({
   x: Math.max(8, Math.min(position.x, window.innerWidth - launcherSize() - 8)),
   y: Math.max(8, Math.min(position.y, window.innerHeight - launcherSize() - 8)),
})
const defaultPosition = () => ({
   x: window.innerWidth - launcherSize() - 24,
   // Clears the zoom controls, and on narrow screens the toolbar above them.
   y: window.innerHeight - launcherSize() - (isNarrowScreen() ? 140 : 100),
})

const WandIcon = () => (
   <svg width='56' height='56' viewBox='0 0 64 64' aria-hidden='true'>
      <circle cx='32' cy='32' r='31' fill='#fff' stroke='currentColor' strokeWidth='1.5' />
      <path d='M18 46 36 28' stroke='currentColor' strokeWidth='7' strokeLinecap='round' />
      <path d='m34 30 4-4' stroke='#e9dfff' strokeWidth='7' strokeLinecap='round' />
      <g fill='currentColor'>
         <path d='M44 9q1.8 8.2 10 10-8.2 1.8-10 10-1.8-8.2-10-10 8.2-1.8 10-10Z' />
         <path d='M23 17q.9 4.1 5 5-4.1.9-5 5-.9-4.1-5-5 4.1-.9 5-5Z' />
         <path d='M46 35q.9 4.1 5 5-4.1.9-5 5-.9-4.1-5-5 4.1-.9 5-5Z' />
      </g>
   </svg>
)

export const AiChat = ({ documentId }: { documentId: string }) => {
   const editor = useEditor()
   const [open, setOpen] = useState(false)
   const [messages, setMessages] = useState<Message[]>([])
   const [input, setInput] = useState('')
   const [mode, setMode] = useState<Mode>('auto')
   const [language, setLanguage] = useState('繁體中文')
   const [attach, setAttach] = useState<'none' | 'selection' | 'page'>('none')
   const [error, setError] = useState('')
   const [pending, setPending] = useState(false)
   const [position, setPosition] = useState<Position>({ x: 0, y: 0 })
   const abort = useRef<AbortController | null>(null)
   // Each opening of the panel is a new conversation: the stored one is cleared before its first send.
   const hasCleared = useRef(false)
   const epoch = useRef(0)
   const latestPosition = useRef(position)
   const drag = useRef<{ start: Position; point: Position; moved: boolean } | null>(null)
   const launcher = useRef<HTMLButtonElement>(null)
   useEffect(() => {
      let initial = defaultPosition()
      try {
         const parsed: unknown = JSON.parse(localStorage.getItem(positionKey) ?? 'null')
         if (
            parsed &&
            typeof parsed === 'object' &&
            'x' in parsed &&
            'y' in parsed &&
            typeof parsed.x === 'number' &&
            Number.isFinite(parsed.x) &&
            typeof parsed.y === 'number' &&
            Number.isFinite(parsed.y)
         )
            initial = { x: parsed.x, y: parsed.y }
      } catch {}
      setPosition(clamp(initial))
   }, [])
   useEffect(() => {
      latestPosition.current = position
   }, [position])
   useEffect(() => {
      epoch.current += 1
      abort.current?.abort()
      abort.current = null
      hasCleared.current = false
      setPending(false)
      setMessages([])
      setInput('')
      setError('')
      return () => {
         abort.current?.abort()
      }
   }, [documentId, open])
   useEffect(() => {
      const resize = () => setPosition((current) => clamp(current))
      window.addEventListener('resize', resize)
      return () => window.removeEventListener('resize', resize)
   }, [])
   const markInserted = async (
      targetDocumentId: string,
      artifactId: string,
      requestEpoch: number,
   ) => {
      const response = await fetch(endpoint(targetDocumentId), {
         method: 'PATCH',
         headers: { 'Content-Type': 'application/json' },
         body: JSON.stringify({ artifactId, status: 'inserted' }),
      })
      if (!response.ok) throw new Error('畫布已插入，但無法同步插入狀態；請稍後重試。')
      if (epoch.current !== requestEpoch) return
      setMessages((items) =>
         items.map((message) =>
            message.artifact?.id === artifactId
               ? {
                    ...message,
                    artifact: { ...message.artifact, status: 'inserted', needsSync: false },
                 }
               : message,
         ),
      )
   }
   const insert = async (artifact: Artifact) => {
      const requestEpoch = epoch.current
      const targetDocumentId = documentId
      try {
         const didInsert =
            artifact.kind === 'diagram' && artifact.diagram
               ? insertAiDiagram(editor, artifact.id, artifact.diagram)
               : artifact.text
                 ? insertAiText(editor, artifact.id, artifact.text)
                 : false
         if (epoch.current !== requestEpoch) return
         if (didInsert)
            setMessages((items) =>
               items.map((message) =>
                  message.artifact?.id === artifact.id
                     ? {
                          ...message,
                          artifact: { ...message.artifact, status: 'inserted', needsSync: true },
                       }
                     : message,
               ),
            )
         await markInserted(targetDocumentId, artifact.id, requestEpoch)
      } catch (cause) {
         if (epoch.current === requestEpoch) {
            setMessages((items) =>
               items.map((message) =>
                  message.artifact?.id === artifact.id &&
                  editor
                     .getCurrentPageShapes()
                     .some((shape) => shape.meta.aiArtifactId === artifact.id)
                     ? {
                          ...message,
                          artifact: { ...message.artifact, status: 'inserted', needsSync: true },
                       }
                     : message,
               ),
            )
            setError(cause instanceof Error ? cause.message : '插入失敗。')
         }
      }
   }
   const send = async (event: React.FormEvent) => {
      event.preventDefault()
      if (!input.trim() || pending) return
      setError('')
      let context: AiCanvasContext | undefined
      try {
         context = attach === 'none' ? undefined : createAiCanvasContext(editor, attach)
      } catch (cause) {
         setError(cause instanceof Error ? cause.message : '無法建立畫布附件。')
         return
      }
      const controller = new AbortController()
      const requestEpoch = epoch.current
      abort.current = controller
      setPending(true)
      const body = {
         clientRequestId: crypto.randomUUID(),
         message: input.trim(),
         mode,
         language,
         context,
      }
      setMessages((items) => [
         ...items,
         {
            id: `__user-${body.clientRequestId}`,
            role: 'user',
            content: body.message,
            mode,
            createdAt: new Date().toISOString(),
         },
      ])
      setInput('')
      let receivedResult = false
      try {
         if (!hasCleared.current) {
            const cleared = await fetch(endpoint(documentId), {
               method: 'DELETE',
               signal: controller.signal,
            })
            if (!cleared.ok) throw new Error('無法開始新的 AI 對話，請重試。')
            hasCleared.current = true
         }
         const response = await fetch(
            `/api/documents/${encodeURIComponent(documentId)}/ai/generate`,
            {
               method: 'POST',
               headers: { 'Content-Type': 'application/json' },
               body: JSON.stringify(body),
               signal: controller.signal,
            },
         )
         if (!response.ok)
            throw new Error(
               response.status === 409
                  ? '已有一筆生成正在進行。'
                  : response.status === 429
                    ? '本日免費用量已用完或已達請求上限，請明天再試。'
                    : response.status === 413
                      ? '附件超過大小限制，請減少選取的畫布內容。'
                      : 'AI 暫時無法回應，請重試。',
            )
         const type = response.headers.get('content-type') ?? ''
         if (!type.includes('text/event-stream')) {
            const result = (await response.json()) as { message: Message }
            if (epoch.current === requestEpoch) {
               receivedResult = true
               setMessages((items) => [...items, result.message])
            }
            return
         }
         const reader = response.body?.getReader()
         if (!reader) throw new Error('AI 回應格式錯誤。')
         const decoder = new TextDecoder()
         let buffer = ''
         let draft = ''
         for (;;) {
            const next = await reader.read()
            if (next.done) break
            buffer += decoder.decode(next.value, { stream: true })
            const chunks = buffer.split('\n\n')
            buffer = chunks.pop() ?? ''
            for (const chunk of chunks) {
               const eventName = chunk.match(/^event: (.+)$/m)?.[1]
               const payload = chunk.match(/^data: (.+)$/m)?.[1]
               if (!payload) continue
               const data = JSON.parse(payload) as {
                  delta?: string
                  message?: Message
                  retryable?: boolean
               }
               if (eventName === 'text-delta') {
                  draft += data.delta ?? ''
                  if (epoch.current !== requestEpoch) return
                  setMessages((items) => [
                     ...items.filter((item) => item.id !== '__draft__'),
                     { id: '__draft__', role: 'assistant', content: draft, mode, createdAt: '' },
                  ])
               }
               if (eventName === 'result' && data.message) {
                  const complete = data.message
                  if (epoch.current !== requestEpoch) return
                  receivedResult = true
                  setMessages((items) => [
                     ...items.filter((item) => item.id !== '__draft__'),
                     complete,
                  ])
               }
               if (eventName === 'error') throw new Error('AI 生成失敗，請重試。')
            }
         }
         if (!receivedResult && !controller.signal.aborted)
            throw new Error('AI 回應未完成，請重試。')
      } catch (cause) {
         if (epoch.current === requestEpoch) {
            setMessages((items) => items.filter((item) => item.id !== '__draft__'))
            setInput((current) => current || body.message)
            if (!controller.signal.aborted)
               setError(cause instanceof Error ? cause.message : 'AI 生成失敗。')
         }
      } finally {
         if (abort.current === controller) abort.current = null
         if (epoch.current === requestEpoch) setPending(false)
      }
   }
   const pointerDown = (event: React.PointerEvent<HTMLButtonElement>) => {
      event.stopPropagation()
      drag.current = {
         start: position,
         point: { x: event.clientX, y: event.clientY },
         moved: false,
      }
      event.currentTarget.setPointerCapture(event.pointerId)
   }
   const pointerMove = (event: React.PointerEvent<HTMLButtonElement>) => {
      const state = drag.current
      if (!state) return
      const next = clamp({
         x: state.start.x + event.clientX - state.point.x,
         y: state.start.y + event.clientY - state.point.y,
      })
      if (Math.abs(next.x - state.start.x) > 3 || Math.abs(next.y - state.start.y) > 3)
         state.moved = true
      setPosition(next)
      latestPosition.current = next
   }
   const pointerUp = () => {
      const state = drag.current
      drag.current = null
      if (!state) return
      try {
         localStorage.setItem(positionKey, JSON.stringify(clamp(latestPosition.current)))
      } catch {}
      if (!state.moved) setOpen(true)
   }
   return (
      <>
         {!open && (
            <button
               type='button'
               ref={launcher}
               className='ai-chat-launcher'
               style={{ left: position.x, top: position.y }}
               aria-label='開啟 AI 助理'
               title='開啟 AI 助理；可拖曳位置'
               onPointerDown={pointerDown}
               onPointerMove={pointerMove}
               onPointerUp={pointerUp}
               onPointerCancel={() => {
                  const state = drag.current
                  if (state) {
                     setPosition(state.start)
                     latestPosition.current = state.start
                  }
                  drag.current = null
               }}
               onLostPointerCapture={() => {
                  const state = drag.current
                  if (state) {
                     setPosition(state.start)
                     latestPosition.current = state.start
                  }
                  drag.current = null
               }}
               onBlur={() => {
                  const state = drag.current
                  if (state) {
                     setPosition(state.start)
                     latestPosition.current = state.start
                  }
                  drag.current = null
               }}
               onKeyDown={(event) => {
                  if (event.key === 'Home') {
                     const next = clamp(defaultPosition())
                     setPosition(next)
                     latestPosition.current = next
                     try {
                        localStorage.setItem(positionKey, JSON.stringify(next))
                     } catch {}
                  }
               }}
            >
               <WandIcon />
            </button>
         )}
         {open && (
            <aside
               className='ai-chat-panel floating-surface'
               aria-label='AI 助理'
               onPointerDown={(event) => event.stopPropagation()}
            >
               <header className='panel-header'>
                  <h2>
                     <Bot size={18} /> AI 助理
                  </h2>
                  <button
                     type='button'
                     className='icon-button'
                     onClick={() => {
                        setOpen(false)
                        setTimeout(() => launcher.current?.focus(), 0)
                     }}
                     aria-label='關閉 AI 助理'
                  >
                     <X size={18} />
                  </button>
               </header>

               <div className='ai-chat-messages'>
                  {messages.length === 0 && !pending && (
                     <div className='ai-chat-empty'>
                        <Sparkles size={28} />
                        <p>描述你想在畫布上建立的架構，我可以直接畫出來，或整理成一段文字。</p>
                        <div className='ai-chat-suggestions'>
                           {[
                              '畫一個簡單的三層式網頁服務架構',
                              '幫這個功能整理一張流程圖',
                              '用文字總結目前畫布上的架構',
                           ].map((suggestion) => (
                              <button
                                 type='button'
                                 key={suggestion}
                                 onClick={() => setInput(suggestion)}
                              >
                                 {suggestion}
                              </button>
                           ))}
                        </div>
                     </div>
                  )}
                  {messages.map((message) => (
                     <article
                        key={message.id}
                        className={`ai-chat-message ${message.role === 'user' ? 'ai-chat-user' : 'ai-chat-assistant'}`}
                     >
                        {!(message.role === 'assistant' && message.artifact?.kind === 'text') && (
                           <div>{message.content}</div>
                        )}
                        {message.artifact && (
                           <section className='ai-chat-artifact'>
                              <h3>
                                 {message.artifact.kind === 'diagram' ? '圖表草稿' : '文字草稿'}
                              </h3>
                              {message.artifact.kind === 'diagram' && (
                                 <>
                                    <p>
                                       {message.artifact.diagram?.nodes.length ?? 0} 個節點、
                                       {message.artifact.diagram?.edges.length ?? 0} 條連線
                                    </p>
                                    <ul>
                                       {message.artifact.diagram?.nodes.map((node) => (
                                          <li key={node.id}>{node.label}</li>
                                       ))}
                                    </ul>
                                 </>
                              )}
                              {message.artifact.kind === 'text' && (
                                 <div>{message.artifact.text}</div>
                              )}
                              <button
                                 type='button'
                                 disabled={
                                    message.artifact.status === 'inserted' &&
                                    !message.artifact.needsSync
                                 }
                                 onClick={() => {
                                    if (message.artifact) void insert(message.artifact)
                                 }}
                              >
                                 {message.artifact.needsSync
                                    ? '重試插入狀態同步'
                                    : message.artifact.status === 'inserted'
                                      ? '已插入'
                                      : '插入畫布'}
                              </button>
                           </section>
                        )}
                     </article>
                  ))}
                  {pending && (
                     <p className='ai-chat-notice' role='status'>
                        正在生成，圖表完成前會先驗證…
                     </p>
                  )}
                  {error && (
                     <p className='ai-chat-error' role='alert'>
                        {error}
                     </p>
                  )}
               </div>
               <form className='ai-chat-composer' onSubmit={send}>
                  <textarea
                     value={input}
                     onChange={(event) => setInput(event.target.value)}
                     maxLength={4000}
                     placeholder='用繁體中文描述你想建立或修改的內容'
                     aria-label='AI 訊息'
                  />
                  <div className='ai-chat-controls'>
                     <label className='ai-chat-field'>
                        <span>模式</span>
                        <select
                           value={mode}
                           onChange={(event) => setMode(event.target.value as Mode)}
                           aria-label='AI 模式'
                        >
                           <option value='auto'>自動</option>
                           <option value='architecture'>架構圖</option>
                           <option value='flowchart'>流程圖</option>
                           <option value='text'>文字</option>
                        </select>
                     </label>
                     <label className='ai-chat-field'>
                        <span>語言</span>
                        <select
                           value={language}
                           onChange={(event) => setLanguage(event.target.value)}
                           aria-label='回覆語言'
                        >
                           {languages.map((option) => (
                              <option key={option.value} value={option.value}>
                                 {option.label}
                              </option>
                           ))}
                        </select>
                     </label>
                     <label className='ai-chat-field'>
                        <span>附件</span>
                        <select
                           value={attach}
                           onChange={(event) => setAttach(event.target.value as typeof attach)}
                           aria-label='畫布附件'
                        >
                           <option value='none'>不附畫布</option>
                           <option value='selection'>附選取內容</option>
                           <option value='page'>附目前頁面</option>
                        </select>
                     </label>
                     {pending && (
                        <button
                           type='button'
                           className='secondary-button'
                           onClick={() => abort.current?.abort()}
                        >
                           停止
                        </button>
                     )}
                     <button
                        type='submit'
                        className='primary-button'
                        disabled={pending || !input.trim()}
                     >
                        送出
                     </button>
                  </div>
               </form>
            </aside>
         )}
      </>
   )
}
