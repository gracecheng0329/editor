'use client'

import dynamic from 'next/dynamic'
import type { DocumentWorkspace } from './sync-canvas'

const SyncCanvas = dynamic(() => import('./sync-canvas'), {
   ssr: false,
   loading: () => <p>正在連接同步服務…</p>,
})
type DocumentCanvasProps = { id: string; workspace: DocumentWorkspace }

export const DocumentCanvas = ({ id, workspace }: DocumentCanvasProps) => {
   return <SyncCanvas documentId={id} workspace={workspace} />
}
