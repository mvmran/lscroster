import { Sparkles } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import {
  PROFICIENCY_BADGE_CLASSES,
  PROFICIENCY_LABELS,
  type Position,
  type Team,
} from '@/features/scheduling/scheduling-utils'
import type { AssignmentWithPerson } from '@/features/scheduling/use-assignments'
import { useAutoScheduler } from '@/features/scheduling/use-auto-scheduler'
import { useRemoveAssignments } from '@/features/scheduling/use-remove-assignments'
import { fullName } from '@/features/people/person-utils'
import type { PlanWithType } from '@/features/services/use-plans'

export interface ReplaceTarget {
  /** Who is being replaced. One who declined is shown with their reason. */
  assignment: AssignmentWithPerson
  team: Team
  position: Position
}

/**
 * Engine-ranked "replace" / decline re-suggestion (issues #36, #37). Lists the
 * eligible, rule-passing substitutes for the slot — best first, the top one
 * flagged "Suggested" — each with a short why and their workload this month, so
 * the leader swaps with the balance in view. Picking inserts the replacement as
 * a pending request (the existing accept/decline email loop takes it from there).
 */
export function ReplaceDialog({
  plan,
  target,
  onClose,
}: {
  plan: PlanWithType
  target: ReplaceTarget | null
  onClose: () => void
}) {
  const engine = useAutoScheduler(plan)
  const { replaceOne, replacing } = useRemoveAssignments(plan)

  const ranked = target
    ? engine.rank(target.position.id, [target.assignment.person_id])
    : []
  const declined = target?.assignment.status === 'declined'

  function pick(person: { id: string; name: string }) {
    if (!target) return
    replaceOne(target.assignment, person, target.position.name, onClose)
  }

  return (
    <Dialog open={!!target} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="flex max-h-[80svh] flex-col sm:max-w-md">
        <DialogHeader>
          <DialogTitle>
            {declined ? 'Find a replacement' : 'Replace person'}
          </DialogTitle>
          <DialogDescription>
            {target ? (
              <>
                {target.position.name} · {target.team.name}
                {declined && (
                  <>
                    {' — '}
                    {fullName(target.assignment.people)} declined
                    {target.assignment.decline_reason
                      ? ` (“${target.assignment.decline_reason}”)`
                      : ''}
                  </>
                )}
              </>
            ) : (
              ''
            )}
          </DialogDescription>
        </DialogHeader>

        <div className="-mx-1 flex-1 overflow-y-auto px-1">
          {engine.isPending ? (
            <p className="text-muted-foreground py-6 text-center text-sm">Loading…</p>
          ) : ranked.length === 0 ? (
            <p className="text-muted-foreground py-6 text-center text-sm">
              No available substitutes — everyone set up for this position is
              unavailable, already serving, or over their limit.
            </p>
          ) : (
            <ul className="flex flex-col gap-1">
              {ranked.map((c, i) => (
                <li key={c.personId}>
                  <button
                    type="button"
                    disabled={replacing}
                    onClick={() => pick({ id: c.personId, name: c.personName })}
                    className="hover:bg-accent flex w-full items-start gap-2 rounded-md px-2 py-2 text-left disabled:opacity-50"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="text-sm font-medium">{c.personName}</span>
                        {i === 0 && (
                          <Badge
                            variant="outline"
                            className="border-primary/40 text-primary shrink-0"
                          >
                            <Sparkles className="size-3" />
                            Suggested
                          </Badge>
                        )}
                        {c.level === 'trainee' && (
                          <Badge
                            variant="outline"
                            className={`shrink-0 ${PROFICIENCY_BADGE_CLASSES.trainee}`}
                          >
                            {PROFICIENCY_LABELS.trainee}
                          </Badge>
                        )}
                      </div>
                      <p className="text-muted-foreground text-xs">{c.reason}</p>
                    </div>
                    <span className="text-muted-foreground shrink-0 pt-0.5 text-xs">
                      {c.monthCount} this month
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      </DialogContent>
    </Dialog>
  )
}
