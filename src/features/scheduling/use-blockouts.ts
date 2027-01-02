import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { supabase } from '@/lib/supabase'
import { FinalError, PlainError } from '@/lib/undo'
import { putBackRow, useUndoableRemove } from '@/lib/use-undoable-remove'
import { blockoutDates, overlappingBlockout } from '@/features/scheduling/scheduling-utils'
import type { Tables, TablesInsert } from '@/types/database'

export const blockoutKeys = {
  all: ['blockouts'] as const,
  ofPerson: (personId: string) => ['blockouts', personId] as const,
}

/** All visible blockouts — coordinators see everyone's (RLS), members their own. */
export function useBlockouts() {
  return useQuery({
    queryKey: blockoutKeys.all,
    queryFn: async () => {
      const { data, error } = await supabase
        .from('blockout_dates')
        .select('*')
        .order('start_date')
      if (error) throw new Error(error.message)
      return data
    },
    staleTime: 60 * 1000,
  })
}

export function usePersonBlockouts(personId: string | undefined) {
  return useQuery({
    queryKey: blockoutKeys.ofPerson(personId ?? ''),
    enabled: !!personId,
    queryFn: async () => {
      const { data, error } = await supabase
        .from('blockout_dates')
        .select('*')
        .eq('person_id', personId!)
        .order('start_date')
      if (error) throw new Error(error.message)
      return data
    },
  })
}

function useInvalidateBlockouts() {
  const queryClient = useQueryClient()
  return () => queryClient.invalidateQueries({ queryKey: blockoutKeys.all })
}

export function useCreateBlockout() {
  const invalidate = useInvalidateBlockouts()
  return useMutation({
    mutationFn: async (values: TablesInsert<'blockout_dates'>) => {
      // The form has checked its own list; this one may have changed since, on
      // another device.
      const { data, error: readError } = await supabase
        .from('blockout_dates')
        .select('*')
        .eq('person_id', values.person_id)
      if (readError) throw new Error(readError.message)
      const clash = overlappingBlockout(
        data,
        values.person_id,
        values.start_date,
        values.end_date,
      )
      if (clash) throw new PlainError(`Already blocked out ${blockoutDates(clash)}.`)
      const { error } = await supabase.from('blockout_dates').insert(values)
      if (error) throw new Error(error.message)
    },
    // After a failure too: a clash means this screen's list is out of date.
    onSettled: invalidate,
  })
}

/**
 * Each removed blockout's fellows at the time. Overlaps were once allowed, and
 * one that was already there doesn't stand in the way of an Undo.
 */
const fellows = new Map<string, Set<string>>()

/** Removes at once and offers Undo. */
export function useDeleteBlockout() {
  const queryClient = useQueryClient()
  const remove = useUndoableRemove({
    table: 'blockout_dates',
    keys: [blockoutKeys.all],
    putBack: async (row) => {
      const { data, error } = await supabase
        .from('blockout_dates')
        .select('*')
        .eq('person_id', row.person_id)
      if (error) throw new Error(error.message)
      const since = data.filter((b) => !fellows.get(row.id)?.has(b.id))
      const clash = overlappingBlockout(since, row.person_id, row.start_date, row.end_date)
      if (!clash) return putBackRow('blockout_dates', row)
      // The same dates added again since: they are back already.
      if (clash.start_date === row.start_date && clash.end_date === row.end_date) return
      throw new FinalError('Another blockout added since covers some of these dates.')
    },
  })
  return {
    mutate: (removal: Parameters<typeof remove.mutate>[0]) => {
      const list = queryClient.getQueryData<Tables<'blockout_dates'>[]>(blockoutKeys.all)
      // And any removed before it, which may be put back first.
      fellows.set(removal.id, new Set([...fellows.keys(), ...(list ?? []).map((b) => b.id)]))
      remove.mutate(removal)
    },
  }
}
