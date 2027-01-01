import { describe, expect, it } from 'vitest'
import {
  accountStatus,
  allEmails,
  formValuesToPerson,
  personToFormValues,
  repeatedEmailIndexes,
} from '@/features/people/person-utils'
import type { Person } from '@/features/people/use-people'

type StatusInput = Parameters<typeof accountStatus>[0]

function person(over: Partial<StatusInput>): StatusInput {
  return {
    status: 'active',
    auth_user_id: null,
    managed_by_person_id: null,
    managed_accepted_at: null,
    ...over,
  }
}

describe('accountStatus', () => {
  it('is inactive when archived, regardless of access', () => {
    expect(accountStatus(person({ status: 'inactive', auth_user_id: 'u1' }))).toBe(
      'inactive',
    )
    expect(
      accountStatus(
        person({
          status: 'inactive',
          managed_by_person_id: 'm1',
          managed_accepted_at: '2026-01-01',
        }),
      ),
    ).toBe('inactive')
  })

  it('is active with a login of their own', () => {
    expect(accountStatus(person({ auth_user_id: 'u1' }))).toBe('active')
  })

  it('is pending when active but with no access yet', () => {
    expect(accountStatus(person({}))).toBe('pending')
  })

  // Issue #89 — managed accounts
  it('is pending while a managing member is attached but not confirmed', () => {
    expect(accountStatus(person({ managed_by_person_id: 'm1' }))).toBe('pending')
  })

  it('is active once the managing member has confirmed', () => {
    expect(
      accountStatus(
        person({ managed_by_person_id: 'm1', managed_accepted_at: '2026-06-22' }),
      ),
    ).toBe('active')
  })

  it('a stale accepted stamp without a manager is still pending (detached)', () => {
    expect(accountStatus(person({ managed_accepted_at: '2026-06-22' }))).toBe(
      'pending',
    )
  })
})

describe('additional email addresses', () => {
  it('are saved only when edited in the form', () => {
    const opened = personToFormValues({
      first_name: 'Mia',
      last_name: 'Lee',
      role: 'member',
      additional_emails: ['a@x.test'],
    } as Person)
    expect(formValuesToPerson({ ...opened, phone: '0412 345 678' })).not.toHaveProperty(
      'additional_emails',
    )
    expect(
      formValuesToPerson({ ...opened, additionalEmails: [] }).additional_emails,
    ).toEqual([])
    expect(
      formValuesToPerson({
        ...opened,
        additionalEmails: [{ value: 'a@x.test' }, { value: '' }, { value: 'b@x.test' }],
      }).additional_emails,
    ).toEqual(['a@x.test', 'b@x.test'])
  })

  it('lists the primary one first, and copes without one', () => {
    expect(allEmails({ email: 'a@x.test', additional_emails: ['b@x.test'] })).toEqual([
      'a@x.test',
      'b@x.test',
    ])
    expect(allEmails({ email: null, additional_emails: ['b@x.test'] })).toEqual(['b@x.test'])
    expect(allEmails({ email: null, additional_emails: [] })).toEqual([])
  })

  it('finds repeats whatever the capitals, and ignores blank rows', () => {
    expect(
      repeatedEmailIndexes('a@x.test', ['', 'A@x.test', 'b@x.test', '', 'B@x.test']),
    ).toEqual([1, 4])
    expect(repeatedEmailIndexes('', ['', 'b@x.test'])).toEqual([])
  })
})
