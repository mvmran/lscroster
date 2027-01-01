// The change-email action: a person's email is also what they sign in with, so
// the two move together (20270101000000).
//
// Anyone else's: the old login goes and the new address is invited to set a
// password, which proves the new inbox and ends any old session or password.
// The admin's own: the login itself moves and the password stays, so a typo
// can't lock them out of the page they'd fix it on.

import type { SupabaseClient } from 'npm:@supabase/supabase-js@2'
import { jsonResponse } from '../_shared/cors.ts'
import { logEmail } from '../_shared/email-log.ts'
import { emailChangedEmail } from '../_shared/email-templates/account-access.ts'
import { type InvitablePerson, sendInvitation } from '../_shared/invitations.ts'
import { sendEmail } from '../_shared/resend.ts'

const TAKEN = 'This email address is already in use.'
const FAILED = 'Failed to change the email'

interface ChangeEmailParams {
  /** Service-role client whose writes are attributed to the admin. */
  admin: SupabaseClient
  person: InvitablePerson
  isSelf: boolean
  email: string
  churchName: string
  fromName: string
}

export async function changeEmail(p: ChangeEmailParams): Promise<Response> {
  return p.isSelf ? await changeOwn(p) : await changeOther(p)
}

async function changeOther(p: ChangeEmailParams): Promise<Response> {
  const { admin, person, email } = p

  // A managed person never has a login of their own; if one does, they would be
  // left without it, as their invitation goes to the managing member.
  if (person.auth_user_id && person.managed_by_person_id) {
    return jsonResponse({ error: 'Remove their managing member first' }, 409)
  }

  // Changing the email cancels an invitation they haven't accepted (0070).
  const { data: pending, error: pendingError } = await admin
    .from('invitations')
    .select('id')
    .eq('person_id', person.id)
    .is('accepted_at', null)
    .maybeSingle()
  if (pendingError) {
    console.error('invitation lookup failed:', pendingError)
    return jsonResponse({ error: FAILED }, 500)
  }

  const { data: oldLoginEmail, error } = await admin.rpc('change_person_email', {
    p_person: person.id,
    p_email: email,
  })
  if (error) {
    // Another person's address, or the login of someone whose record differs.
    if (error.code === '23505' || error.message === 'login_email_taken') {
      return jsonResponse({ error: TAKEN }, 409)
    }
    console.error('change email failed:', error)
    return jsonResponse({ error: FAILED }, 500)
  }

  // The change has happened: from here nothing may turn into an error, or the
  // admin is told it failed. A failed email is reported as just that.
  const hadLogin = !!oldLoginEmail
  let invitation: 'none' | 'sent' | 'failed' | 'not_configured' = 'none'
  let managerName: string | undefined
  if (person.status === 'active' && (hadLogin || pending)) {
    try {
      const outcome = await sendInvitation(
        admin,
        { ...person, email, auth_user_id: null },
        { emailChanged: hadLogin },
      )
      invitation = !outcome.ok ? 'failed' : outcome.emailSent ? 'sent' : 'not_configured'
      if (outcome.ok) managerName = outcome.managerName
    } catch (error) {
      console.error('invitation after email change failed:', error)
      invitation = 'failed'
    }
  }
  // An archived person couldn't sign in anyway, so there's nothing to tell them.
  if (hadLogin && person.status === 'active') await notifyOld(p, oldLoginEmail)

  return jsonResponse({ ok: true, hadLogin, invitation, managerName })
}

async function changeOwn(p: ChangeEmailParams): Promise<Response> {
  const { admin, person, email } = p
  const loginId = person.auth_user_id!
  const { data: login, error: loginError } = await admin.auth.admin.getUserById(loginId)
  const oldLoginEmail = login?.user?.email
  if (loginError || !oldLoginEmail) {
    console.error('login lookup failed:', loginError)
    return jsonResponse({ error: FAILED }, 500)
  }

  // Asked first because the auth server answers a duplicate with a bare 500.
  // ilike for the case-insensitive match, its wildcards escaped.
  const { data: taken, error: takenError } = await admin
    .from('people')
    .select('id')
    .ilike('email', email.replace(/[\\%_]/g, '\\$&'))
    .neq('id', person.id)
    .limit(1)
  if (takenError) {
    console.error('email lookup failed:', takenError)
    return jsonResponse({ error: FAILED }, 500)
  }
  if (taken.length > 0) return jsonResponse({ error: TAKEN }, 409)

  // The login first: people.email may only change to match it.
  const { error: moveError } = await admin.auth.admin.updateUserById(loginId, {
    email,
    email_confirm: true,
  })
  if (moveError) {
    if (moveError.code === 'email_exists') return jsonResponse({ error: TAKEN }, 409)
    console.error('login email change failed:', moveError)
    return jsonResponse({ error: FAILED }, 500)
  }
  const { error } = await admin.from('people').update({ email }).eq('id', person.id)
  if (error) {
    const { error: undoError } = await admin.auth.admin.updateUserById(loginId, {
      email: oldLoginEmail,
      email_confirm: true,
    })
    if (undoError) console.error('login email restore failed:', undoError)
    if (error.code === '23505') return jsonResponse({ error: TAKEN }, 409)
    console.error('change own email failed:', error)
    return jsonResponse({ error: FAILED }, 500)
  }

  if (oldLoginEmail.toLowerCase() !== email.toLowerCase()) await notifyOld(p, oldLoginEmail)
  return jsonResponse({ ok: true, hadLogin: true, invitation: 'none' })
}

/** Tell the address that can't sign in any more, in case it wasn't expected. */
async function notifyOld(p: ChangeEmailParams, to: string): Promise<void> {
  try {
    const { subject, html } = emailChangedEmail({
      churchName: p.churchName,
      recipientName: p.person.first_name,
      passwordKept: p.isSelf,
    })
    const result = await sendEmail({ to, subject, html, fromName: p.fromName })
    await logEmail(p.admin, {
      to,
      template: 'email-changed',
      subject,
      result,
      personId: p.person.id,
    })
  } catch (error) {
    console.error('email-changed notice failed:', error)
  }
}
