// Archives / reactivates a person, or clears or changes the email of an account,
// and emails the person about the resulting sign-in change (issues #91, #92).
// Admin-only. The status triggers already ban/unban the auth account; clearing
// an email additionally deletes the linked auth account so the person reverts to
// a fresh, invitable record. Changing one is change-email.ts.

import { z } from 'npm:zod@4'
import { getCallerPerson, serviceClient } from '../_shared/auth.ts'
import { corsHeaders, jsonResponse } from '../_shared/cors.ts'
import {
  accessReinstatedEmail,
  accessRevokedEmail,
  managerRemovedEmail,
} from '../_shared/email-templates/account-access.ts'
import { logEmail } from '../_shared/email-log.ts'
import { withAdditional } from '../_shared/email-prefs.ts'
import { sendEmail } from '../_shared/resend.ts'
import { changeEmail } from './change-email.ts'

const schema = z.union([
  z.object({
    personId: z.uuid(),
    action: z.enum(['archive', 'reactivate', 'clear-email', 'detach-manager']),
  }),
  z.object({
    personId: z.uuid(),
    action: z.literal('change-email'),
    email: z.email(),
  }),
])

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
  if (caller.role !== 'admin') {
    return jsonResponse({ error: 'Only admins can change account access' }, 403)
  }
  // Attributes the archive/reactivate writes to this admin in the audit log
  // (issue #116) via the x-audit-actor header.
  const auditAdmin = serviceClient(caller.id)

  const parsed = schema.safeParse(await req.json().catch(() => null))
  if (!parsed.success) return jsonResponse({ error: 'Invalid request' }, 400)
  const { personId, action } = parsed.data

  // Their own email is the one thing here an admin may change for themselves.
  if (personId === caller.id && action !== 'change-email') {
    return jsonResponse({ error: 'You cannot change your own access here' }, 400)
  }

  const { data: person } = await admin
    .from('people')
    .select(
      'id, first_name, last_name, email, additional_emails, auth_user_id, status, managed_by_person_id',
    )
    .eq('id', personId)
    .maybeSingle()
  if (!person) return jsonResponse({ error: 'Person not found' }, 404)

  const { data: church } = await admin
    .from('church_settings')
    .select('name, email_from_name')
    .maybeSingle()
  const churchName = church?.name ?? 'LSCroster'
  const fromName = church?.email_from_name ?? churchName

  if (parsed.data.action === 'change-email') {
    return await changeEmail({
      admin: auditAdmin,
      person,
      isSelf: personId === caller.id,
      email: parsed.data.email,
      churchName,
      fromName,
    })
  }

  // detach-manager: remove the managing member from this managed account, reset
  // it to a fresh pending state (drop any pending invitation), and email the
  // former manager that they no longer manage it. Self-contained — returns early.
  if (action === 'detach-manager') {
    if (!person.managed_by_person_id) {
      return jsonResponse({ error: 'This account has no manager' }, 400)
    }
    const { data: manager, error: managerError } = await admin
      .from('people')
      .select('first_name, email, additional_emails')
      .eq('id', person.managed_by_person_id)
      .maybeSingle()
    if (managerError) {
      console.error('manager lookup failed:', managerError)
      return jsonResponse({ error: 'Failed to remove the managing member' }, 500)
    }
    // The manager may have added an address of their own to the person. It goes
    // too, or they'd keep getting the requests, with links that answer them.
    const managers = [manager?.email, ...(manager?.additional_emails ?? [])].map((a) =>
      a?.toLowerCase(),
    )
    const kept = (person.additional_emails as string[]).filter(
      (a) => !managers.includes(a.toLowerCase()),
    )

    const { error } = await admin
      .from('people')
      .update({
        managed_by_person_id: null,
        managed_accepted_at: null,
        ...(kept.length < person.additional_emails.length && { additional_emails: kept }),
      })
      .eq('id', personId)
    if (error) {
      console.error('detach manager failed:', error)
      return jsonResponse({ error: 'Failed to remove the managing member' }, 500)
    }
    // Clear the stale managed invitation so the account reads "Send invitation"
    // (not "Resend") if another manager is assigned later.
    await admin.from('invitations').delete().eq('person_id', personId)

    if (manager?.email) {
      const to = withAdditional(manager.email, manager.additional_emails)
      const managerNotice = managerRemovedEmail({
        churchName,
        recipientName: manager.first_name,
        managedName: `${person.first_name} ${person.last_name}`.trim(),
      })
      const result = await sendEmail({
        to,
        subject: managerNotice.subject,
        html: managerNotice.html,
        fromName,
      })
      await logEmail(admin, {
        to,
        template: 'manager-removed',
        subject: managerNotice.subject,
        result,
        personId,
      })
    }

    return jsonResponse({ ok: true })
  }

  // Build the status/auth change and the notice to send before doing the work.
  let notice: { subject: string; html: string } | null = null
  const notifyEmails = person.email
    ? withAdditional(person.email, person.additional_emails)
    : null

  if (action === 'archive') {
    if (person.status === 'inactive') {
      return jsonResponse({ error: 'Already archived' }, 400)
    }
    // A manager who can't sign in leaves the members they manage stranded.
    // The person page blocks this, but the rule belongs here, where every
    // caller (bulk archive too) has to pass it.
    const { data: managed, error: managedError } = await admin
      .from('people')
      .select('first_name, last_name')
      .eq('managed_by_person_id', personId)
    if (managedError) {
      console.error('managed lookup failed:', managedError)
      return jsonResponse({ error: 'Failed to archive' }, 500)
    }
    if (managed.length > 0) {
      const names = managed.map((m) => `${m.first_name} ${m.last_name}`).join(', ')
      return jsonResponse(
        {
          error: `${person.first_name} ${person.last_name} manages ${names} — remove that link first`,
        },
        409,
      )
    }
    const { error } = await auditAdmin
      .from('people')
      .update({ status: 'inactive' })
      .eq('id', personId)
    if (error) {
      console.error('archive failed:', error)
      return jsonResponse({ error: 'Failed to archive' }, 500)
    }
    // Only people who actually had a login are told it was revoked.
    if (person.auth_user_id) {
      notice = accessRevokedEmail({ churchName, recipientName: person.first_name })
    }
  } else if (action === 'reactivate') {
    if (person.status === 'active') {
      return jsonResponse({ error: 'Already active' }, 400)
    }
    const { error } = await auditAdmin
      .from('people')
      .update({ status: 'active' })
      .eq('id', personId)
    if (error) {
      console.error('reactivate failed:', error)
      return jsonResponse({ error: 'Failed to reactivate' }, 500)
    }
    // A ban set apart from archiving comes back on restore (the people trigger,
    // 20261128011313), and signing in still fails: don't say access is back.
    if (person.auth_user_id) {
      const { data: login } = await admin.auth.admin.getUserById(person.auth_user_id)
      const bannedUntil = (login?.user as { banned_until?: string } | undefined)
        ?.banned_until
      if (!bannedUntil || new Date(bannedUntil) <= new Date()) {
        notice = accessReinstatedEmail({ churchName, recipientName: person.first_name })
      }
    }
  } else {
    // clear-email: the person had a login tied to an email that is being removed.
    // Notify the OLD address first, then tear down the auth account so the record
    // reverts to a fresh, invitable state (status stays active → "Pending").
    if (!person.email) {
      return jsonResponse({ error: 'Person has no email to clear' }, 400)
    }
    notice = accessRevokedEmail({ churchName, recipientName: person.first_name })
    // Send the notice up-front, while we still hold the address — and, as for
    // archive, only to someone who actually had a login to lose.
    if (notifyEmails && person.auth_user_id) {
      const result = await sendEmail({
        to: notifyEmails,
        subject: notice.subject,
        html: notice.html,
        fromName,
      })
      await logEmail(admin, {
        to: notifyEmails,
        template: 'access-revoked',
        subject: notice.subject,
        result,
        personId,
      })
    }
    notice = null // already sent

    if (person.auth_user_id) {
      const { error } = await admin.auth.admin.deleteUser(person.auth_user_id)
      if (error) {
        console.error('deleteUser failed:', error)
        return jsonResponse({ error: 'Failed to remove sign-in access' }, 500)
      }
    }
    // Drop the email and any pending invitation; the FK already nulled
    // auth_user_id when the auth account was deleted.
    const { error: updateError } = await admin
      .from('people')
      .update({ email: null })
      .eq('id', personId)
    if (updateError) {
      console.error('clear email failed:', updateError)
      return jsonResponse({ error: 'Failed to clear email' }, 500)
    }
    await admin.from('invitations').delete().eq('person_id', personId)

    return jsonResponse({ ok: true })
  }

  // Archive / reactivate notice (when there is an address and a login).
  if (notice && notifyEmails) {
    const result = await sendEmail({
      to: notifyEmails,
      subject: notice.subject,
      html: notice.html,
      fromName,
    })
    await logEmail(admin, {
      to: notifyEmails,
      template: action === 'archive' ? 'access-revoked' : 'access-reinstated',
      subject: notice.subject,
      result,
      personId,
    })
  }

  return jsonResponse({ ok: true })
})
