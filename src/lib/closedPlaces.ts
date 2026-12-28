import { prisma } from '@/lib/prisma'
import { pushConfigured, sendToDevices } from '@/lib/push'
import { sendText } from '@/lib/sendblue'
import { placeStatus } from '@/lib/placeStatus'
import { daysBetween } from '@/lib/placeDates'
import { postedPlaces } from '@/lib/planner/tools/places'
import { searchPlaces } from '@/lib/planner/google'
import { emailable, sendTripEmail } from '@/lib/tripEmail'
import { tripTextsAllowed, tripTimeZone, localDateHour } from '@/lib/tripTexts'

// Still open? (Josh 12/27: "la savoie is now closed".) Once a week before a trip starts, then each day of it (after
// 9am where the trip is), each restaurant, hotel and thing to do on it is looked up on Google (lib/placeStatus).
// One that's closed for good, or closed for now, is a notification to everyone on the trip (and a text for trip-text
// testers), once per place and status: recorded as a TripText (kind 'closed', the place's id for the trip and the
// status for the day) so it isn't said again, while the place itself is left as it is. Places already done
// (earlier days) and alternatives (__option) aren't checked. Turned off with trip updates in Settings.

const log = (...parts: unknown[]) => console.log('[closed-places]', ...parts)
const AHEAD_DAYS = 7

const iso = (date: Date) => date.toISOString().slice(0, 10)
const dayName = (date: string) => new Date(`${date}T00:00:00Z`).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC' })

const tripSelect = { id: true, title: true, visibility: true, startDate: true, endDate: true, durationDays: true, userId: true,
  destinations: { orderBy: { order: 'asc' as const }, select: { name: true, country: true, lat: true, lng: true,
    items: { where: { type: { not: 'transport' } }, select: { id: true, name: true, type: true, mealType: true, dayIndex: true, nights: true, placeId: true, tags: true } } } },
  user: { select: { id: true, email: true, phone: true, phoneVerifiedAt: true, tripTexts: true } },
  members: { where: { status: 'joined' }, select: { user: { select: { id: true, email: true, phone: true, phoneVerifiedAt: true, tripTexts: true } } } } }

type Found = { id: string; name: string; type: string; mealType: string | null; day: number | null; status: 'closed' | 'paused'; where: string; country: string | null }

// The places on a trip that Google says are closed and haven't been mentioned yet (from today on).
async function closedOn(trip: { userId: string; destinations: { name: string; country: string | null; items: { id: string; name: string; type: string; mealType: string | null; dayIndex: number | null; nights: number | null; placeId: string | null; tags: string[] }[] }[] }, today: number, recheck = false) {
  const found: Found[] = []
  const told = recheck ? new Set<string>() : new Set((await prisma.tripText.findMany({ where: { userId: trip.userId, kind: 'closed', tripId: { in: trip.destinations.flatMap(stop => stop.items.map(item => item.id)) } }, select: { tripId: true, day: true } })).map(row => `${row.tripId}:${row.day}`))
  for (const stop of trip.destinations) {
    const city = stop.name.split(',')[0].trim()
    for (const item of stop.items) {
      if (item.tags.includes('__option')) continue
      // Done already (a hotel counts until its last night).
      if (item.dayIndex != null && item.dayIndex + Math.max(item.type === 'hotel' ? item.nights ?? 1 : 1, 1) - 1 < today) continue
      const status = await placeStatus({ placeId: item.placeId, name: item.name, city, country: stop.country, type: item.type })
      if ((status === 'closed' || status === 'paused') && !told.has(`${item.id}:${status}`)) found.push({ id: item.id, name: item.name, type: item.type, mealType: item.mealType, day: item.dayIndex, status, where: city, country: stop.country })
    }
  }
  return found
}

// Somewhere else instead (Josh 12/27): places friends loved there of the same kind (4★ or more; then other
// travellers'), not already on the trip; else Google's best-rated open ones nearby. Only for the first closed place.
type Idea = { name: string; why: string }
const KIND: Record<string, string> = { hotel: 'hotel', activity: 'things to do', food_drink: 'restaurant' }
async function instead(place: Found, userId: string, onTrip: Set<string>): Promise<Idea[]> {
  const fresh = (name: string) => !onTrip.has(name.toLowerCase())
  let picks = (await postedPlaces(userId, place.where, { friends: true, type: place.type, minRating: 4 }).catch(() => [])).filter(found => fresh(found.name))
  if (picks.length < 2) picks = [...picks, ...(await postedPlaces(userId, place.where, { friends: false, type: place.type, minRating: 4 }).catch(() => [])).filter(found => fresh(found.name))]
  const seen = new Set<string>()
  const ideas: Idea[] = picks.sort((a, b) => (b.rating ?? 0) - (a.rating ?? 0)).filter(found => !seen.has(found.name.toLowerCase()) && !!seen.add(found.name.toLowerCase()))
    .slice(0, 3).map(found => ({ name: found.name, why: `${found.friend ?? 'a traveller'}${found.rating ? `, ${found.rating}★` : ''}` }))
  if (ideas.length >= 2) return ideas
  const what = place.type === 'food_drink' && place.mealType ? `${place.mealType.split(',')[0]} restaurant` : KIND[place.type] ?? 'places'
  const google = await searchPlaces(`best ${what} in ${[place.where, place.country].filter(Boolean).join(', ')}`, undefined, 8).catch(() => [])
  for (const found of google.filter(found => found.status === 'OPERATIONAL' && (found.rating ?? 0) >= 4.3 && (found.ratings ?? 0) >= 50 && fresh(found.name) && !seen.has(found.name.toLowerCase()) && found.name.toLowerCase() !== place.name.toLowerCase())
    .sort((a, b) => (b.rating ?? 0) - (a.rating ?? 0)).slice(0, 3 - ideas.length)) ideas.push({ name: found.name, why: `${found.rating} on Google` })
  return ideas
}

function message(trip: { id: string; title: string; visibility: string; startDate: Date }, places: Found[], ideas: Idea[], origin: string) {
  const href = `${origin}/${trip.visibility === 'draft' ? 'plan' : 'itinerary'}/${trip.id}`
  const when = (place: Found) => place.day ? ` (${dayName(iso(new Date(trip.startDate.getTime() + (place.day - 1) * 86_400_000)))})` : ''
  const line = (place: Found) => `${place.name}${when(place)} is ${place.status === 'closed' ? 'closed for good' : 'closed for now'}, Google says.`
  const title = places.length === 1 ? `${places[0].name} ${places[0].status === 'closed' ? 'has closed' : 'is closed for now'}` : `${places.length} places on ${trip.title} are closed`
  const suggest = ideas.length ? ` Instead${places.length > 1 ? ` of ${places[0].name}` : ''}: ${ideas.map(idea => `${idea.name} (${idea.why})`).join(', ')}.` : ' You may want to find somewhere else.'
  const body = `${places.map(line).join(' ')}${suggest}`
  return { title, body, text: `${title}: ${body}\n\n${href}#place-${places[0].id}`, url: `${href}#place-${places[0].id}` }
}

export async function checkClosedPlaces(origin: string, now = new Date()) {
  const trips = await prisma.itinerary.findMany({ where: { datesFlexible: false, startDate: { lte: new Date(now.getTime() + (AHEAD_DAYS + 1) * 86_400_000) }, endDate: { gte: new Date(now.getTime() - 86_400_000) } }, take: 300, select: tripSelect })
  const report = { trips: trips.length, checked: 0, closed: 0, pushed: 0, texted: 0, emailed: 0 }
  for (const trip of trips) {
    const people = [trip.user, ...trip.members.flatMap(member => member.user ? [member.user] : [])]
      .filter((person, index, all) => all.findIndex(other => other.id === person.id) === index && person.tripTexts)
    if (!people.length || !trip.destinations.some(stop => stop.items.length)) continue
    const zone = await tripTimeZone(trip)
    if (!zone) continue
    const local = localDateHour(zone, now)
    const day = daysBetween(iso(trip.startDate), local.date) + 1
    const lastDay = trip.durationDays ?? daysBetween(iso(trip.startDate), iso(trip.endDate)) + 1
    if (local.hour < 9 || local.hour >= 21 || day < 1 - AHEAD_DAYS || day > lastDay) continue
    // Before the trip, once (the first day it's within a week); on the trip, every day (Josh 12/27: fewer lookups).
    if (day < 1 && await prisma.tripText.findFirst({ where: { tripId: trip.id, kind: 'open-check' }, select: { id: true } })) continue
    // Once a day per trip: claimed, so two runs at once can't both look.
    const claim = await prisma.tripText.create({ data: { userId: trip.userId, tripId: trip.id, kind: 'open-check', day: local.date } }).catch(() => null)
    if (!claim) continue
    report.checked++
    const closed = await closedOn(trip, Math.max(day, 1)).catch(error => { log('check failed', trip.id, error instanceof Error ? error.message : error); return [] as Found[] })
    if (!closed.length) continue
    report.closed += closed.length
    for (const place of closed) await prisma.tripText.create({ data: { userId: trip.userId, tripId: place.id, kind: 'closed', day: place.status } }).catch(() => {})
    log('closed', trip.id, JSON.stringify(closed.map(place => `${place.name}: ${place.status}`)))
    const onTrip = new Set(trip.destinations.flatMap(stop => stop.items.map(item => item.name.toLowerCase())))
    for (const person of people) {
      // Their own friends' picks, so each person's may differ.
      const sent = message(trip, closed, await instead(closed[0], person.id, onTrip).catch(() => []), origin)
      const devices = pushConfigured() ? await prisma.pushDevice.findMany({ where: { userId: person.id } }) : []
      if (devices.length) {
        await sendToDevices(devices, JSON.stringify({ aps: { alert: { title: sent.title, body: sent.body.slice(0, 300) }, sound: 'default' }, url: sent.url }), `closed-${trip.id}-${local.date}`)
        report.pushed++
      }
      const texting = !!person.phone && !!person.phoneVerifiedAt && tripTextsAllowed(person)
      if (texting && await sendText(person.phone!, sent.text)) report.texted++
      // No text: by email (as the trip updates).
      if (!texting && emailable(person.email) && await sendTripEmail(person.email, sent, origin)) report.emailed++
    }
  }
  return report
}

// For the admin (api/cron/trip-texts?closed=<trip id>): what the check finds on a trip now, sending and recording nothing.
export async function previewClosedPlaces(tripId: string, origin: string) {
  const trip = await prisma.itinerary.findUnique({ where: { id: tripId }, select: tripSelect })
  if (!trip) return null
  const closed = await closedOn(trip, 1, true)
  const onTrip = new Set(trip.destinations.flatMap(stop => stop.items.map(item => item.name.toLowerCase())))
  return closed.length ? { closed, message: message(trip, closed, await instead(closed[0], trip.userId, onTrip), origin) } : 'Everything on it looks open.'
}
