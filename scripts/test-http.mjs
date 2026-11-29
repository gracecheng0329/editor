import assert from 'node:assert/strict'
import { test } from 'node:test'
import { readJsonObject, validOrigin } from '../lib/http.ts'

test('HTTP JSON input is unknown until validated as a non-array object', async () => {
   const request = (body) =>
      new Request('https://app.example/api/documents', { method: 'POST', body })
   assert.deepEqual(await readJsonObject(request('{"title":"Architecture"}')), {
      title: 'Architecture',
   })
   assert.deepEqual(await readJsonObject(request('{}')), {})
   for (const body of ['', '{', 'null', '[]', '42', 'false', '"title"']) {
      assert.equal(await readJsonObject(request(body)), null)
   }
})

test('origin validation preserves request authority and rejects invalid or different origins', () => {
   const request = (origin) =>
      new Request('https://app.example/api/documents', {
         headers: origin ? { origin } : {},
      })
   assert.equal(validOrigin(request()), true)
   assert.equal(validOrigin(request('https://app.example')), true)
   assert.equal(validOrigin(request('https://other.example')), false)
   assert.equal(validOrigin(request('invalid-origin')), false)
})
