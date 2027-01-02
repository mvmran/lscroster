import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { createPortal } from 'react-dom'
import { AlertCircle, Check, ChevronDown, Loader2, Undo2, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import {
  dismissUndo,
  holdUndo,
  runUndo,
  subscribeUndo,
  UNDO_MS,
  undoNotices,
  type UndoNotice,
} from '@/lib/undo'

/**
 * The Undo messages, bottom right, newest at the bottom. On a phone, either
 * way up, only the newest shows, with "+2 more" to open the rest. Mounted once, beside the
 * toaster — which sits above it, by the `--undo-height` this sets.
 */
export function UndoStack() {
  const notices = useSyncExternalStore(subscribeUndo, undoNotices)
  const [expanded, setExpanded] = useState(false)
  const ref = useRef<HTMLDivElement>(null)
  const showing = notices.length > 0
  // Someone reading: a mouse resting on them, or a keyboard among them.
  const reading = useRef({ pointer: false, keyboard: false })

  // Nothing left to open: the next message starts closed again.
  if (expanded && notices.length < 2) {
    setExpanded(false)
  }
  const updateHold = useCallback(
    () => holdUndo(expanded || reading.current.pointer || reading.current.keyboard),
    [expanded],
  )
  useEffect(() => {
    // A message that goes takes the focus with it, and needn't say so.
    if (!ref.current?.contains(document.activeElement)) reading.current.keyboard = false
    if (!showing) reading.current.pointer = false
    updateHold()
  }, [notices.length, showing, updateHold])

  useEffect(() => {
    const el = ref.current
    if (!el) return
    const root = document.documentElement
    const observer = new ResizeObserver(() =>
      root.style.setProperty('--undo-height', `${el.offsetHeight + 8}px`),
    )
    observer.observe(el)
    // An open dialog closes on a press or focus outside it, heard on the
    // document. Undoing something mustn't shut the form someone is filling in.
    const keep = (event: Event) => event.stopPropagation()
    el.addEventListener('pointerdown', keep)
    el.addEventListener('focusin', keep)
    // Here rather than onFocus, which `keep` stops React from hearing.
    const focus = (event: FocusEvent) => {
      reading.current.keyboard =
        event.type === 'focusin' && (event.target as Element).matches(':focus-visible')
      updateHold()
    }
    el.addEventListener('focusin', focus)
    el.addEventListener('focusout', focus)
    return () => {
      el.removeEventListener('focusin', focus)
      el.removeEventListener('focusout', focus)
      observer.disconnect()
      root.style.removeProperty('--undo-height')
      el.removeEventListener('pointerdown', keep)
      el.removeEventListener('focusin', keep)
    }
  }, [showing, updateHold])

  if (!showing) return null
  const more = notices.length - 1

  return createPortal(
    <div
      ref={ref}
      role="region"
      aria-label="Recently removed"
      aria-live="polite"
      // Over dialogs (z-50), under menus (z-70), which open beside the rows being
      // removed. An open dialog switches pointer events off for the rest of the page.
      className="pointer-events-auto fixed inset-x-4 bottom-[max(1rem,env(safe-area-inset-bottom))] z-[60] flex flex-col gap-2 sm:left-auto sm:w-96 print:hidden"
      // A press leaves the focus where it was, in the form someone is filling in.
      onMouseDown={(e) => e.preventDefault()}
      onPointerEnter={(e) => {
        reading.current.pointer = e.pointerType === 'mouse'
        updateHold()
      }}
      onPointerLeave={() => {
        reading.current.pointer = false
        updateHold()
      }}
    >
      {more > 0 && (
        <Button
          variant="outline"
          size="sm"
          className="bg-popover hidden self-end compact:inline-flex"
          aria-expanded={expanded}
          onClick={() => setExpanded(!expanded)}
        >
          <ChevronDown className={expanded ? 'size-4' : 'size-4 rotate-180'} />
          {expanded ? 'Show less' : `+${more} more`}
        </Button>
      )}
      {notices.map((notice, i) => (
        <UndoMessage key={notice.id} notice={notice} hiddenOnPhone={!expanded && i < more} />
      ))}
    </div>,
    document.body,
  )
}

function UndoMessage({
  notice,
  hiddenOnPhone,
}: {
  notice: UndoNotice
  hiddenOnPhone: boolean
}) {
  const failed = notice.status === 'failed'
  const over = notice.status === 'finishing' || notice.status === 'done'
  return (
    <div
      // Invisible, not `hidden`: that would start the line again when it's shown.
      className={`bg-popover text-popover-foreground shadow-float animate-in fade-in-0 slide-in-from-bottom-4 relative flex items-center gap-2 overflow-hidden rounded-lg border py-2.5 pr-2 pl-4 ${hiddenOnPhone ? 'compact:invisible compact:absolute' : ''}`}
    >
      <div className="min-w-0 flex-1">
        <p className="line-clamp-2 text-sm font-medium break-words">{notice.message}</p>
        {failed ? (
          <p className="text-destructive text-xs">Couldn’t undo. {notice.error}</p>
        ) : (
          notice.detail && (
            <p className="text-muted-foreground line-clamp-2 text-xs">{notice.detail}</p>
          )
        )}
      </div>
      {over ? (
        <span className="text-muted-foreground flex size-10 shrink-0 items-center justify-center">
          {notice.error ? (
            <AlertCircle className="size-4" />
          ) : notice.status === 'done' ? (
            <Check className="size-4" />
          ) : (
            <Loader2 className="size-4 animate-spin" />
          )}
        </span>
      ) : (
        <>
          {!notice.final && (
            <Button
              variant="outline"
              size="sm"
              className="max-sm:h-10"
              disabled={notice.status === 'undoing'}
              onClick={() => void runUndo(notice.id)}
            >
              {notice.status === 'undoing' ? (
                <Loader2 className="size-4 animate-spin" />
              ) : (
                <Undo2 className="size-4" />
              )}
              {failed ? 'Try again' : 'Undo'}
            </Button>
          )}
          <Button
            variant="ghost"
            size="icon"
            className="size-8 shrink-0 max-sm:size-10"
            disabled={notice.status === 'undoing'}
            onClick={() => dismissUndo(notice.id)}
            aria-label="Close — keep it removed"
            title="Close — keep it removed"
          >
            <X className="size-4" />
          </Button>
        </>
      )}
      {notice.status === 'waiting' && (
        <span
          aria-hidden
          className="undo-line bg-primary absolute inset-x-0 bottom-0 h-[3px] origin-left"
          style={{
            animationDuration: `${UNDO_MS}ms`,
            animationPlayState: notice.paused ? 'paused' : 'running',
          }}
        />
      )}
    </div>
  )
}
