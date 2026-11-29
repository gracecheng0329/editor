export type DocumentSummary = { id: string; title: string }
export type DocumentAccess = { title: string; role: 'owner' | 'editor' }
export type SharedDocument = DocumentSummary & { role: 'viewer' }
export type AccessSettingsData = {
   enabled: boolean
   editors: { user_id: string; display_name: string }[]
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
   value !== null && typeof value === 'object' && !Array.isArray(value)

const readSummary = (value: unknown): DocumentSummary => {
   if (!isRecord(value) || typeof value.id !== 'string' || typeof value.title !== 'string')
      throw new Error('Invalid document response')
   return { id: value.id, title: value.title }
}

export const readDocumentList = (value: unknown): DocumentSummary[] => {
   if (!Array.isArray(value)) throw new Error('Invalid document list response')
   return value.map(readSummary)
}

export const readDocumentAccess = (value: unknown): DocumentAccess => {
   if (
      !isRecord(value) ||
      typeof value.title !== 'string' ||
      (value.role !== 'owner' && value.role !== 'editor')
   )
      throw new Error('Invalid document access response')
   return { title: value.title, role: value.role }
}

export const readDocumentTitle = (value: unknown): string => {
   if (!isRecord(value) || typeof value.title !== 'string')
      throw new Error('Invalid document title response')
   return value.title
}

export const readSharedDocument = (value: unknown): SharedDocument => {
   const summary = readSummary(value)
   if (!isRecord(value) || value.role !== 'viewer') throw new Error('Invalid share response')
   return { ...summary, role: value.role }
}

export const readAccessSettings = (value: unknown): AccessSettingsData => {
   if (!isRecord(value) || typeof value.enabled !== 'boolean' || !Array.isArray(value.editors))
      throw new Error('Invalid access settings response')
   const editors = value.editors.map((editor: unknown) => {
      if (
         !isRecord(editor) ||
         typeof editor.user_id !== 'string' ||
         typeof editor.display_name !== 'string'
      )
         throw new Error('Invalid editor response')
      return { user_id: editor.user_id, display_name: editor.display_name }
   })
   return { enabled: value.enabled, editors }
}

export const readShareToken = (value: unknown): string => {
   if (
      !isRecord(value) ||
      typeof value.token !== 'string' ||
      !/^[A-Za-z0-9_-]{43}$/.test(value.token)
   )
      throw new Error('Invalid share token response')
   return value.token
}
