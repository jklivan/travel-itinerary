import { prisma } from '@/lib/prisma'
import { hiddenAccountsFor } from '@/lib/hiddenAccounts'
import { withoutPrivateTransport } from '@/lib/privateTransport'
import { distanceMiles } from '@/lib/distance'
import { searchPlaces, placeDetails, travelTime, type Mode } from '../google'
import { openAt, hoursOn, dayName } from '../hours'
import { fail, hhmm, int, isoDate, ok, text, type PlannerTool } from '../types'

const TYPES = ['hotel', 'food_drink', 'activity', 'transport']

// The places the traveler's friends (people they follow) posted for a destination: Postcard's own knowledge.
export const friendsPlaces: PlannerTool = {
  name: 'friends_places',
  description: 'Places the traveler’s friends (people they follow) have been to and posted for a destination, with their rating, notes and which trip. Use this first for any destination: friends’ picks are what makes Postcard’s suggestions personal.',
  inputSchema: { type: 'object', additionalProperties: false, required: ['destination'], properties: {
    destination: { type: 'string', description: 'Town, region or country, e.g. "Lisbon" or "Amalfi Coast".' },
    type: { type: 'string', enum: TYPES, description: 'Only hotels, food_drink, activity or transport.' },
    min_rating: { type: 'integer', minimum: 1, maximum: 5, description: 'Only places the friend rated at least this.' },
  } },
  async run(input, { userId }) {
    const destination = text(input.destination, 120)
    if (!destination) return fail('Name a destination.')
    const places = await postedPlaces(userId, destination, { friends: true, type: String(input.type ?? ''), minRating: int(input.min_rating, 1, 5) })
    return ok(places.length ? { count: places.length, places: places.slice(0, 60).map(place => ({ ...place, id: undefined, trip_id: undefined })) } : `None of the traveler’s friends have posted places for ${destination} yet.`)
  },
}

// After friends: places other Postcard travelers (people the traveler doesn't follow) rated 4-5 stars, best first.
// The chat (api/testplan/chat) turns a pick from here into a card crediting that traveler, by its id.
export const postcardPlaces: PlannerTool = {
  name: 'postcard_places',
  description: 'Places other Postcard travelers (people the traveler doesn’t follow) rated 4 or 5 stars for a destination, with their price level, notes, trip (who it was for, its budget and style) and id, so you can keep only those that suit this traveler. Their friends’ places are already in the travel data; use this after those, for a destination you’re recommending places in.',
  inputSchema: { type: 'object', additionalProperties: false, required: ['destination'], properties: {
    destination: { type: 'string', description: 'Town, region or country, e.g. "Paris" or "Amalfi Coast".' },
    type: { type: 'string', enum: TYPES, description: 'Only hotels, food_drink, activity or transport.' },
  } },
  async run(input, { userId }) {
    const destination = text(input.destination, 120)
    if (!destination) return fail('Name a destination.')
    const places = await postedPlaces(userId, destination, { friends: false, type: String(input.type ?? ''), minRating: 4 })
    return ok(places.length
      ? { count: places.length, places: places.sort((a, b) => (b.rating ?? 0) - (a.rating ?? 0)).slice(0, 40).map(place => ({ id: place.id, name: place.name, type: place.type, rating: place.rating, price: place.price, tags: place.tags, notes: place.notes, where: place.where, traveler: place.friend, trip: place.trip, trip_for: place.trip_for, trip_budget: place.trip_budget, trip_tags: place.trip_tags })) }
      : `No other Postcard travelers have rated places in ${destination} 4 stars or more yet.`)
  },
}

// Places in posted trips for a destination: from people `userId` follows (friends), or from anyone else on Postcard
// (friends: false; their trips are public in Explore anyway). Shared with the assistant connector (lib/mcpTools).
export async function postedPlaces(userId: string, destination: string, { friends, type, minRating }: { friends: boolean; type?: string; minRating?: number | null }) {
  const only = TYPES.includes(type ?? '') ? type : undefined
  const where = { contains: destination, mode: 'insensitive' as const }
  const following = { followers: { some: { followerId: userId, status: 'accepted' } } }
  const trips = await prisma.itinerary.findMany({ where: { visibility: 'public', userId: { notIn: [userId, ...hiddenAccountsFor(userId)] }, user: friends ? following : { NOT: following },
    destinations: { some: { OR: [{ name: where }, { country: where }] } } }, take: 40, orderBy: { createdAt: 'desc' },
    select: { id: true, title: true, budget: true, audience: true, tags: true, user: { select: { name: true } }, destinations: { where: { OR: [{ name: where }, { country: where }] }, select: { name: true, country: true, items: { select: { id: true, name: true, type: true, rating: true, notes: true, tags: true, placeId: true, priceLevel: true } } } } } })
  return trips.flatMap(trip => trip.destinations.flatMap(stop => withoutPrivateTransport(stop.items)
    .filter(item => (!only || item.type === only) && (!minRating || (item.rating ?? 0) >= minRating) && !item.tags.includes('__option'))
    .map(item => ({ id: item.id, name: item.name, type: item.type, rating: item.rating, notes: item.notes?.slice(0, 300) || undefined, where: [stop.name, stop.country].filter(Boolean).join(', '), friend: trip.user.name, trip: trip.title, trip_id: trip.id, place_id: item.placeId ?? undefined,
      price: item.priceLevel ? '$'.repeat(item.priceLevel) : undefined, tags: item.tags.filter(tag => !tag.startsWith('__')).slice(0, 5),
      trip_for: trip.audience, trip_budget: trip.budget ? '$'.repeat(trip.budget) : undefined, trip_tags: trip.tags.slice(0, 6) }))))
}

export const searchPlacesTool: PlannerTool = {
  name: 'search_places',
  description: 'Search Google for real places (hotels, restaurants, sights, tours) by description and area, e.g. "family-friendly seafood restaurant in Cascais". Returns name, address, rating, price level, whether it is operating, and a place_id for place_details, opening_hours and travel_time.',
  inputSchema: { type: 'object', additionalProperties: false, required: ['query'], properties: {
    query: { type: 'string', description: 'What and where, e.g. "rooftop bar Lisbon".' },
    limit: { type: 'integer', minimum: 1, maximum: 10 },
  } },
  async run(input, { signal }) {
    const query = text(input.query, 200)
    if (!query) return fail('Say what to search for.')
    const places = await searchPlaces(query, undefined, int(input.limit, 1, 10) ?? 6, signal)
    return ok(places.map(place => ({ place_id: place.id, name: place.name, address: place.address, rating: place.rating, ratings: place.ratings, price: place.priceLevel, status: place.status, types: place.types })))
  },
}

export const placeDetailsTool: PlannerTool = {
  name: 'place_details',
  description: 'Everything about one place: address, website, phone, rating, price level, a short description, its weekly opening hours, whether it is still operating, whether it serves vegetarian food (when Google knows), and a few recent Google reviews.',
  inputSchema: { type: 'object', additionalProperties: false, required: ['place_id'], properties: { place_id: { type: 'string', description: 'From search_places or friends_places.' } } },
  async run(input, { signal }) {
    const id = text(input.place_id, 300)
    if (!id) return fail('Give a place_id.')
    const place = await placeDetails(id, signal, { reviews: true })
    return ok({ name: place.name, address: place.address, website: place.website, phone: place.phone, rating: place.rating, ratings: place.ratings, price: place.priceLevel, status: place.status, about: place.summary, ...(place.vegetarian !== undefined ? { serves_vegetarian: place.vegetarian } : {}), hours: place.weekdayHours, maps: place.mapsUrl, recent_reviews: place.reviews })
  },
}

export const openingHoursTool: PlannerTool = {
  name: 'opening_hours',
  description: 'Whether a place is open on a specific date (and time, if given), with that day’s hours. Use it before putting a restaurant or sight on a day. Holiday hours are only known about a week ahead; further out it uses the regular weekly hours.',
  inputSchema: { type: 'object', additionalProperties: false, required: ['place_id', 'date'], properties: {
    place_id: { type: 'string' }, date: { type: 'string', description: 'YYYY-MM-DD' }, time: { type: 'string', description: 'HH:MM, 24-hour, the place’s local time.' },
  } },
  async run(input, { signal }) {
    const id = text(input.place_id, 300), date = isoDate(input.date), time = input.time === undefined ? null : hhmm(input.time)
    if (!id || !date) return fail('Give a place_id and a date (YYYY-MM-DD).')
    if (input.time !== undefined && !time) return fail('Give the time as HH:MM, 24-hour.')
    const place = await placeDetails(id, signal)
    if (place.status && place.status !== 'OPERATIONAL') return ok({ name: place.name, open: false, note: place.status === 'CLOSED_PERMANENTLY' ? 'Closed permanently.' : 'Closed for now.' })
    // Holiday hours for the coming week replace the regular ones on those dates.
    const special = place.specialDays?.some(day => day.date === date)
    const periods = special ? place.currentPeriods : place.periods
    if (!periods?.length) return ok({ name: place.name, open: 'unknown', note: 'Google has no opening hours for this place.' })
    const hours = hoursOn(periods, date)
    return ok({ name: place.name, date, day: dayName(date), hours: hours ?? 'Closed', ...(time ? { at: time, open: openAt(periods, date, time) } : { open: !!hours }), ...(special ? { note: 'Special (holiday) hours that day.' } : {}) })
  },
}

export const travelTimeTool: PlannerTool = {
  name: 'travel_time',
  description: 'How long it takes to get between two places by car, on foot, by public transit or by bike, and how far. Use it to keep each day realistic. Places can be given by place_id or by name and town.',
  inputSchema: { type: 'object', additionalProperties: false, required: ['from', 'to'], properties: {
    from: { type: 'object', properties: { place_id: { type: 'string' }, address: { type: 'string' } } },
    to: { type: 'object', properties: { place_id: { type: 'string' }, address: { type: 'string' } } },
    mode: { type: 'string', enum: ['drive', 'walk', 'transit', 'bicycle'] },
    departure: { type: 'string', description: 'When leaving, ISO date-time with timezone, for traffic and transit times (optional).' },
  } },
  async run(input, { signal }) {
    const stop = (value: unknown) => { const v = (value ?? {}) as Record<string, unknown>; return { placeId: text(v.place_id, 300) || undefined, address: text(v.address, 200) || undefined } }
    const from = stop(input.from), to = stop(input.to)
    if (!(from.placeId || from.address) || !(to.placeId || to.address)) return fail('Give where from and where to (place_id or address).')
    const mode = ({ drive: 'DRIVE', walk: 'WALK', transit: 'TRANSIT', bicycle: 'BICYCLE' } as Record<string, Mode>)[String(input.mode ?? 'drive')] ?? 'DRIVE'
    const departure = typeof input.departure === 'string' && !Number.isNaN(Date.parse(input.departure)) ? new Date(input.departure).toISOString() : undefined
    try {
      const route = await travelTime(from, to, mode, departure, signal)
      return route ? ok({ mode: mode.toLowerCase(), minutes: route.minutes, km: route.km, text: route.text }) : fail('No route found between those places.')
    } catch (error) {
      // Routes not available (not switched on for the key): a straight-line estimate from the places' positions,
      // found by Google id or by searching the written address.
      const position = async (stop: { placeId?: string; address?: string }) => stop.placeId ? (await placeDetails(stop.placeId, signal)).location : (await searchPlaces(stop.address!, undefined, 1, signal))[0]?.location
      const [a, b] = await Promise.all([position(from), position(to)]).catch(() => [undefined, undefined])
      if (!a || !b) throw error
      const miles = distanceMiles(a, b), speed = { DRIVE: 25, WALK: 3, TRANSIT: 15, BICYCLE: 9 }[mode]
      return ok({ mode: mode.toLowerCase(), estimate: true, minutes: Math.round(miles * 1.3 / speed * 60), km: Math.round(miles * 1.609 * 10) / 10, note: 'Rough estimate from straight-line distance.' })
    }
  },
}
