'use client'

import { MessageCircle } from 'lucide-react'
import { useCallback, useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { type TLShapeId, useEditor, useValue } from 'tldraw'
import { ConfirmModal } from '@/app/web/whiteboard/workspace-surfaces'
import { COMMENT_TOOL_EVENT } from '@/lib/comment-tool'
import { anchorAt, anchorPagePoint, anchorUnderPoint, overlayPoint } from './comment-anchor'
import { CommentComposer, type CommentDraft } from './comment-composer'
import { CommentPanel } from './comment-panel'
import { CommentPin } from './comment-pin'
import { CommentPopover } from './comment-popover'
import { useCommentStream } from './comment-stream'
import type { CommentThread, NewCommentAnchor, Point } from './comment-types'
import { useReadComments } from './use-read-comments'
import './comments.css'

type DocumentCommentsProps = {
   documentId: string
   shareToken: string
   userName?: string
}
type StatusChange = Pick<CommentThread, 'id' | 'status'> & {
   /** The list read before the server accepted the change; absent while the write is under way. */
   staleData?: unknown
}
type CommentTarget =
   // `key` survives a draft becoming a thread, so the composer stays mounted.
   | { kind: 'thread'; id: string; key: number }
   | { kind: 'draft'; anchor: NewCommentAnchor; key: number }

// `panel` is the list's width in comments.css plus its offset from the edge and a gap.
const POPOVER = { width: 340, height: 420, gap: 26, top: 84, panel: 292 }
// Where the list would cover most of the canvas, the tool leaves it closed. Matches globals.css.
const ROOM_FOR_LIST = '(min-width: 781px)'

export const DocumentComments = ({ documentId, shareToken, userName }: DocumentCommentsProps) => {
   const editor = useEditor()
   const shapes = useValue('comment anchor objects', () => editor.getCurrentPageShapes(), [editor])
   // Re-render on pan and zoom: pins and the popover are positioned from the camera.
   useValue('comment anchor camera', () => editor.getCamera(), [editor])
   const { data, error, setError, realtime, reload, reconnect } = useCommentStream(
      documentId,
      shareToken,
   )
   const [isPanelOpen, setIsPanelOpen] = useState(false)
   const [isPlacing, setIsPlacing] = useState(false)
   // Takes the pins and the popover off the canvas; the list stays usable.
   const [isHidden, setIsHidden] = useState(false)
   const [target, setTarget] = useState<CommentTarget | null>(null)
   const [isBusy, setIsBusy] = useState(false)
   const [moving, setMoving] = useState<{ id: string; page: Point } | null>(null)
   // Shown from the click until a read made after the write arrives; a refused write drops it.
   const [statusChange, setStatusChange] = useState<StatusChange | null>(null)
   const latestData = useRef(data)
   latestData.current = data
   const [overlayRoot, setOverlayRoot] = useState<HTMLElement | null>(null)
   const [toolSlot, setToolSlot] = useState<Element | null>(null)
   const latestPoints = useRef(new Map<string, Point>())
   const sentAnchorPoints = useRef(new Map<string, string>())
   const draftKey = useRef(0)
   const drafts = useRef(new Map<string, CommentDraft>())
   const pending =
      statusChange?.staleData === undefined || statusChange.staleData === data ? statusChange : null
   const threads = (data?.threads ?? []).map((thread) =>
      thread.id === pending?.id ? { ...thread, status: pending.status } : thread,
   )
   const canWrite = data?.canWrite ?? false
   const { isUnread, markRead, markUnread } = useReadComments(documentId, data)
   const [notice, setNotice] = useState('')
   const [deletingId, setDeletingId] = useState<string | null>(null)
   // Stable, because the dialog moves focus again whenever its close handler changes.
   const cancelDelete = useCallback(() => setDeletingId(null), [])
   // Not `error`, which the next successful read clears.
   const [isLinkMissing, setIsLinkMissing] = useState(false)
   // A copied link names its thread in the address; open it once the list arrives.
   const linkedId = useRef(new URLSearchParams(window.location.search).get('thread'))
   const base = `/api/documents/${encodeURIComponent(documentId)}/comments`
   const shapeIds = new Set<string>(shapes.map((shape) => shape.id))
   const missingThreadIds = new Set(
      threads
         .filter(({ anchor }) => anchor.type === 'object' && !shapeIds.has(anchor.objectId))
         .map((thread) => thread.id),
   )

   const startDraft = (anchor: NewCommentAnchor) => {
      setError('')
      setIsPlacing(false)
      setIsHidden(false)
      setTarget({ kind: 'draft', anchor, key: ++draftKey.current })
   }
   const handleToolToggle = () => {
      if (!canWrite) return
      editor.setCurrentTool('select')
      setTarget(null)
      setIsHidden(false)
      // Pressing the armed tool again puts it away together with the list.
      if (isPlacing) setIsPanelOpen(false)
      else if (window.matchMedia(ROOM_FOR_LIST).matches) setIsPanelOpen(true)
      setIsPlacing((value) => !value)
   }
   const toggleHidden = () => {
      setIsHidden((value) => !value)
      setIsPlacing(false)
      setTarget(null)
      // A pin hidden mid-drag never reports the drop, so put it back.
      setMoving(null)
   }
   const toggleHiddenRef = useRef(toggleHidden)
   toggleHiddenRef.current = toggleHidden
   const startDraftRef = useRef(startDraft)
   startDraftRef.current = startDraft
   const handleToolToggleRef = useRef(handleToolToggle)
   handleToolToggleRef.current = handleToolToggle

   useEffect(() => {
      setOverlayRoot(document.querySelector<HTMLElement>('.workspace-ui'))
      setToolSlot(document.querySelector('.comment-tool-slot'))
   }, [])
   useEffect(() => {
      const handleTool = () => handleToolToggleRef.current()
      window.addEventListener(COMMENT_TOOL_EVENT, handleTool)
      return () => window.removeEventListener(COMMENT_TOOL_EVENT, handleTool)
   }, [])
   const toolId = useValue('comment current tool', () => editor.getCurrentToolId(), [editor])
   useEffect(() => {
      if (toolId !== 'select') setIsPlacing(false)
   }, [toolId])
   useEffect(() => {
      if (!isPlacing) return
      // Picking "select" again changes no tool id, so watch the toolbar as well.
      const handleToolClick = (event: MouseEvent) => {
         if ((event.target as HTMLElement).closest('.tool-button')) setIsPlacing(false)
      }
      window.addEventListener('click', handleToolClick, true)
      return () => window.removeEventListener('click', handleToolClick, true)
   }, [isPlacing])
   useEffect(() => {
      const handleHideShortcut = (event: KeyboardEvent) => {
         const isTyping = (event.target as HTMLElement).closest(
            'input, textarea, select, [contenteditable="true"]',
         )
         if (event.key.toLowerCase() !== 'c' || !event.shiftKey || event.repeat || isTyping) return
         // An input method may be composing, and a modal dialog owns the keyboard.
         if (event.isComposing || document.querySelector('[aria-modal="true"]')) return
         if (event.metaKey || event.ctrlKey || event.altKey) return
         toggleHiddenRef.current()
      }
      window.addEventListener('keydown', handleHideShortcut)
      return () => window.removeEventListener('keydown', handleHideShortcut)
   }, [])
   // The workspace chrome forwards "C"; the share viewer has none, so it is handled here.
   useEffect(() => {
      if (toolSlot) return
      const handleShortcut = (event: KeyboardEvent) => {
         const isTyping = (event.target as HTMLElement).closest('input, textarea, select')
         if (event.key.toLowerCase() !== 'c' || event.shiftKey || isTyping) return
         if (event.metaKey || event.ctrlKey) return
         handleToolToggleRef.current()
      }
      window.addEventListener('keydown', handleShortcut)
      return () => window.removeEventListener('keydown', handleShortcut)
   }, [toolSlot])
   useEffect(() => {
      if (!isPlacing) return
      const handleKey = (event: KeyboardEvent) => {
         if (event.key === 'Escape') setIsPlacing(false)
         const target = event.target as HTMLElement
         // Keyboard placement: the selected object, else the centre of the view.
         if (
            event.key !== 'Enter' ||
            event.isComposing ||
            (target.closest('button, a, input, textarea, select') &&
               !target.closest('.comment-tool'))
         )
            return
         event.preventDefault()
         const selected = editor.getSelectedShapes()
         const bounds =
            selected.length === 1 ? editor.getShapePageBounds(selected[0].id) : undefined
         const page = bounds?.center ?? editor.getViewportPageBounds().center
         startDraftRef.current(anchorAt(editor, page, bounds ? selected[0] : undefined))
      }
      window.addEventListener('keydown', handleKey)
      return () => window.removeEventListener('keydown', handleKey)
   }, [editor, isPlacing])

   useEffect(() => {
      if (!data?.canWrite) return
      const updates: { threadId: string; exists: boolean; worldX: number; worldY: number }[] = []
      for (const thread of data.threads) {
         if (thread.anchor.type !== 'object') continue
         const { objectId } = thread.anchor
         const shape = shapes.find((item) => item.id === objectId)
         const point = shape
            ? editor.getShapePageTransform(shape).applyToPoint(thread.anchor.offset)
            : (latestPoints.current.get(thread.id) ?? thread.anchor.world)
         if (shape) latestPoints.current.set(thread.id, point)
         const fingerprint = `${shape ? 1 : 0}:${point.x.toFixed(2)}:${point.y.toFixed(2)}`
         if (sentAnchorPoints.current.get(thread.id) !== fingerprint)
            updates.push({
               threadId: thread.id,
               exists: Boolean(shape),
               worldX: point.x,
               worldY: point.y,
            })
      }
      if (!updates.length) return
      const timer = window.setTimeout(() => {
         void fetch(base, {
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
   }, [base, data, editor, shapes, shareToken])

   const send = async (
      url: string,
      method: 'POST' | 'PATCH' | 'DELETE',
      body: object,
      failure: string,
      onAccepted?: () => void,
   ) => {
      setIsBusy(true)
      setError('')
      try {
         const response = await fetch(url, {
            method,
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ ...body, shareToken: shareToken || null }),
         })
         if (!response.ok) {
            setError(
               response.status === 401 || response.status === 403
                  ? `登入狀態或分享資格已失效，${failure}。`
                  : `${failure}，請重試。`,
            )
            return null
         }
         const result = (await response.json()) as { id: string }
         onAccepted?.()
         await reload()
         return result
      } catch {
         setError(`${failure}，請確認連線後重試。`)
         return null
      } finally {
         setIsBusy(false)
      }
   }
   const submit = async (body: string, mentions: string[]) => {
      if (!target || isBusy || !canWrite) return false
      const url =
         target.kind === 'thread'
            ? `${base}/threads/${encodeURIComponent(target.id)}/replies`
            : base
      const payload =
         target.kind === 'thread' ? { body, mentions } : { body, mentions, anchor: target.anchor }
      const sentFrom = target
      const result = await send(url, 'POST', payload, '留言沒有送出')
      if (!result) return false
      const rest = drafts.current.get(draftId)
      drafts.current.delete(draftId)
      if (rest && rest.text.trim() !== body) drafts.current.set(result.id, rest)
      // The reader may have closed this popover or opened another one meanwhile.
      setTarget((current) =>
         current === sentFrom ? { kind: 'thread', id: result.id, key: sentFrom.key } : current,
      )
      return true
   }
   const toggleStatus = async (thread: CommentThread) => {
      if (isBusy) return
      const change: StatusChange = {
         id: thread.id,
         status: thread.status === 'open' ? 'resolved' : 'open',
      }
      setStatusChange(change)
      const result = await send(
         `${base}/threads/${encodeURIComponent(thread.id)}`,
         'PATCH',
         { status: change.status },
         '無法變更討論狀態',
         () => setStatusChange({ ...change, staleData: latestData.current }),
      )
      if (!result) setStatusChange(null)
   }
   const copyLink = async (thread: CommentThread) => {
      // The hash stays: on a Share Link it is what grants the reader access.
      const link = new URL(window.location.href)
      link.searchParams.set('thread', thread.id)
      try {
         await navigator.clipboard.writeText(link.href)
         setNotice('已複製連結')
      } catch {
         setNotice('無法複製連結，請允許使用剪貼簿後重試。')
      }
   }
   const deleteThread = async (id: string) => {
      // While another write runs the dialog stays, so the confirmation is not lost.
      if (isBusy) return
      setDeletingId(null)
      const result = await send(
         `${base}/threads/${encodeURIComponent(id)}`,
         'DELETE',
         {},
         '討論串沒有刪除',
      )
      if (!result) return
      drafts.current.delete(id)
      setTarget((current) => (current?.kind === 'thread' && current.id === id ? null : current))
   }
   const editMessage = async (threadId: string, messageId: string, body: string) => {
      if (isBusy) return false
      const url = `${base}/threads/${encodeURIComponent(threadId)}/messages/${encodeURIComponent(messageId)}`
      return Boolean(await send(url, 'PATCH', { body }, '留言沒有更新'))
   }
   // The pin and its popover are both drawn from `moving`, so they travel together.
   const dragThread = (thread: CommentThread, client: Point) => {
      if (!isBusy) setMoving({ id: thread.id, page: editor.screenToPage(client) })
   }
   const moveThread = async (thread: CommentThread, client: Point) => {
      // A request can start mid-drag; put the pin back instead of leaving it unsaved.
      if (isBusy) return setMoving(null)
      const page = editor.screenToPage(client)
      setMoving({ id: thread.id, page })
      // The old object's last position must not be replayed onto the new anchor.
      latestPoints.current.delete(thread.id)
      sentAnchorPoints.current.delete(thread.id)
      await send(
         `${base}/threads/${encodeURIComponent(thread.id)}/anchor`,
         'PATCH',
         { anchor: anchorUnderPoint(editor, page) },
         '留言位置沒有移動',
      )
      setMoving(null)
   }
   const showThread = (thread: CommentThread) => {
      setError('')
      setIsPlacing(false)
      setIsHidden(false)
      setTarget({ kind: 'thread', id: thread.id, key: ++draftKey.current })
      const { anchor } = thread
      if (anchor.type === 'object' && shapeIds.has(anchor.objectId)) {
         editor.select(anchor.objectId as TLShapeId)
      }
      // A pin reached by keyboard can be off screen.
      const page = anchorPagePoint(editor, anchor, latestPoints.current.get(thread.id))
      if (!editor.getViewportPageBounds().containsPoint(page)) centerOn(page)
   }
   const centerOn = (page: Point) => editor.centerOnPoint(page, { animation: { duration: 200 } })
   // A card's anchor can also sit under the list it was clicked in.
   const openThread = (thread: CommentThread) => {
      showThread(thread)
      const { anchor } = thread
      const page = anchorPagePoint(editor, anchor, latestPoints.current.get(thread.id))
      const isUnderPanel =
         overlayPoint(editor, page).x > editor.getViewportScreenBounds().w - POPOVER.panel
      if (isUnderPanel) centerOn(page)
   }

   // A pin opens only its thread. A second click closes it.
   const handlePinOpen = (thread: CommentThread) => {
      if (openedThread?.id === thread.id) setTarget(null)
      else showThread(thread)
   }
   const draftId = target?.kind === 'thread' ? target.id : 'new'
   const handleDraftChange = useCallback(
      (draft: CommentDraft) => {
         drafts.current.set(draftId, draft)
      },
      [draftId],
   )
   // With the tool there to open the list, the bar needs no button of its own. Hidden while the
   // first read is under way, and back if it fails, since the tool then never appears.
   const isToolOpeningList = toolSlot !== null && (canWrite || (!data && !error))
   const viewport = editor.getViewportScreenBounds()
   const pagePoint = (thread: CommentThread) =>
      moving?.id === thread.id
         ? moving.page
         : anchorPagePoint(editor, thread.anchor, latestPoints.current.get(thread.id))
   const openedThread =
      target?.kind === 'thread' ? (threads.find((thread) => thread.id === target.id) ?? null) : null
   // Opening a thread reads it, and so does a reply arriving while it is open. Keyed on those
   // two, so a thread marked unread from its own menu stays unread.
   const readingKey = openedThread
      ? `${target?.key}:${openedThread.id}:${openedThread.messages.length}`
      : null
   const reading = useRef(openedThread)
   reading.current = openedThread
   // Remembered across a reconnect, which empties the list and fills it again.
   const lastReadKey = useRef<string | null>(null)
   useEffect(() => {
      setNotice('')
      if (!readingKey || !reading.current || readingKey === lastReadKey.current) return
      lastReadKey.current = readingKey
      markRead([reading.current])
   }, [readingKey, markRead])
   const showThreadRef = useRef(showThread)
   showThreadRef.current = showThread
   useEffect(() => {
      const id = linkedId.current
      if (!id || !data) return
      linkedId.current = null
      const url = new URL(window.location.href)
      url.searchParams.delete('thread')
      window.history.replaceState(window.history.state, '', url)
      const thread = data.threads.find((item) => item.id === id)
      if (thread) showThreadRef.current(thread)
      else setIsLinkMissing(true)
   }, [data])
   useEffect(() => {
      if (!isLinkMissing) return
      const timer = window.setTimeout(() => setIsLinkMissing(false), 8000)
      return () => window.clearTimeout(timer)
   }, [isLinkMissing])
   const openedPage =
      target?.kind === 'draft'
         ? anchorPagePoint(editor, target.anchor)
         : openedThread && pagePoint(openedThread)
   // The person who started a thread and the document owner may delete it.
   const canDelete = (thread: CommentThread) =>
      canWrite && (data?.role === 'owner' || thread.messages[0]?.authorId === data?.userId)
   const popoverPosition = (page: Point) => {
      const point = overlayPoint(editor, page)
      const width = viewport.w - (isPanelOpen ? POPOVER.panel : 0)
      const right = point.x + POPOVER.gap
      const left = right + POPOVER.width <= width ? right : point.x - POPOVER.gap - POPOVER.width
      return {
         left: Math.max(8, Math.min(left, width - POPOVER.width - 8)),
         top: Math.max(POPOVER.top, Math.min(point.y - 30, viewport.h - POPOVER.height)),
      }
   }
   const tool = (
      <button
         type='button'
         className={`comment-tool ${isPlacing ? 'selected' : ''}`}
         aria-label='新增留言 C'
         aria-pressed={isPlacing}
         title='新增留言 (C)'
         onClick={handleToolToggle}
      >
         <MessageCircle size={23} strokeWidth={1.65} />
      </button>
   )

   return (
      <>
         <button
            type='button'
            // A phone keeps it, because there the tool leaves the list closed.
            className={`icon-button ${isPanelOpen ? 'is-active' : ''} ${
               isToolOpeningList ? 'is-narrow-only' : ''
            }`}
            aria-label='留言討論'
            aria-pressed={isPanelOpen}
            onClick={() => setIsPanelOpen((value) => !value)}
         >
            <MessageCircle size={19} strokeWidth={1.75} />
         </button>
         {canWrite && toolSlot && createPortal(tool, toolSlot)}
         {overlayRoot &&
            createPortal(
               <>
                  {canWrite && !toolSlot && (
                     <div className='comment-tool-floating floating-surface'>{tool}</div>
                  )}
                  {isPlacing && (
                     <button
                        type='button'
                        className='comment-placement'
                        aria-label='點一下畫布放置留言'
                        tabIndex={-1}
                        onClick={(event) =>
                           startDraft(
                              anchorUnderPoint(
                                 editor,
                                 editor.screenToPage({ x: event.clientX, y: event.clientY }),
                              ),
                           )
                        }
                        // Panning and zooming keep working while the tool is armed.
                        onWheel={(event) =>
                           editor
                              .getContainer()
                              .querySelector('.tl-canvas')
                              ?.dispatchEvent(new WheelEvent('wheel', event.nativeEvent))
                        }
                     />
                  )}
                  <section className='canvas-comment-pins' aria-label='畫布留言錨點'>
                     {(isHidden ? [] : threads).map((thread, index) => (
                        <CommentPin
                           key={thread.id}
                           thread={thread}
                           number={threads.length - index}
                           position={overlayPoint(editor, pagePoint(thread))}
                           isSelected={openedThread?.id === thread.id}
                           isUnread={isUnread(thread)}
                           onOpen={() => handlePinOpen(thread)}
                           onDrag={(client) => dragThread(thread, client)}
                           onDrop={(client) => void moveThread(thread, client)}
                           onDragCancel={() => setMoving(null)}
                        />
                     ))}
                     {target?.kind === 'draft' && openedPage && (
                        <span
                           className='comment-pin draft'
                           style={{
                              left: overlayPoint(editor, openedPage).x,
                              top: overlayPoint(editor, openedPage).y,
                           }}
                        />
                     )}
                  </section>
                  {target && openedPage && (
                     <CommentPopover
                        key={target.key}
                        thread={openedThread}
                        position={popoverPosition(openedPage)}
                        isBusy={isBusy}
                        error={error}
                        isUnread={openedThread ? isUnread(openedThread) : false}
                        notice={notice}
                        onToggleRead={(thread) =>
                           isUnread(thread) ? markRead([thread]) : markUnread(thread)
                        }
                        onCopyLink={(thread) => void copyLink(thread)}
                        onDelete={
                           openedThread && canDelete(openedThread)
                              ? () => setDeletingId(openedThread.id)
                              : undefined
                        }
                        editorId={canWrite ? (data?.userId ?? null) : null}
                        onEditMessage={(message, body) =>
                           openedThread
                              ? editMessage(openedThread.id, message.id, body)
                              : Promise.resolve(false)
                        }
                        onToggleStatus={(thread) => void toggleStatus(thread)}
                        onClose={() => setTarget(null)}
                     >
                        {canWrite ? (
                           <CommentComposer
                              userName={userName}
                              savedDraft={drafts.current.get(draftId)}
                              onDraftChange={handleDraftChange}
                              participants={data?.participants ?? []}
                              placeholder={openedThread ? '回覆…' : '新增留言…'}
                              isBusy={isBusy}
                              onSubmit={submit}
                           />
                        ) : (
                           <div className='comment-readonly-note'>登入後可回覆。</div>
                        )}
                     </CommentPopover>
                  )}
                  {deletingId && (
                     <ConfirmModal
                        title='刪除討論串'
                        message='整串留言與回覆會永久刪除，無法復原。'
                        confirmLabel='刪除'
                        onConfirm={() => void deleteThread(deletingId)}
                        onCancel={cancelDelete}
                     />
                  )}
                  {isLinkMissing && (
                     <div className='comment-toast floating-surface' role='alert'>
                        找不到連結指向的討論串，它可能已被刪除。
                     </div>
                  )}
                  {error && !isPanelOpen && !openedPage && (
                     <div className='comment-toast floating-surface' role='alert'>
                        {error}
                     </div>
                  )}
                  {isPanelOpen && (
                     <CommentPanel
                        threads={threads}
                        activeThreadId={openedThread?.id ?? null}
                        missingThreadIds={missingThreadIds}
                        isBusy={isBusy}
                        realtime={realtime}
                        error={error}
                        canWrite={canWrite}
                        isHidden={isHidden}
                        isUnread={isUnread}
                        onToggleHidden={toggleHidden}
                        onMarkAllRead={() => markRead(threads)}
                        onReconnect={reconnect}
                        onOpen={openThread}
                        onToggleStatus={(thread) => void toggleStatus(thread)}
                        onClose={() => setIsPanelOpen(false)}
                     />
                  )}
               </>,
               overlayRoot,
            )}
      </>
   )
}
