import { prisma } from '@/lib/prisma'
import { daysBetween } from '@/lib/placeDates'
import { eventPhotos } from '@/lib/eventPhotos'

// "Today on your trip" (Derek's family, 12/24): the trips someone is on that could be happening today where they are
// (a day either side of the server's date, for time zones), with each day's places and whether they've rated each, for
// the card over the feed (components/TodayOnTrip), which works out the day from the phone's own date.

export type TodayPlace = { id: string; name: string; type: string; mealType: string | null; time: string | null; day: number; nights: number | null; address: string | null; placeId: string | null; where: string; rated: boolean }
export type TodayTrip = { id: string; title: string; href: string; start: string; end: string; lastDay: number; people: number; cover: string | null; places: TodayPlace[] }

const iso = (date: Date) => date.toISOString().slice(0, 10)

export async function tripsOnNow(userId: string, now = new Date()): Promise<TodayTrip[]> {
  const trips = await prisma.itinerary.findMany({
    where: { datesFlexible: false, startDate: { lte: new Date(now.getTime() + 86_400_000) }, endDate: { gte: new Date(now.getTime() - 86_400_000) },
      OR: [{ userId }, { members: { some: { userId, status: 'joined' } } }] },
    take: 5,
    select: { id: true, userId: true, title: true, visibility: true, startDate: true, endDate: true, durationDays: true, coverPhoto: true,
      photos: { orderBy: { isStock: 'asc' }, take: 1, select: { url: true } },
      _count: { select: { members: { where: { status: 'joined' } } } },
      destinations: { orderBy: { order: 'asc' }, select: { name: true, items: { where: { dayIndex: { not: null } }, select: { id: true, name: true, type: true, mealType: true, time: true, dayIndex: true, nights: true, address: true, placeId: true, tags: true, rating: true, photoUrl: true, photoUrls: true } } } } } })
  // Their own stars on trips they joined (the creator's are on the place).
  const takes = new Set((await prisma.placeTake.findMany({ where: { userId, rating: { not: null }, item: { destination: { itineraryId: { in: trips.filter(trip => trip.userId !== userId).map(trip => trip.id) } } } }, select: { itemId: true } })).map(take => take.itemId))
  return trips.map(trip => {
    const items = trip.destinations.flatMap(stop => stop.items.map(item => ({ ...item, where: stop.name.split(',')[0].trim() })))
    const placePhoto = items.flatMap(item => eventPhotos(item.photoUrls, item.photoUrl))[0] ?? null
    return { id: trip.id, title: trip.title, href: `/${trip.visibility === 'draft' ? 'plan' : 'itinerary'}/${trip.id}`,
      start: iso(trip.startDate), end: iso(trip.endDate), lastDay: trip.durationDays ?? daysBetween(iso(trip.startDate), iso(trip.endDate)) + 1, people: trip._count.members + 1,
      cover: trip.coverPhoto ?? trip.photos[0]?.url ?? placePhoto,
      places: items.filter(item => item.type !== 'transport' && !item.tags.includes('__option')).map(item => ({
        id: item.id, name: item.name, type: item.type, mealType: item.mealType, time: item.time, day: item.dayIndex!, nights: item.nights,
        address: item.address, placeId: item.placeId, where: item.where, rated: trip.userId === userId ? item.rating != null : takes.has(item.id) })) }
  }).filter(trip => trip.places.length)
}
