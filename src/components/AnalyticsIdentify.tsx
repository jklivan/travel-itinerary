'use client'

import { useEffect, useRef } from 'react'
import { usePathname } from 'next/navigation'
import { useSession } from 'next-auth/react'
import { identifyVisitor } from '@/lib/analytics'

// The pages someone signs in from. Signing in with email and password (actions/auth login) moves on to the next page
// without reloading, so the session this provider holds still says signed out until the app is reopened.
const SIGN_IN = /^\/(login|register|reset-password|forgot-password)(\/|$)/

// Links usage analytics to the signed-in account (lib/analytics), and forgets it on sign-out.
export default function AnalyticsIdentify() {
  const { data: session, status, update } = useSession()
  const id = session?.user?.id
  const name = session?.user?.name
  const pathname = usePathname()
  const previous = useRef(pathname)
  // Leaving a sign-in page while still signed out here: ask again (Ellie Casper and others, 12/29, signed up with an
  // email and used the app without PostHog ever knowing who they were, and without the parts that need to know).
  useEffect(() => {
    const from = previous.current
    previous.current = pathname
    if (from !== pathname && SIGN_IN.test(from) && !SIGN_IN.test(pathname) && status === 'unauthenticated') void update()
  }, [pathname, status, update])
  useEffect(() => {
    if (status === 'loading') return
    identifyVisitor(id ? { id, name } : null)
  }, [status, id, name])
  return null
}
