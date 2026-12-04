'use client'

import { useEffect, useState, useTransition } from 'react'
import { useRouter } from 'next/navigation'
import { MessageCircle } from 'lucide-react'
import { connectTexting, linkedPhone, startPhoneLink, unlinkPhone } from '@/actions/textPostcard'

// Settings → Text Postcard. Not linked: a button that shows a code and opens Messages with "LINK <code>" to Postcard's number,
// then waits for that text to arrive (lib/textPostcard links the phone it came from). Linked: the number, and Unlink.
// admin (Josh): also Connect texting, which points Sendblue's incoming texts at this site.
export default function TextPostcard({ number, numberLabel, phone, admin }: { number: string; numberLabel: string; phone: string | null; admin?: boolean }) {
  const router = useRouter()
  const [code, setCode] = useState('')
  const [error, setError] = useState('')
  const [connected, setConnected] = useState('')
  const [pending, startTransition] = useTransition()
  // While a code is out, check every few seconds whether the text has linked the phone.
  useEffect(() => {
    if (!code || phone) return
    const timer = setInterval(() => { void linkedPhone().then(linked => { if (linked) { setCode(''); router.refresh() } }) }, 3000)
    return () => clearInterval(timer)
  }, [code, phone, router])
  const message = `LINK ${code}`
  return <section id="text-postcard" className="panel mt-3 scroll-mt-24 p-4" aria-labelledby="text-postcard-heading">
    <div className="flex items-center gap-4">
      <span className="flex size-11 shrink-0 items-center justify-center rounded-full bg-link/10 text-link"><MessageCircle size={22} /></span>
      <span className="min-w-0 flex-1"><span id="text-postcard-heading" className="block font-[family-name:var(--font-playfair)] text-title">Text Postcard</span>
        <span className="mt-0.5 block text-sm text-muted">{phone ? `Linked to ${phone}. Text ${numberLabel} a trip idea, a booking or a screenshot.` : 'Plan trips and send bookings by text, like texting a friend.'}</span></span>
    </div>
    {phone ? <button type="button" disabled={pending} onClick={() => startTransition(async () => { await unlinkPhone() })} className="btn btn-outline btn-sm mt-3">Unlink this phone</button>
      : code ? <div className="panel-inset mt-3 p-3 text-sm">
        <p>Text <strong>{message}</strong> to <strong>{numberLabel}</strong> from your phone. This page updates when it arrives.</p>
        <a href={`sms:${number}?&body=${encodeURIComponent(message)}`} className="btn btn-primary btn-sm mt-3">Open Messages</a>
        <p className="mt-2 text-xs text-muted">The code works for 30 minutes.</p>
      </div>
      : <button type="button" disabled={pending} onClick={() => startTransition(async () => { setError(''); const result = await startPhoneLink(); if ('code' in result && result.code) setCode(result.code); else setError(result.error ?? 'Please try again.') })} className="btn btn-primary btn-sm mt-3">Link your phone</button>}
    {admin && <div className="mt-3 border-t border-line-soft pt-3">
      <button type="button" disabled={pending} onClick={() => startTransition(async () => { setError(''); setConnected(''); const result = await connectTexting(); if ('error' in result && result.error) setError(result.error); else if ('host' in result) setConnected(result.result === 'already' ? `Sendblue already sends texts to ${result.host}.` : `Connected: Sendblue now sends texts to ${result.host}${result.result === 'moved' ? ' only (no longer to the other site)' : ''}.`) })} className="btn btn-outline btn-sm">Connect texting to this site</button>
      {connected && <p role="status" className="mt-2 text-sm text-ink">{connected}</p>}
    </div>}
    {error && <p role="alert" className="mt-2 text-sm text-danger">{error}</p>}
  </section>
}
