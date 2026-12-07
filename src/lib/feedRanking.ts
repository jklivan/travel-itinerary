import { prisma } from '@/lib/prisma'

// The For You feed's order (app/page): what each person has shown interest in, weighted by how strong a sign it is, and
// how good and how new each trip is. Friends' new posts come first; good older trips they haven't seen are mixed in;
// trips they've scrolled past several times sink.
//
// How much each action counts towards a destination (Josh's weights, 12/7):
//   saving a trip, a hotel in one of their plans, searching it, asking the AI about it: 5
//   sharing a trip: 3 (following someone counts on that person's trips instead)
//   opening a trip: 2, liking one: 1
const WEIGHT = { save: 5, plan: 5, hotel: 5, search: 5, ai: 5, share: 3, follow: 3, open: 2, like: 1 }
const DAY = 86_400_000

// A destination as words to match on: its town and its country, lower case ("Paris, France" → paris, france).
export function placeKeys(name: string, country?: string | null) {
  const keys = new Set<string>()
  const town = name.split(',')[0].trim().toLowerCase()
  if (town && town !== 'destination to decide') keys.add(town)
  const lastPart = name.includes(',') ? name.split(',').at(-1)!.trim().toLowerCase() : ''
  for (const part of [country?.trim().toLowerCase(), lastPart]) if (part && part.length > 1) keys.add(part)
  return [...keys]
}

export type FeedSignals = {
  interests: Map<string, number>
  followed: Set<string>
  // Trips shown to them in the feed lately: how many times, and whether they opened it.
  seen: Map<string, { times: number; opened: boolean }>
  // The place they're planning now (their latest plan's first destination), for "Because you're planning …".
  planning: string | null
}

export async function feedSignals(userId: string): Promise<FeedSignals> {
  const since = (days: number) => new Date(Date.now() - days * DAY)
  const destinations = { select: { name: true, country: true } }
  const [saves, plans, hotels, events, chats, likes, follows] = await Promise.all([
    prisma.bucketListItem.findMany({ where: { userId }, take: 200, orderBy: { createdAt: 'desc' }, select: { itinerary: { select: { destinations } } } }),
    prisma.itinerary.findMany({ where: { userId, visibility: 'draft', createdAt: { gt: since(365) } }, orderBy: { createdAt: 'desc' }, take: 30, select: { destinations: { orderBy: { order: 'asc' }, ...destinations } } }),
    prisma.destItem.findMany({ where: { type: 'hotel', destination: { itinerary: { userId, visibility: 'draft' } } }, take: 100, select: { destination: destinations } }),
    prisma.feedEvent.findMany({ where: { userId, createdAt: { gt: since(90) } }, orderBy: { createdAt: 'desc' }, take: 2000, select: { kind: true, term: true, itineraryId: true, createdAt: true, itinerary: { select: { destinations } } } }),
    prisma.planChat.findMany({ where: { userId, updatedAt: { gt: since(90) } }, orderBy: { updatedAt: 'desc' }, take: 20, select: { turns: true, trip: { select: { destinations } } } }),
    prisma.tripLike.findMany({ where: { userId }, take: 200, orderBy: { createdAt: 'desc' }, select: { itinerary: { select: { destinations } } } }),
    prisma.follow.findMany({ where: { followerId: userId, status: 'accepted' }, select: { followingId: true } }),
  ])
  const interests = new Map<string, number>()
  const add = (keys: string[], weight: number) => { for (const key of keys) interests.set(key, (interests.get(key) ?? 0) + weight) }
  const addTrip = (trip: { destinations: { name: string; country: string | null }[] } | null | undefined, weight: number) => {
    const keys = new Set((trip?.destinations ?? []).flatMap(destination => placeKeys(destination.name, destination.country)))
    add([...keys], weight)
  }
  for (const save of saves) addTrip(save.itinerary, WEIGHT.save)
  for (const plan of plans) addTrip(plan, WEIGHT.plan)
  for (const hotel of hotels) add(placeKeys(hotel.destination.name, hotel.destination.country), WEIGHT.hotel)
  for (const like of likes) addTrip(like.itinerary, WEIGHT.like)
  for (const chat of chats) {
    // The places the AI suggested (each destination once per chat), or the trip the chat is filling.
    const recs = (Array.isArray(chat.turns) ? chat.turns as { role?: string; recommendations?: { destination?: string; country?: string | null }[] }[] : [])
      .flatMap(turn => turn.role === 'assistant' ? turn.recommendations ?? [] : [])
    const keys = new Set(recs.flatMap(rec => rec.destination ? placeKeys(rec.destination, rec.country) : []))
    add([...keys], WEIGHT.ai)
    if (!keys.size) addTrip(chat.trip, WEIGHT.ai)
  }
  const seen = new Map<string, { times: number; opened: boolean }>()
  const searched = new Set<string>()
  for (const event of events) {
    if (event.kind === 'search' && event.term && !searched.has(event.term)) { searched.add(event.term); add(placeKeys(event.term), WEIGHT.search) }
    if (event.kind === 'share') addTrip(event.itinerary, WEIGHT.share)
    if (event.kind === 'open') addTrip(event.itinerary, WEIGHT.open)
    if (event.itineraryId && (event.kind === 'seen' || event.kind === 'open') && event.createdAt > since(30)) {
      const entry = seen.get(event.itineraryId) ?? { times: 0, opened: false }
      if (event.kind === 'seen') entry.times++; else entry.opened = true
      seen.set(event.itineraryId, entry)
    }
  }
  const planning = plans.flatMap(plan => plan.destinations).find(destination => destination.name !== 'Destination to decide')?.name.split(',')[0].trim() || null
  return { interests, followed: new Set(follows.map(follow => follow.followingId)), seen, planning }
}

export type RankableTrip = {
  id: string
  userId: string
  publishedAt: Date | null
  createdAt: Date
  tripRating: number | null
  photos: unknown[]
  destinations: { name: string; country: string | null; items: unknown[] }[]
  _count: { likes: number; bucketedBy: number; comments: number }
}

// How good a trip is on its own: saves count most, then comments and likes; photos and a full set of places help.
export function tripQuality(trip: RankableTrip) {
  const places = trip.destinations.reduce((sum, destination) => sum + destination.items.length, 0)
  return Math.log2(1 + trip._count.bucketedBy * 3 + trip._count.comments * 2 + trip._count.likes)
    + (trip.photos.length ? 1 : 0) + Math.min(places, 15) / 7 + ((trip.tripRating ?? 0) >= 4 ? 0.5 : 0)
}

// Never their own trips (the feed shows them a just-posted one separately).
export function rankForYou<T extends RankableTrip>(all: T[], signals: FeedSignals, viewerId: string, now = Date.now()): T[] {
  const trips = all.filter(trip => trip.userId !== viewerId)
  const age = (trip: T) => (now - (trip.publishedAt ?? trip.createdAt).getTime()) / DAY
  // Friends' posts from the last two weeks lead, newest first.
  const fresh = trips.filter(trip => signals.followed.has(trip.userId) && age(trip) <= 14).sort((a, b) => age(a) - age(b))
  const freshIds = new Set(fresh.map(trip => trip.id))
  const score = (trip: T) => {
    const keys = new Set(trip.destinations.flatMap(destination => placeKeys(destination.name, destination.country)))
    const interest = Math.min([...keys].reduce((sum, key) => sum + (signals.interests.get(key) ?? 0), 0), 15)
    const friend = signals.followed.has(trip.userId) ? WEIGHT.follow : 0
    const quality = tripQuality(trip)
    const recency = 4 * Math.exp(-age(trip) / 21)
    const seen = signals.seen.get(trip.id)
    // Opened already, or scrolled past again and again: less reason to show it.
    const seenPenalty = seen ? (seen.opened ? -1.5 : -Math.min(seen.times, 4) * 1.2) : 0
    // Good older trips they've never been shown get a turn.
    const unseen = !seen && age(trip) > 21 && quality >= 3 ? 1.5 : 0
    return interest + friend + quality + recency + seenPenalty + unseen
  }
  const rest = trips.filter(trip => !freshIds.has(trip.id)).map(trip => ({ trip, score: score(trip) })).sort((a, b) => b.score - a.score).map(entry => entry.trip)
  // Not the same person twice in a row where it can be helped.
  const ordered: T[] = [...fresh]
  const queue = [...rest]
  while (queue.length) {
    const last = ordered.at(-1)?.userId
    const index = queue.findIndex(trip => trip.userId !== last)
    ordered.push(...queue.splice(index === -1 ? 0 : index, 1))
  }
  return ordered
}
