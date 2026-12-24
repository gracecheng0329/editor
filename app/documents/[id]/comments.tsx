'use client'

import { ArrowUpRight, Link2, MessageCircle, Send, X } from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { type TLEventInfo, type TLShape, type TLShapeId, useEditor, useValue } from 'tldraw'
import { useCommentStream } from './comment-stream'
import type { CommentAnchor, CommentThread, Point } from './comment-types'

const anchorWorldPoint = (
   anchor: CommentAnchor,
   editor: ReturnType<typeof useEditor>,
   shape: TLShape | undefined,
   lastKnown?: Point,
) => {
   if (anchor.type === 'world') return { x: anchor.x, y: anchor.y }
   return shape
      ? editor.getShapePageTransform(shape).applyToPoint(anchor.offset)
      : (lastKnown ?? anchor.world)
}
const pageOffset = (editor: ReturnType<typeof useEditor>, shape: TLShape, point: Point) => {
   return editor.getShapePageTransform(shape).clone().invert().applyToPoint(point)
}
type DocumentCommentsProps = {
   documentId: string
   shareToken: string
}

export const DocumentComments = ({ documentId, shareToken }: DocumentCommentsProps) => {
   const editor = useEditor()
   const shapes = useValue('comment anchor objects', () => editor.getCurrentPageShapes(), [editor])
   const shapesById = useMemo(() => new Map(shapes.map((shape) => [shape.id, shape])), [shapes])
   const camera = useValue('comment anchor camera', () => editor.getCamera(), [editor])
   const selection = useValue('comment anchor selection', () => editor.getSelectedShapes(), [
      editor,
   ])
   const [isOpen, setIsOpen] = useState(false)
   const [overlayRoot, setOverlayRoot] = useState<HTMLElement | null>(null)
   const { data, error, setError, realtime, reload, reconnect } = useCommentStream(
      documentId,
      shareToken,
   )
   const [draft, setDraft] = useState('')
   const [mentions, setMentions] = useState<string[]>([])
   const [activeThread, setActiveThread] = useState<string | null>(null)
   const [anchorMode, setAnchorMode] = useState<'world' | 'object'>('world')
   const [isBusy, setIsBusy] = useState(false)
   const [pendingClickPoint, setPendingClickPoint] = useState<Point | null>(null)
   const latestWorldPoints = useRef(new Map<string, Point>())
   const sentAnchorPoints = useRef(new Map<string, string>())
   const clickSequence = useRef<{ count: number; time: number; x: number; y: number } | null>(
      null,
   )
   // Mirrors ClickManager's separate _clickScreenPoint: updated on both pointer_down
   // and pointer_up, read only by the pointer_move drag-cancel check below. Kept apart
   // from clickSequence's x/y (ClickManager's _previousScreenPoint equivalent), which a
   // subsequent pointer_down's multi-click-distance check must compare against this
   // click's press position, not wherever the pointer happened to release.
   const dragCancelPoint = useRef<{ x: number; y: number } | null>(null)
   const selectedShape = selection.length === 1 ? selection[0] : null
   const threads = data?.threads ?? []
   useEffect(() => {
      setOverlayRoot(document.querySelector<HTMLElement>('.workspace-ui'))
   }, [])
   const anchorPositions = useMemo(() => {
      // Camera changes move only the screen marker. The saved anchor position stays fixed.
      void camera // Invalidate this memo when tldraw's mutable camera changes.
      return threads.map((thread, index) => {
         const world = anchorWorldPoint(
            thread.anchor,
            editor,
            thread.anchor.type === 'object'
               ? shapesById.get(thread.anchor.objectId as TLShapeId)
               : undefined,
            latestWorldPoints.current.get(thread.id),
         )
         const screen = editor.pageToScreen(world)
         const viewport = editor.getViewportScreenBounds()
         const visible =
            screen.x >= viewport.x - 10 &&
            screen.y >= viewport.y - 10 &&
            screen.x <= viewport.maxX + 10 &&
            screen.y <= viewport.maxY + 10
         return {
            thread,
            index,
            left: screen.x - viewport.x,
            top: screen.y - viewport.y,
            visible,
         }
      })
   }, [camera, editor, threads, shapesById])
   useEffect(() => {
      if (!data?.canWrite) return
      const updates: {
         threadId: string
         exists: boolean
         worldX: number
         worldY: number
      }[] = []
      for (const thread of threads) {
         if (thread.anchor.type !== 'object') continue
         const shape = shapesById.get(thread.anchor.objectId as TLShapeId)
         if (shape) {
            const point = editor.getShapePageTransform(shape).applyToPoint(thread.anchor.offset)
            latestWorldPoints.current.set(thread.id, point)
            const fingerprint = `1:${point.x.toFixed(2)}:${point.y.toFixed(2)}`
            if (sentAnchorPoints.current.get(thread.id) !== fingerprint)
               updates.push({ threadId: thread.id, exists: true, worldX: point.x, worldY: point.y })
         } else {
            const point = latestWorldPoints.current.get(thread.id) ?? thread.anchor.world
            const fingerprint = `0:${point.x.toFixed(2)}:${point.y.toFixed(2)}`
            if (sentAnchorPoints.current.get(thread.id) !== fingerprint)
               updates.push({
                  threadId: thread.id,
                  exists: false,
                  worldX: point.x,
                  worldY: point.y,
               })
         }
      }
      if (!updates.length) return
      const timer = window.setTimeout(() => {
         void fetch(`/api/documents/${encodeURIComponent(documentId)}/comments`, {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ updates, shareToken: shareToken || null }),
         })
            .then((response) => {
               if (!response.ok) return
               for (const update of updates)
                  sentAnchorPoints.current.set(
                     update.threadId,
                     `${update.exists ? 1 : 0}:${update.worldX.toFixed(2)}:${update.worldY.toFixed(2)}`,
                  )
            })
            .catch(() => undefined)
      }, 180)
      return () => window.clearTimeout(timer)
   }, [data?.canWrite, documentId, editor, shapesById, shareToken, threads])
   useEffect(() => {
      if (!data?.canWrite) return
      const handleEvent = (info: TLEventInfo) => {
         if (info.type !== 'pointer') return
         if (info.name === 'pointer_move') {
            const dragFrom = dragCancelPoint.current
            if (dragFrom === null) return
            // Mirrors ClickManager.handlePointerEvent's pointer_move case: cancel the
            // in-progress click sequence once movement since the last pointer_down
            // exceeds the (coarse-pointer-aware) drag-distance threshold.
            const threshold = editor.getInstanceState().isCoarsePointer
               ? editor.options.coarseDragDistanceSquared
               : editor.options.dragDistanceSquared
            const dist2 = (info.point.x - dragFrom.x) ** 2 + (info.point.y - dragFrom.y) ** 2
            if (dist2 > threshold) clickSequence.current = null
            return
         }
         if (info.name === 'pointer_up') {
            // Mirrors ClickManager.handlePointerEvent's pointer_up case: refresh the
            // drag-cancel reference so a subsequent pointer_move's check compares
            // against where the pointer was actually released, not a potentially
            // stale pointer_down position. clickSequence.current is untouched here —
            // it must keep tracking this click's *press* position for the next
            // pointer_down's multi-click-distance check.
            if (dragCancelPoint.current !== null) {
               dragCancelPoint.current = { x: info.point.x, y: info.point.y }
            }
            return
         }
         if (info.name !== 'pointer_down') return
         if (info.target !== 'canvas' && info.target !== 'shape') {
            // A stray click on UI chrome (handle/selection/overlay) breaks any
            // in-progress click-counting sequence instead of leaving stale state
            // for the next click to be compared against.
            clickSequence.current = null
            dragCancelPoint.current = null
            return
         }
         if (info.button !== 0) {
            // Middle- and right-clicks never reach here as 'pointer_down': tldraw's
            // Editor.dispatch renames info.name to 'middle_click'/'right_click' for
            // those buttons before emitting, so the name check above already filters
            // them out. What does still arrive as 'pointer_down' with button !== 0 is
            // a stylus-eraser tap (button 5) or an exotic browser back/forward button
            // (3/4) — those must not advance or satisfy the triple-click sequence.
            clickSequence.current = null
            dragCancelPoint.current = null
            return
         }
         if (editor.getEditingShapeId() !== null) {
            // While any shape's text is being edited, every pointer_down in that
            // session (even target: 'shape' ones) belongs to the text editor's own
            // cursor/selection handling, not to our triple-click detector — a triple
            // click to select a line of text must not be hijacked into reopening comments.
            clickSequence.current = null
            dragCancelPoint.current = null
            return
         }
         if (editor.getCurrentToolId() !== 'select') {
            // A click while another tool is active (e.g. the user switched to draw
            // and back) must not resume a sequence counted before the tool switch.
            clickSequence.current = null
            dragCancelPoint.current = null
            return
         }
         dragCancelPoint.current = { x: info.point.x, y: info.point.y }
         const now = Date.now()
         const prev = clickSequence.current
         let count = 1
         if (prev !== null) {
            const windowMs =
               prev.count === 1
                  ? editor.options.doubleClickDurationMs
                  : editor.options.multiClickDurationMs
            const withinWindow = now - prev.time <= windowMs
            // 40px mirrors tldraw's own ClickManager click-distance tolerance
            const withinDistance =
               (info.point.x - prev.x) ** 2 + (info.point.y - prev.y) ** 2 <= 40 ** 2
            if (withinWindow && withinDistance) count = prev.count + 1
         }
         if (count >= 3) {
            clickSequence.current = null
            // A real single click only selects a locked shape when the app has opted
            // into editor.options.selectLockedShapes (see tldraw's SelectTool Idle
            // state) — a path this app doesn't take. Falling through to the
            // world-anchor branch for a locked shape keeps triple-click from reaching
            // a shape no ordinary click could select.
            if (
               info.target === 'shape' &&
               (editor.options.selectLockedShapes || !info.shape.isLocked)
            ) {
               editor.select(info.shape.id)
               setAnchorMode('object')
               setPendingClickPoint(null)
            } else {
               const page = editor.screenToPage(info.point)
               setPendingClickPoint({ x: page.x, y: page.y })
               setAnchorMode('world')
            }
            setActiveThread(null)
            setIsOpen(true)
            return
         }
         clickSequence.current = { count, time: now, x: info.point.x, y: info.point.y }
      }
      editor.on('event', handleEvent)
      return () => {
         editor.off('event', handleEvent)
      }
   }, [editor, data?.canWrite])
   const newAnchor = () => {
      if (anchorMode === 'object') {
         if (!selectedShape) return null
         const bounds = editor.getShapePageBounds(selectedShape)
         const world =
            bounds?.center ??
            editor.getShapePageTransform(selectedShape).applyToPoint({ x: 0, y: 0 })
         return {
            type: 'object',
            objectId: selectedShape.id,
            offset: pageOffset(editor, selectedShape, world),
            world,
         }
      }
      const point = pendingClickPoint ?? editor.getViewportPageBounds().center
      return { type: 'world', x: point.x, y: point.y }
   }
   const submit = async (event: React.FormEvent) => {
      event.preventDefault()
      const body = draft.trim()
      if (!body || isBusy || !data?.canWrite) return
      setIsBusy(true)
      setError('')
      try {
         const isReply =
            activeThread !== null && threads.some((thread) => thread.id === activeThread)
         const anchor = isReply ? null : newAnchor()
         if (!isReply && !anchor) {
            setError('請先選取要錨定的物件，或改用目前畫面中心作為錨點。')
            return
         }
         const endpoint = isReply
            ? `/api/documents/${encodeURIComponent(documentId)}/comments/threads/${encodeURIComponent(activeThread)}/replies`
            : `/api/documents/${encodeURIComponent(documentId)}/comments`
         const response = await fetch(endpoint, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
               body,
               mentions,
               ...(!isReply ? { anchor } : {}),
               shareToken: shareToken || null,
            }),
         })
         if (!response.ok) {
            setError(
               response.status === 401 || response.status === 403
                  ? '登入狀態或分享資格已失效，留言沒有送出。'
                  : '留言沒有送出，請重試。',
            )
            return
         }
         const result = (await response.json()) as {
            id: string
         }
         setDraft('')
         setMentions([])
         setActiveThread(result.id)
         setPendingClickPoint(null)
         await reload()
      } catch {
         setError('留言沒有送出，請確認連線後重試。')
      } finally {
         setIsBusy(false)
      }
   }
   const changeStatus = async (thread: CommentThread) => {
      if (isBusy) return
      setIsBusy(true)
      try {
         const response = await fetch(
            `/api/documents/${encodeURIComponent(documentId)}/comments/threads/${encodeURIComponent(thread.id)}`,
            {
               method: 'PATCH',
               headers: { 'Content-Type': 'application/json' },
               body: JSON.stringify({
                  status: thread.status === 'open' ? 'resolved' : 'open',
                  shareToken: shareToken || null,
               }),
            },
         )
         if (!response.ok) {
            setError('無法變更討論狀態，請確認權限後重試。')
            return
         }
         await reload()
      } catch {
         setError('無法變更討論狀態，請確認連線後重試。')
      } finally {
         setIsBusy(false)
      }
   }
   const openThread = (thread: CommentThread) => {
      setIsOpen(true)
      setActiveThread(thread.id)
      if (thread.anchor.type === 'object') {
         const shape = shapesById.get(thread.anchor.objectId as TLShapeId)
         if (shape) {
            editor.select(shape.id)
            editor.zoomToSelection({ animation: { duration: 200 } })
         }
      }
   }
   return (
      <>
         <button
            type='button'
            className={`icon-button ${isOpen ? 'is-active' : ''}`}
            aria-label='留言討論'
            aria-pressed={isOpen}
            onClick={() => {
               setIsOpen((value) => !value)
               setPendingClickPoint(null)
            }}
         >
            <MessageCircle size={19} strokeWidth={1.75} />
         </button>
         {overlayRoot &&
            createPortal(
               <>
                  {anchorPositions.some((item) => item.visible) && (
                     <section className='canvas-comment-pins' aria-label='畫布留言錨點'>
                        {anchorPositions
                           .filter((item) => item.visible)
                           .map(({ thread, index, left, top }) => (
                              <button
                                 type='button'
                                 key={thread.id}
                                 className={`comment-pin ${activeThread === thread.id ? 'selected' : ''}`}
                                 style={{ left, top }}
                                 aria-label={`開啟討論串 ${index + 1}`}
                                 onClick={() => openThread(thread)}
                              >
                                 {index + 1}
                              </button>
                           ))}
                     </section>
                  )}
                  {isOpen && (
                     <aside className='side-panel floating-surface' aria-label='留言面板'>
                        <header className='panel-header'>
                           <h2>
                              <MessageCircle size={18} />
                              留言討論 <span className='count-badge'>{threads.length}</span>
                           </h2>
                           <button
                              type='button'
                              className='icon-button'
                              aria-label='關閉留言面板'
                              onClick={() => {
                                 setIsOpen(false)
                                 setPendingClickPoint(null)
                              }}
                           >
                              <X size={18} />
                           </button>
                        </header>
                        <div className='comment-realtime-status' role='status'>
                           <span>{realtime}</span>
                           <button type='button' onClick={reconnect}>
                              重新連線留言
                           </button>
                           {error && <span role='alert'>{error}</span>}
                        </div>
                        <div className='thread-list'>
                           {threads.map((thread) => {
                              const missing =
                                 thread.anchor.type === 'object' &&
                                 !shapesById.has(thread.anchor.objectId as TLShapeId)
                              return (
                                 <article
                                    key={thread.id}
                                    className={`thread-card ${activeThread === thread.id ? 'selected' : ''}`}
                                 >
                                    <button
                                       type='button'
                                       className='thread-anchor'
                                       onClick={() => openThread(thread)}
                                    >
                                       <Link2 size={12} />
                                       {thread.anchor.type === 'object'
                                          ? missing
                                             ? '錨點物件已不存在'
                                             : '物件留言'
                                          : '固定位置留言'}
                                       <ArrowUpRight size={12} />
                                    </button>
                                    <div className='message-meta'>
                                       <span>
                                          {thread.status === 'resolved' ? '已解決' : '討論中'}
                                       </span>
                                       {thread.resolvedAt && (
                                          <time dateTime={thread.resolvedAt}>
                                             {new Date(thread.resolvedAt).toLocaleString('zh-TW')}
                                          </time>
                                       )}
                                       {thread.canResolve && (
                                          <button
                                             type='button'
                                             disabled={isBusy}
                                             onClick={() => void changeStatus(thread)}
                                          >
                                             {thread.status === 'resolved'
                                                ? '重新開啟討論'
                                                : '解決討論'}
                                          </button>
                                       )}
                                    </div>
                                    {thread.messages.map((message) => (
                                       <div className='comment-message' key={message.id}>
                                          <span className='message-avatar'>
                                             {message.author.slice(0, 1)}
                                          </span>
                                          <div>
                                             <div className='message-meta'>
                                                <strong>{message.author}</strong>
                                                <time dateTime={message.createdAt}>
                                                   {new Date(message.createdAt).toLocaleTimeString(
                                                      'zh-TW',
                                                      {
                                                         hour: '2-digit',
                                                         minute: '2-digit',
                                                      },
                                                   )}
                                                </time>
                                             </div>
                                             <p>{message.body}</p>
                                             {message.mentions.map((person) => (
                                                <span
                                                   className='count-badge'
                                                   key={person.id}
                                                   title={person.id}
                                                >
                                                   @{person.name}
                                                </span>
                                             ))}
                                          </div>
                                       </div>
                                    ))}
                                    {data?.canWrite && (
                                       <button
                                          type='button'
                                          className='remote-thread-reply'
                                          onClick={() => setActiveThread(thread.id)}
                                       >
                                          <MessageCircle size={13} /> 回覆
                                       </button>
                                    )}
                                 </article>
                              )
                           })}
                           {threads.length === 0 && (
                              <div className='panel-empty'>
                                 <MessageCircle size={28} />
                                 <h3>讓討論從這裡開始</h3>
                                 <p>留言獨立保存；錨點會跟著物件移動，或留在畫布上的固定位置。</p>
                              </div>
                           )}
                        </div>
                        {data?.canWrite ? (
                           <form
                              className='comment-composer'
                              onSubmit={(event) => void submit(event)}
                           >
                              <div className='composer-heading'>
                                 <span>
                                    {activeThread
                                       ? '回覆討論串'
                                       : anchorMode === 'object' && selectedShape
                                         ? '在選取物件上新增討論'
                                         : anchorMode === 'world' && pendingClickPoint !== null
                                           ? '在點擊位置新增討論'
                                           : '在目前畫面中心新增討論'}
                                 </span>
                                 {activeThread && (
                                    <button
                                       type='button'
                                       onClick={() => {
                                          setActiveThread(null)
                                          setPendingClickPoint(null)
                                       }}
                                    >
                                       新增討論
                                    </button>
                                 )}
                              </div>
                              {!activeThread && (
                                 <label className='comment-anchor-mode'>
                                    討論位置
                                    <select
                                       aria-label='討論位置'
                                       value={anchorMode}
                                       onChange={(event) => {
                                          setAnchorMode(event.target.value as 'world' | 'object')
                                          setPendingClickPoint(null)
                                       }}
                                    >
                                       <option value='world'>目前畫面中心</option>
                                       <option value='object' disabled={!selectedShape}>
                                          目前選取物件
                                       </option>
                                    </select>
                                 </label>
                              )}
                              <label className='comment-anchor-mode'>
                                 @提及參與者
                                 <select
                                    aria-label='提及參與者'
                                    value=''
                                    onChange={(event) => {
                                       const person = data.participants.find(
                                          (person) => person.id === event.target.value,
                                       )
                                       if (
                                          !person ||
                                          mentions.includes(person.id) ||
                                          mentions.length >= 20
                                       )
                                          return
                                       setMentions((current) => [...current, person.id])
                                    }}
                                 >
                                    <option value=''>選取參與者</option>
                                    {data.participants
                                       .filter((person) => !mentions.includes(person.id))
                                       .map((person) => (
                                          <option key={person.id} value={person.id}>
                                             {person.name} ({person.id.slice(0, 8)})
                                          </option>
                                       ))}
                                 </select>
                              </label>
                              <div>
                                 {mentions.map((id) => (
                                    <button
                                       type='button'
                                       key={id}
                                       onClick={() =>
                                          setMentions((current) =>
                                             current.filter((value) => value !== id),
                                          )
                                       }
                                    >
                                       @
                                       {data.participants.find((person) => person.id === id)
                                          ?.name ?? id}{' '}
                                       ×
                                    </button>
                                 ))}
                              </div>
                              <textarea
                                 aria-label='留言內容'
                                 placeholder='分享你的想法…'
                                 maxLength={5000}
                                 value={draft}
                                 onChange={(event) => setDraft(event.target.value)}
                              />
                              <div className='composer-footer'>
                                 <span>送出後會保存至文件討論</span>
                                 <button
                                    className='primary-button'
                                    type='submit'
                                    disabled={!draft.trim() || isBusy}
                                    aria-label='送出留言'
                                 >
                                    <Send size={14} />
                                    {isBusy ? '送出中' : '送出'}
                                 </button>
                              </div>
                           </form>
                        ) : (
                           <div className='comment-readonly-note'>
                              匿名觀看者可閱讀討論；登入並持有效分享連結後可留言或回覆。
                           </div>
                        )}
                     </aside>
                  )}
               </>,
               overlayRoot,
            )}
      </>
   )
}
