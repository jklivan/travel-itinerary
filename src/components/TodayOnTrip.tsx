'use client'

import { useEffect, useState } from 'react'
import Link from 'next/link'
import { Hotel, MapPin } from 'lucide-react'
import BottomSheet from '@/components/ui/BottomSheet'
import { daysBetween, formatDate, formatTime } from '@/lib/placeDates'
import type { TodayPlace, TodayTrip } from '@/lib/todayOnTrip'

// On a trip (with dates), today's plan pops up over the feed the first time the app is opened each day, so there's no
// going to My Trips, opening the trip and scrolling to today (Derek's family, 12/24). Closed, it stays a line at the top
// of the feed that opens it again. The day comes from the phone's own date, which is where they are.

type Today = { trip: TodayTrip; day: number; date: string; places: TodayPlace[]; hotel: TodayPlace | null }

const mealLabel: Record<string, string> = { breakfast: 'Breakfast', brunch: 'Brunch', lunch: 'Lunch', dinner: 'Dinner', drinks: 'Drinks', dessert: 'Dessert', coffee: 'Coffee', bakery: 'Bakery' }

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

function pickToday(trips: TodayTrip[]): Today | null {
  const date = new Date().toLocaleDateString('en-CA')
  const options = trips.flatMap(trip => {
    const day = daysBetween(trip.start, date) + 1
    if (day < 1 || day > trip.lastDay) return []
    const places = trip.places.filter(place => place.day === day && place.type !== 'hotel').sort((a, b) => (a.time ?? '99') < (b.time ?? '99') ? -1 : 1)
    const hotel = hotelFor(trip.places, day)
    return places.length || hotel ? [{ trip, day, date, places, hotel }] : []
  })
  // The trip planned together first (someone with their own copy of the family trip), then the fuller day.
  return options.sort((a, b) => b.trip.people - a.trip.people || b.places.length - a.places.length)[0] ?? null
}

export default function TodayOnTrip({ trips }: { trips: TodayTrip[] }) {
  const [today, setToday] = useState<Today | null>(null)
  const [open, setOpen] = useState(false)
  useEffect(() => {
    const found = pickToday(trips)
    if (!found) return
    const key = `today-on-trip:${found.trip.id}:${found.date}`
    const seen = localStorage.getItem(key) === '1'
    localStorage.setItem(key, '1')
    // Worked out on the phone (its date), so set once it has mounted.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setToday(found)
    setOpen(!seen)
  }, [trips])
  if (!today) return null
  const where = today.places[0]?.where ?? today.hotel?.where ?? today.trip.title
  return <>
    <div className="panel-hint mb-4 flex items-center justify-between gap-3 px-4 py-3">
      <p className="min-w-0 text-sm text-ink"><span className="font-medium">Today in {where}</span>{today.places.length ? ` · ${today.places.length} planned` : ''}</p>
      <button type="button" onClick={() => setOpen(true)} className="btn btn-primary btn-sm shrink-0">See today</button>
    </div>
    {open && <BottomSheet title={`Today in ${where}`} label={`Today’s plan in ${where}`} onClose={() => setOpen(false)}
      footer={<Link href={today.trip.href} className="btn btn-primary w-full">Open the whole trip</Link>}>
      <p className="text-sm text-muted">{formatDate(today.date)} · Day {today.day} of {today.trip.title}</p>
      {today.hotel && <p className="mt-3 flex items-center gap-1.5 text-sm text-link"><Hotel size={16} />Staying at {today.hotel.name}</p>}
      {today.places.length ? <ol className="mt-3 divide-y divide-line-soft">
        {today.places.map(place => <li key={place.id} className="flex items-center gap-3 py-3">
          <span className="w-16 shrink-0 text-sm text-muted">{place.time ? formatTime(place.time) : 'Anytime'}</span>
          <Link href={`${today.trip.href}#place-${place.id}`} className="min-w-0 flex-1">
            <span className="block break-words font-medium text-ink">{place.name}</span>
            {(place.type === 'food_drink' && place.mealType && mealLabel[place.mealType]) || place.address
              ? <span className="block truncate text-xs text-muted">{[place.type === 'food_drink' && place.mealType ? mealLabel[place.mealType] : '', place.address].filter(Boolean).join(' · ')}</span> : null}
          </Link>
          <a href={mapsUrl(place)} target="_blank" rel="noopener noreferrer" aria-label={`Directions to ${place.name}`} className="btn-icon"><MapPin size={18} /></a>
        </li>)}
      </ol> : <p className="mt-3 text-sm text-muted">Nothing planned for today yet.</p>}
    </BottomSheet>}
  </>
}
