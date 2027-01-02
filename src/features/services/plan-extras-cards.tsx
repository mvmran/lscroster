import { Fragment, useEffect, useMemo, useRef, useState } from 'react'
import {
  ChevronRight,
  Clock,
  Download,
  FileText,
  Headphones,
  Loader2,
  Music,
  Paperclip,
  Plus,
  Printer,
  Trash2,
  Upload,
  X,
} from 'lucide-react'
import { useSearchParams } from 'react-router-dom'
import { toast } from 'sonner'
import { ConfirmDialog } from '@/components/confirm-dialog'
import { Button } from '@/components/ui/button'
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Skeleton } from '@/components/ui/skeleton'
import { downloadLyricsSheetPdf } from '@/features/services/lyrics-sheet-pdf'
import { ChordNotationToggle } from '@/features/services/chord-notation-toggle'
import { LyricsReadView } from '@/features/services/lyrics-read-view'
import { ClickBubble, PadBubble } from '@/features/services/sound-bubbles'
import { useChordNotation } from '@/features/services/use-chord-notation'
import { LAYER_LABELS } from '@/features/services/lyric-layers'
import { sequenceSteps } from '@/features/services/lyric-sections'
import { tintOf } from '@/features/services/section-tints'
import { useLongLyrics } from '@/features/services/use-long-lyrics'
import {
  buildArrangementIndex,
  buildLyricsSheet,
  formatStartTime,
  lyricsSheetMeta,
  playableUrl,
} from '@/features/services/service-utils'
import {
  useDeletePlanAttachment,
  useOpenPlanAttachment,
  usePlanAttachments,
  useUploadPlanAttachment,
} from '@/features/services/use-plan-attachments'
import { usePlanItems, usePlanLyrics } from '@/features/services/use-plan-items'
import { usePlanTimeMutations, usePlanTimes } from '@/features/services/use-plan-times'
import { useSongs } from '@/features/services/use-songs'
import { useChurchSettings } from '@/features/settings/use-church-settings'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'

const MAX_ATTACHMENT_MB = 25

/** Layers the lyrics-sheet PDF can render (native script is not printable). */
type PrintLayer = 'meaning' | 'chords'

/** Labelled times (rehearsal, service…) shown in My Schedule and emails. */
export function PlanTimesCard({
  planId,
  planLabel,
  canManage,
}: {
  planId: string
  /** "From the Sunday 10 January plan", for the Undo message. */
  planLabel: string
  canManage: boolean
}) {
  const { data: times, isPending } = usePlanTimes(planId)
  const { add, remove } = usePlanTimeMutations(planId)
  const [label, setLabel] = useState('')
  const [time, setTime] = useState('')

  if (!canManage && (times ?? []).length === 0) return null

  function addTime() {
    if (!label.trim() || !time) return
    add.mutate(
      { label: label.trim(), start_time: `${time}:00` },
      {
        onSuccess: () => {
          setLabel('')
          setTime('')
        },
        onError: (e) => toast.error(e.message),
      },
    )
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>Times</CardTitle>
        <CardDescription>
          Rehearsal and service times — included in scheduling emails and My
          Schedule.
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-2">
        {isPending ? (
          <Skeleton className="h-10 w-full" />
        ) : (times ?? []).length === 0 ? (
          <p className="text-muted-foreground flex items-center gap-2 text-sm">
            <Clock className="size-4" />
            No times added — emails fall back to the service type's start time.
          </p>
        ) : (
          <ul className="flex flex-col gap-1">
            {(times ?? []).map((t) => (
              <li
                key={t.id}
                className="hover:bg-accent/40 flex items-center gap-2 rounded-md px-2 py-1.5"
              >
                <span className="min-w-0 flex-1 truncate text-sm font-medium">
                  {t.label}
                </span>
                <span className="text-muted-foreground text-sm tabular-nums">
                  {formatStartTime(t.start_time)}
                </span>
                {canManage && (
                  <Button
                    variant="ghost"
                    size="icon"
                    className="size-8"
                    onClick={() =>
                      remove.mutate({
                        id: t.id,
                        message: `Removed ${t.label} ${formatStartTime(t.start_time) ?? ''}`,
                        detail: planLabel,
                      })
                    }
                    aria-label={`Remove ${t.label}`}
                    title="Remove this time from the plan"
                  >
                    <X className="size-4" />
                  </Button>
                )}
              </li>
            ))}
          </ul>
        )}
        {canManage && (
          <form
            className="flex flex-wrap gap-2"
            onSubmit={(e) => {
              e.preventDefault()
              addTime()
            }}
          >
            <Input
              value={label}
              onChange={(e) => setLabel(e.target.value)}
              placeholder="e.g. Rehearsal"
              className="h-9 flex-1"
              aria-label="Time label"
            />
            <Input
              type="time"
              value={time}
              onChange={(e) => setTime(e.target.value)}
              className="h-9 w-32"
              aria-label="Start time"
            />
            <span
              className="inline-flex"
              title={
                !label.trim() || !time ? 'Type a label and a time first' : undefined
              }
            >
              <Button
                type="submit"
                variant="outline"
                size="sm"
                className="h-9"
                disabled={add.isPending || !label.trim() || !time}
                title="Add this time to the plan"
              >
                <Plus className="size-4" />
                Add
              </Button>
            </span>
          </form>
        )}
      </CardContent>
    </Card>
  )
}

/** Files on the plan itself (run sheets, stage layouts…). */
export function PlanAttachmentsCard({
  planId,
  canManage,
}: {
  planId: string
  canManage: boolean
}) {
  const { data: attachments, isPending } = usePlanAttachments(planId)
  const upload = useUploadPlanAttachment(planId)
  const remove = useDeletePlanAttachment(planId)
  // The file goes for good, so deleting one asks first.
  const [toDelete, setToDelete] = useState<NonNullable<typeof attachments>[number] | null>(
    null,
  )
  const open = useOpenPlanAttachment()
  const fileInputRef = useRef<HTMLInputElement>(null)

  if (!canManage && (attachments ?? []).length === 0) return null

  function onFileChosen(event: React.ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0]
    event.target.value = ''
    if (!file) return
    if (file.size > MAX_ATTACHMENT_MB * 1024 * 1024) {
      toast.error(`Files must be under ${MAX_ATTACHMENT_MB} MB`)
      return
    }
    upload.mutate(file, {
      onSuccess: () => toast.success(`Uploaded ${file.name}`),
      onError: (e) => toast.error(e.message),
    })
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>Attachments</CardTitle>
        <CardDescription>
          Files for this plan — visible to everyone who can see the plan.
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-2">
        {isPending ? (
          <Skeleton className="h-10 w-full" />
        ) : !attachments || attachments.length === 0 ? (
          <p className="text-muted-foreground flex items-center gap-2 text-sm">
            <Paperclip className="size-4" />
            No attachments yet.
          </p>
        ) : (
          <ul className="flex flex-col gap-1">
            {attachments.map((attachment) => (
              <li
                key={attachment.id}
                className="hover:bg-accent/40 flex items-center gap-2 rounded-md px-2 py-1.5"
              >
                <FileText className="text-muted-foreground size-4 shrink-0" />
                <span className="min-w-0 flex-1 truncate text-sm">
                  {attachment.label}
                </span>
                <Button
                  variant="ghost"
                  size="icon"
                  className="size-8"
                  onClick={() =>
                    open.mutate(attachment, { onError: (e) => toast.error(e.message) })
                  }
                  aria-label={`Download ${attachment.label}`}
                  title="Open or save this file"
                >
                  <Download className="size-4" />
                </Button>
                {canManage && (
                  <Button
                    variant="ghost"
                    size="icon"
                    className="size-8"
                    onClick={() => setToDelete(attachment)}
                    aria-label={`Delete ${attachment.label}`}
                    title="Delete this file from the plan"
                  >
                    <Trash2 className="size-4" />
                  </Button>
                )}
              </li>
            ))}
          </ul>
        )}
        {canManage && (
          <div>
            <input
              ref={fileInputRef}
              type="file"
              className="hidden"
              onChange={onFileChosen}
            />
            <Button
              variant="outline"
              onClick={() => fileInputRef.current?.click()}
              disabled={upload.isPending}
              title={`Attach a file to this plan (max ${MAX_ATTACHMENT_MB} MB)`}
            >
              {upload.isPending ? (
                <Loader2 className="size-4 animate-spin" />
              ) : (
                <Upload className="size-4" />
              )}
              Upload file
            </Button>
          </div>
        )}
      </CardContent>
      <ConfirmDialog
        open={toDelete !== null}
        onOpenChange={(open) => !open && setToDelete(null)}
        title={`Delete “${toDelete?.label ?? 'this attachment'}”?`}
        confirmLabel="Delete"
        onConfirm={() => {
          if (toDelete) {
            remove.mutate(toDelete, {
              onSuccess: () => toast.success('Attachment removed'),
              onError: (e) => toast.error(e.message),
            })
          }
          setToDelete(null)
        }}
      >
        <p>
          The file is deleted for everyone who can see this plan, and can’t be
          restored. Keep your own copy if you might need it again.
        </p>
      </ConfirmDialog>
    </Card>
  )
}

/**
 * The order a song is sung in, as the lyrics editor's pills in short form
 * (I V V2 C …), coloured the same way. With Long Lyrics off the sheet shows
 * each section once, and this is what still says how the song goes. Hidden
 * for a song of one section or none.
 */
function SongSequence({ sequence }: { sequence: string[] }) {
  if (sequence.length < 2) return null
  const steps = sequenceSteps(sequence)
  return (
    <div
      className="flex flex-wrap items-center gap-1"
      title={sequence.join(' → ')}
    >
      <span className="text-muted-foreground mr-0.5 text-xs">Sequence</span>
      {steps.map((step, i) => (
        <Fragment key={i}>
          {/* The editor's separator, so the sheet reads like its strip. */}
          {i > 0 && (
            <ChevronRight
              aria-hidden
              className="text-muted-foreground/60 -mx-0.5 size-3 shrink-0"
            />
          )}
          <span
            aria-label={step.label}
            className={`rounded px-1.5 text-[11px] leading-[18px] font-semibold ${tintOf(step.kind).chip}`}
          >
            {step.short}
          </span>
        </Fragment>
      ))}
    </div>
  )
}

/**
 * Media: a formatted lyrics sheet for the songs in this plan (issue #25). It is
 * derived from the order of service, so it always follows the setlist order and
 * updates when the setlist is reordered — there is nothing to edit here. Each
 * song shows its title, the key/BPM/meter from its Default arrangement, then its
 * lyrics. The Print button produces a two-column PDF (issue #26).
 */
export function PlanMediaCard({
  planId,
  canManage,
  serviceName,
  planDate,
}: {
  planId: string
  canManage: boolean
  serviceName: string
  planDate: string
}) {
  const { data: items, isPending: itemsPending } = usePlanItems(planId)
  const { data: songs, isPending: songsPending } = useSongs()
  const { data: lyricsById, isPending: lyricsPending } = usePlanLyrics(planId, items)
  const { data: settings } = useChurchSettings()
  const [generating, setGenerating] = useState(false)
  // Which layers to print. Native script is not offered — jsPDF cannot shape
  // Indic text (see LyricsSheetPdfOptions).
  const [printLayers, setPrintLayers] = useState<PrintLayer[]>([])
  // Shared with the switch above each song below, and with the lyrics editor:
  // what is printed is what was on screen when Print was pressed.
  const [notation, setNotation] = useChordNotation()
  // Each section once (the default) or every time it is sung; this browser's
  // choice, for the screen and the printout alike.
  const [longLyrics, setLongLyrics] = useLongLyrics()
  const [searchParams, setSearchParams] = useSearchParams()
  const autoDownloadFired = useRef(false)

  const arrangementIndex = useMemo(
    () => buildArrangementIndex(songs ?? []),
    [songs],
  )
  const entries = useMemo(
    () =>
      buildLyricsSheet(
        items ?? [],
        arrangementIndex,
        lyricsById ?? new Map(),
      ),
    [items, arrangementIndex, lyricsById],
  )

  // Only offer a layer the plan's songs actually carry, so the control stays
  // invisible for an all-English setlist.
  const printable = useMemo<PrintLayer[]>(
    () =>
      (['meaning', 'chords'] as const).filter((key) =>
        entries.some((e) => e.layers[key].trim() !== ''),
      ),
    [entries],
  )

  const isPending = itemsPending || songsPending || lyricsPending

  // The set-list email links here with ?lyrics=download (issue #133): once the
  // sheet data is loaded, generate the PDF automatically and consume the param
  // so a refresh doesn't download it again.
  const autoDownload = searchParams.get('lyrics') === 'download'
  useEffect(() => {
    if (!autoDownload || autoDownloadFired.current || isPending) return
    autoDownloadFired.current = true
    const next = new URLSearchParams(searchParams)
    next.delete('lyrics')
    setSearchParams(next, { replace: true })
    if (entries.length > 0) void print()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoDownload, isPending, entries.length])

  // Hide entirely from members until there is something to show, mirroring the
  // other plan cards.
  if (!canManage && !isPending && entries.length === 0) return null

  async function print() {
    setGenerating(true)
    try {
      await downloadLyricsSheetPdf({
        serviceName,
        planDate,
        churchName: settings?.name ?? null,
        entries,
        meaning: printLayers.includes('meaning'),
        chords: printLayers.includes('chords'),
        notation,
        longLyrics,
      })
    } catch (error) {
      console.error('PDF generation failed:', error)
      // Reload, as browsers remember a module that failed to load.
      toast.error('Could not create the PDF. Reload the page and try again.')
    } finally {
      setGenerating(false)
    }
  }

  return (
    <Card>
      <CardHeader className="flex flex-row items-start justify-between gap-2">
        <div className="space-y-1.5">
          <CardTitle>Media</CardTitle>
          <CardDescription>
            Lyrics sheet for the songs in this plan, in setlist order.
          </CardDescription>
        </div>
        <div className="flex flex-wrap items-center justify-end gap-2">
          {entries.length > 0 && (
            <ToggleGroup
              type="multiple"
              value={longLyrics ? ['long'] : []}
              onValueChange={(next) => setLongLyrics(next.includes('long'))}
            >
              <ToggleGroupItem
                value="long"
                title={
                  longLyrics
                    ? 'Show each section once, with the sequence saying how the song goes'
                    : 'Show every section each time it is sung'
                }
              >
                Long Lyrics
              </ToggleGroupItem>
            </ToggleGroup>
          )}
          {printable.length > 0 && (
            <ToggleGroup
              type="multiple"
              value={printLayers}
              onValueChange={(next) => setPrintLayers(next as PrintLayer[])}
            >
              {printable.map((key) => (
                <ToggleGroupItem
                  key={key}
                  value={key}
                  title={`Include the ${LAYER_LABELS[key].toLowerCase()} layer in the printed sheet`}
                >
                  {LAYER_LABELS[key]}
                </ToggleGroupItem>
              ))}
            </ToggleGroup>
          )}
          {/* After the Chord print toggle, the way it follows the Chord layer
              button everywhere else. Never dimmed — see ChordNotationToggle. */}
          {printable.includes('chords') && (
            <ChordNotationToggle value={notation} onChange={setNotation} />
          )}
          <span
            className="inline-flex"
            title={
              entries.length === 0 ? 'No songs in the order of service yet' : undefined
            }
          >
          <Button
            variant="outline"
            size="sm"
            onClick={print}
            disabled={generating || entries.length === 0}
            title="Download the lyrics sheet as a PDF"
          >
            {generating ? (
              <Loader2 className="size-4 animate-spin" />
            ) : (
              <Printer className="size-4" />
            )}
            Print
          </Button>
          </span>
        </div>
      </CardHeader>
      <CardContent className="flex flex-col gap-2">
        <p className="text-sm font-medium">Lyrics Sheet</p>
        {isPending ? (
          <Skeleton className="h-40 w-full" />
        ) : entries.length === 0 ? (
          <p className="text-muted-foreground flex items-center gap-2 text-sm">
            <Music className="size-4" />
            No songs in the order of service yet.
          </p>
        ) : (
          // Most of the screen, so a song reads without scrolling a small
          // window; never less than the 28rem it used to be.
          <div className="bg-muted/20 flex max-h-[max(28rem,80svh)] flex-col gap-4 overflow-y-auto rounded-md border p-4">
            {entries.map((entry) => {
              const meta = lyricsSheetMeta(entry)
              const hasLyrics = !!entry.lyrics && entry.lyrics.trim().length > 0
              const reference = playableUrl(entry.referenceUrl)
              return (
                <div key={entry.songItemId} className="flex flex-col gap-1">
                  <h3 className="font-semibold leading-tight">{entry.title}</h3>
                  {(meta || reference) && (
                    <div className="text-muted-foreground flex flex-wrap items-center gap-x-2 gap-y-1 text-xs">
                      {meta && <span>{meta}</span>}
                      {/* One link: the recording this plan picked for the song. */}
                      {reference && (
                        <a
                          href={reference}
                          target="_blank"
                          rel="noreferrer noopener"
                          title="Open the reference recording in a new tab"
                          className="border-primary/25 bg-primary/10 text-primary hover:bg-primary/20 inline-flex items-center gap-1 rounded-full border px-2 py-0.5 font-medium"
                        >
                          <Headphones className="size-3" />
                          Listen
                        </a>
                      )}
                      {/* Each hides itself when the song has no key / tempo.
                          The line shows whenever there is a key or tempo, since
                          those are in `meta` too. */}
                      <PadBubble songId={entry.songItemId} songKey={entry.key} />
                      <ClickBubble
                        songId={entry.songItemId}
                        bpm={entry.bpm}
                        meter={entry.meter}
                      />
                    </div>
                  )}
                  <SongSequence sequence={entry.sequence} />
                  {/* The set list's notes for the song, light and small like
                      the Sequence label above. */}
                  {entry.description && (
                    <p className="text-muted-foreground text-xs whitespace-pre-line">
                      {entry.description}
                    </p>
                  )}
                  {hasLyrics ? (
                    <LyricsReadView
                      layers={entry.layers}
                      songKey={entry.key}
                      repeats={longLyrics}
                      sequence={entry.sequence}
                    />
                  ) : (
                    <p className="text-muted-foreground text-sm italic">
                      No lyrics added
                      {canManage ? ' — add them on the song’s page.' : ''}
                    </p>
                  )}
                </div>
              )
            })}
          </div>
        )}
      </CardContent>
    </Card>
  )
}
