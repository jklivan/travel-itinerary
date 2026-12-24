import { prisma } from '@/lib/prisma'
import { daysBetween } from '@/lib/placeDates'

// "Today on your trip" (Derek's family, 12/24): the trips someone is on that could be happening today where they are
// (a day either side of the server's date, for time zones), with each day's places, for the sheet over the feed
// (components/TodayOnTrip), which works out the day from the phone's own date.

export type TodayPlace = { id: string; name: string; type: string; mealType: string | null; time: string | null; day: number; nights: number | null; address: string | null; placeId: string | null; where: string }
export type TodayTrip = { id: string; title: string; href: string; start: string; lastDay: number; people: number; places: TodayPlace[] }

const iso = (date: Date) => date.toISOString().slice(0, 10)

export async function tripsOnNow(userId: string, now = new Date()): Promise<TodayTrip[]> {
  const trips = await prisma.itinerary.findMany({
    where: { datesFlexible: false, startDate: { lte: new Date(now.getTime() + 86_400_000) }, endDate: { gte: new Date(now.getTime() - 86_400_000) },
      OR: [{ userId }, { members: { some: { userId, status: 'joined' } } }] },
    take: 5,
    select: { id: true, title: true, visibility: true, startDate: true, endDate: true, durationDays: true,
      _count: { select: { members: { where: { status: 'joined' } } } },
      destinations: { select: { name: true, items: { where: { dayIndex: { not: null } }, select: { id: true, name: true, type: true, mealType: true, time: true, dayIndex: true, nights: true, address: true, placeId: true, tags: true } } } } } })
  return trips.map(trip => ({ id: trip.id, title: trip.title, href: `/${trip.visibility === 'draft' ? 'plan' : 'itinerary'}/${trip.id}`,
    start: iso(trip.startDate), lastDay: trip.durationDays ?? daysBetween(iso(trip.startDate), iso(trip.endDate)) + 1, people: trip._count.members + 1,
    places: trip.destinations.flatMap(stop => stop.items.filter(item => item.type !== 'transport' && !item.tags.includes('__option')).map(item => ({
      id: item.id, name: item.name, type: item.type, mealType: item.mealType, time: item.time, day: item.dayIndex!, nights: item.nights,
      address: item.address, placeId: item.placeId, where: stop.name.split(',')[0].trim() }))) }))
    .filter(trip => trip.places.length)
}
