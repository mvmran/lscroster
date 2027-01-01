// Each address gets its own email: one Resend refuses must not stop anyone
// else's, and a dropped connection must neither crash a send nor repeat it.
import { assert, assertEquals } from 'jsr:@std/assert@1'
import { sendEmail, sendEmailBatch } from './resend.ts'

const REFUSED = 'bad@refused.test'
interface Call {
  to: string[]
  key: string | null
}

/** Runs `fn` against a stand-in Resend that refuses REFUSED; returns its calls. */
async function withResend(
  fn: () => Promise<void>,
  /** Answers call n instead, or undefined to let it through. */
  interrupt: (n: number) => Response | Error | undefined = () => undefined,
): Promise<Call[]> {
  const calls: Call[] = []
  const realFetch = globalThis.fetch
  // Stubbed rather than set: the tests run without permission to touch env.
  const realEnvGet = Deno.env.get
  Deno.env.get = () => 'roster@church.test'
  globalThis.fetch = ((_url: string, init: RequestInit) => {
    const body = JSON.parse(init.body as string)
    const headers = new Headers(init.headers)
    const to: string[] = [body].flat().map((e: { to: string }) => e.to)
    calls.push({ to, key: headers.get('idempotency-key') })
    const answer = interrupt(calls.length)
    if (answer instanceof Error) return Promise.reject(answer)
    if (answer) return Promise.resolve(answer)
    if (!Array.isArray(body)) return Promise.resolve(Response.json({ id: `to ${body.to}` }))
    assertEquals(headers.get('x-batch-validation'), 'permissive')
    return Promise.resolve(
      Response.json({
        data: to.flatMap((a) => (a === REFUSED ? [] : [{ id: `to ${a}` }])),
        errors: to.flatMap((a, index) =>
          a === REFUSED ? [{ index, message: 'invalid to' }] : [],
        ),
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
const sentTo = (to: string) => ({ sent: true as const, id: `to ${to}` })
const refused = { sent: false as const, reason: 'provider_error' as const, detail: 'invalid to' }

Deno.test('sendEmailBatch: an email per address, and a refused one costs only itself', async () => {
  const calls = await withResend(async () => {
    assertEquals(
      await sendEmailBatch([
        email(['a@x.test', REFUSED]),
        email([REFUSED, 'b@x.test']),
        email(REFUSED),
        email('c@x.test'),
      ]),
      [
        { ...sentTo('a@x.test'), copies: [sentTo('a@x.test'), refused] },
        { ...sentTo('b@x.test'), copies: [refused, sentTo('b@x.test')] },
        refused,
        sentTo('c@x.test'),
      ],
    )
  })
  assertEquals(calls.map((c) => c.to), [
    ['a@x.test', REFUSED, REFUSED, 'b@x.test', REFUSED, 'c@x.test'],
  ])
})

Deno.test("sendEmailBatch: a person's copies stay in one call of up to 100", async () => {
  const calls = await withResend(async () => {
    const results = await sendEmailBatch([
      ...Array.from({ length: 99 }, (_, i) => email(`p${i}@x.test`)),
      email(['a@x.test', 'b@x.test']),
    ])
    assertEquals(results.length, 100)
    assertEquals(results[99].copies?.length, 2)
  })
  assertEquals(calls.map((c) => c.to.length), [99, 2])
})

Deno.test('sendEmail: several addresses go as separate emails', async () => {
  const calls = await withResend(async () => {
    assert((await sendEmail(email(['a@x.test', 'b@x.test']))).sent)
  })
  assertEquals(calls.map((c) => c.to), [['a@x.test', 'b@x.test']])
})

Deno.test('a dropped connection is asked about again under the same key', async () => {
  const calls = await withResend(
    async () => {
      assertEquals(await sendEmailBatch([email('a@x.test')]), [sentTo('a@x.test')])
      assertEquals(await sendEmail(email('b@x.test')), sentTo('b@x.test'))
    },
    (n) =>
      n === 1
        ? new TypeError('connection reset')
        : n === 3
          ? new Response('still running', { status: 409 })
          : undefined,
  )
  assertEquals(calls.length, 4)
  assert(calls[0].key && calls[0].key === calls[1].key)
  assert(calls[2].key === calls[3].key && calls[2].key !== calls[0].key)
})

Deno.test('no connection at all is a failed send for everyone, not a crash', async () => {
  await withResend(
    async () => {
      const results = await sendEmailBatch([email(['a@x.test', 'b@x.test']), email('c@x.test')])
      assertEquals(results.map((r) => r.sent), [false, false])
    },
    () => new TypeError('offline'),
  )
})
