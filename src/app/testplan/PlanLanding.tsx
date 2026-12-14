'use client'

import Link from 'next/link'
import { useState, type ReactNode } from 'react'
import { ChevronRight, History, MessageCircle } from 'lucide-react'
import TextingNote, { type Texting } from './TextingNote'

// What the start page loads besides the past chats (nothing yet; it marks a new chat that isn't about a trip).
export type Landing = Record<string, never>

// Tapped, these are asked straight away.
const IDEAS = ['Plan a family trip to Italy', 'Find hotels for a weekend away', 'Where are my friends traveling?']

// Plan with Postcard's start page (the bottom bar's Plan button), as Jen laid it out (12/14): the title with the past
// chats (the clock), "Where are we going?", a few ideas to tap, the latest chats to carry on, and the message box at
// the bottom (the chat's own, so files can be attached here too). New trips, imports and Saved are in My Trips.
export default function PlanLanding({ texting, history, busy, onSend, composer }: { texting: Texting | null; history: { id: string; topic: string }[]; busy: boolean; onSend: (text: string) => void; composer: ReactNode }) {
  const [showHistory, setShowHistory] = useState(false)

  return <div className="mx-auto flex min-h-[calc(100dvh-4.5rem-var(--app-bottom-clearance))] max-w-2xl flex-col px-4 pt-4 text-ink">
    <header className="relative px-12 text-center">
      <h1 className="type-title">Plan with Postcard</h1>
      <p className="mt-0.5 font-[family-name:var(--font-playfair)] text-sm italic text-ink-soft">Your personal travel planner</p>
      {history.length > 0 && <button type="button" onClick={() => setShowHistory(open => !open)} aria-expanded={showHistory} aria-controls="all-chats" aria-label="Past chats" className="absolute right-0 top-0 inline-flex size-11 items-center justify-center text-link"><History size={22} /></button>}
    </header>
    {showHistory && <section id="all-chats" aria-label="Past chats" className="panel mt-4 p-2">
      <ul className="divide-y divide-line-soft">{history.map(chat => <li key={chat.id}><Link href={`/testplan?chat=${chat.id}`} className="flex items-center gap-3 px-2 py-3 text-sm text-ink">
        <span className="min-w-0 flex-1 truncate">{chat.topic}</span><ChevronRight size={16} className="shrink-0 text-link" /></Link></li>)}</ul>
    </section>}
    {texting && <TextingNote texting={texting} className="mt-4" />}

    <section className="mt-8" aria-labelledby="plan-heading">
      <h2 id="plan-heading" className="page-title">Where are we going?</h2>
      <p className="mt-2 font-[family-name:var(--font-playfair)] text-lg text-ink-soft">Let’s plan something you’ll love.</p>
      <p className="mt-8 font-[family-name:var(--font-playfair)] italic text-ink-soft">A few ideas to get started</p>
      <ul className="mt-2 space-y-1">{IDEAS.map(idea => <li key={idea}>
        <button type="button" disabled={busy} onClick={() => onSend(idea)} className="flex min-h-11 items-center gap-3 text-left font-[family-name:var(--font-playfair)] text-lg text-ink hover:text-link">
          <span aria-hidden="true" className="size-1.5 shrink-0 rounded-full bg-link" />“{idea}”</button>
      </li>)}</ul>
    </section>

    {history.length > 0 && <section className="mt-8" aria-labelledby="continue-heading">
      <h2 id="continue-heading" className="type-body font-semibold text-link">Continue planning</h2>
      <ul className="mt-3 space-y-2">{history.slice(0, 3).map(chat => <li key={chat.id}><Link href={`/testplan?chat=${chat.id}`} className="panel flex min-h-14 items-center gap-3 px-4 py-3 text-sm text-ink transition-colors hover:bg-cream">
        <MessageCircle size={18} className="shrink-0 text-link" /><span className="min-w-0 flex-1 truncate">{chat.topic}</span><ChevronRight size={18} className="shrink-0 text-link" /></Link></li>)}</ul>
    </section>}

    {/* The message box stays at the bottom of the screen, just above the bottom bar, while the page scrolls under it. */}
    <div className="sticky bottom-[calc(var(--app-bottom-clearance)-1.5rem)] z-10 -mx-4 mt-auto bg-paper px-4 pb-[calc(0.75rem+1.5rem)] pt-3">{composer}</div>
  </div>
}
