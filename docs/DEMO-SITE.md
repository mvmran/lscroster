# The public demo site

For the maintainer. A church setting up its own copy doesn't need any of this;
to click around with sample data, use Step 11 of [SETUP.md](SETUP.md).

The demo is an ordinary LSCroster instance on its **own** Supabase project and
its own Vercel project, with four differences:

- **One-tap sign-in.** `VITE_DEMO_EMAIL`, `VITE_DEMO_MEMBER_EMAIL` and
  `VITE_DEMO_PASSWORD` replace the sign-in form with two buttons, "Open as a
  coordinator" (Ava) and "Open as a member" (Grace, who serves in Worship and
  Hospitality and can view Media), and show a banner on every page. All are
  readable in the bundle, so never set them on a real church's copy.
- **Lockdown.** Visitors share those two logins. A trigger stops anyone
  changing their email or password, storage takes no uploads, the notice board can't
  be changed, and songs take no reference links except the ones listed in
  `demo.song_links()` in `supabase/demo-site/site.sql`.
- **Limits.** Until the next reset, the database refuses more than 400 people,
  400 teams, 200 songs, 400 arrangements, 200 plans, or 5,000 rows in any other
  table except the logs. It also refuses an entry over 100,000 bytes, and any
  new or changed entry once the whole database passes 100 MB. Deleting always
  works. The numbers are in `supabase/demo-site/site.sql`.
- **Nightly reset.** At 17:00 UTC (3am or 4am in Sydney) `demo.reset()` empties
  every table and loads `supabase/seeds/demo-data.sql` again.

Email is off because `RESEND_API_KEY` is never set, and the AI buttons are
hidden because `GEMINI_API_KEY` isn't either. Leave both that way: anyone on the
internet can press those buttons.

Put the Supabase project in an organisation of its own. The free allowance is
counted per organisation, so a busy demo beside a church's live project could use
up the church's share.

## Setting it up

The CLI needs a Supabase access token for the demo project. A scoped one works
with read access to Project settings, API keys, API key secrets, Connection
pooling and Storage, and read and write access to Database, Migrations, Edge
Functions and Edge function secrets.

Run these from a separate clone, linked to the demo project, so the everyday
checkout stays linked to the live one.

1. Create the Supabase project, then `npx supabase link`, `npx supabase db push`
   and `npx supabase functions deploy`, as in SETUP.md Steps 2–4. Skip the
   secrets, the Vault values and the first-run wizard.
2. Turn off "Allow new users to sign up" (SETUP.md Step 8).
3. In **Authentication → Users**, add `demo@example.com` and `member@example.com`,
   both with the same password, used nowhere else, and auto-confirm them.
4. Load the lockdown, the reset and the data:

   ```bash
   node scripts/build-demo-site-sql.mjs > demo-site.sql
   npx supabase db query --linked -f demo-site.sql
   ```

   It refuses to run on a database that already holds real people.
5. Optional: put the user manual on the notice board. Build it with
   `npm run manual:pdf -- --church="Demo Church"`, upload it as `user-manual.pdf`
   to the `notices` bucket (**Storage** in the dashboard), then reset the demo.
   Every reset puts the notice back. To replace the manual later, upload over it.
6. Create a second Vercel project from the same repository, with
   `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`, `VITE_DEMO_EMAIL`,
   `VITE_DEMO_MEMBER_EMAIL` and `VITE_DEMO_PASSWORD`.
   Vercel asks you to confirm the password is public (type **Config**); it is.
7. Add the domain in the Vercel project. With both `example.org` and
   `www.example.org`, let one redirect to the other, as a sign-in on one address
   doesn't carry over. Set the same address as **Site URL** in Supabase
   (**Authentication → URL Configuration**).

## Keeping it current

Vercel redeploys the demo on every push to `main`, so a release with migrations
or function changes needs `db push` and `functions deploy` on the demo project
too, before the push. After changing the demo seed or the limits, or adding
a table, repeat step 4: it reloads the demo church and puts the limits on every
table.

To add another login to a running demo, first run
`drop trigger demo_protect_login on auth.users`: it refuses the change the auth
server makes while creating one. Then create the login and repeat step 4, which
puts the trigger back.

To reset it straight away:

```bash
npx supabase db query --linked "select demo.reset()"
```
