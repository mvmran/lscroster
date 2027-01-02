# Setting up your own LSCroster instance

LSCroster is **single-tenant**: your church runs its own copy — one repository,
one Supabase project, one Vercel deployment. Nobody else's data touches yours,
and a typical congregation fits inside the free tiers of all three services.

This guide takes about **45 minutes**, most of it waiting for accounts to be
created. You need to be comfortable copying commands into a terminal; you do not
need to know how to write code, and you will not edit a single source file.

(We time this. The last run, with the four accounts already in place, took 36
minutes end to end and changed no code — so budget the difference for signing
up.)

**What you will end up with**

- your roster app at a URL you choose (e.g. `https://roster.yourchurch.org`)
- an admin login for yourself, from which you invite everyone else
- scheduling request, reminder and roster-digest emails sending from your own
  domain
- a database only you can see, and a backup routine you control
  ([BACKUPS.md](BACKUPS.md))

---

## Before you start

| You need | Why | Cost |
| --- | --- | --- |
| A [GitHub](https://github.com) account | holds your copy of the code | free |
| A [Supabase](https://supabase.com) account | database, logins, files, email jobs | free tier |
| A [Vercel](https://vercel.com) account | hosts the app itself | free (Hobby) |
| A [Resend](https://resend.com) account | sends the emails | free (3,000/month) |
| [Node.js](https://nodejs.org) 20 or newer | runs the setup commands | free |
| A domain name (optional) | nicer URL and better email delivery | ~$15/year |

Everything below assumes a terminal opened in the folder where you cloned the
project. On Windows, use PowerShell or Git Bash.

---

## Step 1 — Get your own copy of the code

Fork the repository on GitHub (**Fork** button on
[mvmran/lscroster](https://github.com/mvmran/lscroster)), then clone your fork
and install the tooling:

```bash
git clone https://github.com/<your-github-username>/lscroster.git
cd lscroster
npm install
```

Forking (rather than downloading a zip) is what makes upgrades easy later — see
[UPGRADE.md](UPGRADE.md).

Two things that look alarming and are not. `npm install` ends with a summary
like `13 vulnerabilities (7 high)` — that is npm reporting published advisories
across the whole dependency tree, not a problem with your copy; fixes arrive
with each release, which is the other reason to follow [UPGRADE.md](UPGRADE.md).
And nothing in this guide needs Docker: it is only for running the app on your
own machine (see [Running it locally](#running-it-locally-optional) at the end).

---

## Step 2 — Create your Supabase project

1. Sign in to Supabase and click **New project**.
2. Name it something like `lscroster`.
3. **Region: choose the one closest to your church.** This is the single biggest
   factor in how fast the app feels, and it cannot be changed later.
4. Set a database password and save it in your password manager — you will need
   it in the next step and for backups.

When the project finishes provisioning, open **Project Settings → General** and
copy the **Project ID** (also called the project ref) — a 20-character string
like `abcdefghijklmnopqrst`.

---

## Step 3 — Create the database

This applies every migration in `supabase/migrations/`, which builds every
table, every row-level-security policy, the storage buckets (private, except
the church logo's) and the hourly job that sends reminders. It is the only step that touches the
schema — you never create tables by hand.

```bash
npx supabase login
```

```bash
npx supabase link --project-ref <your-project-ref>
```

```bash
npx supabase db push
```

`db push` asks for the database password from Step 2 and prints each migration
as it applies. Expect the last line to be `Finished supabase db push.`

---

## Step 4 — Deploy the Edge Functions

Everything that must not run in a browser — sending email, issuing invitations,
handling "I can serve"/"I can't serve" replies, the nightly jobs — runs as a
Supabase Edge Function.

```bash
npx supabase functions deploy
```

That deploys all of them, using the JWT settings already recorded in
`supabase/config.toml`. Six functions intentionally work without a sign-in: the
first-run setup (it works once), accepting an invitation and answering an emailed
request (each link carries its own token), asking for a password reset, the hourly
reminders job (it checks `CRON_SECRET`) and the projection API (it checks an API
key).

---

## Step 5 — Put the app online with Vercel

1. Go to [vercel.com/new](https://vercel.com/new) and import your fork.
2. Vercel detects Vite automatically — leave the build settings alone.
3. Add two **Environment Variables** (Supabase Dashboard →
   **Project Settings → API keys** has both values):

   | Name | Value |
   | --- | --- |
   | `VITE_SUPABASE_URL` | `https://<your-project-ref>.supabase.co` |
   | `VITE_SUPABASE_ANON_KEY` | the **anon / publishable** key |

   A project created today lists that key as `sb_publishable_…`; older projects
   show a long `eyJ…` token labelled `anon`. Either works — do **not** use
   anything labelled `secret` or `service_role`.

   Both are safe to expose in a browser — row-level security, not secrecy, is
   what protects your data.
4. Click **Deploy** and note the URL Vercel gives you
   (`https://something.vercel.app`). If you have a domain, add it now under
   **Project → Settings → Domains** and set it as primary.

From here on, `APP_URL` means whichever of those URLs is your real one.

---

## Step 6 — Set the server-side secrets

These live in Supabase, never in the repository, and are read only by the Edge
Functions.

Get a Resend API key first: sign in to Resend → **API Keys** → **Create API
Key** (send-only permission is enough). Until you verify your own domain in
Step 9, use Resend's test sender `onboarding@resend.dev` — it can only deliver
to the address you signed up with, which is fine for testing.

Generate a long random string for `CRON_SECRET` (any password generator will
do), then:

```bash
npx supabase secrets set RESEND_API_KEY=re_xxx EMAIL_FROM=onboarding@resend.dev APP_URL=https://your-app.vercel.app CRON_SECRET=<long-random-string>
```

| Secret | What it does |
| --- | --- |
| `RESEND_API_KEY` | authenticates with Resend |
| `EMAIL_FROM` | the address your emails come from — bare, no display name |
| `APP_URL` | how emails build their links — must have no trailing slash |
| `CRON_SECRET` | proves an incoming job request came from your own scheduler |

### Optional: AI help with songs

Six things around a song can be drafted for you by a language model. All six
are opt-in, billed to you, and switched on by the same key:

- the **meaning** — the English sense of each line of a song written in another
  language (the transliteration itself is generated offline and costs nothing,
  but a translation needs a model)
- a **polished transliteration** — the offline romaniser gets every letter right
  and the word breaks wrong; this reads the original script and returns what a
  singer would actually write
- **suggested tags** — read from the lyrics, reusing the tags your library
  already uses
- **section labels** — Verse 1, Chorus, Bridge across a song that has none
- a **song suggestion** — on a plan's "Add a song" box, picks the next song to
  add: one that sits well against the keys already chosen (even if it needs
  transposing), fits how your church has grouped songs before, and keeps the
  language mix sensible
- a **song length** — on a plan's song box, the stopwatch beside Length counts
  the bars in the song's lyrics and chords; the app turns them into minutes at
  the plan's tempo and adds 30 seconds to change songs

Skip this and everything else still works: the buttons simply never appear, and
anyone can do all six by hand as before.

To switch it on, get a key from
[Google AI Studio](https://aistudio.google.com/apikey) and set it:

```bash
npx supabase secrets set GEMINI_API_KEY=<your-key>
```

| Secret | What it does |
| --- | --- |
| `GEMINI_API_KEY` | authenticates with the Gemini API — its presence is what enables all six |
| `GEMINI_MODEL` | optional; defaults to `gemini-3.5-flash-lite`, the cheapest model that does the four lyrics jobs well |
| `GEMINI_SUGGEST_MODEL` | optional; the model for song suggestions only, which is a reasoning task — defaults to `gemini-3.5-flash` at a higher thinking level |

The key never reaches the browser: the app calls the `generate-meaning`,
`lyrics-assist`, `suggest-song` and `estimate-song-length` Edge Functions, which
hold the key and call Google. The four lyrics jobs need Manage songs (admins,
coordinators and members granted it); the song suggestion and the song length
need Edit order of service, since they add to a plan.

Everything drafted lands in the editor for review and is only stored when
someone presses **Save changes**, so nothing is written to your database without
a human reading it first. Expect to correct it: it is a first draft, and a
machine has no idea what your church means by half of these lines.

Where you'll find them:

| Where | What it does |
| --- | --- |
| **Meaning** pane → "draft it from the native text" | fills an empty meaning pane; it never overwrites a gloss someone wrote |
| **Native** pane → "Polish the transliteration" | rewrites the lyrics pane from the original script, after a dialog that says so — section headers and lines with no native text beside them are left alone |
| Lyrics with no section labels → "Label them for me" | names each paragraph Verse 1, Chorus, Bridge … |
| **Tags** → **Suggest** | adds tags read from the lyrics; it only ever adds, never removes what you typed |
| **Import lyrics** | a paste that brings native script has its transliteration polished and, where the paste has no meaning, a meaning drafted — so the lyrics, native and meaning panes all arrive filled |

The import dialog says what it is about to draft before you press **Add to
lyrics**, so you always know when a call is about to be spent.

---

## Step 7 — Switch on the scheduled emails

The hourly job already exists in your database (Step 3 created it), but it stays
dormant until you tell it where to call and how to prove who it is. Both values
live in Supabase Vault, encrypted at rest.

Run these two commands, using **the same** `CRON_SECRET` value as Step 6:

```bash
npx supabase db query --linked "select vault.create_secret('https://<your-project-ref>.supabase.co/functions/v1/reminders', 'reminders_function_url')"
```

```bash
npx supabase db query --linked "select vault.create_secret('<long-random-string>', 'reminders_cron_secret')"
```

That switches on three things, each of which you can retime or turn off from
**Settings → Communications setup**: one follow-up for an unanswered request,
reminders before a service, and a daily roster-status digest for admins and anyone
with access to a team.

The same two secrets back up the email telling someone they've been taken off a
plan. It normally goes from the browser that removed them, a few seconds later; if
that browser was closed, or the send failed, a job that runs every minute sends it.
**Without the secrets that email is lost**, so don't skip this step.

The hourly job also tidies storage: a photo, attachment or notice file that nothing in
the app has used for a day is deleted. Don't keep files of your own in those buckets.

Check the job is registered:

```bash
npx supabase db query --linked "select jobname, schedule, active from cron.job"
```

You should see `lscroster-reminders` on `0 * * * *` and
`lscroster-assignment-removals` on `* * * * *`, both active. After the next
whole hour passes, this confirms it actually called the function and that your
two secrets match:

```bash
npx supabase db query --linked "select d.status, r.status_code, r.content from cron.job_run_details d join cron.job j on j.jobid = d.jobid and j.jobname = 'lscroster-reminders' left join net._http_response r on true order by d.start_time desc limit 1"
```

`succeeded` with a `200` is what you want. A `401` means `reminders_cron_secret`
and `CRON_SECRET` are not the same string. Outside a send hour the function
replies `{"ok":true,"skipped":"outside send hour"}` — that is a healthy answer,
not a failure.

---

## Step 8 — Lock down sign-ups and finish the auth settings

In the Supabase Dashboard:

1. **Authentication → Sign In / Providers → Email**: turn **off** "Allow new
   users to sign up". LSCroster is invite-only; the first-run wizard creates
   your admin account through a different, one-time-only path.
2. **Authentication → URL Configuration**: set **Site URL** to your `APP_URL`,
   and add it to **Redirect URLs** as well. Password-reset links depend on this.
3. **Require the current password to change a password.** Turn on the auth
   setting that asks for the current password when someone sets a new one (the
   auth server calls it `update_password_require_current_password`). LSCroster's
   Change password form already asks for it, but the form isn't what the server
   checks: without this setting, anyone who picks up a phone that is still
   signed in can set a new password through the API and lock its owner out.
   Reset links keep working — the server lets a session opened by a reset link
   set a password without the old one. Don't confuse it with "Secure password
   change", which only asks again once a sign-in is more than 24 hours old.

This is the only step in the guide that needs the dashboard. To prove the first
toggle took effect, ask the API to create an account — it should refuse:

```bash
curl -s -X POST "https://<your-project-ref>.supabase.co/auth/v1/signup" -H "apikey: <your-publishable-key>" -H "Content-Type: application/json" -d "{\"email\":\"nobody@example.com\",\"password\":\"not-a-real-password\"}"
```

Expect `{"code":422,...,"error_code":"signup_disabled"}`. Anything else means
sign-ups are still open and anyone who finds your URL can create a login.

---

## Step 9 — Run the first-run wizard

Open your app's URL. Because the database has no church record yet, it shows the
setup wizard exactly once. Enter:

- your church's name
- your timezone (everything the app displays — service times, reminder hours —
  uses this)
- your own name, email and a password, typed twice — there is no reset email
  until Resend is working, so a typo here would lock you out

Submit, and you are signed in as the first admin. The wizard is now closed
permanently: every other account arrives by invitation.

Go to **Settings → Church** and add your logo (light and dark versions) and your
accent colour. The whole interface re-tints instantly, and it applies to
everyone — no code change, no redeploy.

![Settings → Church, showing the logo tiles and accent colour swatches](screenshots/settings-church.png)

---

## Step 10 — Send email from your own domain

Resend's test sender only reaches your own address, so do this before inviting
anyone.

1. In Resend: **Domains → Add Domain**, enter your church's domain.
2. Resend shows a set of DNS records. Add **every one it lists**, exactly as
   shown, at whoever hosts your DNS (Cloudflare, GoDaddy, your registrar). Don't
   copy them from another guide or an older domain: the set depends on how
   Resend sends for your account. Its newer Forge infrastructure, for example,
   uses CNAME and MX records pointing at `forge.rmta.net` where the older setup
   used Amazon SES ones. A record named `@` means the domain itself; if your
   DNS host won't accept `@`, leave the name blank (or enter the bare domain).
3. Wait for Resend to show **Verified** (usually minutes; DNS can take hours).
4. Add a DMARC record — a TXT record at `_dmarc.yourchurch.org` with the value
   `v=DMARC1; p=none;` — which meaningfully improves delivery to Gmail and
   Outlook.
5. Point the app at the new sender. Verification covers the whole domain, so
   any mailbox at it works and none of them has to exist as a real inbox.
   Choose a name that will still read correctly in a year — `roster@`,
   `office@`, `noreply@` — rather than one tied to a moment, like
   `onboarding@` or `launch@`: every email the app ever sends comes from this
   address, not just the first one.

   Emails carry no Reply-To header. Recipients see your church's name as the
   sender and anything they reply goes to this address, so use `noreply@`
   unless somebody actually reads that mailbox. Nothing is lost by it —
   scheduling requests are answered by the buttons in the email, never by
   replying to it.

```bash
npx supabase secrets set EMAIL_FROM=roster@yourchurch.org APP_URL=https://roster.yourchurch.org
```

Give the bare address only. The app adds your church's name in front of it, so
`EMAIL_FROM="Our Church <roster@yourchurch.org>"` doubles it up and Resend
refuses every send ("Invalid `from` field").

Secrets take effect on the next function call; no redeploy needed. Changing
the sender later is this same command on its own — existing emails already
delivered are unaffected, and nothing in the database records the address.

Send yourself a test: invite a second person (use another address you own) from
**People → Add person → Invite**, and check **Settings → Email delivery**, which
logs every send attempt with its result.

A domain registered only days ago can land in spam even when the email's
headers show SPF, DKIM and DMARC all passing. Some spam filters distrust brand-new
domains for their first few days, and that wears off on its own. If you can, register
the domain a week before you need it, or keep sending from an older domain
until then and switch `EMAIL_FROM` afterwards. Ask testers not to mark the
email "Not spam" just to make it look fixed: that mostly changes their own
inbox, not everyone else's.

---

## Step 11 — Optional: load demo data to explore

If you want a populated app to click around before entering real people:

```bash
npx supabase db query --linked -f supabase/seeds/demo-data.sql
```

(Or paste [`supabase/seeds/demo-data.sql`](../supabase/seeds/demo-data.sql) into
the Supabase Dashboard's **SQL Editor** and press **Run**. Locally, it is
`npm run db:demo`.)

You get three teams with positions, fifteen people, a weekly service type, six
public-domain hymns and three plans — last Sunday, this Sunday fully rostered
with an order of service, and next Sunday as a draft with unanswered requests.

The demo people have no email addresses, so nothing can be sent to them by
accident.

Remove it all whenever you like — the wipe matches only demo rows and leaves
anything you added alone:

```bash
npx supabase db query --linked -f supabase/seeds/demo-wipe.sql
```

(`npm run db:demo:wipe` locally.) It matches only rows the demo seed created, so
the church, your admin account and anything you have entered yourself survive.

---

## Step 12 — Check everything works

Walk through this once; it exercises every moving part.

- [ ] Sign in as your admin account.
- [ ] **Settings → Church**: church name, logo and accent colour are yours.
- [ ] **People → Add person**, invite a real address, accept the invitation from
      that inbox, and sign in as them.
- [ ] **Teams**: create a team, add positions, add members and tick what each
      person can do.
- [ ] **Services**: create a service type, then a plan on a future date.
- [ ] Schedule someone on that plan and send the request; confirm the email
      arrives and that answering from the emailed link works **without logging
      in**.
- [ ] **Settings → Email delivery** lists both sends as delivered.
- [ ] Open the app on a phone — it is designed to be used one-handed on a Sunday
      morning, and can be installed to the home screen.

If an email does not arrive, **Settings → Email delivery** records the reason
Resend gave, which is nearly always an unverified sender or a typo in
`EMAIL_FROM`.

---

## Running it locally (optional)

Useful for trying an upgrade before it reaches your congregation. Requires
Docker Desktop.

```bash
npx supabase start
```

Copy `.env.example` to `.env.local`, fill in the URL and anon key that
`supabase start` prints, then:

```bash
npm run dev
```

The local database starts empty, so you get the first-run wizard, exactly like a
brand-new instance. `npm run db:demo` fills it with the demo church. Emails are
captured locally at http://127.0.0.1:54324 instead of being sent.

---

## Where things live afterwards

| Task | Where |
| --- | --- |
| Church name, logo, accent colour, address | Settings → Church |
| Who is an admin / coordinator | Their person page → edit → Role |
| What a member may do (permissions, templates) | Their person page → Permissions; Settings → Permission templates |
| Whether people and songs can be deleted | Settings → Deletion safety |
| Reminder timing, digests, set-list email | Settings → Communications setup |
| Delivery problems | Settings → Email delivery |
| Who changed what | Settings → Audit log |
| Keys for the projection software | Settings → Projection API (see [PROJECTION-API.md](PROJECTION-API.md)) |
| Upgrading to a newer release | [UPGRADE.md](UPGRADE.md) |
| Backups and restores | [BACKUPS.md](BACKUPS.md) |

---

## Troubleshooting

**The app shows the setup wizard again after I completed it.**
The browser is pointed at a different Supabase project than the one you set up —
check `VITE_SUPABASE_URL` in Vercel.

**`db push` says the migration history does not match.**
You are pushing to a project that already has some of the schema. Run
`npx supabase migration list --linked` to see the difference; on a brand-new
project it should list every local migration as unapplied.

**Invitation emails never arrive.**
Check **Settings → Email delivery** first. An empty log means the function was
never reached (`APP_URL`/keys); a logged failure means Resend rejected it (usually
an unverified sender domain).

**Reminders never send.**
Confirm both Vault secrets exist and that `reminders_cron_secret` matches
`CRON_SECRET` exactly:

```bash
npx supabase db query --linked "select name from vault.secrets"
```

Then check the hours in **Settings → Communications setup** — a `0` there means
"off". An admin can also trigger any job immediately from that page with
**(send now)**, which is the quickest way to prove the whole path works.

**Something else.** Open an issue at
[github.com/mvmran/lscroster/issues](https://github.com/mvmran/lscroster/issues).
