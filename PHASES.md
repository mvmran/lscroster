# PHASES.md — LSCroster Build Plan

Solo developer, vibe-coded with Claude Code. Each phase ends with a **usable release**
deployed to the live Life Sanctuary Church instance. Tick boxes as work completes.
**Phases 0–5 are complete and deployed to production.** Phase 3's real-user
parallel run continues alongside. Phase 4's acceptance items are both closed:
the worship pastor rosters a month in one sitting via the matrix view on prod,
and the Lighthouse criterion is met on accessibility (98) and **deliberately not
pursued on performance** (production mobile 64). the user's call, 2026-08-21: that
score is Lighthouse's simulated slow-4G + 4× CPU profile against an SPA shell,
not what the congregation experiences on real phones. Reopening it would mean a
pre-rendered shell, getting the Supabase client off the sign-in path and
`manualChunks` tuning — don't start any of that without asking again.

Since launch, work is **issue-driven** against the GitHub backlog
(`mvmran/lscroster`) — see "Post-Phase-4 enhancements" below. **Phase 5
(distribution) completed 2026-08-21** and shipped as **v1.0.0**: docs,
screenshots, demo data, per-instance branding, and a second-instance dry run
that stood up a genuinely independent church in 36 minutes with zero code
changes.

---

## Access control rework (2026-09-23 →)

Came out of a full map of the permission model on 2026-09-23, taken in the order
the user chose: **1** the role name, **2** BAU permissions, **3** the Team
Leader/Viewer merge. **1 and 2 shipped 2026-09-27** (`ad9989c`, migrations 0044
and 0045); **3 shipped 2026-09-29** (0048), along with the coordinator/rule-mute
fixes (0047) and the two directory leaks (0046). All applied to production
(1 admin, 6 coordinators, 25 members) and merged to `main` (`66700fb`). Only two
"Found while mapping" items remain open below (the plan-attachments storage leak
and the admin-blockout UI gap), plus the deferred "See contact details & notes"
permission. 0046–0048 shipped in **v1.0.5** (2026-10-04).

**How it worked before** (context for the decisions):
- Global role `people.role` = `admin` | `leader` | `member`. `leader` is
  **global**, not per team — `is_admin_or_leader()` never looks at teams.
- Per-team grants `team_leaders` / `team_viewers` (0023) can go to anyone,
  including a plain member. Only **rostering** is team-scoped
  (`can_manage_team()`): a team's positions, members, plan assignments, per-plan
  min counts, and the `send-requests` / `cancel-assignment` functions.
- A global leader holds four kinds of power, not one:
  1. **content** — plans, order of service, templates, publish, songs, service
     types, set-list email;
  2. **structure and access** — create/delete teams, appoint Team Leaders and
     Viewers on any team **including themselves**, conditional rules, pairings,
     scheduling prefs;
  3. **personal data** — everyone's email, phone and birthday, admin notes,
     archived people, everyone's blockouts and email prefs;
  4. **outbound email** — publishing emails the whole roster; the set list.
- Yet a global leader **cannot roster** without a Team Leader grant, while a
  member who is a Team Leader can. "Leader" and "Team Leader" read backwards.

### 1. The global role is now **Coordinator** — shipped 2026-09-27 (`9879623`, 0044)
- [x] Full rename: `alter type app_role rename value 'leader' to 'coordinator'`
  in place (every leader is a coordinator, nothing to backfill);
  `is_admin_or_leader()` → `is_admin_or_coordinator()` (policies and the
  people_directory view follow by oid; `can_view_contact` and
  `protect_assignment_columns` redefined because they call it by name); 26
  policies renamed "Leaders …" → "Coordinators …". The two on `storage.objects`
  keep "Leaders manage plan/song attachment files" — renaming a policy needs
  ownership of the table, which the migration role lacks there; they are labels
  only and already call the new function. Frontend, 5 Edge Functions, demo seed
  and docs follow. Behaviour unchanged.
- [x] Names rejected: **Editor** (describes only the content power and hides the
  governance and personal-data reach — an admin could hand it to the song
  librarian without realising it shows every phone number and birthday) and
  **Manager** (managed accounts, 0021, already say "managing member" and
  "Account managed by Jane" — a Manager badge beside that means something
  unrelated). Moderator/Supervisor also passed over.
- [x] No coordinator power moved to admin-only (the user, 2026-09-23).
- **Upgrade note (0044):** "Leader" reads "Coordinator" everywhere, same people,
  same powers. `db push` and `functions deploy` before the bundle; coordinators
  lose their edit buttons only for the minute between.
- **Resolved (2026-09-29, 0047):** coordinators now manage and roster **every**
  team church-wide — `can_manage_team()` widened to `is_admin_or_coordinator()`,
  with the client and Edge Function checks to match.

### 2. BAU permissions for members — shipped 2026-09-27 (`4dce22a`…`ad9989c`, 0045)
The gap: named members need specific day-to-day jobs without a global role.
- [x] Six permissions (`app_permission`), granted per person
  (`person_permissions`), checked by `has_permission()` in RLS and
  `callerHasPermission()` in Edge Functions, `usePermissions()` in the app:
  `edit_order_of_service`, `publish_plans` (+ set-list email),
  `create_delete_plans` (+ plan templates; **implies** editing the order, since
  creating from a template writes it), `manage_songs` (+ AI helpers),
  `attach_plan_files`, `view_all_plans` (every plan's lyrics sheet, drafts
  included).
- [x] **Admins and coordinators hold every permission implicitly** (the user chose
  this over grant-only: no backfill, no behaviour change, and self-granting
  made grant-only an audit trail rather than a restriction). A limited person is
  a member with grants.
- [x] **Coordinator-only, never grantable:** granting permissions, appointing
  Team Leaders/Viewers, creating/deleting teams. Service types, conditional
  rules, pairings and scheduling prefs also stay with the role.
- [x] Any plan permission lets a member **see every plan**, drafts included
  (`can_see_all_plans()`) — an editor must open the draft they edit. Draft
  rosters stay private. Column guards: a publisher may change only
  `plans.status` and `plan_items.lyrics_id` (how publishing pins lyrics);
  an order editor anything but the status.
- [x] Church-wide scope only (a service-type column can come later).
- [x] **Permission templates** are presets: applying copies, so editing or
  deleting a template changes nobody. Person page → Permissions (Apply
  template…, Save as template…); Settings → Permission templates.
- [x] **Deletion safety** (Settings, admins): `allow_person_delete` /
  `allow_song_delete` on `church_settings`, default on; enforced by RLS and the
  `delete-person` function. Archive remains the safe path.
- [x] Grants audited (`person.permission_add` / `_remove`).
- [x] Fixed on the way: creating a plan from a template with per-position
  minimums failed for a coordinator who leads no team; the Matrix's Bulk email
  was offered to non-Team-Leaders (the server always refused/skipped them) —
  it now shows only a viewer's own teams.
- [x] Person page: Scheduling rules, Email preferences and Notes stack under
  Schedules on wide screens (after the right column on a phone).
- Verified: CI, a 60-check API probe (one throwaway member per permission), 21
  browser checks, and the user's own run-through as Ava (coordinator) and Caleb
  (member + Media Team Leader).
- [x] **Shipped `d87721a`** (2026-09-28, on `main` as `212f419`): plain-lyrics
  songs no longer render greyed out; `LyricsReadView` renders every song the
  same way and shows layer toggles only when a song has layers.
- [ ] **Deferred, last:** a grantable "See contact details & notes" permission
  (the user, 2026-09-23 — revisit after everything else).
- **Upgrade note (0045):** nobody's access changes. `functions deploy` is
  required (five functions changed their gates and `_shared/auth.ts` gained
  `callerHasPermission`).

### 3. Team Leader + Team Viewer merged — shipped 2026-09-29 (0048)
- [x] One **Team Access** card instead of two, on both the team page
  (`team-grants-card.tsx` → `TeamAccessCard`) and the person page
  (`person-team-grants-card.tsx` → `PersonTeamAccessCard`), with a per-team
  level dropdown.
- [x] One table — `team_grants(team_id, person_id, access)` (enum
  `team_access`) replaced `team_leaders` + `team_viewers`. Data migrated
  (Leader→Manager, Viewer→Viewer, both→Manager); helpers, RLS, audit trigger,
  `teamScopeFor` and the digest recipients all re-pointed.
- [x] **Decision made:** the grant was split three ways — **Viewer** /
  **Scheduler** / **Manager** (`view` / `roster` + email / full). Manage
  (membership, positions) = Manager only; schedule (assignments, targets,
  rule-mutes, email) = Scheduler+. Decisions: schedulers see contact (D1);
  schedulers set per-plan min counts (D2); every grant level gets the digest
  (D3); label "Manager" not "Leader" (D4). See docs/DESIGN-team-access-merge.md.
- **Upgrade note (0048):** grants preserved; `db push` + `functions deploy`
  (send-requests, cancel-assignment, reminders) before the bundle. Applied to
  production 2026-09-29.

### Found while mapping — fix independently of 1–3
- [x] **Fixed (0046):** `people.notes` no longer readable by any signed-in
  user — masked in `people_directory` to `is_admin_or_coordinator()`, base-column
  SELECT revoked, dropped from `PERSON_SAFE_COLUMNS`. DB-probed.
- [x] **Fixed (0046):** `person_scheduling_prefs`, `person_pairings` and
  `person_recurring_unavailability` SELECT tightened to
  `is_admin_or_coordinator() or schedules_any_team()` (was `using(true)`). DB-probed.
- [x] **Fixed (20270101105246):** the `plan-attachments` bucket was readable by any
  signed-in user, so a draft plan's files could be opened by path. A restrictive
  SELECT policy beside the permissive one narrows it to the plan's visibility.
- [x] **Fixed (0047):** coordinators now satisfy `can_manage_team()`, so the
  person-page team-membership editing they were offered now succeeds.
- [x] **Fixed (0047/0048):** `plan_rule_mutes` management widened to
  `is_admin_or_coordinator() or schedules_team_on_plan()`, so a team's
  schedulers/managers can mute and coordinators can too — UI and RLS now agree.
- [x] **Done:** removed the orphaned `/settings/users` screen (role change and
  archive/reactivate live on the person page); repointed `docs/SETUP.md`.
- [x] **Done:** `/services/matrix` now has a `RequireMatrixAccess` route guard
  mirroring `canMatrix`.
- [ ] Minor, deferred: admins can manage anyone's blockouts per RLS, but the UI
  only offers self and managed people — unexposed capability, not a bug.
- [x] CLAUDE.md "Database conventions" described `leader` as team-scoped — fixed
  2026-09-27 with the coordinator wording.

---

## Backups (2026-09-28)

The Supabase free plan takes no backups. Shipped to `main` (`e176559`,
`83db5be`); released in **v1.0.5** (no action needed by instances: scripts and
docs only).
- [x] `scripts/backup.sh [dest]` — roles, schema, data (`public` + `auth`,
  password hashes included) and every storage file into one dated
  `.tar.gz` with a manifest (row/file counts, migration, secret *names*,
  sha256). Verifies people rows and file counts, fails loudly, keeps the
  newest 30 (`KEEP=`). Archive mode 600 in a 700 folder.
- [x] `scripts/restore.sh <archive> <db-url>` — into an **empty** project only
  (refuses if `people` has rows); public + `auth.users`/`auth.identities` in
  one transaction (the rest of `auth` is version-bound and fails on a newer
  project); files back via `storage cp` to `ss:///`. psql from the Supabase
  Postgres image, so nothing to install.
- [x] `docs/BACKUPS.md` rewritten: Pro vs free, cron line, manual commands,
  restore steps (Session pooler URL), yearly drill on a second local stack.
- [x] Drilled 2026-09-28 on a throwaway local stack (ports 553xx): counts
  matched the manifest, a restored login signed in.
- [x] Flint: user crontab, **02:30 nightly**, into `~/dev/backups/lscroster`
  (the script default since 2026-09-29, `d859696` — the cron runs no-arg). Runs
  from the main checkout, so it must stay linked with `node_modules` installed;
  token from `~/.supabase-token`. Not a Syncthing folder — keep it that way.
- [x] **Off-flint copy.** Handled by the user's existing backup setup outside
  this repo (confirmed 2026-09-29) — archives no longer live only on flint's one
  disk. (Mechanism not recorded here; Supabase Pro daily backups remain an option
  if the roster later needs point-in-time restore.)
- [ ] Glance at `~/dev/backups/lscroster/backup.log` now and then — every
  good night ends with a `wrote …` line.
- [ ] Next restore drill: **2027-09** (docs/BACKUPS.md, "Worth doing once a
  year").

---

## Batch: Undo for small records and files, 3 of 3 — 2027-01-02 (20270102041322)
- [x] **Team members, team access, conditional rules, plan and permission templates,
  notices, plan and song attachments** go at once, with Undo. Rows with children (a
  member's positions, a rule's effects and mutes, a template's contents) are returned
  by the delete itself and put back by `put_back_removed()`, one transaction under the
  caller's RLS; what has been deleted since is skipped or blanked, as the cascade would.
- [x] **Files** are deleted when the message closes, and only if the row is still gone.
  A closed browser leaves one behind, so the hourly job deletes files unlinked for 24
  hours (`unlinked_files`, `unlinked_files_due()`). Not `church-logo`.
- [x] Undo refuses, and says why, when the person has been given other access since, a
  new template has the name, the file has gone, or the one pressing it has lost access.
- [x] Scheduling rules wrap on a phone, where they were cut off (user).
- Verified: API checks as each role; the sweep through `reminders`; one playtest round
  by an agent that hadn't seen the code; the user's own review; `/code-review high`
  (four findings, all fixed and each tried); `npm run ci`. Nobody has retested the
  review fixes but the author.
- [ ] Left as they are: deleting a song, arrangement or team leaves its open messages
  up (their Undo says why it can't); a member put back without a position deleted since
  isn't told so; if the answer to a removal is lost on the way, the app says it failed.
- Upgrade: `db push`, deploy `reminders`, then the bundle. Files put into those four
  buckets by hand are deleted after a day (UPGRADE.md step 3).

---

## Batch: Undo for people on a plan, 2 of 3 — 2027-01-02 (20270102023825)
- [x] **Remove, Cancel unsent and Replace** (plan page, Matrix) happen at once, with
  Undo. The row goes to `assignment_removals` whole (answer, token), with the names
  and times its email needs, and no foreign key to the plan, team or position: deleting
  those must not lose the email. `remove_assignments`, `replace_assignment` and
  `restore_assignments` are the only way in, and check `can_schedule_team()`.
- [x] **The cancellation email waits** for the message to close. The browser asks
  `cancel-assignment` to send; `lscroster-assignment-removals` (every minute) has
  `reminders` send what no browser did, after 60 s, and retries a failed send (5 min,
  doubling to 6 h) until the service day. Claiming a row first means an Undo and a
  send can't both win. None goes for a service that has been (user).
- [x] **Adding someone back** to the slot they were just taken from is an Undo, by a
  trigger on insert: they keep their answer and link, and no email goes.
- [x] A request or nudge that fails after its person was removed corrects the copy
  Undo would put back (`correct_removed_assignment`).
- [x] **Blockouts** could overlap or repeat. Add blockout refuses it, naming the clash,
  and checks the server as it saves; no constraint (user's choice), so two saves at the
  same instant could still get through, and old overlaps stay until removed.
- [x] On the way: Replace on the Matrix offered the person being replaced; Add blockout
  kept cancelled dates; a Matrix column's buttons showed through the team name row.
- Verified: API checks as each role; sends, failures and retries with Resend faked; two
  playtest rounds in headless Chromium by agents that hadn't seen the code; the user's
  own review; `/code-review high` twice (nine findings, then four; all fixed);
  `npm run ci`. Nobody has retested the review fixes but the author.
- Upgrade: `db push`, then deploy `cancel-assignment`, `reminders`, `send-requests` and
  the others that share their helpers, then the bundle. A tab still on the old bundle
  keeps working. **The two Vault secrets of SETUP Step 7 now matter for cancellations**
  (UPGRADE.md step 3).

---

## Batch: Undo instead of asking, 1 of 3 — 2027-01-02
Asked for by the user: removing something small happens at once, and a message with
Undo and a 10-second line replaces the confirm dialog. The removal is already saved
when the message shows; only the chance to take it back is timed, so a closed
browser loses nothing but the Undo.
- [x] **Batch 1, in the browser only:** order-of-service items, plan times, blockouts,
  pairings, recurring unavailability, set-list recipients. `lib/undo.ts` (the
  messages, outside React), `lib/use-undoable-remove.ts`, `components/undo-stack.tsx`.
- [x] **Batch 2:** assignments — see the entry above.
- [x] **Batch 3:** small records with children, and files — see the entry above.
- **Decided (user):** plans, songs, arrangements, teams, positions, service types,
  people and projection API keys keep their dialog. Three messages of a kind and five
  in all (five for assignments). Publishing, deleting or emailing a plan ends its own.
- [x] **Recurring unavailability** could be added twice. The form now refuses an exact
  repeat; overlapping ones ("Every Sunday", "1st Sunday") are both allowed. Form only,
  no constraint (user's choice), so repeats already saved stay until removed.
- Verified: two playtest rounds in headless Chromium on the local stack (by agents
  that hadn't seen the code), the user's own review, `/code-review high` (six
  findings, all fixed and each tried in the browser), `npm run ci`.
- [ ] Left as they are: Tab doesn't reach the messages while a dialog is open; after
  Undo by keyboard the focus goes to the top of the page; the × beside a set-list
  recipient is small for a finger (older).
- Upgrade: nothing to do; no migration or function change. Worth telling the team
  that removing these no longer asks.

---

## Batch: review leftovers — 2027-01-02 (20270101105246)
The unverified findings left open by the October reviews, checked against the code.
Ten fixed here; the rest are ticked or explained where they were listed.
- [x] **Position maximum** was saved but never read. Over it is now an `OVER_MAXIMUM`
  warning (plan, Matrix, publish gate), never a block. Suggest roster stops at it,
  a rule's named person included, and fills a Required rule's person before a
  Preferred one's. **Decided (user):** a plan's minimum or a rule set above the
  maximum lifts it (`effectiveMaximum`).
- [x] **Invitation:** if the sign-in after accepting fails, the sign-in page says the
  account is ready and fills in the email, also when someone else is signed in.
- [x] **My Schedule** loaded for ever for a login with no person; it now says so, and
  a failed load says that instead.
- [x] **Min stepper** (plan, Matrix) is locked until overrides, rules and mutes are
  in, and stays locked if one fails: a step wrote over a rule or an override.
- [x] **Reset link** on a device whose clock is an hour or more fast was refused. A
  token that already looks expired is aged by its own `iat`.
- [x] **Speed:** `useSchedulingRulesData` returned a new object each render, so every
  column was validated and its engine state rebuilt on every click (72 builds for
  four clicks; now none).
- [x] **PDF errors** (run sheet, lyrics sheet) say to reload: Chromium doesn't retry
  a module that failed to load.
- [x] **Draft plan files** follow the plan's visibility. Probed with each role's token:
  those who can't see the plan can't list, read, sign, upload, overwrite, move or
  delete; those allowed still can, and a deleted plan's files still go.
- [x] **Pairings:** "Household" never did anything and can't be added any more (the
  enum value stays, for a church that saved one); Strict shows only for Avoid, the
  only kind it affects.
- [x] **Suggest roster:** a double click on "Add N to plan" inserted twice and showed
  a raw duplicate-key error.
- Verified: two playtest rounds in headless Chromium on the local stack (by an agent
  that hadn't seen the code), the user's own review, `/code-review xhigh` (two
  findings, both fixed), `npm run ci`.
- [ ] Seen on the way, older than this batch: a failed Min save shows a raw "Failed to
  fetch"; Suggest roster can list the same unfilled position twice; opening a file
  after its plan is unpublished says "Object not found"; the phone menu logs a
  missing `DialogTitle`.
- Upgrade: `db push` before the new bundle; no function changes. A position that
  already has a maximum starts warning when it is exceeded.

---

## Open items — 2027-01-02
- [ ] **Release v1.1.2?** Everything since `v1.1.1` (sign-in follows the email,
  additional addresses, the demo's member login, the review-leftovers batch, Undo for removals) is on
  `main` and deployed but not tagged. Regenerate both manual PDFs after tagging (the version is printed in
  them) and upload the Demo Church one to the demo's `notices` bucket.
- [ ] `supabase/seed.sql` (local only) grants the whole of `people_directory` to
  anon and authenticated after the migrations lock it (0061), so a local check of
  that view's grants passes or fails wrongly. Production is right: checked
  2027-01-01. Leave the view out of the loop, as `people` is.

---

## A login follows the person's email — 2027-01-01 (20270101000000)
- [x] An admin editing the email of someone who signs in changed only
  `people.email`: rosters went to the new address while signing in and password
  resets still used the old one, and nobody was told. Found by the user (a test
  member on production; left as is).
- [x] **Decided:** one rule for a test address swapped for a real one and for a
  member asking. The old login goes and the new address is invited to set a
  password, which proves the inbox and ends any password or session left behind.
  An admin's **own** email moves with the password kept, so a typo can't lock
  them out. A waiting invitation is re-sent to the new address; an archived
  person's changes quietly.
- [x] `change_person_email()` (service role only) changes both or neither;
  `people_email_keeps_login` refuses any other write that would part them, an
  app still open on the old version included. New `change-email` action in
  `account-access`; the sending half of `invite` is now `_shared/invitations.ts`.
- [x] **Review fixes (2027-01-01):** a person whose login moved is pending until
  they set a password, and pending people get no roster emails (#126) — kept,
  as the address may be a typo, but the dialog, both emails and the manual now
  say so, and the dialog names anyone they manage. An email that can't be sent
  after the change no longer reads as a failed change (`sendEmail` returns a
  dropped connection as `provider_error`); the toast names the managing member
  when the link went to them; someone with a login *and* a manager can have the
  manager removed. Not done: a member can ask the auth server directly to change
  their own login email; hosted projects confirm that from both inboxes.
- Upgrade: `db push`, then `functions deploy` (all — `_shared/resend.ts` changed),
  before the new bundle. Logins already out of step are left alone; to fix one,
  clear the person's email, add it again and send an invitation.

## Additional email addresses — 2027-01-01 (20270101010000)
- [x] `people.additional_emails` (up to five): a person's emails go to these as
  well as their primary address. Edited by the person, their managing member and
  admins; masked like `email` in `people_directory`, and not selectable on
  `people`. `tidy_additional_emails()` trims, drops repeats and the primary
  address, and refuses one that isn't valid.
- [x] **Decided (user):** only the primary email signs in, and an additional one
  may be someone else's login, so nothing checks for that. Invitations, password
  resets and changed-sign-in notices therefore stay with the one address.
- [x] **Decided:** someone with no email of their own is reached at the managing
  member's *primary* address plus their own additional ones; the manager's
  additional addresses aren't copied in. Additional addresses alone don't make a
  person emailable.
- [x] Each address gets its own email, so nobody reads the others in the To line
  (a managing member's is masked in the app), and its own `email_log` row. A person
  counts as sent when any copy went: its links are in someone's hands. Where one
  copy per inbox is enough (set list, admins' publish copies), `onePerInbox()`
  settles primary addresses first: being on someone's list never costs you your
  own email.
- [x] The batch send uses Resend's permissive validation, so an address it refuses
  fails only that email. With no answer it asks again under the same
  `Idempotency-Key` before calling it a failed send: putting the old token back
  after Resend did take the emails would leave dead Accept and Decline links.
- [x] Removing a managing member also takes their own addresses off the person's
  list, and the dialog shows the ones that stay.
- Each address counts towards Resend's quota (free plan: 100 a day).
- Labels: "Primary email" and "Additional email addresses" on a person's page and
  form; "Email" stays on the People list and the sign-in page.
- Upgrade: `db push`, then `functions deploy` (all), before the new bundle.

## Demo site: coordinator or member — 2027-01-01
- [x] The demo's sign-in page offers two shared logins (user's request): Ava the
  coordinator, as before, and Grace, a member serving in Worship and Hospitality
  with **Viewer** access to Media. The coming Sunday has Grace on Keys; the draft
  after it has an unanswered Hospitality request, put back by each reset.
- [x] `VITE_DEMO_MEMBER_EMAIL` names the second login; it shares the demo
  password. Grace's extras are in `demo.reset()`, not the seed, which other
  churches load. Nothing changes on a real church's instance.

## Post-Phase-4 enhancements (GitHub issues)

Tracked as issues in `mvmran/lscroster` and shipped one at a time
(implement → verify locally → confirm → `supabase db push` then `git push`
→ auto-close). Newest commits sit on top of the Phase-4 work.

**Gotchas worth remembering:**
- **shadcn `Checkbox` / radix nested-interactive:** pair a Checkbox (or a
  `DropdownMenuItem`'s sibling button) with a sibling `<label htmlFor>` — do
  **not** nest the radix button inside the label; the label re-forwards the
  click and cancels the toggle.
- **shadcn `Card` has no `forwardRef`** — for dnd, wrap it in a
  `<div ref={…}>`, don't pass `ref` to `Card`.
- **`tailwind-merge` drops `bg-primary` when a `bg-gradient-to-*` class is also
  present** — it classes the legacy v3 gradient name as a background *colour*
  conflict and keeps only the gradient, leaving the element transparent. Use
  Tailwind v4's canonical `bg-linear-to-*` (and `bg-radial`/`bg-conic`) so a
  solid `bg-*` and a gradient sheen coexist (bit the primary button in the 3D
  depth pass).
- **`detectSessionInUrl` runs only at client init** — the reset-password page
  needs a full page load with the recovery hash present; changing only the
  hash on the same path won't trigger it.
- **Optimistic position edits:** validation reads positions from the
  `['positions']` query (`useAllPositions`); invalidating that prefix also
  refreshes `['positions', teamId]`.
- **The People list renders twice** (mobile cards `md:hidden` + desktop table
  `hidden md:block`), so a plain `id` per person is ambiguous when scrolling
  to a row — use a `data-person-row` attribute and pick the variant whose
  `offsetParent !== null`.
- **Scroll-on-navigation vs scroll-into-view race:** a layout-level
  `window.scrollTo(0,0)` on pathname change must depend **only on
  `pathname`** and skip when nav state carries a target to scroll to —
  otherwise clearing that state re-fires the effect and snaps back to the top.
- **Plan People-panel visibility is client-gated on top of RLS** (issue #105):
  `scheduling-panel.tsx` `visibleTeams` + per-team `visiblePositions` decide what
  a viewer sees, but RLS is the real boundary. A manager sees their managed
  people's teams because `assignedTeamIds` now includes managed person_ids
  (`usePeopleManagedBy`), matching the "Managers view managed assignments" RLS
  policy (migration 0021 — still live, not dropped by 0024). A read-only viewer
  (`!canManageTeam`) only sees positions with ≥1 readable assignment, so
  RLS-hidden rosters on a draft don't render as falsely empty.
- **Local stack can lose table DML grants after `db reset --local`** — some CLI
  versions set the `public` default privileges for the `postgres` owner to only
  `Dxtm` (TRUNCATE/REFERENCES/TRIGGER/MAINTAIN), so `authenticated`/`anon` get NO
  SELECT/INSERT on **any** table (every REST call 401/403, `has_table_privilege`
  false even for `positions`). It's environment-wide, not a migration bug.
  `supabase/seed.sql` now repairs it on every `db reset --local` (table grants,
  `people` column grants kept narrow); by hand the fix is
  `grant all on all tables in schema public to anon, authenticated, service_role;
  alter default privileges in schema public grant all on tables to anon,
  authenticated, service_role;` (also do sequences), but that also undoes the
  `people` column lock (0024), so prefer re-running `seed.sql`'s statements
  over it. **Superseded rule:** this
  note used to say migrations must not add grants. Since 0050 (Supabase stops
  granting the Data API automatically on 2026-10-30) every new table or view is
  granted in the migration that creates it — see CLAUDE.md, Database conventions.
- **`aria-label="Remove <name>"` collides** — both the team-page member-remove
  button (#66) and the team-grant remove button (#106) use the same label, so a
  document-wide query hits the member one first; scope to the grant card when
  testing. The Matrix add-cell now also has a sibling "…" menu (#109,
  `aria-label="Cell actions"`) beside the "Schedule someone" "+".
- **Edge Functions aren't observable in the Vite/browser preview** — to
  exercise an email-sending path (invites, account-access, reminders) locally,
  run `npx supabase functions serve --env-file .env.functions.local` alongside
  `npm run dev`.
- **No `useBlocker` — the app uses a declarative `<BrowserRouter>`, not a data
  router**, so React Router's `useBlocker`/`unstable_usePrompt` throw. The
  unsaved-lyrics warning (`useUnsavedChangesWarning`, `src/lib/`) instead pairs a
  `beforeunload` listener (browser refresh/close) with a **capture-phase document
  click interceptor** that catches in-app `<Link>`/`<NavLink>` clicks (rendered
  as `<a href>`) and `window.confirm`s before React Router's bubble-phase handler
  runs — capture is essential (React 18 attaches its listeners to the root
  container, a descendant of `document`). It can't see same-page buttons, so the
  Arrangements card guards **tab switches** (another arrangement) separately by
  lifting the editor's `dirty` flag up. Gaps by design: programmatic `navigate()`
  (e.g. sign-out) and the browser Back button aren't intercepted. Migrating to
  `createBrowserRouter` would let `useBlocker` cover those uniformly — deferred as
  too broad a change for a single editor's guard.

**Local verification quickstart:**
```
npx supabase start                 # Docker must be up; retry once if it wedges
npx supabase db reset --local      # rebuild from migrations (+ seed.sql grant repair)
npx supabase gen types typescript --local > src/types/database.ts   # bash only
npm run ci                         # the whole gate, as CI runs it
npm run dev                        # then drive the UI in a browser
```
On flint, browser runs use playwright-core with its cached Chromium (the
Playwright MCP can't start there). `seed.sql` loads no data, so after a reset the
DB is empty (no users, no `church_settings`, so the app routes to `/setup`).
`supabase/seeds/demo-data.sql` adds a demo church (ids `0de00…`, no logins, no
emails; `demo-wipe.sql` removes it). To drive the UI, reseed:
1. Keys: `npx supabase status` (Publishable `sb_publishable_…`, Secret
   `sb_secret_…`).
2. Create a confirmed admin via the GoTrue admin API:
   `curl -s -X POST http://127.0.0.1:54321/auth/v1/admin/users` with
   `apikey` + `Authorization: Bearer` = the **secret** key and body
   `{"email":…,"password":…,"email_confirm":true}`; grab the returned `id`.
3. One psql batch: insert a `church_settings` row (else `/setup`), a `people`
   row (role `admin`, `auth_user_id` = that id), and whatever domain data is
   needed. Pipe SQL via
   `docker exec -i supabase_db_lscroster psql -U postgres -d postgres < file.sql`
   (on Windows Git Bash, prefix `MSYS_NO_PATHCONV=1` — it mangles container
   paths for `-f` / `docker cp`).

**RLS probe:** seed a member JWT and confirm member writes to new rule tables
→ 403, reads → 200, admin writes → success. Hidden buttons are not security.
- **Append-only audit/log tables that record deletions** must use plain `uuid`
  columns + a snapshotted name label, **not** an FK to `people`: an AFTER DELETE
  trigger inserts the audit row after the referenced row is gone, so an FK would
  violate. The label also keeps the log readable after renames/deletes.
- **Any joined `people` embed can be `null` even when the parent row exists** —
  base `people` RLS only lets non-admins read **active** people, so for a member
  the embedded person comes back `null` for anyone archived. This bites *every*
  query that embeds people, not just one: an archived person still on a published
  plan's roster (`plan_assignments`, seen by members via RLS) **and** an archived
  person still in `team_members`. Dereffing the null (`assignment.people.first_name`,
  or `fullName(m.people)` in the auto-scheduler's name map at
  `buildEngineState`) throws and blanks the whole page (no error boundary, so the
  React root unmounts → white screen). It's member-only (admins/leaders read
  inactive people) and the team-member path fires on the **plan page** the moment
  `AssignPersonDialog` mounts (it calls `useAutoScheduler` → `buildEngineState`
  unconditionally) — so it's independent of any assignment, which is why removing
  the archived person's *assignment* doesn't fix it. Fix once, at each fetch:
  filter null-`people` rows in `useMatrixAssignments`, `usePlanAssignments`,
  `useAllTeamMembers` and `useTeamMembers`. No-op for admins; keeps the non-null
  type honest. Archiving/deleting doesn't remove a person's future assignments or
  team memberships, so the person page + bulk-archive also warn when someone is
  still rostered.

**preview_* tool notes:** `preview_eval` arg is `expression` (no top-level
`await`); `preview_click` needs a CSS `selector` (no `:has-text`/`ref`) —
click a button by text via eval; set a React-controlled input with the
native value setter + `input`/`change` events; a programmatic `/auth` fetch
does **not** log the SPA in, use the sign-in form. Radix `Select` isn't a
native `<select>` — `preview_fill` can't set it; click by text via eval.

**Design system (2026-07-04 modernisation, client-only, NO schema):** the
whole theme is parameterised on one `--brand-hue` var in `src/index.css`
(278 = deep indigo; every branded token — primary/ring/accent/sidebar — derives
from it, so re-hueing the app is a one-line edit). The old issue-#8 pastel
pink→blue chrome gradient is gone: a flat near-white tinted sidebar with an
accent-highlighted active nav pill (Linear/Notion style), dark-mode parity
throughout. Four **depth tokens** (`--shadow-raised`/`-btn`/`-well`/`-float`)
give the 3D feel — raised cards/outline buttons (inset white hairline top-lights
edges in dark mode), tactile primary buttons (top-highlight `bg-linear-to-b`
sheen + pressed `active:` state), inset form fields, floating dialogs/menus.
Shared page chrome lives in three new components — `PageHeader`
(title/count/back-link/actions), `EmptyState` (icon/title/hint/action, `card`
vs `plain`) and `StatusBadge` — plus `src/lib/status.ts` (`STATUS_SOFT`/
`STATUS_OUTLINE` = canonical semantic red/amber/green class strings, kept
Tailwind-palette-based, NOT brand-derived); `ASSIGNMENT_STATUS_CLASSES` and the
validation badges now reference them. All ~20 screens adopt `PageHeader`/
`EmptyState`; the print run-sheet + PDF and the public `/respond` page were left
untouched. eslint now ignores `.claude` (stale agent worktrees there broke
`eslint .` with tsconfigRootDir errors).

**Schema since Phase 4:** migrations 0006–0032 in `supabase/migrations/`
(`team_member_positions`; drop `team_members.is_leader`; service-type
scheduling fields + `service_type_teams`; backfill+drop `teams.service_type_id`
onto that join; add `church_settings.address`; add `song_arrangements` +
backfill Default per song + drop `songs.default_key`/`bpm`; add
`proficiency_level` enum + `team_member_positions.proficiency`;
`service_type_teams.sort_order`; scheduling-rules tables + position requirement
columns; `publish_overrides` audit table; `church_settings.logo_dark_url` + the
public `church-logo` bucket; `account_access_guards` self-demotion +
archive-sign-in triggers; `plan_template_times` table; drop `team_exclusions`;
`plans.start_time`/`plan_templates.start_time`; (0020) `person_email_prefs` +
`church_settings.notify_on_publish` + relaxed nudge/reminder ranges; (0021)
`people.managed_by_person_id`/`managed_accepted_at` + `manages_person()` /
`manages_photo_folder()` helpers + manager RLS policies; (0022)
`managed_plan_visibility` widens `is_assigned_to_plan()` so a manager sees the
plans their managed people are rostered onto; (0023) `team_access_grants`:
per-team `team_leaders` + `team_viewers` tables with `leads_team()` /
`can_manage_team()` / `views_team()` / `is_viewer_of_plan()` helpers — re-points
the team/position/membership/assignment **write** policies from blanket
`is_admin_or_leader()` to per-team `can_manage_team()`, and extends the
plan/items/times/attachments/assignment **read** policies so Team Viewers get a
read-only view of their teams' rosters incl. drafts). (0025)
`plan_position_min_counts` + `plan_template_position_min_counts` (issue #110):
per-(plan, position) and per-(template, position) **minimum-required overrides**.
The "Min required" steppers now write these instead of the team-wide
`positions.min_count`; the validator/engine read
`coalesce(override, positions.min_count)` via `planMinCountMap()` +
`useAllPlanMinCounts`. Plan write policy is per-team (`can_manage_team(position's
team)`); template policy is `is_admin_or_leader()` (mirrors `plan_template_items`).
(0024) `people_contact_visibility` (issue #119): hides `email`/`phone`/`birthday`
from members who shouldn't see them — `revoke`s SELECT on those three columns
from `authenticated`/`anon` (granting back only the safe columns) and exposes a
masked `people_directory` view (the app's read path) that blanks them per a new
`can_view_contact()` helper (admin/leader · self · manager · Team Leader of the
target's team). A generated `people.has_email` boolean keeps "is this person
emailable?" available to scheduling without exposing the address. (0026)
`team_leader_plan_visibility` — `leads_team_on_plan()` so a Team Leader sees the
plans their team serves. (0028) `roster_status_job` (issue #117):
`church_settings.roster_status_weeks` (0–52, 0 = off) + `person_email_prefs
.roster_status_emails` for the nightly upcoming-roster-status digest.
(0030) `scheduled_job_send_times` (issue #120):
`church_settings.nudge_hour`/`reminder_hour`/`roster_status_hour` (smallint 0–23,
defaults 9/9/20) — admin-set send hour per scheduled job; the `reminders`
function gates each job on its configured hour instead of hard-coded 9am/8pm.
(0031) `leaders_manage_service_types` (issue #125): widens the `service_types`
manage policy from admin-only to `is_admin_or_leader()` (the `service_type_teams`
join was already widened in 0008); UI adds a `RequireAdminOrLeader` route guard
and shows the service-types card to leaders. (0032) `audit_log` (issue #116):
append-only audit trail (admin-read RLS + explicit `grant select to
authenticated`; **no** write grant — rows written solely by security-definer
AFTER-row triggers on `people`/`team_members`/`team_leaders`/`team_viewers`, so
the log is unforgeable). Records when/who/what for person add·archive·reactivate·
delete·role-change and team member/leader/viewer add·remove. `actor_person_id`/
`target_person_id` are plain uuids (no FK) with snapshotted `*_label` so the log
survives renames/deletes and is insertable *during* a person delete. Actor =
`current_actor_person_id()`: browser writes via the JWT person; service-role Edge
Functions pass the caller in an `x-audit-actor` header trusted **only** for
`service_role` (anti-spoof). `serviceClient(actorPersonId?)` injects that header;
`account-access` (archive/reactivate) and `delete-person` pass `caller.id`.
Admin-only Settings → Audit log screen (after Email delivery) with date-range
(default 3 days)/event/person/changed-by filters, 200-row cap. Issue #126
(no schema) gates all scheduling email on a shared `isEmailableActive()` so
pending (not-yet-accepted) and inactive people are never emailed.
(0033) `arrangement_centric_songs` (issue #130): **song_arrangements becomes the
record a plan uses.** New `song_arrangement_songs` junction (arrangement ⇄ songs,
replaces `song_arrangements.song_id`) — a non-default arrangement linked to 2+
songs is a **medley** and appears under every linked song; new versioned
`song_arrangement_lyrics` (replaces `songs.lyrics`; version assigned by trigger,
max+1 per arrangement). `plan_items`/`plan_template_items`/`song_attachments`
re-point `song_id` → `arrangement_id`; `plan_items.lyrics_id` pins the version a
**published** plan uses (`pin_plan_lyrics(plan_id)` on publish, cleared on
unpublish; drafts follow latest; editing a pinned version warns and creates a new
one). `song_usage` rebuilt over the junction + new flat `song_plan_usage` view —
medley plays count for **every** linked song (CCLI). Triggers keep the old
invariants junction-side: Default auto-created with its link, exactly one Default
per song, Default links exactly one song, orphaned arrangements deleted when
their last link goes (song delete cascades this way; shared medleys survive).
Per-song arrangement-name uniqueness is now app-checked (DB constraint went with
`song_id`). UI: per-arrangement lyrics + attachments in the Arrangements card
tabs, a linked-songs control (non-default only) to build medleys (confirm +
append the linked song's latest Default lyrics into the editor), smart two-step
plan song picker (one click when only Default exists), order of service / print
/ lyrics sheet / emails show medley names and arrangement keys.
**Upgrade note (0033):** backfills existing data — every arrangement gets a
junction row to its old song and a v1 copy of the song's lyrics; attachments and
plan/template items move to the song's Default arrangement; items on published
plans are pinned to v1. Storage paths unchanged; no user action needed.
(0034) `worship_setlist` (issue #133) + (0035) `team_types` (issue #134): the
publish-time **worship set-list email**. Schema: `setlist_recipients` (each
row a person **or** a team; admin-write / leader-read RLS),
`church_settings.send_setlist_on_publish` (default **off**),
`song_arrangements.reference_url` (the recording an arrangement follows,
edited on the arrangement card) and `teams.team_type` (enum
general/worship/media, set on the team create/edit dialogs — 'media' reserved
for future comms). Settings → "Scheduled jobs" is renamed **Communications
setup** (`communications-setup-card.tsx`) and gains the set-list toggle +
recipient picker (per-publish email estimate; warns above 20). On publish —
and on demand from the plan's ⋯ menu ("Email set list…") — the
**`send-setlist`** Edge Function builds the email server-side and batch-sends
it. The body *is* the set list, a bordered grid mirroring the worship team's
long-standing Word template (issue #134): Service Information (date, service
type, **worship-type teams' rosters only** as "Name (Position) / …" rows,
theme = plan title), Practice Information (plan times + church address), Song
List (name with the item's flow note beneath / Listen link — **empty** when
the arrangement has no `reference_url`, no search fallback / key / info =
meter / BPM) and Notes (plan.notes verbatim). **No attachment** — a
"Download lyrics sheet (PDF)" button opens the plan with `?lyrics=download`,
which `PlanMediaCard` consumes to auto-generate the existing lyrics-sheet PDF
client-side. Attachment-free means the send-out is one Resend **Batch API**
call (cap 50 recipients), so the publish path's chaining after
plan-notification is belt-and-braces only. Function expands teams → members,
dedupes, requires leader/admin, logs each send to `email_log` (template
`setlist`), and deliberately skips per-person publish-email prefs — the
distribution list is an explicit admin choice. (The first cut, shipped
briefly as 0034 alone, attached a jsPDF set-list PDF and sent individual
rate-limited emails; reworked to the above after reviewing it against the
team's real template.)
New Edge Functions: `cancel-assignment`, `send-plan-notification`,
`request-password-reset`, `run-scheduled-job` (admin "send now" for the
scheduled email jobs); new shared `_shared/email-prefs.ts` (per-person opt-outs
+ managed-account routing) and `_shared/roster-status.ts` (the #117 digest
builder); `_shared/auth.ts` gains `teamScopeFor()` so
`send-requests`/`cancel-assignment` enforce the same per-team boundary as RLS.
The `reminders` function now runs three jobs off the one hourly cron (nudges,
reminders and the roster-status digest, each at its admin-configured hour —
issue #120) and accepts `{ force, only }` so an admin can trigger one on demand.
Regenerate `src/types/database.ts` from the local stack after pulling.
(0036) `projection_api` (issue #135): read-only **Projection API** for the
church's Mac projection software, served by the new **`projection-api`** Edge
Function (`verify_jwt = false`; contract doc `docs/PROJECTION-API.md`,
apiVersion 1). `GET …/plans` lists published plans **today−10…+60 days**
(church timezone); `GET …/plans/{id}/lyrics` returns setlist-ordered songs with
arrangement/key(override-aware)/BPM/meter, the **pinned `lyricsVersion`** +
raw lyrics + parsed `sections[]` (`_shared/lyric-sections.ts`, a Deno port of
the app parser — keep the header grammar in sync), and medley-aware
`sourceSongs[]` (author / CCLI / copyright). Auth = admin-issued keys
(`lscp_` + 64 hex, generated in-browser, **shown once**, sha-256 hash in new
`projection_api_keys`, per-device revocation) from the new Settings →
**Projection API** card; no Supabase key is ever shared. Every request logs to
`projection_api_requests` (60/min/key rate limit → 429 + CCLI usage audit;
both tables admin-only RLS). Schema also adds **`songs.copyright`** (multi-line
CCLI attribution, edited on the song page under CCLI number, served in
`sourceSongs`). Only published, in-window plans are servable — no bulk
historical export. No new env vars/cron.

(0037) `conditional_rules` (issue #113): **conditional relationship rules** —
"if the person in ⟨trigger position⟩ is ⟨male/female⟩, then ⟨target
position(s)⟩ need ⟨N⟩ people" (design doc `docs/DESIGN-conditional-rules.md`).
Schema: `people.sex` (nullable `person_sex` enum; joins the safe-columns
grant + appended to `people_directory`, unmasked — set on the person form),
`conditional_rules` (+ `conditional_rule_effects` child rows, service-type
scoped, `strength` reuses `pairing_strength`) and `plan_rule_mutes`
(per-plan off-switch). Evaluation is the pure resolver
`conditional-rules.ts::resolveRequirements` — **effective min precedence:
manual per-plan override (#110) > fired rules (max wins; hard beats soft on
ties) > team default** — consumed by the validator (`checkCoverage` emits
rule-attributed `CONDITIONAL_MIN_UNFILLED`, severity from rule strength;
`checkConditionalRules` warns `RULE_UNEVALUATED` when a trigger assignee's sex
is unrecorded) and by the engine (fills one slot at a time, re-resolving after
every pick; rule targets sort after their triggers via `rulePositionDepths`;
no-rules behaviour is byte-identical to before). **No ELSE** — the else-case
is a second rule; base min is the "nothing fired" default. Cycles are rejected
at authoring time (named loop message). UI: dropdown sentence builder + rule
list on Teams (admins/leaders), status chips on the plan's People panel
(active / waiting / not applicable / can't check / muted — click to mute per
plan), min-stepper shows rule provenance and a manual step overrides the rule
for that plan. NB: `ValidationPosition.minCount` / `EnginePosition.minCount`
are now the **base** team default; overrides travel separately in
`planMinOverrides` (the resolver coalesces). No new env vars/cron.

(0038) `conditional_rule_person_effects` (issue #113 extension): rules grow
**person-identity conditions** and **person / same-person effects** (design
doc §8). Conditions: `attribute(sex)` | `person(<id>)` | `any`; effects:
`count(≥N)` | `person(<id>)` | `same-person` — mixed freely in one rule
("if WL is Sam → Sam on Guitar, Sharon on Keys, ≥2 Female Vocals").
`any` + `same-person` = the **cross-team mirror** ("whoever leads worship also
runs Foldback" — rules were already position-scoped, so cross-team was free).
Fired person effects emit **personRequirements**: never write-time gates —
the validator flags `CONDITIONAL_PERSON_MISSING` (severity = rule strength,
message notes declined/unavailable), the engine fills the pool-of-one slot
(never substitutes; names the person in unfilled reasons), and the plan page
shows a one-click **"Add ⟨person⟩"** button. Fired requirements **sanction**
those (person, position) pairs: `checkMultiPosition` + the engine's
`in-service` rejection skip exactly them (a third position still errors;
swap the trigger and the sanction evaporates). Fairness counts **once per
service** (history deduped by plan). Request emails stay one-per-row.
Person FKs are `ON DELETE SET NULL` → a null ref makes the rule **broken**
(new status): stops firing, red plan chip, "needs attention" badge + reason
on the rules card (also warns for inactive / no-longer-set-up people).
DB: widened `trigger_attribute` CHECK + `trigger_person_id`;
`effect_kind`/`required_person_id`/nullable `min_count` on effects with
per-kind shape CHECKs and partial unique indexes. Additive only — v1 rows
stay valid. Builder gains the operator select + eligibility-filtered person
pickers. NB: `SaveConditionalRuleVars`/`toConditionalRule` now speak the
unions; `useAllConditionalRules` embeds person names via the two FK hints.
No new env vars/cron.

(0039) `brand_accent` (Phase 5): `church_settings.brand_hue` smallint 0–360,
default 278 — the per-instance accent colour, picked from a swatch grid in
Settings → Church and applied to `--brand-hue` at runtime. Additive and
default-identical, so no instance changes appearance on upgrade.

(0040) `lyrics_layers` **Multi-lingual lyric layers** (issue #139): a song's
lyrics become four parallel texts on the one versioned row —
`song_arrangement_lyrics.lyrics` plus new nullable `lyrics_native`,
`lyrics_meaning`, `lyrics_chords` and `native_language`. Additive with no
backfill, so nothing changes for an existing instance until someone uses it.

**`lyrics` keeps its meaning and its content: the primary singable text in Latin
script.** For a multi-lingual song that is the transliteration; for an English
song it is simply the lyrics. Making the Latin text the default — rather than
the original script — is what keeps every existing reader working untouched: the
lyrics sheet PDF, the setlist email and the projection API all still read
`lyrics` and still emit Latin, so none of them needs a font that can shape
Malayalam. It also keeps chords readable against the line they belong to, which
they are not over Indic conjuncts. (Chords were column-positioned at first,
which forced a monospace face; `v1.0.3` moved them to ChordPro brackets — see
its entry below.)

**The invariant: the base owns the line structure.** Line N of every layer
belongs to line N of `lyrics`; headers and blank lines live in the base and are
blank rows elsewhere. Shorter layers are padded on save (`normalizeForSave`).
This is what lets a section reorder carry a chorus's native text, meaning and
chords along with it — the three section splices moved out of `lyric-sections.ts`
into `lyric-layers.ts` and became **line-range** operations applied identically
to all four texts. `lyric-sections.ts` still owns parsing (base only) and is
unchanged below that.

Working in whole lines dropped the old blank-line separator fix-up too: joining
lines can never glue two sections together the way splicing a chunk that lacked
a trailing newline could. The one case that still needs a blank appended — the
final section landing mid-text — is decided once from the base and applied to
the same chunk in every layer, so all four gain the line together.

**Editor.** Three push-buttons (`Native` / `Meaning` / `Chord`) sit right-aligned
on the field's header row, so they read as "beside the label" closed and "above
the right pane" open — no layout shift either way. Radix `ToggleGroup
type="single"` gives the mutual exclusion, deselect-to-close and keyboard nav for
free; `radix-ui` was already a dependency, so only
`src/components/ui/toggle-group.tsx` was new. The 3D press reuses the existing
depth tokens — resting `shadow-raised`, pressed `shadow-well` + `translate-y-px`.
Split is vertical on desktop, **horizontal on a phone**.

Two mechanics worth remembering — (1) both panes must set `wrap="off"`
(`white-space: pre`): at 50% width each pane wraps at a different point, so a
wrapped line 12 occupies two rows on one side and one on the other and the
line-by-line correspondence is visually gone within a screenful. Verified in the
DOM: both panes `pre`, both `line-height: 24px`, identical top offset. (2) the
structure editor's hidden mirror copies computed styles to measure section
extents, so `white-space` had to join `MIRROR_STYLE_PROPS` or its offsets drift
the moment the split opens. Both panes also carry an explicit `leading-6` —
`text-sm`'s default leading clips Malayalam conjuncts.

Drift is the design's real risk (parallel blobs can separate in a way an inline
annotation could not), so it is made visible rather than prevented: line-number
gutters beside both panes, a "N lines against M" badge, and an "add the missing
blank lines" action. Enter is deliberately *not* intercepted — that would fight
paste and normal editing.

**Readers.** `LyricsReadView` (song page, plan Media card) stacks the layers
around each line with chords **above** it, per-reader toggles defaulting to off,
falling back to plain text when a song has no layers. The lyrics-sheet PDF takes
`meaning` and `chords` (it switched the lyrics to Courier to hold the chord
columns until `v1.0.3` bracketed them). Native script is deliberately **not**
offered in the PDF —
jsPDF's core fonts have no Indic glyphs and even an embedded Noto face does not
form conjuncts or reorder pre-base vowel signs. That gap is why transliteration
is the base layer and not an afterthought.

**Projection API stays `apiVersion: 1`** — purely additive. `lyrics` and
`sections[].lines` keep their exact meaning and content (proven: identical output
when no layers are passed), with a new optional `sections[].layers` whose arrays
are index-parallel to `lines`, plus a top-level `nativeLanguage`. Because
`toApiSections` drops blank lines, it now tracks each kept line's source index so
the layer arrays line up against `lines` rather than against the raw text. Chord
entries are `trimEnd`-ed only — their *leading* spaces are what position a chord
over its syllable. Documented in `docs/PROJECTION-API.md` §6.1.

**Verified locally (2026-08-27):** `db reset --local` with 0040 → demo data →
split editor drives in the browser. Typed Malayalam into the native pane, saved,
confirmed in Postgres (5 base lines / 5 native lines). Moved a section down via
the pill menu and confirmed every layer moved with it and the separator blank
landed at the same index in both. Mobile (375px) stacks with no page overflow.
Plan Media card shows the Native toggle only for the song that has one. 193 unit
tests pass, 23 of them new for `lyric-layers`.

Shipped in **`v1.0.3`** — an instance upgrading to it needs `db push`
(migration 0040) and `functions deploy projection-api` **before** the new bundle
goes live, or the song page queries columns its database does not have.

**Open question, deliberately unresolved:** whether meaning reads better
per-line or per-stanza. Line-parallel storage does both (leave the intervening
rows blank); it only decides what the editor leads with, and it is better
answered after a real Malayalam song has been typed in.

(no migration) **Own-password change + reveal toggle** (issue #138): a Password
card on your own profile — current, new, confirm — plus an eye button on every
password field in the app (sign-in, invitation acceptance, password reset,
first-run setup, and the new card) from the shared
`src/components/password-input.tsx`. Supabase's `updateUser` never asks for the
old password, so the card proves it first with `signInWithPassword`; a wrong
answer errors on the field and leaves the session intact, and the re-auth also
satisfies Supabase's optional "secure password change" setting. The card is
gated on `isSelf && p.auth_user_id`, so an admin cannot set someone else's
password from their profile — invitations and reset links stay the only route.
Client-only: no schema, no function, no env var. Shipped in **`v1.0.3`**.

(no migration) **Hover tooltips across Services, Matrix and Plan**: every button
on those three screens now carries a native `title`, matching the pattern the
files already used. Two mechanics worth remembering — (1) `Button` has
`disabled:pointer-events-none`, so a `title` on a *disabled* button never shows;
where the greyed-out reason is the point (paging bounds, nothing to send, no
service types, no songs) the reason lives on a wrapper
`<span className="inline-flex" title=…>` and the action copy stays on the
button, innermost-hovered wins. The Matrix "Bulk email" hint had been invisible
since it shipped for exactly this reason. (2) With `asChild`, Radix's Slot lets
the child win, so the `title` goes on the inner `<Link>` for
`<Button asChild><Link/></Button>` and on the `<Button>` inside a
`DropdownMenuTrigger asChild`. Also renamed the plan "…" menu's *Save as
template…* to **Templates…** (and the dialog heading to **Templates**) — that
dialog creates, overwrites *and* deletes. Shipped in **`v1.0.3`**.

(no migration) **Plan prev/now/next steps through every plan, not just the same
service type** (bug, reported 2026-08-26): the nav filtered `plansQuery.data` on
`service_type_id`, so opening the Sunday morning plan and pressing Next skipped
straight over that evening's service. It now sorts *all* plans with
`comparePlansByDateTime` (`service-utils.ts`) — date, then effective start time
(per-plan override, else the service type default), then service type name as a
stable tiebreak; an unset start time sorts after the timed ones that day.
The list you came from can still narrow it: the Services list and the Matrix
append their service-type filter to each plan link as `?type=<id>`, the plan
screen scopes the walk to it, and Prev/Now/Next keep it in the URL (and the
`from` state) as you step — so the scoping survives a refresh or a shared link.
A `?type=` that doesn't match the plan you're on is ignored, so a stale or
hand-edited URL can't strand the buttons; "All service types" means no
parameter and a walk across every type. The Services list's own filter now
*lives* in that URL too (`/services?type=<id>`, set with `replace` so it doesn't
pile up history) instead of component state, so opening a plan and coming back —
Back button or browser back — returns to the list you were looking at rather
than resetting to "All"; a type that no longer exists falls back to showing
everything. **The Matrix's type filter is still component state** and resets the
same way; extend it the same way if that becomes annoying. Note the sort must copy the array first
— `plansQuery.data` is the React Query cache. Five unit tests in
`service-utils.test.ts`. Shipped in **`v1.0.3`**.

(no migration) **Lyric layers: two carry-over fixes.** Creating an arrangement
seeded only the base text from the song's Default, leaving native, meaning and
chords blank — `fetchDefaultLyrics` now returns the whole layered row and the
insert copies every column. Separately, saving pinned lyrics **as a new version**
wrote only the four texts, so `native_language` silently reset to null on the
first re-save; the new row now inherits it from the version it supersedes. That
one was invisible in the app and only showed up through the projection API,
which reads `nativeLanguage` off the latest version. Both found in the same
week the layers shipped, which is the argument for using a feature before
trusting it. Shipped in **`v1.0.3`**.

(no migration) **Proportional lyrics and ChordPro chords.** Every lyric surface
— base, native, meaning, chords, in both editor panes and the read view — is now
the proportional body face. Monospace only ever existed to hold a chord over its
syllable by counting spaces, which Indic conjuncts defeat anyway; chords are
marked with ChordPro brackets instead, which carries the placement in any font.
`splitChordLine` (in `lyric-layers.ts`) splits a chord line into its bracketed
chords and the text around them; read views set the chord name bold in the
accent colour and keep the brackets, dimmed, because weight and colour alone run
"[G]Amazing" together as one word. Both conventions work — a bare chord row
(`[G] [C]`) or a full ChordPro line (`[G]Amazing [C]grace`). The lyrics-sheet PDF
follows: no Courier switch, and the chord line is laid out piece by piece so
bracketed chords print bold against the lighter syllables (jsPDF draws one style
per call, so mixed weights need manual measurement). `docs/PROJECTION-API.md`
documents the convention for the Mac app, including the older space-aligned
chords it may still receive.

**Upgrade note:** chord lines typed before this keep their spaces and lose their
alignment — they read as plain text with no bracket to highlight, and want
re-typing with brackets. No data is lost and nothing else changes. Shipped in
**`v1.0.3`**.

(no migration) **The base text must be Latin.** Typing Malayalam straight into
the lyrics pane quietly cost a song both its transliteration and the point of the
layers, so `findNonLatinLyrics` names the first straying line and its characters
in red under the editor, points at the Native button, and the Save button is
disabled until it is fixed (the reason on a wrapper span — a disabled button
never shows its own `title`). Letters and marks outside Latin are caught;
Common and Inherited count as Latin, so digits, punctuation and a combining
accent ("é" as e + U+0301) all pass. It applies to existing songs too: one whose
base already holds native script shows the error and cannot be re-saved until
the text moves to the Native layer. Shipped in **`v1.0.3`**.

(no migration) **Import pasted multi-lingual lyrics** (`lyric-import.ts`,
`lyrics-import-dialog.tsx`): an Import button beside the layer toggle opens a
paste dialog that parses the format the teams already keep their songs in — a
section header, the native script, then `Transliteration` and `Meaning` blocks —
and routes each block to its layer. A section header is repeated at the top of
every layer that has text, so the four texts stay line-parallel and each pane
reads as labelled verses (read views print it once); a song with neither keyword
imports as lyrics alone, which is every English song.
The source format lets a section's three texts differ in length while the
editor's layers are line-parallel, so each section is aligned at its first line
and padded to its tallest text: the next verse starts after all three finish
rather than drifting. Importing **appends** to the editor buffer with a blank row
between, never overwriting, and pads existing layers across the join so native
text imported into a song that had none lands beside its own lines. Nothing is
saved until the user reviews it. A leading title line imports as a lyric line by
design — dropping it would risk eating a real first line of an English song.
11 unit tests. Shipped in **`v1.0.3`**.

(no migration) **Optional AI help around a song** (`generate-meaning`,
`lyrics-assist`). Four things a person would otherwise type by hand: the English
**meaning** of a line drafted from its native script; a **polished
transliteration**, where the model reads both the original script and the
offline romaniser's letter-accurate draft and returns what a singer would
actually write; **suggested tags** read from the lyrics, spelled the way the
church already spells its tags and only ever added to the field; and
**section labels**, which is the one job the offline numberer cannot do —
telling a chorus from a verse needs a reader, and repetition is the signal.

Every one is optional per instance and gated on the same `GEMINI_API_KEY`: with
no key the functions answer `{configured:false}` to a probe that costs no model
call, and none of the buttons render, so a church that doesn't want an AI bill
sees the editor it has always had. The key lives only in the Edge Functions —
that is the whole reason these are functions and not a fetch from the browser —
and both mirror the `is_admin_or_leader()` policy on the lyrics they touch.

Nothing is written to the database: every answer lands in the editor buffer and
is stored when a person presses **Save changes**. The two that *replace* text
rather than fill a blank are held to a higher bar — the meaning draft only ever
fills an empty pane, and the transliteration polish asks twice, the second time
in a dialog that says exactly what is about to change. The server-side alignment
step is what makes them safe to run over a song at all: whatever the model
returns is forced back to one entry per line before it leaves the function, with
the line that went in as the fallback, so a model that miscounts cannot shift a
song's layers out of step or empty a verse. Section labels are validated against
the app's own header grammar and dropped if unrecognised, since they are written
into someone's lyrics as header lines. Where a labeller adds headers they go
into every layer at once (`insertSectionHeaders`), which is the only way to add
a row without pushing every layer beneath it out of step.

`_shared/gemini.ts` holds the one call site: the Interactions API
(`/v1beta/interactions`, `x-goog-api-key`), `thinking_level: 'minimal'`,
structured array-of-strings output. 24 Deno tests over the pure helpers.
**Action needed on upgrade:** `npx supabase functions deploy` before the new
bundle goes live, so `lyrics-assist` exists when the app probes for it. An
instance that skips it simply doesn't see the new buttons — the probe fails
closed.

**Write a transliteration from scratch** (2026-09-23, `37724e0`, no migration).
The polish link used to be withheld when the lyrics pane was blank — exactly the
case (Korean, Arabic, Chinese: scripts the offline romaniser doesn't cover) that
needed it most. It now shows on the Native layer whenever there is a script to
read, and reads **"Write the transliteration for me"** when the lyrics pane is
empty; clearing the pane is how to ask for a fresh one when a draft is too far
gone to correct. The confirm dialog is skipped when there is nothing to
overwrite. In `lyrics-assist`, an all-blank draft switches the prompt to "return
a romanisation" (no per-line draft, no "return it unchanged" rule), and
`alignTransliteration` now answers as tall as the taller of native and draft
(it used to be `draft.map`, which would have cut a whole song down to the one
blank row of a cleared pane); a header row with nothing beside it takes the
native layer's own label, so sections survive. Same-height drafts produce
byte-identical output to before. 3 new Deno tests. `lyrics-assist` deployed to
production before the push.
- [x] **Base-cleared save guard** (2026-09-29): saving is now blocked when the
  lyrics pane is empty but another layer (native / meaning / chords) still has
  text — the native text is kept (`padLayers` never truncates a longer layer)
  but read views are driven by the base, so saving then would leave the song
  showing nothing. `baseMissing` in `song-page.tsx` disables the save button
  with a reason (mirroring the `scriptBlocked` / `chordsNeedKey` guards) and
  `onSaveClick` early-returns. Clearing **every** layer to remove the lyrics is
  still allowed; the guard only fires when text would be orphaned.

(no migration) **Permissions and Email preferences checkboxes no longer lock**
(2026-10-02): ticking a box on the person page disabled it until the save and
refetch finished — a not-allowed cursor and a visible stall. Both now update at
once and save in the background. Unlocking them made concurrent saves possible,
which needed three more fixes, each proven with forced out-of-order network
delays in a browser test: `useTogglePermission` is optimistic and refetches only
when the **last** in-flight toggle settles (`isMutating`), else the first save's
refetch un-ticks the second box; the email-prefs form is keyed by person, not
`updated_at` (which remounted it after every save, resetting a box mid-flight);
and each email-pref toggle upserts **only its own column** — the whole row was
sent before, so an older save arriving last silently reverted the other box in
the database while the screen showed it changed. A failed save reverts only its
own box.

(no migration) **AI "suggest the next song"** (2026-10-02): a small Sparkles
button on a plan's "Add a song" box (`song-picker-dialog.tsx`) asks the new
**`suggest-song`** Edge Function for the next song to add — one that sits well
against the keys already on the plan **even without a matching-key arrangement**
(it says so in a key note, e.g. "works in C, transpose from its D arrangement"),
fits how the church has grouped songs before (`song_plan_usage` history), and
keeps the language mix sensible (tags may name a language). Accept adds it via
the ordinary add path (arrangement step if >1); **Reject** remembers it
(localStorage per plan, `use-song-suggest.ts`) so the next press skips it, until
a different plan. Optional per instance exactly like the lyrics helpers
(`GEMINI_API_KEY`; `{probe:true}`→`{configured}`; button hidden when off), but
gated on **`edit_order_of_service`**. Being a reasoning task it uses its own
model — **`GEMINI_SUGGEST_MODEL` (default `gemini-3.5-flash`), thinking level
`medium`** — independent of the lyrics jobs' `GEMINI_MODEL`; `_shared/gemini.ts`
gained `askForObject` + a configurable `askModel` for it. The handler assembles
plan/library/history server-side (capped 300 candidates / 40 history plans;
reads paged past PostgREST's silent 1000-row cap, and a failed read answers a
JSON 500 rather than an empty library posing as "no more songs") and
`parseSuggestion` rejects a hallucinated or excluded pick (422), so it can only
ever return a real, non-rejected, not-already-on-plan song. `summarizeUsage`
leaves the plan being built out of its own history and counts "last used" only
before that service (a song booked for next month is not one just sung); the
prompt asks the model to avoid recent repeats. Pressing ✨ while a suggestion is
showing asks for a different one without rejecting it for good. Verified in a
browser against the local stack with a real key: suggest, reject, show-another,
rejects surviving a reload, a fresh slate on another plan (checked on the wire),
accept adding to the plan, phone layout, the button hidden with no key, and the
API's exhausted / 401 / 403 / 400 / 404 answers. **No migration**;
`functions deploy suggest-song` before the bundle. Deno tests in
`_shared/song-suggest.test.ts`.

(0049) `notice_board` **Notice board** (2026-10-04): a **Notice Board** card
on Home lists PDFs everyone signed in can open — the user manual, a message of
the day — and Settings → **Manage notice board** (admins and coordinators) adds
one (a one-line description + a PDF) or removes one after a confirm. Hidden on
Home while empty. Schema: `notices` (message 1–200 chars, `storage_path`,
`file_name`, `created_by`), RLS read = any signed-in person, insert/delete =
`is_admin_or_coordinator()`, no update (replace = delete + add); private bucket
`notices` with **`allowed_mime_types = {application/pdf}` and a 20 MB limit**, so
the server refuses anything else whatever the form does. PDF only (the user's
call left to Claude): every phone and desktop browser opens a PDF in its own
viewer, where a .docx would download and need another app. The list signs every
link up front (`createSignedUrls`, 1 h, refetched at 45 min) and renders real
`<a target=_blank>` rows — signing on tap would open the tab after an await,
which phone browsers block. Delete checks a row actually went (RLS turns a
refused delete into "0 rows", not an error). Verified locally: a 14-check API
probe (coordinator add/delete, member read + sign but no upload/insert/delete,
anon nothing, bucket refusing text/plain and text/html, blank message refused)
and an 18-check browser run (desktop coordinator flow incl. cancel-then-confirm
delete, phone member view with no sideways scroll, the link serving the PDF
inline). **Upgrade note:** `db push` (0049) before the bundle; no new secret.
The storage policies are created, never dropped — the migration role cannot drop
policies on `storage.objects` on a hosted project.

(0050) `explicit_data_api_grants` **Explicit Data API grants** (2026-10-13):
Supabase stops granting Data API access to new `public` tables automatically on
2026-10-30 — for new projects, `db reset`, and tables a migration adds to an
existing project. No migration here had ever granted anything, so a church
setting up a new instance after that date would have hit `42501 permission
denied` on every table. 0050 grants select/insert/update/delete to anon,
authenticated and service_role on every `public` table and view (`people` keeps
its column-level SELECT; only insert/update/delete there, as before), plus
sequence usage. A no-op on existing projects — production already held these
(checked read-only: all 45 tables/views, `people` without table-level SELECT).
Verified on the local stack inside a rolled-back transaction: strip every API
grant → `authenticated` refused on `teams` → apply 0050 → all 139 table, column
and sequence grant rows identical to before. New CLAUDE.md convention: every
new table/view is granted in its own migration. `seed.sql`'s local repair stays.
**Upgrade note:** `db push` (0050); no app or function change.

(0051) `arrangement_reference_urls` **Several reference recordings, with a ▶
play button** (2026-10-16): an arrangement now holds a list of recordings
(`song_arrangements.reference_urls text[]`, ≤ 10, every one http(s) — a
`check` through the immutable helper `all_http_urls()`, since a check can't
hold a subquery), backfilled from the old single `reference_url`. The song page
shows one box per link, each with a small solid ▶ (opens the link in a new tab,
tooltip "Play in a new tab"; greyed with the reason as its hint until the box
holds a full link), an ✕ to remove it (the last box empties rather than going),
and **Add another recording**; members see the list read-only, each with its ▶.
The plan's Lyrics Sheet shows **Listen**, **Listen 2**… chips, and the set-list
email one "Listen ›" per link, first one first — both pass only http(s) hrefs.
`reference_url` is kept, unread and unwritten (column comment), so an older
bundle or `send-setlist` running mid-upgrade keeps working — **drop it in a
later release**. Verified: constraint refuses `javascript:` and an 11th link;
migration re-runs as a no-op; a 19-check browser run (greyed/enabled ▶ and its
hints, the popup opening the link, add/save/reload/remove-to-empty, member
read-only view, phone layout without sideways scroll); Lyrics Sheet chips; the
email template rendering 0 / 1 / 2 / unsafe links. **Upgrade note:** `db push`
(0051), then `functions deploy send-setlist`, before the bundle.

(no migration) **Metronome on the song page** (2026-10-16): a ▶ beside an
arrangement's Meter (edit form and the read-only view) plays a click at its BPM
— accent on beat 1 from the meter, a plain click with no meter; compound meters
(6/8, 9/8, 12/8) count the dotted-crotchet pulse with two soft clicks after it.
It turns into ⏸ while playing, greyed out with a hint until there is a whole BPM
(20–400). Pure Web Audio, no files or library: `src/lib/metronome.ts` schedules
short oscillator blips 100 ms ahead on the audio clock (a 25 ms timer only tops
up the queue), one metronome page-wide, all clicks through one gain node so
stopping is instant. It follows the boxes live (unsaved edits too) and stops when
the button goes away — leaving the page, another arrangement's tab (Radix unmounts
it), clearing the BPM — or when the browser tab is hidden (background timers are
throttled, so it would stutter). Verified with a 23-check browser run that
records every scheduled click: 3/4 at 72 (ABB, 0.833 s), a live edit to 120
(0.5 s), no meter (plain), 6/8 (ASSBSS, 0.167 s), stops on pause / clearing BPM /
tab switch / navigation / hidden tab, hints, member view, phone layout. Unit
tests in `src/lib/metronome.test.ts`.

(no migration) **Hear the key: cadence and pad** (2026-10-16): beside an
arrangement's Key (edit form and read-only view) ▶ plays a I–IV–V–I cadence on a
soft synthesised keyboard (~3.5 s, one tap; ⏸ while it sounds, tap to stop) —
minor keys take i and iv with the major V — and a waveform button toggles a
continuous worship pad on the key's full chord (root and fifth low, then root,
3rd and fifth an octave up; detuned saws through a slowly drifting low-pass,
1.5 s fade in, 0.8 s fade out). Chosen with the user from a five-way audition
(tuning note, strum, cadence, root-fifth pad, full-chord pad): first the
root-fifth pad, then switched to the full chord. Key text is read by `songKeyTone()` (beside
`parseSongKey`, so the same keys work as for chords, plus the mode); slash or
extended keys (`G/B`, `F#m7`) grey the buttons out with a hint. The pad retunes
as the key box changes (G to Gm included); the cadence stops.
One AudioContext page-wide (`src/lib/audio.ts`), shared with the metronome, which
plays over the pad. Same stop rules as the metronome. Verified with a 21-check
browser run recording every oscillator: the cadence's 16 notes in G, auto-end,
tap-to-stop, pad chords in G, A and Am, metronome + pad together,
clearing / unreadable key hints, tab switch, navigation, hidden tab, member view,
phone layout. Unit tests: `src/lib/key-sound.test.ts`, `songKeyTone` cases.

(no migration) **Add song opens the song dialog** (2026-10-16): picking a song in
the plan's Add song search (from the list, the ✨ suggestion or "Create … and add
it") no longer adds it outright, nor asks for the arrangement in a second step.
The search closes and the plan item dialog opens in a new `add-song` mode — the
same fields as **Edit song** (title, length, key and BPM for this plan, notes),
plus an **Arrangement** dropdown when the song has more than one (medleys show
as "Song A / Song B (medley)"), and the button reads **Add**. The title follows
the chosen arrangement ("Song (Acoustic)") until someone types their own; the
key and BPM hints follow it too. Cancel adds nothing (a song created from the
search stays in the library). Editing an existing item is unchanged — Save, no
dropdown (switching an item's arrangement would orphan pinned lyrics).
`SongPickerDialog` no longer writes plan items: it hands the pick to `onPick`.
Verified with a 21-check browser run: one-arrangement song with key/BPM/notes
saved, two-arrangement dropdown, title/key/BPM following the choice, a typed
title surviving a switch, cancel, create-and-add, Edit still Save, phone fit.

- [ ] **Open question, to decide later (user, 2026-10-16):** should **Edit
  song** also let you change an item's arrangement once it is on the plan?
  Left out for now. Facts for the decision: drafts pin no lyrics, so a switch
  there is harmless; publishing pins each song item to its arrangement's latest
  lyrics (`pin_plan_lyrics` → `plan_items.lyrics_id`, nothing checks it belongs
  to the item's arrangement), so on a published plan a bare switch would show
  the old arrangement's words under the new title and key. If yes: the same
  dropdown as Add, re-pin `lyrics_id` to the new arrangement's latest version
  in the same save on a published plan, the title follows unless renamed, and
  key/BPM overrides and notes stay.

(no migration) **Edit song shows the arrangement** (2026-10-24): Edit song now
shows the item's arrangement in a read-only box at the top (greyed like Meter),
so you can see which one the plan uses without leaving the dialog. It still
can't be changed (the open question above stands); a line under it says to
remove the song and add it again. The Add song dropdown and the
new box share one label that always leads with the arrangement's name: medleys
used to show only their songs, "Song A / Song B · G (medley)", and now read
"Easter (medley: Song A / Song B) · G"; others stay "Acoustic · D".

(no migration) **The Lyrics Sheet sings the plan's sequence** (2026-10-24): with
Long Lyrics off, the sheet now also leaves out any section the song's sequence
on this plan doesn't sing, so taking the bridge out on Edit song takes it off
the sheet. This applies to both the screen and the printed PDF
(`onlySequencedSections`, matched by `sectionKeyOf`: "Chorus ×2" keeps the
Chorus, "Verse" keeps Verse 1). Long Lyrics still prints the song as written.
Lines before the first heading always stay. A sequence that names none of the
song's headings keeps every section, whether it is empty or out of date (on a
draft, headings renamed since the plan saved its sequence). The screen and the
PDF share one `shortSheetLines`. The sheet's box is also taller: up to 80% of the
screen (`max(28rem, 80svh)`) rather than a fixed 28rem. Verified in a browser on
desktop and phone, with a plan sequence dropping Verse 2: Verse 2 gone from the
short sheet and its PDF, still there with Long Lyrics, other songs untouched.
This and the entry above deployed 2026-10-24 (`3b63252`…`9092673`, the last
after its `/code-review` fixes).

(0052) `plan_item_song_titles` **Song name as the title, arrangement under
it** (2026-10-16): a song on a plan no longer has its arrangement baked into
the title. `arrangementDisplayTitle()` ("Song (Acoustic)") is split into
`arrangementSongTitle()` (the song, or "Song A / Song B" for a medley) and
`arrangementLabel()` (a non-default arrangement's name, else null). The order
of service shows the title with the label on a line of its own under it —
"(Acoustic)", small (text-xs) and in the muted colour, indented past the ♪
icon so it starts where the song name starts, above any description (first
tried inline after the title; the user asked for it underneath); the Add
song dialog fills in the song name alone; the Lyrics Sheet (on
screen and in its PDF) shows the song name only. 0052 rewrites stored titles
that are exactly the old built text (song name + " (" + arrangement name + ")",
non-default arrangements only) to the song name, so they don't read
"Song (Acoustic) (Acoustic)"; anything typed is left alone. Production had one
such item of 34 (checked read-only). Verified: the migration on an old-pattern,
a typed and a Default-arrangement title inside a rolled-back transaction, plus a
second run as a no-op; a browser run on today's plan (title alone, label
on the line below and starting at the song name's x, smaller and muted, Default unlabelled, no repeated line,
Lyrics Sheet names, phone label visible, no sideways scroll); unit tests for both helpers and the
Lyrics Sheet title. **Upgrade note:** `db push` (0052) before the bundle.

(0053) `plan_item_reference_url` **A plan picks which recording it follows**
(2026-10-16): the Add song and Edit song dialogs on a plan get a **Reference
recording** dropdown ("1 · youtube.com/watch?v=…", from `recordingLabel()`) with
the ▶ beside it, whenever the item's arrangement has any recordings; switching
arrangement in Add starts again from the new one's first. The pick is stored in
`plan_items.reference_url` (and `plan_template_items.reference_url`, carried by
reorder, save-as-template, template update and copy-a-plan like `bpm_override`).
`chosenReferenceUrl()` resolves it — the pick while the arrangement still lists
it, else the arrangement's first, so pre-0053 items and a pick since removed
from the song still link somewhere. The Lyrics Sheet goes back to a **single
Listen** bubble pointing at it (0051's "Listen 2, 3…" chips are gone), and the
set-list email to one "Listen ›" per song, the same pick (the function mirrors
the rule in `_shared/email-templates/setlist.ts`, with Deno tests).
`PlayRecordingButton` moved to its own file so the dialog shares it. Verified
with a 13-check browser run on today's plan: one Listen before and after a pick,
Edit dropdown + ▶ + save, Add on Default (no field) then Key G (field, first
picked) + save, the fallback after the pick was removed from the song.
**Upgrade note:** `db push` (0053), then `functions deploy send-setlist`, before
the bundle.

(no migration) **Sound buttons in the plan's Edit song dialog** (2026-10-16):
beside **BPM** (Edit only — Add song has none) three of the song page's buttons:
the pad (▶ icon), the cadence (lucide `Piano`) and the metronome (lucide
`Metronome`), in that order. They play this plan's values as typed — the key
and BPM overrides, else the arrangement's — and the arrangement's meter; editing
either box retunes the pad / retimes the click live. Editing, the BPM row spans
both columns so the box keeps Length's width and the buttons sit under Key.
`KeySoundButtons` was split into `CadenceButton` and `PadButton` (each with its
own hint when blocked) and both they and `MetronomeButton` take an optional idle
`icon` (▶ is drawn filled, outline icons stay outlines); the song page keeps
its own icons. Closing the dialog unmounts them, which stops every sound.
Verified with a 14-check browser run (icons and order, tooltips from the plan's
key A and the arrangement's 90 BPM in 3/4, A major pad, metronome over it at
0.667 s, typed Bb / 120 retuning to Bb and 0.5 s, the piano cadence in Bb, all
silent after Cancel, none in Add song, phone fit), and the song page's 21-check
key-sound and 23-check metronome runs again, unchanged.

(no migration) **One sound trio, same icons everywhere** (2026-10-16): the pad
icon chosen from an eight-way comparison is **AudioWaveform** (over ▶, Waves,
AudioLines, Infinity, Cloud, Layers, Wind). The song page now groups all three
after **Meter** like the plan's dialog — nothing beside Key any more — in the
edit form and the read-only view, as one shared `SongSoundButtons` (pad
`AudioWaveform` · key riff `Piano` · metronome `Metronome`), so the two places
can't drift apart. The per-call `icon` props (and `KeySoundButtons`) went with
it. The song page's Reference recordings hint now says plans use the first
unless they pick another (0053). Verified: a 14-check song-page run (order and
icons after Meter on desktop and phone, nothing beside Key, buttons on the Meter
line, the box still ≥ 180 px, tooltips, member view), the plan dialog's 14
checks with the waveform, and the song page's key-sound (21) and metronome (23)
runs again.

(no migration) **Key, BPM and Meter boxes the same width** (2026-10-16): the
trio no longer shares Meter's column. The song page's row is a
`sm:grid-cols-[1fr_1fr_1fr_auto]` grid — three equal boxes, then the buttons in
a column of their own, kept level with the boxes by an invisible label-height
spacer (hidden on phones). On a phone each box is full width and the trio sits
on its own line under Meter. Verified: Key / BPM / Meter 261 px each on desktop
and 326 px on a phone, the buttons level with the boxes (desktop) or just under
Meter (phone), no sideways scroll, and the key-sound (21) and metronome (23)
runs again.

(no migration) **Pad and Click bubbles on the Lyrics Sheet** (2026-10-16):
beside each song's **Listen** on a plan's Lyrics Sheet, a **Pad** bubble
(`AudioWaveform`) and a **Click** bubble (`Metronome`), styled like Listen and
filled while playing (⏸). They play the sheet entry's values — this plan's key
and BPM overrides, else the arrangement's, and its meter — and each hides itself
when the song has no readable key / no tempo in 20–400. One song at a time on
the sheet: a song's own Pad and Click play together (the user's call, after a
first cut that stopped one for the other), but a bubble on a different song
from the last first calls `stopAllSounds()` (`src/lib/sounds.ts`: cadence, pad,
metronome), so the previous song falls silent. The sheet remembers the last
sounding entry by plan item id. The song page and Edit song are unaffected.
Leaving the page unmounts them (silent); a hidden tab stops the engines as
before. Not on the printed PDF. Verified with a 19-check browser run: order Listen · Pad · Click, icons, tooltips from G / A / 72 in 3/4,
styling, G and A pads, another song's Pad or Click stopping the first's, the same
song's Pad and Click together (G chord at 0.833 s), another song then stopping
both and clicking at 90, tap-to-stop, silence after navigating, phone wrap, and
the key-sound (21) and Edit song (14) runs again — pad + click still together
there.

(0054) `person_sound_prefs` **Each person's pad sound** (2026-10-17): the pad
is now a configurable synth (`src/lib/pad-settings.ts` + `key-sound.ts`) —
waveform, voices and detune, a low-pass with cutoff / resonance / slow drift,
a synthesised reverb (stereo noise impulse into a convolver, room size and
mix), stereo spread, an octave-up sine "sparkle", fade in / out, octave, level
and seven voicings — tuned by ear with the user on a stand-alone audition page.
Their tuning, **Dark Warm** (sawtooth ×3 ±10 c, 550 Hz Q 1.2, drift 250 Hz @
0.04 Hz, 3 s / 2.5 s, reverb 0.75 in a 3.5 s room, width 0.6, add9-with-3rd),
is the **default for everyone**; the first pad is kept as **Plain Vanilla**;
six more presets (Warm & Soft, Ambient Worship, Organ, Strings, Glass Shimmer,
Deep Drone). The pad has its own output (compressor, no headroom cut) so it is
exactly as loud as on the audition page. Per person, across devices:
`person_sound_prefs(person_id pk, pad jsonb object)`, RLS own-row-only for all
four verbs (admins included — nobody needs someone else's pad), explicit
grants per 0050; the app parses the JSON with Zod and plays Dark Warm for no
row or anything unreadable, so a future setting needs no migration.
**Settings → Pad sound** card for everyone (name, ▶ in G, *Choose pad sound*)
opens `/settings/pad-sound`: a sticky preview bar (Preview / key / mode, status,
Save), the preset grid, and Fine-tune selects + sliders — filter, drift, reverb
and level follow the playing preview via `updatePad`, the rest restart it on
release; unsaved-changes guard; Reset to Dark Warm. Every Pad (song page, Edit
song, Lyrics Sheet bubble) plays the saved sound (`usePadSettings`). The shared
`Slider` gained a `thumbLabel` so its handle has an accessible name (Radix needs
it on the thumb). Verified: a 10-check RLS probe with member / coordinator /
anon JWTs (own row CRUD; no read, write, update or delete of another's; non-object
refused; anon nothing), a 20-check browser run as a member (card default and
preview = Dark Warm's 15 saws in add9-with-3rd; preset → Plain Vanilla's 10;
brightness live without restart; voices restarting; preview key D; the leave
guard; Save → DB; the song page and the Lyrics Sheet bubble playing the saved
pad; reload; reset; phone fit), and unit tests for presets, parsing and voicings.
**Upgrade note:** `db push` (0054) before the bundle; no function change.

(0055) `notice_links` **Links on the notice board** (2026-10-17): a notice can
now point at a web page — the church wiki, a YouTube video — instead of a PDF.
`notices.link_url` (http(s) only, ≤ 2000 chars); `storage_path` / `file_name`
become nullable, and `notices_pdf_or_link` holds exactly one of the two (a PDF
has both its path and name, a link neither). Policies unchanged — everyone
signed in reads, admins and coordinators add and remove — and the table's
grants cover the column. The hook signs only PDF rows and passes a link's own
address (re-checked as http(s) before it reaches an href); removing a link
skips the storage call. Settings → Manage notice board gets a **PDF / Link**
toggle: Link mode takes a description and a web address (Zod: "Enter a full
address starting with http:// or https://") and **Add link**; the list shows
the site's host under a link notice. Home shows a chain icon for links and the
page icon for PDFs, both opening in a new tab (`noopener noreferrer`). Verified:
the constraint inside a rolled-back transaction (link-only ok; both, neither,
`javascript:`, a stray file name, a PDF without its name all refused) and a
21-check browser run — a bare address refused, a link added and listed with its
host and icon, a PDF still uploading, a member seeing both on Home (the link's
href / target / rel / tooltip, the PDF still a signed URL), a member's API
insert refused (403), the confirm wording for each kind, both removed, phone
fit. (The one red check was the test assuming an empty bucket: an orphan PDF
from the 2026-10-04 local testing is still there; this run's upload was removed.)
**Upgrade note:** `db push` (0055) before the bundle; no function change.

(0056) `person_click_level` **Each person's click volume** (2026-10-17): the
metronome played at one fixed loudness straight to the speakers and could drown
the pad. `person_sound_prefs.click_level real not null default 0.6` (0–1 of the
old loudness, checked) — its own number, not a share of the pad's level, since
the click often plays alone; `pad` gets a default of `{}` (read as the default
pad) so the click can be saved before any pad is. Grants and RLS from 0054
cover it. The engine gains an output gain (`startMetronome(…, level)`,
`setMetronomeLevel` glides it live); `useMetronome` takes the level; the song
page / Edit song button and the Lyrics Sheet's Click bubble play the saved one
(`useClickLevel`). The pad and click now share one query (`['sound-prefs', id]`)
and each save upserts only its own column. The Settings card becomes **Sounds**:
the pad line as before, a **Click volume** slider (5–100 %, saved on release,
followed live while playing) and **Play both** — the pad in G under a 76 BPM
4/4 click — for balancing by ear. Verified: an 18-check browser run as a member
(card defaults; Play both starting pad and click at 0.6; the slider moving the
playing click to 0.5 live and saving 0.5 with `pad` left `{}`; Stop; reload;
the song page's metronome at 0.5; saving a pad keeping the click; above 1
refused, 400; another person's row refused, 403; phone fit).
**Upgrade note:** `db push` (0056) before the bundle; no function change.

(no migration) **Import finds the chorus** (2026-10-17): an unlabelled paste
was numbered paragraph by paragraph, so a song written out in full (10,000
Reasons: chorus, verse, chorus, verse, chorus) arrived as Verse 1–5.
`withVerseHeadings` now compares each section's words — lower-cased, chords and
punctuation dropped, keyword blocks included — and names the paragraph that
repeats most **Chorus** at every occurrence (full words kept each time); a tie
names none, and any other repeat keeps its first verse number. Verses are still
numbered on from the lyrics the import joins. The dialog's checkbox says so.
Verified: five new unit tests (C V C V C; case / punctuation / chords; a
repeated bridge; a tie and no repeats; carrying on from Verse 3), and the real
song re-imported in the browser → Chorus, Verse 6, Chorus, Verse 7, Chorus
after its existing five verses (not saved).

(no migration) **One heading, one set of words** (2026-10-17): a song written
out in full repeats a section under the same heading ("No One Like The Lord":
VERSE ×3), and editing one repeat left two different verses called VERSE. Pure
helpers in `lyric-sections.ts`: `lyricWords` (the import's comparison, now
shared — chords, case and punctuation dropped), `sharedHeadingConflicts` (a
heading — kind + designator, "Verse" ≡ "Verse 1" — over more than one set of
words; an empty section is a cue and never counts), `renumberHeadingLine`
(keeps the typed style: VERSE → VERSE 2, [Verse 1] → [Verse 3], Chorus x2 →
Chorus 2 x2; a count is never read as a number) and `followSectionEdit`, which
sees an edit change the words of exactly one section that was a word-for-word
repeat and returns its rename to the next free number of its kind, or the
rename back once it is a repeat again; any edit that adds, removes or retitles
a heading resets it. The editor's base pane applies the rename through
`renameSectionHeading` (base + every layer repeating the heading on that row)
and moves the caret by the length change. Save shows "Save with a heading used
twice?" (Go back / Save anyway) and an amber note under the lyrics while a
conflict stands. Verified: 14 unit tests, and a 13-check browser run on the dev
song — typing into the second VERSE → VERSE 2 with the caret in place and the
chord pane following; deleting it → VERSE; CHORUS2 retitled CHORUS → note,
dialog suggesting CHORUS 2, Go back saving nothing.

(0057) `lyrics_sequence` **The sequence, and Long Lyrics** (2026-10-17): the
flow strip above the lyrics editor is the song's **sequence** — the order it is
sung in — and is now saved: `song_arrangement_lyrics.sequence text[]` (≤ 200,
nullable), on the lyrics version rather than the arrangement, because a
published plan pins its version (0033) and must show that version's order. The
save hook and the new-arrangement seed write `lyricSequence(lyrics)` (the
section labels in order); null = saved before 0057, and readers take
`lyricSequence` of that row's lyrics — no SQL backfill, since the heading
grammar lives in the app. Grants (0050) and RLS cover the column. The Lyrics
Sheet shows each section **once** by default (`withoutRepeatedSections`: a
section is dropped when one with the same heading key — "Verse" ≡ "Verse 1" —
and the same words, or a bare cue, was already shown; its blank lines go with
it), with the sequence under the key / tempo line as tinted short pills
(`sequenceSteps`: I > V > V2 > C×2 …; the tints moved to `section-tints.ts` so the
plan page doesn't import the editor). **Long Lyrics** beside Print (a
ToggleGroup item like Chord; `localStorage` `lscroster.long-lyrics`, off by
default, try/catch) shows every section; the PDF follows it and prints
"Sequence: …" under the meta line. The song page's saved view is unchanged
(every section). Verified: 7 unit tests (sequence, short form, keys, the
each-once filter, the entry's fallback), and a browser run on the dev plan —
off by default; "No One Like The Lord" shows I V V C V C C B B2 C2 O B3 C2 T and
one VERSE / CHORUS / CHORUS2 with every BRIDGE, INTRO, OUTRO and TAG; Long
Lyrics → 3 / 3 / 2, remembered across a reload; the PDF one VERSE and the
sequence line, three VERSEs with Long Lyrics; a save on a scratch song storing
{"Verse 1",Chorus,"Verse 2",Chorus,Tag} (scratch song removed).
**Upgrade note:** `db push` (0057) before the bundle; no function change.

(no migration) **Chords tell sections apart too** (2026-10-17): "No One Like
The Lord" sings its first two VERSEs to the same words over different chords
([4] vs [1]), and every repeat check compared words alone. A section's identity
is now `sectionContent(body, chordLayer)` — `lyricWords` plus `lyricChords`
(each line's chord tokens in order, placement ignored, so "[6m]Ther[4]e" and
"[6m]Th[4]ere" match but [4] and [1] don't), from the chord layer's rows under
the heading or from chords written into a paste. It drives
`sharedHeadingConflicts` and `followSectionEdit` (now taking `{ lyrics,
chords }`; the editor follows chord-pane edits too, keeping that pane's caret),
`withoutRepeatedSections` (the sheet shows a same-words, different-chords
section) and the import's chorus detection. New `numberSharedHeadings` /
`numberSharedHeadingLayers`: within a conflicting heading, the first content
keeps the heading's own number written out (VERSE → VERSE 1), each different one
the next free number of its kind, and a true repeat its twin's; bare cues and
lettered headings are left alone. The song page shows the note whenever a
conflict stands — saved or not, since an import or an older save can carry one
— with **Number them**, which the save dialog offers too (Go back / Number them
/ Save anyway); numbering edits the draft, unsaved. Verified: 6 new unit tests
(the import test that ignored chords now checks placement only), and a 10-check
browser run on the dev song — the note on opening with nothing edited; Number
them → VERSE 1 / VERSE 2 / VERSE 1 in both panes, the note gone, Save offered;
after a reload, " [5]" typed into the third VERSE's chord line → VERSE 2 with
the chord pane's caret in place; nothing saved.

(no migration) **Confirm before deleting a position** (2026-10-17): the bin on a
team's position deleted it on the spot. Not a regression — git shows it unconfirmed
since the team page first landed (`2cb5166`, 2026-06-12); issue #66 added the
confirmation for removing a *member* only. It matters more than it looks: every
foreign key to `positions` cascades, so a delete takes the position's member
qualifications, **all its plan assignments, past and future, on published plans
too**, its per-plan targets and any conditional rules naming it. The bin now
opens an AlertDialog listing those, with live counts (members from the team's
data; assignments from a head count, `usePositionAssignmentCount`) and the advice
to rename instead to keep the history. Verified on a scratch position with one
member and one assignment: the dialog's counts, Cancel keeping it, Delete
position removing it and its assignment. Other deletes that still skip a
confirmation were listed for review rather than changed.

(no migration) **Confirm before six more deletes** (2026-10-17): from that
review list, the ones that can't be taken back now ask first, through one
shared `ConfirmDialog` (`src/components/confirm-dialog.tsx`, an AlertDialog with
the destructive confirm variant): **Remove and Notify** on the plan's People card
and in the Matrix (`RemoveAndNotifyDialog`, its own file so the plan page doesn't
load the Matrix; never confirmed in testing, so no email), the People card's
**Cancel unsent** (names who) and the Matrix column's **Cancel unsent requests**
(both "Keep them" / "Cancel requests"), deleting a **plan** or **song
attachment**, and **Revoke** on a projection key. The position dialog moved onto
it too. Why its button looked primary: `bg-destructive` passed as a class to
`AlertDialogAction` loses to the Button's own variant colours — `variant` is the
way; the older dialogs that pass the class (team, member, grants, plan, template,
song, arrangement, service type, permission template) still show a primary
button. Verified: an 18-check browser run on scratch rows — each dialog's text,
Cancel / Keep them changing nothing, confirming doing the deed (unsent request
cancelled, both attachments deleted, the key revoked) and the red button; the
scratch data removed and `ava`'s temporary admin role restored.

(0058) `plan_deleters_remove_files` **Clear warnings for the big deletes, and no
leftover files** (2026-10-17): the dialogs before the deletes that take the most
with them said the least, all behind a primary-coloured button. Six now use
`ConfirmDialog` — red button, "This can't be undone. Along with …, LSCroster
deletes:" and a list with **live counts** (one count-only query each,
`countRows` / `COUNT_ONLY` in `src/lib/count-rows.ts`, fetched when the dialog
opens): a **service type** (its plans, upcoming / past, their assignments —
"Nobody is emailed" — attachments, templates, team links, rules), a **plan**
(items, assignments, "Nobody is emailed", attachments), a **team** (positions,
members, assignments, links, access), a **person** (sign-in and photo, every
assignment with how many are still to come, teams, blockouts, rules,
permissions, access; Archive suggested; the upcoming-roster note kept), a
**song** and an **arrangement** (what goes, and how many plans lose their
lyrics, key and chords on the Lyrics Sheet). `ConfirmDialog` gained `pending`:
the dialog stays open with a spinner until the delete finishes, so a failure
stays beside its error. Template, conditional rule, notice and remove-email
dialogs just get the red button (`variant="destructive"`); `plural()` moved to
`src/lib/utils.ts`.
**Leftover files:** deleting a plan or a service type cascaded the attachment
rows but never touched the files, so they stayed in `plan-attachments` for good.
`useDeletePlan` / `useDeleteServiceType` now read the storage paths first,
delete, check a row really went (RLS refuses by deleting nothing, and then the
files must stay), then `removePlanFiles` — warning in a toast if storage keeps
any. 0058 adds a delete-only storage policy for `create_delete_plans`, which
could delete a plan but not its files. Production had **no** orphaned files in
any bucket (read-only check), so nothing to clean. Verified: a 15-check browser
run on scratch data (each dialog's counts and red button; plan, team and
service type deleted; both plans' files gone from storage) and an API probe of
0058 (a member without `create_delete_plans` removes nothing, with it the file
goes).
**Upgrade note:** `db push` (0058) before the bundle; no function change.

(no migration) **Backups failed from 5 October: the `notices` bucket** (2026-10-17):
`scripts/backup.sh` copied a fixed list of buckets (photos, song-attachments,
plan-attachments, church-logo); the notice board (0049) added `notices`, and once
the first notice PDF was uploaded (4 Oct) every nightly run stopped at its own
completeness check — "downloaded 1 files, storage holds 2" — and wrote no archive.
Twelve nights were lost (the newest archive was 2026-10-03T16:00Z). The script now
copies every bucket that holds files, the same list the check counts, so a new
bucket can't do this again; `restore.sh` already restores whatever buckets an
archive holds. Found while reading the 3 Oct archive to recover a deleted position.
Verified: the fixed script run against production into a scratch folder copied
both files and wrote a complete archive (deleted afterwards).
**Upgrade note:** none for the database; the nightly cron runs the main checkout's
script, so pull `main` there, then run `scripts/backup.sh` once by hand.

(no migration) **The backup reports its failures** (2026-10-17): twelve silent
failures showed a log nobody reads is no alarm. A failed run of `backup.sh` now
POSTs `{"status": "failed", "message", "project", "host"}` to
`BACKUP_NOTIFY_URL` or the URL in `~/.lscroster-backup-notify` (mode 600; unset =
no report, as before). A good run sends nothing — failures only, by choice, to
keep it quiet. `die` reports its reason; an `on_exit` trap (which also replaced
the old clean-up trap) reports any run that stops without one, such as a command
failing under `set -e`. A report that can't be sent is logged and never fatal,
and the URL is never written to the log. docs/BACKUPS.md gains "Getting told
when it fails", with a one-automation Home Assistant recipe (webhook → phone)
and the caveat that a machine that's off or a stopped cron sends nothing.
Verified against a local stand-in webhook: "not linked" reported by `die`, an
unwritable destination reported as "stopped unexpectedly (exit 1)", and a dead
URL logged without changing the exit code; a real run (archive deleted) sent a
report before success went quiet, so the post path itself is proven.

(no migration) **A pen on every song in the order of service** (2026-10-18):
songs are edited all the time (key, tempo, recording, notes), and Edit sat
behind the ⋯ menu. Each song row now has a square outline pen button before its
⋯, opening the same Edit song dialog; Edit stays in the menu too. Remove does
**not** get a button: beside a button people hit without looking it would be an
accident waiting to happen, so it stays one menu away. Headings and other items
are unchanged. Verified: a pen per song on the dev draft plan (with a scratch
heading and item showing menu-only, then removed), the pen opening the dialog,
the menu keeping Edit and Remove, a member seeing no pens, phone fit; a
published plan's locked order of service shows no pens, as it shows no menus.

(no migration) **The song box rearranged, and an AI length estimate** (2026-10-18):
in a plan's song box, **Key** moved beside **BPM** (Key first) under Length, and
the pad / key riff / metronome trio moved to where Key was, beside Length. New
there, left of the pad: a **stopwatch** that estimates the song's length with
Gemini — new Edge Function `estimate-song-length` (optional like the other AI
helpers, own probe, gated on `edit_order_of_service`, writes nothing). The model
counts the **bars** in each section of the lyrics and chords as written (sung
order, repeats included, chord-only intro / outro rows kept by `playedSections`);
the seconds are worked out in code from the bars, the meter's beats per bar
(metronome reading: 6/8 = 2) and the plan's BPM, then 30 s of changeover is added
and the total rounded up to 15 s (`planLength`). The first version asked for
seconds and got a number its own reasoning contradicted, hence the split. The
toast reports the bars and the model's one-line working; the Length box stays
editable and nothing is saved until Save / Add. Shown in Add too (no sound
buttons there, as before); disabled with a reason without an arrangement or
BPM. Verified: 7 Deno tests (sections, prompt, beats per bar, seconds from bars,
refusals, plan length), the function checked, and a 10-check browser run on the
dev plan with the real model (layout by position, the estimate filling Length on
a quarter minute, the toast, nothing saved; probe configured; a member refused,
403). Three direct calls agreed (112 bars → 6:13 → 6:45); the browser's run said
96 bars — the spread is noted in the docs.
Follow-up the same day: the sanity floor was a minute, so a song whose lyrics
are only a fragment (the demo Amazing Grace: one verse and a line of chorus, 20
bars of 3/4 at 72 = 50 s) was refused as "not a sensible length" though the
count was right. The floor is now 10 s (it only catches a broken answer); a
result under 1½ minutes gets "Only N bars are written out — if the lyrics are
incomplete, so is this estimate" in the toast; the refusal now says to try
again or type the length. Verified on Amazing Grace in the browser: 5:00 → 1:30
with that note.
**Upgrade note:** `supabase functions deploy estimate-song-length` before the
bundle (or the probe fails closed and the button stays hidden); no migration.

(0059) `audit_critical_deletes` **The audit log records the deletes that lose
history** (2026-10-18): the log (0032) covered people, membership, access and
permissions, but none of the deletes that take the most. BEFORE DELETE row
triggers (counts taken while the cascading rows still exist; a failed delete
rolls its entry back) write through `audit_record`: `service_type.delete`,
`plan.delete`, `team.delete`, `position.delete`, `song.delete`,
`arrangement.delete`, and — for plans dated before today in the church's
timezone only — `plan.assignment_remove` (targets the person) and
`plan.item_remove`. Each skips when `pg_trigger_depth() > 1`, so a cascade is
one entry with counts (a service type's plans, a plan's assignments, a song's
arrangements via 0033's clean-up). The two plan-row triggers look up the plan's
date by primary key and stop for upcoming plans, so rostering costs what it did.
Helpers `audit_church_today`, `audit_plan_label` ("Sun 12 Oct 2026 · Sunday
10am"), `audit_count`. `cancel-assignment` now deletes as the caller
(`serviceClient(caller.id)` → `x-audit-actor`), so Remove and Notify on a past
plan names who did it. Audit log page: labels for the new events and the
`team.grant_*` ones (0048, which showed as raw codes), "Person" → **Affected**,
the detail wraps, and a fix — "To" is minutes only and was read as hh:mm:00, so
anything done in the current minute was hidden; it now runs to the minute's end.
No new table; audit_log's RLS (admins read, definer triggers write) unchanged.
Verified: every trigger in a rolled-back transaction as ava (eight entries,
upcoming-plan removals silent, a position with past assignments one entry, a
song's default arrangement and a service type's plan not logged separately,
re-applying the migration clean), and a 7-check run through the app — REST and
the Remove-and-Notify function both logged as Ava, plan and position deletes in
the app logged, the page's filter, column and row.
**Upgrade note:** `db push` (0059) and `supabase functions deploy
cancel-assignment` before the bundle.

(no migration) **Import a chord chart without its lyrics** (2026-10-20): a chart
pasted into a song that already has words used to bring them along — matched
sections took their chords in place, but any section whose wording differed
(a chord site's "Twas" against the team's "'Twas") was appended again as
lyrics. The import box now shows **Also add lyrics**, unticked, whenever the
paste has chords and the editor has lyrics. Unticked, `appendImportedChords`
writes matched sections' chords on their rows (`placeImportedSections`, as
before) and appends the rest to the chord layer only, against blank base rows
so the layers stay parallel; the paste's native and meaning layers are
ignored, nothing is numbered and no transliteration or meaning is drafted. The
summary counts the matches first (`chartSectionMatches`) and the button reads
**Add chords**. Ticked — or into an empty song, where there is nothing to lay
chords on — the import is unchanged. 6 tests; verified on Amazing Grace in the
browser (chords only, ticked, and a plain paste with no box).

(no migration) **Chords written on one copy of a section don't renumber it**
(2026-10-20): since sections were told apart by words *and* chords, charting
the first chorus of a song whose later choruses were bare (10,000 Reasons)
made it a different section — renumbered to "Chorus 2" while editing, and
flagged on save. A repeat with its chords left off is still a repeat:
`sameSection` (same words; same chords, or none on one side) for the
while-editing renumber and the short Lyrics Sheet, and `canonicalContents`
(a bare section takes the content of the first chorded one with its words and
heading) for the save warning, **Number them** and the import's chorus
detection, so two differently charted copies with a bare third still number
1 / 2 / 1. 5 tests; verified in the browser on 10,000 Reasons (heading put
back, chord typed, no note, no rename) and No One Like The Lord's chord
check still passing.

(no migration) **The sound buttons when adding a song to a plan too**
(2026-10-20): the pad / key riff / metronome trio sat beside Length only in
Edit song (gated on `item` since it was added, when there was no Add song
box). It now shows in the Add song box as well, playing the picked
arrangement's key, tempo and meter, or the Key and BPM typed. Verified in the
browser: Come Thou Fount → pad and riff in D, metronome 96 BPM 4/4.

(no migration) **The set list's description on the Lyrics Sheet** (2026-10-20):
a song item's description (this plan's notes for it) now shows under the
Sequence line — `LyricsSheetEntry.description` (trimmed, null when blank),
`text-muted-foreground text-xs` on screen like the Sequence label, and the
meta lines' 8 pt grey italic in the PDF, counted in the keep-together height.
1 test; verified in the browser (screen) and the downloaded PDF's text.

(0060) `plan_item_sequence` **A song's sequence for one plan** (2026-10-20):
the song box (Add song and Edit song) gets a **Sequence** chips editor after
Key and BPM — `PlanSequenceEditor`, the lyrics editor's tinted pills in short
form ("V1", via `sequenceSteps`, full label as the title) with a grip (dnd-kit
sortable, pointer and keyboard), × to drop, and an Add menu of the song's
section names in full (`sequenceChoices`: each heading once, then any the
saved sequence still names). New nullable `plan_items.sequence text[]` (and
`plan_template_items.sequence`, carried through save/update template and
create-from-template/plan like `reference_url`; ≤ 200 entries). Null = the
song's own — the item's lyrics version (`songSequenceOf`: pinned once
published, else latest, read by the new `usePlanItemLyrics`). The dialog
stores an array only when it differs from the song's, so an untouched item —
and every song added afresh — follows later edits to the song; picking another
arrangement or **Use the song's** goes back to null. `buildLyricsSheet` prefers
the item's sequence, so the screen sheet and the PDF both show it. Long Lyrics
still prints the lyrics as written. Tests for the helpers and the sheet's
preference; verified in the browser (12 checks: chips start as the song's,
remove/add/drag, saved on the item, the sheet shows it, the same song added
again starts from the song's and stores null, edit → Use the song's → null)
and the migration re-applied clean.
**Upgrade note:** `db push` (0060) before the bundle — the new bundle writes
`sequence` on every song save, reorder and template save, which fails against
a database without the column.

(no migration) **Archiving a song on upcoming plans asks first** (2026-10-20):
archiving only ever set `songs.status` — plans that have the song keep it, in
the order of service, on the sheet and in the set-list email — but it said
nothing when the song was on next Sunday's plan. Archive now opens a
ConfirmDialog listing the current and future plans the song is on (through any
of its arrangements, medleys included; date, title or service type, draft
marked; five shown, then "and N more"), says they keep it, and archives on
confirm. `useSongUpcomingPlans` is read ahead while the song is active, so a
song on no upcoming plan still archives in one click; Restore never asks.
Verified in the browser (dialog and its plan, Cancel, Archive, Restore, and a
song on no plan archiving straight away). Its Archive button is the primary
blue, as on the people archive dialog — nothing is lost — via a new
`ConfirmDialog` `variant` prop (`'destructive'` by default, so every delete
stays red).

(no migration) **The lyrics editor marks what isn't saved** (2026-10-20): every
pane — Lyrics, Native, Meaning, Chords — compares itself with the saved layers
(`saved` prop, the song page's stored row; the chord pane in the notation it
shows). `lyric-diff.ts` matches lines ignoring spaces (LCS), pairs the changed
lines of each run in order and diffs their non-space characters; blank lines
and space-only edits count for nothing. A red bar beside each changed line
shows while typing (`ChangeMarks`, placed from `useLineRects`, which lays the
text out in the same hidden mirror the section rails use — so a wrapped line's
bar spans its rows); a tick marks a line removed outright. On blur the pane's
text goes transparent under an overlay (`DiffSpans`) with the added characters
in red and a changed chord red instead of primary — the chord pane's existing
overlay, extended to every pane and to the wrapping Lyrics pane, with sideways
scroll followed. Saving refreshes `saved`, so the marks clear and only later
edits show. 8 diff tests; verified in the browser at desktop and phone width
(bars while typing, red on blur, a red chord, cleared on save, the chord
primary after it, only a new edit red after that; the song restored).

(no migration) **The plan's song box fits a long sequence** (2026-10-20): with
14 chips (No One Like The Lord) the Add/Edit song box ran off the top and
bottom of the screen. It is wider (`sm:max-w-lg`, 32rem), capped at 90svh and
scrolls inside past that; the chips are smaller (11px, smaller grip and ×,
tighter gaps). The form also gets `min-w-0` — a long reference-recording link
had made the grid column wider than a phone, cutting the form off on the
right once the box scrolled. Verified at 1280×720 and 390×700: on screen,
scrolling inside, the sequence check (12 steps) still passing. Then packed
tighter: 42rem wide (`sm:max-w-2xl`), `gap-3` between fields, "Length (m:ss)"
beside a narrow box with the estimate and sound buttons on the same row
(wrapping below on a phone), and Key and BPM each labelled beside its box on
one row, with a single "Leave blank for the arrangement's key (E) and tempo
(72)" under both. At 1280×720 the box now fits without scrolling. Then a
read-only **Meter** box after BPM (the arrangement's meter, grey on a muted
fill, no focus ring, "Not set" when empty, and a help-line note pointing to
the song's page); three across from `sm`, Meter on its own row on a phone.

(0061) `lock_people_directory_grants` **people_directory is read-only, signed
in only** (2026-10-22, security): found by `/code-review` over the migrations.
The view runs as its owner (it has to, to mask email/phone/birthday/notes), so
RLS on `people` never applies through it, and Postgres treats it as
auto-updatable. It carried Supabase's default grants — select, insert, update,
delete to anon and authenticated, written down by 0050 — so the public anon key
alone could read every active person and rename or delete them (assignments,
blockouts and grants cascading), and any member could delete anyone or set
`managed_by_person_id` on anyone to unmask their contact details. Now: revoke
all from public/anon/authenticated/service_role, grant select to authenticated
and service_role. The app only ever selects from it, signed in; no Edge
Function uses it. Verified on the local stack through PostgREST: anon select
and delete → 42501, member select still returns 15 rows, member update and
delete → 42501; applied twice clean; types unchanged.
**Upgrade note:** `db push` (0061) — no app change, so order doesn't matter,
but every running instance has the hole until it's applied.

(0062) `tighten_files_urls_sequences` **Four tightenings from the same review**
(2026-10-22):
- **Plan deleters remove only a deleted plan's files.** 0058's delete policy
  let `create_delete_plans` delete any file in `plan-attachments`, a live
  plan's included (unaudited, leaving a dead attachment row). The migration
  role can't drop a storage policy, so a **restrictive** delete policy narrows
  it: admins, coordinators and `attach_plan_files` as before; anyone else only
  once no `plan_attachments` row names the file (`plan_file_in_use`, security
  definer so RLS can't hide a row). Deleting a plan cascades the rows away
  before the app removes the files, so that still works.
- `audit_plan_label` and `audit_count` (0059) get `search_path = ''` (the
  security advisor's function_search_path_mutable).
- `all_http_urls` (0051) rejects NULL links — `bool_and` skipped them, so
  `'{NULL}'` passed.
- Sequence labels (0057, 0060) can't be NULL or longer than 100 characters:
  the three `*_sequence_check` constraints now call `valid_sequence()`
  (which keeps the ≤ 200 cap).
Production held no NULL link or label, and its longest label was 10. Verified
on the local stack through the storage API: a plan deleter can't remove a live
plan's file but can remove a deleted plan's; an attacher and an admin can still
remove a live file; a member with neither can't. Each constraint refuses a
NULL / 101-character value in a rolled-back write and takes "Verse 1",
"Chorus ×2"; applied twice clean.
**Upgrade note:** `db push` (0062) — no app change.

(0063) `audit_skips_failed_creates` **The delete audit skips a failed create**
(2026-10-22, the rest of the same review):
- When copying a new plan's items/times/minimums, or linking a new
  arrangement to its song, failed, the app deleted what it had just made and
  0059 logged that as a real delete. `audit_arrangement_delete` now skips an
  arrangement linked to no song (invisible, so nobody lost it).
  `audit_plan_delete` skips a draft made in the last two minutes with no
  assignments and no files — so deleting such a draft by hand that soon goes
  unlogged too. It loses nothing, since its items are still in their source. A new
  `plans_keep_created_at` trigger stops an update changing `created_at`, so
  no plan can be made to look new to dodge the log.
- `audit_service_type_delete`, `audit_team_delete` and
  `audit_position_delete` read the church's date after the
  `pg_trigger_depth()` check, not in `declare`, so a team's cascaded
  positions no longer each pay for it.
- 0049 (`notice_board`): its three storage policies are now created inside
  `pg_policies` guards, so the file re-applies cleanly. Edited in place — it is
  already applied everywhere, and the guarded form creates the same policies.
Verified in rolled-back transactions on the local stack: a young empty draft
and an unlinked arrangement → no entry; an old draft (`created_at` refusing an
update to now), a young draft with an assignment, a young published plan and
a linked arrangement → one entry each; a team with 7 positions → one
`team.delete` (13 past assignments counted), no `position.delete`; a position
deleted directly → still logged. 0049 and 0063 each applied twice clean.
**Upgrade note:** `db push` (0063) — no app change.

(no migration) **A failed email no longer counts as sent** (2026-10-22,
`8cc0149`, from a `/code-review high` of `supabase/functions`):
- `send-requests` and `reminders` stamped the row (new `token_hash`,
  `notified_at` / `nudged_at` / `reminded_at`) before the batch went out and
  never undid it, so a Resend failure read as delivered: the bulk send skipped
  the person, and a failed resend or nudge broke the link they already had.
  Each row is now restored when its email fails; nudges and reminders retry at
  the next day's send hour.
- `cancel-assignment` deletes the assignment before emailing the notice;
  `delete-person` removes the photo only after the row is gone.
- `projection-api`: 429s no longer count towards the 60/minute limit (a client
  polling once a second was locked out for as long as it kept polling).
- Roster digest: the assignments read pages past `max_rows` via `fetchAll`,
  now shared from `_shared/fetch-all.ts` (was local to `suggest-song`).
- `account-access` clear-email notifies only someone who had a login;
  `invite` and `send-email` (test) now write to `email_log`.
- `reminders` fetches email prefs once per pass and plan times once per plan;
  `invite`, `accept-invitation` and `request-password-reset` use the shared
  `sha256Hex` / `randomToken` / `appUrl`.
Verified on the local stack with Resend unset (every send fails): bulk send
and resend left rows untouched (an existing `token_hash` survived), forced
nudge and reminder runs restored `token_hash` / `nudged_at` / `reminded_at`,
the digest ran through the paged read, and cancel removed the row before the
email. `npm run ci` green; the three check-excluded files show only their
known errors. Left alone: `projection-api` still logs requests with no valid
key (bounded by the function invocation quota).
**Upgrade note:** `functions deploy` (all functions) — no migration, no app
change.
- [x] **Nudges are sent once, but the app said they repeat** — reworded, not
  repeated (user, 2027-01-02): Settings and the manual say one follow-up after N
  days. The docs also called the roster-status digest weekly; it goes out daily.

(no migration) **Reset page needs a reset link; sign-out clears the cache**
(2026-10-22, from a `/code-review high` of `src/features/auth`):
- `/reset-password` showed the form to any signed-in session (`SIGNED_IN` or
  `getSession()` counted as a recovery), so an unlocked, signed-in phone could
  set a new password without the current one. It now asks the session itself:
  `isRecentRecovery()` (`recovery-session.ts`, tested) reads the access
  token's `amr` claim — a reset link signs in with method `otp`, a normal
  sign-in with `password`, and the claim survives token refresh — and allows
  only an `otp` sign-in from the last hour. Nothing else in LSCroster signs in
  with a one-time code; if magic links are ever added, revisit this. The 3 s
  timer is gone: the page decides on `INITIAL_SESSION` (supabase-js fires
  `PASSWORD_RECOVERY` on a `setTimeout` *after* initialising, so it can come
  second), which also stops a slow phone seeing a valid link as expired.
- `AuthProvider` calls `queryClient.clear()` when the signed-in user changes
  (sign-out, or another user signing in in the same tab); a token refresh or
  Change password's same-user re-check leaves the cache alone.
Verified in headless Chromium on the local stack: a fresh link → form; signed
in with no link → problem card; signed in with a forged `#…type=recovery`
hash → problem card; every Supabase call held 4 s → form after 4.7 s, no
problem card on the way. Admin views an upcoming draft, signs out, a member
signs in in the same tab with their reads held back: old provider shows the
admin's draft, new one shows nothing until the member's data arrives.
**Upgrade note:** none — app only.
- [ ] **Open from the same review** (checked 2027-01-01: true, minor): sign-in drops
  `search`/`hash` from `state.from` (no email link carries either). Harmless: the case
  rule in `password-utils.ts` is ASCII-only; the current person's role is cached 5 min
  (UI only — RLS enforces); `changePasswordSchema` duplicates
  `passwordWithConfirm`, and the digits-only common passwords can't be hit.

(0064) `replace_person_permissions` **Grant writes land whole and in order**
(2026-10-22, findings 3–5 of the same review):
- Applying a permission template was read → delete → insert from the browser;
  an insert failing after the delete stripped grants, and with no `onSettled`
  the card kept showing the old ticks. It is now one call to
  `replace_person_permissions(person, permissions[])` — security invoker, so
  `person_permissions`' RLS still decides; writes only the difference, so the
  per-row audit trigger logs just what changed — then always refetches.
- Toggles and templates for one person share a TanStack mutation `scope`, so
  writes run in the order made (optimistic ticks still show at once). Before,
  tick-then-untick could send the DELETE ahead of the INSERT and leave the
  permission granted. A grant is now an `ignoreDuplicates` upsert, so a stale
  screen's re-grant is a no-op, not a 23505.
- `AuthProvider` drops its separate `getSession()`: `INITIAL_SESSION` brings
  the starting session and ends `loading` (it fires even when restoring the
  session fails), so a rejection can't leave the app spinning and a late answer
  can't bring back a session another tab signed out.
Verified on the local stack: as admin the RPC wrote only the difference (four
audit rows, duplicates ignored), `[]` revoked everything, a bad value failed
before any write; a member's call changed nothing, anon got 42501. A trigger
forcing the insert to fail after the delete (rolled back) left the grants
untouched. In headless Chromium, tick-then-untick with the INSERT held 1.5 s:
old hook → granted in the database and ticked after reload; new hook → not
granted, unticked. 0064 applied twice clean.
**Upgrade note:** `db push` (0064) before the app — the new bundle calls the
function.

(no migration) **The server can refuse a password change; setup confirms the
password** (2026-10-23, `5446bba`, findings 1–4 of a second `/code-review high`
of `src/features/auth`):
- Any signed-in session could still set a new password straight through the
  API (`updateUser({ password })`) — the reset page's check and Change
  password's sign-in check are both browser-side. GoTrue's
  `update_password_require_current_password` closes it: tested on local
  GoTrue 2.189 with a throwaway container, a password session is refused with
  no current password (`current_password_required`) or a wrong one
  (`current_password_invalid`), and a reset-link session still sets one
  without. `secure_password_change` does not help: a session under 24 hours
  old changed its password with nothing. Change password now sends
  `current_password` and keeps its sign-in check, because with the setting off
  the server ignores the field (a wrong one passed). The CLI has no
  `config.toml` key for it, so it is a dashboard step (`SETUP.md` Step 8).
- `isRecentRecovery()`: the string form of `amr` (only from a custom
  access-token hook; a real local reset link issues `{method: 'otp',
  timestamp}`) no longer fails the whole parse; a timeless entry never counts.
- The setup wizard asks for the first admin's password twice and sends only
  the fields `setup` reads.
- A failed permission toggle rolls back only its own permission — restoring
  the `onMutate` snapshot also wiped the ticks of later queued writes.
`npm run ci` green. The setup page was checked by typecheck and build only (the
local database is already set up, so it redirects).
**Upgrade note:** app only — but turn on "require current password" in the
Supabase dashboard's auth settings (`SETUP.md` Step 8, item 3); until then a
borrowed signed-in session can still change the password through the API.
The new bundle works with the setting on or off.
- [x] **"Require current password" is on** for Life Sanctuary's production project
  (checked 2027-01-02 in the Management API's auth config).
- [x] **From the same review** (checked 2027-01-01): the fast-clock reset link and the
  silent accept-invite are fixed in the 2027-01-02 batch. Not a fault:
  `songDeleteAllowed` / `personDeleteAllowed` before settings load (`RequireAuth`
  waits for settings). Left as harmless: the `Tables<'people'>` cast in
  `use-current-person.ts` and the hand-decoded JWT in `recovery-session.ts`.

(0065) `replace_team_service_types`, `replace_service_type_teams`,
`save_conditional_rule` **Team links and rules save whole; Suggest roster skips
decliners; a failed bulk send can't double-send** (2026-10-23, findings 1–4 of
a `/code-review high` of `src/features/scheduling`):
- Editing a team (even a rename) deleted its service-type links and re-inserted
  them without `sort_order`, sending it to the top of each service type's
  order; an insert failing after the delete left it with no links, i.e.
  serving every service type. The service type's "Teams required" save was the
  same delete-then-insert. Both are now one security-invoker function call:
  links that stay keep their order, a new one goes to the end, only the
  difference is written.
- Saving a conditional rule was update → delete effects → insert effects; a
  failed insert left the rule enabled with no effects (or, new, an orphan that
  a retry duplicated). `save_conditional_rule(rule, effects, id?)` does it in
  one transaction and refreshes the list on settle.
- Suggest roster and Replace could re-pick someone who declined this plan; for
  the same position the unique `(plan, person, position)` key then failed the
  whole insert. The engine takes `declinedPersonIds` (decliners not otherwise
  serving) and explains an unfillable slot with "declined this service".
- Bulk email stopped at the first failed plan without refetching, and
  `send-requests` emails explicit ids even when already notified, so a retry
  re-emailed the plans that went out. Each plan now runs on its own, the
  assignments refetch however it ends, and the dialog names each failed plan
  and stays open on the refreshed list.
Verified at the API level on the local stack as a coordinator and a member: a
rename-style save kept the order, a re-added link went last, a bad id rolled
back drops and renames in all three functions, a new rule with a bad effect
left no orphan, a member changed nothing (link save a no-op under RLS, rule
save refused). 0065 applied twice clean; engine test added; `npm run ci`
green. Not driven in a browser.
**Upgrade note:** `db push` (0065) before the app — the new bundle calls the
functions.

(no migration) **Scheduling caches refresh; the Matrix matches the plan page**
(2026-10-23, findings 5–10 of the same review):
- Setting someone's scheduling status, a recurring unavailability or a pairing
  refreshed only that person's view, not the whole-table caches the validator
  and Suggest roster read (up to 60 s stale). Team membership changes missed
  `useAllTeamMembers` (`['team-members']` vs `['team-members', teamId]`), so a
  newly set-up member was flagged "Not set up" and never suggested; position
  changes now refresh it too.
- The Matrix's per-column Suggest / Send / Cancel-unsent buttons sat on
  `teamIndex === 0` of every team, so a new team with no positions sorted first
  hid them all; it now maps only the teams that render.
- The Matrix "Min required" stepper ignored a fired rule's minimum and its cell
  only went red for `MANDATORY_UNFILLED`, so pressing − silently overrode a
  rule. Both pages now share `usePlanMinStepper` (override, then rule, then
  default) and `isUnderstaffed()`; a Matrix column builds its state once
  (`buildPlanSchedulingView`) for the badges and the minimums.
- `timesOverlap` missed a service with no end time starting exactly when a
  ranged one did (10:00 vs 10:00–12:00 — the commonest double-booking); a point
  now clashes with a range it falls in, start included. Tested.
- Fill priority 0 saved as 100 (`|| 100`); only a blank falls back now.
Verified in headless Chromium on the local stack with a throwaway plan, rule
and empty team (removed after): an empty team first in Sunday's order, all
four columns kept Suggest roster; a rule raising Keys to 3 showed Min 3 with
the rule's tooltip and a red understaffed cell. `npm run ci` green.
USER-MANUAL §8.4, §8.5 and §12.11 updated.
**Upgrade note:** none — app only.
- [x] **From the same review** (checked 2027-01-01): `max_count`, Household pairings
  and My Schedule's endless skeleton are fixed in the 2027-01-02 batch. Every Matrix
  column still has its own `useAutoScheduler`, now rebuilt only when data changes.

(no migration) **Re-review of the scheduling fixes: decliners, bulk resend,
deleted positions** (2026-10-23, findings 1–3 of a `/code-review high` of
`abef01e` and `284f6ac`):
- `declinedPersonIds` left out decliners still serving elsewhere on the plan,
  so a rule demanding them in the slot they turned down ("the leader also
  plays guitar", after they declined guitar) suggested them again and the
  unique key failed the whole insert. The engine now also takes
  `declinedSlots` (every declined person–position pair) and rejects those
  even for a rule-sanctioned slot. Tested.
- Bulk email's `onSettled` didn't wait for the refetch (the invalidation
  helper returned nothing), so after a partial failure Send re-enabled on the
  stale list and a second click re-emailed the plans that had gone out.
  `useInvalidateAssignments` now resolves after the active refetch and is
  exported; bulk send returns it, the other callers stay fire-and-forget
  (`void`). Called without a plan it refreshes every plan's assignments.
  Verified in headless Chromium with `send-requests` faked (one plan sent,
  one 500) and the refetch held 2.5 s: before, Send re-enabled at 0.27 s still
  reading "Send 2 emails"; after, it stayed disabled until the list refreshed
  and came back as "Send 1 email".
- Deleting a position cascades to its assignments, per-plan and template
  minimums and the rules on either side; the app refreshed only team members.
  It now also refreshes assignments (so the rostered history the validator
  counts), plan minimums, conditional rules and plan templates. Code-checked
  against the foreign keys, not driven in a browser.
`npm run ci` green.
**Upgrade note:** none — app only.
- [ ] **Open from the same re-review** (checked 2027-01-01: true, minor):
  `useApplySuggestions` misses `person-schedule` / `roster-workload`, so workload
  figures can be 5 minutes old (reuse `useInvalidateAssignments`); a bulk-email dialog
  left open after a partial failure keeps the sent plans selected ("(3/1)", it can't
  send twice); a service ending after midnight counts as a point in `timesOverlap`;
  `buildPlanSchedulingView` duplicates `buildPlanValidation` and the two steppers
  duplicate their markup. Fixed in the 2027-01-02 batch: the live stepper and the
  re-validation on every render. Fixed earlier (0067): template minimums.

(0066) `reorder_plan_items` **Services: song deletes, early saves, reorder,
iPhone downloads** (2026-10-23, findings 1, 2, 3, 6 and 10 of a
`/code-review high` of `src/features/services`):
- Deleting a song or an arrangement removed its files from storage first and
  never checked the row went: with song deletion switched off (or no
  permission) RLS deletes nothing without an error, so the files were gone,
  the toast said "Song deleted" and the song stayed with broken attachments.
  Both now note the paths, delete the row with `.select('id')`, throw when
  nothing went, and only then remove the files (`removeSongFiles`), warning
  when some couldn't be — the order `useDeletePlan` already used.
- The service-type dialog let Save run before the type's required teams had
  loaded, replacing them with `[]` (unlinking every team). Save now waits for
  the list it replaces ("Loading teams…", or the load error).
- The Templates dialog built a template from plan times, minimums and items
  that might still be loading, so an early Update wiped the template's times
  and minimums — and before the template list arrived an existing name
  didn't match, turning Update into Save as new. It waits for all four
  ("Loading…").
- A drag-reorder upserted every item's full cached row, so a stale screen
  re-inserted items another editor had deleted and wrote back their old
  titles, keys and descriptions. `reorder_plan_items(plan, ids[])` sets
  `sort_order` only, on rows still on that plan, in one statement; items the
  caller didn't list follow the listed ones in their existing order.
- Plan and song attachment downloads called `window.open` after the signed
  URL request, outside the tap, which iOS Safari blocks without a word. They
  now navigate to the URL (`startDownload`, `src/lib/download.ts`): it is
  signed with `download`, so Storage answers `Content-Disposition:
  attachment` and the page stays put. The notice board was already fine (its
  URLs are signed ahead and opened by a plain link).
Verified on the local stack. API: a stale reorder (listing a deleted id,
missing a new item) gave the right order, re-inserted nothing and left every
other field unchanged; a member's reorder was refused by the
protect-columns trigger; with song deletion off, the delete answered
`200 []` and the song survived — the case the hook now refuses before any
file goes. Headless Chromium at phone size with requests held 2.5 s: Save
disabled with "Loading teams…" until the teams arrived; the Templates button
read "Loading…" until the plan's times arrived; a download arrived with no
popup and the page stayed on the plan. 0066 applied twice clean; `npm run ci`
green. Not on a real iPhone.
**Upgrade note:** `db push` (0066) before the app — the new bundle calls the
function.
- [ ] **Open from the same review** (checked 2027-01-01: true, tidying only): duplicated
  `useFunctionAvailable` hooks, near-duplicate plan/song attachment hooks,
  `plan-item-lyrics` not refreshed after lyrics are saved (it refetches on opening).
  The silent run-sheet PDF failure is fixed in the 2027-01-02 batch. (Template updates and weekly plan
  creation: fixed in 0067, below.)

(no migration) **Services: a song item keeps its recording, AI helpers keep
your typing, a half-made service type isn't made twice** (2026-10-23,
findings 5, 7 and 8 of the same review):
- The plan item dialog froze its recording choice on mount. Editing before
  the song library had loaded made it null, and saving any change (the key)
  wrote `reference_url: null` over the item's pick. The choice is now derived
  until someone picks one, and while the arrangement is still unknown the
  item keeps the recording it has.
- Draft meaning, polish transliteration, label sections and link-a-song built
  the new draft from the text captured when pressed, so anything typed while
  the request ran was lost. They now build on the current text (a `latest`
  ref). Meaning, polish and labels are answers to the text that was sent, so
  when that text changed meanwhile they are refused with a "changed while
  that ran — run it again" message instead of landing on top of it.
- Creating a service type whose team save then failed left the dialog in
  create mode, so Save made a second one. The dialog keeps the new id,
  updates it on the next Save, and says it was created.
Verified in headless Chromium on the local stack, songs held 6 s and the AI
and team calls faked: a song item edited before the library arrived kept its
second recording; text typed while "Label them for me" ran survived and the
stale labels were refused, a second untouched run added them; a failed team
save showed "… was created, but its teams weren't saved", the button turned
to Save, and Save left exactly one service type. `npm run ci` green.
**Upgrade note:** none — app only.

(0067) `save_plan_template`, `create_plans` **Templates save whole; weekly
plans are made all or none** (2026-10-23, findings 4 and 9 of the same
review):
- Updating a template was rename → delete items → insert items → replace
  times → replace minimums from the browser; a failure partway left it
  renamed with no order of service. `save_plan_template(template, items,
  times, min_counts, id?)` creates or overwrites it in one transaction, for
  both Save template and Update template (Save's compensating delete and the
  `replaceTemplate*` helpers are gone).
- Weekly plan creation called `createPlan` once per date (four source reads
  and three inserts each) and stopped at the first failure with "Could not
  create plan" and the earlier weeks made, so a retry duplicated them.
  `create_plans(plan, dates[], source?, inherit_start)` makes every plan with
  its copied items, times and minimums in one transaction and returns them by
  date; the new-plan dialog sends all the dates at once ("No plans were
  created — …" when it fails) and Duplicate sends one. `useCreatePlan` is now
  `useCreatePlans`.
Verified on the local stack. API as a coordinator and a member: a template
update with a bad arrangement failed and left the template exactly as it was,
a good one replaced everything; a three-week run from the template copied 3
items, 2 times and the minimum into each week and took the template's start,
an explicit start won when given; with a local trigger failing the middle
week, the run left no plans; a member was refused every call. Headless
Chromium: the dialog made a three-week run and opened the first; Duplicate,
Save template and Update template worked. 0067 applied twice clean;
`npm run ci` green.
**Upgrade note:** `db push` (0067) before the app — the new bundle calls the
functions.

(0068) `save_service_type`, set-based `create_plans` **Re-review of the
services fixes** (2026-10-23, all 8 findings of a `/code-review high` of the
day's services commits):
- Saving lyrics sent the text as it was when Save was pressed and then
  cleared the draft, so words typed during the pin check or the save
  vanished. `doSave` now sends the current text (`latest`) and clears the
  draft only if it still matches what went; anything newer stays as unsaved
  changes.
- A new service type and its teams were still two requests, the dialog only
  recovering while it stayed open. `save_service_type(values, team_ids, id?)`
  creates or updates the type and replaces its teams in one transaction; the
  dialog makes one call, and `useCreateServiceType`, `useUpdateServiceType`
  and `useSetServiceTypeTeams` are gone with its `createdId` workaround.
- `create_plans` commits before handing the plans back, so an empty answer
  would mean plans that exist but can't be read; the hook now treats that as
  `PlansNotReturnedError` ("…find them in the Services list") and sends the
  user there instead of inviting a duplicating retry. Can't happen today —
  plan creators see every plan — but it's cheap insurance.
- The new-plan clash check used the service type's start when the box was
  blank, but the plans take the template's or source plan's start; it now
  checks that window.
- Both template saves refresh the list on settle, so a template deleted
  meanwhile drops out after the failed Update and the dialog offers Save.
- `create_plans` is set-based: one insert for every date's plan, then one
  insert each for items, times and minimums from a single source query
  (template or plan), instead of a loop re-reading the source per week with
  two copies of the copy code. Same signature and behaviour.
- `CreatePlanInput` takes `dates` directly.
Verified on the local stack. API: a new type with a bad team left nothing; a
new type got its teams in order; an edit reordered and added one; an edit
with a bad team changed nothing (not even the rename); members refused. The
0067 create_plans probe re-run on the rewrite gave identical results, and a
copy from a plan carried its 4 items, 2 times and start into each week.
Headless Chromium: typing during a held lyrics save stayed in the pane
(unsaved, Save offered) while the saved row had what was sent; creating a
service type sent one write (`rpc/save_service_type`); a blank start from an
18:00 template warned about an existing 18:00 service; Update on a template
deleted meanwhile said so and the button turned to Save template. 0068
applied twice clean; `npm run ci` green.
**Upgrade note:** `db push` (0068) before the app — the new bundle calls
`save_service_type`.

(no migration) **Bulk archive goes through account-access** (2026-10-23,
finding 1 of a `/code-review high` of `src/features/people`):
- The People page's bulk "Archive member" wrote `status: 'inactive'` straight
  to `people`, skipping the `account-access` function the person page uses:
  no access-revoked email (#91), and someone who manages another member could
  be archived, leaving that member with a manager who can't sign in. Bulk
  archive now calls `account-access` per person, skips managers up front
  (`bulkSkipReason` takes the manager ids; tested), and the confirm names
  each skipped person and why.
- `account-access` itself now refuses to archive a manager (409, naming the
  members) — the rule lived only in the person page's button.
Verified on the local stack with this worktree's functions served: archiving
a manager through the API was refused with "… manages Grace Tan — remove that
link first" and changed nothing; in headless Chromium, bulk-archiving a
manager and another member skipped the manager, archived the other and
logged their access-revoked email. `npm run ci` green.
**Upgrade note:** `functions deploy account-access` before the app.

(no migration) **People: imports land whole, a manager replaces the old
invitation, a failed preferences load says so** (2026-10-23, findings 3, 7
and 8 of the same review):
- The CSV import inserted 100-row batches; a failure on a later batch left
  the earlier ones saved, said nothing about them and didn't refresh the
  directory, so a retry duplicated the email-less rows. It now sends one
  insert — PostgREST runs it as one statement, so the file lands whole or not
  at all ("Nothing was imported — …"), with a 2,000-person cap per file — and
  refreshes the directory either way. Duplicate-email errors read as people,
  not constraint names (`personErrorMessage`, now exported).
- "Assign a managing member" left the person's own pending invitation live:
  its link still worked, and the managed view showed it as an invitation to
  the manager ("Waiting for Alice…"). The invitation is revoked first.
- The email preferences card rendered the form when the load failed, showing
  every email on whatever was stored; it now shows the error and Try again.
Verified in headless Chromium on the local stack: a 3-row CSV whose third
row a local trigger rejected saved none of them and said "Nothing was
imported", and the retry saved all three; assigning a manager to a person
with a pending invitation removed it and the page stopped saying "Waiting
for"; with the preferences request failing the card showed the error and no
options, and Try again brought them back. `npm run ci` green.
**Upgrade note:** none — app only.

(no migration) **People: the smaller fixes** (2026-10-23, findings 2, 4, 5, 6,
9 and 10 of the same review):
- "Import another file" cleared the rows but not the result, so the result
  card stayed; it now clears both.
- A typo'd email in a CSV (`john@gmail`) was imported as no email while the
  preview showed the typo; the row is now invalid, with the address named.
  The button says "Import 1 person".
- A birthday was read with `new Date('1990-05-12')` — UTC midnight, so a day
  early west of UTC; now `parseISO`.
- `describeStreak` called a run that ended months ago a streak ("4
  consecutive Sundays"); a run only counts while its latest service is within
  about a week, else it's "Last served N weeks ago". Tested.
- The hidden photo input wasn't cleared, so choosing the same file again
  after a failed upload did nothing.
- The People page's row highlight: its cleanup cancelled the fade timer when
  clearing the navigation state re-ran the effect. Fixed — but nothing has
  passed `focusId` since the person page's back button became
  `navigate(-1)` (85a9135), so the scroll-to-row code is unreachable.
Verified in headless Chromium on the local stack (browser in
America/New_York): a typo'd row showed as invalid with its reason and only
the good row was offered; "Import another file" returned to the file picker;
a 1990-05-12 birthday read 12 May 1990; with photo uploads failing, choosing
the same file twice made two attempts. `npm run ci` green.
**Upgrade note:** none — app only.
- [ ] **Open from the same review**: ~~`usePhotoUrls` re-signs every visible
  photo on each search keystroke~~ (fixed below); bulk actions run one person at a time
  (each reloading the whole directory — fixed below). Decide whether to restore the
  People-page return-to-row (`focusId`) or remove it with the layout's
  scroll exception.

(0069) trigger `people_manager_clears_invitation` **Re-review of the people
fixes: managed invitations and photos** (2026-10-23, findings 1, 3 and 10 of a
`/code-review high` of `src/features/people`):
- The People page offers "Assign a managing member" to someone with an email
  of their own, but `invite` and `accept-invitation` only treated a person
  with *no* email as managed — so Send invitation mailed the person their own
  sign-up link, undoing the revoke above. Both functions now treat any person
  with a managing member as managed: the invitation goes to the manager, and
  accepting it confirms the manager rather than creating a login.
- Assigning the manager revoked the invitation and then set
  `managed_by_person_id` as two requests; a failed second one left the link
  dead and the person unmanaged. 0069's trigger clears the person's unaccepted
  invitation in the same write whenever a manager is set or changed, and the
  page makes one request. 0069 also deletes any unaccepted invitation of a
  managed person who has an email — sent to their own address before this
  release, it would now be accepted as the manager's confirmation (none on
  Life Sanctuary's instance).
- A photo upload or removal whose `people` update RLS let through as zero rows
  (no error) still deleted the previous file, breaking the avatar. Both now
  `.select('id')` and refuse when nothing changed; an upload removes its new
  file.
Verified on the local stack with this worktree's functions served: an own
invitation was cleared by the PATCH that set the manager; the next invite went
to the manager (`managed-invitation`) and `accept-invitation` described it as
managed; a member's PATCH of another person's photo returned 200 with no rows.
Headless Chromium: with that PATCH answering no rows, a photo upload showed
the error and kept `photo_url` and the old file. 0069 applied twice clean;
`npm run ci` green.
**Upgrade note:** `db push` (0069), then `functions deploy invite
accept-invitation`, then the app — in that order, so no own-email invitation of
a managed person is still live when the functions start reading it as the
manager's.

(no migration) **People: past 1,000 people, and bulk results** (2026-10-23,
findings 2, 4 and 6 of the same re-review):
- `usePeople` asked for `.limit(2000)`, but PostgREST's `max_rows` (1000, the
  hosted default too) cut it to 1,000 without a word: the People list stopped
  there, the import's duplicate-email check missed everyone after, and bulk
  archive's manager check could offer a manager the server then refused. It
  now pages with `fetchAll` (`src/lib/fetch-all.ts`, the client twin of the
  functions' helper; tested), ordered by name then `id` so a shared name can't
  straddle a page boundary.
- A bulk invite or archive threw away each refusal and said "3 failed". The
  failure toast now names each person with the server's reason (up to five,
  then "and N more"; `describeBulkFailures`, tested) and stays until closed.
- Each person in a bulk action reloaded the whole directory through the
  mutation hooks' `onSuccess`; the loop now calls the functions directly and
  reloads people and invitations once at the end.
Verified in headless Chromium on the local stack with 1,118 people: the list
loaded in two requests and found the row sorted last; a bulk invite of two,
one refused by a stubbed 409, invited the other, showed "1 failed — Zzbulk
Beta: Simulated refusal for Beta" still up 9 seconds later, and reloaded the
directory once (its two pages). `npm run ci` green.
**Upgrade note:** none — app only.

(no migration) **People: import and preferences polish** (2026-10-23,
findings 5, 7, 8 and 9 of the same re-review):
- A dropped connection during an import read "Nothing was imported", though
  the insert may have committed before the answer was lost — and a retry
  adds every email-less row twice. A request that got no answer
  (postgrest-js `status: 0`) now says the import may have been saved and to
  check People first, in a toast that stays until closed.
- The email preferences card showed the error panel on any `isError`, so a
  failed background refetch replaced a loaded form; it now shows only when
  nothing has loaded (`prefs === undefined`; `null` is a loaded "no row").
- The upload box said "Choose a CSV file or drop it here" with no drop
  handling — a drop opened the CSV in the tab. It now says "Choose a CSV
  file".
- The 2,000 cap was checked only on click; the button now stays off with the
  reason under it. Counts read "record(s)" — "Import 1 record", "1 record
  imported" — and the skipped counts are singular when one.
Verified in headless Chromium on the local stack: a 2,001-row file showed
"Import 2001 records", disabled, with the note; an aborted insert gave the
may-have-been-saved message; a one-row file read "Import 1 record" and "1
record imported"; leaving and reopening a person with the preferences request
failing kept the loaded form after both attempts. `npm run ci` green.
**Upgrade note:** none — app only.

(no migration) **Second re-review of the people fixes: results that said the
wrong thing** (2026-10-23, findings 1–3 and 6 of a `/code-review high` of
`src/features/people`):
- The import didn't wait for the directory, and paging made the wait longer:
  a file chosen before both pages arrived (or after the load failed) was
  checked against no one, every row looked new, and the insert failed on the
  first existing email. The upload box now waits, says it's loading, shows
  the load error with Try again, and Import stays off without the directory.
- Bulk invite threw the function's answer away, so with email not set up
  (`emailSent: false`) it said "10 invited" and lost every share link. Those
  now open a dialog of names and links to copy (`BulkInviteLinksDialog`).
- A bulk action called a dropped connection a failure, though the invite or
  archive may have gone through — and re-inviting replaces the link already
  emailed. `invokeFunction` now throws `UnconfirmedError` when no answer came
  back, or a 5xx carried no message from the function (a gateway page); the
  bulk loop lists those as "not confirmed — check before trying again".
  Other callers see the same messages as before.
- The import's "may have been saved" covered only status 0; a gateway 5xx
  without a database error code (a 502/504 page after the commit) now gets
  it too.
Verified in headless Chromium on the local stack: with the directory request
held, the import showed "Loading the directory…" and no file input; failed,
the error and Try again, which brought the input back; a 504 page on the
insert gave the may-have-been-saved message; a bulk invite of four (email not
configured locally) opened the dialog with two links and listed the aborted
and the 504'd person as not confirmed. `npm run ci` green.
**Upgrade note:** none — app only.

(no migration) **Paging done properly** (2026-10-23, findings 4, 5 and 7 of
the same review):
- `fetchAll` (both copies: `src/lib`, `_shared`) stopped at the first page
  shorter than 1000, so a project with `max_rows` set lower was cut off at
  that again. It now ends only on an empty page, starting each page after
  the rows that came back (one empty request at the end). Tested with a
  500-row cap.
- Someone added or deleted between two page requests shifts the later pages
  by one; `usePeople` drops a repeated person (one React key each), and one
  skipped that way returns on the next load.
- Song reports (`song_plan_usage`, `.limit(5000)`) and `useSongs`
  (`.limit(2000)`) had the same silent 1,000-row cut-off — the report would
  undercount plays after a few years of plans. Both page with `fetchAll`,
  ordered by (plan item, song) and (title, id).
Verified in headless Chromium on the local stack with 1,116 people and 1,114
songs: each list loaded in three requests and found the row sorted last; song
reports loaded with the new ordering and no console errors. `npm run ci`
green.
**Upgrade note:** `functions deploy reminders suggest-song` (they bundle the
shared `fetchAll`); otherwise app only, in either order.

(no migration) **Bulk toasts and import wording** (2026-10-23, findings 8–10
of the same review):
- A bulk action's results waited for the whole directory to reload (every
  page, and every invitation query) before showing, and the buttons stayed
  off meanwhile; the reload now runs in the background after the toasts.
- The failure and not-confirmed lists never time out, so a second run's
  toasts buried the first run's list (Sonner shows three). They now have
  fixed ids: a later run replaces them, or takes them down when it has none.
  Not dismiss-then-create — Sonner drops a toast re-created under an id it is
  still dismissing (seen in testing).
- The import page's `records()` and three inline singular/plural checks are
  `plural()` from `src/lib/utils.ts`; the over-cap note formats both numbers
  ("2,001 … 2,000").
Verified in headless Chromium on the local stack: with the directory reload
held 5 seconds, a bulk invite's "1 failed" and "1 invited" were up after 1.2;
a second run refusing someone else left one failure list, naming them; a
2,001-row file read "That's 2,001 records — import at most 2,000"; one row
read "1 record imported". `npm run ci` green.
**Upgrade note:** none — app only.

(0070) `invitations.email`, triggers `people_email_clears_invitation`,
`people_manager_resets_confirmation` **Third re-review of the people fixes:
accounts and access** (2026-10-23, findings 1, 2, 3 and 6 of a `/code-review
high` of `src/features/people`):
- **Security:** an invitation outlived a change of email, and
  `accept-invitation` makes the login from the person's email as it is when
  the link is used — so after an admin corrected a mistyped address, whoever
  held the old link signed up as the corrected one. A change of email now
  clears the unaccepted invitation (0069's trigger function, generalised as
  `clear_pending_invitation`), `invite` records where each invitation went
  (`invitations.email`), and `accept-invitation` refuses a link whose address
  the person no longer has (410). Invitations sent before this release
  recorded no address and are accepted as before — the trigger still covers
  them from now on.
- A manager could be deleted (the person page only blocked it once its
  "manages" list had loaded, and `delete-person` didn't check), and the
  foreign key's `set null` left the managed member unreachable.
  `delete-person` now refuses a manager (409, naming them, as archive does),
  and Archive and Delete stay off until the list has loaded.
- `managed_accepted_at` outlived its manager, so the next manager assigned
  counted as confirmed and was never invited. A before-update trigger clears
  it whenever the manager changes — the referential `set null` included —
  unless the same statement sets it; 0070 clears any already orphaned (none
  on Life Sanctuary's instance).
- When the invitation failed to load, the card read "No sign-in access yet"
  and offered Send invitation, which would replace the link already emailed;
  it now shows the error and Try again.
Verified on the local stack with this worktree's functions served (a fresh
`functions serve` — the long-running edge runtime was still answering with
the previous bundles, so a first run tested old code): the invite recorded
its address; correcting the email removed it; a link to the old address was
refused with no login made, one to the current address described the
person; a manager's delete was refused naming the member; the stamp survived
being set alongside a manager and was cleared when the manager was deleted
or changed. Headless Chromium: Delete stayed off while the managed list was
held and came on once it arrived; a failed invitation load showed the error
and no Send button. 0070 applied twice clean; `npm run ci` green.
**Upgrade note:** `db push` (0070) first — `invite` writes the new column —
then `functions deploy invite accept-invitation delete-person`, then the app.

(no migration) **Wrong data: bulk invite, scheduling reads, import fields**
(2026-10-23, findings 4, 5 and 7 of the same review):
- Bulk invite ignored managed accounts: it re-invited people whose managing
  member had already confirmed (the manager got another confirmation email)
  and skipped managed people with no email, whom the server invites through
  the manager. `bulkSkipReason` now follows the person page. Tested.
- `useRosterWorkload` (the Schedules card's percentile) and
  `usePeopleWithUpcomingAssignments` (bulk archive's "still rostered"
  warning) were single unordered reads, cut at 1,000 rows — a year of a
  church's assignments passes that — and the second took today as UTC's date
  (yesterday in Sydney until mid-morning). Both page with `fetchAll` by id,
  from the device's date (`todayISODate`, as elsewhere).
- The CSV import stored phones the person form rejects — every later edit of
  that person then failed — and dropped birthdays it couldn't read without a
  word. Both now make the row invalid with the reason; a mobile Excel stripped
  of its leading 0 is put back, and a two-digit year reads as the nearest
  past one.
Verified in headless Chromium on the local stack: a bulk invite of a managed
child (no email) and a managed teen whose manager had confirmed skipped the
teen with that reason and invited the child through the manager; the
upcoming read asked from today's local date, ordered by id; an import showed
`412345678` as 0412 345 678 and `25/03/90` as 1990-03-25, and marked a
landline and `03/25/1990` invalid with their reasons. `npm run ci` green.
**Upgrade note:** none — app only.

(no migration) **Streaks by week, the directory only when needed, photos signed
once** (2026-10-23, findings 8–10 of the same review):
- `describeStreak` ended a run at any gap other than 6–8 days, so someone
  serving Saturday and Sunday every weekend (or twice a week) never had a
  streak. The run now goes back while services are at most about a week
  apart and counts the weeks it spans. Tested.
- A pending person's page loaded the whole directory (every page, again
  after each save) for pickers that might never open: the manager picker and
  the Scheduling card's Serve-with list, which also used it to name existing
  pairings. `usePersonPairings` now embeds both people's names, and both
  pickers load the directory when opened (`usePeople(enabled)`), with a
  loading line.
- The People page signed photo links for the filtered rows, so every search
  keystroke, filter or sort made a new signing request; it now signs them
  once for the whole list.
Verified in headless Chromium on the local stack: a pending person's page
with a pairing made no directory request and named the paired person; the
manager picker loaded it on opening; typing three letters in the People
search made no signing request after the first. `npm run ci` green.
**Upgrade note:** none — app only.

(no migration) **Backup and restore safety** (2026-10-24, findings 1, 4, 7 and
8 of a `/code-review high` of `src/components src/lib scripts`):
- `restore.sh` loaded the records into the database named on the command line
  but uploaded the files to whatever project the checkout was linked to — run
  from the main checkout (linked to production for the nightly backup), every
  restored file would have gone into production's buckets. It now refuses,
  before writing anything, when the linked ref isn't the one in the
  connection string (direct `db.<ref>.supabase.co` or pooler
  `postgres.<ref>`; `TARGET_REF` for anything else). Drill mode is exempt.
- A failed upload after the records went in left no way to finish: a re-run
  stopped at "target already has N people". `FILES_ONLY=1` skips the records
  (and wants people present) and uploads the files again — `storage cp`
  replaces existing objects (checked locally) — and the failure says so.
- `backup.sh` died if a lookup that only labels the manifest failed (secrets
  list, Vault names, latest migration), costing the night's archive; those
  now read `unknown`. The file list stays strict — it decides what's copied.
- `KEEP=0`, or a non-number, made the prune delete every archive including
  the new one; `backup.sh` now refuses anything but a whole number of at
  least 1, before it starts.
Verified: `KEEP=0` and `KEEP=abc` refused up front with nothing written; a
restore naming another project (direct, pooler and `TARGET_REF`) and one with
an unrecognisable host were refused before connecting; in drill mode against
the local stack a full restore was refused (15 people) and `FILES_ONLY=1`
uploaded the archive's file; a real backup into a scratch folder completed
with every manifest line filled (then deleted). `npm run ci` green.
**Upgrade note:** none — scripts only. Anyone restoring must link the checkout
to the target first, as BACKUPS.md already said; the script now enforces it.

(no migration) **Confirm dialog, unsaved-changes wording, metronome, fetchAll
guard** (2026-10-24, findings 2, 3, 9 and 10 of the same review):
- `ConfirmDialog` with `pending` disabled Cancel but not Escape, which closed
  it mid-delete so a failure never showed beside it. Close requests are now
  ignored while pending, as the disabled Cancel is.
- `useUnsavedChangesWarning`'s default message said "unsaved lyrics
  changes", and the pad-sound page used the default. The default is generic;
  the song page passes its lyrics wording.
- After the metronome's timer was held up (a long render, an audio
  interruption) it scheduled every missed click in the past, which all
  played at once. It now skips them and keeps its place in the bar
  (`missedClicks`, tested).
- `fetchAll` (both copies) ends only on an empty page, so a page function
  that ignored `from`/`to` would loop for ever; more than 100 pages (100,000
  rows) now throws, naming the likely cause. Tested.
Verified in headless Chromium on the local stack: with a team delete held
3 seconds and then failing, Escape left the dialog open, the failure showed
beside it, and Escape closed it once done. `npm run ci` green.
**Upgrade note:** `functions deploy reminders suggest-song` (they bundle the
shared `fetchAll`); otherwise app only.
- [ ] **Open from the same review:** the phone's Back button (popstate) and
  programmatic `navigate()` skip `useUnsavedChangesWarning` — a real fix is
  moving to a data router for `useBlocker`, a task of its own.

(no migration) **Scripts on Windows and spaced paths** (2026-10-24, finding 5
of the same review): `check-edge-functions.mjs` and `build-manual-pdf.mjs`
found the repo with `new URL('..', import.meta.url).pathname`, which keeps
`%20` for a space and gives `/C:/…` on Windows, so `npm run ci` couldn't find
`supabase/functions` there; and the exclusion list (written with `/`) never
matched Windows' `\`-separated relative paths. Both use `fileURLToPath`, and
the exclusions are matched with `/`. Verified: the old and new roots for a
spaced path differ as described; the check found and checked the sources from
a folder with a space in its name (failing only on imports from `src/`, which
the copy left out); `npm run manual:pdf` and `npm run ci` green.
**Upgrade note:** none.

(0071) `person_email_prefs.setlist_emails` **Admins' plan copies, a set-list
preference, teams named in the digest** (2026-10-24):
- **Published plans reach every admin.** `send-plan-notification` also emails
  each active admin who isn't on the plan, subject to their **Published plans**
  preference. The copy says why it came ("the admin's copy") and its button
  opens the plan instead of My schedule (`adminCopyPlanId`). An admin who
  declined is off the plan, so gets the copy.
- **Worship set list preference.** A new box on Email preferences, on by
  default (the column defaults true, so existing people keep receiving it).
  `send-setlist` now honours it before counting the 50-recipient cap, and
  reports `optedOut`, so a send that reached nobody because everyone opted out
  says so rather than going quiet. Recipients are unchanged: only the list in
  Settings → Communications setup. An admin left off it isn't emailed (tried
  adding every admin, then dropped at the user's request).
- **The digest names its teams.** The roster-status intro ends "Counts cover the
  teams you oversee: Worship, Media, Hospitality." — the recipient's teams that
  serve a plan in the window, in team order (all teams for an admin).
- The digest's recipient wording in `_shared/roster-status.ts`, `reminders` and
  `supabase/functions/CLAUDE.md` still said Team Leaders / Viewers (pre-0048);
  now team grants of any level, plus admins.
Verified on the local stack with no Resend key (every send logged as "not
configured" to `email_log`): a published plan without the admin on it logged
the admin alongside the scheduled people, and not once their Published plans
box was off; the set list logged its one listed member and not the admin, and
nothing with that member opted out (`optedOut: 1`); the digest, run through
`runRosterStatus` with Resend stubbed, named all three teams for the admin and
Worship for the three Worship grant holders. The new box saved false and true
through RLS; Deno tests for both template changes. 0071 applied twice clean;
`npm run ci` green. Manual §10.3–10.5 and its screenshot updated.
**Upgrade note:** `db push` (0071) first — `send-setlist` and
`send-plan-notification` read the new column — then `functions deploy
send-plan-notification send-setlist reminders`, then the app. Existing admins
start receiving every published plan; each can switch it off under Published
plans.

(no migration) **"Update email preferences here" in the email footer**
(2026-10-24): under "Sent by LSCroster on behalf of …", every email a
preference covers now links to the person's own page (`prefsUrl()` →
`APP_URL/people/<id>`), where their Email preferences card is. That's the
scheduling request and nudge, the service reminder, the cancellation, the
published plan (admin copies included), the set list and the roster-status
digest. A managed person's email goes to their manager but still links the
managed person's page, which the manager can edit. Invitations, password
resets, account-access notices and the test email have no preference behind
them, so their footers are unchanged (`footer()` takes the link as optional).
Verified: Deno tests for the footer with and without a link and a scheduling
email carrying it; the digest, run through `runRosterStatus` with Resend
stubbed, linked each of its four recipients to their own page;
`check:functions` clean, and `send-requests` (excluded) still shows only its
two existing errors.
**Upgrade note:** `functions deploy send-requests cancel-assignment reminders
send-plan-notification send-setlist` — after 0071's `db push`, as above.

(no migration) **Review of the three email commits** (2026-10-24, `/code-review`,
all ten findings taken):
- **Preferences fail closed.** `fetchEmailPrefs` dropped its query error, so an
  unreadable table — such as a function deployed before 0071, whose column it
  now selects — read as "no rows", every flag on, and emailed everyone who had
  opted out. A failed read now answers every flag off and marks the map
  `unreadable`. `send-requests`, `send-plan-notification` and `send-setlist`
  then stop with "Could not read email preferences, so nothing was sent" (503),
  before any token is minted. A cancellation and the hourly jobs send nothing
  the preferences cover and log why; the jobs retry on their next run.
- **Admin copies:** not to the admin who pressed Publish. Not to an admin
  already sent the plan on behalf of someone they manage (checked against the
  addresses already used — siblings under one manager still get one each).
  Counted apart as `adminCopies`, so the toast reads "Notified 3 people (plus 1
  admin copy)" and "No one scheduled to notify" still shows. The admins'
  lookup runs alongside the assignments read.
- **Set-list toast:** `notActive` joins `optedOut`. With nothing sent and
  nothing failed, the app says "Nobody was emailed — 1 switched it off in their
  email preferences; 1 can't be emailed yet (no active account)" rather than
  blaming everyone's preferences.
- **Digest:** names only teams that add to a number (an unfilled required slot
  or an assignment), not every team serving the service type. It drops "Manage
  which emails you get from your profile.", which the footer link replaces,
  and a dead `${onBehalfOf ? '' : ''}`.
- The plan-notification test checks for the phrase "the admin's copy", not the
  bare word "copy".
Verified on the local stack (no Resend key). A second admin made temporarily:
the publishing admin got no copy; the other admin got one; an admin managing
someone on the plan got only that person's email. The set list reported
`optedOut: 1, notActive: 1`. The digest left out a temporary team with no
positions. Deno tests for the fail-closed read and the "no row means on" case.
**Upgrade note:** as the entry above — 0071 first, then the five functions.
**Deployed 2026-10-24**, with the three entries above: 0071 pushed to
production, `send-requests`, `cancel-assignment`, `reminders`,
`send-plan-notification` and `send-setlist` deployed, then `main` to
`e25c81d`. Docs followed: README (Email), `docs/ACCESS-CONTROL.md` (what
admins receive) and the fail-closed preferences rule in `CLAUDE.md`.

(no migration) **On a phone, the run list moves only after a long-press**
(2026-10-25, the user's report): scrolling a plan on a phone moved songs by
accident — a swipe that started on an item's grip dragged it, because the grip
was `touch-none` (no scrolling from it) and the `PointerSensor` started a drag
after 5 px for a finger as for a mouse. The plan page now has a `MouseSensor`
(5 px, as before) and a `TouchSensor` with `delay: 250, tolerance: 5`, and the
grip is `touch-manipulation` with no text selection or iOS callout. A swipe
over the grip scrolls the page; holding still for a quarter of a second lifts
the item (solid background, ring and shadow), and from then dnd-kit cancels
the page's scroll while it drags. Moving before the hold ends cancels the drag.
USER-MANUAL §"Reordering" says to press and hold on a phone.
Verified in headless Chromium (touch context, 390 × 640, CDP touch events) on a
12-item demo plan: a swipe starting on a grip scrolled the page 323 px and left
the order alone; hold 400 ms then drag moved a song two places with the page
still; a press that wandered 64 px before the hold did nothing; a desktop
mouse drag still moved an item with no hold. The same script against the old
code dragged on the swipe and didn't scroll.
- [x] Other reorderable lists still drag on touch after 5 px: the plan's song
  sequence editor, the lyrics structure editor, service types and their team
  order, and on the Matrix both the order-of-service cell (`MatrixOrderCell`,
  the same plan items) and the team order. Same change if they bite. Done
  2026-10-30 — see "Every list reorders the same way" below.
**Upgrade note:** none — app only.

(no migration) **On a desktop, double-click a run-list row to edit it, and drag
it from anywhere** (2026-10-30, the user's request). The row takes the
`MouseSensor`'s `onMouseDown` and the grip keeps `onTouchStart` and
`onKeyDown`, so a mouse drags the whole row (5 px, as before — a click is
still a click) while a finger still needs the grip and a long-press, and a
swipe over the row scrolls. A double-click opens the edit box only for a fine
pointer (`matchMedia('(pointer: fine)')`); on a phone the pen and the ⋯ menu
stay the way to edit. Presses on the row's own buttons (pen, menu) are theirs,
and so are those inside the actions menu, which React bubbles to the row from
its portal (`fromRow`: the row must contain the target). `pointer-fine:`
gives the row a grab cursor and no text selection, so a double-click doesn't
highlight a word first. USER-MANUAL §6.3 "Editing and reordering".
Verified in headless Chromium on a 12-item demo plan (flipped to draft, then
restored): desktop — drag from the title and from the grip both move it, a
drag starting on the pen moves nothing, double-click opens the edit box with
no text selected, the ⋯ menu's Edit still works; phone (touch context, CDP
touch events) — a long-press on the title moves nothing, a long-press on the
grip moves it, a double tap opens nothing, the pen opens the edit box.
**Review** (2026-10-30, the user's `/code-review`; the user took the
recommendation):
- Only the main button drags: dnd-kit's `MouseSensor` turns away only the right
  button, so a middle-click to autoscroll or paste could move a song.
- A double-click edits when the press itself was a mouse (`pointerType` from
  the row's `onPointerDown`), not when the device's main pointer is fine: an
  iPad with a trackpad now double-clicks, and a finger on a touchscreen laptop
  doesn't. The grab cursor and no-select use `any-pointer-fine:`.
- A note beside `useSensors` says `ItemRow` wires each sensor's listener by
  name, so a new sensor must be wired there too.
- USER-MANUAL §6.3: only songs have the pen — other items edit from ⋯.
Verified: the run-list script again, plus a middle-button drag moving nothing
(12 of 12 passed).
**Upgrade note:** none — app only.

(no migration) **Every list reorders the same way** (2026-10-30, the user's
call, from a survey of the six other lists): one module, `src/lib/reorder.ts`,
holds it — `useReorderSensors()` (mouse after 5 px; a finger after a 250 ms
hold within 5 px; the keyboard on a sortable list) and `useRowDrag(listeners,
{ enabled, onEdit })`, which hands the row the mouse listener and the grip the
touch and keyboard ones, left button only, with presses on the row's own
buttons, links and fields (and its portalled menus) left to them, and a
double-click that edits only when the press was a mouse. `GRIP_CLASS` makes
every grip `touch-manipulation` (no `touch-none`, so a swipe scrolls) with no
selection or iOS callout. No `PointerSensor` is left in the app.
- **Plan run list**: moved onto the module, unchanged in behaviour.
- **Service types**: the card drags from anywhere; double-click edits (the pen
  and ↑ ↓ stay).
- **Required teams** (service type edit box), **Matrix team order**, **Matrix
  order of service** (draft plans): the row drags from anywhere; ↑ ↓ stay on
  the two that have them (the Matrix order of service never had any).
- **Sequence chips** (a plan's song box): the whole chip drags with a mouse.
- **Lyrics editor** (section tabs and the sequence strip): grip only — a
  section's name is its menu trigger, which opens on press and would fight a
  drag — and no keyboard sensor: its drops are found under the pointer
  (`pointerWithin`), which keyboard moves don't have.
- USER-MANUAL: a new §4.6 "Reordering lists" (pad and click is now §4.7, its
  two cross-references updated), pointers from §6.1, §6.3, §6.5, §8.3, a new
  "Moving sections" paragraph in §7.3, and a quick-reference row.
Verified in headless Chromium on the local stack (two throwaway service types,
the 12-item demo plan moved to next week as a draft, one draft plan given the
other type so the Matrix offers Reorder teams; all restored): desktop — each
list moved by dragging its text, a service type opened on double-click, ↑
still worked, a lyrics section moved by its grip; phone — a swipe on a grip
left service types, the Matrix and the lyrics alone, a hold on the grip moved
each, and a hold on a service type's name moved nothing (18 of 18). The run
list's own 12 checks passed again. One harness lesson: after a sideways swipe
the Matrix's next column slides under its sticky first column, so a test hold
there lands on that column — scroll the grid back first.
**Review** (0073, 2026-10-30, the user's `/code-review` of `f0a145c`; findings
checked, the user took the recommendation):
- **Bug:** service types reordered by one `update` per row, sent side by side
  from the browser (against the one-transaction rule), and a card could be
  dragged again while that was saving — two quick drags could interleave into
  a blend of both orders. `reorder_service_types(p_ids)` (0073, security
  invoker, as `reorder_plan_items`) writes the order in one statement, and a
  card can't be dragged while it saves.
- **Regression:** the lyrics editor's grips moved a section with the middle or
  back button — the "main button only" check lived in `useRowDrag`, which grip-
  only lists don't use. It now lives in the sensor (`MainButtonMouseSensor`),
  which also refuses Ctrl, so a Mac's Ctrl+click opens its context menu.
- Escape mid-drag in a dialog (team order, service type, the song box) closed
  the dialog and its unsaved edits: `keepOpenWhileDragging` on the dialog's
  `onEscapeKeyDown` lets the drag cancel instead.
- The grip is one component, `ReorderGrip`, with a touch target reaching 6 px
  past its icon — the Matrix order and sequence-chip grips were 12–18 px.
- A double-click on the grip no longer edits; a pen's double-click does. The
  row's own controls are matched only inside the row, and now include
  `label`, `summary`, `[role=button]`, `[role=menuitem]` and editable text.
- Read-only lists (published plans, Matrix columns nobody here can reorder)
  get no sensors, so they add no non-passive `touchmove` listener to the
  window. Sensor options are module constants and the sensor list a fixed
  length; `useRowDrag` reads "can drag" from dnd-kit's `listeners`.
- Not taken: pen *dragging* on a Windows tablet (unverifiable here).
Verified: 14 new checks in headless Chromium — one RPC call per reorder and
the order kept on reload, Ctrl+drag and a grip double-click doing nothing,
Escape mid-drag keeping the dialog and its typed name, a middle-button drag
leaving the lyrics alone, holds just outside the small grips landing on them;
the 18 all-lists and 12 run-list checks again; and at the API, a member's call
to the RPC changes nothing (RLS) and anon's is refused.
**Upgrade note:** `db push` (0073) before the app — the app calls
`reorder_service_types`, which an older database lacks.

(no migration) **The projection API sends the song's sequence** (2026-10-26, the
user's call): `GET …/plans/:id/lyrics` gives every song a `sequence` — the order
it is sung in on this plan, as section names in full ("Verse 1", "Chorus ×2"),
repeats included. `sections` stays the whole song as written, so the operator
can still put up a part the sequence leaves out when the worship leader takes
the song somewhere else on stage. Still `apiVersion: 1` — additive, and no
client is live yet.
- `apiSequence()` (`_shared/lyric-sections.ts`) resolves it server-side, so a
  client only matches strings: every step is exactly a `sections[].label`. Steps
  are matched by section key, the app's `sectionKeyOf` rule (`matchHeader` now
  returns `key`): "Verse" finds "Verse 1", "Chorus" finds "Chorus ×2". A step
  naming no section is dropped; a sequence left with none gives way to the next
  — the plan's (`plan_items.sequence`, 0060), then the pinned lyrics version's
  (0057), then the headings as written, as the Lyrics Sheet keeps the whole song
  rather than print nothing. Empty only for a song with no headings.
- `docs/PROJECTION-API.md`: the field, a new §6.2 (how a client follows it), and
  §6 corrected — sections come in written order, the sequence is the sung order.
  The Bruno request's description names it.
- Deno tests: the port's key agrees with the app's `sectionKeyOf` over the
  header corpus, every emitted label re-parses as itself, and each fallback.
Verified against the local function (`functions serve`, a throwaway key, a plan
published for the test): a plan's own sequence came back as its labels with an
extra closing verse the song's order lacks; a song with none got its saved
order; `['Verse 2', 'Tag']` gave `['Verse 2']` with all five sections still
sent; a stale `['Refrain', 'Bridge']` fell back to the song's order.
**Upgrade note:** `functions deploy projection-api` — no migration, no app
change.

(no migration) **Revoked projection keys wait behind a button** (2026-10-26, the
user's ask): Settings → Projection API listed revoked keys struck through among
the live ones, so the card filled with keys that can never come back. It now
lists only keys in use; **Show revoked keys (N)**, beside Generate key and only
when there are any, opens a "Revoked" list below (`aria-expanded`), and each
revoked row says when it was revoked. With only revoked keys left the card says
"No keys in use — the projection API is unreachable until you generate one."
Not remembered between visits: it opens collapsed. USER-MANUAL (Settings,
Projection API) mentions the button.
Verified in headless Chromium at phone width as the local admin, with one live
and two revoked keys: only the live one listed, "Show revoked keys (2)" opened
both with their revoked dates and closed them again; revoking the live key
through the dialog took it out of the list, showed "No keys in use" and the
count went to (3).
**Upgrade note:** none — app only.

(0072) `projection_request_details` **Why a projection API request failed**
(2026-10-26, discussed with the user first): every answer was already logged to
`projection_api_requests`, but a refusal said nothing about why, a revoked
key's requests were anonymous, a crash wasn't logged at all, nothing was ever
pruned and no screen showed any of it.
- 0072 adds `reason`, `key_prefix`, `method`, `path`, `user_agent` and `detail`
  (length-checked), a time index and a partial index for counting an IP's 401s.
- `projection-api` writes a reason for every answer (`_shared/projection-log.ts`
  `ProjectionReason`): `missing_key`, `malformed_key`, `unknown_key`,
  `revoked_key`, `rate_limited`, `method_not_allowed`, `not_found`,
  `plan_not_found` / `plan_not_published` / `plan_outside_window` (the client
  still gets only `plan_not_found`), `database_error` with a short detail,
  `internal_error`. The key lookup no longer filters on `revoked_at`, so a
  revoked key is refused the same but logged against its `key_id`; a key that
  matches nothing keeps only `keyPrefixOf()` (`lscp_` + up to 6 hex, nothing for
  a credential that isn't ours). `requestLog()` is built before the handler,
  and `Deno.serve` catches a throw and logs it. A failed key lookup now answers
  500 `database_error` rather than a misleading 401.
- Refusals are written at most 20 a minute per IP (`refusalCapReached`), since
  keyless requests are never rate-limited; over the cap they are answered, not
  logged.
- The hourly `reminders` pass prunes (`pruneProjectionRequests`), except on an
  admin's single-job "send now": failures after 90 days, successes (the CCLI
  trail) after 365; a failed prune is logged and never blocks the emails.
- Settings → Projection API → **View request log** (`/settings/projection-log`,
  admin-only): the last 30 days, newest first, "Show only failures" on by
  default and filtered in the query (a polling device would otherwise push the
  failures out of the newest 200), a two-number summary, and per row the time,
  the reason in words, the status, the key's label (or "lscp_…  (unknown key)"),
  method + path, IP · user agent, and any detail.
- `docs/PROJECTION-API.md` §7: `internal_error`, and what LSCroster records
  about a client's requests (with a nudge to send a meaningful `User-Agent`);
  USER-MANUAL (Settings, Projection API); `supabase/functions/CLAUDE.md`.
Verified on the local stack (migration applied, then re-run: every statement
skipped). Against the served function, one request per reason came back with
its documented status and logged as expected — the pasted non-key kept no
prefix, `lscp_abc` and an unknown key kept theirs, the revoked key was named,
the draft and the out-of-window plan were told apart; 25 keyless requests from
one address were all answered and 20 logged. The real prune against the local
database removed a 100-day failure and a 400-day success and kept an 80-day
failure and a 300-day success. In headless Chromium at phone width the card's
link opened the page with every reason in words and no sideways scroll; a
member was sent away. RLS probed with JWTs: a member and anon read 0 rows, the
admin all of them, and every signed-in insert is refused (only the function's
service role writes). Deno tests for `keyPrefixOf`, `clip` and the cutoffs.
**Upgrade note:** `db push` (0072) first, then `functions deploy projection-api
reminders`, then the app. A function deployed before 0072 would fail every log
insert (the columns don't exist) — it still answers, the log just misses those
rows — so keep the order.

(no migration) **Review of the day's three commits** (2026-10-26, `/code-review`
of `1231053..934d19e`; findings checked against the code, the user took the
recommendation):
- **Revoke toast off a race.** The toast hung off the row's `mutate()`
  callbacks, and since revoked keys are hidden the refetch unmounts that row;
  TanStack drops an unmounted caller's callbacks. The review said the toast was
  lost — it wasn't (the committed code still showed it in Chromium: the
  callbacks run before React commits the unmount), but that is scheduling, not
  a guarantee, so it is now `mutateAsync().then`.
- **Sequence matches the Lyrics Sheet.** `apiSequence(sections, sequence)` takes
  the one sequence the sheet reads (`plan ?? lyrics version's`); one that
  matches none gives the whole song as written, as the sheet prints it — before,
  it fell to the saved sequence, which could drop a bridge the sheet showed.
- **Repeat counts kept.** A step takes the section with exactly its label
  before the first of its key, so "Chorus ×2" names `[Chorus x2]`, not an
  earlier `[Chorus]`.
- **Plan reasons from one query.** The lyrics endpoint reads the plan by id and
  judges published / in the window in code; the second lookup, which ignored its
  error and logged a hiccup as `plan_not_found`, is gone.
- **Overall refusal cap.** `REFUSED_PER_MINUTE` (100) beside the per-IP 20: the
  IP is the first `X-Forwarded-For` entry, which a caller can forge, so a
  scanner rotating it slipped the per-IP cap.
- **Log page:** a failed count says so instead of showing "–".
- Not taken: refusals cost a count before their insert (cheap, indexed); the log
  shows browser time, as every page does — the app has no church-timezone
  display yet, which is its own change.
Verified on the local stack: Deno tests for the exact-label and out-of-date
cases (9 pass); against the served function the draft, the out-of-window and a
missing plan logged `plan_not_published`, `plan_outside_window` and
`plan_not_found`, a published plan with the stale sequence `['Refrain']` sent
the whole song, and 110 keyless requests each claiming a different address
logged 100; in Chromium, revoking a key took it off the list with its toast, on
the new code and the old.
**Upgrade note:** `functions deploy projection-api` — no migration.

(no migration) **Second review, of `1e4ae5b`** (2026-10-26, the user's
`/code-review`; findings checked, the user took the recommendation):
- **A flood could hide revoked keys.** The overall cap counted every refusal,
  so 100 keyless requests a minute stopped a revoked key's refusals being
  logged — the ones the log is for. `refusalCapReached(admin, ip, keyId)` now
  caps a revoked key's refusals per key (`REFUSED_PER_KEY_PER_MINUTE`, 20) and
  counts the per-IP and overall caps only over refusals naming no known key.
- **Known limit, documented, not fixed:** each cap counts then inserts with
  nothing between, so a burst arriving at once overshoots (110 requests sent 10
  at a time logged 105). Exact would need a locking database function.
- **Revoke checks it happened.** The update asks for its row back
  (`.select('id')`) and throws when none comes: RLS refuses by changing nothing,
  and the toast said the key was revoked. Older than today, found by the same
  review.
- Docs: a repeat count no heading carries ("Chorus ×3") falls back to the first
  section of its name, which `PROJECTION-API.md` §6.2 had overclaimed (and a
  Deno test now pins); the cap comment at the call site; one-branch-per-reason
  plan check; "Couldn't load the counts."; `supabase/functions/CLAUDE.md`
  rewrapped to the house width.
Verified on the local stack: after 110 keyless refusals had filled the overall
cap, 25 from the revoked key logged 20; a member's revoke, sent as the hook
sends it, came back `[]` with HTTP 200 and the key stayed live — the case the
hook now reports as an error. 85 Deno tests pass.
**Upgrade note:** `functions deploy projection-api` — no migration.

(no migration) **Projection sections each once; chord-only rows keep their
chords** (2026-10-26, the user's ask and bug report; still `apiVersion: 1`, no
client live):
- `sections` sent a chorus written out three times three times. It now sends
  `uniqueSections(written)`: a labelled section repeating one already kept —
  same key ("Verse" = "Verse 1"), same words and chords, or a bare cue — is left
  out, by the Lyrics Sheet's own rule (`withoutRepeatedSections`), ported as
  `sectionContent` / `sameSection` into `_shared/lyric-sections.ts` with a
  parity test against the app's. The `sequence` is still read from the song as
  written, so it keeps the repeats; a step whose section was dropped is named by
  the first of its key, so every name sent has a section sent.
- **Bug:** a row with chords and no words — an intro written as bars — was
  dropped with the blank lyric lines, taking its chords with it. A row is now
  dropped only when the lyric and every layer are blank on it; it comes back as
  `""` in `lines` beside its chords. The same test splits headerless stanzas.
- `PROJECTION-API.md` §5, §6, §6.1, §6.2: each section once, `""` lines, and
  that two *different* sections under one heading (two verses both "Verse")
  share a label a lookup can't tell apart — the song page's "number the
  headings" fixes that in the song.
Verified: 16 Deno tests in `lyric-sections.test.ts`; and over the local songs,
10,000 Reasons (chorus written three times) went out as Chorus | Verse 1 |
Verse 2 with its sequence Chorus | Verse 1 | Chorus | Verse 2 | Chorus, and No
One Like The Lord's Intro and Outro came back with their bars in the chords
layer.
- [ ] **39 of Life Sanctuary's 146 songs** (production, 2026-10-26) give two
  or more *different* sections one heading — mostly a second "Chorus" whose
  words or chords differ — so a client looking a sequence step up by name
  finds only the first. The app's own `sharedHeadingConflicts` flags exactly
  the same 39, so each already shows the song page's "number the headings"
  warning; numbering them there fixes the projection too. **Decided (user,
  2026-10-26):** the user renumbers the 39 arrangements by hand on their song
  pages; the API stays as it is. Medleys number straight through — a song's
  Verse 1 may be the medley's Verse 4 — so they need nothing special. Re-run
  the read-only scan afterwards to confirm none are left.
**Upgrade note:** `functions deploy projection-api` — no migration.

(no migration) **Review of the sections-once change** (2026-10-26, the user's
`/code-review` of `6860f53`/`20ffc73`; findings checked, the user took the
recommendation):
- `uniqueSections` + a second pass in `apiSequence` became one
  `sectionsOnce(written)` → `{ sections, sentLabels }`, built once per song and
  handed to `apiSequence(written, sequence, once)`. `sentLabels[i]` is the label
  of the section sent for written section `i` — itself or the one it repeats —
  so a step on a dropped repeat is named by *that* section, not the first of
  its key ("Chorus" / "Chorus 1" / a "Chorus x2" repeating "Chorus 1").
- **Chords borrowed:** a repeat carrying chords the kept copy lacks lends them —
  the first one's place sends the chorded copy's lines and layers (the Lyrics
  Sheet keeps the bare first; the projection's chord view needs them).
- **Cues give way:** a heading over nothing is dropped whenever the song writes
  that section out anywhere, even later, so a name never finds an empty slide;
  one never written out is still sent once.
- Stale words fixed: `lines` (the type and the handler comment) can hold `""`;
  `apiSequence`'s header no longer says `sections` is the song as written;
  `contentParts` ported as the app has it.
- **Documented, not changed:** without headings, a chord row on a stanza's
  separator holds the two stanzas together (`PROJECTION-API.md` §6) — a row
  can't be both a break and content. Not taken: a blank row inside one copy of
  a section and not the other can split app and API on "same section".
Verified: 19 Deno tests in `lyric-sections.test.ts` (chords lent, cue giving
way and kept, the repeat-naming case); over production's 146 songs, 980
written sections went out as 832, no sequence name lacked a section, no empty
section was sent for a heading written out, and 57 songs now deliver
chord-only rows.
**Upgrade note:** `functions deploy projection-api` — no migration.

(no migration) **Standardise headings** (2026-10-27, the user's request): a
song's headings come typed every which way — `[Verse 1]`, `Verse1`, `VERSE 2:`,
`Chorus (2x)` — and read the same to the app, but not to a person. When any
heading isn't in the standard form, a note under the lyrics editor (laid out as
the "Number them" one, in neutral colours since nothing is wrong) shows one,
e.g. `[VERSE 1]:` → `Verse 1`, with a **Standardise headings** button. The
form: the section name in title case (`Pre-Chorus`), then its number or letter
and any repeat count as `x2`, one space apart, no brackets or colon
(`standardHeadingLine`). `standardiseHeadingLayers` rewrites the heading rows of
the base and the same rows of any layer that repeats a heading there; nothing
else moves, so the line count holds. The parsed label is unchanged, so saved
sequences, plans and the projection API see no difference. Unsaved until **Save
changes**, like "Number them". A bare `Chorus` stays bare — numbering is the
other button's job. USER-MANUAL §7.3 "Tidy headings".
Verified: unit tests for the forms and for label stability; on the local stack
at phone width, `[VERSE 1]:` became `Verse 1` with the sequence strip unchanged
and the note gone. Over production's 146 arrangements (read-only, yesterday's
export), 66 would show the note — 484 headings, mostly bracketed (`[Chorus]`
151, `[Verse n]` 112, `[Bridge]` 50).
**Review** (2026-10-28, the user's `/code-review`; findings checked, the user took
the recommendation):
- The note under the lyrics came from the base only, so a Chord or Native pane
  repeating `[VERSE 1]:` beside a tidy `Verse 1` never raised it, and a heading
  untidy only by a stray space read "Verse 1 → Verse 1". One helper,
  `headingRewrites`, now lists every heading row in every pane;
  `untidyHeadings` (the note) skips space-only differences and
  `standardiseHeadingLayers` (the button) applies them all, spaces included.
- Projection `sectionsOnce`, two lending bugs (none of production's 146 songs
  hits either today — the read-only check gave the same 984 → 835 sections
  before and after): once a chorus was lent chords, later copies were compared
  with the lent copy instead of the one written, so bare / `[1][4]` / `[6m][5]`
  went out as two "Chorus" sections where the Lyrics Sheet shows one. And
  lending swapped in the whole chorded copy, dropping a native or meaning layer
  only the first copy had. Now `lendChords` keeps that layer when the rows pair
  up, and when they don't it leaves the first copy as written — the words in
  both languages matter more on the screen than the chords. Stale comments
  (`uniqueSections`, "a port of") fixed, the cue branch untangled.
- Not taken: "Number them" keeping the typed form (`[CHORUS]` → `[CHORUS 2]` —
  that heading already showed the note); the brackets' Ultimate Guitar
  compatibility (the user asked for `Verse 1`); a heading over native-only rows
  read as a cue (the base must be Latin, and the sheet reads it the same way).
**Upgrade note:** `functions deploy projection-api` — no migration.

(no migration) **A plan's song link opens its arrangement** (2026-10-30, the
user's request): the edit box's "Linked to" line linked each song of a medley
to that song's page, which opens on the song's Default — not the medley the
plan uses. It is now one link, "Song A / Song B (Medley)", to
`arrangementPath()`: the first song's page with `?arrangement=<id>`. The song
page opens that arrangement's tab (an id it doesn't list falls back to the
Default, as before), scrolls the Arrangements card into view — on a phone it
sits below the song's details — and keeps the parameter out of Back to the
song list. A plain song link still opens on the Default. USER-MANUAL §6.3
says where the link goes.
Verified on the local stack at phone width with a throwaway two-song medley on
a draft plan: one link, the medley's tab selected and in view, Back to
`/songs`; the plain song page still on the Default. Medley removed afterwards.
**Review** (2026-10-30, the user's `/code-review`; findings checked, the user
took the recommendation):
- **Bug:** with the song already cached, the card mounted in the navigation's
  own commit, scrolled itself into view — and the layout's scroll-to-top, a
  parent effect, ran next and undid it (the first check passed only on a cold
  cache). The link then ended `#arrangements` and the layout skipped any
  address with a `#` — replaced in the second review below.
- The request is one-shot: settled once the list has the arrangement (or a
  fetch in flight can't bring it), then `?arrangement=…` is replaced out of the
  address, so coming Back doesn't force the plan's tab over the one the person
  moved to, and a later refetch can't switch tabs under unsaved lyrics. An
  arrangement the song no longer has says so.
- A Default links to the plain song page again, opening at the top.
- Not taken: the item dialog's unsaved edits lost on following the link (as
  before); the card not following a change of song while mounted (no
  song-to-song link exists); component tests (no component-test setup).
Verified on the local stack at phone width: with the song cached, the card
landed 64 px down (under the header); the address dropped the parameter; Back
and Forward kept the Default; a missing id showed the notice; a Default item
linked to `/songs/<id>`.
**Second review** (2026-10-30, the user's `/code-review` of the three commits;
findings checked, the user took the recommendation — the run-list half is under
the double-click entry):
- **Bug:** the `#` skip left a song page that didn't scroll itself (arrangement
  gone, song missing, still loading) at the plan's old offset. Fixed at the
  cause: the layout's scroll-to-top is a `useLayoutEffect`, which runs before
  any page's own effects, so a page that scrolls itself wins and every other
  page opens at the top. The `#` special case and `#arrangements` are gone.
- Until settled the tab no longer follows the data: the plan's arrangement
  opens only if the person hasn't picked a tab or typed while the list loaded.
  A refetch that *failed* proves nothing — no "not linked any more" notice, and
  the request stays in the address so a reload asks again.
- Comment fixed: dropping the request doesn't make a reload remember the tab;
  the page opens on the Default.
- Not taken: `useSearchParams` for the request — its setter changes identity
  with the address, which would replay the scroll and notice.
Verified on the local stack at phone width: with the song cached the card
landed under the header (scrollY 816); a missing arrangement reached from a
plan scrolled to 2311 px opened the song page at the top with the notice.
**Upgrade note:** none — app only.

(no migration, in progress) **User manual** (2026-10-03): `docs/USER-MANUAL.md`
— a fill-in skeleton modelled on an external field manual's structure (cover,
notice, contents, "If you want… go to" quick ref, numbered chapters + decimal
subsections, step-by-step "Common tasks" playbooks, appendix: glossary / roles /
troubleshooting / document control), adapted to LSCroster's features and three
roles. Authoring notes in the file cover screenshot embedding, callouts,
cross-refs, the target look & feel (dark cover + header/footer bands, white
pages, bordered tables, floated figures, callouts) in LSCroster's indigo accent,
and rendering to PDF/HTML (Pandoc or a CSS file). Screenshots live in
`docs/screenshots/manual/`.
- [x] **First full draft** (2026-10-03): every chapter and appendix written from
  the code (UI strings, guards, Edge Functions, `docs/ACCESS-CONTROL.md`), not
  from memory; the five existing shots in `docs/screenshots/` embedded as
  Figures 4.2, 6.3, 8.3, 9.1 and 14.1. Role tags moved off headings so anchors
  stay short; every in-file link checked. Describes 1.0.4 + unreleased `main`.
- [x] **Front matter reordered** (2026-10-04, the user's layout): About this
  manual (was "Notice"), Licence and warranty disclaimer (copyright line, a plain
  GPLv3 summary, sections 15–16 verbatim), How this manual is organised, If you
  want… go to, then Contents. `manual:pdf` now prints the generated contents
  where `## Contents` sits in the Markdown, and finds page numbers by tagging
  headings with out-of-flow tokens in the first print (order-independent).
  Appendix F renamed "Updating this manual" (it no longer echoes the opening).
- [x] **Australian English sweep** (2026-10-04): every tracked doc and source
  file scanned for US spellings. Changed only what people read — prose, comments,
  on-screen and test strings: licence (noun), "Unlabelled" sections, towards,
  modernisation, colour, artefacts. **Meter** stays for musical time — Australian
  English keeps *metre* for distance only (the user's correction; a brief
  "Metre" rename on the song page, manual and API was reverted the same day).
  Deliberately unchanged: identifiers and wire names (`kind: 'unlabeled'`,
  `summarizeUsage`), CSS/DOM/HTTP terms, proper nouns ("Planning Center", "GNU
  General Public License", the `LICENSE` file), applied migrations and the
  CLI-generated `supabase/config.toml`.
- [x] **Projection API `unauthorized` → `unauthorised`** (2026-10-04): the 401
  error code renamed in place within `apiVersion: 1`, the user's call — no
  projection client is live and LSCroster is still in testing. Recorded as a
  one-off exception in PROJECTION-API.md §10. The song field stays `meter`. The
  `reminders` cron function's 401 message became "Unauthorised" too.
  **Upgrade note:** an instance with its own projection client must expect
  `unauthorised`; `functions deploy projection-api reminders` before the push.
- [x] The user's review of the draft (done 2027-01-02).
- [x] **Screenshots** (2026-10-05): 13 new figures in `docs/screenshots/manual/`
  (the seven marked shots plus New plan, Publish with errors, the rule builder,
  Email preferences and both notice board cards) and `dashboard.png` re-shot with
  the notice board, all from a throwaway demo stack — see
  `docs/screenshots/manual/README.md`. The Email preferences and Communications
  setup text no longer say "Team Leaders, Team Viewers" (pre-0048 wording); the
  digest goes to everyone with team access, and admins.
- [x] **Branded PDF** (2026-10-04): `npm run manual:pdf`
  (`scripts/build-manual-pdf.mjs`) renders the Markdown with `marked` and prints
  it with headless Chromium (`playwright-core`, devDependencies only — the app
  never loads them): dark cover (the user chose it over a light one; `--cover=light`
  keeps the alternative), contents with page numbers, chapter openers, dark
  header/footer bands, Geist + the indigo tokens. Cover and body are printed
  separately (the bands can't skip page 1) and joined with `pdf-lib`. Needs
  `npx playwright-core install chromium` once. Output goes to the gitignored
  `manual-pdf/`.
- [x] **Clickable links in the PDF** (2026-10-04): the first build joined cover
  and body with poppler's `pdfunite`, which keeps link annotations but drops the
  catalogue's `/Dests` table they point into — so all 130 internal links (the
  contents and every §x.y cross-reference) were dead; only the GPL web link
  worked. `pdf-lib` now inserts the cover into the body document itself, so the
  table survives, and the same table gives each heading's page for the contents
  (the contents links to them all) — no `pdftotext`, no marker tokens, and
  **poppler-utils is no longer needed** (one npm devDependency in, one apt package
  out, the user's call). The build refuses to write a PDF with no link targets.
  Verified: 131/131 links resolve; contents numbers match the landing pages.
- [x] Authoring notes dropped (2027-01-02); what the PDF build relies on in the
  Markdown is now in `scripts/build-manual-pdf.mjs`.

(no migration) **Hover tooltips everywhere else**, finishing the pass that began
on Services/Matrix/Plan: the song page, then People, Scheduling, the rest of
Services, Settings and the app shell — icon-only controls, the People select-all
and row checkboxes, drag handles, switches, and labels whose consequence isn't
obvious (Archive, Revoke, Go). Buttons whose visible text already explains them
were deliberately left alone. One trap worth remembering: the wrapper-span trick
for disabled buttons must **not** be used on a `DropdownMenuTrigger asChild` —
Slot puts the trigger's props on the span, and with the button's pointer events
off the click falls through and opens an empty menu. The layer buttons' "this
layer has text" dot is now the accent colour rather than the button's own text
colour, which had it reading grey until pressed. Shipped in **`v1.0.3`**.

(no migration) **CI runs the test suite.** `npm test` joins lint, typecheck and
build in `.github/workflows/ci.yml`, and the actions are on v5. The repo also
pins line endings (`.gitattributes`, `* text=auto eol=lf`) after a Syncthing
round trip between Windows and Linux produced a 92-file phantom CRLF diff.
Shipped in **`v1.0.3`**.

**Upgrade note (0023 — per-team access grants):** management is no longer
global. After `db push`, an existing global **Leader** keeps governance (create
teams, appoint Team Leaders/Viewers on any team) and broad read, but can no
longer edit a team's positions/members/assignments unless appointed that team's
**Team Leader**. Admins are unaffected. No data migration needed — appoint Team
Leaders via each team's page.

---

## Phase 0 — Foundation & deployment pipeline

**Goal:** an empty but deployed, sign-in-able app. Prove the whole pipeline (GitHub → CI →
Vercel, Supabase migrations) before writing features.

### Deliverables
- [x] GitHub repo `lscroster` with GPLv3 licence, README stub, `.gitignore`, `.env.example`
- [x] Vite + React + TS (strict) scaffold; Tailwind + shadcn/ui installed; base theme (light/dark)
- [x] App shell: responsive sidebar/topbar layout, route placeholders for People / Services / My Schedule / Settings
- [x] Supabase project (Sydney region) created and linked; local stack runs via `supabase start`
- [x] Migration 0001: `church_settings` (single row: name, logo_url, timezone, email_from_name), `people` (with `role app_role`, nullable `auth_user_id`), `updated_at` trigger, RLS on both
- [x] Supabase Auth configured: email+password, public signups **disabled**
- [x] Sign-in page, session handling, protected routes, sign-out
- [x] First-run setup wizard: if `church_settings` empty → create church + first admin (bootstrap path for new instances)
- [x] `send-email` Edge Function wrapping Resend + one test template; secrets set
- [x] GitHub Actions: lint, typecheck, build on PR; Vercel connected to `main`
- [x] `npm run db:types` generating `src/types/database.ts`

### Acceptance criteria
- Fresh clone + SETUP steps → working instance in under 30 minutes (note actual time; this is the distribution benchmark).
- The user can sign in as admin on the production URL from their phone.
- A test email lands in an inbox via the Edge Function.

---

## Phase 1 — People module

**Goal:** the church directory and the permission system everything else hangs off.

### Data model
- `people` (exists from Phase 0): first/last name, email, phone, photo_url, birthday (optional), status (`active|inactive`), role, notes
- `invitations`: person_id, token, expires_at, accepted_at

### Deliverables
- [x] People list: search, filter by status/role/team, sort; fast on 200+ records; mobile-friendly cards _(team filter arrives with teams in Phase 3)_
- [x] Person profile page: details, photo upload (Supabase Storage, private bucket, signed URLs), edit
- [x] Create person (no login required — a person is just a record until invited)
- [x] Invite flow: admin sends invitation email → person sets password → `auth_user_id` linked; resend/revoke invitations
- [x] CSV import with column mapping, preview and duplicate detection (match on email)
- [x] Roles & permissions enforced end-to-end: RLS policies + UI gating for admin/leader/member
- [x] Members can edit their own contact details and photo
- [x] Settings → Users page: change roles, deactivate people
- [x] Soft-archive (status `inactive`) instead of delete; hard delete admin-only with confirmation

### Acceptance criteria
- Real LSC congregation imported via CSV.
- A member-level account can see the directory appropriately but cannot edit others or reach admin pages (verified at the API level, not just hidden buttons).
- An invited person can go from email → signed in on a phone in under 2 minutes.

---

## Phase 2 — Services planning core

**Goal:** replicate the heart of Planning Center Services: service types, dated plans, a
drag-and-drop order of service, and a song library.

### Data model
- `service_types`: name, default_start_time, sort_order
- `plans`: service_type_id, date, title (optional), status (`draft|published`), notes
- `plan_items`: plan_id, sort_order, kind (`header|song|item`), title, song_id (nullable), key_override, length_seconds, description
- `songs`: title, author, ccli_number, tags[], lyrics/chord text (optional), status (key/bpm moved to `song_arrangements` in #24)
- `song_arrangements`: song_id, name, song_key, bpm, meter, is_default, sort_order (#24)
- `song_attachments`: song_id, storage_path, label (chart, mp3, etc.)
- `plan_templates` + `plan_template_items`

### Deliverables
- [x] Service types CRUD (Settings)
- [x] Plans index: upcoming/past per service type, create plan for a date, duplicate a previous plan
- [x] Plan page: order of service with dnd-kit reordering; add header/song/item; per-item length; running clock with computed start times from service start
- [x] Song library: CRUD, search by title/author/CCLI, tags, default key; per-plan key override
- [x] Song attachments: upload/download via Storage (private bucket, signed URLs)
- [x] "Last scheduled" shown on songs (avoid repeating songs week to week)
- [x] Plan templates: save plan as template, create plan from template
- [x] Draft vs published: members only see published plans
- [x] Print-friendly run sheet view (clean CSS print stylesheet)

### Acceptance criteria
- A full LSC Sunday service can be planned start-to-finish, reordered by drag, and printed as a run sheet.
- Times auto-recalculate correctly when items are reordered or resized.
- Leaders can do all of the above; members see published plans read-only.

---

## Phase 3 — Scheduling, rostering & email

**Goal:** the rostering engine — the reason the app exists. Teams, positions, requests,
blockouts, and email accept/decline.

### Data model
- `teams`: name, service_type_id (nullable = all), sort_order
- `positions`: team_id, name, sort_order
- `team_members`: team_id, person_id; fillable positions via `team_member_positions`
- `plan_assignments`: plan_id, person_id, team_id, position_id, status (`pending|confirmed|declined`), token, responded_at, notified_at
- `blockout_dates`: person_id, start_date, end_date, reason (optional)

### Deliverables
- [x] Teams & positions CRUD; manage team membership from team page and from person profile
- [x] Scheduling panel on the plan page: schedule people into positions; warn on blockout conflicts and double-booking the same person on the same date
- [x] Blockouts: members add their own; leaders see them when scheduling; calendar-style picker
- [x] Scheduling request emails (Resend): plan details + **Accept / Decline** buttons using signed single-use token links — no login required
- [x] `respond-to-request` Edge Function: validates token, updates status, shows a friendly confirmation page; decline asks for an optional reason
- [x] In-app responses too: **My Schedule** page listing pending requests and upcoming confirmed dates
- [x] Status visible at a glance on the plan (pending/confirmed/declined colour coding); one-click "find replacement" re-request flow
- [x] Reminder emails via pg_cron → Edge Function: nudge unanswered requests (e.g. after 3 days) and remind confirmed people a configurable number of days before the service
- [x] Email log table for troubleshooting delivery

### Acceptance criteria
- End-to-end on real users: leader schedules a team → members get emails → accept/decline from a phone without logging in → plan updates live.
- Blockout conflicts are impossible to miss when scheduling.
- Reminder emails fire correctly in the church timezone.
- **This phase makes the app daily-driver ready for LSC. Run it in parallel with the old process for 2–4 weeks before switching over.**

---

## Phase 4 — Polish & power features

**Goal:** quality-of-life features that make it feel like a mature product.

### Deliverables
- [x] Matrix view: weeks × positions grid across upcoming plans, with inline scheduling
- [x] Recurring plan creation (e.g. generate next 8 Sundays from a template)
- [x] Multiple times per plan (rehearsal + service times) shown in emails and My Schedule
- [x] Plan attachments (files on plans, not just songs)
- [x] Dashboard/home: this week's plan, my pending requests, my upcoming dates
- [x] PDF export of run sheet
- [x] Song usage reports (frequency, last played, by service type)
- [x] Performance pass: route code-splitting, query caching review, image sizes; instant-feel navigation _(initial bundle 1,085 kB → 381 kB; pages lazy-load; jsPDF only loads on demand)_
- [x] Mobile UX pass on the top flows; PWA manifest + icons (installable; positions the codebase for the future native apps)
- [x] Accessibility pass (keyboard, focus states, contrast) _(dialog descriptions added; Lighthouse accessibility 98)_

### Acceptance criteria
- [x] Worship pastor can roster a month in one sitting via the matrix view. _(confirmed on prod)_
- [x] Lighthouse: 90+ performance and accessibility on key pages. _(accessibility 98 ✓; performance 64 — closed as won't-chase, see the note at the top of this file)_

---

## Phase 5 — Distribution to other churches

**Goal:** any reasonably technical person at another church can stand up their own instance.

### Deliverables
- [x] `docs/SETUP.md`: step-by-step — fork repo → create Supabase project → run migrations (`supabase db push`) → deploy functions → Vercel → secrets + Vault → auth lockdown → first-run wizard → Resend domain → optional demo data → verification checklist + troubleshooting, with screenshots
- [x] "Deploy with Vercel" button in README
- [x] Seed script with demo data (`supabase/seeds/demo-data.sql`, `npm run db:demo`) plus a wipe (`demo-wipe.sql`, `npm run db:demo:wipe`)
- [x] `docs/UPGRADE.md`: pull the tagged release into your fork → `db push` → `functions deploy` → push to `main`; database-first order, rollback, local trial run
- [x] Branding configurable per instance: church name, logo, **accent colour** (migration 0039 `brand_accent`) and address — all via Settings, no code edits
- [x] Resend setup guide including custom domain/DNS/DMARC (SETUP.md step 10)
- [x] Backup guidance — `docs/BACKUPS.md` (what each Supabase plan gives you, `db dump`, storage files, restore, yearly fire drill)
- [x] README: screenshots, feature list, comparison scope vs Planning Center, licence (GPLv3), CI badge, docs index
- [x] Dry run: deploy a second clean instance from the docs alone, timing it; fix every friction point found

### Acceptance criteria
- A second, fully independent instance deployed using only the documentation, in under an hour, with zero code changes.

### Phase 5 notes

**Accent colour (migration 0039 `brand_accent`).** `church_settings.brand_hue`
(smallint 0–360, default 278 = the shipped indigo, so existing instances are
byte-identical after the migration). The whole theme already derived from one
`--brand-hue` oklch variable in `src/index.css`; `src/lib/brand.ts` holds the
presets/clamp/localStorage cache, `src/app/brand-accent.tsx` applies the saved
hue above the router (church_settings is anon-readable, so the sign-in page is
branded too), and `main.tsx` re-applies the cached hue synchronously at boot to
avoid a flash of indigo on every reload. The Settings → Church swatch grid
previews live and reverts on navigate-away if not saved. RLS unchanged:
admin-only write, everyone (incl. anon) reads.

**Demo data.** Every demo row's id starts with `0de00`, which is what makes the
wipe exact — it deletes only demo rows and leaves real data alone. Demo people
have **no email address** on purpose (they can't be invited or emailed by
accident), the songs are public-domain hymns only, and plan dates are computed
relative to `current_date` so the demo always looks current. The rosters are
deliberately clash-free — an out-of-the-box "Double-booked" warning was the
first thing the dry run surfaced.

**`supabase/seed.sql` (local only).** Loads no data — a fresh local stack must
land on the setup wizard, like a new church. It repairs the local DML-grants
quirk (see the gotcha above) and deliberately excludes `people` from the blanket
grant so migration 0024's column-level lock on email/phone/birthday stays
intact; a blanket grant there would mask a real security regression. Seeds never
run against a hosted project.

**Dry run (local, 2026-08-21).** `db reset --local` → wizard on a fresh DB →
demo data → drive the UI. Verified: all 39 migrations apply from scratch; the
`setup` Edge Function creates church + first admin and signs in; demo data loads
and wipes cleanly (idempotent both ways); accent colour persists and RLS holds
(member read ✓, member write ✗, anon write ✗). Friction fixed: the wizard's
church-name placeholder was hard-coded to "Life Sanctuary Church" (now generic)
and the demo roster double-booked two people. Screenshots (dashboard,
plan, matrix, phone respond page, Settings → Church) were captured headlessly
from that demo instance into `docs/screenshots/` — light mode, 2× DPR, demo data
only, so no real person's details are published; `docs/screenshots/README.md`
records the recipe for re-shooting.

**Dry run (second instance, hosted, 2026-08-21).** A genuinely independent
instance — new Supabase project (`lscroster-dryrun`, ap-southeast-2) and new
Vercel project, from a fresh clone at `C:\dev\lscroster-dryrun`, against the
docs alone. **36 minutes wall clock, zero code changes**, so the Phase 5
acceptance criterion holds.

| Step | Time | |
| --- | --- | --- |
| 1 clone + `npm install` | 1m05s | |
| 2 create project | ~40s | `supabase projects create` works as well as the dashboard |
| 3 `link` + `db push` | 12s | all 39 migrations |
| 4 `functions deploy` | 1m30s | 16 functions, **no Docker needed** |
| 5 Vercel | 2m | CLI path; see caveat below |
| 6–7 secrets + Vault | ~1m | |
| 8–9 dashboard toggles + wizard | the user | |

Verified on the new instance: 40 tables all with RLS on, 4 storage buckets, 31
db functions; `/auth/v1/signup` returns `422 signup_disabled`; anon holds only
`church_settings` (demo data present but invisible — `people` refuses at the
grant level, everything else filters to `[]`); demo seed loads, wipes exactly
and reloads on a *hosted* database, not just locally; and the hourly job fired
by itself at the top of the hour — `cron.job_run_details` `succeeded`,
`net._http_response` `200 {"ok":true,"skipped":"outside send hour"}` — proving
the pg_cron → pg_net → function → Vault-secret chain end to end on a project
that was empty an hour earlier. The user then walked step 12 on the live instance —
invite, roster, send a scheduling request and answer it from the emailed link
without logging in — and `email_log` recorded the send as `sent`.

Doc fixes it produced: warn that `npm install`'s vulnerability summary and the
absence of Docker are both fine (step 1); say that a 2026 project shows the key
as `sb_publishable_…` (step 5); add the `job_run_details` query that proves the
cron actually called the function (step 7); add the `signup` curl that proves
sign-ups are shut (step 8); replace "paste into the SQL Editor" with
`db query --linked -f` for demo load and wipe (step 11).

**Caveat, recorded deliberately:** step 5 was done with the Vercel CLI
(`project add` → `link` → env vars → `deploy --prod`), not the documented
"import your fork at vercel.com/new". The git-connected import is stock Vercel
behaviour and is what the LSC instance runs on, but it was not re-exercised
here. `vercel link` also appends `VERCEL_OIDC_TOKEN` to `.env.local` (appends —
it does not clobber).

---

## Releases

Versioned as `v<major>.<minor>.<patch>` git tags; each tag gets a GitHub release
whose notes are mirrored here. Other churches upgrade tag-to-tag —
see `docs/UPGRADE.md`.

| Version | Date | Highlights |
| --- | --- | --- |
| `v1.0.0` | 2026-08-21 | First distributable release. Phase 5: `docs/SETUP.md` / `UPGRADE.md` / `BACKUPS.md`, README rewrite with screenshots, demo data seed + wipe, per-instance accent colour (migration 0039 `brand_accent`). Proven by a second-instance dry run: new Supabase + Vercel projects from the docs alone in 36 minutes, zero code changes. **No action needed by existing instances** — 0039 is additive and defaults to the shipped indigo, so nothing changes appearance or behaviour on upgrade. |
| `v1.0.1` | 2026-08-25 | Version footer at the bottom of Settings, visible to every user: app name, release version, build commit and build date, plus the GPLv3 copyright line. Version is now declared in `package.json` and stamped into the bundle at build time (`vite.config.ts` → `__APP_VERSION__`), with the commit SHA from `VERCEL_GIT_COMMIT_SHA` (Vercel) or `git rev-parse` (local). **No action needed by existing instances** — no migration, no new secret. |
| `v1.0.2` | 2026-08-25 | Fix: the footer's `+` dirty-tree marker fired on every Vercel build (its build steps leave files behind, so `git status --porcelain` is never empty there). It is now computed only outside CI/Vercel, where it means what it says — this bundle came from someone's working tree. **No action needed by existing instances.** |
| `v1.0.3` | 2026-08-28 | Multi-lingual lyrics (migration 0040): each line of a song can carry the original script, an English meaning and chords alongside the singable Latin text, edited in a side-by-side split and toggled per reader. Chords use ChordPro brackets and every lyric surface is proportional; the base text is now required to be Latin script, and pasted songs can be imported straight into the layers. Also: change your own password and reveal any password field, hover tooltips across the whole app, plan Prev/Now/Next fixes, and `npm test` in CI. **Action needed:** `npx supabase db push` (0040) and `npx supabase functions deploy projection-api` **before** the new bundle goes live. Chord lines typed with column alignment want re-typing in brackets. |
| `v1.0.4` | 2026-09-27 | Access control: the global Leader role is now **Coordinator** (0044, rename in place); six **permissions a member can be granted** from their person page — edit order of service, publish, create & delete plans, manage songs, attach plan files, view all plans — held implicitly by admins and coordinators, with **permission templates** and audit entries (0045); Settings → **Deletion safety** switches for people and songs. Optional **AI help** with songs behind `GEMINI_API_KEY` (meaning drafts, transliteration polish/from scratch, tags, section labels). Chords stored as numbers of the key, read in either notation, projection notation per instance (0041); chord-chart import and Worship Together search. Per-plan tempo (0042), song notes (0043), language tags, duplicate-song warning. Archived people out of scheduling; Edge Functions type-checked and tested in CI. **Action needed:** `npx supabase db push` (0041–0045) and `npx supabase functions deploy` (all; two new) **before** the new bundle goes live. Optional new secrets `GEMINI_API_KEY` / `GEMINI_MODEL`. Admins will see Coordinator where they saw Leader. |
| `v1.0.5` | 2026-10-04 | **Team Access**: Team Leader and Team Viewer become one graded grant per team — Viewer / Scheduler / Manager (0048); coordinators now manage and roster every team and can mute rule warnings (0047); people's notes and scheduling preferences are no longer readable by every member (0046). **Notice board** on Home, managed from Settings → Manage notice board — PDFs only (0049). Optional AI **"suggest the next song"** on a plan's Add song box. A full **user manual** (`docs/USER-MANUAL.md`) and `npm run manual:pdf` to build it as a branded PDF. Scripted **backup and restore** for the free plan (`docs/BACKUPS.md`). Fixes: Permissions and Email preferences checkboxes save without locking; saving lyrics is blocked when the lyrics pane is empty but another layer has text; plain-lyrics songs no longer look greyed out; the orphaned Users screen is gone and the Matrix route is guarded. Australian English throughout (lyric sections read "Unlabelled"). **Action needed:** `npx supabase db push` (0046–0049) and `npx supabase functions deploy` (all — `_shared` changed and `suggest-song` is new) **before** the new bundle goes live. Team Leaders become **Managers** and Team Viewers stay **Viewers**; every grant is kept. A projection client that checks the 401 error code must now expect `unauthorised` (was `unauthorized`). Optional new secret `GEMINI_SUGGEST_MODEL`. |
| `v1.1.0` | 2026-10-30 | **Song sequence** saved with the lyrics (0057) and changed per plan as chips (0060); the Lyrics Sheet prints it, with **Long Lyrics** for every repeat, and leaves off sections a plan drops. **One heading, one section**: edited repeats renumbered, **Number them**, **Standardise headings**. Several **reference recordings** per arrangement, picked per plan (0051, 0053). **Pad, key riff and metronome** with per-person sound and click (0054, 0056). Optional AI **song length**. Add song opens the song box with an arrangement dropdown (0052); a pen on each song; "Linked to" opens the arrangement itself. **Reordering the same everywhere** — mouse drags the row, a phone holds the handle, Escape cancels, double-click edits. Admins get every published plan; **Worship set list** email preference (0071); preference links in every email; the digest names its teams. Notice board links (0055). **Projection API** sends `sequence` and each section once; admins read a **request log** (0072). Fixes: multi-row writes in one transaction (0064–0068, 0073); delete warnings and no leftover files (0058); delete audit (0059); failed emails not counted as sent; preferences fail closed; auth, People import/bulk and scheduling review fixes (0069, 0070); explicit Data API grants (0050); people directory read-only (0061); backups cover every bucket, with a failure webhook. **Action needed:** `npx supabase db push` (0050–0073) and `npx supabase functions deploy` (all — `_shared` changed, `estimate-song-length` is new) **before** the new bundle goes live. Turn on **Require current password** in the auth settings (`docs/SETUP.md` step 8). Projection clients get each section once, with `sequence` for the repeats, and `""` lines beside chord-only rows. Admins will start receiving every published plan; on a phone, items move only after a press-and-hold. |
| `v1.1.1` | 2026-12-27 | Fixes for **archived logins**: signing in as an archived person says "Cannot log in at this time. Contact administrator." instead of "Database error querying schema"; accepting an old invitation no longer lets an archived person in; restoring someone puts back a ban an admin had set separately (20261128005804, 20261128010633, 20261128011313). `docs/SETUP.md`: clearer Resend DNS steps, a bare `EMAIL_FROM`, and new-domain spam. New, optional and off by default: host a **public demo site** with one-tap sign-in, lockdown, limits and a nightly reset (`docs/DEMO-SITE.md`). **Action needed:** `npx supabase db push` (three migrations) and `npx supabase functions deploy` (`accept-invitation`, `account-access`, `request-password-reset`) **before** the new bundle goes live. No new secret. |

Anything that needs action from an instance owner on upgrade — a new secret, a
manual step, a behaviour change their team will notice — must be called out in
that release's notes.

**The git tag is the release; `package.json.version` is what the app displays.**
Since v1.0.1 the Settings footer shows the version, so the number has to be in
the tree: Vercel builds from a tagless shallow clone, so `git describe` is not
available at build time. `vite.config.ts` reads `package.json.version` into
`__APP_VERSION__`; the build id beside it is the commit SHA, from
`VERCEL_GIT_COMMIT_SHA` on Vercel or `git rev-parse HEAD` locally (a trailing
`+` means the build came from a dirty working tree). Nothing else reads
`package.json.version` and the app is still never published to npm.

To cut a release: bump `package.json` (and the lockfile's two root `version`
fields) in the release commit, `git tag -a vX.Y.Z` with the same number, push
both, `gh release create`, and mirror the notes into the table above. Keep the
two in step — a tag whose `package.json` says something else makes the footer
lie.

---

## Out of scope (for now — keep the codebase ready, but do not build)

- Native Android/iPhone apps (future separate project; PWA covers the gap)
- Check-ins, Giving, Groups, Registrations (other Planning Center modules)
- SMS notifications, CCLI reporting integration, ProPresenter/streaming integrations
- Multi-tenant SaaS hosting

## Cost guardrails (~50 users)

Supabase free tier, Vercel Hobby and Resend free tier (3,000 emails/month) comfortably cover
launch scale. Revisit only if storage (song attachments) or email volume grows; first paid
step would likely be Supabase Pro for daily backups.
