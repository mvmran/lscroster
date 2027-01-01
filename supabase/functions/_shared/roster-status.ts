// "Upcoming roster status" digest (issue #117). Gathers rostering progress for
// the upcoming N weeks and emails a per-recipient summary to everyone with a
// team grant (viewer, scheduler or manager — 0048) and to admins; a coordinator
// only qualifies through a grant. Each recipient's table is scoped to the teams
// they oversee, named in the intro; admins see every team.

import type { SupabaseClient } from 'npm:@supabase/supabase-js@2'
import { fetchEmailPrefs, prefAllows, resolveRecipient } from './email-prefs.ts'
import { fetchAll } from './fetch-all.ts'
import { isEmailableActive } from './person-status.ts'
import { logEmail } from './email-log.ts'
import {
  rosterStatusEmail,
  type RosterStatusRow,
} from './email-templates/roster-status.ts'
import { sendEmailBatch } from './resend.ts'
import { addDaysISO, appUrl, prefsUrl } from './scheduling.ts'

interface ChurchForRoster {
  name: string
  email_from_name: string | null
  timezone: string
  roster_status_weeks: number
}

interface PlanRow {
  id: string
  date: string
  service_type_id: string
}
interface TeamRow {
  id: string
  name: string
  sort_order: number
  service_type_teams: { service_type_id: string }[]
  positions: { id: string; min_count: number }[]
}
interface AssignmentRow {
  plan_id: string
  team_id: string
  position_id: string | null
  status: 'pending' | 'confirmed' | 'declined'
  notified_at: string | null
}
interface PersonRow {
  id: string
  first_name: string
  last_name: string
  email: string | null
  additional_emails: string[]
  status: string
  auth_user_id: string | null
  managed_by_person_id: string | null
  managed_accepted_at: string | null
  role: 'admin' | 'coordinator' | 'member'
}

/** Whole days between two 'yyyy-mm-dd' wall dates. */
function daysBetween(from: string, to: string): number {
  return Math.round(
    (Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86400000,
  )
}

/** A team serves a plan when it has no explicit service-type links (serves all)
 * or it's linked to this plan's service type — mirrors teamServesType() / the
 * leads_team_on_plan() SQL helper. */
function teamServesType(team: TeamRow, serviceTypeId: string): boolean {
  return (
    team.service_type_teams.length === 0 ||
    team.service_type_teams.some((st) => st.service_type_id === serviceTypeId)
  )
}

/**
 * Builds and sends the roster-status digest. Returns how many emails went out.
 * Safe to call when disabled (`roster_status_weeks === 0`) — it returns early.
 */
export async function runRosterStatus(
  admin: SupabaseClient,
  church: ChurchForRoster,
  today: string,
): Promise<number> {
  const weeks = church.roster_status_weeks
  if (weeks <= 0) return 0

  const end = addDaysISO(today, weeks * 7)
  const fromName = church.email_from_name ?? church.name

  const { data: plansData } = await admin
    .from('plans')
    .select('id, date, service_type_id')
    .gte('date', today)
    .lte('date', end)
    .order('date')
  const plans = (plansData ?? []) as PlanRow[]
  if (plans.length === 0) return 0
  const planIds = plans.map((p) => p.id)

  const [teamsRes, overridesRes, assignments, grantsRes] =
    await Promise.all([
      admin
        .from('teams')
        .select('id, name, sort_order, service_type_teams(service_type_id), positions(id, min_count)'),
      admin
        .from('plan_position_min_counts')
        .select('plan_id, position_id, min_count')
        .in('plan_id', planIds),
      // Paged: a few weeks of a busy roster passes max_rows, and a truncated
      // read would show plans as understaffed rather than fail.
      fetchAll<AssignmentRow>((from, to) =>
        admin
          .from('plan_assignments')
          .select('plan_id, team_id, position_id, status, notified_at')
          .in('plan_id', planIds)
          .order('id')
          .range(from, to),
      ),
      // Every grant level receives the digest (Decision D3) — viewer included.
      admin.from('team_grants').select('person_id, team_id'),
    ])

  const teams = (teamsRes.data ?? []) as TeamRow[]
  const teamById = new Map(teams.map((t) => [t.id, t]))
  const allTeamIds = new Set(teams.map((t) => t.id))

  // Effective min_count per (plan, position): the override if present, else the
  // team-wide positions.min_count (issue #110).
  const overrideByKey = new Map<string, number>()
  for (const o of overridesRes.data ?? []) {
    overrideByKey.set(`${o.plan_id}:${o.position_id}`, o.min_count as number)
  }

  // Per-person team scope from the grant tables.
  const teamsByPerson = new Map<string, Set<string>>()
  const addGrant = (rows: { person_id: string; team_id: string }[]) => {
    for (const r of rows) {
      const set = teamsByPerson.get(r.person_id) ?? new Set<string>()
      set.add(r.team_id)
      teamsByPerson.set(r.person_id, set)
    }
  }
  addGrant((grantsRes.data ?? []) as { person_id: string; team_id: string }[])

  // Recipients: every admin (all teams) plus everyone with a grant (their teams).
  const grantPersonIds = [...teamsByPerson.keys()]
  const { data: adminsData } = await admin
    .from('people')
    .select(
      'id, first_name, last_name, email, additional_emails, status, auth_user_id, managed_by_person_id, managed_accepted_at, role',
    )
    .eq('role', 'admin')
    .eq('status', 'active')
  const admins = ((adminsData ?? []) as PersonRow[]).filter(isEmailableActive)

  let grantPeople: PersonRow[] = []
  if (grantPersonIds.length > 0) {
    const { data } = await admin
      .from('people')
      .select(
        'id, first_name, last_name, email, additional_emails, status, auth_user_id, managed_by_person_id, managed_accepted_at, role',
      )
      .in('id', grantPersonIds)
      .eq('status', 'active')
    grantPeople = ((data ?? []) as PersonRow[]).filter(isEmailableActive)
  }

  // Dedup by person; admins get the all-teams scope regardless of any grants.
  const recipients = new Map<string, { person: PersonRow; isAdmin: boolean }>()
  for (const p of admins) recipients.set(p.id, { person: p, isAdmin: true })
  for (const p of grantPeople) {
    if (!recipients.has(p.id)) recipients.set(p.id, { person: p, isAdmin: false })
  }
  if (recipients.size === 0) return 0

  const prefs = await fetchEmailPrefs(admin, [...recipients.keys()])

  interface Outbound {
    to: string[]
    subject: string
    html: string
    personId: string
  }
  const outbound: Outbound[] = []

  for (const { person, isAdmin } of recipients.values()) {
    if (!prefAllows(prefs, person.id, 'roster_status_emails')) continue
    const scope = isAdmin ? allTeamIds : teamsByPerson.get(person.id) ?? new Set()
    if (scope.size === 0) continue

    const byDate = new Map<string, RosterStatusRow>()
    const rowFor = (date: string): RosterStatusRow => {
      let row = byDate.get(date)
      if (!row) {
        row = {
          date,
          daysUntil: daysBetween(today, date),
          unassigned: 0,
          unsent: 0,
          unconfirmed: 0,
          declined: 0,
          confirmed: 0,
        }
        byDate.set(date, row)
      }
      return row
    }

    // The teams these counts cover, named in the intro so a reader knows whose
    // roster it is: only those that add to a number — an unfilled slot or an
    // assignment — not every team that merely serves the service type.
    const coveredTeams = new Map<string, TeamRow>()
    for (const plan of plans) {
      const servingTeams = [...scope]
        .map((id) => teamById.get(id))
        .filter((t): t is TeamRow => !!t && teamServesType(t, plan.service_type_id))
      if (servingTeams.length === 0) continue

      const row = rowFor(plan.date)
      const planAssignments = assignments.filter(
        (a) => a.plan_id === plan.id && scope.has(a.team_id),
      )

      // (a) Unassigned = unfilled required slots across the serving teams'
      // positions. A non-declined assignment fills a slot.
      for (const team of servingTeams) {
        for (const pos of team.positions) {
          const effMin =
            overrideByKey.get(`${plan.id}:${pos.id}`) ?? pos.min_count
          const filled = planAssignments.filter(
            (a) => a.position_id === pos.id && a.status !== 'declined',
          ).length
          const unfilled = Math.max(0, effMin - filled)
          row.unassigned += unfilled
          if (unfilled > 0) coveredTeams.set(team.id, team)
        }
      }

      // (b)–(e) from the assignment statuses.
      for (const a of planAssignments) {
        const team = teamById.get(a.team_id)
        if (team) coveredTeams.set(team.id, team)
        if (a.status === 'confirmed') row.confirmed += 1
        else if (a.status === 'declined') row.declined += 1
        else if (a.notified_at) row.unconfirmed += 1
        else row.unsent += 1
      }
    }

    const rows = [...byDate.values()].sort((x, y) => x.date.localeCompare(y.date))
    const grandTotal = rows.reduce(
      (s, r) =>
        s + r.unassigned + r.unsent + r.unconfirmed + r.declined + r.confirmed,
      0,
    )
    if (rows.length === 0 || grandTotal === 0) continue

    const recipient = await resolveRecipient(admin, person)
    if (!recipient) continue

    const { subject, html } = rosterStatusEmail({
      churchName: church.name,
      recipientName: recipient.recipientName,
      onBehalfOf: recipient.onBehalfOf,
      prefsUrl: prefsUrl(person.id),
      weeks,
      teamNames: [...coveredTeams.values()]
        .sort((a, b) => a.sort_order - b.sort_order || a.name.localeCompare(b.name))
        .map((t) => t.name),
      rows,
      appUrl: appUrl(),
    })
    outbound.push({ to: recipient.emails, subject, html, personId: person.id })
  }

  if (outbound.length === 0) return 0

  const results = await sendEmailBatch(
    outbound.map((o) => ({ to: o.to, subject: o.subject, html: o.html, fromName })),
  )
  await Promise.all(
    outbound.map((o, idx) =>
      logEmail(admin, {
        to: o.to,
        template: 'roster-status',
        subject: o.subject,
        result: results[idx],
        personId: o.personId,
        planId: null,
      }),
    ),
  )
  return results.filter((r) => r.sent).length
}
