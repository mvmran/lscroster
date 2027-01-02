// Cron-driven scheduled emails, invoked hourly by pg_cron (see migration 0004).
// Secured by a shared secret header, not a JWT. Three idempotent jobs in one
// pass:
//   1. Nudge people who haven't answered a request after N days (new token).
//   2. Remind confirmed people N days before the service.
//   3. Email team-grant holders and admins an "upcoming roster status" digest.
// Each job fires during its configured hour in the church's timezone (issue
// #120: church_settings.nudge_hour / reminder_hour / roster_status_hour). The
// hourly schedule lands each correctly across timezones and DST. A
// `{ force, only }` body lets an admin trigger one job on
// demand (issue #117 "send now"), bypassing the hour gate. Every scheduled
// pass also prunes the projection API's request log (0072) and deletes files
// nothing has pointed at for a day (_shared/unlinked-files.ts).
//
// `{ only: 'removals' }` is the every-minute job's call for cancellation emails
// whose Undo message has closed (_shared/removals.ts); nothing else runs then.

import { serviceClient } from '../_shared/auth.ts'
import { jsonResponse } from '../_shared/cors.ts'
import {
  fetchEmailPrefs,
  prefAllows,
  resolveRecipient,
  type EmailPrefKey,
  type EmailPrefs,
} from '../_shared/email-prefs.ts'
import { logEmail } from '../_shared/email-log.ts'
import { pruneProjectionRequests } from '../_shared/projection-log.ts'
import { isEmailableActive } from '../_shared/person-status.ts'
import {
  schedulingReminderEmail,
  schedulingRequestEmail,
} from '../_shared/email-templates/scheduling.ts'
import { sendRemovals } from '../_shared/removals.ts'
import { sendEmailBatch } from '../_shared/resend.ts'
import { runRosterStatus } from '../_shared/roster-status.ts'
import {
  addDaysISO,
  appUrl,
  formatPlanDateLong,
  formatStartTime,
  hourInTimezone,
  planTimesLine,
  prefsUrl,
  randomToken,
  sha256Hex,
  todayInTimezone,
} from '../_shared/scheduling.ts'
import { sweepUnlinkedFiles } from '../_shared/unlinked-files.ts'

// Default send hours (church local time) if church_settings has none — kept in
// sync with the column defaults in migration 0030 (issue #120).
const DEFAULT_NUDGE_HOUR = 9
const DEFAULT_REMINDER_HOUR = 9
const DEFAULT_ROSTER_STATUS_HOUR = 20

type JobName = 'nudge' | 'reminder' | 'roster-status' | 'removals'

interface ReminderRow {
  id: string
  notified_at: string | null
  token_hash: string | null
  people: {
    id: string
    first_name: string
    last_name: string
    email: string | null
    additional_emails: string[]
    status: string
    auth_user_id: string | null
    managed_by_person_id: string | null
    managed_accepted_at: string | null
  }
  positions: { name: string }
  teams: { name: string }
  plans: {
    id: string
    date: string
    title: string | null
    start_time: string | null
    service_types: { name: string; default_start_time: string | null }
  }
}

Deno.serve(async (req) => {
  if (req.method !== 'POST') {
    return jsonResponse({ error: 'Method not allowed' }, 405)
  }
  const secret = Deno.env.get('CRON_SECRET')
  if (!secret) {
    return jsonResponse({ error: 'CRON_SECRET is not configured' }, 503)
  }
  if (req.headers.get('x-cron-secret') !== secret) {
    return jsonResponse({ error: 'Unauthorised' }, 401)
  }
  // `force` skips the send-hour gate; `only` runs a single job — both used by
  // the admin "send now" links (issue #117). The cron passes neither.
  const body = (await req.json().catch(() => ({}))) as {
    force?: boolean
    only?: JobName
  }

  const admin = serviceClient()
  if (body.only === 'removals') {
    try {
      return jsonResponse({ ok: true, ...(await sendRemovals(admin, null)) })
    } catch (e) {
      console.error('reminders: removals failed:', e)
      return jsonResponse({ error: 'Removals failed' }, 500)
    }
  }

  const { data: church } = await admin
    .from('church_settings')
    .select(
      'name, email_from_name, timezone, request_nudge_days, reminder_days_before, roster_status_weeks, nudge_hour, reminder_hour, roster_status_hour',
    )
    .maybeSingle()
  if (!church) return jsonResponse({ ok: true, skipped: 'no church settings' })

  const timezone = church.timezone || 'Australia/Sydney'
  const hour = hourInTimezone(timezone)
  const nudgeHour = church.nudge_hour ?? DEFAULT_NUDGE_HOUR
  const reminderHour = church.reminder_hour ?? DEFAULT_REMINDER_HOUR
  const rosterHour = church.roster_status_hour ?? DEFAULT_ROSTER_STATUS_HOUR
  const wants = (job: JobName) => !body.only || body.only === job
  const runNudge = wants('nudge') && (body.force || hour === nudgeHour)
  const runReminder = wants('reminder') && (body.force || hour === reminderHour)
  const runRoster =
    wants('roster-status') && (body.force || hour === rosterHour)

  // -- housekeeping: the projection API's request log (0072) -----------------
  // Every scheduled pass, whatever the hour; not an admin's "send now" for one
  // job. A failed prune is logged and retried next hour — it never holds up
  // the emails.
  let pruned = 0
  if (!body.only) {
    try {
      pruned = await pruneProjectionRequests(admin)
    } catch (e) {
      console.error('reminders: projection log prune failed:', e)
    }
  }

  // The same for files nothing points at, but last: storage can be slow, and the
  // emails only get this one hour.
  async function sweepFiles(): Promise<number> {
    if (body.only) return 0
    try {
      return await sweepUnlinkedFiles(admin)
    } catch (e) {
      console.error('reminders: unlinked files sweep failed:', e)
      return 0
    }
  }

  if (!runNudge && !runReminder && !runRoster) {
    return jsonResponse({
      ok: true,
      skipped: 'outside send hour',
      pruned,
      filesRemoved: await sweepFiles(),
    })
  }

  const today = todayInTimezone(timezone)
  const fromName = church.email_from_name ?? church.name
  const nudgeCutoff = new Date(
    Date.now() - church.request_nudge_days * 24 * 60 * 60 * 1000,
  ).toISOString()

  const selectColumns = `id, notified_at, token_hash,
    people(id, first_name, last_name, email, additional_emails, status, auth_user_id, managed_by_person_id, managed_accepted_at),
    positions(name), teams(name),
    plans!inner(id, date, title, start_time, service_types(name, default_start_time))`

  // Each pass prepares its emails (minting tokens / stamping idempotency
  // columns) first, then sends them in one Batch API call (issue #18). The DB
  // writes don't count against the Resend rate limit. A send that fails puts
  // the row back as it was (`restore`): the job retries it next time round, and
  // a nudge that never arrived doesn't take away the link the person holds.
  interface OutboundReminder {
    to: string[]
    subject: string
    html: string
    personId: string
    planId: string
    template: string
    assignmentId: string
    restore: Record<string, string | null>
  }

  // Sends a pass, restores the rows whose email failed, logs every attempt and
  // returns how many went out.
  async function sendPass(outbound: OutboundReminder[]): Promise<number> {
    const results = await sendEmailBatch(
      outbound.map((o) => ({
        to: o.to,
        subject: o.subject,
        html: o.html,
        fromName,
      })),
    )
    await Promise.all(
      outbound.map(async (o, idx) => {
        if (results[idx].sent) return
        const { data, error } = await admin
          .from('plan_assignments')
          .update(o.restore)
          .eq('id', o.assignmentId)
          .select('id')
        // Taken off the plan while it was going: the copy Undo puts back is in
        // assignment_removals.
        if (data?.length === 0) {
          const { error: removedError } = await admin.rpc('correct_removed_assignment', {
            p_id: o.assignmentId,
            p_values: o.restore,
          })
          if (removedError) console.error('Removed assignment not corrected:', removedError)
        }
        if (error) console.error('Restore after failed send failed:', error)
      }),
    )
    await Promise.all(
      outbound.map((o, idx) =>
        logEmail(admin, {
          to: o.to,
          template: o.template,
          subject: o.subject,
          result: results[idx],
          personId: o.personId,
          planId: o.planId,
        }),
      ),
    )
    return results.filter((r) => r.sent).length
  }

  // Resolves a row's recipient, honouring the person's email preference
  // (issue #87) and routing managed people to their manager (issue #89).
  // `prefs` is fetched once per pass for every row's person.
  function recipientFor(
    row: ReminderRow,
    prefs: Map<string, EmailPrefs>,
    prefKey: EmailPrefKey,
  ) {
    const person = row.people
    if (!isEmailableActive(person)) return null
    if (!prefAllows(prefs, person.id, prefKey)) return null
    return resolveRecipient(admin, person)
  }

  // The times line, read once per plan rather than once per person on it.
  const timesByPlan = new Map<string, Promise<string | null>>()
  function timesFor(plan: ReminderRow['plans']) {
    let times = timesByPlan.get(plan.id)
    if (!times) {
      times = planTimesLine(
        admin,
        plan.id,
        formatStartTime(plan.start_time ?? plan.service_types.default_start_time),
      )
      timesByPlan.set(plan.id, times)
    }
    return times
  }

  // -- nudges: pending, emailed at least nudge_days ago, never nudged --------
  // request_nudge_days = 0 disables the nudge job entirely (issue #88).
  const nudgeOutbound: OutboundReminder[] = []
  if (runNudge && church.request_nudge_days > 0) {
    const { data: nudgeRows } = await admin
      .from('plan_assignments')
      .select(selectColumns)
      .eq('status', 'pending')
      .not('notified_at', 'is', null)
      .lte('notified_at', nudgeCutoff)
      .is('nudged_at', null)
      .gte('plans.date', today)

    const rows = (nudgeRows ?? []) as unknown as ReminderRow[]
    const prefs = await fetchEmailPrefs(admin, rows.map((r) => r.people.id))
    for (const row of rows) {
      const recipient = await recipientFor(row, prefs, 'nudge_emails')
      if (!recipient) continue

      const token = randomToken()
      const { error } = await admin
        .from('plan_assignments')
        .update({
          token_hash: await sha256Hex(token),
          nudged_at: new Date().toISOString(),
        })
        .eq('id', row.id)
      if (error) {
        console.error('Nudge token update failed:', error)
        continue
      }

      const { subject, html } = schedulingRequestEmail({
        churchName: church.name,
        recipientName: recipient.recipientName,
        onBehalfOf: recipient.onBehalfOf,
        prefsUrl: prefsUrl(row.people.id),
        planDateLong: formatPlanDateLong(row.plans.date),
        startTime: await timesFor(row.plans),
        serviceTypeName: row.plans.service_types.name,
        planTitle: row.plans.title,
        teamName: row.teams.name,
        positionName: row.positions.name,
        respondUrl: `${appUrl()}/respond/${token}`,
        isNudge: true,
      })
      nudgeOutbound.push({
        to: recipient.emails,
        subject,
        html,
        personId: row.people.id,
        planId: row.plans.id,
        template: 'scheduling-nudge',
        assignmentId: row.id,
        restore: { token_hash: row.token_hash, nudged_at: null },
      })
    }
  }

  const nudged = await sendPass(nudgeOutbound)

  // -- reminders: confirmed, service within reminder_days_before -------------
  // reminder_days_before = 0 disables the reminder job entirely (issue #88).
  const reminderOutbound: OutboundReminder[] = []
  if (runReminder && church.reminder_days_before > 0) {
    const { data: reminderRows } = await admin
      .from('plan_assignments')
      .select(selectColumns)
      .eq('status', 'confirmed')
      .is('reminded_at', null)
      .gte('plans.date', today)
      .lte('plans.date', addDaysISO(today, church.reminder_days_before))

    const rows = (reminderRows ?? []) as unknown as ReminderRow[]
    const prefs = await fetchEmailPrefs(admin, rows.map((r) => r.people.id))
    for (const row of rows) {
      const recipient = await recipientFor(row, prefs, 'reminder_emails')
      if (!recipient) continue

      const { error } = await admin
        .from('plan_assignments')
        .update({ reminded_at: new Date().toISOString() })
        .eq('id', row.id)
      if (error) {
        console.error('Reminder update failed:', error)
        continue
      }

      const { subject, html } = schedulingReminderEmail({
        churchName: church.name,
        recipientName: recipient.recipientName,
        onBehalfOf: recipient.onBehalfOf,
        prefsUrl: prefsUrl(row.people.id),
        planDateLong: formatPlanDateLong(row.plans.date),
        startTime: await timesFor(row.plans),
        serviceTypeName: row.plans.service_types.name,
        planTitle: row.plans.title,
        teamName: row.teams.name,
        positionName: row.positions.name,
        appUrl: appUrl(),
      })
      reminderOutbound.push({
        to: recipient.emails,
        subject,
        html,
        personId: row.people.id,
        planId: row.plans.id,
        template: 'scheduling-reminder',
        assignmentId: row.id,
        restore: { reminded_at: null },
      })
    }
  }

  const reminded = await sendPass(reminderOutbound)

  // -- roster status: digest to Team Leaders/Viewers/admins (issue #117) ------
  // roster_status_weeks = 0 disables it. The whole job lives in a shared module.
  const rosterStatus =
    runRoster && church.roster_status_weeks > 0
      ? await runRosterStatus(admin, church, today)
      : 0

  return jsonResponse({
    ok: true,
    nudged,
    reminded,
    rosterStatus,
    pruned,
    filesRemoved: await sweepFiles(),
  })
})
