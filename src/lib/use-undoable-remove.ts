import { hashKey, useMutation, useQueryClient, type QueryKey } from '@tanstack/react-query'
import { toast } from 'sonner'
import { supabase } from '@/lib/supabase'
import { DOUBLE_TAP_MS, FinalError, PlainError, reasonFor, showUndo } from '@/lib/undo'
import type { Tables } from '@/types/database'

/** Tables whose rows nothing else points at, so putting one back is an insert. */
type UndoableTable =
  | 'plan_items'
  | 'plan_times'
  | 'blockout_dates'
  | 'person_pairings'
  | 'person_recurring_unavailability'
  | 'setlist_recipients'

/** Delete a row and hand it back exactly as the database had it. */
async function takeRow<T extends UndoableTable>(table: T, id: string): Promise<Tables<T>> {
  // The union of tables is one TypeScript can't index; they all have `id`.
  const { data, error } = await supabase
    .from(table as 'plan_times')
    .delete()
    .eq('id', id)
    .select()
    .maybeSingle()
  if (error) throw new Error(error.message)
  // RLS refuses a delete by deleting nothing, and so does a row already gone.
  if (!data) throw new PlainError('It may already be gone.')
  return data as unknown as Tables<T>
}

/** Put a row back under its own id. */
export async function putBackRow<T extends UndoableTable>(
  table: T,
  row: Tables<T>,
): Promise<void> {
  const { error } = await supabase.from(table as 'plan_times').insert(row as never)
  // Already there: an earlier try that got through without its answer, or
  // someone has added the same thing since.
  if (!error || error.code === '23505') return
  if (error.code === '23503') throw new FinalError('What it belonged to has since been deleted.')
  throw new Error(error.message)
}

let lastRemoval = 0

interface Target<T extends UndoableTable> {
  /** The cached lists that hold these rows. */
  keys: QueryKey[]
  /** The plan these belong to, when its being published should end the offer. */
  scope?: string
  /** For a row whose place has to be found again. Defaults to an insert. */
  putBack?: (row: Tables<T>) => Promise<void>
}

/**
 * Carries its own target: the page can step to another plan while the delete is
 * on its way, and the hook's arguments with it.
 */
interface Removal<T extends UndoableTable> extends Target<T> {
  id: string
  message: string
  detail?: string
}

/**
 * Remove a row at once and offer Undo, instead of asking first. The row leaves
 * the cached lists straight away; `message` and `detail` are for the Undo
 * message.
 */
export function useUndoableRemove<T extends UndoableTable>({
  table,
  keys,
  scope,
  putBack,
}: Target<T> & { table: T }) {
  const queryClient = useQueryClient()
  const mutationKey = ['undoable-remove', table]

  const { mutate } = useMutation({
    mutationKey,
    // Offline, the default holds the request back in silence, with the row
    // already off the screen. Better to fail and say so.
    networkMode: 'always',
    mutationFn: ({ id }: Removal<T>) => takeRow(table, id),
    onMutate: async ({ id, keys }) => {
      await Promise.all(keys.map((queryKey) => queryClient.cancelQueries({ queryKey })))
      const taken: { key: QueryKey; row: { id: string }; at: number }[] = []
      for (const queryKey of keys) {
        for (const [key, rows] of queryClient.getQueriesData<{ id: string }[]>({ queryKey })) {
          const at = rows?.findIndex((row) => row.id === id) ?? -1
          if (!rows || at < 0) continue
          taken.push({ key, row: rows[at], at })
          queryClient.setQueryData(key, rows.toSpliced(at, 1))
        }
      }
      return taken
    },
    onSuccess: (row, { message, detail, keys, scope, putBack }) => {
      showUndo({
        kind: table,
        scope,
        message,
        detail,
        undo: async () => {
          try {
            await (putBack ? putBack(row) : putBackRow(table, row))
          } catch (error) {
            // Something has changed since this screen read it.
            void refresh(keys)
            throw error
          }
          // So the message goes as the row comes back, not before.
          await refresh(keys)
        },
      })
    },
    onError: (e, _removal, taken) => {
      // By hand: whatever stopped the delete may well stop the refetch too.
      for (const { key, row, at } of taken ?? []) {
        queryClient.setQueryData<{ id: string }[]>(key, (rows) =>
          !rows || rows.some((r) => r.id === row.id) ? rows : rows.toSpliced(at, 0, row),
        )
      }
      toast.error(`Couldn’t remove it. ${reasonFor(e)}`)
    },
    // After the last of a quick run: a refetch between two would briefly show
    // the one still on its way out.
    onSettled: (_row, _error, { keys }) => {
      const running = queryClient.isMutating({
        mutationKey,
        predicate: (m) =>
          hashKey((m.state.variables as Removal<T>).keys) === hashKey(keys),
      })
      if (running === 1) void refresh(keys)
    },
  })
  const refresh = (lists: QueryKey[]) =>
    Promise.all(lists.map((queryKey) => queryClient.invalidateQueries({ queryKey })))

  return {
    mutate: (removal: Pick<Removal<T>, 'id' | 'message' | 'detail'>) => {
      const now = Date.now()
      if (now - lastRemoval < DOUBLE_TAP_MS) return
      lastRemoval = now
      mutate({ ...removal, keys, scope, putBack })
    },
  }
}
