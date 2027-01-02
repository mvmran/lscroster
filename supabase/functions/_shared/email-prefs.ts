// Per-person email preferences (issue #87) and managed-account email routing
// (issue #89), shared by every scheduling email function.

import { type SupabaseClient } from 'npm:@supabase/supabase-js@2'
import { isEmailableActive } from './person-status.ts'

export type EmailPrefKey =
  | 'roster_emails'
  | 'nudge_emails'
  | 'reminder_emails'
  | 'publish_emails'
  | 'roster_status_emails'
  | 'setlist_emails'

export interface EmailPrefs {
  roster_emails: boolean
  nudge_emails: boolean
  reminder_emails: boolean
  publish_emails: boolean
  roster_status_emails: boolean
  setlist_emails: boolean
}

const ALL_ON: EmailPrefs = {
  roster_emails: true,
  nudge_emails: true,
  reminder_emails: true,
  publish_emails: true,
  roster_status_emails: true,
  setlist_emails: true,
}

const ALL_OFF: EmailPrefs = {
  roster_emails: false,
  nudge_emails: false,
  reminder_emails: false,
  publish_emails: false,
  roster_status_emails: false,
  setlist_emails: false,
}

/**
 * Email preferences for a set of people. A person with no row has every flag
 * on (the default), so existing people opt into all email automatically.
 *
 * A read that fails answers every flag **off** for everyone asked about, so
 * nobody who switched an email off gets it anyway. Treating the failure as
 * "no rows" — every flag on — is exactly that: a function deployed before the
 * migration adding a column it selects (0071's setlist_emails) would email
 * everyone who opted out. The send goes quiet instead and the log says why;
 * `unreadable` lets a function someone pressed a button for say so instead.
 */
export type EmailPrefsMap = Map<string, EmailPrefs> & { unreadable?: true }

export async function fetchEmailPrefs(
  admin: SupabaseClient,
  personIds: string[],
): Promise<EmailPrefsMap> {
  const map: EmailPrefsMap = new Map<string, EmailPrefs>()
  const ids = [...new Set(personIds)]
  if (ids.length === 0) return map
  const { data, error } = await admin
    .from('person_email_prefs')
    .select(
      'person_id, roster_emails, nudge_emails, reminder_emails, publish_emails, roster_status_emails, setlist_emails',
    )
    .in('person_id', ids)
  if (error) {
    console.error('Email preferences unreadable; sending none they cover:', error)
    for (const id of ids) map.set(id, ALL_OFF)
    map.unreadable = true
    return map
  }
  for (const row of data ?? []) {
    map.set(row.person_id as string, {
      roster_emails: row.roster_emails as boolean,
      nudge_emails: row.nudge_emails as boolean,
      reminder_emails: row.reminder_emails as boolean,
      publish_emails: row.publish_emails as boolean,
      roster_status_emails: row.roster_status_emails as boolean,
      setlist_emails: row.setlist_emails as boolean,
    })
  }
  return map
}

/** Whether `personId` allows `key` emails (missing prefs ⇒ allowed). */
export function prefAllows(
  prefs: Map<string, EmailPrefs>,
  personId: string,
  key: EmailPrefKey,
): boolean {
  return (prefs.get(personId) ?? ALL_ON)[key]
}

export interface PersonForRouting {
  id: string
  first_name: string
  last_name: string
  email: string | null
  additional_emails: string[]
  managed_by_person_id: string | null
}

export interface ResolvedRecipient {
  /** Where it goes: the main address first, then the additional ones. */
  emails: string[]
  /** First name to greet — the manager's when on behalf, else the person's. */
  recipientName: string
  /** The managed person's full name when routed to a manager, else null. */
  onBehalfOf: string | null
}

/** `main`, then the additional addresses that aren't the same one again. */
export function withAdditional(main: string, additional: string[]): string[] {
  const key = main.toLowerCase()
  return [main, ...additional.filter((a) => a.toLowerCase() !== key)]
}

/**
 * The addresses each email should go to when one email per inbox is enough,
 * aligned with `recipients`; an empty list means it needn't be sent. An
 * additional address may be someone else's main one, and that person gets
 * their own email, not a copy of another's: main addresses are settled first.
 * `already` holds addresses this run has written to.
 */
export function onePerInbox(
  recipients: ResolvedRecipient[],
  already: string[] = [],
): string[][] {
  const seen = new Set(already.map((a) => a.toLowerCase()))
  const fresh = (address: string) => {
    const key = address.toLowerCase()
    if (seen.has(key)) return false
    seen.add(key)
    return true
  }
  const mains = recipients.map((r) => r.emails.slice(0, 1).filter(fresh))
  return recipients.map((r, i) => [...mains[i], ...r.emails.slice(1).filter(fresh)])
}

/**
 * Where a person's scheduling email should go. Their own address if they have
 * one; otherwise their managing member's address (issue #89) so a parent can
 * answer for a child without an email of their own. Returns null when neither
 * has a usable address. The person's own additional addresses are added either
 * way; the managing member's aren't, as they can add any they want to the
 * person they manage.
 *
 * A managing member who can't be read counts as none, unless `strict`: then it
 * throws, for a caller that can try again later.
 */
export async function resolveRecipient(
  admin: SupabaseClient,
  person: PersonForRouting,
  { strict = false } = {},
): Promise<ResolvedRecipient | null> {
  if (person.email) {
    return {
      emails: withAdditional(person.email, person.additional_emails),
      recipientName: person.first_name,
      onBehalfOf: null,
    }
  }
  if (person.managed_by_person_id) {
    const { data: manager, error } = await admin
      .from('people')
      .select('first_name, email, status, auth_user_id, managed_by_person_id, managed_accepted_at')
      .eq('id', person.managed_by_person_id)
      .maybeSingle()
    if (error && strict) throw new Error(`Managing member unreadable: ${error.message}`)
    if (manager?.email && isEmailableActive(manager)) {
      return {
        emails: withAdditional(manager.email as string, person.additional_emails),
        recipientName: manager.first_name as string,
        onBehalfOf: `${person.first_name} ${person.last_name}`.trim(),
      }
    }
  }
  return null
}
