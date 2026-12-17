'use client'

import dynamic from 'next/dynamic'
import type { DocumentWorkspace } from './sync-canvas'

const SyncCanvas = dynamic(() => import('./sync-canvas'), {
   ssr: false,
   loading: () => (
      <section className='whiteboard-app document-workspace' aria-label='文件畫布'>
         <div className='board-loading'>
            <p role='status'>載入中…</p>
         </div>
      </section>
   ),
})
type DocumentCanvasProps = { id: string; workspace: DocumentWorkspace }

export const DocumentCanvas = ({ id, workspace }: DocumentCanvasProps) => {
   return <SyncCanvas documentId={id} workspace={workspace} />
}
