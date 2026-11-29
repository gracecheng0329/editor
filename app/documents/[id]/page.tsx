import { connection } from 'next/server'
import { identity } from '@/lib/documents'
import { userDisplayName } from '@/lib/user-display-name'
import { DocumentShell } from './ui'

export const instant = false

type DocumentPageProps = {
   params: Promise<{
      id: string
   }>
}

const DocumentPage = async ({ params }: DocumentPageProps) => {
   await connection()
   const { id } = await params
   const user = await identity()
      .then(({ user }) => user)
      .catch(() => null)
   return <DocumentShell key={id} id={id} userName={user ? userDisplayName(user) : ''} />
}

export default DocumentPage
