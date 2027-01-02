# Edge Functions — LSCroster

## Scheduled jobs (reminders, nudges, roster-status digest)

Reminders: an hourly `pg_cron` job (`lscroster-reminders`, created in migration 0004) calls the `reminders` Edge Function via `pg_net`, reading the function URL and a shared secret from **Vault** (`reminders_function_url`, `reminders_cron_secret`); the function checks the `x-cron-secret` header against its `CRON_SECRET` env. It runs three email jobs off the one hourly schedule: at the **9am** hour (church timezone) it nudges unanswered requests after `church_settings.request_nudge_days` and reminds confirmed people `reminder_days_before` days out (idempotent via `nudged_at`/`reminded_at`; a send that fails clears them again, and a failed nudge restores the old `token_hash`, so the next run retries and the person's existing link keeps working); at the **8pm** hour it emails the "upcoming roster status" digest (issue #117) to everyone with a team grant (any level — viewer, scheduler, manager) and to admins (a coordinator only qualifies through a grant), covering `church_settings.roster_status_weeks` weeks ahead and scoped to each recipient's teams (admins see all), which its intro names. A `0` setting disables that job. An admin can run any job on demand from Settings → Scheduled jobs ("(send now)"), which calls the `run-scheduled-job` function (admin-only); it POSTs the `reminders` function `{ force: true, only: <job> }` in the background. No new cron/Vault secret — it reuses the existing hourly job and `CRON_SECRET`. The digest's pie chart is rendered by **QuickChart.io** (an `<img>` whose URL encodes only the aggregate category counts — no personal data — because email clients can't render inline SVG reliably); the RAG-coloured table is the authoritative data and stands alone if the image is blocked.

## Cancellation emails (`_shared/removals.ts`, 20270102023825)

Someone taken off a plan is emailed only once the Undo message has closed. The row
waits in `assignment_removals`; `sendRemovals()` claims it (`claim_assignment_removals`),
sends, and stamps `finished_at`, or releases it with a later `due_at` when the send
fails. Two callers: `cancel-assignment` with `{ removalIds }` from the browser whose
message closed (`{ assignmentId }` is the pre-Undo app's call: remove and email in one),
and `reminders` with `{ only: 'removals' }` from the `lscroster-assignment-removals` cron
job, which runs every minute and calls only when one is due, with the hourly job's Vault
secrets. Once claimed, `restore_assignments()` refuses. Everything the email says is in
`details`, so it still goes after its plan, team or position is deleted. A claim ten
minutes old is from a run that died, and is taken again. Rows go a day after they finish.

## Unlinked files (`_shared/unlinked-files.ts`, 20270102041322)

Every scheduled `reminders` pass (not "send now") ends with `sweepUnlinkedFiles()`:
after the emails, because storage can be slow and they get only that hour.
`unlinked_files_due()` notes files in `photos`, `song-attachments`, `plan-attachments`
and `notices` that no row names, forgets any that are named again, and returns those
noted over 24 hours ago, 200 at most. The note's age counts, not the file's: an old
file just removed may still be put back by Undo. A new column that holds a path in one
of those buckets has to be added to it, or its files are deleted. Not `church-logo`,
which is public and stored as full URLs.

## generate-meaning + lyrics-assist (optional, per instance)

Drafts the English **meaning** layer of a song from its native script, for the
lyrics editor. Needs `manage_songs` (admins and coordinators hold it implicitly),
mirroring the `has_permission('manage_songs')` policy on
`song_arrangement_lyrics`.

Entirely optional: the feature is enabled by the presence of `GEMINI_API_KEY`.
The client asks once per session with `{ probe: true }`, which answers
`{ configured }` without calling the model, and hides the button when false — so
a church that never sets the key sees the editor it always had. Two callers: the
Meaning pane's draft link, and the lyrics import dialog, which drafts a meaning
for a paste that brought native script without one (`withGeneratedMeaning`), so
an import fills all three layers at once. `GEMINI_MODEL`
overrides the default `gemini-3.5-flash-lite`.

Calls Google's **Interactions API** (`/v1beta/interactions`, `x-goog-api-key`),
not the legacy `generateContent`, with `generation_config.thinking_level:
'minimal'` — this model cannot disable thinking outright, and a line-by-line
gloss gains nothing from it. Structured output (`response_format` with an
array-of-strings schema) is requested so the reply parses as JSON.

**The line-parallel invariant is enforced server-side, not trusted:**
`alignToLines` forces the model's array back to exactly one entry per input
line, blank where the source line was blank. A model that miscounts would
otherwise shift a song's layers permanently out of step. `extractText` reads
only `model_output` steps — a response can also carry the `user_input` step, and
taking every text block prepends the prompt to the answer.

Nothing is written to the database: the draft goes into the editor buffer and is
saved by a human like any other edit.

**`lyrics-assist`** is the same contract for three more jobs, chosen by a `task`
field: `transliteration` (polish the offline romanisation — the model sees both
the native script and the draft, and `alignTransliteration` falls back to the
draft line, never to nothing, so the worst case is "unchanged"), `tags` (suggest
library tags; `normalizeTags` respells a suggestion the way the church already
spells it and drops what the song has), and `sections` (label paragraphs Verse 1
/ Chorus / Bridge; `alignLabels` validates every label against the shared header
grammar, because these strings are written into a person's lyrics as header
lines). Its own `{probe:true}` answers `{configured}` — deploy it before the
bundle that calls it, or the probe fails closed and the buttons stay hidden.

The wire-level plumbing for all three lives in `_shared/gemini.ts` (endpoint,
key, `extractText`, `parseStringArray`, and the two ask helpers — `askForStrings`
for the lyrics jobs, `askForObject` for a structured object — both throwing
`GeminiError` with the status the handler should answer; `askModel` takes the
model, `thinkingLevel` (`minimal`|`low`|`medium`|`high`) and schema so a
reasoning caller can raise both). Pure helpers and their Deno tests are in
`_shared/meaning.ts`, `_shared/lyrics-assist.ts` and `_shared/song-suggest.ts`.

## estimate-song-length (optional, per instance)

The stopwatch beside Length in a plan's song box. Same optionality and probe as
the others (`GEMINI_API_KEY`; `{probe:true}` → `{configured}`; deploy before the
bundle or the button stays hidden), gated on **`edit_order_of_service`** like
suggest-song. It **writes nothing**: the client puts the answer in the Length
box.

The client sends `arrangementId`, the item's pinned `lyricsId` (else the latest
version is read) and the plan's `bpm` (else the arrangement's; none → 422). The
handler reads the lyrics and chord layer itself and `playedSections` (pure,
tested, in `_shared/song-length.ts`) lays them out in sung order — keeping
chord-only rows, because an intro written as bars is exactly the part counted
from its bars (`toApiSections` keeps them too since 2026-10-26, but the
projection API then sends each section once — `sectionsOnce` — where this needs
every repeat in sung order).

**The model counts bars, never seconds.** Asked for seconds, its number and its
own working disagreed (175 bars at 72 BPM is not 4:53). So `LENGTH_SCHEMA` asks
for one integer per section; `songSeconds` refuses a count that doesn't match
the section count, isn't whole, has a section over 96 bars or comes to under ten
seconds or over 20 minutes (the floor only catches a broken answer — a song
whose lyrics are a fragment honestly times under a minute, and the toast says
so), then works seconds out as bars × `beatsPerBar(meter)` × 60 /
BPM — `beatsPerBar` reads a meter the way the metronome does (6/8 counts two
dotted beats). `planLength` adds `SONG_CHANGE_SECONDS` (30) and rounds up to a
quarter minute. Default model, `thinkingLevel: 'low'`. Expect some spread — the
same song has come back 96 and 112 bars, as a sung line reads as two bars or
four — which is why it's a suggestion in an editable box.

## suggest-song (optional, per instance)

On a plan's "Add a song" box, suggests the next song to add. Same optionality
and probe as the lyrics helpers (`GEMINI_API_KEY` switches it on; `{probe:true}`
answers `{configured}`; deploy before the bundle or the button stays hidden),
but gated on **`edit_order_of_service`**, not `manage_songs` — it adds to a plan,
not a song. It **writes nothing**: it returns one `songId` the client adds
through the ordinary RLS-gated add-song path.

Unlike the line-gloss lyrics jobs this is a reasoning task — musical key fit
(prefer a song that works in or near the plan's current keys *even without a
matching-key arrangement*, and say so in `keyNote`), the church's past song
groupings (from `song_plan_usage`), and the plan's language balance (tags may
name a language). So it asks a stronger model at a higher thinking level:
**`GEMINI_SUGGEST_MODEL` (default `gemini-3.5-flash`), `thinkingLevel: 'medium'`**
— independent of `GEMINI_MODEL`, which the cheap lyrics jobs use.

The handler assembles the context server-side (plan songs, candidate library
songs minus those on the plan and minus the client's rejected ids, and recent
plan groupings), capped at 300 candidates / 40 history plans to bound the
prompt. Reads go through `fetchAll` (`_shared/fetch-all.ts`, also used by the
roster digest's assignments read; `src/lib/fetch-all.ts` is its client twin),
which pages past PostgREST's `max_rows` (1000) — it truncates silently — ending
only on an empty page, so a project with a lower cap still reads everything,
and throws on a query error, which the handler
answers as a JSON 500 (an empty library would otherwise read as "exhausted").
`summarizeUsage` (pure, tested) skips the plan being built and counts "last
used" only before that service's date. `parseSuggestion` validates the model's pick is a real, offered
candidate — a hallucinated or excluded id yields a 422, never a phantom song.
**Rejected songs are remembered client-side** (localStorage keyed by plan id, in
`use-song-suggest.ts`): rejects survive closing the dialog and a reload but reset
for a different plan, and every Suggest press sends the accumulated list so the
model skips them.

## projection-api request log (0072)

Every answer `projection-api` gives goes through `log.respond(body, status,
reason, detail?)`, which writes one `projection_api_requests` row: a `reason`
code (`_shared/projection-log.ts` `ProjectionReason` — finer than the response's
documented `error`, e.g. `revoked_key`, `plan_not_published`), the path, method
and user agent, a short `detail` for a 500, and the key — a revoked one's
`key_id` (the lookup no longer filters on `revoked_at`, so it can be named), or
for a key that matches nothing just `keyPrefixOf()`, never the key or its hash.
`requestLog()` is built before the handler runs and `Deno.serve` wraps it in a
try/catch, so a crash is still logged as `internal_error`.

Refusals (401) are never rate-limited, so `refusalCapReached` caps how many are
written down. A revoked key's are capped per key (`REFUSED_PER_KEY_PER_MINUTE`,
20) and counted apart, so a scanner's flood can't hide the device still calling
with it. Refusals naming no known key are capped per IP
(`REFUSED_PER_IP_PER_MINUTE`, 20) and overall (`REFUSED_PER_MINUTE`, 100): the IP
is the first `X-Forwarded-For` entry, which a caller can forge, so only the
overall cap holds against one that rotates it. Known limit: each cap counts and
then inserts, with no lock between, so a burst arriving at once can overshoot.

The `reminders` job prunes on every scheduled pass (not on an admin's single-job
"send now"): failures after 90 days, successes — the CCLI usage trail — after
365. Admins read it at Settings → Projection API → View request log
(`/settings/projection-log`).
