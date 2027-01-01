// Creates a person's invitation and emails it: from the invite function, and
// from account-access when a change of email means they need a new one. The raw
// token goes only into the email; the database stores its sha-256 hash.

import type { SupabaseClient } from 'npm:@supabase/supabase-js@2'
import { logEmail } from './email-log.ts'
import { invitationEmail, managedInvitationEmail } from './email-templates/invitation.ts'
import { sendEmail } from './resend.ts'
import { appUrl, randomToken, sha256Hex } from './scheduling.ts'

const INVITE_EXPIRY_DAYS = 7

export interface InvitablePerson {
  id: string
  first_name: string
  last_name: string
  email: string | null
  auth_user_id: string | null
  status: string
  managed_by_person_id: string | null
}

export type InviteOutcome =
  | { ok: false; status: number; error: string }
  /**
   * `inviteUrl` only when email isn't configured, to share by hand.
   * `managerName` when it went to the managing member instead.
   */
  | { ok: true; emailSent: boolean; inviteUrl?: string; managerName?: string }

export async function sendInvitation(
  admin: SupabaseClient,
  person: InvitablePerson,
  /** They had a login, and an admin moved it to this address. */
  { emailChanged = false }: { emailChanged?: boolean } = {},
): Promise<InviteOutcome> {
  if (person.auth_user_id) {
    return { ok: false, status: 400, error: 'This person already has an account' }
  }
  if (person.status !== 'active') {
    return { ok: false, status: 400, error: 'Cannot invite an inactive person' }
  }

  // Managed invite (issue #89): a managing member is attached — send the
  // confirmation to that member instead, even when the person has an email of
  // their own (the People page offers a manager to them too; a standard invite
  // here would let them sign up themselves). accept-invitation decides alike.
  let manager: { first_name: string; email: string } | null = null
  if (person.managed_by_person_id) {
    const { data: m } = await admin
      .from('people')
      .select('first_name, email, status')
      .eq('id', person.managed_by_person_id)
      .maybeSingle()
    if (!m?.email || m.status !== 'active') {
      return {
        ok: false,
        status: 400,
        error: 'The managing member needs an active email address first',
      }
    }
    manager = { first_name: m.first_name, email: m.email }
  }
  const to = manager ? manager.email : person.email
  if (!to) {
    return {
      ok: false,
      status: 400,
      error: 'This person has no email — add one or assign a managing member first',
    }
  }

  const token = randomToken()
  const expiresAt = new Date(
    Date.now() + INVITE_EXPIRY_DAYS * 24 * 60 * 60 * 1000,
  ).toISOString()

  const { error: upsertError } = await admin.from('invitations').upsert(
    {
      person_id: person.id,
      token_hash: await sha256Hex(token),
      expires_at: expiresAt,
      accepted_at: null,
      // Where it went: accept-invitation refuses it once the address changes.
      email: to,
    },
    { onConflict: 'person_id' },
  )
  if (upsertError) {
    console.error('Invitation upsert failed:', upsertError)
    return { ok: false, status: 500, error: 'Failed to create invitation' }
  }

  const { data: church } = await admin
    .from('church_settings')
    .select('name, email_from_name')
    .maybeSingle()
  const churchName = church?.name ?? 'LSCroster'
  const inviteUrl = `${appUrl()}/invite/${token}`

  const { subject, html } = manager
    ? managedInvitationEmail({
        churchName,
        managerName: manager.first_name,
        managedName: `${person.first_name} ${person.last_name}`.trim(),
        inviteUrl,
        expiresInDays: INVITE_EXPIRY_DAYS,
      })
    : invitationEmail({
        churchName,
        recipientName: person.first_name,
        inviteUrl,
        expiresInDays: INVITE_EXPIRY_DAYS,
        emailChanged,
      })
  const result = await sendEmail({
    to,
    subject,
    html,
    fromName: church?.email_from_name ?? churchName,
  })
  await logEmail(admin, {
    to,
    template: manager ? 'managed-invitation' : 'invitation',
    subject,
    result,
    personId: person.id,
  })

  if (!result.sent && result.reason === 'provider_error') {
    return { ok: false, status: 502, error: 'Email provider rejected the request' }
  }
  // Email isn't configured (e.g. local dev) — the invitation still exists, so
  // hand the link back for the admin to share manually.
  const managerName = manager?.first_name
  if (!result.sent) return { ok: true, emailSent: false, inviteUrl, managerName }
  return { ok: true, emailSent: true, managerName }
}
