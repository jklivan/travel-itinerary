'use client'

import { useEffect, useState, useTransition } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { linkedPhone, startPhoneLink } from '@/actions/textPostcard'

// The sign-up step for Text Postcard: what it does (a short example exchange), then Link your phone, which opens Messages
// with "LINK <code>" to Postcard's number and moves on by itself once that text arrives. Skip goes straight on.
export default function WelcomeText({ next, number, numberLabel }: { next: string; number: string; numberLabel: string }) {
  const router = useRouter()
  const [code, setCode] = useState('')
  const [error, setError] = useState('')
  const [pending, startTransition] = useTransition()
  useEffect(() => {
    if (!code) return
    const timer = setInterval(() => { void linkedPhone().then(linked => { if (linked) router.push(next) }) }, 3000)
    return () => clearInterval(timer)
  }, [code, next, router])
  const message = `LINK ${code}`
  return <div className="page-wrap">
    <header className="page-header">
      <h1 className="page-title">Text Postcard</h1>
      <p className="page-subtitle">Plan trips, check hotel rates and send bookings by text, like texting a friend who knows where everyone’s been.</p>
    </header>
    <div aria-hidden="true" className="panel space-y-2 p-4 text-sm">
      <p className="ml-auto w-fit max-w-[80%] rounded-2xl bg-link px-3 py-2 text-paper">5 days in Mallorca with kids in June?</p>
      <p className="w-fit max-w-[85%] rounded-2xl bg-chip px-3 py-2 text-ink">Your friend Ali loved Cap Rocat and the boat day to Formentor. Here’s a plan: stay in Port de Sóller…</p>
      <p className="ml-auto w-fit max-w-[80%] rounded-2xl bg-link px-3 py-2 text-paper">Add them</p>
      <p className="w-fit max-w-[85%] rounded-2xl bg-chip px-3 py-2 text-ink">Done! Your Mallorca trip has 12 places.</p>
    </div>
    <ul className="mt-4 space-y-1 text-sm text-ink-soft">
      <li>Forward a booking, a PDF or a screenshot and it’s added to your trip.</li>
      <li>Ask what friends loved somewhere, or what’s on your trip.</li>
      <li>Get a reminder when reservations open.</li>
    </ul>
    {code ? <div className="panel-inset mt-6 p-4 text-sm">
      <p>Text <strong>{message}</strong> to <strong>{numberLabel}</strong> from your phone. This page moves on when it arrives.</p>
      <a href={`sms:${number}?&body=${encodeURIComponent(message)}`} className="btn btn-primary mt-3 w-full">Open Messages</a>
    </div>
      : <button type="button" disabled={pending} onClick={() => startTransition(async () => { setError(''); const result = await startPhoneLink(); if ('code' in result && result.code) setCode(result.code); else setError(result.error ?? 'Please try again.') })} className="btn btn-primary mt-6 w-full">Link your phone</button>}
    {error && <p role="alert" className="mt-2 text-sm text-danger">{error}</p>}
    <Link href={next} className="mt-4 block text-center text-sm text-link">{code ? 'Continue' : 'Skip for now'}</Link>
    <p className="mt-2 text-center text-xs text-muted">You can link it later in Settings.</p>
  </div>
}
