import { prisma } from '@/lib/prisma'
import { geocode, geocodePlaceByName, placeCountry } from '@/lib/geocode'

// Gives a plan's destinations a map position when they don't have one yet, so places can be filed under the
// nearest destination. Destinations with a located place in them already have a position to measure against.
export async function locateDestinations(itineraryId: string) {
  const missing = await prisma.destination.findMany({
    where: { itineraryId, lat: null, name: { not: 'Destination to decide' }, items: { none: { lat: { not: null } } } },
    select: { id: true, name: true, country: true }, take: 10,
  })
  await Promise.all(missing.map(async destination => {
    const query = [destination.name, destination.country].filter(Boolean).join(', ')
    const point = await geocodePlaceByName(query) ?? await geocode(query)
    if (point) await prisma.destination.updateMany({ where: { id: destination.id, lat: null }, data: point })
  }))
}

// Fills in the country of a trip's destinations that have none (typed as "Paris", or "Paris, France" with the
// country stuck in the name), so Explore's Destinations (country, then city) finds the trip as search does (#213).
// "Paris, France" becomes Paris in France. Run when a trip is started and when it's posted.
export async function fillDestinationCountries(itineraryId: string) {
  const missing = await prisma.destination.findMany({
    where: { itineraryId, name: { not: 'Destination to decide' }, OR: [{ country: null }, { country: '' }] },
    select: { id: true, name: true }, take: 10,
  })
  await Promise.all(missing.map(async destination => {
    const country = await placeCountry(destination.name)
    if (!country) return
    const parts = destination.name.split(',').map(part => part.trim()).filter(Boolean)
    const last = parts.at(-1)?.toLowerCase()
    const name = parts.length > 1 && (last === country.toLowerCase() || ['usa', 'us', 'united states', 'uk', 'united kingdom'].includes(last ?? '')) ? parts.slice(0, -1).join(', ') : destination.name
    await prisma.destination.updateMany({ where: { id: destination.id, OR: [{ country: null }, { country: '' }] }, data: { country, name } })
  }))
}
