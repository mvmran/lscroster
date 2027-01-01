# LSCroster

**Open-source worship & service planning for churches** — a self-hosted
alternative to Planning Center **Services**, with a built-in people directory.

Plan your order of service, roster your teams, let people accept or decline from
their phone without logging in, and stop chasing replies in a group chat.

[![CI](https://github.com/mvmran/lscroster/actions/workflows/ci.yml/badge.svg)](https://github.com/mvmran/lscroster/actions/workflows/ci.yml)
[![Latest release](https://img.shields.io/github/v/release/mvmran/lscroster?label=release)](https://github.com/mvmran/lscroster/releases/latest)
[![Licence: GPL v3](https://img.shields.io/badge/licence-GPLv3-blue.svg)](LICENSE)

Each church runs its **own independent instance**: one repository fork, one
[Supabase](https://supabase.com) project, one [Vercel](https://vercel.com)
deployment. No multi-tenancy, no SaaS, no per-seat pricing — your data sits in
your own database, comfortably inside the free tiers for a typical congregation
(~50 users, roughly $0/month).

**→ [Set up your own instance](docs/SETUP.md)** (about 45 minutes, no coding)

[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2Fmvmran%2Flscroster&env=VITE_SUPABASE_URL,VITE_SUPABASE_ANON_KEY&envDescription=Your%20Supabase%20project%20URL%20and%20anon%20key&envLink=https%3A%2F%2Fgithub.com%2Fmvmran%2Flscroster%2Fblob%2Fmain%2Fdocs%2FSETUP.md&project-name=lscroster&repository-name=lscroster)

The button handles the hosting half. Create your Supabase project and run the
migrations first — [SETUP.md](docs/SETUP.md) walks through both halves in order.

---

## What it does

**Services**
- Service types (e.g. "Sunday 10am") and dated plans, with recurring plan
  generation — create the next eight Sundays in one go
- Drag-and-drop order of service: headers, songs and items with durations and a
  running clock — drag with a mouse, or press and hold on a phone so a swipe
  still scrolls
- Multiple times per plan (rehearsal + service), shown in emails and My Schedule
- Print-ready run sheet and PDF export; lyrics sheets for the band
- Plan attachments and notes; draft vs published, so nobody sees a half-built plan

**Songs**
- Song library with authors, CCLI numbers, copyright, tags and usage reports
  (frequency, last played, by service type)
- Arrangements per song — key, BPM, meter, versioned lyrics and several
  reference recordings, each plan picking the one it follows
- A song's sequence — the order it is sung — saved with its lyrics and changed
  per plan; the Lyrics Sheet prints it, each section once or written out in full
- Section headings kept tidy: number the sections that share a heading, or put
  every heading in one form (`Verse 1`, `Chorus`), in one click
- Medleys: one arrangement spanning several songs, counted for every song it
  contains
- Multi-lingual songs: alongside the singable lyrics, each line can carry the
  original script (Malayalam, Hindi …), an English meaning and chords, edited in
  a side-by-side split and shown or hidden per reader
- Import a pasted song straight into those layers, in whichever form the chord
  site published it: ChordPro brackets (`[G]Amazing [C]grace`), a ChordPro file
  with its own `{title}`/`{key}`/`{comment}` header, or chords written in a row
  above the words — the column each one sits at says which syllable it belongs
  to, and it is converted on the way in
- Chords are stored as numbers of the key, so a plan that plays a song in
  another key transposes the chart with it; read either notation at the flick
  of a switch, on screen and in the PDF

**Scheduling**
- Teams, positions, and per-person qualifications with trainee/qualified levels
- Matrix view: weeks × positions across upcoming plans, rostered inline
- Auto-scheduling suggestions that respect qualifications, blockouts, fairness
  and how recently someone served
- Scheduling rules — pairings, exclusions, per-plan minimums, and conditional
  rules ("if a woman leads worship, roster two female vocalists")
- Blockouts: people mark themselves unavailable; the roster respects it
- **Answer without logging in** — the emailed link is the credential, so replies
  actually come back

**Email**
- Scheduling requests, nudges for silence, reminders before the service, a
  publish notification (admins get a copy of every plan) and a daily
  roster-status digest for admins and anyone with access to a team
- A worship set-list email at publish time, laid out like the Word document your
  team already uses
- Additional email addresses per person (a work address, a spouse), each sent its
  own copy; only the primary one signs in
- Per-person email preferences, one box per kind of email — every email they
  cover ends with a link straight to them
- Every send logged, with the delivery result, in Settings → Email delivery

**People & admin**
- People directory that works with or without logins — half a church roll has no
  intention of ever signing in, and that is fine
- Invite-only accounts, roles (admin / coordinator / member), permissions you can
  grant a member, and per-team access as Viewer, Scheduler or Manager
- Managed accounts for people who need someone answering on their behalf
- A notice board on Home — PDFs and links everyone can open, such as the user
  manual, a message of the day or the church wiki, managed from Settings
- Hear a song before you play it: a pad in its key, a I–IV–V–I on keys and a
  metronome, synthesised in the browser — each person picks their own pad sound
  and click volume
- Contact-detail visibility rules, an audit log of who changed what, and a
  read-only Projection API for your projection software, with a log of every
  call and why one was refused ([PROJECTION-API.md](docs/PROJECTION-API.md))

Mobile-first throughout, installable to a phone's home screen, with a dark mode
and an accent colour you pick in Settings.

---

## How it compares to Planning Center

LSCroster deliberately mirrors **Services** and a light slice of **People**. It
is not a Planning Center clone.

| | LSCroster | Planning Center |
| --- | --- | --- |
| Service plans, order of service, songs | ✅ | ✅ |
| Team scheduling, blockouts, email requests | ✅ | ✅ |
| People directory | ✅ lightweight | ✅ full CRM |
| Auto-scheduling with fairness + rules | ✅ | partial |
| Projection API for your own software | ✅ | via integrations |
| Check-ins, Giving, Groups, Registrations | ❌ | ✅ |
| Native mobile apps | ❌ (installable web app) | ✅ |
| SMS notifications, CCLI reporting integration | ❌ | ✅ |
| Your data in your own database | ✅ | ❌ |
| Cost at ~50 users | ~$0/month | paid tiers |

If you need Check-ins or Giving, use Planning Center — it is a good product. If
you want your rosters and plans to be yours, run this.

---

## Screenshots

| | |
| --- | --- |
| ![Dashboard](docs/screenshots/dashboard.png) | ![Plan with order of service](docs/screenshots/plan.png) |
| **Home** — this week's service and your upcoming dates | **A plan** — order of service with a running clock, rosters below |
| ![Scheduling matrix](docs/screenshots/matrix.png) | <img src="docs/screenshots/request-phone.png" alt="Scheduling request on a phone" width="260"> |
| **Matrix** — weeks across, positions down, rostered inline | **A scheduling request** — answered from the emailed link, no login |

---

## Stack

Vite + React + TypeScript · Tailwind CSS + shadcn/ui · TanStack Query ·
React Router · Supabase (Postgres, Auth, Storage, Edge Functions, pg_cron) ·
Resend · Vercel

Everything runs on managed free tiers; there is no server to patch.

---

## Local development

Requires Node 20+ and Docker Desktop.

```bash
npm install
npx supabase start
cp .env.example .env.local   # fill in the URL + anon key printed by supabase start
npm run dev
```

A fresh local database is empty, so the app opens its one-time setup wizard —
the same first-run experience a new church gets. `npm run db:demo` loads a demo
church to click around in.

| Command | Purpose |
| --- | --- |
| `npm run dev` | local dev server |
| `npm run build` | production build |
| `npm run lint` / `npm run typecheck` / `npm test` | checks CI also runs |
| `npm run db:demo` / `npm run db:demo:wipe` | load / remove the demo data |
| `npx supabase db reset --local` | rebuild the local DB from migrations |
| `npx supabase db push` | apply migrations to your linked project |
| `npx supabase functions deploy` | deploy the Edge Functions |

Schema changes are always a new migration file — never a dashboard edit — which
is what makes upgrades safe for every church running a copy.

---

## Documentation

| Guide | |
| --- | --- |
| [SETUP.md](docs/SETUP.md) | stand up your own instance, start to finish |
| [UPGRADE.md](docs/UPGRADE.md) | pull a new release into your fork |
| [BACKUPS.md](docs/BACKUPS.md) | backing up and restoring your data |
| [PROJECTION-API.md](docs/PROJECTION-API.md) | read-only API for projection software |
| [DESIGN.md](docs/DESIGN.md) | why the app is built the way it is |
| [Releases](https://github.com/mvmran/lscroster/releases) | what changed in each version, and anything you must do on upgrade |

---

## Contributing

Issues and pull requests are welcome at
[github.com/mvmran/lscroster](https://github.com/mvmran/lscroster). If you are
running your own instance and hit a rough edge in the setup docs, that is worth
an issue too — the docs are meant to work without a conversation.

## Licence

[GPLv3](LICENSE). Run it, modify it, deploy it for your church; if you distribute
a modified version, share those changes under the same licence.
