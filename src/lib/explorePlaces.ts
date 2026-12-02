import { prisma } from '@/lib/prisma'
import { notBlocked } from '@/lib/blockFilter'
import { locationConditions } from '@/lib/locationMatch'
import { getRecommendation } from '@/lib/placeRecommendation'

// Explore search's Places: every hotel, restaurant and activity in public trips to the searched place, one entry per
// real place (the same Google place, or the same name and kind), counted across the travelers who went. A search with
// no place in it (Skiing, Adventure, a person) takes them from the trips it found instead, so every search has the same
// Places and Itineraries view (#235).
export type ExplorePlaceType = 'hotel' | 'food_drink' | 'activity'
export const EXPLORE_PLACE_TYPES: ExplorePlaceType[] = ['hotel', 'food_drink', 'activity']
export type ExplorePlace = {
  key: string
  // One traveler's copy of it: the place page and "Add to trip" start from this one.
  itemId: string
  name: string
  type: ExplorePlaceType
  // Where it is: its town ("Hanoi", or "Windham, NY" in the US) and, outside the US, its country.
  area: string
  country: string
  photo: string | null
  travelers: number
  mustGo: number
  rating: number | null
  // What a traveler wrote about it (a friend's first), for the card.
  note: string | null
}
export type ExploreSort = 'recommended' | 'travelers' | 'rating'

const MAX_ROWS = 3000

// Where a place is, for the card on broad searches: the town and country ("Hanoi, Vietnam"), or town and state in the
// US ("Windham, NY"). A destination saved as a full address keeps only its last two parts.
const US = /^(us|usa|u\.s\.a?\.?|united states( of america)?|america)$/i
// Parts that aren't a town: a street ("North Ocean Drive", "12 Rue de Rivoli") or the place's own name (a destination
// saved as the hotel's address).
const STREET = /\d|\b(drive|dr|road|rd|street|st|avenue|ave|boulevard|blvd|lane|ln|way|highway|hwy|route|rue|via|calle)\.?$/i
// Official region names that only lengthen it ("Capri, Metropolitan City of Naples" reads as Capri).
const REGION = /^(metropolitan city of|province of|county of|region of|city of)\b|\b(county|province|prefecture|municipality)$/i
function areaOf(destination: { name: string; country: string | null }, placeName: string) {
  const own = placeName.trim().toLowerCase()
  const split = (text: string | null) => (text ?? '').split(',').map(part => part.trim()).filter(Boolean)
  // The country field is sometimes a whole address ("North Ocean Drive, Riviera Beach, FL, USA"): its last part is the
  // country, unless that's the US or a state code; the rest can hold the town.
  const countryParts = split(destination.country)
  const last = countryParts.at(-1) ?? ''
  const country = last && !US.test(last) && !/\d/.test(last) && !/^[A-Z]{2}$/.test(last) ? last : ''
  const towns = [...split(destination.name), ...countryParts.slice(0, -1)]
    .filter(part => !STREET.test(part) && !US.test(part) && !REGION.test(part) && part.toLowerCase() !== own && part.toLowerCase() !== country.toLowerCase())
  const unique = [...new Map(towns.map(part => [part.toLowerCase(), part])).values()]
  return { area: unique.slice(-2).join(', '), country }
}

export async function explorePlaces(locationTerms: string[], viewerId: string | null, itineraryIds: string[] = []): Promise<ExplorePlace[]> {
  const where = locationTerms.flatMap(locationConditions)
  if (!where.length && !itineraryIds.length) return []
  const [rows, follows] = await Promise.all([
    prisma.destItem.findMany({
      where: {
        type: { in: EXPLORE_PLACE_TYPES },
        NOT: { tags: { has: '__option' } },
        // The searched place, the trips the search found, or both (Skiing Europe: the European part of ski trips, #231).
        destination: { ...(where.length ? { OR: where } : {}), ...(itineraryIds.length ? { itineraryId: { in: itineraryIds.slice(0, 500) } } : {}), itinerary: { visibility: 'public', user: notBlocked(viewerId) } },
      },
      select: { id: true, name: true, type: true, placeId: true, rating: true, tags: true, notes: true, photoUrl: true, photoUrls: true,
        destination: { select: { name: true, country: true, itinerary: { select: { userId: true } } } } },
      orderBy: { id: 'asc' },
      take: MAX_ROWS,
    }),
    viewerId ? prisma.follow.findMany({ where: { followerId: viewerId, status: 'accepted' }, select: { followingId: true } }) : Promise.resolve([]),
  ])
  const friends = new Set(follows.map(follow => follow.followingId))
  type Group = { rows: typeof rows; users: Map<string, { rating: number; must: boolean; avoid: boolean }> }
  const groups = new Map<string, Group>()
  // The same Google place is one place; without one, the same name and kind (joining that name's Google place, if a
  // traveler found it on Google).
  const nameOf = (row: typeof rows[number]) => `${row.type}:${row.name.trim().toLowerCase()}`
  const byName = new Map<string, string>()
  for (const row of rows) if (row.placeId && !byName.has(nameOf(row))) byName.set(nameOf(row), `place:${row.placeId}`)
  for (const row of rows) {
    const key = row.placeId ? `place:${row.placeId}` : byName.get(nameOf(row)) ?? nameOf(row)
    const group: Group = groups.get(key) ?? { rows: [], users: new Map() }
    groups.set(key, group)
    group.rows.push(row)
    const userId = row.destination.itinerary.userId
    const recommendation = getRecommendation(row.tags)
    const seen = group.users.get(userId) ?? { rating: 0, must: false, avoid: false }
    group.users.set(userId, { rating: Math.max(seen.rating, row.rating ?? 0), must: seen.must || recommendation === 'must', avoid: seen.avoid || recommendation === 'avoid' })
  }
  return [...groups.entries()].map(([key, group]) => {
    const users = [...group.users.values()]
    const ratings = users.map(user => user.rating).filter(Boolean)
    // The copy to show: a friend's with a note first, then any with a note, then any with a photo.
    const score = (row: typeof rows[number]) => (row.notes?.trim() ? 2 : 0) + (friends.has(row.destination.itinerary.userId) ? 4 : 0) + (row.photoUrl || row.photoUrls.length ? 1 : 0)
    const best = [...group.rows].sort((a, b) => score(b) - score(a))[0]
    const photo = group.rows.map(row => row.photoUrl ?? row.photoUrls[0] ?? null).find(Boolean) ?? null
    return {
      key, itemId: best.id, name: best.name.trim(), type: best.type as ExplorePlaceType, ...areaOf(best.destination, best.name), photo,
      travelers: users.length, mustGo: users.filter(user => user.must).length,
      rating: ratings.length ? ratings.reduce((sum, rating) => sum + rating, 0) / ratings.length : null,
      note: best.notes?.trim() ? best.notes.trim().replace(/\s+/g, ' ').slice(0, 220) : null,
    }
  })
}

export function sortPlaces(places: ExplorePlace[], sort: ExploreSort = 'recommended') {
  const by = {
    // Most "Must go"s, then most travelers, then the best rated.
    recommended: (a: ExplorePlace, b: ExplorePlace) => b.mustGo - a.mustGo || b.travelers - a.travelers || (b.rating ?? 0) - (a.rating ?? 0),
    travelers: (a: ExplorePlace, b: ExplorePlace) => b.travelers - a.travelers || b.mustGo - a.mustGo || (b.rating ?? 0) - (a.rating ?? 0),
    rating: (a: ExplorePlace, b: ExplorePlace) => (b.rating ?? 0) - (a.rating ?? 0) || b.travelers - a.travelers,
  }[sort]
  return [...places].sort((a, b) => by(a, b) || a.name.localeCompare(b.name))
}
