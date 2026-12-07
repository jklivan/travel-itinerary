import { prisma } from '@/lib/prisma'
import { notBlocked } from '@/lib/blocks'
import { tripSeason } from '@/lib/tripSeason'
import { placeKeys, tripQuality, type RankableTrip } from '@/lib/feedRanking'

// Rows that break up the For You feed (app/page, components/FeedCollection): where people go this season, the hotels
// most added to trips this month, and trips to the place you're planning. Chosen automatically from posted trips.
export type CollectionTile = { key: string; label: string; sub?: string; href: string; photo: string | null; itemId?: string }
export type Collection = { key: string; title: string; tiles: CollectionTile[] }

const SEASONS = ['Winter', 'Spring', 'Summer', 'Fall']
const DAY = 86_400_000
const isStock = (url: string | null | undefined) => !!url && /^https:\/\/images\.pexels\.com\//.test(url)

type FeedTrip = RankableTrip & {
  title: string; startDate: Date; endDate: Date; datesFlexible: boolean; postType: string; bestMonths: string[]
  coverPhoto: string | null; user: { name: string }
  photos: { url: string }[]
  destinations: { name: string; country: string | null; items: unknown[] }[]
}

const coverOf = (trip: FeedTrip) => [trip.coverPhoto, ...(trip.photos as { url: string }[]).map(photo => photo.url)].find(url => url && !isStock(url)) ?? null

// "Where to go this winter": destinations of posted trips taken in this season, the most-loved first, each with a photo.
export function seasonCollection(trips: FeedTrip[], viewerId: string, now = new Date()): Collection | null {
  const season = SEASONS[Math.floor(((now.getMonth() + 1) % 12) / 3)]
  const byPlace = new Map<string, { label: string; score: number; photo: string | null }>()
  for (const trip of trips) {
    if (trip.userId === viewerId || !tripSeason(trip)?.split(' / ').includes(season)) continue
    const photo = coverOf(trip)
    if (!photo) continue
    const main = trip.destinations.find(destination => destination.name !== 'Destination to decide')
    if (!main) continue
    const label = main.name.split(',')[0].trim()
    const key = label.toLowerCase()
    const entry = byPlace.get(key) ?? { label, score: 0, photo }
    entry.score += 1 + tripQuality(trip) / 4
    byPlace.set(key, entry)
  }
  const tiles = [...byPlace.entries()].sort((a, b) => b[1].score - a[1].score).slice(0, 6)
    .map(([key, place]) => ({ key, label: place.label, href: `/explore?q=${encodeURIComponent(place.label)}`, photo: place.photo }))
  return tiles.length >= 3 ? { key: 'season', title: `Where to go this ${season.toLowerCase()}`, tiles } : null
}

// "Most saved hotels this month": hotels in trips people started in the last 30 days (plans included, but only hotels
// also in a posted trip are shown, linked to that trip's place page).
export async function hotelsCollection(viewerId: string): Promise<Collection | null> {
  const added = await prisma.destItem.groupBy({ by: ['name'], where: { type: 'hotel', destination: { itinerary: { createdAt: { gt: new Date(Date.now() - 30 * DAY) } } } }, _count: { _all: true }, orderBy: { _count: { name: 'desc' } }, take: 40 })
  if (!added.length) return null
  const posted = await prisma.destItem.findMany({
    where: { type: 'hotel', name: { in: added.map(hotel => hotel.name) }, destination: { itinerary: { visibility: 'public', userId: { not: viewerId }, user: notBlocked(viewerId) } } },
    select: { id: true, name: true, photoUrls: true, destination: { select: { name: true } } },
  })
  const tiles: CollectionTile[] = []
  for (const hotel of added) {
    const item = posted.find(candidate => candidate.name === hotel.name)
    if (!item || tiles.some(tile => tile.label.toLowerCase() === item.name.toLowerCase())) continue
    tiles.push({ key: item.id, label: item.name, sub: item.destination.name.split(',')[0].trim(), href: `/place/${item.id}`, photo: item.photoUrls.find(url => !isStock(url)) ?? null, itemId: item.id })
    if (tiles.length === 6) break
  }
  return tiles.length >= 3 ? { key: 'hotels', title: 'Most saved hotels this month', tiles } : null
}

// "Because you're planning Lisbon": other people's trips there, the best first.
export function planningCollection(trips: FeedTrip[], planning: string | null, viewerId: string): Collection | null {
  if (!planning) return null
  const wanted = placeKeys(planning)[0]
  const tiles = trips
    .filter(trip => trip.userId !== viewerId && coverOf(trip) && trip.destinations.some(destination => placeKeys(destination.name, destination.country).includes(wanted)))
    .sort((a, b) => tripQuality(b) - tripQuality(a)).slice(0, 6)
    .map(trip => ({ key: trip.id, label: trip.title, sub: trip.user.name, href: `/itinerary/${trip.id}`, photo: coverOf(trip) }))
  return tiles.length >= 2 ? { key: 'planning', title: `Because you’re planning ${planning}`, tiles } : null
}
