import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import {
   assessLoad,
   canonicalCanvas,
   remoteAuthCookies,
   remoteTarget,
} from './portfolio-acceptance.mjs'

const environment = {
   S19_APP_ORIGIN: 'https://portfolio.example',
   S19_WORKER_ORIGIN: 'https://canvas.example',
   S19_SUPABASE_ORIGIN: 'https://project.supabase.co',
   S19_APP_COMMIT: 'a'.repeat(40),
   S19_WORKER_VERSION: '12345678-1234-1234-1234-123456789abc',
   S19_REGIONS: 'web=iad1; worker=observed TPE; postgres=ap-northeast-2',
   S19_NETWORK: 'Taipei wired network; no throttling; measured RTT in report',
}

test('remote acceptance requires pinned deployment and observed execution conditions', () => {
   assert.equal(remoteTarget(environment).mode, 'deployed-production')
   for (const key of Object.keys(environment)) {
      assert.throws(() => remoteTarget({ ...environment, [key]: '' }))
   }
})

test('remote acceptance rejects local origins, demo sync, credentials and URL suffixes', () => {
   for (const origin of [
      'http://127.0.0.1:3102',
      'https://user:password@canvas.example',
      'https://canvas.example/path',
      'https://canvas.example?token=secret',
      'https://canvas.example#secret',
      'https://demo.tldraw.xyz',
   ]) {
      assert.throws(() => remoteTarget({ ...environment, S19_WORKER_ORIGIN: origin }))
   }
   assert.throws(() =>
      remoteTarget({ ...environment, S19_WORKER_ORIGIN: environment.S19_APP_ORIGIN }),
   )
   assert.throws(() => remoteTarget({ ...environment, S19_APP_COMMIT: 'main' }))
})

test('only the intended Supabase project Auth cookies reach the deployed app', () => {
   const target = remoteTarget(environment)
   const state = {
      cookies: [
         { name: 'sb-project-auth-token.0', value: 'session-part-zero' },
         { name: 'sb-project-auth-token.1', value: 'session-part-one' },
         { name: 'sb-other-auth-token', value: 'another-project' },
         { name: 'github-session', value: 'other-service' },
      ],
   }
   assert.deepEqual(
      remoteAuthCookies(state, target).map((cookie) => cookie.name),
      ['sb-project-auth-token.0', 'sb-project-auth-token.1'],
   )
   assert.ok(
      remoteAuthCookies(state, target).every(
         (cookie) => cookie.url === 'https://portfolio.example' && cookie.secure,
      ),
   )
   assert.throws(() => remoteAuthCookies({ cookies: state.cookies.slice(2) }, target))
   assert.throws(() =>
      remoteAuthCookies({ cookies: [{ name: 'sb-project-auth-token', value: 123 }] }, target),
   )
})

const complete = () => ({
   operationWindowMs: 300_000,
   operations: Array.from({ length: 1500 }, (_, index) => ({
      session: index % 5,
      round: Math.floor(index / 5),
      startedMs: Math.floor(index / 5) * 1000,
      visibleMs: 100,
   })),
   comments: Array.from({ length: 150 }, (_, index) => ({
      session: index % 5,
      round: Math.floor(index / 5) * 10,
      startedMs: Math.floor(index / 5) * 10_000,
      visibleMs: 200,
   })),
   convergenceMs: 250,
   reloaded: true,
   errors: [],
})

test('only the full five-session five-minute canvas and comment workload passes', () => {
   assert.deepEqual(assessLoad(complete()), [])
   const partial = complete()
   partial.operations.pop()
   partial.comments.pop()
   partial.operationWindowMs = 299_000
   partial.reloaded = false
   assert.ok(assessLoad(partial).length >= 4)
   const slow = complete()
   slow.operations[0].visibleMs = 2001
   slow.operations[1].startedMs = 1001
   slow.comments[0].visibleMs = 2001
   slow.convergenceMs = 5001
   slow.errors.push('Unhandled browser error')
   assert.ok(assessLoad(slow).length >= 5)
})

test('duplicated samples cannot replace a missing session or round', () => {
   const duplicate = complete()
   duplicate.operations[4] = duplicate.operations[0]
   duplicate.comments[4] = duplicate.comments[0]
   assert.ok(assessLoad(duplicate).length >= 2)
})

test('canvas persistence compares object content independently of UI list insertion order', () => {
   const before = [['API x:10', 'DB x:20'], ['API → DB'], ['Stroke blue']]
   assert.deepEqual(
      canonicalCanvas([['DB x:20', 'API x:10'], ['API → DB'], ['Stroke blue']]),
      canonicalCanvas(before),
   )
   assert.notDeepEqual(
      canonicalCanvas([['DB x:21', 'API x:10'], ['API → DB'], ['Stroke blue']]),
      canonicalCanvas(before),
   )
   assert.notDeepEqual(
      canonicalCanvas([['DB x:20'], ['API → DB'], ['Stroke blue']]),
      canonicalCanvas(before),
   )
})

test('both controlled Workers require all production credentials and expose no test controls', () => {
   for (const path of ['sync/wrangler.jsonc', 'sync/wrangler.acceptance.jsonc']) {
      const config = JSON.parse(readFileSync(path, 'utf8'))
      for (const secret of [
         'ROOM_SIGNING_SECRET',
         'SUPABASE_ANON_KEY',
         'VERSION_SIGNING_SECRET',
         'SUPABASE_SERVICE_ROLE_KEY',
      ]) {
         assert.ok(config.secrets.required.includes(secret), `${path}: missing required ${secret}`)
         assert.equal(config.vars[secret], undefined)
      }
      assert.equal(config.vars.TEST_CONTROL_SECRET, undefined)
      assert.ok(!config.secrets.required.includes('TEST_CONTROL_SECRET'))
   }
})
