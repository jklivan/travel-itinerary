import { NextRequest } from 'next/server'
import { prisma } from '@/lib/prisma'
import { auth } from '@/auth'
import { findPlaceAddress, findPlacePhoto, findTownPhoto } from '@/lib/placePhoto'
import { eventPhotos } from '@/lib/eventPhotos'

export async function GET(request: NextRequest) {
  const reply = (data: unknown) => Response.json(data, { headers: { 'Cache-Control': 'private, no-store' } })
  const apiKey = process.env.GOOGLE_PLACES_API_KEY ?? process.env.GOOGLE_PLACES_API
  const id = request.nextUrl.searchParams.get('item')
  // ?fallback=1: the place's saved photo failed to load (e.g. an expired provider link), so look it up anyway.
  const fallback = request.nextUrl.searchParams.get('fallback') === '1'
  // Imported places have ids like "<request id>:3", hence the colon.
  if (!apiKey || !id || !/^[a-zA-Z0-9_:-]{1,128}$/.test(id)) return reply(null)
  const item = await prisma.destItem.findUnique({ where: { id }, include: { destination: { include: { itinerary: { select: { id: true, visibility: true, userId: true } } } } } })
  if (!item) return reply(null)
  const viewerId = (await auth())?.user?.id
  const isOwner = viewerId === item.destination.itinerary.userId
  // Someone planning the trip with its creator (a joined member) sees its places too (Derek's view of Jen's trip was
  // all blank placeholders).
  const member = !isOwner && !!viewerId && !!await prisma.tripMember.findFirst({ where: { itineraryId: item.destination.itinerary.id, userId: viewerId, status: 'joined' }, select: { id: true } })
  if (item.destination.itinerary.visibility !== 'public' && !isOwner && !member) return reply(null)
  // Your own places save Google's address, so the planner shows the place's real town rather than the
  // destination it was filed under (an AI pick in Rowayton can land under "Greenwich").
  const saveAddress = (address: string | null | undefined) => isOwner && !item.address && address
    ? prisma.destItem.updateMany({ where: { id: item.id, address: null }, data: { address: address.slice(0, 500) } }).catch(() => {}) : null
  // The place's own photos are the creator's: a member doesn't see them (their own come from their take), so they get
  // Google's photo instead.
  if (eventPhotos(item.photoUrls, item.photoUrl).length && !fallback && !member) {
    const address = isOwner && !item.address && item.placeId ? await findPlaceAddress(item.placeId, apiKey) : null
    await saveAddress(address)
    return reply(address ? { address } : null)
  }
  // In your own trip, a place with no Google ID gets a looser match, and the ID it finds is saved so the
  // photo, map pin and Google Maps link keep working. Other people's places keep the strict match.
  const loose = isOwner && !item.placeId
  const photo = await findPlacePhoto({ name: item.name, placeId: item.placeId, city: item.destination.name, country: item.destination.country, loose }, apiKey)
  if (photo && loose) await prisma.destItem.updateMany({ where: { id: item.id, placeId: null }, data: { placeId: photo.placeId } }).catch(() => {})
  await saveAddress(photo?.address)
  if (photo || item.type === 'transport' || item.destination.name === 'Destination to decide') return reply(photo)
  // Google has no photo of the place: a Google photo of its town (Gladstone, NJ), marked as the town's so it isn't
  // taken for the place. Never a stock photo: those were often unrelated (a Jersey City train station for a Gladstone
  // tavern). With no town photo either, the card shows its designed placeholder (kind, icon and initials).
  const town = await findTownPhoto(item.destination.name, item.destination.country, apiKey)
  return reply(town ? { ...town, town: item.destination.name.split(',')[0].trim() } : null)
}
