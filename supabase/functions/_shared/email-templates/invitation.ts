interface InvitationEmailParams {
  churchName: string
  recipientName: string
  inviteUrl: string
  expiresInDays: number
  /** They already had a login, and an admin moved it to this address. */
  emailChanged?: boolean
}

interface ManagedInvitationEmailParams {
  churchName: string
  /** First name of the managing member receiving this email. */
  managerName: string
  /** Full name of the managed person they'll look after. */
  managedName: string
  inviteUrl: string
  expiresInDays: number
}

/**
 * Sent to a managing member when an admin asks them to look after a person who
 * has no email of their own (issue #89). It makes the on-behalf relationship
 * explicit and closes with a privacy reminder.
 */
export function managedInvitationEmail({
  churchName,
  managerName,
  managedName,
  inviteUrl,
  expiresInDays,
}: ManagedInvitationEmailParams): { subject: string; html: string } {
  return {
    subject: `Manage ${managedName}'s roster at ${churchName} on LSCroster`,
    html: `<!doctype html>
<html>
  <body style="margin:0;padding:0;background-color:#f4f4f5;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;">
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background-color:#f4f4f5;padding:32px 16px;">
      <tr>
        <td align="center">
          <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:480px;background-color:#ffffff;border-radius:12px;padding:32px;">
            <tr>
              <td style="font-size:20px;font-weight:700;color:#18181b;padding-bottom:16px;">
                ${churchName}
              </td>
            </tr>
            <tr>
              <td style="font-size:15px;line-height:1.6;color:#3f3f46;">
                Hi ${managerName},
                <br /><br />
                An admin at <strong>${churchName}</strong> has asked you to manage
                <strong>${managedName}</strong>'s roster on LSCroster — for
                example a child or family member who doesn't have their own email.
                Once you confirm, you'll be able to view and respond to
                ${managedName}'s scheduling requests from your own account, and
                their requests will come to this email address.
              </td>
            </tr>
            <tr>
              <td align="center" style="padding:28px 0;">
                <a href="${inviteUrl}"
                   style="display:inline-block;background-color:#18181b;color:#ffffff;text-decoration:none;font-size:15px;font-weight:600;padding:12px 28px;border-radius:8px;">
                  Confirm &amp; start managing
                </a>
              </td>
            </tr>
            <tr>
              <td style="font-size:13px;line-height:1.6;color:#71717a;">
                This link expires in ${expiresInDays} days. If the button
                doesn't work, copy and paste this address into your browser:
                <br />
                <a href="${inviteUrl}" style="color:#3f3f46;word-break:break-all;">${inviteUrl}</a>
              </td>
            </tr>
            <tr>
              <td style="padding-top:24px;font-size:12px;line-height:1.6;color:#a1a1aa;">
                Please respect ${managedName}'s privacy: only use this access on
                their behalf, and keep what you see to yourself and them. If you
                weren't expecting this, you can safely ignore this email.
              </td>
            </tr>
          </table>
        </td>
      </tr>
    </table>
  </body>
</html>`,
  }
}

export function invitationEmail({
  churchName,
  recipientName,
  inviteUrl,
  expiresInDays,
  emailChanged = false,
}: InvitationEmailParams): { subject: string; html: string } {
  return {
    subject: emailChanged
      ? `Set your password for ${churchName} on LSCroster`
      : `You're invited to ${churchName} on LSCroster`,
    html: `<!doctype html>
<html>
  <body style="margin:0;padding:0;background-color:#f4f4f5;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;">
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background-color:#f4f4f5;padding:32px 16px;">
      <tr>
        <td align="center">
          <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:480px;background-color:#ffffff;border-radius:12px;padding:32px;">
            <tr>
              <td style="font-size:20px;font-weight:700;color:#18181b;padding-bottom:16px;">
                ${churchName}
              </td>
            </tr>
            <tr>
              <td style="font-size:15px;line-height:1.6;color:#3f3f46;">
                Hi ${recipientName},
                <br /><br />
                ${
                  emailChanged
                    ? `Your email for <strong>${churchName}</strong> on LSCroster
                has been changed to this address, and it's what you sign in
                with from now on. Tap the button below to set a password: you
                won't get roster emails until you do. Your rosters and teams
                are just as they were.`
                    : `You've been invited to join <strong>${churchName}</strong> on
                LSCroster — the app we use to plan services and rosters.
                Tap the button below to set your password and get started.`
                }
              </td>
            </tr>
            <tr>
              <td align="center" style="padding:28px 0;">
                <a href="${inviteUrl}"
                   style="display:inline-block;background-color:#18181b;color:#ffffff;text-decoration:none;font-size:15px;font-weight:600;padding:12px 28px;border-radius:8px;">
                  ${emailChanged ? 'Set your password' : 'Accept invitation'}
                </a>
              </td>
            </tr>
            <tr>
              <td style="font-size:13px;line-height:1.6;color:#71717a;">
                This link expires in ${expiresInDays} days. If the button
                doesn't work, copy and paste this address into your browser:
                <br />
                <a href="${inviteUrl}" style="color:#3f3f46;word-break:break-all;">${inviteUrl}</a>
              </td>
            </tr>
            <tr>
              <td style="padding-top:24px;font-size:12px;color:#a1a1aa;">
                Sent by LSCroster on behalf of ${churchName}. If you weren't
                expecting ${emailChanged ? 'this email' : 'this invitation'} you can safely ignore it.
              </td>
            </tr>
          </table>
        </td>
      </tr>
    </table>
  </body>
</html>`,
  }
}
