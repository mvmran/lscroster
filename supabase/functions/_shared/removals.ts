// Cancellation emails for people taken off a plan (issue #16), once their Undo
// message has closed. `assignment_removals` holds them; claiming one is what
// stops an Undo and a send from both winning. Called by cancel-assignment for
// the browser that removed them, and by reminders for the every-minute job.

import type { SupabaseClient } from 'npm:@supabase/supabase-js@2'
import { logEmail } from './email-log.ts'
import {
  fetchEmailPrefs,
  prefAllows,
  resolveRecipient,
  type PersonForRouting,
  type ResolvedRecipient,
} from './email-prefs.ts'
import { schedulingCancellationEmail } from './email-templates/scheduling.ts'
import { isEmailableActive, type AccountStatusPerson } from './person-status.ts'
import { sendEmailBatch } from './resend.ts'
import {
  formatPlanDateLong,
  formatStartTime,
  prefsUrl,
  timesLine,
} from './scheduling.ts'

interface RemovalRow {
  id: string
  attempts: number
  plan_id: string
  plan_date: string
  /** As they were: the plan, team or position may be gone by now. */
  details: {
    planTitle: string | null
    startTime: string | null
    serviceType: string
    team: string
    position: string
    times: { label: string; start_time: string }[]
  }
  people: PersonForRouting & AccountStatusPerson
}

export interface RemovalsResult {
  /** People emailed. */
  emailed: number
  /** Sends that failed and will be tried again. */
  waiting: number
  /** Email isn't set up on this instance, so there is nothing to try again. */
  notConfigured: number
}

/** Minutes until the next try: 5, 10, 20 … at most 6 hours. */
export const retryMinutes = (attempts: number) =>
  Math.min(360, 5 * 2 ** Math.max(0, attempts - 1))

/** Emails the removals named, or every one that is due. */
export async function sendRemovals(
  admin: SupabaseClient,
  ids: string[] | null,
): Promise<RemovalsResult> {
  const result: RemovalsResult = { emailed: 0, waiting: 0, notConfigured: 0 }
  const { data: claimed, error: claimError } = await admin.rpc('claim_assignment_removals', {
    p_ids: ids,
  })
  if (claimError) throw new Error(`Could not claim removals: ${claimError.message}`)
  const claimedRows = (claimed ?? []) as { id: string; attempts: number }[]
  if (claimedRows.length === 0) return result

  async function settle(id: string, values: Record<string, unknown>) {
    const { error } = await admin.from('assignment_removals').update(values).eq('id', id)
    if (error) console.error('Removal not settled:', id, error)
  }
  const finish = (id: string, emailed: boolean) =>
    settle(id, { finished_at: new Date().toISOString(), emailed })
  const retry = (row: { id: string; attempts: number }) => {
    result.waiting++
    return settle(row.id, {
      claimed_at: null,
      due_at: new Date(Date.now() + retryMinutes(row.attempts) * 60_000).toISOString(),
    })
  }

  const { data, error } = await admin
    .from('assignment_removals')
    .select(
      `id, attempts, plan_id, plan_date, details,
       people(id, first_name, last_name, email, additional_emails, status, auth_user_id, managed_by_person_id, managed_accepted_at)`,
    )
    .in('id', claimedRows.map((r) => r.id))
  const rows = (data ?? []) as unknown as RemovalRow[]
  const prefs = await fetchEmailPrefs(admin, rows.map((r) => r.people.id))
  // Nothing has been sent yet, so everything can wait for the next run.
  if (error || prefs.unreadable) {
    console.error('Removals unreadable:', error)
    await Promise.all(claimedRows.map(retry))
    return result
  }

  const { data: church } = await admin
    .from('church_settings')
    .select('name, email_from_name')
    .maybeSingle()
  const churchName = church?.name ?? 'LSCroster'
  const fromName = church?.email_from_name ?? churchName

  const outbound: { row: RemovalRow; to: string[]; subject: string; html: string }[] = []
  for (const row of rows) {
    const person = row.people
    let recipient: ResolvedRecipient | null = null
    try {
      if (isEmailableActive(person) && prefAllows(prefs, person.id, 'roster_emails')) {
        recipient = await resolveRecipient(admin, person, { strict: true })
      }
    } catch (e) {
      console.error(e)
      await retry(row)
      continue
    }
    if (!recipient) {
      await finish(row.id, false)
      continue
    }
    const email = schedulingCancellationEmail({
      churchName,
      recipientName: recipient.recipientName,
      onBehalfOf: recipient.onBehalfOf,
      prefsUrl: prefsUrl(person.id),
      planDateLong: formatPlanDateLong(row.plan_date),
      startTime: timesLine(row.details.times) ?? formatStartTime(row.details.startTime),
      serviceTypeName: row.details.serviceType,
      planTitle: row.details.planTitle,
      teamName: row.details.team,
      positionName: row.details.position,
    })
    outbound.push({ row, to: recipient.emails, ...email })
  }

  // The log points at the plan, so only at one that is still there.
  const { data: plans } = await admin
    .from('plans')
    .select('id')
    .in('id', outbound.map(({ row }) => row.plan_id))
  const planIds = new Set((plans ?? []).map((p) => p.id as string))

  const sent = await sendEmailBatch(
    outbound.map(({ to, subject, html }) => ({ to, subject, html, fromName })),
  )
  await Promise.all(
    outbound.map(async ({ row, to, subject }, i) => {
      const delivery = sent[i]
      if (delivery.sent) {
        result.emailed++
        await finish(row.id, true)
      } else if (delivery.reason === 'not_configured') {
        result.notConfigured++
        await finish(row.id, false)
      } else {
        await retry(row)
      }
      await logEmail(admin, {
        to,
        template: 'scheduling-cancellation',
        subject,
        result: delivery,
        personId: row.people.id,
        planId: planIds.has(row.plan_id) ? row.plan_id : null,
      })
    }),
  )
  return result
}
