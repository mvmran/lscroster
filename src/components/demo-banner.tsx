import { demoLogin } from '@/lib/demo'

/** Says what a visitor is looking at; renders nothing on a real instance. */
export function DemoBanner() {
  if (!demoLogin) return null
  return (
    <div className="bg-primary text-primary-foreground px-4 py-2 text-center text-sm">
      Shared demo: other visitors can see what you type, and everything resets
      overnight. Email and file uploads are off.{' '}
      <a
        href="https://github.com/mvmran/lscroster"
        target="_blank"
        rel="noreferrer"
        className="font-medium underline underline-offset-4"
      >
        Get LSCroster for your church
      </a>
    </div>
  )
}
