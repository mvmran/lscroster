import { hashKey, useMutation, useQueryClient, type QueryKey } from '@tanstack/react-query'
import { toast } from 'sonner'
import { supabase } from '@/lib/supabase'
import { DOUBLE_TAP_MS, FinalError, PlainError, reasonFor, showUndo } from '@/lib/undo'
import type { Json, Tables } from '@/types/database'

/**
 * The rows that go with one (the foreign keys cascade) and come back with it, by
 * `put_back_removed()`, which has to know each of these tables.
 */
const CHILDREN = {
  team_members: 'team_member_positions(*)',
  conditional_rules: 'conditional_rule_effects(*), plan_rule_mutes(*)',
  plan_templates:
    'plan_template_items(*), plan_template_times(*), plan_template_position_min_counts(*)',
} as const

/** Where the file a row names (`storage_path`) is kept. */
const BUCKETS = {
  plan_attachments: 'plan-attachments',
  song_attachments: 'song-attachments',
  notices: 'notices',
} as const

/** Otherwise, tables whose rows nothing else points at: putting one back is an insert. */
type UndoableTable =
  | keyof typeof CHILDREN
  | keyof typeof BUCKETS
  | 'plan_items'
  | 'plan_times'
  | 'blockout_dates'
  | 'person_pairings'
  | 'person_recurring_unavailability'
  | 'setlist_recipients'
  | 'team_grants'
  | 'permission_templates'

/** The columns that say which row: its `id`, or for a table without one, its key. */
type RowKey = Record<string, string>

/** Delete a row and hand it back exactly as the database had it. */
async function takeRow<T extends UndoableTable>(table: T, key: RowKey): Promise<Tables<T>> {
  // The union of tables is one TypeScript can't index; they're all rows.
  const { data, error } = await supabase
    .from(table as 'plan_times')
    .delete()
    .match(key)
    // The children as well: they're read as they were when the delete began.
    .select((table in CHILDREN ? `*, ${CHILDREN[table as keyof typeof CHILDREN]}` : '*') as '*')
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
  /** Something else has the place now. Left out, that is as good as back. */
  onTaken?: (constraint: string) => Promise<void>,
): Promise<void> {
  const { error } =
    table in CHILDREN
      ? await supabase.rpc('put_back_removed', { p_table: table, p_row: row as Json })
      : await supabase.from(table as 'plan_times').insert(row as never)
  // Already there: an earlier try that got through without its answer, or
  // someone has added the same thing since.
  if (error?.code === '23505') return onTaken?.(error.message)
  if (!error) return
  if (error.code === '23503') throw new FinalError('Something it needs has since been deleted.')
  // RLS: allowed to remove it, but not any more.
  if (error.code === '42501') throw new FinalError('You no longer have access to change this.')
  throw new Error(error.message)
}

/**
 * The row's file, once it can't be put back. Only if the row is still gone: an
 * Undo can have got through without its answer. A file left behind by this, or
 * by a closed browser, is deleted by the server a day later.
 */
async function removeFile(table: keyof typeof BUCKETS, path: string) {
  const { data, error } = await supabase
    .from(table)
    .select('id')
    .eq('storage_path', path)
  if (error || data.length > 0) return
  await supabase.storage.from(BUCKETS[table]).remove([path])
}

/**
 * An Undo that failed can be tried again for as long as the page is open, and by
 * then the server may have deleted the file.
 */
async function checkFile(table: keyof typeof BUCKETS, path: string) {
  const slash = path.lastIndexOf('/')
  const name = path.slice(slash + 1)
  const { data, error } = await supabase.storage
    .from(BUCKETS[table])
    .list(path.slice(0, Math.max(0, slash)), { search: name })
  if (error) throw new Error(error.message)
  if (!data.some((file) => file.name === name)) {
    throw new FinalError('Its file has since been deleted.')
  }
}

const isRow = (row: object, key: RowKey) =>
  Object.entries(key).every(([column, value]) => (row as RowKey)[column] === value)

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
  /** The row's id, or for a table without one, its key columns. */
  id: T extends 'team_grants' ? RowKey : string
  message: string
  detail?: string
}

const keyOf = (id: string | RowKey): RowKey => (typeof id === 'string' ? { id } : id)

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
    mutationFn: ({ id }: Removal<T>) => takeRow(table, keyOf(id)),
    onMutate: async ({ id, keys }) => {
      await Promise.all(keys.map((queryKey) => queryClient.cancelQueries({ queryKey })))
      const taken: { key: QueryKey; row: object; at: number }[] = []
      for (const queryKey of keys) {
        for (const [key, rows] of queryClient.getQueriesData<object[]>({ queryKey })) {
          // A key can also cover something that isn't a list.
          if (!Array.isArray(rows)) continue
          const at = rows.findIndex((row) => isRow(row, keyOf(id)))
          if (at < 0) continue
          taken.push({ key, row: rows[at], at })
          queryClient.setQueryData(key, rows.toSpliced(at, 1))
        }
      }
      return taken
    },
    onSuccess: (row, { message, detail, keys, scope, putBack }) => {
      const path = 'storage_path' in row ? row.storage_path : null
      const fileTable = table in BUCKETS && path ? (table as keyof typeof BUCKETS) : null
      showUndo({
        kind: table,
        scope,
        message,
        detail,
        undo: async () => {
          try {
            if (fileTable && path) await checkFile(fileTable, path)
            await (putBack ? putBack(row) : putBackRow(table, row))
          } catch (error) {
            // Something has changed since this screen read it.
            void refresh(keys)
            throw error
          }
          // So the message goes as the row comes back, not before.
          await refresh(keys)
        },
        cleanUp:
          fileTable && path ? () => void removeFile(fileTable, path) : undefined,
      })
    },
    onError: (e, { id }, taken) => {
      // By hand: whatever stopped the delete may well stop the refetch too.
      for (const { key, row, at } of taken ?? []) {
        queryClient.setQueryData<object[]>(key, (rows) =>
          !rows || rows.some((r) => isRow(r, keyOf(id))) ? rows : rows.toSpliced(at, 0, row),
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
