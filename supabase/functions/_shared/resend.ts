// Shared Resend sender. All Edge Functions send email through this helper so
// the API key, from-address handling and rate limiting live in one place.
//
// Resend throttles the email API at 2 requests/second (issue #18). Every
// outbound call therefore passes through `rateLimit`, which spaces successive
// requests apart. Bulk sends use the Batch API (`sendEmailBatch`, up to 100
// emails per HTTP call) so a roster email-out is one or two rate-limited calls
// instead of dozens.

interface SendEmailParams {
  /**
   * One address, or several for one person: the main one first. Each address
   * gets its own email, so nobody reads the others in the To line and one that
   * Resend refuses costs only itself.
   */
  to: string | string[]
  subject: string
  html: string
  /** Display name for the From header, e.g. the church name. */
  fromName: string
}

type Delivery =
  | { sent: true; id: string }
  | { sent: false; reason: 'not_configured' }
  | { sent: false; reason: 'provider_error'; detail: string }

/**
 * For several addresses, `sent` means at least one got it (a link in it is in
 * someone's hands), and `copies` says how each went, in the order of `to`.
 */
export type SendEmailResult = Delivery & { copies?: Delivery[] }

// Resend allows 2 requests/second. Space successive calls ~550ms apart (a touch
// over the 500ms floor for headroom) so we never trip the limit, even when a
// few function invocations share a warm isolate. Slots are reserved
// synchronously, so concurrent callers each wait for a distinct turn.
const MIN_INTERVAL_MS = 550
let nextSlotAt = 0

async function rateLimit(): Promise<void> {
  const now = Date.now()
  const startAt = Math.max(now, nextSlotAt)
  nextSlotAt = startAt + MIN_INTERVAL_MS
  const wait = startAt - now
  if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait))
}

function credentials(): { emailFrom: string; apiKey: string } | null {
  const emailFrom = Deno.env.get('EMAIL_FROM')
  const apiKey = Deno.env.get('RESEND_API_KEY')
  if (!emailFrom || !apiKey) return null
  return { emailFrom, apiKey }
}

/** How long to wait before asking again after no answer. */
const RETRY_DELAYS_MS = [1000, 3000]

/**
 * One rate-limited call. No answer doesn't mean nothing was sent: the connection
 * can drop after Resend took the emails. So it asks again with the same
 * Idempotency-Key, which answers for the first attempt instead of sending twice
 * (409 while that attempt is still running). Null when Resend can't be reached.
 */
async function post(
  path: string,
  apiKey: string,
  payload: unknown,
  headers: Record<string, string> = {},
): Promise<{ ok: boolean; status: number; text: string } | null> {
  const idempotencyKey = crypto.randomUUID()
  for (let attempt = 0; ; attempt++) {
    await rateLimit()
    const last = attempt === RETRY_DELAYS_MS.length
    try {
      const response = await fetch(`https://api.resend.com${path}`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${apiKey}`,
          'Content-Type': 'application/json',
          'Idempotency-Key': idempotencyKey,
          ...headers,
        },
        body: JSON.stringify(payload),
      })
      const text = await response.text()
      if (response.status !== 409 || last) {
        return { ok: response.ok, status: response.status, text }
      }
    } catch (error) {
      console.error('Resend unreachable:', error)
      if (last) return null
    }
    await new Promise((resolve) => setTimeout(resolve, RETRY_DELAYS_MS[attempt]))
  }
}

const UNREACHABLE: Delivery = {
  sent: false,
  reason: 'provider_error',
  detail: 'could not reach Resend',
}

export async function sendEmail(item: SendEmailParams): Promise<SendEmailResult> {
  if (Array.isArray(item.to)) return (await sendEmailBatch([item]))[0]
  const creds = credentials()
  if (!creds) return { sent: false, reason: 'not_configured' }

  const response = await post('/emails', creds.apiKey, {
    from: `${item.fromName} <${creds.emailFrom}>`,
    to: item.to,
    subject: item.subject,
    html: item.html,
  })
  if (!response) return UNREACHABLE
  if (!response.ok) {
    console.error('Resend error:', response.status, response.text)
    return { sent: false, reason: 'provider_error', detail: response.text }
  }
  const { id } = JSON.parse(response.text) as { id: string }
  return { sent: true, id }
}

/** Resend's Batch API accepts at most 100 emails per request. */
const BATCH_LIMIT = 100

type Copy = Omit<SendEmailParams, 'to'> & { to: string }

/**
 * Send many emails through Resend's Batch API (issue #18): up to 100 per HTTP
 * call, each call rate-limited like a single send. Returns one result per input
 * item, in the same order, so callers can log each attempt individually.
 */
export async function sendEmailBatch(
  items: SendEmailParams[],
): Promise<SendEmailResult[]> {
  if (items.length === 0) return []
  const creds = credentials()

  // One email per address. A person's copies stay in one call, so a call that
  // fails can't leave them with only some of them.
  const chunks: Copy[][] = [[]]
  for (const item of items) {
    const copies = [item.to].flat().map((to) => ({ ...item, to }))
    if (chunks[chunks.length - 1].length + copies.length > BATCH_LIMIT) chunks.push([])
    chunks[chunks.length - 1].push(...copies)
  }

  const deliveries: Delivery[] = []
  for (const chunk of chunks) {
    deliveries.push(
      ...(creds
        ? await sendChunk(chunk, creds)
        : chunk.map((): Delivery => ({ sent: false, reason: 'not_configured' }))),
    )
  }

  let next = 0
  return items.map((item) => {
    if (!Array.isArray(item.to)) return deliveries[next++]
    const copies = deliveries.slice(next, (next += item.to.length))
    return { ...(copies.find((c) => c.sent) ?? copies[0]), copies }
  })
}

async function sendChunk(
  chunk: Copy[],
  creds: { emailFrom: string; apiKey: string },
): Promise<Delivery[]> {
  // Permissive: people type their own additional addresses, and by default one
  // that Resend refuses fails every email in the call.
  const response = await post(
    '/emails/batch',
    creds.apiKey,
    chunk.map((copy) => ({
      from: `${copy.fromName} <${creds.emailFrom}>`,
      to: copy.to,
      subject: copy.subject,
      html: copy.html,
    })),
    { 'x-batch-validation': 'permissive' },
  )
  if (!response) return chunk.map(() => UNREACHABLE)
  if (!response.ok) {
    console.error('Resend batch error:', response.status, response.text)
    return chunk.map(() => ({
      sent: false,
      reason: 'provider_error',
      detail: response.text,
    }))
  }

  // Resend returns { data: [{ id }, ...], errors: [{ index, message }, ...] }:
  // the ids in request order, without the refused emails (read either way).
  const body = JSON.parse(response.text) as {
    data?: ({ id?: string } | null)[]
    errors?: { index: number; message: string }[]
  }
  const ids = body.data ?? []
  const refused = new Map((body.errors ?? []).map((e) => [e.index, e.message]))
  const aligned = ids.length === chunk.length
  let next = 0
  return chunk.map((_copy, idx): Delivery => {
    const refusal = refused.get(idx)
    if (refusal !== undefined) {
      console.error('Resend refused an email:', refusal)
      return { sent: false, reason: 'provider_error', detail: refusal }
    }
    const id = ids[aligned ? idx : next++]?.id
    return id
      ? { sent: true, id }
      : { sent: false, reason: 'provider_error', detail: 'missing id in batch response' }
  })
}
