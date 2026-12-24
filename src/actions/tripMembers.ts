'use server'

import { createHash, randomBytes } from 'node:crypto'
import { after } from 'next/server'
import { revalidatePath } from 'next/cache'
import { auth } from '@/auth'
import { actingUserId } from '@/lib/actingUser'
import { prisma } from '@/lib/prisma'
import type { Prisma } from '@/generated/prisma/client'
import { deliverNotification } from '@/lib/push'
import { taggedCopyId } from '@/lib/tripTags'
import { canEdit } from '@/lib/tripAccess'

// Group trips (#116): the creator invites friends (or shares a link); people join, decline or leave; the creator can
// remove anyone. Joined members can change the plan (lib/tripAccess).

type Result = { error?: string; success?: boolean; link?: string; tripId?: string }
// The signed-in person, or whoever server code is acting for (Text Postcard, lib/actingUser).
const me = async () => actingUserId() ?? (await auth())?.user?.id ?? null
const unavailable = 'This trip is unavailable.'

function refresh(tripId: string) {
  for (const path of [`/plan/${tripId}`, '/plan', '/trips']) revalidatePath(path)
}

// Notifies someone about the trip (an invite to them, or someone joining for the creator), with a phone alert.
async function notify(recipientId: string, actorId: string, itineraryId: string, kind: 'trip_invite' | 'trip_joined' | 'trip_tag' | 'trip_tag_added') {
  if (recipientId === actorId) return
  const rows = await prisma.notification.createManyAndReturn({ data: [{ recipientId, actorId, itineraryId, kind, dedupeKey: `${kind}:${itineraryId}:${actorId}:${recipientId}` }], skipDuplicates: true })
  const id = rows[0]?.id
  if (id) after(async () => { try { await deliverNotification(id) } catch { console.error('Trip invite push failed') } })
}

// Friends someone on the trip can invite (its creator or anyone who joined: Jen's family, 12/24): people they follow
// or who follow them, not already on it.
export async function friendsToInvite(tripId: string) {
  const userId = await me()
  if (!userId) return []
  const trip = await prisma.itinerary.findFirst({ where: { id: tripId, ...canEdit(userId) }, select: { userId: true, members: { where: { userId: { not: null }, status: { in: ['invited', 'joined'] } }, select: { userId: true } } } })
  if (!trip) return []
  const taken = new Set([userId, trip.userId, ...trip.members.map(member => member.userId!)])
  const follows = await prisma.follow.findMany({ where: { status: 'accepted', OR: [{ followerId: userId }, { followingId: userId }] }, select: { follower: { select: { id: true, name: true, image: true } }, following: { select: { id: true, name: true, image: true } } } })
  const people = new Map<string, { id: string; name: string; image: string | null }>()
  for (const follow of follows) for (const person of [follow.follower, follow.following]) if (!taken.has(person.id)) people.set(person.id, person)
  return [...people.values()].sort((a, b) => a.name.localeCompare(b.name))
}

export async function inviteFriend(tripId: string, friendId: string): Promise<Result> {
  const userId = await me()
  if (!userId) return { error: 'Please sign in.' }
  const trip = await prisma.itinerary.findFirst({ where: { id: tripId, ...canEdit(userId) }, select: { id: true, userId: true } })
  if (!trip) return { error: 'Only the people on this trip can invite others.' }
  const friend = await prisma.follow.findFirst({ where: { status: 'accepted', OR: [{ followerId: userId, followingId: friendId }, { followerId: friendId, followingId: userId }] }, select: { id: true } })
  if (!friend) return { error: 'You can invite people you follow or who follow you.' }
  // The person who started it is on it already.
  if (friendId === trip.userId) return { success: true }
  const current = await prisma.tripMember.findUnique({ where: { itineraryId_userId: { itineraryId: tripId, userId: friendId } }, select: { status: true } })
  if (current?.status === 'joined') return { success: true }
  // Invited again after declining: a fresh invite.
  await prisma.tripMember.upsert({
    where: { itineraryId_userId: { itineraryId: tripId, userId: friendId } },
    create: { itineraryId: tripId, userId: friendId, invitedById: userId, status: 'invited' },
    update: { invitedById: userId, status: 'invited' },
  })
  await notify(friendId, userId, tripId, 'trip_invite')
  refresh(tripId)
  return { success: true }
}

// A link anyone can open to join (one per trip, made the first time it's asked for).
export async function inviteLink(tripId: string): Promise<Result> {
  const userId = await me()
  if (!userId) return { error: 'Please sign in.' }
  const trip = await prisma.itinerary.findFirst({ where: { id: tripId, ...canEdit(userId) }, select: { id: true, userId: true } })
  if (!trip) return { error: 'Only the people on this trip can invite others.' }
  const existing = await prisma.tripMember.findFirst({ where: { itineraryId: tripId, userId: null, token: { not: null }, status: 'invited' }, select: { token: true } })
  const token = existing?.token ?? (await prisma.tripMember.create({ data: { itineraryId: tripId, invitedById: userId, token: randomBytes(12).toString('base64url') }, select: { token: true } })).token
  return { success: true, link: `/join/${token}` }
}

// Join or decline: an invite to you (by trip), or a link (by its code).
export async function answerInvite(code: string, join: boolean): Promise<Result> {
  const userId = await me()
  if (!userId) return { error: 'Please sign in.' }
  const link = await prisma.tripMember.findFirst({ where: { token: code, userId: null, status: 'invited' }, select: { itineraryId: true, invitedById: true } })
  const tripId = link?.itineraryId ?? code
  const trip = await prisma.itinerary.findUnique({ where: { id: tripId }, select: { id: true, userId: true } })
  if (!trip) return { error: unavailable }
  if (trip.userId === userId) return { success: true, tripId }
  if (link) {
    if (!join) return { success: true }
    await prisma.tripMember.upsert({
      where: { itineraryId_userId: { itineraryId: tripId, userId } },
      create: { itineraryId: tripId, userId, invitedById: link.invitedById, status: 'joined', joinedAt: new Date() },
      update: { status: 'joined', joinedAt: new Date() },
    })
  } else {
    const updated = await prisma.tripMember.updateMany({ where: { itineraryId: tripId, userId, status: { in: ['invited', 'joined'] } }, data: join ? { status: 'joined', joinedAt: new Date() } : { status: 'declined' } })
    if (!updated.count) return { error: 'This invitation is no longer open.' }
  }
  if (join) await notify(trip.userId, userId, tripId, 'trip_joined')
  refresh(tripId)
  return { success: true, tripId }
}

// The creator removes someone, or someone leaves.
export async function removeMember(tripId: string, memberId: string): Promise<Result> {
  const userId = await me()
  if (!userId) return { error: 'Please sign in.' }
  const trip = await prisma.itinerary.findUnique({ where: { id: tripId }, select: { userId: true } })
  if (!trip || (trip.userId !== userId && memberId !== userId)) return { error: unavailable }
  await prisma.tripMember.deleteMany({ where: { itineraryId: tripId, userId: memberId } })
  refresh(tripId)
  return { success: true }
}

// A member posting the trip: their own private copy of it (shared places, days, times and notes, with their stars
// and photos; never the creator's booking details), to post like any trip. Asking again opens the same copy.
export async function copyForPosting(tripId: string): Promise<Result> {
  const userId = await me()
  if (!userId) return { error: 'Please sign in.' }
  const id = `group-post-${createHash('sha256').update(JSON.stringify([userId, tripId])).digest('hex').slice(0, 40)}`
  if (await prisma.itinerary.findFirst({ where: { id, userId }, select: { id: true } })) return { success: true, tripId: id }
  const made = await copyTrip(userId, id, { id: tripId, members: { some: { userId, status: 'joined' } } }, true)
  if (made.error) return made
  for (const path of ['/plan', `/plan/${id}`, '/trips']) revalidatePath(path)
  return { success: true, tripId: id }
}

// Makes userId's private copy of a trip at id: its details, destinations, places, days and times, with userId's own
// stars and photos (from a group trip) and, with keepNotes, the places' notes. Never the creator's booking details.
async function copyTrip(userId: string, id: string, where: Prisma.ItineraryWhereInput, keepNotes: boolean): Promise<Result> {
  const source = await prisma.itinerary.findFirst({
    where,
    include: { destinations: { orderBy: { order: 'asc' }, include: { items: { orderBy: { order: 'asc' }, include: { takes: { where: { userId }, select: { rating: true, photoUrls: true } } } } } } },
  })
  if (!source) return { error: unavailable }
  try {
    await prisma.itinerary.create({ data: {
      id, userId, title: source.title, visibility: 'draft', isPlan: true, postType: source.postType, audience: source.audience,
      datesFlexible: source.datesFlexible, startDate: source.startDate, endDate: source.endDate, durationDays: source.durationDays, notes: keepNotes ? source.notes : null,
      destinations: { create: source.destinations.map(destination => ({
        name: destination.name, country: destination.country, lat: destination.lat, lng: destination.lng, order: destination.order, days: destination.days, notes: keepNotes ? destination.notes : null,
        items: { create: destination.items.map(item => {
          const mine = item.takes[0]
          return {
            name: item.name, type: item.type, mealType: item.mealType, address: item.address, link: item.link, description: item.description, placeId: item.placeId,
            lat: item.lat, lng: item.lng, order: item.order, groupIndex: item.groupIndex, dayIndex: item.dayIndex, nights: item.nights,
            date: item.date, time: item.time, endDate: item.endDate, endTime: item.endTime, notes: keepNotes ? item.notes : null, guide: item.guide, tags: item.tags, alternative: item.alternative,
            planningStatus: item.planningStatus, rating: mine?.rating ?? null, photoUrls: mine?.photoUrls ?? [], photoUrl: mine?.photoUrls[0] ?? null,
            sourceKind: item.sourceKind, sourceItineraryId: item.sourceItineraryId, sourceUserId: item.sourceUserId, addedById: item.addedById,
          }
        }) },
      })) },
    } })
  } catch (error) {
    // A double tap: the first one made it.
    if (!(error && typeof error === 'object' && 'code' in error && error.code === 'P2002')) return { error: 'Could not make your copy. Please try again.' }
  }
  return { success: true, tripId: id }
}

// Tagging who went with you (#212, lib/tripTags): the trip's creator tags friends; each can add the trip to their own
// trips (a private copy with the same places, days and times, for their own stars, notes and photos, to post if they
// like) or skip it.
export async function friendsToTag(tripId: string) {
  const userId = await me()
  if (!userId) return []
  const trip = await prisma.itinerary.findFirst({ where: { id: tripId, userId }, select: { members: { where: { userId: { not: null }, status: { not: 'declined' } }, select: { userId: true } } } })
  if (!trip) return []
  const taken = new Set([userId, ...trip.members.map(member => member.userId!)])
  const follows = await prisma.follow.findMany({ where: { status: 'accepted', OR: [{ followerId: userId }, { followingId: userId }] }, select: { follower: { select: { id: true, name: true, image: true } }, following: { select: { id: true, name: true, image: true } } } })
  const people = new Map<string, { id: string; name: string; image: string | null }>()
  for (const follow of follows) for (const person of [follow.follower, follow.following]) if (!taken.has(person.id)) people.set(person.id, person)
  return [...people.values()].sort((a, b) => a.name.localeCompare(b.name))
}

export async function taggedPeople(tripId: string) {
  const userId = await me()
  if (!userId) return []
  const rows = await prisma.tripMember.findMany({ where: { itinerary: { id: tripId, userId }, userId: { not: null }, status: { in: ['tagged', 'added'] } }, orderBy: { createdAt: 'asc' }, select: { status: true, user: { select: { id: true, name: true, image: true } } } })
  return rows.flatMap(row => row.user ? [{ ...row.user, status: row.status }] : [])
}

export async function tagFriend(tripId: string, friendId: string): Promise<Result> {
  const userId = await me()
  if (!userId) return { error: 'Please sign in.' }
  const trip = await prisma.itinerary.findFirst({ where: { id: tripId, userId }, select: { id: true } })
  if (!trip) return { error: 'Only the person who made this trip can tag people.' }
  const friend = await prisma.follow.findFirst({ where: { status: 'accepted', OR: [{ followerId: userId, followingId: friendId }, { followerId: friendId, followingId: userId }] }, select: { id: true } })
  if (!friend) return { error: 'You can tag people you follow or who follow you.' }
  const current = await prisma.tripMember.findUnique({ where: { itineraryId_userId: { itineraryId: tripId, userId: friendId } }, select: { status: true } })
  if (current && current.status !== 'declined') return { success: true }
  await prisma.tripMember.upsert({
    where: { itineraryId_userId: { itineraryId: tripId, userId: friendId } },
    create: { itineraryId: tripId, userId: friendId, invitedById: userId, status: 'tagged' },
    update: { invitedById: userId, status: 'tagged' },
  })
  await notify(friendId, userId, tripId, 'trip_tag')
  refresh(tripId)
  return { success: true }
}

// Someone tagged: add it to my trips (their own private copy, opened next) or skip it.
export async function answerTag(tripId: string, add: boolean): Promise<Result> {
  const userId = await me()
  if (!userId) return { error: 'Please sign in.' }
  const tag = await prisma.tripMember.findFirst({ where: { itineraryId: tripId, userId, status: { in: ['tagged', 'added'] } }, select: { status: true, itinerary: { select: { userId: true } } } })
  if (!tag) return { error: 'This tag is no longer open.' }
  const id = taggedCopyId(userId, tripId)
  if (!add) {
    if (tag.status === 'tagged') await prisma.tripMember.updateMany({ where: { itineraryId: tripId, userId }, data: { status: 'declined' } })
    refresh(tripId)
    return { success: true }
  }
  if (!await prisma.itinerary.findFirst({ where: { id, userId }, select: { id: true } })) {
    const made = await copyTrip(userId, id, { id: tripId }, false)
    if (made.error) return made
  }
  if (tag.status === 'tagged') {
    await prisma.tripMember.updateMany({ where: { itineraryId: tripId, userId }, data: { status: 'added', joinedAt: new Date() } })
    await notify(tag.itinerary.userId, userId, tripId, 'trip_tag_added')
  }
  refresh(tripId)
  for (const path of [`/plan/${id}`, '/trips']) revalidatePath(path)
  return { success: true, tripId: id }
}

// A shared plan's fingerprint: changes whenever anyone changes the trip (its details, destinations, places and their
// days, order and notes, people, or deleted places), so open copies of it know to refresh. Cheap: one query, hashed.
export async function tripFingerprint(tripId: string): Promise<string | null> {
  const userId = await me()
  if (!userId) return null
  const trip = await prisma.itinerary.findFirst({
    where: { id: tripId, OR: [{ userId }, { members: { some: { userId, status: 'joined' } } }] },
    select: { title: true, startDate: true, endDate: true, datesFlexible: true, durationDays: true, postType: true, audience: true, budget: true, tags: true, notes: true, coverPhoto: true, visibility: true,
      members: { select: { userId: true, status: true } }, _count: { select: { deletedPlaces: true } },
      destinations: { orderBy: { order: 'asc' }, select: { id: true, name: true, days: true, order: true, items: { orderBy: { order: 'asc' }, select: { id: true, name: true, type: true, dayIndex: true, order: true, notes: true, tags: true, time: true, date: true, nights: true, placeId: true, photoUrls: true, rating: true } } } } },
  })
  return trip ? createHash('sha1').update(JSON.stringify(trip)).digest('hex') : null
}
