import { useMemo, useRef, useState } from 'react'
import { format } from 'date-fns'
import { Loader2 } from 'lucide-react'
import type { DateRange } from 'react-day-picker'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Calendar } from '@/components/ui/calendar'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { useCurrentPerson } from '@/features/auth/use-current-person'
import { usePeopleManagedBy } from '@/features/people/use-people'
import { fullName } from '@/features/people/person-utils'
import { blockoutDates, overlappingBlockout } from '@/features/scheduling/scheduling-utils'
import { useBlockouts, useCreateBlockout } from '@/features/scheduling/use-blockouts'

/** Add a blockout: pick a date range on the calendar, optional reason. */
export function BlockoutDialog({
  personId,
  open,
  onOpenChange,
}: {
  personId: string
  open: boolean
  onOpenChange: (open: boolean) => void
}) {
  const createBlockout = useCreateBlockout()
  const [range, setRange] = useState<DateRange | undefined>()
  const [reason, setReason] = useState('')

  const { data: me } = useCurrentPerson()
  const { data: managed = [] } = usePeopleManagedBy(me?.id)

  const [targetId, setTargetId] = useState(personId)

  const accounts = useMemo(() => {
    if (!me) return []
    return [
      { id: me.id, name: fullName(me) },
      ...managed.map((p) => ({ id: p.id, name: fullName(p) })),
    ]
  }, [me, managed])

  const { data: blockouts } = useBlockouts()
  const start = range?.from && format(range.from, 'yyyy-MM-dd')
  const end = range?.from && format(range.to ?? range.from, 'yyyy-MM-dd')
  const clash =
    start && end ? overlappingBlockout(blockouts ?? [], targetId, start, end) : undefined
  // A double click's second press comes before `isPending` turns the button off.
  const saving = useRef(false)

  // Dates left from a cancelled one would be out of sight, and stretched by the
  // next tap.
  function close() {
    onOpenChange(false)
    setRange(undefined)
    setReason('')
  }

  async function save() {
    if (!start || !end || clash || saving.current) return
    saving.current = true
    try {
      await createBlockout.mutateAsync({
        person_id: targetId,
        start_date: start,
        end_date: end,
        reason: reason.trim() || null,
      })
      toast.success('Blockout added')
      close()
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Could not save')
    } finally {
      saving.current = false
    }
  }

  return (
    <Dialog open={open} onOpenChange={(next) => (next ? onOpenChange(true) : close())}>
      <DialogContent className="sm:max-w-fit">
        <DialogHeader>
          <DialogTitle>Add blockout</DialogTitle>
          <DialogDescription>
            Dates you're unavailable — leaders see them when scheduling.
          </DialogDescription>
        </DialogHeader>
        <div className="flex flex-col items-center gap-4">
          {accounts.length > 1 && (
            <div className="w-full flex items-center justify-start gap-2">
              <span className="text-sm text-muted-foreground whitespace-nowrap">Blockout for</span>
              <div className="flex-1 max-w-[240px]">
                <Select value={targetId} onValueChange={setTargetId}>
                  <SelectTrigger className="h-8 text-sm w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {accounts.map((acc) => (
                      <SelectItem key={acc.id} value={acc.id}>
                        {acc.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </div>
          )}
          <Calendar
            mode="range"
            selected={range}
            onSelect={setRange}
            numberOfMonths={1}
            disabled={{ before: new Date() }}
            className="rounded-md border"
          />
          {clash && (
            <p role="alert" className="text-destructive w-full max-w-72 text-sm">
              Already blocked out {blockoutDates(clash)}. Choose other dates, or remove
              that blockout first.
            </p>
          )}
          <div className="flex w-full flex-col gap-2">
            <Label htmlFor="bo-reason">Reason (optional)</Label>
            <Input
              id="bo-reason"
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder="e.g. Away on holidays"
            />
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={close}>
            Cancel
          </Button>
          <Button
            onClick={save}
            // The list is what an overlap is checked against.
            disabled={createBlockout.isPending || !range?.from || !!clash || !blockouts}
          >
            {createBlockout.isPending && <Loader2 className="size-4 animate-spin" />}
            Add blockout
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
