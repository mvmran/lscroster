// Emails people who have been taken off a plan (issue #16), once the browser that
// removed them says its Undo message has closed. The removal itself is the
// `remove_assignments` / `replace_assignment` database function's; who gets an
// email, and how, is in _shared/removals.ts.
//
// `{ assignmentId }` is what the app sent before Undo: it removes the person and
// emails them in one go. Kept for a tab still open on that version.

import { createClient } from 'npm:@supabase/supabase-js@2'
import { z } from 'npm:zod@4'
import { getCallerPerson, serviceClient, teamScopeFor } from '../_shared/auth.ts'
import { corsHeaders, jsonResponse } from '../_shared/cors.ts'
import { sendRemovals } from '../_shared/removals.ts'

const requestSchema = z.union([
  z.object({ removalIds: z.array(z.uuid()).min(1).max(200) }),
  z.object({ assignmentId: z.uuid() }),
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
  const scope = await teamScopeFor(admin, caller)
  if (!scope) {
    return jsonResponse({ error: 'You do not manage any team' }, 403)
  }

  const parsed = requestSchema.safeParse(await req.json().catch(() => null))
  if (!parsed.success) return jsonResponse({ error: 'Invalid request' }, 400)

  let ids: string[]
  if ('removalIds' in parsed.data) {
    ids = parsed.data.removalIds
    const { data, error } = await admin
      .from('assignment_removals')
      .select('team_id')
      .in('id', ids)
    if (error) return jsonResponse({ error: 'Could not read the removal' }, 500)
    if (data.some((r) => !scope.canScheduleTeam(r.team_id as string))) {
      return jsonResponse({ error: 'Not your team' }, 403)
    }
  } else {
    // As the caller, so the database checks the team and the audit log names them.
    const asCaller = createClient(
      Deno.env.get('SUPABASE_URL')!,
      Deno.env.get('SUPABASE_ANON_KEY')!,
      {
        global: { headers: { Authorization: req.headers.get('Authorization')! } },
        auth: { persistSession: false },
      },
    )
    const { data, error } = await asCaller.rpc('remove_assignments', {
      p_ids: [parsed.data.assignmentId],
    })
    if (error) {
      console.error('Assignment delete failed:', error)
      return jsonResponse({ error: 'Could not remove assignment' }, 500)
    }
    ids = (data as { id: string }[]).map((r) => r.id)
    if (ids.length === 0) return jsonResponse({ error: 'Assignment not found' }, 404)
  }

  try {
    const result = await sendRemovals(admin, ids)
    return jsonResponse({ ok: true, ...result, notified: result.emailed > 0 })
  } catch (error) {
    // They are off the plan either way, and the every-minute job has the email.
    console.error(error)
    return jsonResponse({ ok: true, emailed: 0, waiting: ids.length, notConfigured: 0, notified: false })
  }
})
