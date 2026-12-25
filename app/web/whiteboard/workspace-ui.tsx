'use client'

import {
   ArrowUpRight,
   Check,
   CheckCheck,
   ChevronDown,
   ChevronLeft,
   ChevronRight,
   CircleHelp,
   Clock3,
   CloudOff,
   Command,
   Eraser,
   Eye,
   FileText,
   GitBranch,
   Hand,
   Highlighter,
   History,
   LayoutGrid,
   Link2,
   LockKeyhole,
   type LucideIcon,
   Maximize,
   MessageCircle,
   Minus,
   MousePointer2,
   MoveUpRight,
   Plus,
   Redo2,
   Search,
   Send,
   ShieldCheck,
   SlidersHorizontal,
   Sparkles,
   Square,
   StickyNote,
   Type,
   Undo2,
   Users,
   X,
} from 'lucide-react'
import Link from 'next/link'
import {
   type Dispatch,
   type ReactNode,
   type SetStateAction,
   useCallback,
   useEffect,
   useRef,
   useState,
} from 'react'
import {
   createShapeId,
   DefaultColorStyle,
   DefaultSizeStyle,
   getSnapshot,
   type TLShapeId,
   Tldraw,
   track,
   useEditor,
} from 'tldraw'
import { assignCollaboratorAvatars } from '@/lib/collaborator-avatars'
import { COMMENT_TOOL_EVENT } from '@/lib/comment-tool'
import {
   type ArchitectureNode,
   architectureShapeUtils,
   NODE_KINDS,
   type NodeKind,
} from './architecture-shape'
import { INITIAL_SERVICE_ID } from './seed'
import { ConfirmModal, ModalFrame } from './workspace-surfaces'

type Message = {
   id: string
   body: string
   author: string
   time: string
}
type Thread = {
   id: string
   shapeId?: TLShapeId
   x: number
   y: number
   resolved: boolean
   messages: Message[]
}
type Milestone = {
   id: string
   name: string
   date: string
   kind?: 'automatic' | 'milestone' | 'pre-restore'
   document: ReturnType<typeof getSnapshot>['document']
   source?: 'cloud' | 'local'
   createdBy?: string
   generation?: number
   revision?: number
}
type Panel = 'comments' | 'versions' | null
type Modal = 'share' | 'help' | null
const defaultThreads: Thread[] = [
   {
      id: 'example-thread',
      shapeId: INITIAL_SERVICE_ID,
      x: 950,
      y: 195,
      resolved: false,
      messages: [
         {
            id: 'example-message',
            body: '同步服務與產品資料各有自己的權威來源，讓畫布保持單一同步引擎。\n\n試著在下方留言，一起完善這份架構。',
            author: '範例導覽',
            time: '示範留言',
         },
      ],
   },
]
const useLocalData = <T,>(key: string, initial: T) => {
   const [value, setValue] = useState<T>(() => {
      try {
         const stored = window.localStorage.getItem(key)
         return stored === null ? initial : JSON.parse(stored)
      } catch {
         return initial
      }
   })
   const [isFailed, setIsFailed] = useState(false)
   useEffect(() => {
      try {
         window.localStorage.setItem(key, JSON.stringify(value))
      } catch {
         queueMicrotask(() => setIsFailed(true))
      }
   }, [key, value])
   return [value, setValue, isFailed] as const
}
type IconButtonProps = {
   icon: LucideIcon
   label: string
   active?: boolean
   onClick?: () => void
   className?: string
   disabled?: boolean
   size?: number
}

const IconButton = ({
   icon: Icon,
   label,
   active,
   onClick,
   className = '',
   disabled = false,
   size = 19,
}: IconButtonProps) => {
   return (
      <button
         type='button'
         className={`icon-button ${active ? 'is-active' : ''} ${className}`}
         title={label}
         aria-label={label}
         aria-pressed={active}
         onClick={onClick}
         disabled={disabled}
      >
         <Icon size={size} strokeWidth={1.75} />
      </button>
   )
}

type LocalWorkspace = {
   title: string
   setTitle: Dispatch<SetStateAction<string>>
   threads: Thread[]
   setThreads: Dispatch<SetStateAction<Thread[]>>
   milestones: Milestone[]
   setMilestones: Dispatch<SetStateAction<Milestone[]>>
   starred: boolean
   setStarred: Dispatch<SetStateAction<boolean>>
   failed: boolean
}
export type SyncedWorkspaceProps = {
   isSharing: boolean
   userName: string
   heading: ReactNode
   onShare: () => void
   status: ReactNode
   collaborators: {
      id: string
      name: string
      color: string
   }[]
   tools: ReactNode
   comments?: ReactNode
   milestones?: Milestone[]
   createMilestone?: (name: string) => Promise<void>
   getMilestone?: (id: string) => Promise<Milestone['document']>
   restoreVersion?: (id: string) => Promise<void>
   automaticSnapshotStatus?: {
      status: 'saved' | 'pending' | 'retrying'
      nextAttemptAt: number | null
   }
   canRestore?: boolean
   restorePending?: boolean
   milestonePending?: boolean
   milestoneCanCreate?: boolean
   milestoneError?: string
}

type WorkspaceUnavailableProps = {
   heading: ReactNode
   onShare: () => void
   userName: string
   children: ReactNode
}

export const WorkspaceUnavailable = ({
   heading,
   onShare,
   userName,
   children,
}: WorkspaceUnavailableProps) => {
   const [isMenu, setIsMenu] = useState(false)
   return (
      <section className='whiteboard-app document-workspace'>
         <div className='workspace-ui'>
            <header className='document-bar floating-surface'>
               <button
                  type='button'
                  className='brand'
                  aria-label='文件選單'
                  aria-expanded={isMenu}
                  onClick={() => setIsMenu(!isMenu)}
               >
                  <span className='brand-mark'>a</span>
                  <span className='brand-word'>
                     archly<span>✳</span>
                  </span>
                  <ChevronDown size={13} />
               </button>
               <span className='divider' />
               {heading}
            </header>
            {isMenu && (
               <nav className='file-menu floating-surface'>
                  <Link href='/documents'>← 我的文件</Link>
                  <form action='/auth/logout' method='post' className='account-actions'>
                     <span>{userName}</span>
                     <button type='submit'>登出</button>
                  </form>
               </nav>
            )}
            <div className='collaboration-bar floating-surface'>
               <span className='local-status'>
                  <CloudOff size={14} />
                  同步服務尚未連線
               </span>
               <button type='button' className='primary-button share-button' onClick={onShare}>
                  <Users size={16} />
                  分享
               </button>
            </div>
         </div>
         <div className='board-loading'>{children}</div>
      </section>
   )
}
const WorkspaceChromeContent = ({
   local,
   remote,
}: {
   local?: LocalWorkspace
   remote?: SyncedWorkspaceProps
}) => {
   const editor = useEditor()
   const title = local?.title ?? ''
   const threads = local?.threads ?? []
   const milestones = local?.milestones ?? remote?.milestones ?? []
   const setTitle = local?.setTitle
   const setThreads = local?.setThreads
   const setMilestones = local?.setMilestones
   const starred = local?.starred ?? false
   const setStarred = local?.setStarred
   const [isObjects, setIsObjects] = useState(false)
   const [isLibrary, setIsLibrary] = useState(() => window.innerWidth > 780)
   const searchRef = useRef<HTMLInputElement>(null)
   const [panel, setPanel] = useState<Panel>(null)
   const [modal, setModal] = useState<Modal>(null)
   const [search, setSearch] = useState('')
   const [filter, setFilter] = useState('open')
   const [draft, setDraft] = useState('')
   const [activeThread, setActiveThread] = useState<string | null>(null)
   const [milestoneName, setMilestoneName] = useState('')
   const [preview, setPreview] = useState<Milestone | null>(null)
   const [loadingMilestone, setLoadingMilestone] = useState('')
   const [milestoneLoadError, setMilestoneLoadError] = useState('')
   const [restoringVersionId, setRestoringVersionId] = useState('')
   const [restoreTarget, setRestoreTarget] = useState<Milestone | null>(null)
   const [notice, setNotice] = useState('')
   const [isFileMenu, setIsFileMenu] = useState(false)
   useEffect(() => {
      if (!remote?.isSharing && !modal && !preview && !restoreTarget) return
      const menuId = 'archly-workspace-dialog'
      editor.menus.addOpenMenu(menuId)
      return () => {
         editor.menus.deleteOpenMenu(menuId)
      }
   }, [editor, remote?.isSharing, modal, preview, restoreTarget])
   const currentTool = editor.getCurrentToolId()
   const selected = editor.getSelectedShapes()
   const selectedNode =
      selected.length === 1 && selected[0].type === 'architecture-node' ? selected[0] : null
   const openThreads = threads.filter((thread) => !thread.resolved)
   const handleCloseModal = useCallback(() => setModal(null), [])
   const handleClosePreview = useCallback(() => setPreview(null), [])
   const visibleThreads = threads.filter(
      (thread) => filter === 'all' || (filter === 'resolved' ? thread.resolved : !thread.resolved),
   )
   useEffect(() => {
      if (!notice) return
      const timeout = window.setTimeout(() => setNotice(''), 4000)
      return () => window.clearTimeout(timeout)
   }, [notice])
   useEffect(() => {
      if (!setThreads) return
      return editor.sideEffects.registerBeforeDeleteHandler('shape', (shape) => {
         const bounds = editor.getShapePageBounds(shape.id)
         if (bounds)
            setThreads?.((current) =>
               current.map((thread) =>
                  thread.shapeId === shape.id
                     ? { ...thread, x: bounds.maxX - 14, y: bounds.y + 14 }
                     : thread,
               ),
            )
      })
   }, [editor, setThreads])
   useEffect(
      () =>
         editor.sideEffects.registerBeforeDeleteHandler('shape', (shape, source) => {
            if (
               source === 'user' &&
               editor.getCurrentToolId() === 'eraser' &&
               editor.getErasingShapeIds().includes(shape.id) &&
               shape.type !== 'draw'
            ) {
               return false
            }
         }),
      [editor],
   )
   useEffect(() => {
      const setErasingShapes = editor.setErasingShapes
      editor.setErasingShapes = (shapes) => {
         if (editor.getCurrentToolId() !== 'eraser') {
            return setErasingShapes.call(editor, shapes)
         }
         const drawShapeIds = shapes.flatMap((shapeOrId) => {
            const shape = typeof shapeOrId === 'string' ? editor.getShape(shapeOrId) : shapeOrId
            return shape?.type === 'draw' ? [shape.id] : []
         })
         return setErasingShapes.call(editor, drawShapeIds)
      }
      return () => {
         editor.setErasingShapes = setErasingShapes
      }
   }, [editor])
   useEffect(() => {
      const onKey = (event: KeyboardEvent) => {
         if (event.isComposing) return
         const target = event.target as HTMLElement | null
         if (
            modal ||
            preview ||
            restoreTarget ||
            editor.getEditingShapeId() ||
            target?.isContentEditable ||
            target?.closest('input, textarea, select, [role="dialog"]')
         )
            return
         const modifier = event.metaKey || event.ctrlKey
         if (modifier && event.key.toLowerCase() === 'k') {
            event.preventDefault()
            setIsLibrary(true)
            window.requestAnimationFrame(() => searchRef.current?.focus())
            return
         }
         if (modifier && event.key.toLowerCase() === 'z') {
            event.preventDefault()
            if (remote) return
            if (event.shiftKey) editor.redo()
            else editor.undo()
            return
         }
         if (modifier) return
         const tools: Record<string, string> = {
            v: 'select',
            h: 'hand',
            p: 'draw',
            e: 'eraser',
            a: 'arrow',
            t: 'text',
            n: 'note',
            r: 'geo',
         }
         if (remote && event.key.toLowerCase() === 'r') return
         if (tools[event.key.toLowerCase()]) {
            event.preventDefault()
            editor.setCurrentTool(tools[event.key.toLowerCase()])
         }
         if (event.key === 'Delete' || event.key === 'Backspace') {
            event.preventDefault()
            editor.deleteShapes(editor.getSelectedShapeIds())
         }
         if (event.key.toLowerCase() === 'c' && !event.shiftKey) {
            if (remote) {
               window.dispatchEvent(new Event(COMMENT_TOOL_EVENT))
               return
            }
            setPanel('comments')
            setActiveThread(null)
         }
         if (event.key === 'Escape') {
            editor.setCurrentTool('select')
            editor.selectNone()
            setIsFileMenu(false)
         }
      }
      window.addEventListener('keydown', onKey)
      return () => window.removeEventListener('keydown', onKey)
   }, [editor, modal, preview, restoreTarget, remote])
   const addNode = (kind: NodeKind) => {
      const definition = NODE_KINDS[kind]
      const center = editor.getViewportPageBounds().center
      const id = createShapeId()
      editor.markHistoryStoppingPoint('add architecture node')
      editor.createShape<ArchitectureNode>({
         id,
         type: 'architecture-node',
         x: center.x - 108,
         y: center.y - 49,
         props: { title: definition.label, subtitle: definition.description, kind },
      })
      editor.setCurrentTool('select')
      editor.select(id)
      setNotice(`已新增${definition.label}，雙擊即可命名`)
   }
   const postComment = () => {
      if (!local) return
      if (!draft.trim()) return
      const message: Message = {
         id: crypto.randomUUID(),
         body: draft.trim(),
         author: '你',
         time: new Date().toISOString(),
      }
      if (activeThread && threads.some((thread) => thread.id === activeThread)) {
         setThreads?.((current) =>
            current.map((thread) =>
               thread.id === activeThread
                  ? { ...thread, messages: [...thread.messages, message] }
                  : thread,
            ),
         )
      } else {
         const bounds = selected.length === 1 ? editor.getShapePageBounds(selected[0].id) : null
         const center = editor.getViewportPageBounds().center
         const thread: Thread = {
            id: crypto.randomUUID(),
            shapeId: bounds ? selected[0].id : undefined,
            x: bounds ? bounds.maxX - 14 : center.x,
            y: bounds ? bounds.y + 14 : center.y,
            resolved: false,
            messages: [message],
         }
         setThreads?.((current) => [...current, thread])
         setActiveThread(thread.id)
      }
      setDraft('')
      setNotice('已新增本機留言，尚未同步至雲端')
   }
   const saveMilestone = async () => {
      if (!milestoneName.trim()) return
      if (remote?.createMilestone) {
         try {
            await remote.createMilestone(milestoneName.trim())
            setMilestoneName('')
            setNotice('已保存里程碑版本，可隔離預覽')
         } catch {}
         return
      }
      if (!local) return
      const { document } = getSnapshot(editor.store)
      const version: Milestone = {
         id: crypto.randomUUID(),
         name: milestoneName.trim(),
         date: new Date().toISOString(),
         document,
      }
      setMilestones?.((current) => [version, ...current])
      setMilestoneName('')
      setNotice('已建立本機里程碑，可唯讀預覽')
   }
   const restoreMilestone = async (milestone: Milestone) => {
      if (!remote?.restoreVersion || !remote.canRestore) return
      setRestoringVersionId(milestone.id)
      setMilestoneLoadError('')
      try {
         await remote.restoreVersion(milestone.id)
         setPreview(null)
         setNotice('已還原版本並載入新畫布')
      } catch (error) {
         setMilestoneLoadError(error instanceof Error ? error.message : '還原失敗，請重試。')
      } finally {
         setRestoringVersionId('')
      }
   }
   const handleFitCanvas = () => {
      const bounds = editor.getCurrentPageBounds()
      if (bounds) editor.zoomToBounds(bounds, { animation: { duration: 250 }, inset: 100 })
   }
   const toolbar: {
      tool: string
      label: string
      shortcut: string
      icon: LucideIcon
   }[] = [
      { tool: 'select', label: '選取', shortcut: 'V', icon: MousePointer2 },
      { tool: 'hand', label: '平移', shortcut: 'H', icon: Hand },
      { tool: 'draw', label: '標記筆', shortcut: 'P', icon: Highlighter },
      { tool: 'eraser', label: '標記筆橡皮擦', shortcut: 'E', icon: Eraser },
      { tool: 'note', label: '便利貼', shortcut: 'N', icon: StickyNote },
      { tool: 'geo', label: '形狀', shortcut: 'R', icon: Square },
      { tool: 'arrow', label: '方向連線', shortcut: 'A', icon: MoveUpRight },
      { tool: 'text', label: '文字', shortcut: 'T', icon: Type },
   ]
   const visibleToolbar = toolbar.filter(
      ({ tool }) =>
         !remote || ['select', 'hand', 'draw', 'eraser', 'note', 'arrow', 'text'].includes(tool),
   )
   return (
      <div className='workspace-ui' onPointerDown={(event) => event.stopPropagation()}>
         <header className='document-bar floating-surface'>
            <button
               type='button'
               className='brand'
               aria-label='文件選單'
               aria-expanded={isFileMenu}
               onClick={() => setIsFileMenu(!isFileMenu)}
            >
               <span className='brand-mark'>a</span>
               <span className='brand-word'>
                  archly<span>✳</span>
               </span>
               <ChevronDown size={13} />
            </button>
            <span className='divider' />
            {remote ? (
               remote.heading
            ) : (
               <div className='document-heading'>
                  <input
                     aria-label='文件名稱'
                     value={title}
                     onChange={(event) => setTitle?.(event.target.value)}
                  />
                  <span>
                     <LockKeyhole size={10} /> 本機文件 <span className='heading-dot'>·</span>{' '}
                     僅儲存於此裝置
                  </span>
               </div>
            )}
            {!remote && (
               <IconButton
                  icon={Sparkles}
                  label={starred ? '取消收藏' : '收藏文件'}
                  active={starred}
                  onClick={() => setStarred?.(!starred)}
                  className='favorite-button'
               />
            )}
         </header>

         {isFileMenu && (
            <div className='file-menu floating-surface'>
               <span className='eyebrow'>你的工作空間</span>
               {remote && (
                  <Link href='/documents'>
                     <FileText size={16} />
                     我的文件
                  </Link>
               )}
               <button
                  type='button'
                  onClick={() => {
                     setIsLibrary(!isLibrary)
                     setIsFileMenu(false)
                  }}
               >
                  <LayoutGrid size={16} />
                  {isLibrary ? '隱藏' : '顯示'}元件庫
               </button>
               <button
                  type='button'
                  onClick={() => {
                     setPanel('versions')
                     setIsFileMenu(false)
                  }}
               >
                  <History size={16} />
                  版本歷史
               </button>
               <button
                  type='button'
                  onClick={() => {
                     handleFitCanvas()
                     setIsFileMenu(false)
                  }}
               >
                  <Maximize size={16} />
                  縮放至全部內容
               </button>
               <button
                  type='button'
                  onClick={() => {
                     setModal('help')
                     setIsFileMenu(false)
                  }}
               >
                  <CircleHelp size={16} />
                  操作指南與開發狀態
               </button>
            </div>
         )}

         <div className='collaboration-bar floating-surface'>
            {remote ? (
               <div className='workspace-sync-status'>{remote.status}</div>
            ) : (
               <span className='local-status' title='本機介面預覽，Cloudflare 與 Supabase 尚未串接'>
                  <CloudOff size={14} />
                  本機模式
               </span>
            )}
            {remote && (
               <ul className='workspace-collaborators' aria-label='協作者'>
                  {assignCollaboratorAvatars(remote.collaborators).map((peer) => (
                     <li key={peer.id} title={peer.name} style={{ background: peer.color }}>
                        <span aria-hidden='true'>{peer.initial}</span>
                        <span className='collaborator-name'>{peer.name}</span>
                     </li>
                  ))}
               </ul>
            )}
            <span className='divider' />
            {!remote && (
               <button
                  type='button'
                  className='avatar'
                  aria-label='目前使用者與協作狀態'
                  onClick={() => setModal('share')}
               >
                  你
               </button>
            )}
            {/* {remote && (
               <IconButton
                  icon={SlidersHorizontal}
                  label='物件與連線'
                  active={isObjects}
                  onClick={() => {
                     setIsObjects(!isObjects)
                     setPanel(null)
                  }}
               />
            )} */}
            {remote?.comments ?? (
               <IconButton
                  icon={MessageCircle}
                  label='留言討論'
                  active={panel === 'comments'}
                  onClick={() => {
                     setIsObjects(false)
                     setPanel(panel === 'comments' ? null : 'comments')
                  }}
               />
            )}
            <IconButton
               icon={History}
               label='版本歷史'
               active={panel === 'versions'}
               onClick={() => {
                  setIsObjects(false)
                  setPanel(panel === 'versions' ? null : 'versions')
               }}
            />
            <button
               type='button'
               className='primary-button share-button'
               onClick={() => (remote ? remote.onShare() : setModal('share'))}
            >
               <Users size={16} />
               分享
            </button>
         </div>

         <button
            type='button'
            className={`library-toggle floating-surface ${isLibrary ? 'hidden-toggle' : ''}`}
            aria-label='開啟元件庫'
            onClick={() => setIsLibrary(true)}
         >
            <LayoutGrid size={19} />
         </button>
         {isLibrary && (
            <aside className='component-library floating-surface' aria-label='架構元件庫'>
               <header className='library-header'>
                  <div>
                     <span className='eyebrow'>BUILD YOUR IDEAS</span>
                     <h2>架構元件</h2>
                  </div>
                  <IconButton
                     icon={ChevronLeft}
                     label='收合元件庫'
                     onClick={() => setIsLibrary(false)}
                  />
               </header>
               <label className='search-field'>
                  <Search size={15} />
                  <input
                     ref={searchRef}
                     aria-label='搜尋元件'
                     placeholder='搜尋元件…'
                     value={search}
                     onChange={(event) => setSearch(event.target.value)}
                  />
                  <kbd>⌘ K</kbd>
               </label>
               <div className='library-tabs'>
                  <button type='button' className='selected'>
                     基礎元件
                  </button>
                  <span>點選加入畫布</span>
               </div>
               <div className='component-list'>
                  {Object.entries(NODE_KINDS)
                     .filter(([key, value]) =>
                        `${key} ${value.label} ${value.description}`
                           .toLowerCase()
                           .includes(search.toLowerCase()),
                     )
                     .map(([kind, value]) => (
                        <button
                           type='button'
                           key={kind}
                           className='component-item'
                           onClick={() => addNode(kind as NodeKind)}
                        >
                           <span className={`component-icon node-${value.color}`}>
                              <value.icon size={20} strokeWidth={1.7} />
                           </span>
                           <span>
                              <strong>{value.label}</strong>
                              <small>{value.description}</small>
                           </span>
                           <Plus size={15} className='component-add' />
                        </button>
                     ))}
                  {Object.entries(NODE_KINDS).every(
                     ([key, value]) =>
                        !`${key} ${value.label} ${value.description}`
                           .toLowerCase()
                           .includes(search.toLowerCase()),
                  ) && <p className='empty-search'>找不到符合的元件</p>}
               </div>
               <div className='library-section'>
                  <span className='eyebrow'>讓想法更清楚</span>
                  <button type='button' onClick={() => editor.setCurrentTool('note')}>
                     <StickyNote size={17} />
                     <span>便利貼</span>
                     <kbd>N</kbd>
                  </button>
                  <button type='button' onClick={() => editor.setCurrentTool('text')}>
                     <Type size={17} />
                     <span>文字說明</span>
                     <kbd>T</kbd>
                  </button>
                  <button
                     type='button'
                     onClick={() => {
                        if (remote) {
                           window.dispatchEvent(new Event(COMMENT_TOOL_EVENT))
                           return
                        }
                        setPanel('comments')
                        setActiveThread(null)
                     }}
                  >
                     <MessageCircle size={17} />
                     <span>錨定留言</span>
                     <kbd>C</kbd>
                  </button>
               </div>
               <div className='library-tip'>
                  <span className='tip-symbol'>✦</span>
                  <div>
                     <strong>留一點空間給好想法</strong>
                     <p>從一個節點開始，用連線讓想法彼此連結。</p>
                  </div>
               </div>
               <footer className='library-footer'>
                  <GitBranch size={13} />
                  一張畫布，梳理所有可能。
               </footer>
            </aside>
         )}

         <section className='canvas-comment-pins' aria-label='畫布留言錨點'>
            {openThreads.map((thread, index) => {
               const bounds = thread.shapeId ? editor.getShapePageBounds(thread.shapeId) : null
               const point = editor.pageToScreen(
                  bounds ? { x: bounds.maxX - 14, y: bounds.y + 14 } : { x: thread.x, y: thread.y },
               )
               const viewport = editor.getViewportScreenBounds()
               return (
                  <button
                     type='button'
                     key={thread.id}
                     className={`comment-pin ${activeThread === thread.id ? 'selected' : ''}`}
                     style={{ left: point.x - viewport.x, top: point.y - viewport.y }}
                     aria-label={`開啟討論串 ${index + 1}`}
                     onClick={() => {
                        setPanel('comments')
                        setActiveThread(thread.id)
                     }}
                  >
                     {index + 1}
                  </button>
               )
            })}
         </section>

         {selectedNode && (
            <div className='selection-inspector floating-surface'>
               <SlidersHorizontal size={15} />
               <label>
                  節點名稱
                  <input
                     aria-label={remote ? '架構節點名稱' : '編輯選取節點名稱'}
                     value={selectedNode.props.title}
                     onChange={(event) =>
                        editor.updateShape<ArchitectureNode>({
                           id: selectedNode.id,
                           type: selectedNode.type,
                           props: { title: event.target.value },
                        })
                     }
                  />
               </label>
            </div>
         )}

         {remote && isObjects && (
            <aside
               className='side-panel floating-surface workspace-object-panel'
               aria-label='物件與連線設定'
            >
               <header className='panel-header'>
                  <h2>
                     <SlidersHorizontal size={18} />
                     物件與連線
                  </h2>
                  <IconButton icon={X} label='關閉物件設定' onClick={() => setIsObjects(false)} />
               </header>
               <div className='workspace-panel-body'>{remote.tools}</div>
            </aside>
         )}
         {panel && (!remote || panel === 'versions') && (
            <aside
               className='side-panel floating-surface'
               aria-label={panel === 'comments' ? '留言面板' : '版本面板'}
            >
               <header className='panel-header'>
                  <h2>
                     {panel === 'comments' ? (
                        <>
                           <MessageCircle size={18} />
                           留言討論 <span className='count-badge'>{openThreads.length}</span>
                        </>
                     ) : (
                        <>
                           <History size={18} />
                           版本歷史
                        </>
                     )}
                  </h2>
                  <IconButton icon={X} label='關閉側欄' onClick={() => setPanel(null)} />
               </header>
               {remote ? (
                  panel === 'comments' ? (
                     <div className='pending-feature'>
                        <Clock3 size={18} />
                        <p>留言協作尚未交付，將於 S4 提供。目前不會建立本機留言。</p>
                     </div>
                  ) : (
                     <>
                        <div className='version-intro'>
                           <span className='version-intro-icon'>
                              <GitBranch size={23} />
                           </span>
                           <h3>為好想法，留個里程碑。</h3>
                           <p>保存伺服器已確認的畫布，並在隔離畫布中唯讀預覽。</p>
                        </div>
                        <form
                           className='milestone-form'
                           onSubmit={(event) => {
                              event.preventDefault()
                              void saveMilestone()
                           }}
                        >
                           <label htmlFor='milestone-name'>里程碑名稱</label>
                           <input
                              id='milestone-name'
                              placeholder='例如：第一版架構提案'
                              maxLength={120}
                              value={milestoneName}
                              onChange={(event) => setMilestoneName(event.target.value)}
                           />
                           <button
                              type='submit'
                              className='primary-button'
                              disabled={
                                 !milestoneName.trim() ||
                                 !remote.createMilestone ||
                                 remote.milestonePending ||
                                 !remote.milestoneCanCreate
                              }
                           >
                              <Plus size={15} />
                              建立里程碑
                           </button>
                        </form>
                        <p className='muted' role='status'>
                           {remote.milestoneCanCreate
                              ? '目前畫布已確認保存，可建立版本。'
                              : '待同步修改不會納入版本；請先等保存狀態顯示已確認持久化。'}
                        </p>
                        {remote.milestoneError && <p role='alert'>{remote.milestoneError}</p>}
                        {remote.automaticSnapshotStatus?.status === 'retrying' && (
                           <p className='version-save-status' role='status'>
                              版本保存失敗，將於{' '}
                              {remote.automaticSnapshotStatus.nextAttemptAt
                                 ? new Date(
                                      remote.automaticSnapshotStatus.nextAttemptAt,
                                   ).toLocaleTimeString('zh-TW')
                                 : '稍後'}{' '}
                              重試。
                           </p>
                        )}
                        {remote.automaticSnapshotStatus?.status === 'pending' && (
                           <p className='version-save-status' role='status'>
                              自動快照排程中。
                           </p>
                        )}
                        <div className='version-list'>
                           {milestones.map((milestone) => (
                              <div className='version-entry' key={milestone.id}>
                                 <button
                                    type='button'
                                    className='version-item'
                                    disabled={loadingMilestone === milestone.id}
                                    onClick={async () => {
                                       setMilestoneLoadError('')
                                       if (milestone.source === 'cloud' && remote.getMilestone) {
                                          setLoadingMilestone(milestone.id)
                                          try {
                                             const document = await remote.getMilestone(
                                                milestone.id,
                                             )
                                             setPreview({ ...milestone, document })
                                          } catch (error) {
                                             setMilestoneLoadError(
                                                error instanceof Error
                                                   ? error.message
                                                   : '無法預覽此版本',
                                             )
                                          } finally {
                                             setLoadingMilestone('')
                                          }
                                       } else setPreview(milestone)
                                    }}
                                 >
                                    <span className='version-dot' />
                                    <span>
                                       <strong>{milestone.name}</strong>
                                       <small>
                                          {new Date(milestone.date).toLocaleString('zh-TW')} · 修訂{' '}
                                          {milestone.revision ?? '—'}
                                       </small>
                                    </span>
                                    <Eye size={17} />
                                 </button>
                                 {remote.canRestore && remote.restoreVersion && (
                                    <button
                                       type='button'
                                       className='secondary-button version-restore-button'
                                       aria-label={`還原 ${milestone.name}`}
                                       disabled={Boolean(
                                          restoringVersionId || remote.restorePending,
                                       )}
                                       onClick={() => setRestoreTarget(milestone)}
                                    >
                                       {restoringVersionId === milestone.id || remote.restorePending
                                          ? '還原中…'
                                          : '還原'}
                                    </button>
                                 )}
                              </div>
                           ))}
                           {!milestones.length && (
                              <p className='muted centered'>尚未保存版本快照</p>
                           )}
                           {milestoneLoadError && <p role='alert'>{milestoneLoadError}</p>}
                        </div>
                     </>
                  )
               ) : (
                  <>
                     <div className='panel-local-note'>
                        <CloudOff size={13} />
                        本機預覽 · 尚未同步至雲端
                     </div>
                     {panel === 'comments' ? (
                        <>
                           <div className='panel-tabs'>
                              {[
                                 { id: 'open', label: '未解決' },
                                 { id: 'resolved', label: '已解決' },
                                 { id: 'all', label: '全部' },
                              ].map((tab) => (
                                 <button
                                    type='button'
                                    key={tab.id}
                                    className={filter === tab.id ? 'selected' : ''}
                                    onClick={() => setFilter(tab.id)}
                                 >
                                    {tab.label}
                                 </button>
                              ))}
                           </div>
                           <div className='thread-list'>
                              {visibleThreads.map((thread) => (
                                 <article
                                    key={thread.id}
                                    className={`thread-card ${activeThread === thread.id ? 'selected' : ''}`}
                                 >
                                    <button
                                       type='button'
                                       className='thread-anchor'
                                       onClick={() => {
                                          setActiveThread(thread.id)
                                          if (thread.shapeId && editor.getShape(thread.shapeId)) {
                                             editor.select(thread.shapeId)
                                             editor.zoomToSelection({
                                                animation: { duration: 200 },
                                             })
                                          }
                                       }}
                                    >
                                       <Link2 size={12} />
                                       {thread.shapeId
                                          ? editor.getShape(thread.shapeId)
                                             ? '物件留言'
                                             : '原物件已移除'
                                          : '畫布座標留言'}
                                       <ArrowUpRight size={12} />
                                    </button>
                                    {thread.messages.map((message) => (
                                       <div className='comment-message' key={message.id}>
                                          <span
                                             className={`message-avatar ${message.author === '你' ? 'own' : ''}`}
                                          >
                                             {message.author === '你' ? '你' : 'a'}
                                          </span>
                                          <div>
                                             <div className='message-meta'>
                                                <strong>{message.author}</strong>
                                                <time>
                                                   {message.time === '示範留言'
                                                      ? message.time
                                                      : new Date(message.time).toLocaleTimeString(
                                                           'zh-TW',
                                                           {
                                                              hour: '2-digit',
                                                              minute: '2-digit',
                                                           },
                                                        )}
                                                </time>
                                             </div>
                                             <p>{message.body}</p>
                                          </div>
                                       </div>
                                    ))}
                                    <div className='thread-actions'>
                                       <button
                                          type='button'
                                          onClick={() => setActiveThread(thread.id)}
                                       >
                                          <MessageCircle size={13} />
                                          回覆
                                       </button>
                                       <button
                                          type='button'
                                          onClick={() =>
                                             setThreads?.((current) =>
                                                current.map((item) =>
                                                   item.id === thread.id
                                                      ? { ...item, resolved: !item.resolved }
                                                      : item,
                                                ),
                                             )
                                          }
                                       >
                                          <Check size={14} />
                                          {thread.resolved ? '重新開啟' : '標記已解決'}
                                       </button>
                                    </div>
                                 </article>
                              ))}
                              {visibleThreads.length === 0 && (
                                 <div className='panel-empty'>
                                    <MessageCircle size={28} />
                                    <h3>
                                       {filter === 'resolved'
                                          ? '還沒有已解決的討論'
                                          : '讓討論從這裡開始'}
                                    </h3>
                                    <p>選取物件或直接留言，記錄你的想法。</p>
                                 </div>
                              )}
                           </div>
                           <form
                              className='comment-composer'
                              onSubmit={(event) => {
                                 event.preventDefault()
                                 postComment()
                              }}
                           >
                              <div className='composer-heading'>
                                 <span>
                                    {activeThread
                                       ? '回覆討論串'
                                       : selected.length === 1
                                         ? '在選取物件上留言'
                                         : '新增畫布座標留言'}
                                 </span>
                                 {activeThread && (
                                    <button type='button' onClick={() => setActiveThread(null)}>
                                       改為新討論
                                    </button>
                                 )}
                              </div>
                              <textarea
                                 aria-label='留言內容'
                                 placeholder='分享你的想法…'
                                 value={draft}
                                 onChange={(event) => setDraft(event.target.value)}
                              />
                              <div className='composer-footer'>
                                 <span>留言僅保留於此瀏覽器</span>
                                 <button
                                    className='primary-button'
                                    type='submit'
                                    disabled={!draft.trim()}
                                    aria-label='送出留言'
                                 >
                                    <Send size={14} />
                                    送出
                                 </button>
                              </div>
                           </form>
                        </>
                     ) : (
                        <>
                           <div className='version-intro'>
                              <span className='version-intro-icon'>
                                 <GitBranch size={23} />
                              </span>
                              <h3>為好想法，留個里程碑。</h3>
                              <p>保存此刻的畫布，隨時唯讀回看。</p>
                           </div>
                           <form
                              className='milestone-form'
                              onSubmit={(event) => {
                                 event.preventDefault()
                                 saveMilestone()
                              }}
                           >
                              <label htmlFor='milestone-name'>里程碑名稱</label>
                              <input
                                 id='milestone-name'
                                 placeholder='例如：第一版架構提案'
                                 value={milestoneName}
                                 onChange={(event) => setMilestoneName(event.target.value)}
                              />
                              <button
                                 type='button'
                                 className='primary-button'
                                 disabled={!milestoneName.trim()}
                              >
                                 <Plus size={15} />
                                 建立本機里程碑
                              </button>
                           </form>
                           <div className='version-list'>
                              {milestones.map((milestone) => (
                                 <button
                                    type='button'
                                    className='version-item'
                                    key={milestone.id}
                                    onClick={() => setPreview(milestone)}
                                 >
                                    <span className='version-dot' />
                                    <span>
                                       <strong>{milestone.name}</strong>
                                       <small>
                                          {new Date(milestone.date).toLocaleString('zh-TW')}
                                       </small>
                                    </span>
                                    <Eye size={17} />
                                 </button>
                              ))}
                              {!milestones.length && (
                                 <p className='muted centered'>尚未建立里程碑版本</p>
                              )}
                           </div>
                           <div className='pending-feature'>
                              <Clock3 size={16} />
                              <p>
                                 自動快照、安全還原與保留政策將於 S5 串接；本機里程碑不是雲端備份。
                              </p>
                           </div>
                        </>
                     )}
                  </>
               )}
            </aside>
         )}

         <div className='bottom-bar'>
            <div className='history-controls floating-surface'>
               <IconButton
                  icon={Undo2}
                  size={23}
                  label={remote ? '復原（S3 尚未提供）' : '復原 ⌘Z'}
                  onClick={() => editor.undo()}
                  disabled={!!remote || !editor.getCanUndo()}
               />
               <IconButton
                  icon={Redo2}
                  size={23}
                  label={remote ? '重做（S3 尚未提供）' : '重做 ⇧⌘Z'}
                  onClick={() => editor.redo()}
                  disabled={!!remote || !editor.getCanRedo()}
               />
            </div>
            <nav className='drawing-toolbar floating-surface' aria-label='畫布工具列'>
               {visibleToolbar.map(({ tool, label, shortcut, icon: Icon }) => (
                  <button
                     type='button'
                     key={tool}
                     className={`tool-button ${currentTool === tool ? 'selected' : ''}`}
                     aria-label={`${label} ${shortcut}`}
                     aria-pressed={currentTool === tool}
                     title={`${label} (${shortcut})`}
                     onClick={() => editor.setCurrentTool(tool)}
                  >
                     <Icon size={23} strokeWidth={1.65} />
                     <span className='tool-shortcut'>{shortcut}</span>
                  </button>
               ))}
               <span className='divider' />
               {remote ? (
                  <span className='comment-tool-slot' />
               ) : (
                  <IconButton
                     icon={MessageCircle}
                     label='新增留言 C'
                     size={23}
                     active={panel === 'comments'}
                     onClick={() => {
                        setPanel('comments')
                        setActiveThread(null)
                     }}
                  />
               )}
               <IconButton
                  icon={Plus}
                  label='更多架構元件'
                  size={23}
                  onClick={() => setIsLibrary(!isLibrary)}
               />
            </nav>
         </div>
         {(currentTool === 'draw' || currentTool === 'arrow' || currentTool === 'geo') && (
            <section
               className='style-popover floating-surface'
               aria-label={currentTool === 'draw' ? '標記筆樣式' : '線條樣式'}
            >
               <span>顏色</span>
               {(
                  [
                     { value: 'black', css: '#33323b' },
                     { value: 'violet', css: '#8652e8' },
                     { value: 'blue', css: '#477dec' },
                     { value: 'green', css: '#4c9e77' },
                     { value: 'red', css: '#e37879' },
                  ] as const
               ).map((color) => (
                  <button
                     type='button'
                     key={color.value}
                     className={`color-swatch ${editor.getStyleForNextShape(DefaultColorStyle) === color.value ? 'selected' : ''}`}
                     style={{ backgroundColor: color.css }}
                     aria-label={`${currentTool === 'draw' ? '標記筆' : '線條'}顏色 ${color.value}`}
                     onClick={() => {
                        editor.setStyleForNextShapes(DefaultColorStyle, color.value)
                        editor.setStyleForSelectedShapes(DefaultColorStyle, color.value)
                     }}
                  />
               ))}
               <span className='divider' />
               {(['s', 'm', 'l'] as const).map((size, index) => (
                  <button
                     type='button'
                     key={size}
                     className={`width-swatch ${editor.getStyleForNextShape(DefaultSizeStyle) === size ? 'selected' : ''}`}
                     aria-label={`${currentTool === 'draw' ? '標記筆' : '線條'}粗細 ${size}`}
                     onClick={() => editor.setStyleForNextShapes(DefaultSizeStyle, size)}
                  >
                     <span style={{ height: index * 2 + 2 }} />
                  </button>
               ))}
            </section>
         )}
         <div className='canvas-footer'>
            <span>
               <span className='footer-dot' />
               自由探索，盡情連結。
            </span>
            <button type='button' onClick={() => setModal('help')}>
               <Command size={12} />
               鍵盤快捷鍵
            </button>
         </div>
         <div className='zoom-controls floating-surface'>
            <IconButton
               icon={Minus}
               label='縮小畫布'
               onClick={() => editor.zoomOut(undefined, { animation: { duration: 150 } })}
            />
            <button
               type='button'
               className='zoom-percentage'
               aria-label='縮放至全部內容'
               onClick={handleFitCanvas}
            >
               {Math.round(editor.getZoomLevel() * 100)}%
            </button>
            <IconButton
               icon={Plus}
               label='放大畫布'
               onClick={() => editor.zoomIn(undefined, { animation: { duration: 150 } })}
            />
            <span className='divider' />
            <IconButton icon={Maximize} label='檢視全部內容' onClick={handleFitCanvas} />
         </div>
         <button
            type='button'
            className='help-button floating-surface'
            aria-label='操作指南'
            onClick={() => setModal('help')}
         >
            <CircleHelp size={19} />
         </button>
         {local?.failed && (
            <div className='storage-warning' role='alert'>
               瀏覽器儲存空間不可用，部分本機資料可能無法保留。請勿關閉頁面。
            </div>
         )}
         {notice && (
            <div className='toast floating-surface' role='status'>
               <CheckCheck size={16} />
               {notice}
            </div>
         )}

         {modal === 'share' && (
            <ModalFrame title='一起把想法連起來' onClose={handleCloseModal}>
               <div className='share-modal-body'>
                  <div className='share-illustration'>
                     <span className='avatar'>你</span>
                     <span className='share-dashed-line' />
                     <span className='invite-avatar'>
                        <Plus size={22} />
                     </span>
                  </div>
                  <p className='modal-description'>邀請編輯者共同構思，或用唯讀連結分享架構。</p>
                  <div className='connection-notice'>
                     <CloudOff size={18} />
                     <div>
                        <strong>目前為本機介面預覽</strong>
                        <p>
                           尚未連接 Supabase 登入與 Cloudflare
                           同步服務，文件沒有公開，也沒有可用的分享連結。
                        </p>
                     </div>
                  </div>
                  <label className='field-label' htmlFor='github-invite'>
                     邀請已註冊的 GitHub 使用者
                  </label>
                  <div className='invite-field'>
                     <input id='github-invite' placeholder='GitHub 使用者名稱' disabled />
                     <button type='button' className='primary-button' disabled>
                        邀請
                     </button>
                  </div>
                  <div className='access-row'>
                     <LockKeyhole size={17} />
                     <div>
                        <strong>連結存取權</strong>
                        <span>雲端分享尚未啟用</span>
                     </div>
                     <button type='button' disabled>
                        唯讀 <ChevronDown size={12} />
                     </button>
                  </div>
                  <button type='button' className='secondary-button full-width' disabled>
                     <Link2 size={15} />
                     分享連結待串接
                  </button>
                  <p className='share-footnote'>
                     <ShieldCheck size={13} />
                     正式版本將由伺服器驗證權限，支援邀請與撤權。
                  </p>
               </div>
            </ModalFrame>
         )}
         {modal === 'help' && (
            <ModalFrame title='給好想法一個空間' onClose={handleCloseModal}>
               <div className='help-content'>
                  <p className='modal-description'>
                     參考 FigJam 的輕量浮動介面，為系統架構討論而設計。
                  </p>
                  <div className='shortcut-grid'>
                     {visibleToolbar.map((tool) => (
                        <div key={tool.tool}>
                           <span>{tool.label}</span>
                           <kbd>{tool.shortcut}</kbd>
                        </div>
                     ))}
                     <div>
                        <span>復原／重做</span>
                        <kbd>⌘ Z</kbd>
                     </div>
                     <div>
                        <span>刪除物件</span>
                        <kbd>⌫</kbd>
                     </div>
                  </div>
                  <div className='connection-notice'>
                     <CloudOff size={18} />
                     <div>
                        <strong>目前可操作</strong>
                        <p>
                           {remote
                              ? '架構節點、標記筆及其整筆橡皮擦、便利貼、有向連線、文字、多人游標與可靠保存。橡皮擦不會移除便利貼或其他形狀。雙擊節點修改名稱；使用右上物件與連線設定編輯座標、尺寸及標籤。'
                              : '本機節點、連線、文字、標記筆及其整筆橡皮擦、便利貼、畫布操作、留言與里程碑預覽。橡皮擦不會移除便利貼或其他形狀。雙擊節點修改名稱。'}
                        </p>
                        <strong>接下來串接</strong>
                        <p>
                           {remote
                              ? '個人復原／重做（S3）、留言（S4）及版本歷史（S5）尚未交付。'
                              : 'GitHub 登入、多人游標、雲端保存、權限、留言即時更新與安全版本還原。此介面不代表 G0／S1–S5 驗收完成。'}
                        </p>
                     </div>
                  </div>
               </div>
            </ModalFrame>
         )}
         {preview && (
            <ModalFrame title={`版本預覽 · ${preview.name}`} onClose={handleClosePreview} wide>
               <div className='preview-note'>
                  <Eye size={14} />
                  {preview.source === 'cloud'
                     ? '雲端唯讀快照 · 與目前協作房間隔離'
                     : '唯讀本機快照 · 不影響目前畫布'}
               </div>
               <div className='milestone-preview'>
                  <Tldraw
                     hideUi
                     shapeUtils={architectureShapeUtils}
                     snapshot={preview.document}
                     onMount={(previewEditor) => {
                        previewEditor.updateInstanceState({ isReadonly: true })
                        const bounds = previewEditor.getCurrentPageBounds()
                        if (bounds) previewEditor.zoomToBounds(bounds, { inset: 60 })
                     }}
                  />
               </div>
               <div className='preview-footer'>
                  <span>
                     {preview.source === 'cloud'
                        ? `世代 ${preview.generation ?? '—'} · 修訂 ${preview.revision ?? '—'} · 不會改動目前畫布`
                        : '雲端安全還原尚未串接'}
                  </span>
                  <button type='button' className='secondary-button' onClick={handleClosePreview}>
                     返回目前畫布
                     <ChevronRight size={15} />
                  </button>
               </div>
            </ModalFrame>
         )}
         {restoreTarget && (
            <ConfirmModal
               title='還原版本'
               message={
                  '還原「' +
                  restoreTarget.name +
                  '」將以此版本取代目前畫布。系統會先保存還原前快照，協作者會切換至新畫布。要繼續嗎？'
               }
               confirmLabel='還原'
               onCancel={() => setRestoreTarget(null)}
               onConfirm={() => {
                  void restoreMilestone(restoreTarget)
                  setRestoreTarget(null)
               }}
            />
         )}
      </div>
   )
}

const WorkspaceChrome = track(WorkspaceChromeContent)

export const WorkspaceUi = () => {
   const [title, setTitle, titleFailed] = useLocalData(
      'archly-local-title-v1',
      '協作白板 · 系統架構',
   )
   const [threads, setThreads, threadsFailed] = useLocalData<Thread[]>(
      'archly-local-threads-v1',
      defaultThreads,
   )
   const [milestones, setMilestones, versionsFailed] = useLocalData<Milestone[]>(
      'archly-local-milestones-v1',
      [],
   )
   const [starred, setStarred] = useLocalData('archly-local-star-v1', false)
   return (
      <WorkspaceChrome
         local={{
            title,
            setTitle,
            threads,
            setThreads,
            milestones,
            setMilestones,
            starred,
            setStarred,
            failed: titleFailed || threadsFailed || versionsFailed,
         }}
      />
   )
}

export const SyncedWorkspaceUi = (props: SyncedWorkspaceProps) => {
   return <WorkspaceChrome remote={props} />
}
