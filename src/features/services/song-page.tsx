import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  Archive,
  ArchiveRestore,
  ArrowLeft,
  ClipboardPaste,
  Download,
  FileMusic,
  Guitar,
  Link2,
  Loader2,
  Music,
  Paperclip,
  Play,
  Plus,
  Search,
  Sparkles,
  Trash2,
  Upload,
  X,
} from 'lucide-react'
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom'
import { toast } from 'sonner'
import { FullPageError } from '@/components/full-page-error'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog'
import { Badge } from '@/components/ui/badge'
import { ConfirmDialog } from '@/components/confirm-dialog'
import { demoLogin } from '@/lib/demo'
import { plural } from '@/lib/utils'
import { Button } from '@/components/ui/button'
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Skeleton } from '@/components/ui/skeleton'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { Textarea } from '@/components/ui/textarea'
import { usePermissions } from '@/features/auth/use-permissions'
import { useUnsavedChangesWarning } from '@/lib/use-unsaved-changes-warning'
import {
  LyricLayerToggle,
  LyricsStructureEditor,
} from '@/features/services/lyrics-structure-editor'
import { LyricsImportDialog } from '@/features/services/lyrics-import-dialog'
import { sharedHeadingConflicts } from '@/features/services/lyric-sections'
import {
  useGenerateMeaning,
  useLyricsAssistAvailable,
  useMeaningGenerationAvailable,
  usePolishTransliteration,
  useSuggestSections,
  useSuggestTags,
} from '@/features/services/use-lyrics-ai'
import {
  chordsToNumbers,
  hasChordTokens,
  parseSongKey,
} from '@/features/services/chord-notation'
import { ChordNotationToggle } from '@/features/services/chord-notation-toggle'
import { useChordNotation } from '@/features/services/use-chord-notation'
import { LyricsReadView } from '@/features/services/lyrics-read-view'
import { SongSoundButtons } from '@/features/services/key-sound-buttons'
import { PlayRecordingButton } from '@/features/services/play-recording-button'
import {
  appendImportedLyrics,
  appendImportedChords,
  appendLayers,
} from '@/features/services/lyric-import'
import { detectLyricsLanguage } from '@/features/services/transliterate'
import {
  findNonLatinLyrics,
  hasAnyLayer,
  insertSectionHeaders,
  numberSharedHeadingLayers,
  standardiseHeadingLayers,
  untidyHeadings,
  layersOfRow,
  lyricParagraphs,
  mirrorSectionHeaders,
  normalizeForSave,
  type LayeredLyrics,
  type LyricLayerKey,
} from '@/features/services/lyric-layers'
import {
  ARRANGEMENT_PARAM,
  formatPlanDate,
  formatPlanDateShort,
  parseTagsInput,
  playableUrl,
  playableUrls,
  songSearchLinks,
  type Song,
} from '@/features/services/service-utils'
import {
  useDeleteSongAttachment,
  useOpenSongAttachment,
  useSongAttachments,
  useUploadSongAttachment,
} from '@/features/services/use-song-attachments'
import {
  fetchDefaultLyrics,
  isLyricsVersionPinned,
  useArrangementLyrics,
  useArrangements,
  useCreateArrangement,
  useArrangementDeleteImpact,
  useDeleteArrangement,
  useDeleteSong,
  useSongDeleteImpact,
  useSongUpcomingPlans,
  useLinkSongToArrangement,
  useSaveArrangementLyrics,
  useSong,
  useSongHistory,
  useSongs,
  useSongUsage,
  useUnlinkSongFromArrangement,
  useUpdateArrangement,
  useUpdateSong,
  type ArrangementWithSongs,
} from '@/features/services/use-songs'

const MAX_ATTACHMENT_MB = 25

const UNSAVED_SWITCH_MESSAGE =
  'You have unsaved lyrics changes. Switch arrangement and discard them?'

function DetailsCard({ song, canManage }: { song: Song; canManage: boolean }) {
  const updateSong = useUpdateSong()
  const [title, setTitle] = useState(song.title)
  const [author, setAuthor] = useState(song.author ?? '')
  const [ccli, setCcli] = useState(song.ccli_number ?? '')
  const [copyright, setCopyright] = useState(song.copyright ?? '')
  const [tags, setTags] = useState(song.tags.join(', '))
  const [notes, setNotes] = useState(song.notes ?? '')
  const { data: songs } = useSongs()
  const { data: assistAvailable } = useLyricsAssistAvailable(canManage)
  const suggestTags = useSuggestTags()

  const dirty =
    title !== song.title ||
    author !== (song.author ?? '') ||
    ccli !== (song.ccli_number ?? '') ||
    copyright !== (song.copyright ?? '') ||
    tags !== song.tags.join(', ') ||
    notes !== (song.notes ?? '')

  /**
   * Read the song's lyrics and offer tags for them.
   *
   * Only ever adds: the suggestions are merged into whatever is in the field,
   * so a tag someone typed can't be replaced by a machine's idea of a better
   * one. The library's existing vocabulary goes with the request, which is what
   * stops every song inventing its own near-synonym.
   *
   * The language is read from the script rather than asked for — the model is
   * told not to tag it (see `tagsPrompt`), because a leader searching for the
   * Malayalam songs needs every one of them spelled the same way, and only a
   * detector guarantees that.
   */
  async function suggest() {
    try {
      const seed = await fetchDefaultLyrics(song.id)
      const lyrics = seed?.lyrics ?? ''
      const native = seed?.lyrics_native ?? ''
      if (lyrics.trim() === '' && native.trim() === '') {
        toast.info('Add the lyrics first — that is what the tags are read from.')
        return
      }
      const existing = parseTagsInput(tags)
      const suggested = await suggestTags.mutateAsync({
        title: title.trim(),
        lyrics,
        native,
        known: [...new Set((songs ?? []).flatMap((s) => s.tags))],
        existing,
      })
      // Language first: it is the one tag that is true of the whole song. The
      // model is given `existing` and leaves those out, but it can still coin
      // a tag someone has typed in a different case since — so both sources
      // are filtered against the field, and against each other.
      const taken = new Set(existing.map((tag) => tag.toLowerCase()))
      const additions: string[] = []
      for (const tag of [detectLyricsLanguage(lyrics, native), ...suggested]) {
        if (taken.has(tag.toLowerCase())) continue
        taken.add(tag.toLowerCase())
        additions.push(tag)
      }
      if (additions.length === 0) {
        toast.info('Nothing new to suggest — the tags it thought of are already here.')
        return
      }
      setTags([...existing, ...additions].join(', '))
      toast.success('Tags suggested — edit them, then press Save changes')
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Could not suggest tags')
    }
  }

  async function save() {
    if (!title.trim()) return
    try {
      await updateSong.mutateAsync({
        id: song.id,
        values: {
          title: title.trim(),
          author: author.trim() || null,
          ccli_number: ccli.trim() || null,
          copyright: copyright.trim() || null,
          tags: parseTagsInput(tags),
          notes: notes.trim() || null,
        },
      })
      toast.success('Song saved')
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Could not save song')
    }
  }

  if (!canManage) {
    return (
      <Card>
        <CardHeader>
          <CardTitle>Details</CardTitle>
        </CardHeader>
        <CardContent>
          <dl className="grid grid-cols-2 gap-4 text-sm sm:grid-cols-3">
            <div>
              <dt className="text-muted-foreground">CCLI</dt>
              <dd className="font-medium">{song.ccli_number ?? '—'}</dd>
            </div>
            <div className="col-span-2">
              <dt className="text-muted-foreground">Tags</dt>
              <dd className="font-medium">{song.tags.join(', ') || '—'}</dd>
            </div>
            {song.notes && (
              <div className="col-span-2 sm:col-span-3">
                <dt className="text-muted-foreground">Notes</dt>
                <dd className="font-medium whitespace-pre-line">{song.notes}</dd>
              </div>
            )}
            {song.copyright && (
              <div className="col-span-2 sm:col-span-3">
                <dt className="text-muted-foreground">Copyright</dt>
                <dd className="font-medium whitespace-pre-line">{song.copyright}</dd>
              </div>
            )}
          </dl>
        </CardContent>
      </Card>
    )
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>Details</CardTitle>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        <div className="flex flex-col gap-2">
          <Label htmlFor="sd-title">Title</Label>
          <Input id="sd-title" value={title} onChange={(e) => setTitle(e.target.value)} />
        </div>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div className="flex flex-col gap-2">
            <Label htmlFor="sd-author">Author / artist</Label>
            <Input id="sd-author" value={author} onChange={(e) => setAuthor(e.target.value)} />
          </div>
          <div className="flex flex-col gap-2">
            <Label htmlFor="sd-ccli">CCLI number</Label>
            <Input id="sd-ccli" value={ccli} onChange={(e) => setCcli(e.target.value)} />
          </div>
        </div>
        <div className="flex flex-col gap-2">
          <Label htmlFor="sd-copyright">Copyright</Label>
          <Textarea
            id="sd-copyright"
            rows={2}
            value={copyright}
            onChange={(e) => setCopyright(e.target.value)}
            placeholder={'e.g. © 2006 sixsteps Music\nCCLI Licence #123456'}
          />
          <p className="text-muted-foreground text-xs">
            The CCLI copyright lines shown alongside projected lyrics.
          </p>
        </div>
        <div className="flex flex-col gap-2">
          <Label htmlFor="sd-tags">Tags</Label>
          <div className="flex items-center gap-2">
            <Input
              id="sd-tags"
              value={tags}
              onChange={(e) => setTags(e.target.value)}
              placeholder="fast, opener, christmas — comma separated"
            />
            {assistAvailable && (
              <Button
                type="button"
                variant="outline"
                className="shrink-0"
                disabled={suggestTags.isPending}
                onClick={suggest}
                title="Read the lyrics and suggest tags, the song's language included — they are added to the ones already here"
              >
                {suggestTags.isPending ? (
                  <Loader2 className="size-4 animate-spin" />
                ) : (
                  <Sparkles className="size-4" />
                )}
                Suggest
              </Button>
            )}
          </div>
        </div>
        <div className="flex flex-col gap-2">
          <Label htmlFor="sd-notes">Notes</Label>
          {/* Roomier than Copyright: this is the box that fills up. Sunday
              morning wants it readable at a glance, not scrolled. */}
          <Textarea
            id="sd-notes"
            rows={4}
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            placeholder={'e.g. Male key G, female key Bb\nUsually 72 BPM, drop the last chorus'}
          />
          <p className="text-muted-foreground text-xs">
            For the team — suggested keys, tempo, anything worth remembering. Never
            projected.
          </p>
        </div>
        {dirty && (
          <div className="flex justify-end">
            {/* The span carries the "why is this greyed out" hint: a disabled
                Button has pointer-events: none, so its own title never shows. */}
            <span
              className="inline-flex"
              title={!title.trim() ? 'Give the song a title first' : undefined}
            >
              <Button
                onClick={save}
                disabled={updateSong.isPending || !title.trim()}
                title="Save these song details"
              >
                {updateSong.isPending && <Loader2 className="size-4 animate-spin" />}
                Save changes
              </Button>
            </span>
          </div>
        )}
      </CardContent>
    </Card>
  )
}

/** The database caps an arrangement at this many links (0051). */
const MAX_REFERENCE_URLS = 10

function ArrangementForm({
  songId,
  arrangement,
  siblingNames,
  canManage,
}: {
  songId: string
  arrangement: ArrangementWithSongs
  /** Names of the song's other arrangements — uniqueness is app-checked (#130). */
  siblingNames: string[]
  canManage: boolean
}) {
  const update = useUpdateArrangement(songId)
  const remove = useDeleteArrangement(songId)
  const { data: lyrics } = useArrangementLyrics(arrangement.id)
  const [name, setName] = useState(arrangement.name)
  const [songKey, setSongKey] = useState(arrangement.song_key ?? '')
  const [bpm, setBpm] = useState(arrangement.bpm?.toString() ?? '')
  const [meter, setMeter] = useState(arrangement.meter ?? '')
  // One box per link, and always at least one, so there is somewhere to type.
  const [referenceUrls, setReferenceUrls] = useState<string[]>(
    arrangement.reference_urls.length > 0 ? arrangement.reference_urls : [''],
  )
  const [confirmDelete, setConfirmDelete] = useState(false)
  const arrangementImpact = useArrangementDeleteImpact(
    confirmDelete ? arrangement.id : null,
  )

  const bpmValue = bpm.trim() === '' ? null : Number(bpm)
  const bpmInvalid = bpmValue !== null && (!Number.isInteger(bpmValue) || bpmValue <= 0)
  const nameTaken = siblingNames.some(
    (n) => n.toLowerCase() === name.trim().toLowerCase(),
  )
  const cleanReferenceUrls = referenceUrls.map((u) => u.trim()).filter(Boolean)
  const referenceUrlInvalid = cleanReferenceUrls.some((u) => !/^https?:\/\/\S+$/.test(u))
  // Chords are stored as numbers of the key (see `chord-notation`), so once a
  // chord is saved the key is part of reading them, not a label beside them:
  // clearing it — or typing something that isn't a key — would leave the layer
  // meaningless. The lyrics editor blocks the mirror image of this.
  const keyUnreadable =
    hasChordTokens(lyrics?.lyrics_chords) && parseSongKey(songKey) === null

  // Mirrors the inline validation messages above, for the hover hint on the
  // wrapper around a disabled Save button.
  const saveBlockedReason = !name.trim()
    ? 'Give the arrangement a name first'
    : nameTaken
      ? 'This song already has an arrangement with that name'
      : bpmInvalid
        ? 'BPM must be a whole number above 0'
        : referenceUrlInvalid
          ? 'Every reference link must start with http:// or https://'
          : keyUnreadable
            ? 'This arrangement has chords saved, so it needs a key'
            : undefined

  const dirty =
    name.trim() !== arrangement.name ||
    songKey !== (arrangement.song_key ?? '') ||
    bpm !== (arrangement.bpm?.toString() ?? '') ||
    meter !== (arrangement.meter ?? '') ||
    cleanReferenceUrls.join('\n') !== arrangement.reference_urls.join('\n')

  if (!canManage) {
    const references = playableUrls(arrangement.reference_urls)
    return (
      <dl className="grid grid-cols-3 gap-4 text-sm">
        <div>
          <dt className="text-muted-foreground">Key</dt>
          <dd className="font-medium">{arrangement.song_key ?? '—'}</dd>
        </div>
        <div>
          <dt className="text-muted-foreground">BPM</dt>
          <dd className="font-medium">{arrangement.bpm ?? '—'}</dd>
        </div>
        <div>
          <dt className="text-muted-foreground">Meter</dt>
          <dd className="flex flex-wrap items-center gap-2 font-medium">
            {arrangement.meter ?? '—'}
            <SongSoundButtons
              songKey={arrangement.song_key}
              bpm={arrangement.bpm}
              meter={arrangement.meter}
            />
          </dd>
        </div>
        {references.length > 0 && (
          <div className="col-span-3">
            <dt className="text-muted-foreground">
              {references.length > 1 ? 'Reference recordings' : 'Reference recording'}
            </dt>
            <dd className="flex flex-col gap-1 font-medium">
              {references.map((href, i) => (
                <div key={`${i}-${href}`} className="flex min-w-0 items-center gap-2">
                  <a
                    href={href}
                    target="_blank"
                    rel="noreferrer noopener"
                    className="text-primary min-w-0 truncate underline-offset-2 hover:underline"
                  >
                    {href}
                  </a>
                  <PlayRecordingButton url={href} />
                </div>
              ))}
            </dd>
          </div>
        )}
      </dl>
    )
  }

  function save() {
    if (bpmInvalid || !name.trim() || nameTaken || referenceUrlInvalid) return
    if (keyUnreadable) return
    update.mutate(
      {
        id: arrangement.id,
        values: {
          name: name.trim(),
          song_key: songKey.trim() || null,
          bpm: bpmValue,
          meter: meter.trim() || null,
          reference_urls: cleanReferenceUrls,
        },
      },
      {
        onSuccess: () => toast.success('Arrangement saved'),
        onError: (e) => toast.error(e.message),
      },
    )
  }

  function onDelete() {
    remove.mutate(arrangement.id, {
      onSuccess: ({ filesLeft }) => {
        toast.success('Arrangement removed')
        if (filesLeft > 0) {
          toast.warning(`${plural(filesLeft, 'attached file')} couldn’t be removed from storage`)
        }
      },
      onError: (e) => toast.error(e.message),
    })
  }

  const isMedley = arrangement.linked_songs.length > 1

  return (
    <div className="flex flex-col gap-4">
      {!arrangement.is_default && (
        <div className="flex flex-col gap-2">
          <Label htmlFor={`arr-name-${arrangement.id}`}>Arrangement name</Label>
          <Input
            id={`arr-name-${arrangement.id}`}
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
          {nameTaken && (
            <p className="text-destructive text-sm">
              This song already has an arrangement with that name
            </p>
          )}
        </div>
      )}
      {/* Three equal boxes, then the sound buttons in a column of their own, so
          Key, BPM and Meter are the same width. On a phone each box is full
          width and the buttons sit on their own line under Meter. */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-[1fr_1fr_1fr_auto]">
        <div className="flex flex-col gap-2">
          <Label htmlFor={`arr-key-${arrangement.id}`}>Key</Label>
          <Input
            id={`arr-key-${arrangement.id}`}
            value={songKey}
            onChange={(e) => setSongKey(e.target.value)}
            placeholder="e.g. G"
            aria-invalid={keyUnreadable}
          />
          {keyUnreadable && (
            <p className="text-destructive text-xs">
              This arrangement has chords saved, and they are stored as numbers
              of the key — give it a key they can be read against, like{' '}
              <span className="font-mono">G</span>,{' '}
              <span className="font-mono">Am</span> or{' '}
              <span className="font-mono">Bb</span>.
            </p>
          )}
        </div>
        <div className="flex flex-col gap-2">
          <Label htmlFor={`arr-bpm-${arrangement.id}`}>BPM</Label>
          <Input
            id={`arr-bpm-${arrangement.id}`}
            value={bpm}
            onChange={(e) => setBpm(e.target.value)}
            inputMode="numeric"
          />
          {bpmInvalid && <p className="text-destructive text-sm">Whole number above 0</p>}
        </div>
        <div className="flex flex-col gap-2">
          <Label htmlFor={`arr-meter-${arrangement.id}`}>Meter</Label>
          <Input
            id={`arr-meter-${arrangement.id}`}
            value={meter}
            onChange={(e) => setMeter(e.target.value)}
            placeholder="e.g. 4/4"
          />
        </div>
        <div className="flex flex-col gap-2">
          {/* An invisible label keeps the buttons level with the boxes on a
              wide screen; a phone stacks them, so it goes. */}
          <span aria-hidden className="invisible hidden text-sm leading-none font-medium sm:block">
            Play
          </span>
          {/* Pad, key riff and metronome, following the boxes as typed,
              saved or not. */}
          <SongSoundButtons
            songKey={songKey.trim() || null}
            bpm={bpmInvalid ? null : bpmValue}
            meter={meter.trim() || null}
          />
        </div>
      </div>
      <div className="flex flex-col gap-2">
        <Label htmlFor={`arr-ref-${arrangement.id}-0`}>Reference recordings</Label>
        <p className="text-muted-foreground text-xs">
          The YouTube (or other) links this arrangement follows. Plans use the
          first unless they pick another, for their Listen link and set list.
          {demoLogin && ' Adding links is turned off on the demo.'}
        </p>
        {(demoLogin ? cleanReferenceUrls : referenceUrls).map((url, i) => (
          <div key={i} className="flex items-center gap-2">
            <Input
              id={`arr-ref-${arrangement.id}-${i}`}
              type="url"
              readOnly={!!demoLogin}
              value={url}
              onChange={(e) =>
                setReferenceUrls((all) =>
                  all.map((u, j) => (j === i ? e.target.value : u)),
                )
              }
              placeholder="https://youtu.be/…"
              aria-label={i === 0 ? undefined : `Reference recording ${i + 1}`}
              aria-invalid={url.trim() !== '' && playableUrl(url) === null}
            />
            <PlayRecordingButton url={url} />
            {!demoLogin && (referenceUrls.length > 1 || url !== '') && (
              <Button
                variant="ghost"
                size="icon"
                onClick={() =>
                  // The last box empties rather than going, so one always stays.
                  setReferenceUrls((all) =>
                    all.length > 1 ? all.filter((_, j) => j !== i) : [''],
                  )
                }
                title="Remove this link"
                aria-label={`Remove reference recording ${i + 1}`}
              >
                <X className="size-4" />
              </Button>
            )}
          </div>
        ))}
        {referenceUrlInvalid && (
          <p className="text-destructive text-sm">
            Enter a full link starting with http:// or https://
          </p>
        )}
        {!demoLogin && referenceUrls.length < MAX_REFERENCE_URLS && (
          <Button
            variant="outline"
            size="sm"
            className="self-start"
            onClick={() => setReferenceUrls((all) => [...all, ''])}
            title="Add a box for another recording of this arrangement"
          >
            <Plus className="size-4" />
            Add another recording
          </Button>
        )}
      </div>
      <div className="flex items-center justify-between gap-2">
        {arrangement.is_default ? (
          <span />
        ) : (
          <Button
            variant="outline"
            size="sm"
            onClick={() => setConfirmDelete(true)}
            disabled={remove.isPending}
            title="Delete this arrangement and its lyrics"
          >
            <Trash2 className="size-4" />
            Delete arrangement
          </Button>
        )}
        {dirty && (
          // The span carries the "why is this greyed out" hint: a disabled
          // Button has pointer-events: none, so its own title never shows.
          <span className="inline-flex" title={saveBlockedReason}>
            <Button
              size="sm"
              onClick={save}
              disabled={
                update.isPending ||
                bpmInvalid ||
                !name.trim() ||
                nameTaken ||
                referenceUrlInvalid ||
                keyUnreadable
              }
              title="Save this arrangement"
            >
              {update.isPending && <Loader2 className="size-4 animate-spin" />}
              Save changes
            </Button>
          </span>
        )}
      </div>

      <ConfirmDialog
        open={confirmDelete}
        onOpenChange={setConfirmDelete}
        title={`Delete “${arrangement.name}”?`}
        confirmLabel="Delete arrangement"
        onConfirm={onDelete}
      >
        <p>
          This can’t be undone. Along with the arrangement
          {isMedley ? ' — for every song in the medley' : ''}, LSCroster deletes:
        </p>
        <ul className="list-disc pl-5">
          <li>its lyrics and chords — every saved version — and its attachments</li>
          <li>
            on{' '}
            {arrangementImpact.data
              ? plural(arrangementImpact.data.plans, 'plan')
              : 'the plans'}{' '}
            that used it, the song stays in their order of service,
            but its lyrics, key and chords no longer show on their Lyrics Sheets
          </li>
        </ul>
      </ConfirmDialog>
    </div>
  )
}

/** Pick a song from the library to link into a medley (#130). */
function LinkSongDialog({
  open,
  onOpenChange,
  excludeIds,
  onPick,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  excludeIds: string[]
  onPick: (song: { id: string; title: string }) => void
}) {
  const { data: songs } = useSongs()
  const [search, setSearch] = useState('')

  const term = search.trim().toLowerCase()
  const candidates = (songs ?? [])
    .filter((s) => s.status === 'active' && !excludeIds.includes(s.id))
    .filter(
      (s) =>
        term === '' || `${s.title} ${s.author ?? ''}`.toLowerCase().includes(term),
    )

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) setSearch('')
        onOpenChange(next)
      }}
    >
      <DialogContent className="flex max-h-[80svh] flex-col sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Link a song</DialogTitle>
          <DialogDescription>
            The linked song’s lyrics are added to the end of this arrangement’s
            lyrics, and the arrangement appears under both songs.
          </DialogDescription>
        </DialogHeader>
        <div className="relative">
          <Search className="text-muted-foreground absolute top-1/2 left-3 size-4 -translate-y-1/2" />
          <Input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search songs…"
            className="pl-9"
            autoFocus
          />
        </div>
        <div className="-mx-2 flex-1 overflow-y-auto px-2">
          {candidates.length === 0 ? (
            <div className="text-muted-foreground flex flex-col items-center gap-2 py-8 text-center text-sm">
              <Music className="size-6" />
              No songs match.
            </div>
          ) : (
            <ul className="flex flex-col">
              {candidates.map((song) => (
                <li key={song.id}>
                  <button
                    type="button"
                    onClick={() => onPick(song)}
                    className="hover:bg-accent flex w-full items-center gap-3 rounded-md px-2 py-2.5 text-left"
                  >
                    <div className="min-w-0 flex-1">
                      <p className="truncate font-medium">{song.title}</p>
                      <p className="text-muted-foreground truncate text-xs">
                        {song.author ?? '—'}
                      </p>
                    </div>
                    {song.default_key && (
                      <Badge variant="secondary" className="shrink-0">
                        {song.default_key}
                      </Badge>
                    )}
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      </DialogContent>
    </Dialog>
  )
}

/**
 * The linked-songs control + lyrics editor for one arrangement (#130). Linking
 * another song turns the arrangement into a medley: its junction row is added
 * and its Default lyrics are appended to the editor buffer (saved separately).
 * Lyrics are versioned — editing a version that a published plan pinned
 * creates a new version after warning, so past plans never change.
 */
function ArrangementLyricsBlock({
  song,
  arrangement,
  canManage,
  onDirtyChange,
}: {
  song: Song
  arrangement: ArrangementWithSongs
  canManage: boolean
  /** Reports whether the lyrics editor has unsaved edits, so the parent can
   *  guard arrangement-tab switches (tabs aren't links). */
  onDirtyChange?: (dirty: boolean) => void
}) {
  const { data: current, isPending: lyricsPending } = useArrangementLyrics(arrangement.id)
  const save = useSaveArrangementLyrics(arrangement.id)
  const updateArrangement = useUpdateArrangement(song.id)
  const link = useLinkSongToArrangement(song.id)
  const unlink = useUnlinkSongFromArrangement(song.id)
  const [draft, setDraft] = useState<LayeredLyrics | null>(null)
  const [activeLayer, setActiveLayer] = useState<LyricLayerKey | null>(null)
  const [linkOpen, setLinkOpen] = useState(false)
  const [importOpen, setImportOpen] = useState(false)
  const [pendingLink, setPendingLink] = useState<{ id: string; title: string } | null>(null)
  const [pendingUnlink, setPendingUnlink] = useState<{ id: string; title: string } | null>(null)
  const [versionNotice, setVersionNotice] = useState(false)
  const { data: meaningAvailable } = useMeaningGenerationAvailable()
  const { data: assistAvailable } = useLyricsAssistAvailable()
  const generateMeaning = useGenerateMeaning()
  const polish = usePolishTransliteration()
  const suggestSections = useSuggestSections()
  const [confirmPolish, setConfirmPolish] = useState(false)
  const [confirmShared, setConfirmShared] = useState(false)
  const [checkingPin, setCheckingPin] = useState(false)
  const [notation, setNotation] = useChordNotation()

  const saved = useMemo(() => layersOfRow(current ?? null), [current])
  const value = draft ?? saved
  // The text as it is now, for a helper whose answer lands after an await:
  // building on the `value` captured when it was pressed would drop anything
  // typed in the meantime.
  const latest = useRef(value)
  useEffect(() => {
    latest.current = value
  })
  const dirty =
    value.lyrics !== saved.lyrics ||
    value.native !== saved.native ||
    value.meaning !== saved.meaning ||
    value.chords !== saved.chords
  const linkedSongs = arrangement.linked_songs
  // The base text must stay Latin — the editor shows which line strayed, and
  // saving is blocked until it does, so a song can't lose its transliteration.
  const scriptBlocked = findNonLatinLyrics(value.lyrics) !== null
  // Chords are stored as numbers of the key, so the key is what makes them
  // mean anything. Without one there is nothing to number them against, and
  // saving them as typed would leave a layer nobody could read back.
  const songKey = useMemo(() => parseSongKey(arrangement.song_key), [arrangement.song_key])
  const chordsNeedKey = songKey === null && hasChordTokens(value.chords)
  // A cleared base pane with text still in another layer would save a song that
  // shows nothing — read views are driven by the base, and `padLayers` keeps the
  // longer layers. Block it so a transliteration (or the meaning/chords) can't be
  // orphaned when someone clears the pane to ask for a fresh one. Clearing every
  // layer to remove the lyrics altogether is still allowed.
  // Two different sections under one heading ("VERSE" twice, each a different
  // verse — different words, or the same words over different chords) —
  // allowed, but worth a second look before saving: the order, the sheet and
  // the projection can't tell them apart.
  const sharedHeadings = useMemo(
    () => sharedHeadingConflicts({ lyrics: value.lyrics, chords: value.chords }),
    [value.lyrics, value.chords],
  )

  /** Give each differing section under a shared heading its own number. */
  function numberSharedHeadings() {
    setConfirmShared(false)
    setDraft(numberSharedHeadingLayers(value))
  }

  // Headings typed any which way ("[VERSE 1]:", "Chorus2") read the same to the
  // app, but a song reads tidier — and the next one is typed to match — when
  // they all look like "Verse 1". Every pane counts, as every pane is rewritten.
  const untidy = useMemo(() => untidyHeadings(value), [value])

  /** Put every heading in the standard form, unsaved, to look over first. */
  function standardiseHeadings() {
    setDraft(standardiseHeadingLayers(value))
  }
  const baseMissing =
    value.lyrics.trim() === '' &&
    (value.native.trim() !== '' ||
      value.meaning.trim() !== '' ||
      value.chords.trim() !== '')

  // Warn before navigating away (page unload or an in-app link) with unsaved
  // lyrics, and surface the dirty state so the parent can guard tab switches.
  useUnsavedChangesWarning(
    dirty,
    'You have unsaved lyrics changes. Leave this page and discard them?',
  )
  useEffect(() => {
    onDirtyChange?.(dirty)
  }, [dirty, onDirtyChange])
  useEffect(() => () => onDirtyChange?.(false), [onDirtyChange])

  async function onSaveClick(sharedConfirmed = false) {
    if (scriptBlocked || chordsNeedKey || baseMissing) return
    if (sharedHeadings.length > 0 && !sharedConfirmed) {
      setConfirmShared(true)
      return
    }
    setCheckingPin(true)
    try {
      const pinned = current ? await isLyricsVersionPinned(current.id) : false
      if (pinned) {
        setVersionNotice(true)
      } else {
        await doSave(false)
      }
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Could not save lyrics')
    } finally {
      setCheckingPin(false)
    }
  }

  async function draftMeaning() {
    const asked = value.native
    try {
      const meaning = await generateMeaning.mutateAsync({
        native: asked,
        language: current?.native_language ?? null,
      })
      if (meaning.trim() === '') {
        toast.error('No meaning came back — try again, or type it by hand.')
        return
      }
      const now = latest.current
      if (now.native !== asked) {
        toast.error('The native text changed while the meaning was drafted — run it again.')
        return
      }
      // Into the draft, not the database: it is reviewed and saved like any
      // other edit, the same as an imported transliteration. The headers come
      // from the base, since the model is asked to leave those rows blank.
      setDraft(mirrorSectionHeaders({ ...now, meaning }, 'meaning'))
      toast.success('Meaning drafted — check it over before saving')
    } catch (error) {
      toast.error(
        error instanceof Error ? error.message : 'Could not draft the meaning',
      )
    }
  }

  /**
   * Write the lyrics pane from the native script beside it.
   *
   * With text already in the pane this replaces it rather than filling a blank
   * one, so it is asked for twice — once by pressing the link, once in the
   * dialog that explains what is about to change. An empty pane is asked for
   * once: there is nothing to lose, and the dialog warns about the rewrite,
   * not about the call. Clearing the pane first is therefore how a script the
   * offline romaniser can't read gets romanised at all. Either way it only
   * touches the buffer: the version in the database is whatever was last
   * saved.
   */
  async function polishTransliteration() {
    const asked = { native: value.native, lyrics: value.lyrics }
    const fromScratch = asked.lyrics.trim() === ''
    setConfirmPolish(false)
    try {
      const lyrics = await polish.mutateAsync({
        ...asked,
        language: current?.native_language ?? null,
      })
      if (lyrics.trim() === '') {
        toast.error('Nothing came back — the lyrics are unchanged.')
        return
      }
      const now = latest.current
      if (now.native !== asked.native || now.lyrics !== asked.lyrics) {
        toast.error('The lyrics changed while that ran — nothing was replaced. Run it again.')
        return
      }
      setDraft({ ...now, lyrics })
      toast.success(
        fromScratch
          ? 'Transliteration written — check it over before saving'
          : 'Transliteration polished — check it over before saving',
      )
    } catch (error) {
      toast.error(
        error instanceof Error ? error.message : 'Could not write the transliteration',
      )
    }
  }

  /**
   * Name the song's paragraphs — Verse 1, Chorus, Bridge.
   *
   * The header lines go into every layer at once (`insertSectionHeaders`), which
   * is the only way they can be added without pushing the native text and the
   * meaning a row out of step for the rest of the song.
   */
  async function labelSections() {
    const asked = value.lyrics
    const paragraphs = lyricParagraphs(asked)
    try {
      const labels = await suggestSections.mutateAsync({
        paragraphs: paragraphs.map((p) => p.lines),
      })
      const headers = paragraphs.map((p, i) => ({
        before: p.start,
        label: labels[i] ?? '',
      }))
      if (headers.every((h) => h.label === '')) {
        toast.error('No sections came back — type a header like [Verse 1] instead.')
        return
      }
      // The headers go in at line positions counted from the text that was
      // sent, so they only fit that text.
      const now = latest.current
      if (now.lyrics !== asked) {
        toast.error('The lyrics changed while that ran — no headers were added. Run it again.')
        return
      }
      setDraft(insertSectionHeaders(now, headers))
      toast.success('Sections labelled — check them over before saving')
    } catch (error) {
      toast.error(
        error instanceof Error ? error.message : 'Could not label the sections',
      )
    }
  }

  async function doSave(asNewVersion: boolean) {
    // The text as it is now — the pin check before this may have taken a
    // moment, and the pane stays editable throughout.
    const sent = latest.current
    try {
      const saved = await save.mutateAsync({
        // Numbers are the stored form whichever notation the pane was in.
        // The conversion is idempotent, so this also quietly renumbers a
        // layer typed before chords were stored this way.
        layers: normalizeForSave({
          ...sent,
          chords: chordsToNumbers(sent.chords, songKey),
        }),
        current: current ?? null,
        asNewVersion,
      })
      // Anything typed while the save ran stays, as unsaved changes.
      setDraft((d) => (d === null || sameLayers(d, sent) ? null : d))
      toast.success(
        asNewVersion ? `Lyrics saved as version ${saved.version}` : 'Lyrics saved',
      )
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Could not save lyrics')
    }
  }

  async function confirmLink() {
    const target = pendingLink
    if (!target) return
    setPendingLink(null)
    setLinkOpen(false)
    try {
      const nextSort =
        Math.max(-1, ...linkedSongs.map((s) => s.sort_order)) + 1
      await link.mutateAsync({
        arrangementId: arrangement.id,
        songId: target.id,
        sortOrder: nextSort,
      })
      const seed = await fetchDefaultLyrics(target.id)
      // The linked song arrives whole: its native script, meaning and chords
      // come across with the words, line-parallel, rather than the words
      // alone leaving a medley whose second half has to be annotated again
      // from scratch. Its chords are scale numbers, so they are read in this
      // arrangement's key — which is the key the medley is played in.
      const appended: LayeredLyrics = {
        lyrics: seed?.lyrics ?? '',
        native: seed?.lyrics_native ?? '',
        meaning: seed?.lyrics_meaning ?? '',
        chords: seed?.lyrics_chords ?? '',
      }
      if (appended.lyrics.trim() !== '' || hasAnyLayer(appended)) {
        setDraft(appendLayers(latest.current, appended))
        toast.success(`Linked ${target.title} — lyrics added below, save when ready`)
      } else {
        toast.success(`Linked ${target.title}`)
      }
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Could not link song')
    }
  }

  function confirmUnlink() {
    const target = pendingUnlink
    if (!target) return
    setPendingUnlink(null)
    unlink.mutate(
      { arrangementId: arrangement.id, songId: target.id },
      {
        onSuccess: () => toast.success(`Unlinked ${target.title}`),
        onError: (e) => toast.error(e.message),
      },
    )
  }

  if (!canManage) {
    return (
      <div className="flex flex-col gap-3 border-t pt-4">
        {linkedSongs.length > 1 && <LinkedSongChips songs={linkedSongs} currentId={song.id} />}
        {lyricsPending ? (
          <Skeleton className="h-16 w-full" />
        ) : current?.lyrics ? (
          <LyricsReadView layers={saved} songKey={arrangement.song_key} />
        ) : null}
      </div>
    )
  }

  return (
    <div className="flex flex-col gap-3 border-t pt-4">
      {!arrangement.is_default && (
        <div className="flex flex-col gap-2">
          <Label>Songs in this arrangement</Label>
          <div className="flex flex-wrap items-center gap-1.5">
            {linkedSongs.map((s) => (
              <Badge key={s.id} variant={s.id === song.id ? 'default' : 'secondary'}>
                {s.title}
                {linkedSongs.length > 1 && (
                  <button
                    type="button"
                    className="ml-1 opacity-70 hover:opacity-100"
                    onClick={() => setPendingUnlink(s)}
                    aria-label={`Unlink ${s.title}`}
                    title={`Remove ${s.title} from this medley`}
                  >
                    <X className="size-3" />
                  </button>
                )}
              </Badge>
            ))}
            <Button
              variant="outline"
              size="sm"
              className="h-7"
              onClick={() => setLinkOpen(true)}
              disabled={link.isPending}
              title="Link another song to make this arrangement a medley"
            >
              <Link2 className="size-3.5" />
              Link a song
            </Button>
          </div>
          <p className="text-muted-foreground text-xs">
            Link another song to make this a medley — it will appear under every
            linked song.
          </p>
        </div>
      )}

      <div className="flex flex-col gap-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <Label htmlFor={`arr-lyrics-${arrangement.id}`}>
            Lyrics
            {current && (
              <span className="text-muted-foreground ml-1 font-normal">
                · version {current.version}
              </span>
            )}
          </Label>
          <div className="flex flex-wrap items-center gap-2">
            <LyricLayerToggle
              layers={value}
              value={activeLayer}
              onChange={setActiveLayer}
              disabled={lyricsPending}
            />
            {/* Live whether or not the chord pane is open: the choice is
                shared with the plan's lyrics sheet and outlives this screen. */}
            <ChordNotationToggle
              value={notation}
              onChange={setNotation}
              disabled={lyricsPending}
            />
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={lyricsPending}
              onClick={() => setImportOpen(true)}
              title="Paste a song — chords, native script, transliteration and meaning — and add it to the end of these lyrics"
            >
              <ClipboardPaste className="size-4" />
              Import
            </Button>
          </div>
        </div>
        {lyricsPending ? (
          <Skeleton className="h-24 w-full" />
        ) : (
          <LyricsStructureEditor
            id={`arr-lyrics-${arrangement.id}`}
            layers={value}
            saved={saved}
            activeLayer={activeLayer}
            onChange={setDraft}
            onGenerateMeaning={meaningAvailable ? draftMeaning : undefined}
            generatingMeaning={generateMeaning.isPending}
            onPolishTransliteration={
              assistAvailable
                ? () => {
                    if (value.lyrics.trim() === '') void polishTransliteration()
                    else setConfirmPolish(true)
                  }
                : undefined
            }
            polishingTransliteration={polish.isPending}
            onLabelSections={assistAvailable ? labelSections : undefined}
            labellingSections={suggestSections.isPending}
            chordNotation={notation}
            songKey={songKey}
          />
        )}
        {/* Shown saved or not: a song can come in from an import, or from
            before this check, with the conflict already in it. */}
        {!lyricsPending && sharedHeadings.length > 0 && (
          <div className="flex flex-wrap items-center gap-2 rounded-md border border-amber-300/60 bg-amber-50 px-3 py-2 dark:border-amber-700/50 dark:bg-amber-950/30">
            <p className="mr-auto text-xs text-amber-800 dark:text-amber-300">
              {sharedHeadingsText(sharedHeadings)} Number them (e.g.{' '}
              <span className="font-mono">{sharedHeadings[0]} 2</span>) so the order
              and the Lyrics Sheet can tell them apart.
            </p>
            <Button type="button" variant="outline" size="sm" onClick={numberSharedHeadings}>
              Number them
            </Button>
          </div>
        )}
        {!lyricsPending && untidy.length > 0 && (
          <div className="bg-muted/50 flex flex-wrap items-center gap-2 rounded-md border px-3 py-2">
            <p className="text-muted-foreground mr-auto text-xs">
              {untidy.length === 1
                ? 'One section heading isn’t'
                : `${untidy.length} section headings aren’t`}{' '}
              in the standard form, e.g.{' '}
              <span className="font-mono">{untidy[0].from.trim()}</span> →{' '}
              <span className="font-mono">{untidy[0].to}</span>.
            </p>
            <Button type="button" variant="outline" size="sm" onClick={standardiseHeadings}>
              Standardise headings
            </Button>
          </div>
        )}
        {dirty && (
          <div className="flex flex-wrap items-center justify-end gap-2">
            {baseMissing ? (
              <p className="text-destructive mr-auto text-xs">
                The lyrics pane is empty but another layer still has text. The song
                shows the base text, so saving now would hide the words that are
                left — write the transliteration first, or clear every layer to
                remove the lyrics.
              </p>
            ) : chordsNeedKey ? (
              <p className="text-destructive mr-auto text-xs">
                Give this arrangement a key and save it before saving chords.
                Chords are stored as numbers of the key —{' '}
                <span className="font-mono">[1]</span>,{' '}
                <span className="font-mono">[4]</span>, <span className="font-mono">[5]</span>{' '}
                — so without one there is nothing to number them against.
              </p>
            ) : null}
            {/* The reason for a blocked save rides on a wrapper: a disabled
                button has pointer events off, so its own title never shows. */}
            <span
              className="inline-flex"
              title={
                scriptBlocked
                  ? 'The lyrics have non-Latin characters — fix the line marked above first'
                  : baseMissing
                    ? 'Write the lyrics pane, or clear every layer — the song shows the base text'
                    : chordsNeedKey
                      ? 'Set the arrangement’s key first — chords are stored by number'
                      : undefined
              }
            >
              <Button
                onClick={() => void onSaveClick()}
                disabled={
                  save.isPending ||
                  checkingPin ||
                  scriptBlocked ||
                  chordsNeedKey ||
                  baseMissing
                }
                title="Save these lyrics as a new version"
              >
                {(save.isPending || checkingPin) && (
                  <Loader2 className="size-4 animate-spin" />
                )}
                Save changes
              </Button>
            </span>
          </div>
        )}
      </div>

      <LyricsImportDialog
        open={importOpen}
        onOpenChange={setImportOpen}
        existingLyrics={value.lyrics}
        songKey={arrangement.song_key}
        songBpm={arrangement.bpm}
        songMeter={arrangement.meter}
        onImport={(imported, chordsOnly) =>
          setDraft(
            chordsOnly
              ? appendImportedChords(value, imported)
              : appendImportedLyrics(value, imported),
          )
        }
        onApplyMetadata={(meta) => {
          // Only what the file actually said; a field it omitted keeps what
          // the arrangement already has. Written straight away rather than
          // riding along with the lyrics save: the box says "set the
          // arrangement's key", and the lyrics may sit unsaved for a while.
          updateArrangement.mutate(
            {
              id: arrangement.id,
              values: {
                ...(meta.key ? { song_key: meta.key } : {}),
                ...(meta.bpm ? { bpm: meta.bpm } : {}),
                ...(meta.meter ? { meter: meta.meter } : {}),
              },
            },
            {
              onSuccess: () => toast.success('Arrangement updated from the file.'),
              onError: (error) =>
                toast.error(
                  error instanceof Error
                    ? error.message
                    : 'Could not update the arrangement',
                ),
            },
          )
        }}
      />

      <LinkSongDialog
        open={linkOpen}
        onOpenChange={setLinkOpen}
        excludeIds={linkedSongs.map((s) => s.id)}
        onPick={setPendingLink}
      />

      <AlertDialog open={!!pendingLink} onOpenChange={(o) => !o && setPendingLink(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Link “{pendingLink?.title}”?</AlertDialogTitle>
            <AlertDialogDescription>
              This arrangement becomes a medley shown under both songs, and the
              current lyrics of “{pendingLink?.title}” are added to the end of
              the lyrics editor — review and save them when you’re done.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction onClick={confirmLink}>Link song</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <AlertDialog
        open={!!pendingUnlink}
        onOpenChange={(o) => !o && setPendingUnlink(null)}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Unlink “{pendingUnlink?.title}”?</AlertDialogTitle>
            <AlertDialogDescription>
              The arrangement no longer appears under that song. The lyrics text
              is left as-is — edit it below if needed.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction onClick={confirmUnlink}>Unlink</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <AlertDialog open={confirmShared} onOpenChange={setConfirmShared}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Save with a heading used twice?</AlertDialogTitle>
            <AlertDialogDescription>
              {sharedHeadingsText(sharedHeadings)} Numbering them (e.g. “
              {sharedHeadings[0]} 2”) lets the order and the Lyrics Sheet tell them
              apart.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Go back</AlertDialogCancel>
            {/* Numbers them in the editor, unsaved, to look over first. */}
            <Button type="button" variant="outline" onClick={numberSharedHeadings}>
              Number them
            </Button>
            <AlertDialogAction onClick={() => void onSaveClick(true)}>
              Save anyway
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <AlertDialog open={confirmPolish} onOpenChange={setConfirmPolish}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Rewrite the transliteration?</AlertDialogTitle>
            <AlertDialogDescription>
              Every line of the lyrics pane that has native script beside it is
              replaced by a version read back from that script — section headers
              and anything with no native text beside it are left alone. It goes
              into the editor only: nothing is saved until you press Save
              changes, and the version in the database is untouched until then.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction onClick={polishTransliteration}>
              Rewrite it
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <AlertDialog open={versionNotice} onOpenChange={setVersionNotice}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>These lyrics are on a published plan</AlertDialogTitle>
            <AlertDialogDescription>
              Version {current?.version} is locked into at least one published
              plan, so your edit will be saved as version{' '}
              {(current?.version ?? 0) + 1}. Published plans keep showing the
              version they were published with; drafts and future plans use the
              new one.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => {
                setVersionNotice(false)
                void doSave(true)
              }}
            >
              Save as new version
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  )
}

/** "More than one section is called “VERSE”, with different words or chords." */
/** The same text in every layer. */
function sameLayers(a: LayeredLyrics, b: LayeredLyrics): boolean {
  return (
    a.lyrics === b.lyrics &&
    a.native === b.native &&
    a.meaning === b.meaning &&
    a.chords === b.chords
  )
}

function sharedHeadingsText(headings: string[]): string {
  const quoted = headings.map((h) => `“${h}”`)
  const names =
    quoted.length === 1 ? quoted[0] : `${quoted.slice(0, -1).join(', ')} or ${quoted.at(-1)}`
  return `More than one section is called ${names}, with different words or chords.`
}

function LinkedSongChips({
  songs,
  currentId,
}: {
  songs: { id: string; title: string }[]
  currentId: string
}) {
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      <span className="text-muted-foreground text-xs">Medley:</span>
      {songs.map((s) => (
        <Badge key={s.id} variant={s.id === currentId ? 'default' : 'secondary'}>
          {s.title}
        </Badge>
      ))}
    </div>
  )
}

/** Chord charts, sheet music, audio for one arrangement (#130). */
function AttachmentsSection({
  arrangementId,
  canManage,
}: {
  arrangementId: string
  canManage: boolean
}) {
  const { data: attachments, isPending } = useSongAttachments(arrangementId)
  const upload = useUploadSongAttachment(arrangementId)
  const remove = useDeleteSongAttachment(arrangementId)
  // The file goes for good, so deleting one asks first.
  const [toDelete, setToDelete] = useState<NonNullable<typeof attachments>[number] | null>(
    null,
  )
  const open = useOpenSongAttachment()
  const fileInputRef = useRef<HTMLInputElement>(null)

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

  if (!canManage && (attachments ?? []).length === 0) return null

  return (
    <div className="flex flex-col gap-2 border-t pt-4">
      <p className="text-sm font-medium">Attachments</p>
      {isPending ? (
        <Skeleton className="h-10 w-full" />
      ) : !attachments || attachments.length === 0 ? (
        <p className="text-muted-foreground flex items-center gap-2 text-sm">
          <Paperclip className="size-4" />
          No attachments for this arrangement yet.
        </p>
      ) : (
        <ul className="flex flex-col gap-1">
          {attachments.map((attachment) => (
            <li
              key={attachment.id}
              className="hover:bg-accent/40 flex items-center gap-2 rounded-md px-2 py-1.5"
            >
              <FileMusic className="text-muted-foreground size-4 shrink-0" />
              <span className="min-w-0 flex-1 truncate text-sm">{attachment.label}</span>
              <Button
                variant="ghost"
                size="icon"
                className="size-8"
                onClick={() =>
                  open.mutate(attachment, { onError: (e) => toast.error(e.message) })
                }
                aria-label={`Download ${attachment.label}`}
                title={`Download ${attachment.label}`}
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
                  title={`Delete ${attachment.label}`}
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
            accept=".pdf,.png,.jpg,.jpeg,.txt,.cho,.crd,.onsong,.mp3,.m4a,.wav,.musicxml,.mxl"
          />
          <Button
            variant="outline"
            onClick={() => fileInputRef.current?.click()}
            disabled={upload.isPending}
            title="Attach a chart, recording or PDF to this arrangement"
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
          The file is deleted from this arrangement for everyone, and can’t be
          restored. Keep your own copy if you might need it again.
        </p>
      </ConfirmDialog>
    </div>
  )
}

function ArrangementsCard({
  song,
  canManage,
  initial,
  onOpened,
}: {
  song: Song
  canManage: boolean
  /** The arrangement to open on, from a plan's link; else the Default. */
  initial?: string
  /** Called once `initial` has been opened (or found missing), to forget it. */
  onOpened?: () => void
}) {
  const songId = song.id
  const { data: arrangements, isPending, isFetching, isError } = useArrangements(songId)
  const create = useCreateArrangement(songId)
  const [active, setActive] = useState<string | undefined>(undefined)
  // Whether the mounted arrangement's lyrics editor has unsaved edits. Only the
  // active tab's editor is mounted, so a single flag is enough to guard against
  // discarding those edits by switching to another arrangement.
  const [activeDirty, setActiveDirty] = useState(false)

  // Focus falls back to the Default whenever the chosen arrangement is not
  // there to be shown — deleted from this card, or gone in another tab. Held
  // as an id alone it would go on naming something that no longer exists,
  // which selects no tab and leaves the lyrics below it blank. Derived rather
  // than reset on delete, so it holds however the arrangement disappears.
  const shown = (arrangements ?? []).some((a) => a.id === active) ? active : undefined
  const activeId =
    shown ??
    (arrangements ?? []).find((a) => a.is_default)?.id ??
    arrangements?.[0]?.id

  // Confirm before leaving an arrangement whose lyrics have unsaved edits — the
  // tab triggers are buttons, so the link/unload guard can't catch them.
  function switchArrangement(next: string) {
    if (next === activeId) return
    if (activeDirty && !window.confirm(UNSAVED_SWITCH_MESSAGE)) return
    setActiveDirty(false)
    setActive(next)
  }

  function addArrangement() {
    if (activeDirty && !window.confirm(UNSAVED_SWITCH_MESSAGE)) return
    const existing = new Set(
      (arrangements ?? []).map((a) => a.name.toLowerCase()),
    )
    let n = arrangements?.length ?? 1
    while (existing.has(`arrangement ${n}`.toLowerCase())) n += 1
    create.mutate(
      { name: `Arrangement ${n}`, is_default: false, sort_order: n },
      {
        onSuccess: (created) => {
          setActiveDirty(false)
          setActive(created.id)
          toast.success('Arrangement added')
        },
        onError: (e) => toast.error(e.message),
      },
    )
  }

  // Opened on an arrangement from a plan, settled once: when the list has it,
  // or once a fetch in flight can't bring it. Found, its tab opens and the card
  // comes into view (on a phone it sits well below the song's details) — unless
  // the person picked a tab or typed while the list was loading, which stands.
  // Gone, say so rather than pass the Default off as the plan's arrangement. A
  // fetch that failed proves nothing either way: no notice, and the request
  // stays in the address so a reload asks again.
  const card = useRef<HTMLDivElement>(null)
  const [opened, setOpened] = useState<'shown' | 'kept' | 'missing' | 'failed' | null>(
    null,
  )
  if (initial !== undefined && opened === null && arrangements) {
    if (arrangements.some((a) => a.id === initial)) {
      const untouched = active === undefined && !activeDirty
      setOpened(untouched ? 'shown' : 'kept')
      if (untouched) setActive(initial)
    } else if (!isFetching) {
      setOpened(isError ? 'failed' : 'missing')
    }
  }
  useEffect(() => {
    if (opened === null || opened === 'failed') return
    if (opened === 'shown') card.current?.scrollIntoView({ block: 'start' })
    if (opened === 'missing') {
      toast.info('The plan’s arrangement isn’t linked to this song any more.')
    }
    onOpened?.()
  }, [opened, onOpened])

  return (
    <Card ref={card} className="scroll-mt-16">
      <CardHeader>
        <CardTitle>Arrangements</CardTitle>
        <CardDescription>
          Key, BPM and meter per arrangement, plus its lyrics and attachments.
          Every song has a Default; link songs into a non-default arrangement to
          make a medley.
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        {isPending || !arrangements ? (
          <Skeleton className="h-24 w-full" />
        ) : (
          <Tabs value={activeId} onValueChange={switchArrangement} className="gap-4">
            <div className="flex flex-wrap items-center gap-2">
              <TabsList>
                {arrangements.map((a) => (
                  <TabsTrigger key={a.id} value={a.id}>
                    {a.name}
                    {a.linked_songs.length > 1 && (
                      <Link2 className="ml-1 size-3 opacity-60" />
                    )}
                  </TabsTrigger>
                ))}
              </TabsList>
              {canManage && (
                <Button
                  variant="outline"
                  size="sm"
                  onClick={addArrangement}
                  disabled={create.isPending}
                  title="Add another version of this song with its own key and lyrics"
                >
                  {create.isPending ? (
                    <Loader2 className="size-4 animate-spin" />
                  ) : (
                    <Plus className="size-4" />
                  )}
                  Add arrangement
                </Button>
              )}
            </div>
            {arrangements.map((a) => (
              <TabsContent key={a.id} value={a.id} className="flex flex-col gap-4">
                <ArrangementForm
                  key={a.updated_at}
                  songId={songId}
                  arrangement={a}
                  siblingNames={arrangements
                    .filter((s) => s.id !== a.id)
                    .map((s) => s.name)}
                  canManage={canManage}
                />
                <ArrangementLyricsBlock
                  song={song}
                  arrangement={a}
                  canManage={canManage}
                  onDirtyChange={setActiveDirty}
                />
                <AttachmentsSection arrangementId={a.id} canManage={canManage} />
              </TabsContent>
            ))}
          </Tabs>
        )}
      </CardContent>
    </Card>
  )
}

function UsageCard({ songId }: { songId: string }) {
  const { data: usage } = useSongUsage()
  const { data: history, isPending } = useSongHistory(songId)
  const stats = usage?.[songId]

  return (
    <Card>
      <CardHeader>
        <CardTitle>Scheduling</CardTitle>
        <CardDescription>
          {stats
            ? [
                stats.last_used ? `Last scheduled ${formatPlanDateShort(stats.last_used)}` : null,
                stats.next_scheduled
                  ? `next ${formatPlanDateShort(stats.next_scheduled)}`
                  : null,
                `${stats.use_count ?? 0} plan${(stats.use_count ?? 0) === 1 ? '' : 's'}`,
              ]
                .filter(Boolean)
                .join(' · ')
            : 'Never scheduled yet.'}
        </CardDescription>
      </CardHeader>
      {(isPending || (history && history.length > 0)) && (
        <CardContent>
          {isPending ? (
            <Skeleton className="h-10 w-full" />
          ) : (
            <ul className="flex flex-col gap-1">
              {history!.map((entry) => (
                <li key={entry.plan_item_id}>
                  <Link
                    to={`/services/plans/${entry.plan_id}`}
                    className="hover:bg-accent/40 flex items-center gap-2 rounded-md px-2 py-1.5 text-sm"
                    title={`Open the ${entry.service_type_name} plan for ${formatPlanDate(entry.date!)}`}
                  >
                    <span className="flex-1">{formatPlanDate(entry.date!)}</span>
                    {entry.key_override && (
                      <Badge variant="secondary">{entry.key_override}</Badge>
                    )}
                    <span className="text-muted-foreground">
                      {entry.service_type_name}
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      )}
    </Card>
  )
}

export function SongPage() {
  const { id } = useParams<{ id: string }>()
  const navigate = useNavigate()
  // The songs list hands its filters over in the query string, so going back
  // returns to the list as it was rather than to a reset one. Empty when the
  // song was opened from somewhere else (a plan, a bookmark) — then Back just
  // means the whole library. A plan's link names the arrangement to open
  // (`arrangementPath`), which is this page's alone and stays out of Back.
  const location = useLocation()
  const search = new URLSearchParams(location.search)
  const openArrangement = search.get(ARRANGEMENT_PARAM) ?? undefined
  search.delete(ARRANGEMENT_PARAM)
  const rest = search.toString()
  const backToSongs = { pathname: '/songs', search: rest }
  // The arrangement is asked for once: when the card has opened it, the address
  // drops it, so coming Back to this page — or reloading it — doesn't force the
  // plan's tab over the one the person moved to. (Neither remembers that tab:
  // the page opens on the Default.)
  const arrangementOpened = useCallback(() => {
    navigate({ pathname: location.pathname, search: rest }, { replace: true })
  }, [navigate, location.pathname, rest])
  const { data: song, isPending, isError, error } = useSong(id)
  const updateSong = useUpdateSong()
  const deleteSong = useDeleteSong()
  const [confirmDelete, setConfirmDelete] = useState(false)
  const songImpact = useSongDeleteImpact(confirmDelete ? (song?.id ?? null) : null)

  const { can, songDeleteAllowed } = usePermissions()
  const canManage = can('manage_songs')
  // Read ahead while the song is active, so Archive knows straight away
  // whether to warn: a song on no upcoming plan archives in one click.
  const [confirmArchive, setConfirmArchive] = useState(false)
  const upcoming = useSongUpcomingPlans(
    canManage && song?.status === 'active' ? song.id : null,
  )

  if (isError) return <FullPageError message={error.message} />
  if (isPending) {
    return (
      <div className="flex flex-col gap-4">
        <Skeleton className="h-10 w-2/3" />
        <Skeleton className="h-64 w-full" />
      </div>
    )
  }
  if (!song) {
    return (
      <div className="text-muted-foreground flex flex-col items-center gap-3 py-16 text-center">
        <Music className="size-8" />
        <p>This song doesn’t exist.</p>
        <Button variant="outline" asChild>
          <Link to={backToSongs} title="Back to the song list">
            Back to songs
          </Link>
        </Button>
      </div>
    )
  }

  function toggleArchived() {
    // Archiving a song that current or future plans have on them asks first,
    // naming them; until the check is back, the dialog says it's checking.
    if (song!.status === 'active' && upcoming.data?.length !== 0) {
      setConfirmArchive(true)
      return
    }
    setStatus(song!.status === 'active' ? 'archived' : 'active')
  }

  function setStatus(next: 'active' | 'archived') {
    updateSong.mutate(
      { id: song!.id, values: { status: next } },
      {
        onSuccess: () => {
          setConfirmArchive(false)
          toast.success(next === 'archived' ? 'Song archived' : 'Song restored')
        },
        onError: (e) => toast.error(e.message),
      },
    )
  }

  async function confirmDeleteSong() {
    try {
      const { filesLeft } = await deleteSong.mutateAsync(song!.id)
      toast.success('Song deleted')
      if (filesLeft > 0) {
        toast.warning(`${plural(filesLeft, 'attached file')} couldn’t be removed from storage`)
      }
      navigate(backToSongs)
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Could not delete song')
    }
  }

  return (
    <div className="flex flex-col gap-4">
      <div>
        <Button variant="ghost" size="sm" className="-ml-2 mb-1" asChild>
          <Link to={backToSongs} title="Back to the song list">
            <ArrowLeft className="size-4" />
            Songs
          </Link>
        </Button>
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div>
            <div className="flex items-center gap-2">
              <h1 className="font-heading text-2xl font-semibold tracking-tight">{song.title}</h1>
              {song.status === 'archived' && <Badge variant="outline">Archived</Badge>}
            </div>
            {song.author && <p className="text-muted-foreground text-sm">{song.author}</p>}
            <div className="mt-2 flex flex-wrap gap-2">
              <Button variant="outline" size="sm" asChild>
                <a
                  href={songSearchLinks(song.title, song.author).lyrics}
                  target="_blank"
                  rel="noopener noreferrer"
                  title="Search the web for this song’s lyrics (opens a new tab)"
                >
                  <Search className="size-4" />
                  Lyrics
                </a>
              </Button>
              <Button variant="outline" size="sm" asChild>
                <a
                  href={songSearchLinks(song.title, song.author).chords}
                  target="_blank"
                  rel="noopener noreferrer"
                  title="Search the web for this song’s chords (opens a new tab)"
                >
                  <Guitar className="size-4" />
                  Chords
                </a>
              </Button>
              <Button variant="outline" size="sm" asChild>
                <a
                  href={songSearchLinks(song.title, song.author).listen}
                  target="_blank"
                  rel="noopener noreferrer"
                  title="Find a recording of this song (opens a new tab)"
                >
                  <Play className="size-4" />
                  Listen
                </a>
              </Button>
            </div>
          </div>
          {canManage && (
            <div className="flex gap-2">
              <Button
                variant="outline"
                size="sm"
                onClick={toggleArchived}
                disabled={updateSong.isPending}
                title={
                  song.status === 'active'
                    ? 'Hide this song from the song list without deleting it'
                    : 'Put this song back in the active song list'
                }
              >
                {song.status === 'active' ? (
                  <Archive className="size-4" />
                ) : (
                  <ArchiveRestore className="size-4" />
                )}
                {song.status === 'active' ? 'Archive' : 'Restore'}
              </Button>
              {/* The span carries the hint: a disabled Button has
                  pointer-events: none, so its own title never shows. */}
              <span
                className="inline-flex"
                title={
                  songDeleteAllowed
                    ? undefined
                    : 'Deleting songs is turned off in Settings — archive it instead'
                }
              >
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => setConfirmDelete(true)}
                  disabled={!songDeleteAllowed}
                  title="Delete this song and all of its arrangements"
                >
                  <Trash2 className="size-4" />
                  Delete
                </Button>
              </span>
            </div>
          )}
        </div>
      </div>

      <DetailsCard key={song.updated_at} song={song} canManage={canManage} />
      <ArrangementsCard
        song={song}
        canManage={canManage}
        initial={openArrangement}
        onOpened={arrangementOpened}
      />
      <UsageCard songId={song.id} />

      <ConfirmDialog
        open={confirmArchive}
        onOpenChange={setConfirmArchive}
        title={`Archive “${song.title}”?`}
        confirmLabel="Archive"
        variant="default"
        pending={updateSong.isPending}
        onConfirm={() => setStatus('archived')}
      >
        {upcoming.data === undefined ? (
          <p>Checking which upcoming plans have it…</p>
        ) : upcoming.data.length === 0 ? (
          <p>It isn’t on any current or upcoming plan.</p>
        ) : (
          <>
            <p>
              It’s on {plural(upcoming.data.length, 'current or upcoming plan')}:
            </p>
            <ul className="list-disc pl-5">
              {upcoming.data.slice(0, 5).map((plan) => (
                <li key={plan.id}>
                  {formatPlanDate(plan.date)} · {plan.label}
                  {plan.status === 'draft' ? ' (draft)' : ''}
                </li>
              ))}
              {upcoming.data.length > 5 && (
                <li>and {upcoming.data.length - 5} more</li>
              )}
            </ul>
            <p>
              They keep it: it stays in their order of service, with its lyrics,
              chords and key on the Lyrics Sheet. Archiving only takes it off the
              song list and out of the search when adding songs to a plan.
            </p>
          </>
        )}
      </ConfirmDialog>

      <ConfirmDialog
        open={confirmDelete}
        onOpenChange={setConfirmDelete}
        title={`Delete “${song.title}”?`}
        confirmLabel="Delete song"
        pending={deleteSong.isPending}
        onConfirm={() => void confirmDeleteSong()}
      >
        <p>This can’t be undone. Along with the song, LSCroster deletes:</p>
        <ul className="list-disc pl-5">
          <li>
            {songImpact.data
              ? plural(songImpact.data.arrangements, 'arrangement')
              : 'its arrangements'}{' '}
            with their lyrics and chords — every saved version — and attachments
            (medley arrangements shared with another song are kept)
          </li>
          <li>
            on{' '}
            {songImpact.data ? plural(songImpact.data.plans, 'plan') : 'the plans'} that
            used it, the song stays in their order of service,
            but its lyrics, key and chords no longer show on their Lyrics Sheets
          </li>
        </ul>
        <p>
          <strong>Archive</strong> it instead if it might come back.
        </p>
      </ConfirmDialog>
    </div>
  )
}
