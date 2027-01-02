// Shared helpers for the scheduling email flow: response tokens (raw token in
// the email, sha-256 hash in the database) and church-timezone date handling.

import type { SupabaseClient } from 'npm:@supabase/supabase-js@2'

/**
 * The times line for emails: the plan's labelled times when set
 * ("Rehearsal 8:30am · Service 10:00am"), else the service type default.
 */
export async function planTimesLine(
  admin: SupabaseClient,
  planId: string,
  fallback: string | null,
): Promise<string | null> {
  const { data } = await admin
    .from('plan_times')
    .select('label, start_time')
    .eq('plan_id', planId)
    .order('start_time')
  return timesLine(data ?? []) ?? fallback
}

/** "Rehearsal 8:30am · Service 10:00am", or null with no times. */
export function timesLine(times: { label: string; start_time: string }[]): string | null {
  if (times.length === 0) return null
  return times
    .map((t) => `${t.label} ${formatStartTime(t.start_time) ?? ''}`.trim())
    .join(' · ')
}

export async function sha256Hex(input: string): Promise<string> {
  const digest = await crypto.subtle.digest(
    'SHA-256',
    new TextEncoder().encode(input),
  )
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('')
}

export function randomToken(): string {
  const bytes = new Uint8Array(32)
  crypto.getRandomValues(bytes)
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('')
}

/** 'yyyy-mm-dd' -> 'Sunday 14 June 2026'. Plan dates are wall dates. */
export function formatPlanDateLong(date: string): string {
  return new Intl.DateTimeFormat('en-AU', {
    timeZone: 'UTC',
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  }).format(new Date(`${date}T12:00:00Z`))
}

/** 'HH:MM:SS' (time column) -> '10:00am', or null. */
export function formatStartTime(time: string | null): string | null {
  if (!time) return null
  const [h, m] = time.split(':').map(Number)
  const suffix = h < 12 ? 'am' : 'pm'
  const hour12 = h % 12 === 0 ? 12 : h % 12
  return `${hour12}:${m.toString().padStart(2, '0')}${suffix}`
}

/** Seconds since midnight for an 'HH:MM:SS' time, or null. */
function timeToSeconds(time: string | null): number | null {
  if (!time) return null
  const [h, m, s] = time.split(':').map(Number)
  return h * 3600 + m * 60 + (s || 0)
}

/** Formats a wall-clock time `offsetSeconds` after an 'HH:MM:SS' base. */
export function clockFromBase(
  base: string | null,
  offsetSeconds: number,
): string | null {
  const start = timeToSeconds(base)
  if (start === null) return null
  const total = ((start + offsetSeconds) % 86400 + 86400) % 86400
  const h = Math.floor(total / 3600)
  const m = Math.floor((total % 3600) / 60)
  return formatStartTime(`${h.toString().padStart(2, '0')}:${m.toString().padStart(2, '0')}:00`)
}

/** Total length as '1h 45m' / '45m', or null when zero. */
export function formatDurationSeconds(seconds: number): string | null {
  if (seconds <= 0) return null
  const h = Math.floor(seconds / 3600)
  const m = Math.floor((seconds % 3600) / 60)
  const parts: string[] = []
  if (h > 0) parts.push(`${h}h`)
  if (m > 0 || h === 0) parts.push(`${m}m`)
  return parts.join(' ')
}

/** Today's calendar date ('yyyy-mm-dd') in the church's timezone. */
export function todayInTimezone(timeZone: string): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date())
}

/** Current hour (0–23) in the church's timezone. */
export function hourInTimezone(timeZone: string): number {
  return Number(
    new Intl.DateTimeFormat('en-AU', {
      timeZone,
      hour: 'numeric',
      hourCycle: 'h23',
    }).format(new Date()),
  )
}

/** Adds whole days to a 'yyyy-mm-dd' wall date. */
export function addDaysISO(date: string, days: number): string {
  const d = new Date(`${date}T12:00:00Z`)
  d.setUTCDate(d.getUTCDate() + days)
  return d.toISOString().slice(0, 10)
}

export function appUrl(): string {
  return (Deno.env.get('APP_URL') ?? 'http://localhost:5173').replace(/\/$/, '')
}

/**
 * Where an email's "Update email preferences" link goes: the page of the person
 * the email is about, which carries their Email preferences card. For a managed
 * person that is still their page — their manager edits it there.
 */
export function prefsUrl(personId: string): string {
  return `${appUrl()}/people/${personId}`
}
