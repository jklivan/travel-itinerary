'use client'

import { useEffect, useRef, useState } from 'react'
import Link from 'next/link'
import { ArrowRight, ChevronRight, FileText, Mail, PenLine } from 'lucide-react'
import CopyButton from '@/components/ui/CopyButton'
import { createInbox, myInbox } from '@/actions/inbox'

const SEEN_KEY = 'postcard-post-intro-seen'
export function postIntroSeen() { try { return !!localStorage.getItem(SEEN_KEY) } catch { return true } }
function markSeen() { try { localStorage.setItem(SEEN_KEY, '1') } catch { /* storage unavailable */ } }

const WAYS = [
  { key: 'notes', Icon: FileText, title: 'Upload your notes', text: 'A PDF, doc, screenshot or notes you paste in.' },
  { key: 'email', Icon: Mail, title: 'Email it to Postcard', text: 'Forward it to your own Postcard address.' },
  { key: 'hand', Icon: PenLine, title: 'Add it by hand', text: 'Search for each place yourself.' },
] as const

// The first time someone taps Post: a few cards (Next, or swipe; each way on the first card opens its own) on the three ways to bring in a trip they've
// already been on (upload notes, email it in, add it by hand), ending on those three as choices. Skip, or reaching
// the last card, marks it seen; after that Post opens straight to the usual sheet. onDone: back to that sheet
// (picking one of their unposted trips instead).
export default function PostIntro({ onDone, hasTrips }: { onDone: () => void; hasTrips: boolean }) {
  const [step, setStep] = useState(0)
  const [address, setAddress] = useState<string | null>(null)
  const [making, setMaking] = useState(false)
  const [error, setError] = useState('')
  const [showEmail, setShowEmail] = useState(false)
  useEffect(() => { void myInbox().then(result => setAddress(result.address), () => {}) }, [])
  const last = step === 4
  useEffect(() => { if (last) markSeen() }, [last])

  async function getAddress() {
    setMaking(true); setError('')
    try { const result = await createInbox(); if (result.address) setAddress(result.address); else setError(result.error ?? 'Couldn’t make your address. Please try again.') }
    catch { setError('Couldn’t make your address. Please try again.') } finally { setMaking(false) }
  }
  const addressBox = address
    ? <div className="panel-inset flex items-center gap-2 p-3 text-sm"><span className="min-w-0 flex-1 select-all break-all text-ink">{address}</span><CopyButton text={address} label="Copy your Postcard address" /></div>
    : <button type="button" disabled={making} onClick={() => void getAddress()} className="btn btn-primary btn-sm"><Mail size={16} />{making ? 'Making your address…' : 'Get my address'}</button>

  const cards = [
    <>
      <h2 className="type-title">Three ways to post a trip you’ve been on</h2>
      <p className="mt-2 text-base text-muted">Bring in the places you went, add your pictures, then post it. Here’s each way.</p>
      <ul className="mt-4 space-y-3">
        {WAYS.map(({ key, Icon, title, text }, i) => <li key={key} className="panel-hint"><button type="button" onClick={() => setStep(i + 1)} className="flex w-full items-center gap-3 p-4 text-left">
          <span className="flex size-10 shrink-0 items-center justify-center rounded-full bg-link/10 text-link"><Icon size={18} /></span>
          <span className="min-w-0 flex-1"><span className="block font-semibold text-ink">{i + 1}. {title}</span><span className="block text-sm text-muted">{text}</span></span>
          <ChevronRight size={18} className="shrink-0 text-link" />
        </button></li>)}
      </ul>
    </>,
    <>
      <Way Icon={FileText} n={1} title="Upload your notes" />
      <p className="mt-2 text-base text-muted">Have an itinerary, booking emails or notes from the trip? Upload them and Postcard finds the hotels, restaurants and things you did.</p>
      <Steps items={['Upload a PDF, doc or screenshot, or paste your notes', 'Add your pictures', 'Post it']} />
    </>,
    <>
      <Way Icon={Mail} n={2} title="Email it to Postcard" />
      <p className="mt-2 text-base text-muted">Forward confirmations, an itinerary or notes to your own Postcard address, or have your travel agent or AI assistant send them. Postcard makes the trip and emails you back.</p>
      <p className="field-label mb-1.5 mt-4">Your Postcard address</p>
      {addressBox}
      {error && <p role="alert" className="mt-2 text-sm text-danger">{error}</p>}
      {address && <p className="mt-2 text-xs text-muted">Only mail from your account email is accepted. To let your agent or assistant send, add their address in <Link href="/settings/email" className="text-link underline">Send trips to Postcard</Link>.</p>}
    </>,
    <>
      <Way Icon={PenLine} n={3} title="Add it by hand" />
      <p className="mt-2 text-base text-muted">No notes? Start with where you went, then add each place yourself.</p>
      <Steps items={['Say where you went and when', 'Search for each hotel, restaurant and thing you did', 'Rate them, add your pictures and post it']} />
    </>,
    <>
      <h2 className="type-title">How do you want to start?</h2>
      <div className="mt-4 space-y-3">
        <ChoiceLink href="/plan?from=post&import=1" Icon={FileText} title="Upload your notes" text="PDF, doc, screenshot or pasted notes" />
        <div className="panel-hint">
          <button type="button" aria-expanded={showEmail} onClick={() => setShowEmail(open => !open)} className="flex w-full items-center gap-3 p-4 text-left text-ink">
            <Mail size={28} strokeWidth={1.5} className="shrink-0 text-link" />
            <span className="min-w-0 flex-1"><span className="block font-semibold">Email it to Postcard</span><span className="block text-sm text-muted">{address ? 'Show my address' : 'Get your own address'}</span></span>
            <ChevronRight size={18} className={`shrink-0 text-link transition-transform ${showEmail ? 'rotate-90' : ''}`} />
          </button>
          {showEmail && <div className="space-y-2 px-4 pb-4">{addressBox}{error && <p role="alert" className="text-sm text-danger">{error}</p>}</div>}
        </div>
        <ChoiceLink href="/plan?from=post" Icon={PenLine} title="Start by hand" text="Add each place yourself" />
      </div>
      {hasTrips && <button type="button" onClick={onDone} className="mt-4 w-full text-center text-sm font-semibold text-link">Or post a trip you’ve started</button>}
    </>,
  ]

  // Swipe left for the next card, right for the one before (a mostly sideways swipe, so scrolling isn't caught).
  const touch = useRef<{ x: number; y: number } | null>(null)
  return <div>
    <div className="min-h-80" onTouchStart={event => { touch.current = { x: event.touches[0].clientX, y: event.touches[0].clientY } }}
      onTouchEnd={event => {
        const start = touch.current; touch.current = null
        if (!start) return
        const dx = event.changedTouches[0].clientX - start.x, dy = event.changedTouches[0].clientY - start.y
        if (Math.abs(dx) < 50 || Math.abs(dx) < Math.abs(dy) * 1.5) return
        setStep(current => Math.max(0, Math.min(cards.length - 1, current + (dx < 0 ? 1 : -1))))
      }}>{cards[step]}</div>
    <div aria-hidden="true" className="flex justify-center gap-2 pt-5">
      {cards.map((_, i) => <span key={i} className={`size-2 rounded-full ${i === step ? 'bg-ink' : 'bg-line'}`} />)}
    </div>
    {!last && <div className="mt-4 flex items-center gap-3">
      {step > 0 ? <button type="button" onClick={() => setStep(step - 1)} className="btn btn-outline">Back</button>
        : <button type="button" onClick={() => { markSeen(); onDone() }} className="btn btn-outline">Skip</button>}
      <button type="button" onClick={() => setStep(step + 1)} className="btn btn-primary flex-1">Next <ArrowRight size={18} /></button>
    </div>}
  </div>
}

function Way({ Icon, n, title }: { Icon: typeof FileText; n: number; title: string }) {
  return <div className="flex items-center gap-3">
    <span className="flex size-12 shrink-0 items-center justify-center rounded-full bg-mist text-link"><Icon size={22} /></span>
    <div><p className="text-xs font-semibold uppercase tracking-label text-muted">Way {n} of 3</p><h2 className="type-title">{title}</h2></div>
  </div>
}

function Steps({ items }: { items: string[] }) {
  return <ol className="panel-inset mt-4 space-y-3 p-4">
    {items.map((item, i) => <li key={item} className="flex items-start gap-3 text-sm text-ink">
      <span className="flex size-6 shrink-0 items-center justify-center rounded-full bg-ink text-xs font-semibold text-white">{i + 1}</span>
      <span className="pt-0.5">{item}</span>
    </li>)}
  </ol>
}

function ChoiceLink({ href, Icon, title, text }: { href: string; Icon: typeof FileText; title: string; text: string }) {
  return <Link href={href} className="panel-hint flex items-center gap-3 p-4 text-left text-ink transition-colors hover:bg-mist-strong">
    <Icon size={28} strokeWidth={1.5} className="shrink-0 text-link" />
    <span className="min-w-0 flex-1"><span className="block font-semibold">{title}</span><span className="block text-sm text-muted">{text}</span></span>
    <ChevronRight size={18} className="shrink-0 text-link" />
  </Link>
}
