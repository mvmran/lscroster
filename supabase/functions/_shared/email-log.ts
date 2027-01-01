// Append a row to email_log for every outbound email attempt, so delivery
// problems can be diagnosed from Settings instead of provider dashboards.

import type { SupabaseClient } from 'npm:@supabase/supabase-js@2'
import type { SendEmailResult } from './resend.ts'

interface LogEmailParams {
  to: string | string[]
  template: string
  subject: string
  result: SendEmailResult
  personId?: string | null
  planId?: string | null
}

export async function logEmail(
  admin: SupabaseClient,
  { to, template, subject, result, personId, planId }: LogEmailParams,
): Promise<void> {
  // A row for each address, as each is an email of its own.
  const { error } = await admin.from('email_log').insert(
    [to].flat().map((address, i) => {
      const delivery = result.copies?.[i] ?? result
      return {
        to_email: address,
        template,
        subject,
        status: delivery.sent ? 'sent' : 'error',
        error: delivery.sent
          ? null
          : delivery.reason === 'provider_error'
            ? delivery.detail.slice(0, 500)
            : 'email not configured',
        person_id: personId ?? null,
        plan_id: planId ?? null,
      }
    }),
  )
  if (error) console.error('email_log insert failed:', error)
}
