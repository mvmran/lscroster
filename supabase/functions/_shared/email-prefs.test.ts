// A failed preferences read must switch emails off, not on: treating it as "no
// rows" (all on) would email everyone who opted out.
import { assert, assertEquals } from 'jsr:@std/assert@1'
import type { SupabaseClient } from 'npm:@supabase/supabase-js@2'
import {
  fetchEmailPrefs,
  onePerInbox,
  type PersonForRouting,
  prefAllows,
  resolveRecipient,
} from './email-prefs.ts'

/** A client whose one query answers `result`. */
function clientAnswering(result: { data: unknown; error: unknown }): SupabaseClient {
  return {
    from: () => ({ select: () => ({ in: () => Promise.resolve(result) }) }),
  } as unknown as SupabaseClient
}

Deno.test('fetchEmailPrefs: an unreadable table answers every flag off', async () => {
  const prefs = await fetchEmailPrefs(
    clientAnswering({ data: null, error: { message: 'column does not exist' } }),
    ['p-1'],
  )
  assertEquals(prefs.unreadable, true)
  assert(!prefAllows(prefs, 'p-1', 'publish_emails'))
  assert(!prefAllows(prefs, 'p-1', 'setlist_emails'))
})

Deno.test('fetchEmailPrefs: no row still means every flag on', async () => {
  const prefs = await fetchEmailPrefs(clientAnswering({ data: [], error: null }), ['p-1'])
  assertEquals(prefs.unreadable, undefined)
  assert(prefAllows(prefs, 'p-1', 'publish_emails'))
})

const person = (over: Partial<PersonForRouting>): PersonForRouting => ({
  id: 'p-1',
  first_name: 'Mia',
  last_name: 'Lee',
  email: 'mia@church.test',
  additional_emails: [],
  managed_by_person_id: null,
  ...over,
})

/** A client whose one person lookup finds `manager`. */
function clientWithManager(manager: unknown): SupabaseClient {
  const found = { maybeSingle: () => Promise.resolve({ data: manager }) }
  return {
    from: () => ({ select: () => ({ eq: () => found }) }),
  } as unknown as SupabaseClient
}

const activeManager = {
  first_name: 'Ruth',
  email: 'ruth@church.test',
  additional_emails: ['ruth@work.test'],
  status: 'active',
  auth_user_id: 'u-1',
  managed_by_person_id: null,
  managed_accepted_at: null,
}

Deno.test('resolveRecipient: main address first, then the additional ones', async () => {
  const to = await resolveRecipient(
    clientWithManager(null),
    person({ additional_emails: ['MIA@church.test', 'mia@work.test'] }),
  )
  assertEquals(to?.emails, ['mia@church.test', 'mia@work.test'])
  assertEquals(to?.onBehalfOf, null)
})

Deno.test("resolveRecipient: a managed person's list joins the manager's main address", async () => {
  const child = person({
    email: null,
    managed_by_person_id: 'm-1',
    additional_emails: ['dad@home.test', 'ruth@church.test'],
  })
  const to = await resolveRecipient(clientWithManager(activeManager), child)
  assertEquals(to?.emails, ['ruth@church.test', 'dad@home.test'])
  assertEquals(to?.onBehalfOf, 'Mia Lee')
})

Deno.test('resolveRecipient: additional addresses alone reach nobody', async () => {
  const to = await resolveRecipient(
    clientWithManager(null),
    person({ email: null, additional_emails: ['mia@work.test'] }),
  )
  assertEquals(to, null)
})

Deno.test("onePerInbox: an additional address never costs its owner their own email", () => {
  const to = (emails: string[]) => ({ emails, recipientName: '', onBehalfOf: null })
  assertEquals(
    onePerInbox([
      to(['john@x.test', 'Mary@x.test']),
      to(['mary@x.test', 'shared@x.test']),
      to(['john@x.test', 'shared@x.test', 'new@x.test']),
    ]),
    [['john@x.test'], ['mary@x.test', 'shared@x.test'], ['new@x.test']],
  )
  assertEquals(onePerInbox([to(['a@x.test'])], ['A@x.test']), [[]])
})

Deno.test('resolveRecipient: strict throws when the managing member can’t be read', async () => {
  const failing = {
    from: () => ({
      select: () => ({
        eq: () => ({
          maybeSingle: () => Promise.resolve({ data: null, error: { message: 'timeout' } }),
        }),
      }),
    }),
  } as unknown as SupabaseClient
  const child: PersonForRouting = {
    id: 'c',
    first_name: 'Kim',
    last_name: 'Lee',
    email: null,
    additional_emails: [],
    managed_by_person_id: 'm',
  }
  assertEquals(await resolveRecipient(failing, child), null)
  let thrown = false
  try {
    await resolveRecipient(failing, child, { strict: true })
  } catch {
    thrown = true
  }
  assert(thrown)
})
