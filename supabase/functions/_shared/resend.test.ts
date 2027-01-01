// One address Resend refuses must not stop anyone else's email, nor the same
// person's email to their main address.
import { assertEquals } from 'jsr:@std/assert@1'
import { sendEmail, sendEmailBatch } from './resend.ts'

const REFUSED = 'bad@refused.test'
type Sent = { to: string | string[] }

/** Runs `fn` against a stand-in Resend that refuses REFUSED; returns its calls. */
async function withResend(
  fn: () => Promise<void>,
  answer?: () => Promise<Response>,
): Promise<Sent[][]> {
  const calls: Sent[][] = []
  const realFetch = globalThis.fetch
  // Stubbed rather than set: the tests run without permission to touch env.
  const realEnvGet = Deno.env.get
  Deno.env.get = () => 'roster@church.test'
  globalThis.fetch = ((_url: string, init: RequestInit) => {
    const body = JSON.parse(init.body as string)
    const batch = Array.isArray(body)
    const emails: Sent[] = batch ? body : [body]
    calls.push(emails.map((e) => ({ to: e.to })))
    if (answer) return answer()
    const bad = emails.map((e) => [e.to].flat().includes(REFUSED))
    if (!batch) {
      return Promise.resolve(
        bad[0]
          ? new Response('invalid to', { status: 422 })
          : Response.json({ id: 'single' }),
      )
    }
    const headers = new Headers(init.headers)
    assertEquals(headers.get('x-batch-validation'), 'permissive')
    return Promise.resolve(
      Response.json({
        data: emails.flatMap((e, i) => (bad[i] ? [] : [{ id: `to ${[e.to].flat()[0]}` }])),
        errors: bad.flatMap((b, index) => (b ? [{ index, message: 'invalid to' }] : [])),
      }),
    )
  }) as typeof fetch
  try {
    await fn()
  } finally {
    globalThis.fetch = realFetch
    Deno.env.get = realEnvGet
  }
  return calls
}

const email = (to: string | string[]) => ({ to, subject: 's', html: 'h', fromName: 'f' })

Deno.test('sendEmailBatch: a refused additional address falls back to the main one', async () => {
  const calls = await withResend(async () => {
    const results = await sendEmailBatch([
      email(['a@x.test', REFUSED]),
      email(['b@x.test', 'c@x.test']),
      email(REFUSED),
      email('d@x.test'),
    ])
    assertEquals(results, [
      { sent: true, id: 'to a@x.test', onlyTo: 'a@x.test' },
      { sent: true, id: 'to b@x.test' },
      { sent: false, reason: 'provider_error', detail: 'invalid to' },
      { sent: true, id: 'to d@x.test' },
    ])
  })
  assertEquals(calls.length, 2)
  assertEquals(calls[1], [{ to: 'a@x.test' }])
})

Deno.test('sendEmail: a refused additional address falls back to the main one', async () => {
  await withResend(async () => {
    assertEquals(await sendEmail(email(['a@x.test', REFUSED])), {
      sent: true,
      id: 'single',
      onlyTo: 'a@x.test',
    })
  })
})

Deno.test('sendEmailBatch: no connection is a failed send for everyone, not a crash', async () => {
  await withResend(
    async () => {
      const results = await sendEmailBatch([email('a@x.test'), email('b@x.test')])
      assertEquals(results.map((r) => r.sent), [false, false])
    },
    () => Promise.reject(new TypeError('offline')),
  )
})
