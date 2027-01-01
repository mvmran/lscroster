// Shared Resend sender. All Edge Functions send email through this helper so
// the API key, from-address handling and rate limiting live in one place.
//
// Resend throttles the email API at 2 requests/second (issue #18). Every
// outbound call therefore passes through `rateLimit`, which spaces successive
// requests apart. Bulk sends use the Batch API (`sendEmailBatch`, up to 100
// emails per HTTP call) so a roster email-out is one or two rate-limited calls
// instead of dozens.

interface SendEmailParams {
  /** One address, or several for one person: the first is their main one. */
  to: string | string[]
  subject: string
  html: string
  /** Display name for the From header, e.g. the church name. */
  fromName: string
}

export type SendEmailResult =
  /** `onlyTo`: Resend refused one of several addresses, so only this one got it. */
  | { sent: true; id: string; onlyTo?: string }
  | { sent: false; reason: 'not_configured' }
  | { sent: false; reason: 'provider_error'; detail: string }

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

/** The same email to the main address alone, when there was more than one. */
function mainAddressOnly(item: SendEmailParams): (SendEmailParams & { to: string }) | null {
  return Array.isArray(item.to) && item.to.length > 1 ? { ...item, to: item.to[0] } : null
}

export async function sendEmail(item: SendEmailParams): Promise<SendEmailResult> {
  const { to, subject, html, fromName } = item
  const creds = credentials()
  if (!creds) return { sent: false, reason: 'not_configured' }

  await rateLimit()
  // No connection is a failed send like any other: callers log it and carry on.
  let response: Response
  try {
    response = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${creds.apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        from: `${fromName} <${creds.emailFrom}>`,
        to,
        subject,
        html,
      }),
    })
  } catch (error) {
    console.error('Resend unreachable:', error)
    return { sent: false, reason: 'provider_error', detail: 'could not reach Resend' }
  }

  if (!response.ok) {
    const detail = await response.text()
    console.error('Resend error:', response.status, detail)
    // An additional address Resend won't take mustn't cost the person the email.
    const retry = response.status === 422 ? mainAddressOnly(item) : null
    if (retry) {
      const result = await sendEmail(retry)
      return result.sent ? { ...result, onlyTo: retry.to } : result
    }
    return { sent: false, reason: 'provider_error', detail }
  }

  const { id } = (await response.json()) as { id: string }
  return { sent: true, id }
}

/** Resend's Batch API accepts at most 100 emails per request. */
const BATCH_LIMIT = 100

/**
 * Send many emails through Resend's Batch API (issue #18): up to 100 per HTTP
 * call, each call rate-limited like a single send. Returns one result per input
 * item, in the same order, so callers can log each attempt individually.
 *
 * Permissive validation: people type their own additional addresses, and by
 * default one that Resend refuses fails all 100 emails in the call. An email
 * refused that way is tried again to the person's main address alone.
 */
export async function sendEmailBatch(
  items: SendEmailParams[],
): Promise<SendEmailResult[]> {
  if (items.length === 0) return []
  const creds = credentials()
  if (!creds) return items.map(() => ({ sent: false, reason: 'not_configured' }))

  const results: SendEmailResult[] = []
  const retries: { index: number; item: SendEmailParams & { to: string } }[] = []
  for (let i = 0; i < items.length; i += BATCH_LIMIT) {
    const chunk = items.slice(i, i + BATCH_LIMIT)
    await rateLimit()
    // No connection is a failed send, not a crash: callers put back what they
    // stamped beforehand only when they get a result.
    let response: Response
    try {
      response = await fetch('https://api.resend.com/emails/batch', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${creds.apiKey}`,
          'Content-Type': 'application/json',
          'x-batch-validation': 'permissive',
        },
        body: JSON.stringify(
          chunk.map((item) => ({
            from: `${item.fromName} <${creds.emailFrom}>`,
            to: item.to,
            subject: item.subject,
            html: item.html,
          })),
        ),
      })
    } catch (error) {
      console.error('Resend unreachable:', error)
      for (const _item of chunk) {
        results.push({
          sent: false,
          reason: 'provider_error',
          detail: 'could not reach Resend',
        })
      }
      continue
    }

    if (!response.ok) {
      const detail = await response.text()
      console.error('Resend batch error:', response.status, detail)
      for (const _item of chunk) {
        results.push({ sent: false, reason: 'provider_error', detail })
      }
      continue
    }

    // Resend returns { data: [{ id }, ...], errors: [{ index, message }, ...] }:
    // the ids in request order, without the refused emails (read either way).
    const body = (await response.json()) as {
      data?: { id: string }[]
      errors?: { index: number; message: string }[]
    }
    const ids = body.data ?? []
    const refused = new Map((body.errors ?? []).map((e) => [e.index, e.message]))
    const aligned = ids.length === chunk.length
    let next = 0
    chunk.forEach((item, idx) => {
      const refusal = refused.get(idx)
      if (refusal !== undefined) {
        console.error('Resend refused an email:', refusal)
        const retry = mainAddressOnly(item)
        if (retry) retries.push({ index: results.length, item: retry })
        results.push({ sent: false, reason: 'provider_error', detail: refusal })
        return
      }
      const id = ids[aligned ? idx : next++]?.id
      results.push(
        id
          ? { sent: true, id }
          : {
              sent: false,
              reason: 'provider_error',
              detail: 'missing id in batch response',
            },
      )
    })
  }

  if (retries.length > 0) {
    const retried = await sendEmailBatch(retries.map((r) => r.item))
    retries.forEach(({ index, item }, i) => {
      const result = retried[i]
      results[index] = result.sent ? { ...result, onlyTo: item.to } : result
    })
  }
  return results
}
