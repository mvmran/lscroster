// The sweep of files nothing points at.
//
//   deno test supabase/functions

import { assertEquals, assertRejects } from 'jsr:@std/assert@1'
import type { SupabaseClient } from 'npm:@supabase/supabase-js@2'
import { byBucket, sweepUnlinkedFiles } from './unlinked-files.ts'

const due = [
  { bucket_id: 'notices', name: 'a.pdf' },
  { bucket_id: 'photos', name: 'p/1.jpg' },
  { bucket_id: 'notices', name: 'b.pdf' },
]

function fake(rpc: { data: unknown; error: unknown }, refuses?: string) {
  const asked: Record<string, string[]> = {}
  const admin = {
    rpc: () => Promise.resolve(rpc),
    storage: {
      from: (bucket: string) => ({
        remove: (names: string[]) => {
          asked[bucket] = names
          return Promise.resolve(
            bucket === refuses
              ? { data: null, error: { message: 'no' } }
              : { data: names.map((name) => ({ name })), error: null },
          )
        },
      }),
    },
  }
  return { admin: admin as unknown as SupabaseClient, asked }
}

Deno.test('byBucket groups files by where they are', () => {
  assertEquals([...byBucket(due)], [
    ['notices', ['a.pdf', 'b.pdf']],
    ['photos', ['p/1.jpg']],
  ])
})

Deno.test('the sweep removes what is due and counts it', async () => {
  const { admin, asked } = fake({ data: due, error: null })
  assertEquals(await sweepUnlinkedFiles(admin), 3)
  assertEquals(asked, { notices: ['a.pdf', 'b.pdf'], photos: ['p/1.jpg'] })
})

Deno.test('one bucket refusing does not stop the others', async () => {
  const { admin } = fake({ data: due, error: null }, 'notices')
  assertEquals(await sweepUnlinkedFiles(admin), 1)
})

Deno.test('a list that cannot be read removes nothing, and says so', async () => {
  const { admin, asked } = fake({ data: null, error: { message: 'down' } })
  await assertRejects(() => sweepUnlinkedFiles(admin), Error, 'down')
  assertEquals(asked, {})
})
