'use client'

import Link from 'next/link'
import { useState } from 'react'
import { ArrowUp, ChevronDown, ChevronRight } from 'lucide-react'
import Image from 'next/image'
import TextingNote, { type Texting } from './TextingNote'
import { BUDGETS, TRAVELERS, VIBES, type TravelPreferences } from '@/lib/travelPreferences'

// What the start page loads besides the past chats: up to three photos from trips people they follow posted (the
// polaroids at the top).
export type Landing = { heroPhotos?: string[] }

// Postcard's own photos for the polaroids when friends haven't posted enough trips with covers.
const BRAND_PHOTOS = ['/brand/plan-postcard-capri.jpg', '/brand/welcome-harbor.jpg', '/brand/plan-hero-capri-sunny.jpg']
// Who's going, in short (#222).
const SHORT_TRAVELERS: Record<typeof TRAVELERS[number], string> = { Solo: 'Solo', Couple: 'Couples', 'Family with kids': 'With kids', Friends: 'Friends' }
const TILTS = ['-rotate-6 translate-y-2', 'z-10 -translate-y-1', 'rotate-6 translate-y-2']

// Plan with Postcard's start page (the bottom bar's Plan button), just the AI: polaroids, the question box, optional
// trip preferences (passed to the planner with the question) and the past chats. New trips, imports, plans to carry
// on with and Saved are all in My Trips.
export default function PlanLanding({ landing, texting, history, busy, onSend }: { landing: Landing; texting: Texting | null; history: { id: string; topic: string }[]; busy: boolean; onSend: (text: string, preferences?: TravelPreferences) => void }) {
  const [text, setText] = useState('')
  const [showPreferences, setShowPreferences] = useState(false)
  const [allChats, setAllChats] = useState(false)
  const [travelers, setTravelers] = useState('')
  const [budget, setBudget] = useState<number | null>(null)
  const [vibes, setVibes] = useState<string[]>([])
  const picked = !!(travelers || budget || vibes.length)
  function submit() {
    const message = text.trim()
    if (!message || busy) return
    onSend(message, picked ? { travelers, length: '', budget, destinationTypes: [], activities: [], vibes } : undefined)
  }
  const photos = [...(landing.heroPhotos ?? []), ...BRAND_PHOTOS].slice(0, 3)
  const chats = allChats ? history : history.slice(0, 8)

  return <div className="mx-auto max-w-2xl px-4 pb-7 pt-4 text-ink">
    {/* Jen's layout (#216): no box; the title first, then the photos, the question and the ways in, like the other pages. */}
    <section aria-labelledby="plan-heading">
      {texting && <TextingNote texting={texting} className="mb-4" />}
      <h1 id="plan-heading" className="page-title whitespace-nowrap">Plan with Postcard</h1>
      <p className="page-subtitle !text-base !text-ink-soft">Ideas, itineraries, hotels and restaurants, based on what you and your friends love.</p>
      {/* Three polaroids of trips (friends' when they've posted some), slightly fanned. */}
      <div aria-hidden="true" className="mt-6 flex justify-center px-1">
        {photos.map((photo, index) => <span key={photo} className={`photo-polaroid -mx-2.5 w-[38%] max-w-56 ${TILTS[index]}`}>
          <span className="photo-polaroid-image relative block aspect-[5/4]"><Image src={photo} alt="" fill sizes="(min-width: 640px) 224px, 38vw" className="object-cover" /></span>
        </span>)}
      </div>
      <form className="mt-7 flex items-center gap-2" onSubmit={event => { event.preventDefault(); submit() }}>
        <label className="min-w-0 flex-1"><span className="sr-only">Tell me about your trip</span>
          <input value={text} onChange={event => setText(event.target.value)} maxLength={4000} placeholder="Plan 5 days in Mallorca with kids" className="field" /></label>
        <button type="submit" disabled={busy || !text.trim()} aria-label="Ask Postcard" className="btn btn-primary w-11 shrink-0 !px-0"><ArrowUp size={18} /></button>
      </form>
      <div className="mt-3 text-sm">
        <button type="button" aria-expanded={showPreferences} onClick={() => setShowPreferences(open => !open)} className="inline-flex items-center gap-1 font-medium text-link">
          Trip preferences{picked ? ' · set' : ''}<ChevronDown size={16} className={`transition-transform ${showPreferences ? 'rotate-180' : ''}`} /></button>
      </div>
      {/* All optional: whatever's picked goes to the planner with the question. */}
      {/* Compact, as Jen laid it out (#222): short labels, smaller pills, no When (the question covers it). */}
      {showPreferences && <div className="panel-inset mt-3 space-y-3 p-3">
        <Choices label="Who’s going" options={TRAVELERS.map(value => ({ value, label: SHORT_TRAVELERS[value] }))} chosen={[travelers]} onPick={value => setTravelers(current => current === value ? '' : value)} />
        <Choices label="Budget" options={BUDGETS.map(option => ({ value: String(option.value), label: option.label }))} chosen={[String(budget)]} onPick={value => setBudget(current => current === Number(value) ? null : Number(value))} />
        <Choices label="Vibe" options={VIBES.map(value => ({ value, label: value === 'Relaxing' ? 'Relax' : value }))} chosen={vibes} onPick={value => setVibes(current => current.includes(value) ? current.filter(item => item !== value) : [...current, value])} />
      </div>}
    </section>

    {history.length > 0 && <section className="mt-6" aria-labelledby="chats-heading">
      <div className="mb-1 flex items-baseline justify-between gap-3"><h2 id="chats-heading" className="type-title trip-title tracking-normal">Past chats</h2>
        {history.length > 8 && <button type="button" onClick={() => setAllChats(open => !open)} className="inline-flex shrink-0 items-center text-sm text-link">{allChats ? 'Show fewer' : 'See all'}<ChevronRight size={16} /></button>}</div>
      <ul className="divide-y divide-line-soft">
        {chats.map(chat => <li key={chat.id}><Link href={`/testplan?chat=${chat.id}`} className="flex items-center gap-3 py-3 text-sm text-ink">
          <span className="min-w-0 flex-1 truncate">{chat.topic}</span><ChevronRight size={16} className="shrink-0 text-link" /></Link></li>)}
      </ul>
    </section>}
  </div>
}

function Choices({ label, options, chosen, onPick }: { label: string; options: { value: string; label: string }[]; chosen: string[]; onPick: (value: string) => void }) {
  return <fieldset><legend className="field-label mb-1.5">{label}</legend>
    <div className="flex flex-wrap gap-1.5">{options.map(option => <button key={option.value} type="button" aria-pressed={chosen.includes(option.value)} onClick={() => onPick(option.value)} className="chip min-h-8 px-2.5">{option.label}</button>)}</div>
  </fieldset>
}
