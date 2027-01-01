import { z } from 'zod'

const envSchema = z.object({
  VITE_SUPABASE_URL: z.url({
    error: 'VITE_SUPABASE_URL must be a valid URL (see .env.example)',
  }),
  VITE_SUPABASE_ANON_KEY: z.string().min(1, {
    error: 'VITE_SUPABASE_ANON_KEY is required (see .env.example)',
  }),
  // Public demo site only (src/lib/demo.ts); unset everywhere else.
  VITE_DEMO_EMAIL: z.string().optional(),
  VITE_DEMO_PASSWORD: z.string().optional(),
  VITE_DEMO_MEMBER_EMAIL: z.string().optional(),
})

export const env = envSchema.parse({
  VITE_SUPABASE_URL: import.meta.env.VITE_SUPABASE_URL,
  VITE_SUPABASE_ANON_KEY: import.meta.env.VITE_SUPABASE_ANON_KEY,
  VITE_DEMO_EMAIL: import.meta.env.VITE_DEMO_EMAIL,
  VITE_DEMO_PASSWORD: import.meta.env.VITE_DEMO_PASSWORD,
  VITE_DEMO_MEMBER_EMAIL: import.meta.env.VITE_DEMO_MEMBER_EMAIL,
})
