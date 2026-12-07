'use client'

import { useEffect, useState } from 'react'
import Link from 'next/link'
import { MessageCircle, X } from 'lucide-react'

const KEY = 'postcard.tip.textPostcard'

// A one-time pop-up in the feed for people who haven't linked a phone: you can text Postcard now, with Set it up going to
// Text Postcard in Settings. Floats above the feed like the other tips; shows once until closed, remembered on this device.
// always: the admin's preview (/?tip=text), shown even when already closed.
export default function TextPostcardTip({ always = false }: { always?: boolean }) {
  const [show, setShow] = useState(false)
  useEffect(() => {
    let seen = false
    try { seen = localStorage.getItem(KEY) === '1' } catch { /* storage off: show it this time */ }
    if (!seen || always) { const timer = setTimeout(() => setShow(true), 600); return () => clearTimeout(timer) }
  }, [always])
  function close() {
    setShow(false)
    try { localStorage.setItem(KEY, '1') } catch { /* nothing to remember it in */ }
  }
  if (!show) return null
  return <aside role="dialog" aria-label="New: text Postcard" className="fixed inset-x-4 bottom-[calc(var(--app-bottom-clearance)+0.75rem)] z-50 mx-auto flex max-w-md items-start gap-3 rounded-2xl bg-cream p-4 pr-10 shadow-pop">
    <span className="flex size-11 shrink-0 items-center justify-center rounded-full bg-link/10 text-link"><MessageCircle size={22} /></span>
    <div className="min-w-0 flex-1">
      <p className="text-sm font-semibold leading-snug text-ink">New: you can text Postcard</p>
      <p className="mt-1 text-xs leading-relaxed text-muted">Plan trips, check hotel rates and send bookings by text, like texting a friend who knows where everyone’s been.</p>
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <Link href="/settings#text-postcard" onClick={close} className="btn btn-primary btn-sm">Set it up</Link>
        <button type="button" onClick={close} className="btn btn-outline btn-sm">Not now</button>
      </div>
    </div>
    <button type="button" onClick={close} aria-label="Close" className="absolute right-2 top-2 flex size-8 items-center justify-center rounded-full text-muted hover:text-ink"><X size={18} /></button>
  </aside>
}
