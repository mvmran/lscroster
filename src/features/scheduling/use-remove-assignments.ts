import { useMutation, useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'
import { fullName } from '@/features/people/person-utils'
import {
  assignmentKeys,
  slotKey,
  useInvalidateAssignments,
  type AssignmentWithPerson,
} from '@/features/scheduling/use-assignments'
import { formatPlanDate } from '@/features/services/service-utils'
import type { PlanWithType } from '@/features/services/use-plans'
import { invokeFunction } from '@/lib/functions'
import { supabase } from '@/lib/supabase'
import { FinalError, PlainError, reasonFor, settleUndo, showUndo } from '@/lib/undo'

/**
 * When each was last taken off. A double click's second press can land after the
 * first has been answered, and would say they were already gone.
 */
const lastTaken = new Map<string, number>()
const DOUBLE_CLICK_MS = 1_000

function notJustTaken(assignments: AssignmentWithPerson[]): AssignmentWithPerson[] {
  const now = Date.now()
  const fresh = assignments.filter((a) => now - (lastTaken.get(a.id) ?? 0) > DOUBLE_CLICK_MS)
  for (const a of fresh) lastTaken.set(a.id, now)
  return fresh
}

/** As many people as the messages can show. */
const LIMIT = 5

/** One person taken off, as the database function reports it. */
interface Removal {
  id: string
  /** They had been emailed about it. */
  asked: boolean
  /** The first name on the email telling them, or null when none will go. */
  emails: string | null
}

/** What the database functions raise is written for people. */
function asError(error: { code: string; message: string }): Error {
  if (error.code === 'P0001') return new FinalError(error.message)
  // Works once something else has been undone.
  if (error.code === 'LS001') return new PlainError(error.message)
  return new Error(error.message)
}

/** Emails them now that it can't be undone. The server does it anyway, in a minute or so. */
async function sendCancellation(
  removal: Removal,
): Promise<{ detail: string; failed?: boolean }> {
  try {
    const result = await invokeFunction<{
      emailed: number
      waiting: number
      notConfigured: number
    }>('cancel-assignment', { removalIds: [removal.id] })
    if (result.emailed > 0) return { detail: `${removal.emails} has been emailed.` }
    if (result.waiting > 0) {
      return {
        detail: `The email to ${removal.emails} didn’t go. It will be tried again.`,
        failed: true,
      }
    }
    if (result.notConfigured > 0) {
      return { detail: 'No email went: email isn’t set up.', failed: true }
    }
    // Sent by the server's own run, switched off meanwhile, or back on the plan.
    return { detail: 'Nothing more to send.' }
  } catch {
    return { detail: `${removal.emails} will be emailed shortly.` }
  }
}

/** "Peter will be emailed when this closes", or why not. */
function emailLine({ asked, emails }: Removal): string | null {
  if (emails) return `${emails} will be emailed when this closes`
  return asked ? 'No email will be sent' : null
}

/**
 * Taking people off a plan: at once, with Undo. Someone who had been asked is
 * told by email (issue #16), but only once the message closes, so an Undo in
 * time means they never hear of it. The removal waits in `assignment_removals`
 * until then.
 */
export function useRemoveAssignments(plan: PlanWithType) {
  const queryClient = useQueryClient()
  const invalidate = useInvalidateAssignments()

  const offer = (
    target: { planId: string; from: string },
    removals: Removal[],
    message: string,
    covers: string[],
  ) => {
    const [first] = removals
    showUndo({
      kind: 'plan_assignments',
      limit: LIMIT,
      scope: target.planId,
      message,
      // The email first: a phone may cut the rest off.
      detail: [removals.length === 1 && emailLine(first), target.from]
        .filter(Boolean)
        .join(' · '),
      covers,
      undo: async () => {
        const { error } = await supabase.rpc('restore_assignments', {
          p_ids: removals.map((r) => r.id),
        })
        const refreshed = invalidate(target.planId)
        // Refreshed after a refusal too: somebody has changed the plan since.
        if (error) throw asError(error)
        await refreshed
      },
      // Only ever one: nobody in a bulk removal had been asked.
      finish: first.emails ? () => sendCancellation(first) : undefined,
      finishing: `Emailing ${first.emails}…`,
    })
  }

  /** Off the screen at once. Returns how to put them back on it. */
  function hide(planId: string, ids: string[]): () => void {
    const keep = (rows: AssignmentWithPerson[]) => rows.filter((a) => !ids.includes(a.id))
    const planKey = assignmentKeys.plan(planId)
    const gone = queryClient
      .getQueryData<AssignmentWithPerson[]>(planKey)
      ?.filter((a) => ids.includes(a.id))
    queryClient.setQueryData<AssignmentWithPerson[]>(planKey, (rows) => rows && keep(rows))
    type Matrix = Record<string, AssignmentWithPerson[]>
    const matrices = queryClient.getQueriesData<Matrix>({ queryKey: ['assignments-matrix'] })
    for (const [key, byPlan] of matrices) {
      if (byPlan?.[planId]) {
        queryClient.setQueryData<Matrix>(key, { ...byPlan, [planId]: keep(byPlan[planId]) })
      }
    }
    return () => {
      if (gone) {
        queryClient.setQueryData<AssignmentWithPerson[]>(
          planKey,
          (rows) => rows && [...keep(rows), ...gone],
        )
      }
      for (const [key, byPlan] of matrices) queryClient.setQueryData(key, byPlan)
    }
  }

  const remove = useMutation({
    // Offline, fail and say so rather than hold it back in silence.
    networkMode: 'always',
    mutationFn: async ({
      assignments,
      unsentOnly = false,
    }: {
      assignments: AssignmentWithPerson[]
      /** The position, or the plan, for the message. */
      from: string
      planId: string
      unsentOnly?: boolean
    }) => {
      const { data, error } = await supabase.rpc('remove_assignments', {
        p_ids: assignments.map((a) => a.id),
        p_unsent_only: unsentOnly,
      })
      if (error) throw asError(error)
      const removals = data as unknown as Removal[]
      if (removals.length === 0) {
        throw new PlainError(
          unsentOnly ? 'They have been asked since.' : 'They may already be off this plan.',
        )
      }
      return removals
    },
    onMutate: async ({ assignments, planId }) => {
      await Promise.all(
        [assignmentKeys.plan(planId), ['assignments-matrix']].map((queryKey) =>
          queryClient.cancelQueries({ queryKey }),
        ),
      )
      return hide(planId, assignments.map((a) => a.id))
    },
    onSuccess: (removals, { assignments, from, planId }) =>
      offer(
        { planId, from },
        removals,
        assignments.length === 1
          ? `Removed ${fullName(assignments[0].people)}`
          : `Removed ${removals.length} ${removals.length === 1 ? 'person' : 'people'}`,
        assignments.map(slotKey),
      ),
    onError: (error, _removal, putBack) => {
      putBack?.()
      toast.error(`Couldn’t remove them. ${reasonFor(error)}`)
    },
    onSettled: (_removals, _error, { planId }) => void invalidate(planId),
  })

  const replace = useMutation({
    networkMode: 'always',
    mutationFn: async ({
      assignmentId,
      personId,
    }: {
      assignmentId: string
      personId: string
      planId: string
      from: string
      /** Full names, for the message. */
      oldName: string
      newName: string
      covers: string
      /** The newcomer's slot: an Undo of theirs has nothing left to do. */
      filled: string
    }) => {
      const { data, error } = await supabase.rpc('replace_assignment', {
        p_id: assignmentId,
        p_person_id: personId,
      })
      if (error) throw asError(error)
      return data as unknown as Removal
    },
    onSuccess: (removal, { planId, from, oldName, newName, covers, filled }) => {
      settleUndo([filled])
      offer({ planId, from }, [removal], `Replaced ${oldName} with ${newName}`, [covers])
    },
    onError: (error) => toast.error(`Couldn’t replace them. ${reasonFor(error)}`),
    onSettled: (_removal, _error, { planId }) => void invalidate(planId),
  })

  const on = formatPlanDate(plan.date)
  const take = (assignments: AssignmentWithPerson[], from: string, unsentOnly?: boolean) => {
    const fresh = notJustTaken(assignments)
    if (fresh.length > 0) {
      remove.mutate({ assignments: fresh, planId: plan.id, from, unsentOnly })
    }
  }
  return {
    isPending: remove.isPending,
    removeOne: (assignment: AssignmentWithPerson, positionName: string) =>
      take([assignment], `${positionName}, ${on}`),
    /** Everyone not asked yet; whoever has been since stays. */
    removeUnsent: (assignments: AssignmentWithPerson[]) =>
      take(assignments, `Not asked yet, ${on}`, true),
    replacing: replace.isPending,
    replaceOne: (
      assignment: AssignmentWithPerson,
      newPerson: { id: string; name: string },
      positionName: string,
      onDone: () => void,
    ) =>
      replace.mutate(
        {
          assignmentId: assignment.id,
          personId: newPerson.id,
          planId: plan.id,
          from: `${positionName}, ${on}`,
          oldName: fullName(assignment.people),
          newName: newPerson.name,
          covers: slotKey(assignment),
          filled: slotKey({ ...assignment, person_id: newPerson.id }),
        },
        { onSuccess: onDone },
      ),
  }
}
