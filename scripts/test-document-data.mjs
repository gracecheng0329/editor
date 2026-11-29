import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
   readAccessSettings,
   readDocumentAccess,
   readDocumentList,
   readDocumentTitle,
   readSharedDocument,
   readShareToken,
} from '../lib/document-data.ts'

test('document readers select only the UI contract and reject malformed responses', () => {
   assert.deepEqual(readDocumentList([{ id: 'doc', title: 'Architecture', secret: 'private' }]), [
      { id: 'doc', title: 'Architecture' },
   ])
   assert.deepEqual(readDocumentList([]), [])
   assert.deepEqual(readDocumentAccess({ title: 'Architecture', role: 'editor' }), {
      title: 'Architecture',
      role: 'editor',
   })
   assert.equal(readDocumentTitle({ title: 'Renamed' }), 'Renamed')
   for (const value of [null, {}, [], { title: 'Architecture', role: 'viewer' }]) {
      assert.throws(() => readDocumentAccess(value))
   }
   for (const value of [null, {}, [null], [{ id: 1, title: 'Architecture' }]]) {
      assert.throws(() => readDocumentList(value))
   }
   assert.throws(() => readDocumentTitle({ title: 42 }))
})

test('share responses cannot grant an editing role or supply an invalid token', () => {
   assert.deepEqual(readSharedDocument({ id: 'doc', title: 'Shared', role: 'viewer' }), {
      id: 'doc',
      title: 'Shared',
      role: 'viewer',
   })
   assert.throws(() => readSharedDocument({ id: 'doc', title: 'Shared', role: 'owner' }))
   assert.throws(() => readSharedDocument({ id: 'doc', title: null, role: 'viewer' }))
   assert.equal(readShareToken({ token: 'a'.repeat(43) }), 'a'.repeat(43))
   for (const token of [null, '', 'a'.repeat(42), 'a'.repeat(44), `${'a'.repeat(42)}/`]) {
      assert.throws(() => readShareToken({ token }))
   }
})

test('access settings distinguish a disabled share and validate every editor', () => {
   assert.deepEqual(readAccessSettings({ enabled: false, editors: [] }), {
      enabled: false,
      editors: [],
   })
   const editor = { user_id: 'editor', display_name: 'Editor' }
   assert.deepEqual(readAccessSettings({ enabled: true, editors: [editor] }), {
      enabled: true,
      editors: [editor],
   })
   for (const value of [
      null,
      {},
      { enabled: 'false', editors: [] },
      { enabled: true, editors: [null] },
      { enabled: true, editors: [{ user_id: 'editor' }] },
   ]) {
      assert.throws(() => readAccessSettings(value))
   }
})
