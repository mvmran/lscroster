import { env } from '@/lib/env'

/**
 * The shared coordinator login of a public demo site (docs/DEMO-SITE.md), or null
 * on every real church's instance. These values end up in the bundle, so they must
 * only ever name throwaway accounts on a project that holds no real people.
 */
export const demoLogin =
  env.VITE_DEMO_EMAIL && env.VITE_DEMO_PASSWORD
    ? { email: env.VITE_DEMO_EMAIL, password: env.VITE_DEMO_PASSWORD }
    : null

/** The demo's member login, which has the same password. */
export const demoMemberLogin =
  demoLogin && env.VITE_DEMO_MEMBER_EMAIL
    ? { email: env.VITE_DEMO_MEMBER_EMAIL, password: demoLogin.password }
    : null
