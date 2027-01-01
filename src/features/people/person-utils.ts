import type { PersonFormValues } from '@/features/people/person-form'
import { formatPhone } from '@/features/people/phone-utils'
import type { Person } from '@/features/people/use-people'
import type { Enums, TablesInsert } from '@/types/database'

export function fullName(person: Pick<Person, 'first_name' | 'last_name'>) {
  return `${person.first_name} ${person.last_name}`.trim()
}

export function initials(person: Pick<Person, 'first_name' | 'last_name'>) {
  return `${person.first_name[0] ?? ''}${person.last_name[0] ?? ''}`.toUpperCase()
}

export const ROLE_LABELS: Record<Enums<'app_role'>, string> = {
  admin: 'Admin',
  coordinator: 'Coordinator',
  member: 'Member',
}

/** Also the limit in tidy_additional_emails() (20270101010000). */
export const MAX_ADDITIONAL_EMAILS = 5

/** Which additional addresses repeat the primary one, or an earlier one. */
export function repeatedEmailIndexes(primary: string, additional: string[]): number[] {
  const seen = new Set([primary.trim().toLowerCase()])
  return additional.flatMap((address, index) => {
    const key = address.trim().toLowerCase()
    if (!key) return []
    if (seen.has(key)) return [index]
    seen.add(key)
    return []
  })
}

/** Every address this viewer may see, the primary one first. */
export function allEmails(person: Pick<Person, 'email' | 'additional_emails'>): string[] {
  return [...(person.email ? [person.email] : []), ...person.additional_emails]
}

export const ROLES = ['admin', 'coordinator', 'member'] as const

/**
 * Display-only account state for the People screen (issue #43):
 * - `inactive` — archived record (hidden from the directory by default)
 * - `pending`  — active record with no sign-in access yet; needs an email
 *   invite (the common state straight after a bulk CSV import), or a managing
 *   member who hasn't confirmed yet (issue #89)
 * - `active`   — active record with a login, or a confirmed managing member
 */
export type AccountStatus = 'active' | 'pending' | 'inactive'

export const ACCOUNT_STATUS_LABELS: Record<AccountStatus, string> = {
  active: 'Active',
  pending: 'Pending',
  inactive: 'Inactive',
}

export function accountStatus(
  person: Pick<
    Person,
    'status' | 'auth_user_id' | 'managed_by_person_id' | 'managed_accepted_at'
  >,
): AccountStatus {
  if (person.status === 'inactive') return 'inactive'
  if (person.auth_user_id) return 'active'
  // A managed person is active once their manager has confirmed (issue #89).
  if (person.managed_by_person_id && person.managed_accepted_at) return 'active'
  return 'pending'
}

export function personToFormValues(person: Person): PersonFormValues {
  return {
    firstName: person.first_name,
    lastName: person.last_name,
    email: person.email ?? '',
    additionalEmails: person.additional_emails.map((value) => ({ value })),
    additionalEmailsAtOpen: person.additional_emails,
    phone: person.phone ?? '',
    birthday: person.birthday ?? '',
    sex: person.sex ?? '',
    notes: person.notes ?? '',
    role: person.role,
  }
}

export function formValuesToPerson(
  values: PersonFormValues,
): TablesInsert<'people'> {
  const additional = values.additionalEmails.map((e) => e.value).filter(Boolean)
  return {
    first_name: values.firstName,
    last_name: values.lastName,
    email: values.email || null,
    // Left out unless edited here, so saving a phone number can't put back a list
    // someone else has changed since the form opened.
    ...(additional.join() !== values.additionalEmailsAtOpen.join() && {
      additional_emails: additional,
    }),
    phone: formatPhone(values.phone) || null,
    birthday: values.birthday || null,
    sex: values.sex || null,
    notes: values.notes || null,
    role: values.role,
  }
}
