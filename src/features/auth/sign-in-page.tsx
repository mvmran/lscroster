import { useState } from 'react'
import { zodResolver } from '@hookform/resolvers/zod'
import { ChevronRight, Church, Loader2 } from 'lucide-react'
import { useForm } from 'react-hook-form'
import { Link, Navigate, useLocation, useNavigate } from 'react-router-dom'
import { z } from 'zod'
import { FullPageLoader } from '@/components/full-page-loader'
import { PasswordInput } from '@/components/password-input'
import { Button } from '@/components/ui/button'
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { useAuth } from '@/features/auth/use-auth'
import { ChurchLogo } from '@/features/settings/church-logo'
import { useChurchSettings } from '@/features/settings/use-church-settings'
import { demoLogin, demoMemberLogin } from '@/lib/demo'
import { supabase } from '@/lib/supabase'

const signInSchema = z.object({
  email: z.email({ error: 'Enter a valid email address' }),
  password: z.string().min(1, { error: 'Enter your password' }),
})

type SignInValues = z.infer<typeof signInSchema>

export function SignInPage() {
  const { session, loading } = useAuth()
  const settings = useChurchSettings()
  const navigate = useNavigate()
  const location = useLocation()
  const [serverError, setServerError] = useState<string | null>(null)
  // Set by the invitation page when the account was made but signing in failed.
  const newAccountEmail = (location.state as { newAccountEmail?: string } | null)
    ?.newAccountEmail

  const form = useForm<SignInValues>({
    resolver: zodResolver(signInSchema),
    defaultValues: { email: newAccountEmail ?? '', password: '' },
  })

  if (loading || settings.isPending) return <FullPageLoader />
  if (settings.data === null) return <Navigate to="/setup" replace />
  // Someone else signed in on this browser isn't who the new account is for, so
  // show the form rather than send them on to that person's Home.
  const signedInAsOther =
    !!newAccountEmail && session?.user.email?.toLowerCase() !== newAccountEmail.toLowerCase()
  if (session && !signedInAsOther) {
    const from = (location.state as { from?: { pathname: string } } | null)
      ?.from?.pathname
    return <Navigate to={from ?? '/'} replace />
  }

  async function onSubmit(values: SignInValues) {
    setServerError(null)
    const { error } = await supabase.auth.signInWithPassword(values)
    if (error) {
      setServerError(
        error.message === 'Invalid login credentials'
          ? 'Incorrect email or password.'
          : error.code === 'user_banned'
            ? 'Cannot log in at this time. Contact administrator.'
            : error.message,
      )
      return
    }
    const from = (location.state as { from?: { pathname: string } } | null)
      ?.from?.pathname
    navigate(from ?? '/', { replace: true })
  }

  const { errors, isSubmitting } = form.formState

  /** Demo site only: the same sign-in, with one of its shared logins. */
  function signInAs(login: SignInValues | null) {
    if (!login) return
    form.reset(login)
    void form.handleSubmit(onSubmit)()
  }

  return (
    <div className="bg-muted/40 flex min-h-svh items-center justify-center p-4">
      <Card className="w-full max-w-sm">
        <CardHeader className="text-center">
          <ChurchLogo
            settings={settings.data}
            className="mx-auto mb-2 h-12 w-auto"
            fallback={<Church className="mx-auto mb-2 size-8" />}
          />
          <CardTitle className="text-xl">
            {settings.data?.name ?? 'LSCroster'}
          </CardTitle>
          <CardDescription>
            {demoLogin ? 'LSCroster demo' : 'Sign in to your account'}
          </CardDescription>
        </CardHeader>
        <CardContent>
          {demoLogin ? (
            <div className="flex flex-col gap-4">
              <p className="text-muted-foreground text-sm">
                Look around a made-up church. It&apos;s shared with other visitors and
                resets overnight, so please don&apos;t enter real people&apos;s details.
              </p>
              {serverError && (
                <p className="text-destructive text-sm">{serverError}</p>
              )}
              <DemoChoice
                title="Open as a coordinator"
                description="Ava plans services, rosters the teams and looks after the songs."
                disabled={isSubmitting}
                onClick={() => signInAs(demoLogin)}
              />
              {demoMemberLogin && (
                <>
                  <DemoChoice
                    title="Open as a member"
                    description="Grace serves in Worship and Hospitality: see the roster and answer requests."
                    disabled={isSubmitting}
                    onClick={() => signInAs(demoMemberLogin)}
                  />
                  <p className="text-muted-foreground text-center text-xs">
                    To swap, sign out from the button at the top right.
                  </p>
                </>
              )}
            </div>
          ) : (
            <form
              onSubmit={form.handleSubmit(onSubmit)}
              className="flex flex-col gap-4"
              noValidate
            >
              {newAccountEmail && (
                <p role="status" className="bg-muted rounded-md px-3 py-2 text-sm">
                  Your account is ready, but we couldn&apos;t sign you in just now. Sign
                  in with the password you just chose.
                </p>
              )}
              <div className="flex flex-col gap-2">
                <Label htmlFor="email">Email</Label>
                <Input
                  id="email"
                  type="email"
                  autoComplete="email"
                  placeholder="you@example.com"
                  {...form.register('email')}
                />
                {errors.email && (
                  <p className="text-destructive text-sm">
                    {errors.email.message}
                  </p>
                )}
              </div>
              <div className="flex flex-col gap-2">
                <div className="flex items-center justify-between">
                  <Label htmlFor="password">Password</Label>
                  <Link
                    to="/forgot-password"
                    className="text-muted-foreground hover:text-foreground text-sm"
                  >
                    Forgot password?
                  </Link>
                </div>
                <PasswordInput
                  id="password"
                  autoComplete="current-password"
                  {...form.register('password')}
                />
                {errors.password && (
                  <p className="text-destructive text-sm">
                    {errors.password.message}
                  </p>
                )}
              </div>
              {serverError && (
                <p className="text-destructive text-sm">{serverError}</p>
              )}
              <Button type="submit" disabled={isSubmitting} className="w-full">
                {isSubmitting && <Loader2 className="size-4 animate-spin" />}
                Sign in
              </Button>
            </form>
          )}
        </CardContent>
      </Card>
    </div>
  )
}

function DemoChoice({
  title,
  description,
  disabled,
  onClick,
}: {
  title: string
  description: string
  disabled: boolean
  onClick: () => void
}) {
  return (
    <Button
      variant="outline"
      className="h-auto w-full justify-between gap-3 px-4 py-3 text-left whitespace-normal"
      disabled={disabled}
      onClick={onClick}
    >
      <span className="flex flex-col gap-1">
        <span className="font-medium">{title}</span>
        <span className="text-muted-foreground text-sm font-normal">{description}</span>
      </span>
      <ChevronRight className="text-muted-foreground size-4" />
    </Button>
  )
}
