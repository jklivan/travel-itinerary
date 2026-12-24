'use client'

import { useEffect, useRef, useState, useTransition } from 'react'
import { usePathname, useSearchParams } from 'next/navigation'
import { MessageCircle, X } from 'lucide-react'
import { linkedPhone, startPhoneLink, textPromptInfo } from '@/actions/textPostcard'

// Text Postcard, offered when the app opens (any page but sign-up, log-in and Settings) to anyone it's open to who
// hasn't linked a phone: what it does, and Link my phone, which opens Messages with "LINK <code>" to Postcard's number
// and says so when the text arrives. Closed without linking, it comes back after a week, three times in all;
// remembered on this device. Replaced the Feed's one-time tip (12/10: easy to miss, and gone once closed).
const KEY = 'postcard.prompt.textPostcard'
const OLD_TIP = 'postcard.tip.textPostcard'
const WEEK = 7 * 86_400_000, TIMES = 3
const HIDDEN = /^\/(welcome|login|signup|register|join|settings|reset-password|onboarding)(\/|$)/

type Seen = { closes: number; last: number }
function seen(): Seen {
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) ?? 'null') as Seen | null
    if (saved && typeof saved.closes === 'number') return saved
    // Closed the old Feed tip already: that counts as the first time.
    if (localStorage.getItem(OLD_TIP) === '1') return { closes: 1, last: Date.now() }
  } catch { /* storage off: show it this time */ }
  return { closes: 0, last: 0 }
}

export default function TextPostcardPrompt() {
  const pathname = usePathname()
  const preview = useSearchParams().get('tip') === 'text'
  const [info, setInfo] = useState<{ number: string; label: string } | null>(null)
  const [code, setCode] = useState('')
  const [linked, setLinked] = useState(false)
  const [error, setError] = useState('')
  const [pending, startTransition] = useTransition()
  const checked = useRef(false)

  // Once per app open: on the first page where it may show, ask whether to.
  useEffect(() => {
    if (checked.current || (HIDDEN.test(pathname) && !preview)) return
    checked.current = true
    const { closes, last } = seen()
    if (!preview && (closes >= TIMES || (closes > 0 && Date.now() - last < WEEK))) return
    let live = true
    // Not over another pop-up (today's plan on a trip, components/TodayOnTrip): it waits for another visit.
    const timer = setTimeout(() => { if (!preview && document.querySelector('dialog[open]')) return; void textPromptInfo(preview).then(found => { if (live && found) setInfo(found) }).catch(() => {}) }, 1200)
    return () => { live = false; clearTimeout(timer) }
  }, [pathname, preview])

  // Waiting for their LINK text.
  useEffect(() => {
    if (!code || linked) return
    const timer = setInterval(() => void linkedPhone().then(phone => { if (phone) setLinked(true) }), 3000)
    return () => clearInterval(timer)
  }, [code, linked])

  function close() {
    setInfo(null)
    if (linked) return
    const { closes } = seen()
    try { localStorage.setItem(KEY, JSON.stringify({ closes: closes + 1, last: Date.now() })) } catch { /* nothing to remember it in */ }
  }
  if (!info) return null
  const message = `LINK ${code}`
  return <div className="fixed inset-0 z-[60] flex items-center justify-center bg-ink/40 px-4" onClick={event => { if (event.target === event.currentTarget) close() }}>
    <section role="dialog" aria-modal="true" aria-labelledby="text-postcard-title" className="panel relative w-full max-w-sm p-5 shadow-pop">
      <button type="button" onClick={close} aria-label="Close" className="absolute right-2 top-2 flex size-9 items-center justify-center rounded-full text-muted hover:text-ink"><X size={18} /></button>
      <span className="flex size-12 items-center justify-center rounded-full bg-mist text-link"><MessageCircle size={22} /></span>
      <h2 id="text-postcard-title" className="type-title mt-3">You can text Postcard</h2>
      <p className="mt-1 text-sm text-ink-soft">Plan trips, check hotel rates and send bookings by text, like texting a friend who knows where everyone’s been.</p>
      <div aria-hidden="true" className="panel-inset mt-3 space-y-2 p-3 text-sm">
        <p className="ml-auto w-fit max-w-[85%] rounded-2xl bg-link px-3 py-1.5 text-paper">Dinner ideas near our hotel in Rome?</p>
        <p className="w-fit max-w-[90%] rounded-2xl bg-chip px-3 py-1.5 text-ink">Your friend Ali loved Roscioli. Want me to add it for Tuesday?</p>
      </div>
      {linked ? <p role="status" className="mt-4 text-sm font-semibold text-link">You’re linked! Save {info.label} as Postcard and text it anytime.</p>
      : code ? <div className="mt-4 space-y-2 text-sm">
        <p>Text <strong>{message}</strong> to <strong>{info.label}</strong> from your phone.</p>
        <a href={`sms:${info.number}?&body=${encodeURIComponent(message)}`} className="btn btn-primary w-full">Open Messages</a>
      </div>
      : <button type="button" disabled={pending} onClick={() => startTransition(async () => { setError(''); const result = await startPhoneLink(); if ('code' in result && result.code) setCode(result.code); else setError(result.error ?? 'Please try again.') })} className="btn btn-primary mt-4 w-full">{pending ? 'One moment…' : 'Link my phone'}</button>}
      {error && <p role="alert" className="mt-2 text-sm text-danger">{error}</p>}
      <button type="button" onClick={close} className="btn btn-outline mt-2 w-full">{linked ? 'Done' : 'Not now'}</button>
    </section>
  </div>
}
