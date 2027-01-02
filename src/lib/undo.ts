import { toast } from 'sonner'

/**
 * The "Removed · Undo" messages: a small store, outside React so a message
 * outlives the page it came from. The removal has already happened when a
 * message appears; its time is only the chance to take it back, so dropping
 * one early — the limits below, the ✕, a closed tab — never loses anything.
 * What is left to do afterwards (`finish`: an email) the server does by itself
 * when nobody asks it to.
 *
 * `UndoStack` (components/undo-stack.tsx) draws them, and `useUndoableRemove`
 * (lib/use-undoable-remove.ts) is how a list uses them.
 */

/** How long there is to undo. */
export const UNDO_MS = 10_000
/** A pointer resting on the messages holds them, for this long at most. */
export const MAX_PAUSE_MS = 30_000
/** How long a message stays to say what its `finish` did. */
export const DONE_MS = 4_000
/** Messages of one kind at a time, unless it asks for more; the oldest gives way. */
export const MAX_PER_KIND = 3
/** Messages of every kind together. */
export const MAX_TOTAL = 5
/**
 * A second press this soon is a double tap. The next row or message has moved
 * under the finger by then, and nothing asks first, so it's ignored.
 */
export const DOUBLE_TAP_MS = 500

export interface UndoRequest {
  /** What was removed — `MAX_PER_KIND` counts these separately. */
  kind: string
  /** Instead of `MAX_PER_KIND`. */
  limit?: number
  /** What it belongs to (a plan's id), for `finishUndo` to end them together. */
  scope?: string
  message: string
  /** A second, quieter line. */
  detail?: string
  /** Put it back. A rejection keeps the message up, with Try again. */
  undo: () => Promise<void>
  /**
   * Once it can't be undone any more: what was waiting for that. Resolves with
   * what to say about it, in place of `detail`; never rejects.
   */
  finish?: () => Promise<{ detail: string; failed?: boolean }>
  /** In place of `detail` while it runs. */
  finishing?: string
  /**
   * The same, for what nobody needs telling about (deleting a file). Not called
   * once signed out, or while it's being put back: the server does it in time.
   */
  cleanUp?: () => void
  /** The things it covers, for `settleUndo` when they are put back another way. */
  covers?: string[]
}

export interface UndoNotice extends UndoRequest {
  id: number
  status: 'waiting' | 'undoing' | 'failed' | 'finishing' | 'done'
  paused: boolean
  /** Why putting it back failed, or that what was waiting did. */
  error?: string
  /** It can't be put back: no use trying again. */
  final?: boolean
}

interface Clock {
  timer?: ReturnType<typeof setTimeout>
  /** When the running stretch began, or the pause while paused. */
  since: number
  left: number
  pauseLeft: number
}

let notices: readonly UndoNotice[] = []
let held = false
let nextId = 1
/** When a press last made a message go. */
let pressedAway = -Infinity
const clocks = new Map<number, Clock>()
const listeners = new Set<() => void>()

function publish(next: readonly UndoNotice[]) {
  notices = next
  for (const listener of listeners) listener()
}

function patch(id: number, change: Partial<UndoNotice>) {
  publish(notices.map((n) => (n.id === id ? { ...n, ...change } : n)))
}

function drop(ids: Iterable<number>) {
  const gone = new Set(ids)
  if (gone.size === 0) return
  for (const id of gone) {
    clearTimeout(clocks.get(id)?.timer)
    clocks.delete(id)
  }
  publish(notices.filter((n) => !gone.has(n.id)))
  // The pointer can't leave a message that has gone.
  if (notices.length === 0) held = false
}

/** Still offering Undo. */
const isOpen = (n: UndoNotice) => n.status === 'waiting' || n.status === 'failed'

/** The chance to undo is over: do what was waiting for that, say so, and go. */
async function close(id: number): Promise<void> {
  const notice = notices.find((n) => n.id === id)
  if (!notice || !isOpen(notice)) return
  if (!notice.finish) return end([notice])
  clearTimeout(clocks.get(id)?.timer)
  clocks.delete(id)
  patch(id, {
    status: 'finishing',
    paused: false,
    error: undefined,
    detail: notice.finishing ?? notice.detail,
  })
  const { detail, failed } = await notice.finish()
  patch(id, { status: 'done', detail, error: failed ? detail : undefined })
  setTimeout(() => drop([id]), DONE_MS)
}

/** Gone from the screen, and whatever was waiting for that done behind it. */
function end(out: readonly UndoNotice[]) {
  drop(out.map((n) => n.id))
  for (const n of out) {
    if (!isOpen(n)) continue
    void n.finish?.()
    n.cleanUp?.()
  }
}

function run(id: number) {
  const clock = clocks.get(id)
  if (!clock) return
  clearTimeout(clock.timer)
  clock.since = Date.now()
  clock.timer = setTimeout(() => void close(id), clock.left)
}

function pause(id: number) {
  const clock = clocks.get(id)
  if (!clock || clock.pauseLeft <= 0) return
  clearTimeout(clock.timer)
  clock.left = Math.max(0, clock.left - (Date.now() - clock.since))
  clock.since = Date.now()
  clock.timer = setTimeout(() => resume(id), clock.pauseLeft)
  patch(id, { paused: true })
}

function resume(id: number) {
  const clock = clocks.get(id)
  if (!clock || !notices.some((n) => n.id === id && n.paused)) return
  clock.pauseLeft = Math.max(0, clock.pauseLeft - (Date.now() - clock.since))
  patch(id, { paused: false })
  run(id)
}

export function subscribeUndo(listener: () => void) {
  listeners.add(listener)
  return () => void listeners.delete(listener)
}

/** Oldest first. */
export const undoNotices = () => notices

export function showUndo(request: UndoRequest): void {
  const id = nextId++
  // One being put back or finished stays until it's settled, and doesn't count.
  const limit = request.limit ?? MAX_PER_KIND
  const sameKind = notices.filter((n) => isOpen(n) && n.kind === request.kind)
  end(sameKind.slice(0, Math.max(0, sameKind.length - limit + 1)))
  const open = notices.filter(isOpen)
  end(open.slice(0, Math.max(0, open.length - MAX_TOTAL + 1)))
  clocks.set(id, { since: Date.now(), left: UNDO_MS, pauseLeft: MAX_PAUSE_MS })
  publish([...notices, { ...request, id, status: 'waiting', paused: false }])
  run(id)
  if (held) pause(id)
}

/** Hold every message while someone is reading them. */
export function holdUndo(on: boolean): void {
  if (held === on) return
  held = on
  for (const n of notices) {
    if (n.status === 'waiting') (on ? pause : resume)(n.id)
  }
}

function dropPressed(id: number) {
  drop([id])
  pressedAway = Date.now()
}

const isDoubleTap = () => Date.now() - pressedAway < DOUBLE_TAP_MS

/** The ✕: the removal stands. */
export function dismissUndo(id: number): void {
  if (isDoubleTap()) return
  // One with something to finish stays to say so, so nothing moves.
  const notice = notices.find((n) => n.id === id)
  if (notice?.finish) void close(id)
  else if (notice) {
    end([notice])
    pressedAway = Date.now()
  }
}

/** An error whose message is written for the person reading it. */
export class PlainError extends Error {}

/** One that trying again can't get past. */
export class FinalError extends PlainError {}

/**
 * Why a request failed, for people. What the server or browser says goes to the
 * console instead: it can be SQL, or a proxy's whole HTML page.
 */
export function reasonFor(error: unknown): string {
  if (error instanceof PlainError) return error.message
  console.error(error)
  const message = error instanceof Error ? error.message : ''
  if (/failed to fetch|load failed|networkerror/i.test(message)) return 'Check your connection.'
  return 'Something went wrong. Try again in a moment.'
}

/** Undo, or try again. Resolves once it's settled; never rejects. */
export async function runUndo(id: number): Promise<void> {
  const notice = notices.find((n) => n.id === id)
  if (!notice || !isOpen(notice) || isDoubleTap()) return
  clearTimeout(clocks.get(id)?.timer)
  clocks.delete(id)
  patch(id, { status: 'undoing', paused: false, error: undefined })
  try {
    await notice.undo()
    dropPressed(id)
  } catch (error) {
    const reason = reasonFor(error)
    if (notices.some((n) => n.id === id)) {
      const final = error instanceof FinalError
      patch(id, { status: 'failed', error: reason, final })
      // Nothing more to press, so it goes when it has been read.
      if (final) {
        clocks.set(id, { since: Date.now(), left: UNDO_MS, pauseLeft: MAX_PAUSE_MS })
        run(id)
      }
    }
    // Its message was ended meanwhile, by publishing or signing out.
    else toast.error(`Couldn’t undo: ${notice.message}. ${reason}`)
  }
}

/** End the messages of one plan — it has been published, sent or deleted — or all. */
export function finishUndo(scope?: string): void {
  // Signed out: whatever is left to finish, the server does in its own time.
  if (scope === undefined) return drop(notices.map((n) => n.id))
  const ending = notices.filter((n) => n.scope === scope)
  end(ending.filter((n) => !n.finish))
  for (const n of ending) void close(n.id)
}

/** Put back another way (added again by hand): nothing left to undo or finish. */
export function settleUndo(things: readonly string[]): void {
  for (const n of notices) {
    if (!n.covers || !isOpen(n)) continue
    const left = n.covers.filter((c) => !things.includes(c))
    if (left.length === 0) drop([n.id])
    else if (left.length < n.covers.length) patch(n.id, { covers: left })
  }
}
