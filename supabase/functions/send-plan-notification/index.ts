// Emails a full plan summary to everyone scheduled on a plan (issue #17),
// triggered on publish. Needs publish_plans (admins and coordinators hold it). Each person is
// emailed once even if they fill several positions; declined people are skipped.
// Every admin not on the plan gets a copy (0071), subject to their preferences.

import { z } from 'npm:zod@4'
import { callerHasPermission, getCallerPerson, serviceClient } from '../_shared/auth.ts'
import { corsHeaders, jsonResponse } from '../_shared/cors.ts'
import {
  fetchEmailPrefs,
  onePerInbox,
  prefAllows,
  resolveRecipient,
  type ResolvedRecipient,
} from '../_shared/email-prefs.ts'
import { logEmail } from '../_shared/email-log.ts'
import { isEmailableActive } from '../_shared/person-status.ts'
import { planNotificationEmail } from '../_shared/email-templates/plan-notification.ts'
import { sendEmailBatch } from '../_shared/resend.ts'
import {
  appUrl,
  clockFromBase,
  formatDurationSeconds,
  formatPlanDateLong,
  formatStartTime,
  prefsUrl,
} from '../_shared/scheduling.ts'

const requestSchema = z.object({
  planId: z.uuid(),
})

interface AssignmentRow {
  status: string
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
  teams: { id: string; name: string; sort_order: number }
  positions: { name: string; sort_order: number }
}

interface ItemRow {
  kind: 'header' | 'song' | 'item'
  title: string
  arrangement_id: string | null
  key_override: string | null
  length_seconds: number
  description: string | null
  sort_order: number
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: corsHeaders })
  }
  if (req.method !== 'POST') {
    return jsonResponse({ error: 'Method not allowed' }, 405)
  }

  const admin = serviceClient()
  const caller = await getCallerPerson(req, admin)
  if (!caller) return jsonResponse({ error: 'Not authenticated' }, 401)
  if (!(await callerHasPermission(admin, caller, 'publish_plans'))) {
    return jsonResponse({ error: 'You do not have permission to publish plans' }, 403)
  }

  const parsed = requestSchema.safeParse(await req.json().catch(() => null))
  if (!parsed.success) return jsonResponse({ error: 'Invalid request' }, 400)
  const { planId } = parsed.data

  const { data: plan } = await admin
    .from('plans')
    .select(
      'id, date, title, start_time, service_type_id, service_types(name, default_start_time, end_time)',
    )
    .eq('id', planId)
    .maybeSingle()
  if (!plan) return jsonResponse({ error: 'Plan not found' }, 404)

  const serviceType = plan.service_types as unknown as {
    name: string
    default_start_time: string | null
    end_time: string | null
  }

  const { data: church } = await admin
    .from('church_settings')
    .select('name, address, email_from_name, notify_on_publish')
    .maybeSingle()
  // Master switch: an admin can disable publish emails church-wide (issue #88).
  if (church && church.notify_on_publish === false) {
    return jsonResponse({ ok: true, sent: 0, skipped: [] })
  }
  const churchName = church?.name ?? 'LSCroster'
  const fromName = church?.email_from_name ?? churchName

  // -- the plan's labelled times -------------------------------------------
  const { data: timeRows } = await admin
    .from('plan_times')
    .select('label, start_time, sort_order')
    .eq('plan_id', planId)
  const times = (timeRows ?? [])
    .sort((a, b) => a.sort_order - b.sort_order || a.start_time.localeCompare(b.start_time))
    .map((t) => ({ label: t.label as string, time: formatStartTime(t.start_time) }))

  // -- order of service + songs --------------------------------------------
  const { data: itemRows } = await admin
    .from('plan_items')
    .select('kind, title, arrangement_id, key_override, length_seconds, description, sort_order')
    .eq('plan_id', planId)
  const items = ((itemRows ?? []) as ItemRow[]).sort(
    (a, b) => a.sort_order - b.sort_order,
  )

  // Key/BPM/meter come straight off the item's arrangement (#130).
  const arrangementIds = [
    ...new Set(items.filter((i) => i.arrangement_id).map((i) => i.arrangement_id!)),
  ]
  const arrangementById = new Map<
    string,
    { song_key: string | null; bpm: number | null; meter: string | null }
  >()
  if (arrangementIds.length > 0) {
    const { data: arrRows } = await admin
      .from('song_arrangements')
      .select('id, song_key, bpm, meter')
      .in('id', arrangementIds)
    for (const a of arrRows ?? []) {
      arrangementById.set(a.id as string, {
        song_key: a.song_key,
        bpm: a.bpm,
        meter: a.meter,
      })
    }
  }

  // The plan's own start-time override wins over the service-type default.
  const planStartOverride = (plan as { start_time: string | null }).start_time
  const start = planStartOverride ?? serviceType.default_start_time
  let offset = 0
  const order = items.map((item) => {
    const isHeader = item.kind === 'header'
    const time = isHeader ? null : clockFromBase(start, offset)
    offset += item.length_seconds
    return {
      time,
      title: item.title,
      isHeader,
      detail: item.description,
    }
  })
  const totalSeconds = offset
  const durationLabel = formatDurationSeconds(totalSeconds)
  const startTime = formatStartTime(start)
  // With an overridden start, the service-type end no longer lines up, so fall
  // back to the order-of-service-derived end.
  const endTime =
    serviceType.end_time && !planStartOverride
      ? formatStartTime(serviceType.end_time)
      : clockFromBase(start, totalSeconds)

  const songs = items
    .filter((i) => i.kind === 'song')
    .map((i) => {
      const arrangement = i.arrangement_id
        ? arrangementById.get(i.arrangement_id)
        : undefined
      return {
        title: i.title,
        key: i.key_override ?? arrangement?.song_key ?? null,
        bpm: arrangement?.bpm ?? null,
        meter: arrangement?.meter ?? null,
      }
    })

  // -- who's serving (grouped by team) + recipient list --------------------
  const [{ data: assignmentRows }, { data: adminRows }] = await Promise.all([
    admin
      .from('plan_assignments')
      .select(
        'status, people(id, first_name, last_name, email, additional_emails, status, auth_user_id, managed_by_person_id, managed_accepted_at), teams(id, name, sort_order), positions(name, sort_order)',
      )
      .eq('plan_id', planId)
      .neq('status', 'declined'),
    // Admins get a copy of every published plan (0071), read alongside.
    admin
      .from('people')
      .select(
        'id, first_name, last_name, email, additional_emails, status, auth_user_id, managed_by_person_id, managed_accepted_at',
      )
      .eq('role', 'admin')
      .eq('status', 'active'),
  ])
  const assignments = (assignmentRows ?? []) as unknown as AssignmentRow[]

  // Teams follow the plan's service type's stored order (service_type_teams
  // .sort_order), matching the plan page — not the team's global sort_order,
  // which fell back to alphabetical (issue #129). Teams that serve every service
  // type (no join row) fall after, keeping their global order — mirrors the
  // frontend `serviceTypeTeamSort`.
  const { data: stTeamRows } = await admin
    .from('service_type_teams')
    .select('team_id, sort_order')
    .eq('service_type_id', plan.service_type_id)
  const serviceTypeTeamSort = new Map<string, number>(
    (stTeamRows ?? []).map((r) => [r.team_id as string, r.sort_order as number]),
  )
  const teamSortKey = (id: string, globalSort: number) =>
    serviceTypeTeamSort.has(id) ? serviceTypeTeamSort.get(id)! : 1_000_000 + globalSort

  const teamMap = new Map<
    string,
    { id: string; name: string; sort_order: number; members: { position: string; positionSort: number; name: string }[] }
  >()
  for (const a of assignments) {
    const key = a.teams.id
    if (!teamMap.has(key)) {
      teamMap.set(key, {
        id: a.teams.id,
        name: a.teams.name,
        sort_order: a.teams.sort_order,
        members: [],
      })
    }
    teamMap.get(key)!.members.push({
      position: a.positions.name,
      positionSort: a.positions.sort_order,
      name: `${a.people.first_name} ${a.people.last_name}`.trim(),
    })
  }
  const teams = [...teamMap.values()]
    .sort(
      (a, b) =>
        teamSortKey(a.id, a.sort_order) - teamSortKey(b.id, b.sort_order) ||
        a.name.localeCompare(b.name),
    )
    .map((t) => ({
      name: t.name,
      members: t.members
        .sort((a, b) => a.positionSort - b.positionSort || a.name.localeCompare(b.name))
        .map((m) => ({ position: m.position, name: m.name })),
    }))

  const planDateLong = formatPlanDateLong(plan.date)

  // Recipients: one email per active person who hasn't opted out of publish
  // emails (issue #87). A person without their own address is routed to their
  // managing member (issue #89). Render each, then send in one Batch API call.
  const activePersonIds = assignments
    .filter((a) => isEmailableActive(a.people))
    .map((a) => a.people.id)
  // Admins not on the plan get a copy, worded as one (0071); "Published plans"
  // in their preferences switches it off, the same box that covers plans they
  // serve on. Not the admin who pressed Publish — they know.
  const scheduledIds = new Set(activePersonIds)
  const adminCopies = ((adminRows ?? []) as AssignmentRow['people'][]).filter(
    (p) => isEmailableActive(p) && !scheduledIds.has(p.id) && p.id !== caller.id,
  )
  const prefs = await fetchEmailPrefs(admin, [
    ...activePersonIds,
    ...adminCopies.map((p) => p.id),
  ])
  if (prefs.unreadable) {
    return jsonResponse(
      { error: 'Could not read email preferences, so nothing was sent. Try again shortly.' },
      503,
    )
  }

  const outbound: {
    personId: string
    emails: string[]
    firstName: string
    subject: string
    html: string
    adminCopy: boolean
  }[] = []
  const seen = new Set<string>()
  const recipients = [
    ...assignments.map((a) => ({ person: a.people, adminCopy: false })),
    ...adminCopies.map((person) => ({ person, adminCopy: true })),
  ]
  const reachable: {
    person: AssignmentRow['people']
    adminCopy: boolean
    recipient: ResolvedRecipient
  }[] = []
  for (const { person, adminCopy } of recipients) {
    if (!isEmailableActive(person) || seen.has(person.id)) continue
    seen.add(person.id)
    if (!prefAllows(prefs, person.id, 'publish_emails')) continue
    const recipient = await resolveRecipient(admin, person)
    if (recipient) reachable.push({ person, adminCopy, recipient })
  }
  // Everyone on the plan gets their own. Admins' copies are all the same, so one
  // per inbox — and none where a plan email already has it as a main address: an
  // admin who manages someone on the plan was sent it on that person's behalf.
  const copies = reachable.filter((r) => r.adminCopy)
  const copyInboxes = onePerInbox(
    copies.map((r) => r.recipient),
    reachable.filter((r) => !r.adminCopy).map((r) => r.recipient.emails[0]),
  )
  const copyEmails = new Map(copies.map((r, i) => [r.person.id, copyInboxes[i]]))
  for (const { person: p, adminCopy, recipient } of reachable) {
    const emails = copyEmails.get(p.id) ?? recipient.emails
    if (emails.length === 0) continue
    const { subject, html } = planNotificationEmail({
      churchName,
      churchAddress: church?.address ?? null,
      recipientName: recipient.recipientName,
      onBehalfOf: recipient.onBehalfOf,
      prefsUrl: prefsUrl(p.id),
      adminCopyPlanId: adminCopy ? planId : null,
      planDateLong,
      serviceTypeName: serviceType.name,
      planTitle: plan.title,
      startTime,
      endTime,
      durationLabel,
      times,
      teams,
      order,
      songs,
      appUrl: appUrl(),
    })
    outbound.push({
      personId: p.id,
      emails,
      firstName: recipient.recipientName,
      subject,
      html,
      adminCopy,
    })
  }

  const results = await sendEmailBatch(
    outbound.map((o) => ({
      to: o.emails,
      subject: o.subject,
      html: o.html,
      fromName,
    })),
  )

  await Promise.all(
    outbound.map((o, idx) =>
      logEmail(admin, {
        to: o.emails,
        template: 'plan-notification',
        subject: o.subject,
        result: results[idx],
        personId: o.personId,
        planId,
      }),
    ),
  )

  // `sent` counts the people on the plan; admins' copies are counted apart, so
  // "Notified 3 people" and "No one scheduled to notify" stay true.
  let sent = 0
  let adminCopiesSent = 0
  const skipped: { name: string; reason: string }[] = []
  outbound.forEach((o, idx) => {
    const result = results[idx]
    if (result.sent) {
      if (o.adminCopy) adminCopiesSent++
      else sent++
    } else {
      skipped.push({
        name: o.firstName,
        reason:
          result.reason === 'not_configured'
            ? 'email not configured'
            : 'email provider error',
      })
    }
  })

  return jsonResponse({ ok: true, sent, adminCopies: adminCopiesSent, skipped })
})
