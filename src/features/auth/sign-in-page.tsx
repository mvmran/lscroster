import { useState } from 'react'
import { zodResolver } from '@hookform/resolvers/zod'
import { Church, Loader2 } from 'lucide-react'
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
import { demoLogin } from '@/lib/demo'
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

  const form = useForm<SignInValues>({
    resolver: zodResolver(signInSchema),
    defaultValues: demoLogin ?? { email: '', password: '' },
  })

  if (loading || settings.isPending) return <FullPageLoader />
  if (settings.data === null) return <Navigate to="/setup" replace />
  if (session) {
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
                Look around as Ava, who coordinates a made-up church: plan a
                service, roster the teams, open the songs. It&apos;s shared with
                other visitors and resets overnight, so please don&apos;t enter
                real people&apos;s details.
              </p>
              {serverError && (
                <p className="text-destructive text-sm">{serverError}</p>
              )}
              <Button
                size="lg"
                className="w-full"
                disabled={isSubmitting}
                onClick={form.handleSubmit(onSubmit)}
              >
                {isSubmitting && <Loader2 className="size-4 animate-spin" />}
                Open the demo
              </Button>
            </div>
          ) : (
            <form
              onSubmit={form.handleSubmit(onSubmit)}
              className="flex flex-col gap-4"
              noValidate
            >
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
