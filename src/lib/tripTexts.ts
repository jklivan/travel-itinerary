import { prisma } from '@/lib/prisma'
import { pushConfigured, sendToDevices } from '@/lib/push'
import { sendText } from '@/lib/sendblue'
import { travelTime, type Stop } from '@/lib/planner/google'
import { postedPlaces } from '@/lib/planner/tools/places'
import { findBookingLink } from '@/lib/bookingLink'
import { noteSentText } from '@/lib/textPostcard'
import { daysBetween } from '@/lib/placeDates'
import { geocode } from '@/lib/geocode'
import { emailable, sendTripEmail } from '@/lib/tripEmail'

// Trip texts (#304, Jen 12/21): Postcard texting people about their own trip without being asked.
// - morning: each day of a trip, about 8am where they are, that day's plan ("12:30pm lunch at Sam's, 15 min from the
//   Viceroy"), then the places from the day before they haven't rated yet ("How was yesterday?"); the morning after
//   the trip, just that.
// - gap: each afternoon, what's still to come today, and tomorrow's dinner (or, with none planned, places friends loved).
// Everyone on a trip with something in it (Josh 12/23), as a notification when they have the app. Testers also get it
// by text if their phone is linked (Josh 12/24: notification and text) (the gap text carries booking links and a reply goes to the texting
// planner, which can add one): ADMIN_EMAIL and the comma-separated TRIP_TEXTS_TESTERS (emails or account ids);
// TRIP_TEXTS_OPEN=1 texts everyone. Sent by the cron (api/cron/trip-texts) every 15 minutes; each is recorded
// (TripText) so it goes once. Anyone can turn them off in Settings or by texting "stop trip texts".

const log = (...parts: unknown[]) => console.log('[trip-texts]', ...parts)
type Kind = 'morning' | 'gap'
// The local hours each is sent in (it's sent at the first run inside them).
const WINDOW: Record<Kind, [number, number]> = { morning: [8, 11], gap: [15, 19] }

export function tripTextsAllowed(person: { id: string; email: string | null } | null | undefined) {
  if (process.env.TRIP_TEXTS_OPEN === '1') return true
  if (!person) return false
  const testers = [process.env.ADMIN_EMAIL ?? '', ...(process.env.TRIP_TEXTS_TESTERS ?? '').split(',')].map(value => value.trim().toLowerCase()).filter(Boolean)
  return testers.includes(person.id.toLowerCase()) || (!!person.email && testers.includes(person.email.toLowerCase()))
}

// The time zone at a place (Open-Meteo, no key needed), remembered while the server runs.
const zones = new Map<string, string | null>()
async function timeZoneAt(lat: number, lng: number) {
  const key = `${lat.toFixed(1)},${lng.toFixed(1)}`
  if (zones.has(key)) return zones.get(key)!
  const zone = await fetch(`https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lng}&timezone=auto&forecast_days=1&current=temperature_2m`, { signal: AbortSignal.timeout(8000) })
    .then(response => response.ok ? response.json() as Promise<{ timezone?: string }> : null).then(body => body?.timezone ?? null).catch(() => null)
  zones.set(key, zone)
  return zone
}

// Where the trip is, for its time zone: a stop's position, else a place in it, else the stop's name looked up (a stop
// added without a map position).
async function tripZone(trip: { id: string; destinations: { name: string; country: string | null; lat: number | null; lng: number | null }[] }) {
  const spot = trip.destinations.find(stop => stop.lat != null && stop.lng != null)
  if (spot) return timeZoneAt(spot.lat!, spot.lng!)
  const item = await prisma.destItem.findFirst({ where: { destination: { itineraryId: trip.id }, lat: { not: null }, lng: { not: null }, type: { not: 'transport' } }, select: { lat: true, lng: true } })
  if (item) return timeZoneAt(item.lat!, item.lng!)
  for (const stop of trip.destinations.filter(stop => stop.name !== 'Destination to decide').slice(0, 2)) {
    const point = await geocode([stop.name, stop.country].filter(Boolean).join(', ')).catch(() => null)
    if (point) return timeZoneAt(point.lat, point.lng)
  }
  return null
}

export { tripZone as tripTimeZone, localNow as localDateHour }

// The date and hour now in a time zone.
function localNow(timeZone: string, at = new Date()) {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit' }).formatToParts(at).map(part => [part.type, part.value]))
  return { date: `${parts.year}-${parts.month}-${parts.day}`, hour: Number(parts.hour) }
}

const iso = (date: Date) => date.toISOString().slice(0, 10)
const addDays = (date: string, days: number) => iso(new Date(Date.parse(`${date}T00:00:00Z`) + days * 86_400_000))
const dayName = (date: string) => new Date(`${date}T00:00:00Z`).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC' })
const clock = (time: string) => { const [h, m] = time.split(':').map(Number); return `${h % 12 || 12}${m ? `:${String(m).padStart(2, '0')}` : ''}${h < 12 ? 'am' : 'pm'}` }
const town = (name: string) => name.split(',')[0].trim()

const tripSelect = { id: true, title: true, visibility: true, startDate: true, endDate: true, durationDays: true, userId: true,
  destinations: { orderBy: { order: 'asc' as const }, select: { name: true, country: true, lat: true, lng: true } },
  user: { select: { id: true, email: true, phone: true, phoneVerifiedAt: true, tripTexts: true } },
  members: { where: { status: 'joined' }, select: { user: { select: { id: true, email: true, phone: true, phoneVerifiedAt: true, tripTexts: true } } } } }
type Trip = NonNullable<Awaited<ReturnType<typeof loadTrip>>>
const loadTrip = (id: string) => prisma.itinerary.findUnique({ where: { id }, select: tripSelect })

const itemSelect = { id: true, name: true, type: true, mealType: true, time: true, dayIndex: true, nights: true, placeId: true, lat: true, lng: true, tags: true, destination: { select: { name: true, country: true } } }
type Item = { id: string; name: string; type: string; mealType: string | null; time: string | null; dayIndex: number | null; nights: number | null; placeId: string | null; lat: number | null; lng: number | null; tags: string[]; destination: { name: string; country: string | null } }

const lastDay = (trip: Trip) => trip.durationDays ?? daysBetween(iso(trip.startDate), iso(trip.endDate)) + 1
const tripLink = (trip: Trip, origin: string) => `${origin}/${trip.visibility === 'draft' ? 'plan' : 'itinerary'}/${trip.id}`
const stopOf = (item: Item): Stop | null => item.placeId ? { placeId: item.placeId } : item.lat != null && item.lng != null ? { lat: item.lat, lng: item.lng } : null
const isDinner = (item: Item) => item.type === 'food_drink' && (item.mealType === 'dinner' || (!!item.time && item.time >= '17:00'))

// Where they sleep the night before a day (or check in that day): for travel times and the town.
function hotelFor(items: Item[], day: number) {
  const hotels = items.filter(item => item.type === 'hotel' && item.dayIndex != null)
  const covers = (item: Item, night: number) => item.dayIndex! <= night && night < item.dayIndex! + Math.max(item.nights ?? 1, 1)
  return hotels.find(item => covers(item, day - 1)) ?? hotels.find(item => covers(item, day)) ?? null
}

// The day's plan as text lines, with the drive from their hotel to timed places (a few, to keep it quick).
async function dayPlan(items: Item[], day: number) {
  const hotel = hotelFor(items, day), from = hotel ? stopOf(hotel) : null
  const today = items.filter(item => item.dayIndex === day && item.type !== 'hotel' && !item.tags.includes('__option'))
    .sort((a, b) => (a.time ?? '99') < (b.time ?? '99') ? -1 : 1)
  let routes = 0
  const lines = await Promise.all(today.map(async item => {
    const meal = item.type === 'food_drink' && item.mealType && item.mealType !== 'other' ? `${item.mealType} at ` : ''
    let line = `${item.time ? `${clock(item.time)} ` : ''}${meal}${item.name}`
    const to = stopOf(item)
    if (from && to && item.time && item.type !== 'transport' && routes++ < 4) {
      const route = await travelTime(from, to, 'DRIVE').catch(() => null)
      if (route && route.minutes >= 3) line += ` (${route.text} from ${hotel!.name})`
    }
    return line
  }))
  return { lines, hotel }
}

// The places on a day this person hasn't given stars yet (the creator's are on the place, everyone else's their own).
async function unrated(trip: Trip, items: Item[], day: number, userId: string) {
  const done = items.filter(item => item.dayIndex === day && item.type !== 'hotel' && item.type !== 'transport' && !item.tags.includes('__option'))
  if (!done.length) return []
  if (userId === trip.userId) {
    const rated = await prisma.destItem.findMany({ where: { id: { in: done.map(item => item.id) }, rating: { not: null } }, select: { id: true } })
    return done.filter(item => !rated.some(found => found.id === item.id))
  }
  const takes = await prisma.placeTake.findMany({ where: { userId, itemId: { in: done.map(item => item.id) }, rating: { not: null } }, select: { itemId: true } })
  return done.filter(item => !takes.some(take => take.itemId === item.id))
}

const list = (names: string[]) => names.length < 2 ? names.join('') : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`

// What to send for one trip, kind and local date, or null (nothing to say). Also used to preview (dry runs).
// url: where tapping the notification goes (the trip, or the first place to rate).
export async function composeTripText(trip: Trip, kind: Kind, date: string, origin: string, forUserId: string, links = true, fromTime = '15:00') {
  const day = daysBetween(iso(trip.startDate), date) + 1
  const items = await prisma.destItem.findMany({ where: { destination: { itineraryId: trip.id } }, select: itemSelect }) as Item[]
  // Nothing in the trip yet (a plan with only dates): nothing to say.
  if (!items.some(item => item.type !== 'transport')) return null
  const place = (onDay: number) => town(items.find(item => item.dayIndex === onDay && item.type !== 'transport')?.destination.name ?? hotelFor(items, onDay)?.destination.name ?? trip.destinations[0]?.name ?? trip.title)
  if (kind === 'morning') {
    const end = lastDay(trip)
    if (day < 1 || day > end + 1) return null
    const toRate = (day > 1 ? await unrated(trip, items, day - 1, forUserId) : []).slice(0, 3)
    const names = list(toRate.map(item => item.name))
    const url = toRate.length ? `${tripLink(trip, '')}#place-${toRate[0].id}` : tripLink(trip, '')
    if (day === end + 1) {
      // The morning after: only the last day's places to rate.
      if (!toRate.length) return null
      return { title: `How was ${trip.title}?`, body: `Rate yesterday’s places while you remember them: ${names}.`, url,
        text: `Hope it was a great trip! How was the last day? Rate ${names}: just reply, like “${toRate[0].name} 5”, or tap ${tripLink(trip, origin)}` }
    }
    const { lines } = await dayPlan(items, day)
    if (!lines.length && !toRate.length) return null
    const where = place(day)
    const ask = toRate.length ? `How was yesterday? Tap to rate ${names}.` : ''
    // A notification shows about 300 characters: the plan is cut to leave room for the rating ask.
    const plan = lines.join('\n').slice(0, ask ? 300 - ask.length - 2 : 300)
    return { title: lines.length ? `Today in ${where}` : `How was yesterday?`, body: [lines.length ? plan : '', ask].filter(Boolean).join('\n\n'), url,
      text: [lines.length ? `Good morning! Today in ${where} (day ${day} of ${trip.title}):\n${lines.map(line => `- ${line}`).join('\n')}` : 'Good morning!',
        toRate.length ? `How was yesterday? Rate ${names}: just reply, like “${toRate[0].name} 5”.` : '', tripLink(trip, origin)].filter(Boolean).join('\n\n') }
  }
  // gap, the afternoon one (about 3pm): what's still to come today (Jen, 12/24), and tomorrow's dinner: the one
  // planned, or, when tomorrow is a full day (not the last, usually leaving) with none, a few places friends loved.
  const end = lastDay(trip), tomorrow = day + 1
  const later = day >= 1 && day <= end ? items.filter(item => item.dayIndex === day && item.type !== 'hotel' && !item.tags.includes('__option') && !!item.time && item.time >= fromTime)
    .sort((a, b) => a.time! < b.time! ? -1 : 1) : []
  const named = (item: Item) => `${item.type === 'food_drink' && item.mealType && item.mealType !== 'other' ? `${item.mealType} at ` : ''}${item.name}`
  const rest = later.map(item => `${clock(item.time!)} ${named(item)}`)
  const dinner = tomorrow >= 1 && tomorrow <= end ? items.find(item => item.dayIndex === tomorrow && isDinner(item)) : undefined
  const when = dayName(addDays(date, 1))
  let dinnerBody = '', dinnerText = '', ideas: string[] = []
  if (dinner) {
    dinnerBody = dinnerText = `Tomorrow: dinner at ${dinner.name}${dinner.time ? `, ${clock(dinner.time)}` : ''}.`
  } else if (tomorrow >= 2 && tomorrow < end) {
    const where = place(tomorrow), inTrip = new Set(items.map(item => item.name.toLowerCase()))
    const fresh = (places: Awaited<ReturnType<typeof postedPlaces>>) => places.filter(found => !inTrip.has(found.name.toLowerCase()))
    let picks = fresh(await postedPlaces(forUserId, where, { friends: true, type: 'food_drink', minRating: 4 }).catch(() => []))
    if (picks.length < 3) picks = [...picks, ...fresh(await postedPlaces(forUserId, where, { friends: false, type: 'food_drink', minRating: 4 }).catch(() => []))]
    const seen = new Set<string>()
    picks = picks.sort((a, b) => (b.rating ?? 0) - (a.rating ?? 0)).filter(found => !seen.has(found.name.toLowerCase()) && seen.add(found.name.toLowerCase())).slice(0, 3)
    ideas = await Promise.all(picks.map(async found => {
      const link = !links ? null : await Promise.race([findBookingLink(found.name, found.where), new Promise<null>(resolve => setTimeout(() => resolve(null), 15_000))]).catch(() => null)
      return `- ${found.name} (${found.friend} loved it${found.rating ? `, ${found.rating}★` : ''})${link ? `: ${link.url}` : ''}`
    }))
    const loved = picks.map(found => `${found.name} (${found.friend}${found.rating ? `, ${found.rating}★` : ''})`)
    dinnerBody = loved.length ? `Nothing’s planned for dinner tomorrow (${when}). Loved by people you know: ${loved.join(', ')}.` : `Nothing’s planned for dinner tomorrow (${when}). Tap for ideas.`
    dinnerText = ideas.length
      ? `Heads-up: nothing’s planned for dinner tomorrow (${when}) in ${where}. A few ideas:\n${ideas.join('\n')}\n\nReply with one and I’ll add it to your trip, or ask me for more ideas.`
      : `Heads-up: nothing’s planned for dinner tomorrow (${when}) in ${where}. Want some ideas? Just reply.`
  }
  if (!rest.length && !dinnerBody) return null
  const today = place(day)
  return { title: rest.length ? `Still to come today in ${today}` : dinner ? `Tomorrow in ${place(tomorrow)}` : `Dinner tomorrow in ${place(tomorrow)}?`, url: tripLink(trip, ''),
    body: [rest.length ? `Still to come: ${rest.join(', ')}.` : '', dinnerBody].filter(Boolean).join('\n'),
    text: [rest.length ? `Still to come today in ${today}:\n${rest.map(line => `- ${line}`).join('\n')}` : '', dinnerText, ideas.length ? '' : tripLink(trip, origin)].filter(Boolean).join('\n\n') }
}

// Every trip on now or starting tomorrow, each person on it, each kind whose window it is where the trip is.
export async function sendTripTexts(origin: string, now = new Date()) {
  const soon = new Date(now.getTime() + 2 * 86_400_000), lately = new Date(now.getTime() - 2 * 86_400_000)
  const trips = await prisma.itinerary.findMany({ where: { datesFlexible: false, startDate: { lte: soon }, endDate: { gte: lately } }, take: 300, select: tripSelect })
  const report = { trips: trips.length, texted: 0, pushed: 0, emailed: 0, skipped: 0 }
  // One of each a day per person, even on trips that overlap (Derek on the family trip and his own copy of it): the trip
  // planned together goes first, then the one with more places.
  const joined = (trip: Trip) => trip.members.filter(member => member.user).length
  const placeCounts = new Map((await prisma.destItem.groupBy({ by: ['destinationId'], where: { destination: { itineraryId: { in: trips.map(trip => trip.id) } } }, _count: true })).map(group => [group.destinationId, group._count]))
  const stopsOf = new Map<string, string[]>()
  for (const stop of await prisma.destination.findMany({ where: { itineraryId: { in: trips.map(trip => trip.id) } }, select: { id: true, itineraryId: true } })) stopsOf.set(stop.itineraryId, [...(stopsOf.get(stop.itineraryId) ?? []), stop.id])
  const placesIn = (trip: Trip) => (stopsOf.get(trip.id) ?? []).reduce((sum, id) => sum + (placeCounts.get(id) ?? 0), 0)
  trips.sort((a, b) => joined(b) - joined(a) || placesIn(b) - placesIn(a))
  for (const trip of trips) {
    const people = [trip.user, ...trip.members.flatMap(member => member.user ? [member.user] : [])]
      .filter((person, index, all) => all.findIndex(other => other.id === person.id) === index && person.tripTexts)
    if (!people.length) continue
    const zone = await tripZone(trip)
    if (!zone) { report.skipped++; log('no time zone', trip.id, JSON.stringify(trip.destinations.map(stop => stop.name))); continue }
    const local = localNow(zone, now)
    for (const kind of Object.keys(WINDOW) as Kind[]) {
      const [from, to] = WINDOW[kind]
      if (local.hour < from || local.hour >= to) continue
      for (const person of people) {
        const devices = pushConfigured() ? await prisma.pushDevice.findMany({ where: { userId: person.id } }) : []
        const texting = !!person.phone && !!person.phoneVerifiedAt && tripTextsAllowed(person)
        // No text: by email too (Josh 12/28), as quiet notifications go unseen.
        const emailing = !texting && emailable(person.email)
        if (!texting && !devices.length && !emailing) continue
        if (await prisma.tripText.findFirst({ where: { userId: person.id, kind, day: local.date, tripId: { not: trip.id } }, select: { id: true } })) continue
        // Claimed first, so two runs at once can't both send it.
        const claim = await prisma.tripText.create({ data: { userId: person.id, tripId: trip.id, kind, day: local.date } }).catch(() => null)
        if (!claim) continue
        const message = await composeTripText(trip, kind, local.date, origin, person.id, texting, `${String(local.hour).padStart(2, '0')}:00`).catch(error => { log('compose failed', trip.id, kind, error instanceof Error ? error.message : error); return null })
        // Nothing to say on this trip: let go, so another trip they're on can send today's.
        if (!message) { report.skipped++; await prisma.tripText.delete({ where: { id: claim.id } }).catch(() => {}); continue }
        if (texting && await sendText(person.phone!, message.text)) {
          report.texted++
          await noteSentText(person.id, message.text).catch(() => {})
        }
        if (devices.length) {
          await sendToDevices(devices, JSON.stringify({ aps: { alert: { title: message.title, body: message.body.slice(0, 300) }, sound: 'default' }, url: message.url }), `trip-${trip.id}-${kind}-${local.date}`)
          report.pushed++
        }
        if (emailing && await sendTripEmail(person.email!, message, origin)) report.emailed++
      }
    }
  }
  return report
}

// For the admin (api/cron/trip-texts?trips=1): every trip with dates from 3 days ago to 3 weeks ahead, who's on it, and
// who would get updates (and how), so testers can be picked and gaps spotted.
export async function tripsAroundNow(now = new Date()) {
  const trips = await prisma.itinerary.findMany({ where: { startDate: { lte: new Date(now.getTime() + 21 * 86_400_000) }, endDate: { gte: new Date(now.getTime() - 3 * 86_400_000) } },
    orderBy: { startDate: 'asc' }, take: 300,
    select: { ...tripSelect, datesFlexible: true,
      user: { select: { id: true, name: true, email: true, phone: true, phoneVerifiedAt: true, tripTexts: true, _count: { select: { pushDevices: true } } } },
      members: { select: { status: true, user: { select: { id: true, name: true, email: true, phone: true, phoneVerifiedAt: true, tripTexts: true, _count: { select: { pushDevices: true } } } } } } } })
  const places = await prisma.destItem.groupBy({ by: ['destinationId'], where: { destination: { itineraryId: { in: trips.map(trip => trip.id) } } }, _count: true })
  const stops = await prisma.destination.findMany({ where: { itineraryId: { in: trips.map(trip => trip.id) } }, select: { id: true, itineraryId: true } })
  type Person = { id: string; name: string | null; email: string | null; phone: string | null; phoneVerifiedAt: Date | null; tripTexts: boolean; _count: { pushDevices: number } }
  const who = (person: Person, status: string) => ({ name: person.name, id: person.id, status,
    updates: !person.tripTexts ? 'turned off' : (() => { const text = !!person.phone && !!person.phoneVerifiedAt && tripTextsAllowed(person); return [person._count.pushDevices ? 'notification' : '', text ? 'text' : '', !text && emailable(person.email) ? 'email' : ''].filter(Boolean).join(' and ') || 'nothing' })() })
  return trips.map(trip => ({ id: trip.id, title: trip.title, dates: `${iso(trip.startDate)} to ${iso(trip.endDate)}`, flexibleDates: trip.datesFlexible,
    where: trip.destinations.map(stop => stop.name).join(' · '), visibility: trip.visibility,
    places: places.filter(group => stops.some(stop => stop.id === group.destinationId && stop.itineraryId === trip.id)).reduce((sum, group) => sum + group._count, 0),
    people: [who(trip.user, 'started it'), ...trip.members.flatMap(member => member.user ? [who(member.user, member.status)] : [])] }))
}

// For the admin (api/cron/trip-texts?sent=7): who was sent trip updates in the last few days, by trip and day. Each
// morning or afternoon update is a TripText row for the person; how it went (notification, text) is worked out from
// their app and phone now, since the row doesn't record it. Closed-place alerts went to everyone on that trip.
export async function sentLately(days: number, now = new Date()) {
  const since = iso(new Date(now.getTime() - days * 86_400_000))
  const rows = await prisma.tripText.findMany({ where: { day: { gte: since }, kind: { in: ['morning', 'gap'] } }, orderBy: [{ day: 'desc' }, { sentAt: 'desc' }],
    select: { kind: true, day: true, sentAt: true, tripId: true, user: { select: { id: true, name: true, email: true, phone: true, phoneVerifiedAt: true, _count: { select: { pushDevices: true } } } } } })
  const closed = await prisma.tripText.findMany({ where: { kind: 'closed', sentAt: { gte: new Date(now.getTime() - days * 86_400_000) } }, select: { tripId: true, day: true, sentAt: true } })
  const places = await prisma.destItem.findMany({ where: { id: { in: closed.map(row => row.tripId) } }, select: { id: true, name: true, destination: { select: { itineraryId: true } } } })
  const trips = new Map((await prisma.itinerary.findMany({ where: { id: { in: [...rows.map(row => row.tripId), ...places.map(place => place.destination.itineraryId)] } }, select: { id: true, title: true } })).map(trip => [trip.id, trip.title]))
  const how = (user: (typeof rows)[number]['user']) => { const text = !!user.phone && !!user.phoneVerifiedAt && tripTextsAllowed(user); return [user._count.pushDevices ? 'notification' : '', text ? 'text' : '', !text && emailable(user.email) ? 'email (from 12/28)' : ''].filter(Boolean).join(' and ') || 'none now' }
  const byPerson = new Map<string, { name: string | null; how: string; updates: string[] }>()
  for (const row of rows) {
    const entry = byPerson.get(row.user.id) ?? { name: row.user.name, how: how(row.user), updates: [] }
    entry.updates.push(`${row.day} ${row.kind === 'gap' ? 'afternoon' : 'morning'}: ${trips.get(row.tripId) ?? row.tripId}`)
    byPerson.set(row.user.id, entry)
  }
  return { since, people: [...byPerson.values()].sort((a, b) => b.updates.length - a.updates.length),
    closedAlerts: closed.map(row => { const place = places.find(item => item.id === row.tripId); return { place: place?.name, trip: place ? trips.get(place.destination.itineraryId) : null, status: row.day, sent: row.sentAt } }) }
}

// A preview for the admin (api/cron/trip-texts?trip=…&date=…&kind=…): what would be sent, without sending.
export async function previewTripText(tripId: string, kind: Kind, date: string, origin: string) {
  const trip = await loadTrip(tripId)
  if (!trip) return null
  return composeTripText(trip, kind, date, origin, trip.userId)
}
