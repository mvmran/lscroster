// Files in storage that nothing points at any more: an attachment or notice whose
// browser closed before its Undo message did, an upload that never got its row, a
// photo that couldn't be removed when it was replaced. Deleted once they have been
// unlinked for a day (`unlinked_files_due`), by every scheduled reminders pass.

import type { SupabaseClient } from 'npm:@supabase/supabase-js@2'

interface StoredFile {
  bucket_id: string
  name: string
}

/** Each bucket's files together: storage deletes from one bucket at a time. */
export function byBucket(files: StoredFile[]): Map<string, string[]> {
  const buckets = new Map<string, string[]>()
  for (const { bucket_id, name } of files) {
    buckets.set(bucket_id, [...(buckets.get(bucket_id) ?? []), name])
  }
  return buckets
}

/** Returns how many went. One that wouldn't is still on the list next hour. */
export async function sweepUnlinkedFiles(admin: SupabaseClient): Promise<number> {
  const { data, error } = await admin.rpc('unlinked_files_due')
  if (error) throw new Error(error.message)
  let removed = 0
  for (const [bucket, names] of byBucket((data ?? []) as StoredFile[])) {
    const { data: gone, error: removeError } = await admin.storage.from(bucket).remove(names)
    if (removeError) console.error(`Unlinked files in ${bucket} not removed:`, removeError)
    else removed += gone.length
  }
  return removed
}
