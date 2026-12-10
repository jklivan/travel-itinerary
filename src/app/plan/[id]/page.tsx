import { auth } from '@/auth'
import { prisma } from '@/lib/prisma'
import { notFound, redirect } from 'next/navigation'
import Planner from './Planner'
import { canEdit } from '@/lib/tripAccess'
import { findPlannerTrip, plannerTripProps } from '@/app/testplan/plannerTrip'
import { usualTravelers } from '@/lib/usualTravelers'
import { audienceFor } from '@/lib/audience'
import type { Turn } from '@/app/testplan/TestPlanner'
import ImportingNotice from '@/components/ImportingNotice'
import { stillImporting } from '@/lib/importing'
import { inboxAddress } from '@/lib/inbox'

export const maxDuration = 300

export default async function PlanPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ import?: string; first?: string; details?: string; post?: string; chat?: string; ask?: string; days?: string }> }) {
  const { id } = await params
  const search = await searchParams
  const importing = search.import === '1'
  const initialPost = search.post === '1'
  const userId = (await auth())?.user?.id
  if (!userId) redirect(`/login?callbackUrl=${encodeURIComponent(`/plan/${id}`)}`)
  // The creator, or someone who joined it as a group trip.
  const trip = await prisma.itinerary.findFirst({ where: { id, ...canEdit(userId) }, include: { photos: { where: { isStock: false }, select: { url: true } }, user: { select: { id: true, name: true, image: true } },
    members: { where: { status: { in: ['invited', 'joined'] }, userId: { not: null } }, orderBy: { createdAt: 'asc' }, select: { userId: true, status: true, user: { select: { name: true, image: true } } } },
    _count: { select: { deletedPlaces: true } },
    destinations: { orderBy: { order: 'asc' }, include: { items: { orderBy: { order: 'asc' }, omit: { bookingDetails: false }, include: { sourceItinerary: { select: { id: true, title: true, visibility: true } }, sourceUser: { select: { id: true, name: true } }, addedBy: { select: { id: true, name: true } }, takes: { select: { userId: true, rating: true, photoUrls: true, notes: true, user: { select: { name: true } } } } } } } } } })
  if (!trip) notFound()
  // Group trips: the creator's stars and photos are on the place itself; everyone else's are their own (PlaceTake).
  // Notes are shared (Jen, 12/9: Derek couldn't see her notes on their reservations): each person writes their own,
  // and sees everyone else's under them, by name. Stars and photos stay each person's own.
  // Booking details (confirmation numbers) stay private to the creator.
  const isOwner = trip.userId === userId
  // Their own Postcard address, offered in Import as another way in.
  const inboxToken = (await prisma.user.findUnique({ where: { id: userId }, select: { inboxToken: true } }))?.inboxToken
  // The trip's AI chat, at the top of the page: its latest conversation, carried on. Open when ?chat=open (just made
  // from a chat, or Plan with AI / Ask AI tapped); otherwise folded. Every trip has it, for its creator and whoever joined.
  const [aiChat, aiTrip, usual] = await Promise.all([
    prisma.planChat.findFirst({ where: { tripId: id, userId }, orderBy: { updatedAt: 'desc' }, select: { id: true, turns: true } }),
    findPlannerTrip(userId, id), usualTravelers(userId),
  ])
  // Who it was with, filled in for the post step: a trip planned with two or more others is friends; otherwise what the
  // creator's usual group says (kids: family, one: solo, two: couples), when it was still the default family.
  const joinedOthers = trip.members.filter(member => member.status === 'joined').length
  const audienceSuggestion = trip.audience !== 'family' ? trip.audience : joinedOthers >= 2 ? 'friends' : audienceFor(usual) ?? trip.audience
  const askItem = search.ask ? trip.destinations.flatMap(d => d.items.map(item => ({ item, d }))).find(({ item }) => item.id === search.ask) : undefined
  // Been already (dates over; or no dates but it's posted, or has their photos or stars): the AI chat is for planning,
  // so it stays out of the way unless asked for (Ask AI about a place, ?chat=open).
  const today = new Date().toISOString().slice(0, 10)
  const been = trip.datesFlexible ? !!trip.publishedAt || trip.photos.length > 0 || !!trip.tripRating || trip.destinations.some(d => d.items.some(item => item.rating))
    : trip.endDate.toISOString().slice(0, 10) < today
  const ai = aiTrip ? { chat: aiChat && { id: aiChat.id, turns: aiChat.turns as unknown as Turn[] }, trip: plannerTripProps(aiTrip, userId), usual, open: search.chat === 'open' || !!askItem,
    draft: askItem ? `Tell me more about ${askItem.item.name} (${[askItem.d.name, askItem.d.country].filter(Boolean).join(', ')}): ` : '', ask: search.ask ?? '' } : null
  const group = trip.members.some(member => member.status === 'joined')
  type Item = typeof trip.destinations[number]['items'][number]
  const mine = (item: Item) => item.takes.find(take => take.userId === userId)
  // Everyone else's notes on a place: the creator's (on the place) and each other member's.
  const othersNotes = (item: Item) => group ? [
    ...(!isOwner && item.notes?.trim() ? [{ name: trip.user.name, text: item.notes.trim() }] : []),
    ...item.takes.filter(take => take.userId !== userId && take.notes?.trim()).map(take => ({ name: take.user.name, text: take.notes!.trim() })),
  ] : []
  return <>{stillImporting(trip.importingSince) && <ImportingNotice />}<Planner inboxAddress={inboxToken ? inboxAddress(inboxToken) : null} been={been} ai={ai} audienceSuggestion={audienceSuggestion} planDays={search.days === '1'} initialImport={importing} firstImport={importing && search.first === '1'} initialDetails={search.details === '1'} initialPost={initialPost} trip={{ id: trip.id, title: trip.title, audience: trip.audience, isPlan: trip.isPlan, visibility: trip.visibility,
    postType: trip.postType, durationDays: trip.durationDays, budget: trip.budget, tripRating: trip.tripRating, tags: trip.tags, notes: trip.notes, bestMonths: trip.bestMonths, coverPhoto: trip.coverPhoto, coverFocus: trip.coverFocus, tripPhotos: trip.photos.map(photo => photo.url),
    start: trip.datesFlexible ? '' : trip.startDate.toISOString().slice(0, 10), end: trip.datesFlexible ? '' : trip.endDate.toISOString().slice(0, 10),
    destinations: trip.destinations.map(d => ({ id: d.id, name: d.name, country: d.country, days: d.days, items: d.items.map(item => ({ id: item.id, order: item.order,
      bookingDetails: isOwner ? item.bookingDetails : null, guide: item.guide, addedBy: group && item.addedBy && item.addedBy.id !== userId ? item.addedBy.name : null, date: item.date?.toISOString().slice(0, 10) ?? null, time: item.time, endDate: item.endDate?.toISOString().slice(0, 10) ?? null, endTime: item.endTime,
      // Where the idea came from (a trip, a snapshot or Plan with AI). Your own trips and snapshots don't need saying.
      source: item.sourceKind && item.sourceUser?.id !== userId ? { kind: item.sourceKind, person: item.sourceUser?.name ?? null,
        trip: item.sourceItinerary && item.sourceItinerary.visibility !== 'draft' ? { id: item.sourceItinerary.id, title: item.sourceItinerary.title } : null } : null, nights: item.nights, name: item.name, placeId: item.placeId, lat: item.lat, lng: item.lng, type: item.type, notes: isOwner ? item.notes : mine(item)?.notes ?? null, othersNotes: othersNotes(item), tags: item.tags, status: item.planningStatus,
      day: item.dayIndex === null ? null : item.dayIndex + (d.items.some(i => i.type !== 'hotel' && i.dayIndex === 0) ? 1 : 0),
      photos: isOwner ? (item.photoUrls.length ? item.photoUrls : item.photoUrl ? [item.photoUrl] : []) : mine(item)?.photoUrls ?? [], rating: isOwner ? item.rating : mine(item)?.rating ?? null,
      mealType: item.mealType, alternative: item.alternative, description: item.description, link: item.link, address: item.address,
    })) })),
    // Who's planning it: the creator first, then everyone invited or joined.
    isOwner, viewerId: userId, deletedCount: trip._count.deletedPlaces,
    people: [{ id: trip.user.id, name: trip.user.name, image: trip.user.image, status: 'creator' }, ...trip.members.map(member => ({ id: member.userId!, name: member.user?.name ?? '', image: member.user?.image ?? null, status: member.status }))],
  }} /></>
}
