import { randomUUID } from 'node:crypto'
import { noteImported } from '@/lib/importNotice'
import { prisma } from '@/lib/prisma'
import { actAs } from '@/lib/actingUser'
import { extractFromText, extractPrompt } from '@/lib/extractItinerary'
import { importedPlaces, type ImportedPlace } from '@/lib/planImport'
import { isDate } from '@/lib/placeDates'
import { startPlan } from '@/actions/planning'
import { importIntoPlan } from '@/actions/planImport'
import { canEdit } from '@/lib/tripAccess'
import { postedPlaces } from '@/lib/planner/tools/places'

// New trips per person per 24 hours through import_trip (a runaway assistant can't run up AI costs).
const DAILY_TRIP_LIMIT = 25

// What an AI assistant can do with someone's Postcard account through the connector (api/mcp): read their trips,
// what their friends loved somewhere, and start private plans or add places to them. Nothing here posts, deletes or
// messages anyone.
type Args = Record<string, unknown>
export type ToolResult = { text: string; error?: boolean }

const TYPES = ['hotel', 'food_drink', 'activity', 'transport']

export const TOOLS = [
  {
    name: 'friends_picks',
    title: 'What my friends loved there',
    description: 'The hotels, restaurants and things to do the person’s friends (people they follow on Postcard) went to in a destination, with each friend’s rating, notes and a link to their trip. When no friends have been, it gives picks from other Postcard travelers instead (marked as such).',
    inputSchema: { type: 'object', properties: {
      destination: { type: 'string', description: 'Town, region or country, e.g. "Lisbon" or "Amalfi Coast".', maxLength: 120 },
      type: { type: 'string', enum: TYPES, description: 'Only hotels, food_drink (restaurants, cafés, bars), activity or transport.' },
    }, required: ['destination'], additionalProperties: false },
    annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
  },
  {
    name: 'list_trips',
    title: 'List my trips',
    description: 'Lists the trips in the person’s Postcard account, newest first: private plans they’re working on, trips they’ve posted, and trips someone else started that they joined (with started_by), with dates, destinations and how many places each has.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
    annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
  },
  {
    name: 'get_trip',
    title: 'Read a trip',
    description: 'Every place in one of the person’s trips (hotels, restaurants, things to do, transport), by destination, with its day, date and time, notes and rating.',
    inputSchema: { type: 'object', properties: { trip_id: { type: 'string', description: 'The trip’s id, as listed by list_trips.' } }, required: ['trip_id'], additionalProperties: false },
    annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
  },
  {
    name: 'import_trip',
    title: 'Import a trip',
    description: 'Creates a new private plan in Postcard from a written trip summary: where they went or are going, dates, hotels, restaurants, activities and transport, in any format (notes, an itinerary, booking confirmations). Postcard finds the real places and puts dated ones on their days. Each call creates one trip. The plan stays private until they post it in the app.',
    inputSchema: { type: 'object', properties: {
      summary: { type: 'string', description: 'The trip in writing. Include the destination, dates if known, and every place with what it was (hotel, restaurant, activity), plus any notes.', maxLength: 20000 },
      title: { type: 'string', description: 'Optional trip name, e.g. "Paris, March 2025".', maxLength: 160 },
    }, required: ['summary'], additionalProperties: false },
    annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false },
  },
  {
    name: 'add_places',
    title: 'Add places to a plan',
    description: 'Adds places to one of the person’s private plans (not to posted trips), each with an optional day of the trip, notes and the person’s own 1–5 rating. Places without a day go to Unscheduled. A place already in the plan isn’t added twice: sending it again with a day or rating fills those in.',
    inputSchema: { type: 'object', properties: {
      trip_id: { type: 'string', description: 'The plan’s id, as listed by list_trips.' },
      places: { type: 'array', minItems: 1, maxItems: 50, items: { type: 'object', properties: {
        name: { type: 'string', maxLength: 240 },
        type: { type: 'string', enum: TYPES, description: 'hotel, food_drink (restaurants, cafés, bars), activity, or transport' },
        city: { type: 'string', description: 'The town or city it’s in', maxLength: 160 },
        country: { type: 'string', maxLength: 160 },
        notes: { type: 'string', maxLength: 4000 },
        day: { type: 'integer', minimum: 1, maximum: 365, description: 'Day of the trip it’s on (1 = the first day).' },
        rating: { type: 'integer', minimum: 1, maximum: 5, description: 'The person’s own rating of a place they’ve been to.' },
      }, required: ['name', 'type', 'city'], additionalProperties: false } },
    }, required: ['trip_id', 'places'], additionalProperties: false },
    annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false },
  },
]

const day = (value: Date) => value.toISOString().slice(0, 10)
const str = (value: unknown, max: number) => typeof value === 'string' ? value.trim().slice(0, max) : ''

export async function callTool(name: string, args: Args, userId: string, origin: string): Promise<ToolResult> {
  if (name === 'friends_picks') {
    const destination = str(args.destination, 120)
    if (!destination) return { text: 'Name a destination, like "Lisbon".', error: true }
    const type = str(args.type, 20)
    let places = await postedPlaces(userId, destination, { friends: true, type })
    const fromFriends = places.length > 0
    if (!fromFriends) places = await postedPlaces(userId, destination, { friends: false, type })
    if (!places.length) return { text: `No one on Postcard has posted places in ${destination} yet.` }
    // Rated highest first, so the best picks lead.
    const picks = places.sort((a, b) => (b.rating ?? 0) - (a.rating ?? 0)).slice(0, 60)
    return { text: JSON.stringify({ destination, from: fromFriends ? 'friends' : 'other Postcard travelers (none of their friends have posted here yet)', count: picks.length,
      places: picks.map(place => ({ name: place.name, type: place.type, rating: place.rating, notes: place.notes, where: place.where, [fromFriends ? 'friend' : 'traveler']: place.friend, trip: place.trip, trip_url: `${origin}/itinerary/${place.trip_id}` })) }) }
  }

  if (name === 'list_trips') {
    // Their own trips and the ones they joined (Derek asking about the trip Jen started, 12/28).
    const trips = await prisma.itinerary.findMany({ where: canEdit(userId), orderBy: { createdAt: 'desc' }, take: 100, select: {
      id: true, userId: true, user: { select: { name: true } }, title: true, visibility: true, datesFlexible: true, startDate: true, endDate: true, durationDays: true,
      destinations: { orderBy: { order: 'asc' }, select: { name: true, country: true, _count: { select: { items: true } } } } } })
    return { text: JSON.stringify(trips.map(trip => ({
      trip_id: trip.id, title: trip.title, status: trip.visibility === 'draft' ? 'private plan' : 'posted', ...(trip.userId === userId ? {} : { started_by: trip.user.name }),
      dates: trip.datesFlexible ? null : { start: day(trip.startDate), end: day(trip.endDate) }, days: trip.durationDays,
      destinations: trip.destinations.filter(d => d.name !== 'Destination to decide').map(d => [d.name, d.country].filter(Boolean).join(', ')),
      places: trip.destinations.reduce((sum, d) => sum + d._count.items, 0), url: `${origin}/${trip.visibility === 'draft' ? 'plan' : 'itinerary'}/${trip.id}`,
    }))) }
  }

  if (name === 'get_trip') {
    const trip = await prisma.itinerary.findFirst({ where: { id: str(args.trip_id, 60), ...canEdit(userId) }, select: {
      id: true, title: true, visibility: true, datesFlexible: true, startDate: true, endDate: true, durationDays: true,
      destinations: { orderBy: { order: 'asc' }, select: { name: true, country: true, items: { orderBy: [{ dayIndex: 'asc' }, { order: 'asc' }], select: {
        name: true, type: true, dayIndex: true, date: true, time: true, nights: true, notes: true, rating: true, address: true, tags: true } } } } } })
    if (!trip) return { text: 'No trip with that id in this account. Use list_trips to find it.', error: true }
    return { text: JSON.stringify({
      trip_id: trip.id, title: trip.title, status: trip.visibility === 'draft' ? 'private plan' : 'posted',
      dates: trip.datesFlexible ? null : { start: day(trip.startDate), end: day(trip.endDate) }, days: trip.durationDays,
      destinations: trip.destinations.filter(d => d.items.length || d.name !== 'Destination to decide').map(d => ({ name: [d.name, d.country].filter(Boolean).join(', '),
        places: d.items.filter(item => !item.tags.includes('__option')).map(item => ({ name: item.name, type: item.type, day: item.dayIndex, date: item.date ? day(item.date) : null,
          time: item.time, nights: item.nights, notes: item.notes, rating: item.rating, address: item.address })) })),
      url: `${origin}/${trip.visibility === 'draft' ? 'plan' : 'itinerary'}/${trip.id}`,
    }) }
  }

  if (name === 'import_trip') {
    const summary = str(args.summary, 20000)
    if (summary.length < 10) return { text: 'Send the trip as a written summary: where, when, and the places.', error: true }
    // Each import runs our AI to read the summary, so a day's new trips are capped (counting trips started any way).
    const today = await prisma.itinerary.count({ where: { userId, createdAt: { gte: new Date(Date.now() - 24 * 60 * 60 * 1000) } } })
    if (today >= DAILY_TRIP_LIMIT) return { text: `This account has started ${today} trips in the last 24 hours, the daily limit for importing. Try again tomorrow, or add places to an existing plan with add_places.`, error: true }
    const extracted = await extractFromText(summary, extractPrompt(true, []))
    const places = importedPlaces(extracted).slice(0, 200)
    if (!places.length) return { text: 'No places found in that summary. Include the hotels, restaurants or things to do, and the town each is in.', error: true }
    const title = str(args.title, 160) || str(extracted.title, 160) || `Trip to ${places[0].destination}`
    const dated = isDate(extracted.startDate) && isDate(extracted.endDate) && extracted.endDate >= extracted.startDate
    const form = new FormData()
    for (const [key, value] of Object.entries({ clientId: randomUUID(), title, destination: '', audience: 'family', format: 'auto', startDate: dated ? extracted.startDate! : '', endDate: dated ? extracted.endDate! : '' })) form.set(key, value)
    const started = await actAs(userId, () => startPlan(form))
    if (!started.id) return { text: started.error ?? 'Could not start the plan.', error: true }
    const imported = await actAs(userId, () => importIntoPlan(started.id!, randomUUID(), places))
    if (imported.error) return { text: imported.error, error: true }
    await noteImported(userId, started.id, true)
    return { text: JSON.stringify({ trip_id: started.id, title, places: places.length, status: 'private plan', url: `${origin}/plan/${started.id}`,
      message: `Created the private plan “${title}” with ${places.length} ${places.length === 1 ? 'place' : 'places'}.` }) }
  }

  if (name === 'add_places') {
    const tripId = str(args.trip_id, 60)
    const plan = await prisma.itinerary.findFirst({ where: { id: tripId, userId }, select: { visibility: true, durationDays: true } })
    if (!plan) return { text: 'No trip with that id in this account. Use list_trips to find it.', error: true }
    if (plan.visibility !== 'draft') return { text: 'That trip is posted. Places can only be added to private plans; edit posted trips in the app.', error: true }
    const list = Array.isArray(args.places) ? args.places.slice(0, 50) as Args[] : []
    const places: ImportedPlace[] = list.filter(place => str(place.name, 240) && TYPES.includes(String(place.type)) && str(place.city, 160)).map(place => ({
      name: str(place.name, 240), type: String(place.type), destination: str(place.city, 160), country: str(place.country, 160), notes: str(place.notes, 4000),
      day: Number.isInteger(place.day) && Number(place.day) >= 1 && Number(place.day) <= 365 ? Number(place.day) : null,
      rating: Number.isInteger(place.rating) && Number(place.rating) >= 1 && Number(place.rating) <= 5 ? Number(place.rating) : null, mealType: '', date: null, time: null, endDate: null, endTime: null, nights: null }))
    if (!places.length) return { text: 'Each place needs a name, a type (hotel, food_drink, activity or transport) and its city.', error: true }
    const result = await actAs(userId, () => importIntoPlan(tripId, randomUUID(), places))
    if (result.error) return { text: result.error, error: true }
    await noteImported(userId, tripId, false)
    // A plan with days: say which places are still unscheduled, so the assistant asks which day.
    const unscheduled = plan.durationDays ? (await prisma.destItem.findMany({ where: { destination: { itineraryId: tripId }, dayIndex: null, name: { in: places.map(place => place.name) } }, select: { name: true } })).map(item => item.name) : []
    return { text: JSON.stringify({ trip_id: tripId, added: places.length, url: `${origin}/plan/${tripId}`, message: `Added ${places.length} ${places.length === 1 ? 'place' : 'places'} (any already in the plan were merged, not repeated).`,
      ...(unscheduled.length ? { unscheduled, plan_days: plan.durationDays } : {}) }) }
  }

  return { text: `Unknown tool: ${name}`, error: true }
}
