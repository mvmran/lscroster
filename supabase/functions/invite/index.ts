// Creates (or revokes) an invitation for a person and emails them a
// set-your-password link. Admin-only. The sending is _shared/invitations.ts.

import { z } from 'npm:zod@4'
import { getCallerPerson, serviceClient } from '../_shared/auth.ts'
import { corsHeaders, jsonResponse } from '../_shared/cors.ts'
import { sendInvitation } from '../_shared/invitations.ts'

const inviteSchema = z.object({
  personId: z.uuid(),
  action: z.enum(['send', 'revoke']).default('send'),
})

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
    return jsonResponse({ error: 'Only admins can manage invitations' }, 403)
  }

  const parsed = inviteSchema.safeParse(await req.json().catch(() => null))
  if (!parsed.success) {
    return jsonResponse({ error: 'Invalid request' }, 400)
  }
  const { personId, action } = parsed.data

  if (action === 'revoke') {
    const { error } = await admin
      .from('invitations')
      .delete()
      .eq('person_id', personId)
    if (error) return jsonResponse({ error: 'Failed to revoke invitation' }, 500)
    return jsonResponse({ ok: true })
  }

  const { data: person } = await admin
    .from('people')
    .select('id, first_name, last_name, email, auth_user_id, status, managed_by_person_id')
    .eq('id', personId)
    .maybeSingle()
  if (!person) return jsonResponse({ error: 'Person not found' }, 404)

  const outcome = await sendInvitation(admin, person)
  return outcome.ok
    ? jsonResponse(outcome)
    : jsonResponse({ error: outcome.error }, outcome.status)
})
