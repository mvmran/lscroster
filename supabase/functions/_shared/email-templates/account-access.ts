// Account-access notices (issues #91 and #92): a person is told when their
// sign-in access is revoked (account archived, or their email removed) or when
// it is reinstated (account reactivated), and at their old address when an admin
// changes the email they sign in with. Otherwise routed to the person's own address.

import { esc, footer, wrapper } from './layout.ts'

interface AccessEmailParams {
  churchName: string
  recipientName: string
}

/** Sent when a person's sign-in access is revoked (archived or email removed). */
export function accessRevokedEmail(
  p: AccessEmailParams,
): { subject: string; html: string } {
  return {
    subject: `Your ${p.churchName} sign-in access has been revoked`,
    html: wrapper(`
      <tr>
        <td style="font-size:20px;font-weight:700;color:#18181b;padding-bottom:16px;">
          ${esc(p.churchName)}
        </td>
      </tr>
      <tr>
        <td style="font-size:15px;line-height:1.6;color:#3f3f46;">
          Hi ${esc(p.recipientName)},
          <br /><br />
          Your sign-in access to ${esc(p.churchName)}'s roster has been revoked,
          so you can no longer log in.
          <br /><br />
          If you think this is a mistake, please contact ${esc(p.churchName)}.
        </td>
      </tr>
      ${footer(p.churchName)}`),
  }
}

/** Sent to the old address when the email someone signs in with is changed. */
export function emailChangedEmail(
  p: AccessEmailParams & {
    /** An admin's own change; anyone else sets a new password first. */
    passwordKept: boolean
  },
): { subject: string; html: string } {
  return {
    subject: `Your ${p.churchName} sign-in email has been changed`,
    html: wrapper(`
      <tr>
        <td style="font-size:20px;font-weight:700;color:#18181b;padding-bottom:16px;">
          ${esc(p.churchName)}
        </td>
      </tr>
      <tr>
        <td style="font-size:15px;line-height:1.6;color:#3f3f46;">
          Hi ${esc(p.recipientName)},
          <br /><br />
          The email you use for ${esc(p.churchName)}'s roster has been changed to
          a different address, and you can't sign in with this one any more.
          ${
            p.passwordKept
              ? 'Roster emails now go to the new one.'
              : `Look for an email at the new one with a link to set a password:
          roster emails start again there once you have.`
          }
          <br /><br />
          If you didn't expect this, please contact ${esc(p.churchName)}.
        </td>
      </tr>
      ${footer(p.churchName)}`),
  }
}

/**
 * Sent to a managing member when they are removed as the manager of someone
 * else's account (issue #89 follow-up). Routed to the manager's own address.
 */
export function managerRemovedEmail(p: {
  churchName: string
  recipientName: string
  managedName: string
}): { subject: string; html: string } {
  return {
    subject: `You no longer manage ${p.managedName}'s ${p.churchName} account`,
    html: wrapper(`
      <tr>
        <td style="font-size:20px;font-weight:700;color:#18181b;padding-bottom:16px;">
          ${esc(p.churchName)}
        </td>
      </tr>
      <tr>
        <td style="font-size:15px;line-height:1.6;color:#3f3f46;">
          Hi ${esc(p.recipientName)},
          <br /><br />
          You no longer manage ${esc(p.managedName)}'s account at
          ${esc(p.churchName)}. You'll stop receiving their roster requests and
          reminders, and can no longer view or respond on their behalf.
          <br /><br />
          If you think this is a mistake, please contact ${esc(p.churchName)}.
        </td>
      </tr>
      ${footer(p.churchName)}`),
  }
}

/** Sent when a person's sign-in access is reinstated (reactivated). */
export function accessReinstatedEmail(
  p: AccessEmailParams,
): { subject: string; html: string } {
  return {
    subject: `Your ${p.churchName} sign-in access has been reinstated`,
    html: wrapper(`
      <tr>
        <td style="font-size:20px;font-weight:700;color:#18181b;padding-bottom:16px;">
          ${esc(p.churchName)}
        </td>
      </tr>
      <tr>
        <td style="font-size:15px;line-height:1.6;color:#3f3f46;">
          Hi ${esc(p.recipientName)},
          <br /><br />
          Good news — your sign-in access to ${esc(p.churchName)}'s roster has
          been reinstated. You can log in again with your usual email and
          password.
        </td>
      </tr>
      ${footer(p.churchName)}`),
  }
}
