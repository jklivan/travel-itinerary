'use client'

import { useActionState } from 'react'
import { login } from '@/actions/auth'
import Link from 'next/link'
import PasswordField from '@/components/ui/PasswordField'
import SocialSignIn from '@/components/SocialSignIn'
import { useSearchParams } from 'next/navigation'
import { Suspense } from 'react'
import { TEXT_POSTCARD_SETTINGS, oauthReturn, saveTripId } from '@/lib/saveTripReturn'

function LoginForm() {
  const [state, action, pending] = useActionState(login, undefined)
  const searchParams = useSearchParams()
  const registered = searchParams.get('registered')
  // Google or Apple sign-in sends people back here with ?error= when it doesn't go through.
  const oauthError = searchParams.get('error')
  const tripId = saveTripId(searchParams.get('saveTrip'))

  return (
    <div className="min-h-[calc(100vh-8rem)] flex items-center justify-center px-4">
      <div className="w-full max-w-sm">
        <div className="text-center mb-8">
          <h1 className="type-display">Welcome back</h1>
          <p className="text-sm text-brown mt-1">{tripId ? 'Sign in to save this trip. We’ll bring you back so you can add it to your saved trips.' : searchParams.get('next') === TEXT_POSTCARD_SETTINGS ? 'Sign in to start texting Postcard.' : oauthReturn(searchParams.get('next')) ? 'Sign in to connect your AI assistant to Postcard.' : 'Sign in to Postcard. Your places are waiting.'}</p>
        </div>

        <div className="panel p-6">
          <SocialSignIn tripId={tripId} next={oauthReturn(searchParams.get('next'))} />
          <form action={action} className="space-y-4">
            <input type="hidden" name="saveTrip" value={tripId} />
            {/* Connecting an AI assistant: back to its "Connect … to Postcard?" page after signing in. */}
            {oauthReturn(searchParams.get('next')) && <input type="hidden" name="next" value={oauthReturn(searchParams.get('next'))} />}
            {registered && <input type="hidden" name="registered" value="1" />}
            {registered && (
              <p className="panel-hint text-sm text-link px-4 py-3">
                Account created! Sign in to get started.
              </p>
            )}
            {searchParams.get('reset') && (
              <p role="status" className="panel-hint text-sm text-link px-4 py-3">
                Password changed. Sign in with your new password.
              </p>
            )}
            {oauthError && !state?.message && (
              <p role="alert" className="panel-hint text-sm text-danger px-4 py-3">
                That sign-in didn’t go through. Try again, or sign in with your email.
              </p>
            )}
            {state?.message && (
              <p className="text-sm text-danger bg-danger/10 border border-danger/30 rounded-lg px-4 py-3">
                {state.message}
              </p>
            )}

            <div>
              <label htmlFor="email" className="block text-sm font-medium text-ink-soft mb-1">
                Email
              </label>
              <input
                id="email"
                name="email"
                type="email"
                autoComplete="email"
                required
                className="field"
                placeholder="you@example.com"
              />
            </div>

            <div>
              <div className="mb-1 flex items-baseline justify-between gap-3">
                <label htmlFor="password" className="block text-sm font-medium text-ink-soft">
                  Password
                </label>
                <Link href="/forgot-password" className="text-sm text-link hover:underline">Forgot password?</Link>
              </div>
              <PasswordField
                id="password"
                name="password"
                autoComplete="current-password"
                required
                placeholder="Your password"
              />
            </div>

            <button
              type="submit"
              disabled={pending}
              className="btn btn-primary w-full"
            >
              {pending ? 'Signing in…' : 'Sign in'}
            </button>
          </form>
        </div>

        <p className="text-center text-sm text-brown mt-6">
          Don&apos;t have an account?{' '}
          <Link href={oauthReturn(searchParams.get('next')) ? `/register?next=${encodeURIComponent(oauthReturn(searchParams.get('next')))}` : tripId ? `/register?saveTrip=${encodeURIComponent(tripId)}` : "/register"} className="text-ink-soft font-medium hover:underline">
            Create one
          </Link>
        </p>
      </div>
    </div>
  )
}

export default function LoginPage() {
  return (
    <Suspense>
      <LoginForm />
    </Suspense>
  )
}
