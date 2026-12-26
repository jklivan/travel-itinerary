'use client'

import { useEffect, useRef, useState } from 'react'
import Link from 'next/link'
import { ArrowRight, BedDouble, Check, Coffee, Compass, IceCreamCone, MapPin, Utensils, UtensilsCrossed, Wine, X } from 'lucide-react'
import { StarPicker } from '@/components/ui/Stars'
import CardPlacePhoto from '@/components/CardPlacePhoto'
import { updatePlace } from '@/actions/placeQuickEdit'
import { askForNotifications } from '@/components/NativeNotifications'
import { daysBetween, formatDate, formatTime } from '@/lib/placeDates'
import { sizedPhoto } from '@/lib/photoSizing'
import type { TodayPlace, TodayTrip } from '@/lib/todayOnTrip'

// On a trip (with dates), today's plan pops up over the feed the first time the app is opened each day, so there's no
// going to My Trips, opening the trip and scrolling to today (Derek's family, 12/24; the look is Jen's mockup): the
// trip's photo, today's places in order, and below them the places from earlier days they haven't rated, with stars
// to tap. Closed, it stays a line at the top of the feed that opens it again. The day comes from the phone's own date,
// which is where they are.

export type Today = { trip: TodayTrip; day: number; date: string; places: TodayPlace[]; hotel: TodayPlace | null; toRate: TodayPlace[] }

const MEAL: Record<string, string> = { breakfast: 'Breakfast', brunch: 'Brunch', lunch: 'Lunch', dinner: 'Dinner', drinks: 'Drinks', dessert: 'Dessert', coffee: 'Coffee', bakery: 'Bakery' }

function PlaceIcon({ place }: { place: TodayPlace }) {
  const meal = place.mealType ?? ''
  const Icon = place.type === 'hotel' ? BedDouble : place.type !== 'food_drink' ? Compass
    : ['breakfast', 'brunch', 'coffee', 'bakery'].includes(meal) ? Coffee : meal === 'drinks' ? Wine : meal === 'dessert' ? IceCreamCone : meal === 'dinner' ? UtensilsCrossed : Utensils
  return <span className="relative z-10 grid size-9 shrink-0 place-items-center rounded-full border border-mist-line bg-mist text-link"><Icon size={16} /></span>
}

function mapsUrl(place: TodayPlace) {
  const url = new URL('https://www.google.com/maps/search/')
  url.searchParams.set('api', '1')
  url.searchParams.set('query', [place.name, place.address].filter(Boolean).join(', '))
  if (place.placeId) url.searchParams.set('query_place_id', place.placeId)
  return url.toString()
}

// Where they sleep the night before (or check in today).
function hotelFor(places: TodayPlace[], day: number) {
  const hotels = places.filter(place => place.type === 'hotel')
  const covers = (place: TodayPlace, night: number) => place.day <= night && night < place.day + Math.max(place.nights ?? 1, 1)
  return hotels.find(place => covers(place, day - 1)) ?? hotels.find(place => covers(place, day)) ?? null
}

const byTime = (a: TodayPlace, b: TodayPlace) => (a.time ?? '99') < (b.time ?? '99') ? -1 : 1

export function pickToday(trips: TodayTrip[]): Today | null {
  const date = new Date().toLocaleDateString('en-CA')
  const options = trips.flatMap(trip => {
    const day = daysBetween(trip.start, date) + 1
    if (day < 1 || day > trip.lastDay) return []
    const places = trip.places.filter(place => place.day === day && place.type !== 'hotel').sort(byTime)
    const hotel = hotelFor(trip.places, day)
    // Earlier days' places they haven't given stars (not hotels), the latest first.
    const toRate = trip.places.filter(place => place.day < day && place.type !== 'hotel' && !place.rated).sort((a, b) => b.day - a.day || byTime(a, b)).slice(0, 5)
    return places.length || hotel || toRate.length ? [{ trip, day, date, places, hotel, toRate }] : []
  })
  // The trip planned together first (someone with their own copy of the family trip), then the fuller day.
  return options.sort((a, b) => b.trip.people - a.trip.people || b.places.length - a.places.length)[0] ?? null
}

const shortDate = (date: string) => new Date(`${date}T00:00:00Z`).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' })

function RateRow({ place, today }: { place: TodayPlace; today: Today }) {
  const [stars, setStars] = useState(0)
  const [state, setState] = useState<'' | 'saving' | 'saved' | 'error'>('')
  const ago = today.day - place.day
  return <li className="flex items-center justify-between gap-2 py-2">
    <span className="min-w-0">
      <span className="block break-words text-sm font-medium text-ink">{place.name}</span>
      <span className="block text-xs text-muted">{ago === 1 ? 'Yesterday' : `Day ${place.day}`}{state === 'saved' ? ' · Saved' : state === 'error' ? ' · Couldn’t save, try again' : ''}</span>
    </span>
    {state === 'saved' && stars ? <span className="flex shrink-0 items-center gap-1 text-sm text-link"><Check size={16} />{stars} ★</span>
      : <StarPicker value={stars} name={place.name} size={20} disabled={state === 'saving'} onChange={async value => {
        if (!value) return
        setStars(value); setState('saving')
        const result = await updatePlace(place.id, { kind: 'rating', rating: value }).catch(() => ({ error: 'failed' }))
        setState(result && 'error' in result && result.error ? 'error' : 'saved')
      }} />}
  </li>
}

// The key that marks today's card as seen (popped up once) on this phone.
export const seenKey = (today: Today) => `today-on-trip:${today.trip.id}:${today.date}`
// And the day one was last seen, so coming back to the app later that day doesn't ask the server again.
export const SEEN_DAY = 'today-on-trip:day'
export function markSeen(today: Today) {
  localStorage.setItem(seenKey(today), '1')
  localStorage.setItem(SEEN_DAY, today.date)
}

// At the top of the feed: today's line, and the card popping up the first time today (components/TodayOnTripPopup
// pops it up wherever else the app opens).
export default function TodayOnTrip({ trips }: { trips: TodayTrip[] }) {
  const [today, setToday] = useState<Today | null>(null)
  const [open, setOpen] = useState(false)
  // Once, on opening the app: a rating saved from here refreshes the page (and these trips), which mustn't close it.
  const started = useRef(false)
  useEffect(() => {
    if (started.current) return
    started.current = true
    const found = pickToday(trips)
    if (!found) return
    const seen = localStorage.getItem(seenKey(found)) === '1'
    markSeen(found)
    // Worked out on the phone (its date), so set once it has mounted.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setToday(found)
    setOpen(!seen)
    // On a trip is a good moment to ask for full notifications (iPhones start them quiet: no banner).
    if (seen) askForNotifications('trip')
  }, [trips])
  if (!today) return null
  return <>
    <div className="panel-hint mb-4 flex items-center justify-between gap-3 px-4 py-3">
      <p className="min-w-0 text-sm text-ink"><span className="font-medium">Today in {placeName(today)}</span>{today.places.length ? ` · ${today.places.length} planned` : ''}</p>
      <button type="button" onClick={() => setOpen(true)} className="btn btn-primary btn-sm shrink-0">See today</button>
    </div>
    {open && <TodayCard today={today} onClose={() => setOpen(false)} />}
  </>
}

const placeName = (today: Today) => today.places[0]?.where ?? today.hotel?.where ?? today.trip.title

// The card itself (Jen's mockup).
export function TodayCard({ today, onClose }: { today: Today; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null)
  const body = useRef<HTMLDivElement>(null)
  useEffect(() => {
    dialog.current?.showModal()
    // Focus starts on the plan (not the close button), so no focus ring shows on open.
    body.current?.focus({ preventScroll: true })
    const previous = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => { document.body.style.overflow = previous }
  }, [])
  const where = placeName(today)
  const close = () => { onClose(); askForNotifications('trip') }
  return <dialog ref={dialog} aria-label={`Today in ${where}`} onClose={close}
      onClick={event => { if (event.target === dialog.current) dialog.current?.close() }}
      className="m-auto max-h-[calc(100dvh-2rem)] w-[calc(100%-2rem)] panel max-w-md overflow-hidden p-0 text-ink shadow-pop backdrop:bg-ink/40">
      <div className="flex max-h-[calc(100dvh-2rem)] flex-col">
        <header className="relative shrink-0">
          {/* The trip's cover, else a photo of one of its places (or of the destination), as on its card. */}
          <div className="relative h-40 w-full bg-ink-soft">
            {today.trip.cover ? <img src={sizedPhoto(today.trip.cover, 640)} alt="" className="h-full w-full object-cover" />
              : <CardPlacePhoto tripId={today.trip.id} itemIds={[...today.places, ...today.trip.places].map(place => place.id).filter((id, index, all) => all.indexOf(id) === index).slice(0, 4)} />}
          </div>
          <div className="absolute inset-0 flex flex-col justify-end bg-gradient-to-t from-ink/75 via-ink/25 to-transparent p-5 text-white">
            <p className="text-xs font-semibold uppercase tracking-label">Your trip</p>
            <p className="font-[family-name:var(--font-playfair)] text-display uppercase leading-tight tracking-wide">{where}</p>
            <p className="text-xs font-semibold uppercase tracking-label">{shortDate(today.trip.start)} – {shortDate(today.trip.end)}</p>
          </div>
          <button type="button" aria-label="Close today’s plan" onClick={() => dialog.current?.close()} className="btn-icon absolute right-3 top-3"><X size={18} /></button>
        </header>
        <div ref={body} tabIndex={-1} className="overflow-y-auto overscroll-contain px-5 pb-5 pt-4 outline-none">
          <div className="flex items-baseline justify-between gap-3 border-b border-line-soft pb-2">
            <h2 className="type-title">Today</h2>
            <p className="type-label text-link">{formatDate(today.date)}</p>
          </div>
          {today.hotel && <p className="mt-2 flex items-center gap-1.5 text-sm text-link"><BedDouble size={16} />Staying at {today.hotel.name}</p>}
          {today.places.length ? <ol className="mt-2">
            {today.places.map((place, index) => <li key={place.id} className="relative flex items-center gap-3 py-2.5">
              {index < today.places.length - 1 && <span aria-hidden="true" className="absolute left-[17.5px] top-1/2 h-full w-px bg-mist-line" />}
              <PlaceIcon place={place} />
              <Link href={`${today.trip.href}#place-${place.id}`} onClick={() => dialog.current?.close()} className="min-w-0 flex-1 border-b border-line-soft pb-2.5">
                <span className="block text-xs font-semibold uppercase tracking-wide text-link">{place.time ? formatTime(place.time) : 'Anytime'}</span>
                <span className="block break-words font-[family-name:var(--font-playfair)] text-lg leading-snug text-ink">{place.type === 'food_drink' && place.mealType && MEAL[place.mealType] && !place.name.toLowerCase().includes(MEAL[place.mealType].toLowerCase()) ? `${MEAL[place.mealType]} at ${place.name}` : place.name}</span>
              </Link>
              <a href={mapsUrl(place)} target="_blank" rel="noopener noreferrer" aria-label={`Directions to ${place.name}`} className="btn-icon"><MapPin size={18} /></a>
            </li>)}
          </ol> : <p className="mt-3 text-sm text-muted">Nothing planned for today yet.</p>}
          <Link href={today.trip.href} onClick={() => dialog.current?.close()} className="btn btn-primary mt-4 w-full">See full itinerary<ArrowRight size={18} /></Link>
          {today.toRate.length > 0 && <section aria-labelledby="today-rate-heading" className="mt-5">
            <h3 id="today-rate-heading" className="type-label text-ink">Add your ratings</h3>
            <p className="text-xs text-muted">Your stars help friends who go after you.</p>
            <ul className="mt-1 divide-y divide-line-soft">{today.toRate.map(place => <RateRow key={place.id} place={place} today={today} />)}</ul>
          </section>}
        </div>
      </div>
    </dialog>
}
