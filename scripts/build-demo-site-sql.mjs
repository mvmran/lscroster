// Prints the public demo site's SQL (docs/DEMO-SITE.md): site.sql with the
// demo seed's statements placed inside its nightly reset function, so the seed
// stays the only copy of the demo church.
import { readFileSync } from 'node:fs'

const read = (path) =>
  readFileSync(new URL(`../supabase/${path}`, import.meta.url), 'utf8')

const MARKER = '-- @@DEMO_DATA@@'
const site = read('demo-site/site.sql')
const body = read('seeds/demo-data.sql').match(/^begin;$([\s\S]*?)^commit;$/m)?.[1]

if (!body) throw new Error('demo-data.sql: no begin; … commit; block')
if (body.includes('$reset$')) throw new Error('demo-data.sql: contains $reset$')
if (site.split(MARKER).length !== 2) throw new Error(`site.sql: needs one ${MARKER}`)

process.stdout.write(site.replace(MARKER, () => body.trim()))
