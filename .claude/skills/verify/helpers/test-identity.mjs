#!/usr/bin/env node
import { spawnSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { createServerClient } from '@supabase/ssr'
import { createClient } from '@supabase/supabase-js'

const credentialsPath = process.env.S1_CREDENTIALS_FILE ?? '.local-supabase/credentials.json'
const credentials = JSON.parse(readFileSync(credentialsPath, 'utf8'))
const supabaseUrl = process.env.VERIFY_SUPABASE_URL ?? 'http://127.0.0.1:54321'
const admin = createClient(supabaseUrl, credentials.serviceKey, { auth: { persistSession: false } })

const usage = () => {
   console.error('Usage: node test-identity.mjs create [--url http://127.0.0.1:3108] [--no-github]')
   console.error('       node test-identity.mjs cleanup <userId>')
   process.exit(1)
}

const seedGithubIdentity = (id) => {
   const result = spawnSync(
      'container',
      [
         'exec',
         '--interactive',
         'editor-supabase-db',
         'psql',
         '-U',
         'postgres',
         '-d',
         'postgres',
         '-v',
         'ON_ERROR_STOP=1',
      ],
      {
         input: `insert into auth.identities (provider_id,user_id,identity_data,provider,created_at,updated_at) values ('${id}','${id}','{"sub":"${id}"}','github',now(),now());`,
         encoding: 'utf8',
      },
   )
   if (result.status !== 0) throw new Error('Could not seed local trusted GitHub identity fixture')
}

const create = async (rest) => {
   const url = rest.includes('--url') ? rest[rest.indexOf('--url') + 1] : 'http://127.0.0.1:3108'
   const github = !rest.includes('--no-github')
   const email = `${randomUUID()}@example.test`
   const password = randomUUID()
   const displayName = `Verify ${randomUUID().slice(0, 8)}`
   const created = await admin.auth.admin.createUser({
      email,
      password,
      email_confirm: true,
      user_metadata: { full_name: displayName },
   })
   if (created.error || !created.data.user) {
      console.error('Could not create test identity:', created.error?.message)
      process.exit(1)
   }
   const id = created.data.user.id
   try {
      if (github) seedGithubIdentity(id)
      const cookies = new Map()
      const client = createServerClient(supabaseUrl, credentials.anonKey, {
         cookies: {
            getAll: () => [...cookies].map(([name, value]) => ({ name, value })),
            setAll: (values) => {
               values.forEach(({ name, value }) => {
                  cookies.set(name, value)
               })
            },
         },
      })
      const signin = await client.auth.signInWithPassword({ email, password })
      if (signin.error)
         throw new Error(`Could not sign in test identity: ${signin.error.message}`)
      console.log(
         JSON.stringify({
            id,
            email,
            displayName,
            cookies: [...cookies].map(([name, value]) => ({ name, value, url })),
            cleanup: `node .claude/skills/verify/helpers/test-identity.mjs cleanup ${id}`,
         }),
      )
   } catch (error) {
      await admin.auth.admin.deleteUser(id)
      console.error(error instanceof Error ? error.message : String(error))
      process.exit(1)
   }
}

const cleanup = async (id) => {
   if (!id) usage()
   await admin.from('documents').delete().eq('owner_id', id)
   await admin.auth.admin.deleteUser(id)
   console.log(JSON.stringify({ cleaned: id }))
}

const [command, ...rest] = process.argv.slice(2)
if (command === 'create') await create(rest)
else if (command === 'cleanup') await cleanup(rest[0])
else usage()
