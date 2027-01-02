import { toast } from 'sonner'

/**
 * The "Removed · Undo" messages: a small store, outside React so a message
 * outlives the page it came from. The removal has already happened when a
 * message appears; its time is only the chance to take it back, so dropping
 * one early — the limits below, the ✕, a closed tab — never loses anything.
 *
 * `UndoStack` (components/undo-stack.tsx) draws them, and `useUndoableRemove`
 * (lib/use-undoable-remove.ts) is how a list uses them.
 */

/** How long there is to undo. */
export const UNDO_MS = 10_000
/** A pointer resting on the messages holds them, for this long at most. */
export const MAX_PAUSE_MS = 30_000
/** Messages of one kind at a time; the oldest gives way. */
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
  /** What it belongs to (a plan's id), for `finishUndo` to end them together. */
  scope?: string
  message: string
  /** A second, quieter line. */
  detail?: string
  /** Put it back. A rejection keeps the message up, with Try again. */
  undo: () => Promise<void>
}

export interface UndoNotice extends UndoRequest {
  id: number
  status: 'waiting' | 'undoing' | 'failed'
  paused: boolean
  /** Why putting it back failed. */
  error?: string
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

function run(id: number) {
  const clock = clocks.get(id)
  if (!clock) return
  clearTimeout(clock.timer)
  clock.since = Date.now()
  clock.timer = setTimeout(() => drop([id]), clock.left)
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
  // One being put back stays until it's settled, and doesn't count.
  const open = notices.filter((n) => n.status !== 'undoing')
  const sameKind = open.filter((n) => n.kind === request.kind)
  drop(sameKind.slice(0, Math.max(0, sameKind.length - MAX_PER_KIND + 1)).map((n) => n.id))
  const rest = open.filter((n) => notices.includes(n))
  drop(rest.slice(0, Math.max(0, rest.length - MAX_TOTAL + 1)).map((n) => n.id))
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
  if (!isDoubleTap()) dropPressed(id)
}

/** An error whose message is written for the person reading it. */
export class PlainError extends Error {}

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
  if (!notice || notice.status === 'undoing' || isDoubleTap()) return
  clearTimeout(clocks.get(id)?.timer)
  clocks.delete(id)
  patch(id, { status: 'undoing', paused: false, error: undefined })
  try {
    await notice.undo()
    dropPressed(id)
  } catch (error) {
    const reason = reasonFor(error)
    if (notices.some((n) => n.id === id)) patch(id, { status: 'failed', error: reason })
    // Its message was ended meanwhile, by publishing or signing out.
    else toast.error(`Couldn’t undo: ${notice.message}. ${reason}`)
  }
}

/** End the messages of one plan — it has been published, sent or deleted — or all. */
export function finishUndo(scope?: string): void {
  drop(notices.filter((n) => scope === undefined || n.scope === scope).map((n) => n.id))
}
