import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { toast } from 'sonner'
import {
  dismissUndo,
  finishUndo,
  holdUndo,
  MAX_PAUSE_MS,
  PlainError,
  reasonFor,
  DOUBLE_TAP_MS,
  runUndo,
  showUndo,
  UNDO_MS,
  undoNotices,
} from './undo'

const messages = () => undoNotices().map((n) => n.message)
const show = (message: string, kind = 'item', undo = async () => {}, scope?: string) =>
  showUndo({ kind, message, undo, scope })

let clock = Date.now()
beforeEach(() => {
  // Later each time, so one test's last press isn't the next one's double tap.
  vi.useFakeTimers({ now: (clock += 3_600_000) })
  vi.spyOn(console, 'error').mockImplementation(() => {})
})
afterEach(() => {
  finishUndo()
  vi.useRealTimers()
  vi.restoreAllMocks()
})

describe('undo messages', () => {
  it('lasts its time, then goes', () => {
    show('a')
    vi.advanceTimersByTime(UNDO_MS - 1)
    expect(messages()).toEqual(['a'])
    vi.advanceTimersByTime(1)
    expect(messages()).toEqual([])
  })

  it('keeps three of a kind and five in all, the oldest giving way', () => {
    for (const m of ['a', 'b', 'c', 'd']) show(m)
    expect(messages()).toEqual(['b', 'c', 'd'])
    for (const m of ['t1', 't2', 't3']) show(m, 'time')
    expect(messages()).toEqual(['c', 'd', 't1', 't2', 't3'])
  })

  it('stops the clock while held, for a limited time', () => {
    show('a')
    vi.advanceTimersByTime(4_000)
    holdUndo(true)
    vi.advanceTimersByTime(20_000)
    expect(undoNotices()[0].paused).toBe(true)
    holdUndo(false)
    vi.advanceTimersByTime(5_999)
    expect(messages()).toEqual(['a'])
    vi.advanceTimersByTime(1)
    expect(messages()).toEqual([])

    show('b')
    holdUndo(true)
    vi.advanceTimersByTime(MAX_PAUSE_MS + UNDO_MS - 1)
    expect(messages()).toEqual(['b'])
    vi.advanceTimersByTime(1)
    expect(messages()).toEqual([])
  })

  it('holds a message that arrives while the others are held', () => {
    show('a')
    holdUndo(true)
    show('b')
    expect(undoNotices().every((n) => n.paused)).toBe(true)
  })

  it('undoes once, and goes', async () => {
    const undo = vi.fn(async () => {})
    show('a', 'item', undo)
    const { id } = undoNotices()[0]
    await Promise.all([runUndo(id), runUndo(id)])
    expect(undo).toHaveBeenCalledTimes(1)
    expect(messages()).toEqual([])
  })

  it('stays, without a clock, when undoing fails, and can be tried again', async () => {
    const undo = vi.fn().mockRejectedValueOnce(new Error('TypeError: Failed to fetch')).mockResolvedValue(undefined)
    show('a', 'item', undo)
    const { id } = undoNotices()[0]
    await runUndo(id)
    expect(undoNotices()[0]).toMatchObject({ status: 'failed', error: 'Check your connection.' })
    vi.advanceTimersByTime(UNDO_MS * 10)
    expect(messages()).toEqual(['a'])
    await runUndo(id)
    expect(messages()).toEqual([])
  })

  it('keeps one being put back until it is settled', async () => {
    let fail: (error: Error) => void = () => {}
    show('a', 'item', () => new Promise<void>((_, reject) => (fail = reject)))
    const undoing = runUndo(undoNotices()[0].id)
    for (const m of ['b', 'c', 'd', 'e']) show(m)
    expect(messages()).toEqual(['a', 'c', 'd', 'e'])
    fail(new Error('boom'))
    await undoing
    expect(undoNotices()[0]).toMatchObject({ message: 'a', status: 'failed' })
  })

  it('says so when an undo fails after its message has gone', async () => {
    const toasted = vi.spyOn(toast, 'error').mockReturnValue(1)
    show('a', 'item', () => Promise.reject(new PlainError('Gone.')), 'plan-1')
    const undoing = runUndo(undoNotices()[0].id)
    finishUndo('plan-1')
    await undoing
    expect(toasted).toHaveBeenCalledWith('Couldn’t undo: a. Gone.')
  })

  it('takes a double tap as one press', async () => {
    for (const m of ['a', 'b', 'c']) show(m)
    const [a, b, c] = undoNotices().map((n) => n.id)
    dismissUndo(c)
    dismissUndo(b)
    await runUndo(b)
    expect(messages()).toEqual(['a', 'b'])
    vi.advanceTimersByTime(DOUBLE_TAP_MS)
    await runUndo(b)
    dismissUndo(a)
    expect(messages()).toEqual(['a'])
  })

  it('shows only reasons written for people', () => {
    expect(reasonFor(new PlainError('It may already be gone.'))).toBe('It may already be gone.')
    expect(reasonFor(new Error('<html>503</html>'))).toMatch(/^Something went wrong/)
  })

  it('ends one plan’s messages, one message, or all', () => {
    show('a', 'item', undefined, 'plan-1')
    show('b', 'time', undefined, 'plan-2')
    show('c', 'blockout')
    finishUndo('plan-1')
    expect(messages()).toEqual(['b', 'c'])
    dismissUndo(undoNotices()[0].id)
    expect(messages()).toEqual(['c'])
    finishUndo()
    expect(messages()).toEqual([])
  })
})
