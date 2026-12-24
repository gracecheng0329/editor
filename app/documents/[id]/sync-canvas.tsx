'use client'

import { useSync } from '@tldraw/sync'
import {
   type MutableRefObject,
   type ReactNode,
   useCallback,
   useEffect,
   useMemo,
   useRef,
   useState,
} from 'react'
import {
   atom,
   createUserId,
   defaultShapeUtils,
   type Editor,
   isEqual,
   type SerializedStore,
   type TLDrawShape,
   type TLRecord,
   type TLStoreSnapshot,
   Tldraw,
   useEditor,
   useValue,
} from 'tldraw'
import {
   type ArchitectureNode,
   architectureShapeUtils,
} from '@/app/web/whiteboard/architecture-shape'
import 'tldraw/tldraw.css'
import { ConfirmModal, ModalFrame } from '@/app/web/whiteboard/workspace-surfaces'
import { SyncedWorkspaceUi, WorkspaceUnavailable } from '@/app/web/whiteboard/workspace-ui'
import { COLLABORATOR_COLORS } from '@/lib/collaborator-avatars'
import { AiChat } from './ai-chat'
import { syncedBindingUtils } from './arrow-binding'
import { DocumentComments } from './comments'
import { ObjectTools } from './object-tools'
export type DocumentWorkspace = {
   title: string
   heading: ReactNode
   role: 'owner' | 'editor'
   onShare: () => void
   userName: string
   isSharing: boolean
}
const assets = {
   upload: async (): Promise<never> => {
      throw new Error('目前不支援上傳資產。')
   },
}
const shapeUtils = [...defaultShapeUtils, ...architectureShapeUtils]
type Checkpoint = {
   generation: number
   revision: number
   snapshot: {
      store: SerializedStore<TLRecord>
      schema: unknown
   }
}
type MilestoneResponse = {
   id: string
   documentId: string
   kind: 'automatic' | 'milestone' | 'pre-restore'
   name: string
   createdBy: string
   createdAt: string
   sdkVersion: string
   generation: number
   revision: number
   snapshot: {
      store: SerializedStore<TLRecord>
      schema: unknown
   }
}
const isVersionsChangedMessage = (data: unknown) =>
   typeof data === 'object' &&
   data !== null &&
   (data as { type?: unknown }).type === 'versions_changed'
type RetainedContent = {
   documentId: string
   reason: 'access' | 'generation'
   generation: number | null
   snapshot: TLStoreSnapshot
}
type CanvasControlsProps = {
   documentId: string
   shareToken: string
   workspace: DocumentWorkspace
   connectionStatus: string
   confirm: (signal: AbortSignal) => Promise<Checkpoint>
   onConfirmed: (store: SerializedStore<TLRecord>) => void
   onRestoreCompleted: (generation: number) => void
   generationNotice: string
   roomURL: string
   accessToken: MutableRefObject<string>
   versionsChangedCount: number
}

const CanvasControls = ({
   documentId,
   shareToken,
   connectionStatus,
   confirm,
   onConfirmed,
   onRestoreCompleted,
   generationNotice,
   workspace,
   roomURL,
   accessToken,
   versionsChangedCount,
}: CanvasControlsProps) => {
   const editor = useEditor()
   const canvasRecords = useValue('canvas document', () => editor.store.serialize('document'), [
      editor,
   ])
   const canUndo = useValue('canvas can undo', () => editor.canUndo(), [editor])
   const canRedo = useValue('canvas can redo', () => editor.canRedo(), [editor])
   const nodes = useValue(
      'canvas nodes',
      () =>
         editor
            .getCurrentPageShapes()
            .filter((shape): shape is ArchitectureNode => shape.type === 'architecture-node'),
      [editor],
   )
   const selected = useValue(
      'selected node',
      () =>
         editor
            .getSelectedShapes()
            .find((shape): shape is ArchitectureNode => shape.type === 'architecture-node'),
      [editor],
   )
   const collaborators = useValue(
      'collaborators',
      () => editor.getVisibleCollaboratorsOnCurrentPage(),
      [editor],
   )
   const [name, setName] = useState('應用服務')
   const [checkpoint, setCheckpoint] = useState<Checkpoint | null>(null)
   const [isError, setIsError] = useState(false)
   const [retry, setRetry] = useState(0)
   const [milestones, setMilestones] = useState<MilestoneResponse[]>([])
   const [automaticSnapshotStatus, setAutomaticSnapshotStatus] = useState<{
      status: 'saved' | 'pending' | 'retrying'
      nextAttemptAt: number | null
   }>({ status: 'saved', nextAttemptAt: null })
   const [milestoneError, setMilestoneError] = useState('')
   const [isMilestonePending, setIsMilestonePending] = useState(false)
   const [isRestorePending, setIsRestorePending] = useState(false)
   const milestoneOperationIds = useRef(new Map<string, string>())
   const restoreOperationIds = useRef(new Map<string, string>())
   const confirmed = checkpoint !== null && isEqual(canvasRecords, checkpoint.snapshot.store)
   // Each document edit or retry cancels stale checkpoint requests and restarts confirmation.
   useEffect(() => {
      if (connectionStatus !== 'online' || confirmed) return
      const controller = new AbortController()
      let timer: ReturnType<typeof setTimeout>
      const check = async () => {
         try {
            const value = await confirm(controller.signal)
            if (controller.signal.aborted) return
            setCheckpoint(value)
            setIsError(false)
         } catch {
            if (controller.signal.aborted) return
            setIsError(true)
         }
         if (!controller.signal.aborted) timer = setTimeout(check, 1000)
      }
      timer = setTimeout(check, 350)
      return () => {
         controller.abort()
         clearTimeout(timer)
      }
   }, [connectionStatus, confirmed, canvasRecords, confirm, retry])
   useEffect(() => {
      if (confirmed && checkpoint) onConfirmed(checkpoint.snapshot.store)
   }, [confirmed, checkpoint, onConfirmed])
   const refreshMilestones = useCallback(
      async (signal?: AbortSignal) => {
         if (!accessToken.current) return
         const response = await fetch(`${roomURL}/versions`, {
            headers: { Authorization: `Bearer ${accessToken.current}` },
            cache: 'no-store',
            signal,
         })
         if (!response.ok) throw new Error('無法載入歷史版本')
         const result = (await response.json()) as {
            automaticSnapshot?: {
               status?: 'saved' | 'pending' | 'retrying'
               nextAttemptAt?: number | null
            }
            versions?: Array<
               Omit<MilestoneResponse, 'snapshot'> & {
                  document_id?: string
                  created_at?: string
                  created_by?: string
               }
            >
         }
         setAutomaticSnapshotStatus({
            status: result.automaticSnapshot?.status ?? 'saved',
            nextAttemptAt: result.automaticSnapshot?.nextAttemptAt ?? null,
         })
         setMilestones(
            (result.versions ?? []).map((version) => ({
               ...version,
               kind: version.kind ?? 'milestone',
               documentId: version.documentId ?? version.document_id ?? documentId,
               createdAt: version.createdAt ?? version.created_at ?? '',
               createdBy: String(version.createdBy ?? version.created_by ?? ''),
               snapshot: { store: {} as SerializedStore<TLRecord>, schema: null },
            })),
         )
         setMilestoneError('')
      },
      [accessToken, documentId, roomURL],
   )
   useEffect(() => {
      if (connectionStatus !== 'online') return
      const controller = new AbortController()
      void refreshMilestones(controller.signal).catch((error: unknown) => {
         if (!controller.signal.aborted)
            setMilestoneError(error instanceof Error ? error.message : '無法載入歷史版本')
      })
      return () => controller.abort()
   }, [connectionStatus, refreshMilestones])
   // Each server versions_changed push supersedes any refresh still in flight.
   useEffect(() => {
      if (versionsChangedCount === 0) return
      const controller = new AbortController()
      void refreshMilestones(controller.signal).catch((error: unknown) => {
         if (!controller.signal.aborted)
            setMilestoneError(error instanceof Error ? error.message : '無法載入歷史版本')
      })
      return () => controller.abort()
   }, [versionsChangedCount, refreshMilestones])
   const createMilestone = useCallback(
      async (name: string) => {
         if (!confirmed) throw new Error('畫布尚未確認保存')
         const operationId = milestoneOperationIds.current.get(name) ?? crypto.randomUUID()
         milestoneOperationIds.current.set(name, operationId)
         setIsMilestonePending(true)
         setMilestoneError('')
         try {
            const response = await fetch(`${roomURL}/versions`, {
               method: 'POST',
               headers: {
                  Authorization: `Bearer ${accessToken.current}`,
                  'Content-Type': 'application/json',
               },
               cache: 'no-store',
               body: JSON.stringify({ name, operationId }),
            })
            if (response.status === 409) {
               const failure = (await response.json().catch(() => null)) as {
                  error?: string
                  code?: string
               } | null
               if (failure?.error === 'VERSION_LIMIT')
                  throw new Error('里程碑版本已達 50 個上限，請先清理版本。')
               if (failure?.error === 'OPERATION_CONFLICT')
                  throw new Error('版本請求與已保存操作衝突，請重新嘗試。')
               if (failure?.code === 'GENERATION_MISMATCH')
                  throw new Error('畫布世代已變更，請重新開啟文件後再建立版本。')
               throw new Error('版本服務拒絕此操作，請重新整理文件後重試。')
            }
            if (!response.ok) throw new Error('版本保存失敗，請重試。')
            const saved = (await response.json()) as MilestoneResponse
            milestoneOperationIds.current.delete(name)
            setMilestones((current) => [
               { ...saved, snapshot: { store: {} as SerializedStore<TLRecord>, schema: null } },
               ...current.filter((version) => version.id !== saved.id),
            ])
         } catch (error) {
            const message = error instanceof Error ? error.message : '版本保存失敗，請重試。'
            setMilestoneError(message)
            throw error
         } finally {
            setIsMilestonePending(false)
         }
      },
      [accessToken, confirmed, roomURL],
   )
   const restoreVersion = useCallback(
      async (versionId: string) => {
         if (!confirmed) throw new Error('目前畫布尚未確認保存，請稍候再還原。')
         const operationId = restoreOperationIds.current.get(versionId) ?? crypto.randomUUID()
         restoreOperationIds.current.set(versionId, operationId)
         setIsRestorePending(true)
         setMilestoneError('')
         try {
            const response = await fetch(`${roomURL}/restore`, {
               method: 'POST',
               headers: {
                  Authorization: `Bearer ${accessToken.current}`,
                  'Content-Type': 'application/json',
               },
               cache: 'no-store',
               body: JSON.stringify({ versionId, operationId }),
            })
            if (response.status === 409) {
               const failure = (await response.json().catch(() => null)) as {
                  error?: string
               } | null
               if (failure?.error === 'RESTORE_BUSY')
                  throw new Error('另一項還原正在進行，請稍後重試。')
               if (failure?.error === 'RESTORE_FAILED') {
                  restoreOperationIds.current.delete(versionId)
                  throw new Error('還原前快照未能保存，目前畫布未變更。請確認後重新還原。')
               }
               if (failure?.error === 'VERSION_LIMIT')
                  throw new Error('還原前快照配額已滿，請稍後再試。')
               if (failure?.error === 'SNAPSHOT_INCOMPATIBLE')
                  throw new Error('此版本使用不相容的畫布 schema，無法還原。')
               throw new Error('畫布世代已變更，請重新載入後重試。')
            }
            if (response.status === 410) {
               restoreOperationIds.current.delete(versionId)
               await refreshMilestones()
               throw new Error('此版本已清理，無法還原。請重新整理版本清單。')
            }
            if (response.status === 404)
               throw new Error('找不到此版本或還原操作。請重新整理版本清單。')
            if (!response.ok) throw new Error('還原狀態尚未確認；請重試以查回相同操作結果。')
            const result = (await response.json()) as {
               generation?: unknown
               status?: string
            }
            if (result.status !== 'succeeded' || !Number.isSafeInteger(result.generation))
               throw new Error('還原仍在恢復中；請重試以查回相同操作結果。')
            restoreOperationIds.current.delete(versionId)
            onRestoreCompleted(result.generation as number)
            await refreshMilestones()
         } finally {
            setIsRestorePending(false)
         }
      },
      [accessToken, confirmed, onRestoreCompleted, refreshMilestones, roomURL],
   )
   const getMilestone = useCallback(
      async (id: string) => {
         const response = await fetch(`${roomURL}/versions?id=${encodeURIComponent(id)}`, {
            headers: { Authorization: `Bearer ${accessToken.current}` },
            cache: 'no-store',
         })
         if (response.status === 409) {
            const failure = (await response.json().catch(() => null)) as {
               error?: string
               code?: string
            } | null
            throw new Error(
               failure?.error === 'SNAPSHOT_INCOMPATIBLE'
                  ? '此版本使用不相容的畫布 schema，無法預覽。'
                  : '畫布世代已變更，請重新載入文件後重試。',
            )
         }
         if (response.status === 404 || response.status === 410) {
            await refreshMilestones()
            throw new Error('此版本已清理或不存在，請重新整理版本清單。')
         }
         if (!response.ok) throw new Error('無法載入歷史版本，請重試。')
         const version = (await response.json()) as MilestoneResponse
         if (version.documentId !== documentId || version.sdkVersion !== '5.5.2')
            throw new Error('此版本與目前畫布不相容，無法預覽。')
         return { store: version.snapshot.store, schema: version.snapshot.schema } as ReturnType<
            typeof import('tldraw').getSnapshot
         >['document']
      },
      [accessToken, documentId, refreshMilestones, roomURL],
   )
   return (
      <SyncedWorkspaceUi
         isSharing={workspace.isSharing}
         userName={workspace.userName}
         heading={workspace.heading}
         onShare={workspace.onShare}
         collaborators={collaborators.map((peer) => ({
            id: peer.id,
            name: peer.userName,
            color: peer.color,
         }))}
         comments={
            <DocumentComments
               documentId={documentId}
               shareToken={shareToken}
               userName={workspace.userName}
            />
         }
         milestones={milestones.map((version) => ({
            id: version.id,
            name: version.name,
            date: version.createdAt,
            source: 'cloud' as const,
            createdBy: version.createdBy,
            generation: version.generation,
            revision: version.revision,
            document: {
               store: version.snapshot.store,
               schema: version.snapshot.schema,
            } as ReturnType<typeof import('tldraw').getSnapshot>['document'],
         }))}
         createMilestone={createMilestone}
         getMilestone={getMilestone}
         restoreVersion={restoreVersion}
         automaticSnapshotStatus={automaticSnapshotStatus}
         canRestore={workspace.role === 'owner'}
         restorePending={isRestorePending}
         milestonePending={isMilestonePending}
         milestoneCanCreate={confirmed}
         milestoneError={milestoneError}
         status={
            <>
               <output aria-label='同步狀態'>
                  {connectionStatus === 'online' ? '已連線' : '離線'}
               </output>
               <output aria-label='保存狀態'>
                  {connectionStatus !== 'online'
                     ? '離線／待同步'
                     : isError
                       ? '保存失敗／待同步'
                       : confirmed
                         ? '已確認持久化'
                         : '尚未確認保存'}
               </output>
               {generationNotice && <output aria-label='畫布還原狀態'>{generationNotice}</output>}
               {isError && (
                  <button type='button' onClick={() => setRetry((value) => value + 1)}>
                     重試保存
                  </button>
               )}
            </>
         }
         tools={
            <section className='canvas-controls' aria-label='節點工具'>
               <fieldset aria-label='個人復原'>
                  <legend>個人復原</legend>
                  <button
                     type='button'
                     aria-label='復原我的操作'
                     disabled={!canUndo}
                     onClick={() => editor.undo()}
                  >
                     復原
                  </button>
                  <button
                     type='button'
                     aria-label='重做我的操作'
                     disabled={!canRedo}
                     onClick={() => editor.redo()}
                  >
                     重做
                  </button>
               </fieldset>
               <label>
                  新增節點名稱
                  <input
                     aria-label='新增節點名稱'
                     value={name}
                     onChange={(event) => setName(event.target.value)}
                  />
               </label>
               <button
                  type='button'
                  onClick={() => {
                     editor.markHistoryStoppingPoint('create-node')
                     editor.createShape<ArchitectureNode>({
                        type: 'architecture-node',
                        x: 100 + (nodes.length % 3) * 280,
                        y: 180 + Math.floor(nodes.length / 3) * 160,
                        props: { title: name },
                     })
                  }}
               >
                  新增節點
               </button>
               {selected && (
                  <>
                     <label>
                        選取節點名稱
                        <input
                           aria-label='選取節點名稱'
                           value={selected.props.title}
                           onFocus={() => editor.markHistoryStoppingPoint('edit-node-title')}
                           onChange={(event) =>
                              editor.updateShape<ArchitectureNode>({
                                 id: selected.id,
                                 type: selected.type,
                                 props: { title: event.target.value },
                              })
                           }
                        />
                     </label>
                     <button
                        type='button'
                        onClick={() => {
                           editor.markHistoryStoppingPoint('move-node')
                           editor.updateShape({
                              id: selected.id,
                              type: selected.type,
                              x: selected.x + 40,
                           })
                        }}
                     >
                        向右移動節點
                     </button>
                     <button
                        type='button'
                        onClick={() => {
                           editor.markHistoryStoppingPoint('delete-node')
                           editor.deleteShapes([selected.id])
                        }}
                     >
                        刪除選取節點
                     </button>
                  </>
               )}
               <ObjectTools />
               <ul aria-label='畫布節點'>
                  {nodes.map((node) => (
                     <li key={node.id}>
                        <button
                           type='button'
                           aria-label={`選取 ${node.props.title}`}
                           onClick={() => editor.select(node.id)}
                        >
                           {node.props.title} (x:{Math.round(node.x)}, y:{Math.round(node.y)}){' '}
                           {Math.round(node.props.w)} × {Math.round(node.props.h)}
                        </button>
                     </li>
                  ))}
               </ul>
            </section>
         }
      />
   )
}
type ReadonlyCanvasProps = { readOnly: boolean }

const ReadonlyCanvas = ({ readOnly }: ReadonlyCanvasProps) => {
   const editor = useEditor()
   useEffect(() => {
      editor.updateInstanceState({ isReadonly: readOnly })
   }, [editor, readOnly])
   return null
}
type AccessDeniedProps = { title: string; viewer: boolean }

const AccessDenied = ({ title, viewer }: AccessDeniedProps) => {
   return (
      <section className='whiteboard-app document-workspace' aria-label='畫布存取已撤銷'>
         <div className='workspace-ui'>
            <header className='document-bar floating-surface'>
               <a className='brand' href={viewer ? '/share' : '/documents'}>
                  <span className='brand-mark'>a</span>
                  <span className='brand-word'>
                     archly<span>✳</span>
                  </span>
               </a>
               <span className='divider' />
               <h1>{title}</h1>
            </header>
            <section className='sync-access-status floating-surface'>
               <p role='alert'>
                  {viewer
                     ? '分享連結無效或已撤銷。'
                     : '你已失去此文件的存取資格；撤權後的修改不會保存。'}
               </p>
               <a href={viewer ? '/share' : '/documents'}>
                  {viewer ? '重新開啟分享連結' : '返回我的文件'}
               </a>
            </section>
         </div>
      </section>
   )
}
type VersionPreviewModalProps = {
   version: MilestoneResponse
   onClose: () => void
}

const VersionPreviewModal = ({ version, onClose }: VersionPreviewModalProps) => {
   return (
      <ModalFrame title={`版本預覽 · ${version.name}`} onClose={onClose} wide>
         <div className='preview-note'>唯讀歷史畫布 · 與目前協作房間隔離</div>
         <div className='milestone-preview'>
            <Tldraw
               hideUi
               shapeUtils={shapeUtils}
               bindingUtils={syncedBindingUtils}
               snapshot={
                  { store: version.snapshot.store, schema: version.snapshot.schema } as ReturnType<
                     typeof import('tldraw').getSnapshot
                  >['document']
               }
               onMount={(editor) => {
                  editor.updateInstanceState({ isReadonly: true })
                  const bounds = editor.getCurrentPageBounds()
                  if (bounds) editor.zoomToBounds(bounds, { inset: 60 })
               }}
            />
         </div>
         <div className='preview-footer'>
            <span>
               世代 {version.generation} · 修訂 {version.revision}
            </span>
            <button type='button' className='secondary-button' onClick={onClose}>
               返回目前畫布
            </button>
         </div>
      </ModalFrame>
   )
}
type SyncUnavailableProps = {
   workspace: DocumentWorkspace | null
   title: string
   viewer: boolean
   onRetry: () => void
}

const SyncUnavailable = ({ workspace, title, viewer, onRetry }: SyncUnavailableProps) => {
   if (!workspace || viewer)
      return (
         <section className='whiteboard-app document-workspace' aria-label='分享畫布'>
            <div className='workspace-ui'>
               <header className='document-bar floating-surface'>
                  <a className='brand' href='/documents'>
                     <span className='brand-mark'>a</span>
                     <span className='brand-word'>
                        archly<span>✳</span>
                     </span>
                  </a>
                  <span className='divider' />
                  <h1>{title}</h1>
               </header>
               <section className='sync-access-status floating-surface'>
                  <p role='status'>同步連線失敗，請再試一次。</p>
                  <button type='button' onClick={onRetry}>
                     重新連線
                  </button>
               </section>
            </div>
         </section>
      )
   return (
      <WorkspaceUnavailable {...workspace}>
         <p role='status'>同步連線失敗，請重試。</p>
         <button type='button' onClick={onRetry}>
            重新連線
         </button>
      </WorkspaceUnavailable>
   )
}
type Identity = {
   id: string
   name: string
}
type ViewerCanvasControlsProps = {
   documentId: string
   shareToken: string
   connectionStatus: string
   retained: RetainedContent | null
   title: string
}

const ViewerCanvasControls = ({
   documentId,
   shareToken,
   connectionStatus,
   retained,
   title,
}: ViewerCanvasControlsProps) => {
   const editor = useEditor()
   const nodes = useValue(
      'viewer canvas nodes',
      () =>
         editor
            .getCurrentPageShapes()
            .filter((shape): shape is ArchitectureNode => shape.type === 'architecture-node'),
      [editor],
   )
   const strokes = useValue(
      'viewer canvas strokes',
      () =>
         editor
            .getCurrentPageShapes()
            .filter((shape): shape is TLDrawShape => shape.type === 'draw'),
      [editor],
   )
   const [isHistoryOpen, setIsHistoryOpen] = useState(false)
   const [versions, setVersions] = useState<Array<Omit<MilestoneResponse, 'snapshot'>>>([])
   const [selectedVersion, setSelectedVersion] = useState<MilestoneResponse | null>(null)
   const [historyError, setHistoryError] = useState('')
   const [isLoadingVersion, setIsLoadingVersion] = useState(false)
   const [isDiscardConfirmOpen, setIsDiscardConfirmOpen] = useState(false)
   const loadVersions = useCallback(async () => {
      const response = await fetch(
         `${process.env.NEXT_PUBLIC_SYNC_URL}/documents/${encodeURIComponent(documentId)}/versions`,
         {
            headers: { 'X-Share-Token': shareToken },
            cache: 'no-store',
         },
      )
      if (!response.ok) throw new Error('無法載入歷史版本')
      const result = (await response.json()) as {
         versions?: Array<Record<string, unknown>>
      }
      setVersions(
         (result.versions ?? []).map((item) => ({
            id: String(item.id),
            documentId: String(item.document_id ?? item.documentId ?? documentId),
            kind:
               item.kind === 'automatic' || item.kind === 'pre-restore' || item.kind === 'milestone'
                  ? item.kind
                  : 'milestone',
            name: String(item.name),
            createdBy: String(item.created_by ?? item.createdBy ?? ''),
            createdAt: String(item.created_at ?? item.createdAt ?? ''),
            sdkVersion: String(item.sdk_version ?? item.sdkVersion ?? ''),
            generation: Number(item.generation),
            revision: Number(item.revision),
            snapshot: { store: {} as SerializedStore<TLRecord>, schema: null },
         })),
      )
      setHistoryError('')
   }, [documentId, shareToken])
   useEffect(() => {
      if (!isHistoryOpen) return
      void loadVersions().catch((error: unknown) =>
         setHistoryError(error instanceof Error ? error.message : '無法載入歷史版本'),
      )
   }, [isHistoryOpen, loadVersions])
   const previewVersion = async (id: string) => {
      setIsLoadingVersion(true)
      setHistoryError('')
      try {
         const response = await fetch(
            `${process.env.NEXT_PUBLIC_SYNC_URL}/documents/${encodeURIComponent(documentId)}/versions?id=${encodeURIComponent(id)}`,
            {
               headers: { 'X-Share-Token': shareToken },
               cache: 'no-store',
            },
         )
         if (response.status === 409) {
            const failure = (await response.json().catch(() => null)) as {
               error?: string
               code?: string
            } | null
            throw new Error(
               failure?.error === 'SNAPSHOT_INCOMPATIBLE'
                  ? '此版本使用不相容的畫布 schema，無法預覽。'
                  : '畫布世代已變更，請重新載入文件後重試。',
            )
         }
         if (response.status === 404 || response.status === 410) {
            setSelectedVersion(null)
            await loadVersions()
            throw new Error('此版本已清理或不存在。')
         }
         if (!response.ok) throw new Error('無法載入歷史版本')
         const version = (await response.json()) as MilestoneResponse
         if (version.documentId !== documentId || version.sdkVersion !== '5.5.2')
            throw new Error('此版本與目前畫布不相容。')
         setSelectedVersion(version)
      } catch (error) {
         setHistoryError(error instanceof Error ? error.message : '無法預覽版本')
      } finally {
         setIsLoadingVersion(false)
      }
   }
   return (
      <div className='workspace-ui viewer-workspace'>
         <header className='document-bar floating-surface'>
            <a className='brand' href='/documents' aria-label='回到我的文件'>
               <span className='brand-mark'>a</span>
               <span className='brand-word'>
                  archly<span>✳</span>
               </span>
            </a>
            <span className='divider' />
            <div className='document-heading'>
               <h1>{title}</h1>
               <span>{retained ? '待同步內容已保留' : '觀看者・唯讀'}</span>
            </div>
         </header>
         <div className='collaboration-bar floating-surface'>
            <output aria-label='同步狀態'>
               {retained ? '已暫停同步' : connectionStatus === 'online' ? '已連線' : '離線'}
            </output>
            <span className='divider' />
            <span>{retained ? '本機內容未送出' : '觀看者・唯讀'}</span>
            <DocumentComments documentId={documentId} shareToken={shareToken} />
            <button
               type='button'
               aria-label='版本歷史'
               onClick={() => setIsHistoryOpen((open) => !open)}
            >
               版本歷史
            </button>
         </div>
         {isHistoryOpen && (
            <aside className='side-panel floating-surface' aria-label='版本面板'>
               <header className='panel-header'>
                  <h2>版本歷史</h2>
                  <button
                     type='button'
                     aria-label='關閉側欄'
                     onClick={() => setIsHistoryOpen(false)}
                  >
                     關閉
                  </button>
               </header>
               {historyError && <p role='alert'>{historyError}</p>}
               {isLoadingVersion && <p role='status'>載入版本中…</p>}
               <div className='version-list'>
                  {versions.map((version) => (
                     <button
                        type='button'
                        className='version-item'
                        key={version.id}
                        onClick={() => void previewVersion(version.id)}
                     >
                        <span className='version-dot' />
                        <span>
                           <strong>{version.name}</strong>
                           <small>
                              {new Date(version.createdAt).toLocaleString('zh-TW')} · 修訂{' '}
                              {version.revision}
                           </small>
                        </span>
                     </button>
                  ))}
                  {!versions.length && !historyError && (
                     <p className='muted centered'>尚未建立里程碑版本</p>
                  )}
               </div>
            </aside>
         )}
         {retained && (
            <section
               className='sync-access-status floating-surface retained-changes'
               aria-label='待同步內容已保留'
            >
               <p role='alert'>
                  {retained.reason === 'generation'
                     ? '畫布世代已變更。此頁的待同步修改尚未送入目前畫布，已保留在本機。'
                     : '寫入資格已失效。此頁的待同步修改尚未送入雲端，已保留在本機。'}{' '}
                  離開頁面前請先下載內容。
               </p>
               <button
                  type='button'
                  onClick={() => {
                     const url = URL.createObjectURL(
                        new Blob([JSON.stringify(retained, null, 2)], {
                           type: 'application/json',
                        }),
                     )
                     const link = document.createElement('a')
                     link.href = url
                     link.download = `canvas-${retained.documentId}-pending.json`
                     link.click()
                     setTimeout(() => URL.revokeObjectURL(url), 1000)
                  }}
               >
                  下載待同步內容
               </button>
               <button
                  type='button'
                  className='secondary-button'
                  onClick={() => setIsDiscardConfirmOpen(true)}
               >
                  捨棄待同步內容並重新載入
               </button>
            </section>
         )}
         {isDiscardConfirmOpen && (
            <ConfirmModal
               title='捨棄並重新載入'
               message='重新載入會捨棄此頁尚未同步的修改。若要保留，請先下載待同步內容。要捨棄並重新載入嗎？'
               confirmLabel='捨棄並重新載入'
               onCancel={() => setIsDiscardConfirmOpen(false)}
               onConfirm={() => window.location.reload()}
            />
         )}
         <ul className='viewer-object-list floating-surface' aria-label='畫布節點'>
            {nodes.map((node) => (
               <li key={node.id}>
                  {node.props.title} (x:{Math.round(node.x)}, y:{Math.round(node.y)})
               </li>
            ))}
         </ul>
         {retained && (
            <ul
               className='viewer-object-list viewer-stroke-list floating-surface'
               aria-label='畫布筆畫'
            >
               {strokes.map((stroke) => (
                  <li key={stroke.id}>
                     {stroke.props.color} · {stroke.props.size}
                  </li>
               ))}
            </ul>
         )}
         {selectedVersion && (
            <VersionPreviewModal
               version={selectedVersion}
               onClose={() => setSelectedVersion(null)}
            />
         )}
      </div>
   )
}
type ConnectedCanvasProps = {
   workspace: DocumentWorkspace | null
   documentId: string
   identity: Identity
   initialAccessToken?: string
   onRetry: () => void
   shareToken: string
   viewerTitle: string
}

const ConnectedCanvas = ({
   documentId,
   identity,
   initialAccessToken,
   onRetry,
   shareToken,
   viewerTitle,
   workspace,
}: ConnectedCanvasProps) => {
   const viewer = workspace === null
   const title = workspace?.title ?? viewerTitle
   const [isReadOnly, setIsReadOnly] = useState(viewer)
   const [isAccessDenied, setIsAccessDenied] = useState(false)
   const users = useMemo(() => {
      const color =
         COLLABORATOR_COLORS[
            Array.from(identity.id).reduce(
               (hash, char) => (hash * 31 + char.charCodeAt(0)) >>> 0,
               0,
            ) % COLLABORATOR_COLORS.length
         ]
      return {
         currentUser: atom('authenticated user', {
            id: createUserId(identity.id),
            name: identity.name,
            color,
            imageUrl: '',
            typeName: 'user' as const,
            meta: {},
         }),
      }
   }, [identity])
   const token = useRef('')
   const pendingInitialToken = useRef(initialAccessToken)
   const editorRef = useRef<Editor | null>(null)
   const generation = useRef<number | null>(null)
   const expectedGeneration = useRef<number | null>(null)
   const confirmedRecords = useRef<SerializedStore<TLRecord> | null>(null)
   const reconnectPaused = useRef(false)
   const [retained, setRetained] = useState<RetainedContent | null>(null)
   const [generationNotice, setGenerationNotice] = useState('')
   const handleRememberConfirmed = useCallback((store: SerializedStore<TLRecord>) => {
      confirmedRecords.current = store
   }, [])
   const handleRememberRestoreGeneration = useCallback((nextGeneration: number) => {
      expectedGeneration.current = nextGeneration
   }, [])
   const pauseForRetainedChanges = useCallback(
      (reason: RetainedContent['reason'], currentGeneration: number | null) => {
         const editor = editorRef.current
         if (!editor) return false
         const records = editor.store.serialize('document')
         const hasPendingChanges =
            confirmedRecords.current === null || !isEqual(records, confirmedRecords.current)
         if (!hasPendingChanges) return false
         setRetained({
            documentId,
            reason,
            generation: currentGeneration,
            snapshot: editor.store.getStoreSnapshot('document'),
         })
         editor.updateInstanceState({ isReadonly: true })
         setIsReadOnly(true)
         if (reason === 'access') setIsAccessDenied(true)
         reconnectPaused.current = true
         return true
      },
      [documentId],
   )
   const base = process.env.NEXT_PUBLIC_SYNC_URL
   const roomURL = `${base}/documents/${encodeURIComponent(documentId)}`
   const reloadAuthoritativeGeneration = useCallback(
      async (nextGeneration: number) => {
         const editor = editorRef.current
         if (!editor) throw new Error('畫布尚未準備好重新載入')
         const headers: Record<string, string> = viewer
            ? { 'X-Share-Token': shareToken }
            : { Authorization: `Bearer ${token.current}` }
         const response = await fetch(`${roomURL}/checkpoint`, {
            method: 'POST',
            headers,
            cache: 'no-store',
         })
         if (!response.ok) throw new Error('無法載入還原後的畫布')
         const checkpoint = (await response.json()) as Checkpoint
         if (checkpoint.generation !== nextGeneration)
            throw new Error('畫布世代仍在變更，請重試連線')
         const initiatedHere = expectedGeneration.current === nextGeneration
         editor.loadSnapshot(checkpoint.snapshot as TLStoreSnapshot)
         confirmedRecords.current = checkpoint.snapshot.store
         generation.current = nextGeneration
         expectedGeneration.current = null
         setGenerationNotice(initiatedHere ? '版本已還原並載入新畫布' : '文件已還原，已載入新世代')
      },
      [roomURL, shareToken, viewer],
   )
   const uri = useCallback(async () => {
      const pause = () => new Promise<string>(() => {})
      if (reconnectPaused.current) return pause()
      const makeUrl = (ticket: string) => {
         const url = new URL(roomURL)
         url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:'
         url.searchParams.set('ticket', ticket)
         return url.toString()
      }
      const acceptTicket = async (issued: Response, viewerTicket: boolean) => {
         if (!issued.ok) throw new Error('無法取得畫布連線資格')
         const session = (await issued.json()) as {
            ticket?: string
            generation?: unknown
         }
         if (
            !session.ticket ||
            !Number.isSafeInteger(session.generation) ||
            (session.generation as number) < 0
         )
            throw new Error('無效的畫布連線資格')
         const nextGeneration = session.generation as number
         if (generation.current !== null && generation.current !== nextGeneration) {
            const editor = editorRef.current
            const hasPendingChanges =
               !viewer &&
               editor !== null &&
               (confirmedRecords.current === null ||
                  !isEqual(editor.store.serialize('document'), confirmedRecords.current))
            if (hasPendingChanges) {
               pauseForRetainedChanges('generation', nextGeneration)
               if (reconnectPaused.current) return pause()
            } else {
               await reloadAuthoritativeGeneration(nextGeneration)
            }
         }
         generation.current = nextGeneration
         setIsReadOnly(viewerTicket)
         setIsAccessDenied(false)
         return makeUrl(session.ticket)
      }
      const issueShareTicket = async () => {
         const issued = await fetch(`${roomURL}/session`, {
            method: 'POST',
            headers: { 'X-Share-Token': shareToken },
            cache: 'no-store',
         })
         if (!issued.ok) {
            if ([401, 403, 404].includes(issued.status)) setIsAccessDenied(true)
            throw new Error('分享連結無效或已撤銷')
         }
         return acceptTicket(issued, true)
      }
      if (viewer) return issueShareTicket()
      // The first connection reuses the token SyncCanvas just fetched; reconnects fetch a fresh
      // one because the Auth access token expires during long sessions.
      if (pendingInitialToken.current) {
         token.current = pendingInitialToken.current
         pendingInitialToken.current = undefined
      } else {
         const response = await fetch(
            `/api/documents/${encodeURIComponent(documentId)}/sync-session`,
            { cache: 'no-store' },
         )
         if (!response.ok) {
            if ([401, 403, 404].includes(response.status)) {
               if (pauseForRetainedChanges('access', generation.current)) return pause()
            }
            if (shareToken && [401, 403, 404].includes(response.status)) return issueShareTicket()
            if ([401, 403, 404].includes(response.status)) setIsAccessDenied(true)
            throw new Error('無法取得文件存取資格')
         }
         const session = await response.json()
         token.current = session.accessToken
      }
      const issued = await fetch(`${roomURL}/session`, {
         method: 'POST',
         headers: { Authorization: `Bearer ${token.current}` },
         cache: 'no-store',
      })
      if (!issued.ok) {
         if ([401, 403, 404].includes(issued.status)) {
            if (pauseForRetainedChanges('access', generation.current)) return pause()
         }
         if (shareToken && [401, 403, 404].includes(issued.status)) return issueShareTicket()
         if ([401, 403, 404].includes(issued.status)) setIsAccessDenied(true)
         throw new Error('無法取得畫布連線資格')
      }
      return acceptTicket(issued, false)
   }, [
      documentId,
      pauseForRetainedChanges,
      reloadAuthoritativeGeneration,
      roomURL,
      shareToken,
      viewer,
   ])
   const confirm = useCallback(
      async (signal: AbortSignal): Promise<Checkpoint> => {
         const response = await fetch(`${roomURL}/checkpoint`, {
            method: 'POST',
            headers: { Authorization: `Bearer ${token.current}` },
            cache: 'no-store',
            signal,
         })
         if (!response.ok) throw new Error('保存確認失敗')
         return response.json()
      },
      [roomURL],
   )
   const [versionsChangedCount, setVersionsChangedCount] = useState(0)
   const store = useSync({
      uri,
      assets,
      shapeUtils,
      bindingUtils: syncedBindingUtils,
      users,
      onCustomMessageReceived: (data: unknown) => {
         if (isVersionsChangedMessage(data)) setVersionsChangedCount((count) => count + 1)
      },
   })
   if (isAccessDenied && !retained) return <AccessDenied title={title} viewer={isReadOnly} />
   if (store.status !== 'synced-remote')
      return store.status === 'error' ? (
         <SyncUnavailable
            workspace={workspace}
            title={title}
            viewer={isReadOnly}
            onRetry={onRetry}
         />
      ) : (
         <section
            className='whiteboard-app document-workspace'
            aria-label={viewer ? '分享畫布' : '文件畫布'}
         >
            <div className='board-loading'>
               <p role='status'>載入中…</p>
            </div>
         </section>
      )
   return (
      <section
         className='whiteboard-app document-workspace'
         aria-label={isReadOnly ? '分享畫布' : '文件畫布'}
      >
         <Tldraw
            store={store}
            shapeUtils={shapeUtils}
            bindingUtils={syncedBindingUtils}
            hideUi
            options={{ createTextOnCanvasDoubleClick: false }}
            onMount={(editor) => {
               editorRef.current = editor
               editor.updateInstanceState({ isGridMode: true, isReadonly: isReadOnly })
               return () => {
                  if (editorRef.current === editor) editorRef.current = null
               }
            }}
         >
            <ReadonlyCanvas readOnly={isReadOnly} />
            {isReadOnly ? (
               <ViewerCanvasControls
                  documentId={documentId}
                  shareToken={shareToken}
                  connectionStatus={store.connectionStatus}
                  title={title}
                  retained={retained}
               />
            ) : (
               workspace && (
                  <CanvasControls
                     documentId={documentId}
                     shareToken={shareToken}
                     workspace={workspace}
                     connectionStatus={store.connectionStatus}
                     confirm={confirm}
                     onConfirmed={handleRememberConfirmed}
                     onRestoreCompleted={handleRememberRestoreGeneration}
                     generationNotice={generationNotice}
                     roomURL={roomURL}
                     accessToken={token}
                     versionsChangedCount={versionsChangedCount}
                  />
               )
            )}
            {!isReadOnly && workspace && <AiChat documentId={documentId} />}
         </Tldraw>
      </section>
   )
}
type SyncCanvasProps = {
   documentId: string
   workspace: DocumentWorkspace
}

const SyncCanvas = ({ documentId, workspace }: SyncCanvasProps) => {
   const [attempt, setAttempt] = useState(0)
   const [session, setSession] = useState<{ accessToken: string; user: Identity } | null>(null)
   const [isFailed, setIsFailed] = useState(false)
   const [shareToken, setShareToken] = useState('')
   // Changing attempt explicitly retries session acquisition after a failure.
   useEffect(() => {
      const controller = new AbortController()
      const fragment = window.location.hash.slice(1)
      setShareToken(/^[A-Za-z0-9_-]{43}$/.test(fragment) ? fragment : '')
      fetch(`/api/documents/${encodeURIComponent(documentId)}/sync-session`, {
         cache: 'no-store',
         signal: controller.signal,
      })
         .then((response) => {
            if (!response.ok) throw new Error()
            return response.json()
         })
         .then(setSession)
         .catch(() => {
            if (!controller.signal.aborted) setIsFailed(true)
         })
      return () => controller.abort()
   }, [documentId, attempt])
   if (!process.env.NEXT_PUBLIC_SYNC_URL)
      return (
         <WorkspaceUnavailable {...workspace}>
            <p role='alert'>畫布同步服務尚未設定。</p>
         </WorkspaceUnavailable>
      )
   if (isFailed)
      return (
         <WorkspaceUnavailable {...workspace}>
            <p role='status'>同步連線失敗，請重試。</p>
            <button
               type='button'
               onClick={() => {
                  setIsFailed(false)
                  setAttempt((value) => value + 1)
               }}
            >
               重新連線
            </button>
         </WorkspaceUnavailable>
      )
   if (!session)
      return (
         <WorkspaceUnavailable {...workspace}>
            <p role='status'>載入中…</p>
         </WorkspaceUnavailable>
      )
   return (
      <ConnectedCanvas
         key={attempt}
         workspace={workspace}
         identity={session.user}
         initialAccessToken={session.accessToken}
         documentId={documentId}
         shareToken={shareToken}
         viewerTitle={workspace.title}
         onRetry={() => {
            setSession(null)
            setAttempt((value) => value + 1)
         }}
      />
   )
}
type SharedSyncCanvasProps = {
   documentId: string
   shareToken: string
   title: string
}

export const SharedSyncCanvas = ({ documentId, shareToken, title }: SharedSyncCanvasProps) => {
   const [attempt, setAttempt] = useState(0)
   const [identity] = useState<Identity>(() => ({ id: crypto.randomUUID(), name: '分享觀看者' }))
   return (
      <ConnectedCanvas
         key={attempt}
         workspace={null}
         identity={identity}
         documentId={documentId}
         shareToken={shareToken}
         viewerTitle={title}
         onRetry={() => setAttempt((value) => value + 1)}
      />
   )
}

export default SyncCanvas
