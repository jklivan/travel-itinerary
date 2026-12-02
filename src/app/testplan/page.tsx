import { findPlannerTrip, plannerTripProps } from './plannerTrip'
import type { Metadata } from 'next'
import { auth } from '@/auth'
import { prisma } from '@/lib/prisma'
import { redirect } from 'next/navigation'
import TestPlanner, { type Turn } from './TestPlanner'
import type { Landing } from './PlanLanding'
import { SETUP_MESSAGE } from '@/lib/travelPreferences'
import { nameChat } from '@/lib/chatTitle'
import { canEdit } from '@/lib/tripAccess'
import { usualTravelers } from '@/lib/usualTravelers'
import { inboxAddress } from '@/lib/inbox'
import { fetchStockPhoto } from '@/lib/stockPhoto'

export const metadata: Metadata = { title: 'Plan with Postcard', robots: { index: false, follow: false } }
export const maxDuration = 300

// Unlinked test page: chat with Claude over your and your friends' trips, add picks to a new plan.
// A past chat's topic for the sidebar: the trip it built, else the first question asked (or, for the
// setup questions, the kinds of places picked).
function chatTopic(turns: Turn[], tripTitle: string | null | undefined) {
  if (tripTitle) return tripTitle
  const question = turns.find(turn => turn.role === 'user' && turn.text !== SETUP_MESSAGE)
  if (question && question.role === 'user') return question.text.length > 60 ? `${question.text.slice(0, 57)}…` : question.text
  const preferences = turns.find(turn => turn.role === 'preferences')
  const kinds = preferences && preferences.role === 'preferences' ? [...preferences.preferences.destinationTypes, ...(preferences.preferences.vibes ?? [])] : []
  return kinds.length ? `${kinds.slice(0, 3).join(' · ')} ideas` : 'Trip ideas'
}

export default async function TestPlanPage({ searchParams }: { searchParams: Promise<{ trip?: string; new?: string; chat?: string; ask?: string; from?: string }> }) {
  const { trip: tripParam, new: fresh, chat: chatParam, ask, from } = await searchParams
  const userId = (await auth())?.user?.id
  if (!userId) redirect(`/login?callbackUrl=${encodeURIComponent(tripParam ? `/testplan?trip=${tripParam}` : '/testplan')}`)
  // Plan with AI always opens a blank chat (on the trip, with ?trip=); ?chat= reopens a past conversation.
  const chat = fresh || !chatParam ? null : await prisma.planChat.findFirst({ where: { userId, id: chatParam }, select: { id: true, tripId: true, turns: true } })
  const tripId = chatParam ? chat?.tripId ?? undefined : tripParam
  // From a trip's planner, past chats are that trip's only.
  const pastChats = await prisma.planChat.findMany({ where: { userId, ...(from === 'planner' && tripId ? { tripId } : {}) }, orderBy: { updatedAt: 'desc' }, take: 30, select: { id: true, updatedAt: true, turns: true, trip: { select: { title: true } } } })
  const history = await Promise.all(pastChats.filter(past => (past.turns as unknown as Turn[]).some(turn => turn.role === 'user'))
    .map(async past => {
      // The AI's latest title and summary for the conversation. Chats from before the planner named
      // itself are named now (once, saved); if that fails they fall back to their topic.
      const turns = past.turns as unknown as Turn[]
      const latest = turns.findLast(turn => turn.role === 'assistant' && !!turn.title)
      const named = latest && latest.role === 'assistant' ? { title: latest.title!, summary: latest.summary ?? '' }
        : turns.some(turn => turn.role === 'assistant') ? await nameChat(past.id, turns, past.updatedAt) : null
      return { id: past.id, topic: named?.title || chatTopic(turns, past.trip?.title), summary: named?.summary || undefined, updatedAt: past.updatedAt.toISOString() }
    }))
  const [trip, usual] = await Promise.all([tripId ? findPlannerTrip(userId, tripId) : null, usualTravelers(userId)])
  // ?ask= (from "Ask AI about this place" in the planner): start a question about that place.
  const askPlace = ask ? trip?.destinations.flatMap(d => d.items.map(item => ({ item, d }))).find(({ item }) => item.id === ask) : undefined
  const initialDraft = askPlace ? `Tell me more about ${askPlace.item.name} (${[askPlace.d.name, askPlace.d.country].filter(Boolean).join(', ')}): ` : ''
  // A new chat that isn't about a trip opens on the Plan with Postcard start page (not one started from a chat).
  // The start page also lists the private plans you're working on, so Plan leads back to them.
  // "Start a new chat" (?new=1) stays in the chat, blank, instead of going back to the start page.
  // Photos next/image can show (our uploads, stock photos); Google place photos are left out here.
  const usable = (url: string | null | undefined): url is string => !!url && /^https:\/\/([a-z0-9-]+\.public\.blob\.vercel-storage\.com|images\.pexels\.com|images\.unsplash\.com)\//.test(url)
  const landing: Landing | null = !chat && !trip && !fresh ? await Promise.all([
    prisma.bucketListItem.count({ where: { userId, itinerary: { visibility: { not: 'draft' } } } }),
    prisma.itinerary.findMany({ where: { isPlan: true, visibility: 'draft', ...canEdit(userId) }, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], take: 20,
      select: { id: true, title: true, coverPhoto: true, photos: { select: { url: true, isStock: true }, take: 3 },
        destinations: { orderBy: { order: 'asc' }, select: { name: true, country: true, _count: { select: { items: true } }, items: { where: { photoUrl: { not: null } }, select: { photoUrl: true }, take: 3 } } } } }),
    prisma.user.findUnique({ where: { id: userId }, select: { inboxToken: true } }),
    // The three photos at the top: covers of trips posted by people you follow (newest first).
    prisma.itinerary.findMany({ where: { visibility: { not: 'draft' }, coverPhoto: { not: null }, user: { followers: { some: { followerId: userId, status: 'accepted' } } } },
      orderBy: { publishedAt: 'desc' }, take: 12, select: { coverPhoto: true } }),
  ]).then(async ([savedCount, plans, me, friendTrips]) => ({
    savedCount, inboxAddress: me?.inboxToken ? inboxAddress(me.inboxToken) : null,
    heroPhotos: [...new Set(friendTrips.map(row => row.coverPhoto).filter(usable))].slice(0, 3),
    // Each plan's own photo, else (as on My Trips) a stock photo of its destination.
    plans: await Promise.all(plans.map(async plan => {
      const own = [plan.coverPhoto, ...plan.photos.filter(row => !row.isStock).map(row => row.url), ...plan.destinations.flatMap(d => d.items.map(item => item.photoUrl)), ...plan.photos.map(row => row.url)].find(usable)
      const where = plan.destinations.find(d => d.name !== 'Destination to decide')
      const photo = own ?? (where ? await fetchStockPhoto(`${plan.title} ${where.name} ${where.country ?? ''} travel`).catch(() => null) : null)
      return { id: plan.id, title: plan.title || 'Untitled trip', places: plan.destinations.reduce((sum, d) => sum + d._count.items, 0), photo: usable(photo) ? photo : null }
    })),
  })) : null
  return <TestPlanner usualTravelers={usual} key={`${chat?.id ?? `new:${tripId ?? ''}`}:${ask ?? ''}`} landing={landing} initialDraft={initialDraft} fromPlanner={from === 'planner'} history={history} chat={chat && { id: chat.id, turns: chat.turns as unknown as Turn[] }} trip={trip && plannerTripProps(trip, userId)} />
}

