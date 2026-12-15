import type { Metadata } from 'next'
import Link from 'next/link'
import TripCover from '@/components/TripCover'
import { redirect } from 'next/navigation'
import { auth } from '@/auth'
import { prisma } from '@/lib/prisma'
import { fetchStockPhoto } from '@/lib/stockPhoto'
import { SwipeToDeleteTrip } from '@/components/SwipeToDelete'
import { canEdit } from '@/lib/tripAccess'
import UserAvatar from '@/components/UserAvatar'
import ImportingNotice from '@/components/ImportingNotice'
import { stillImporting } from '@/lib/importing'
import TripsTabs from '@/components/TripsTabs'

export const metadata: Metadata = { title: 'My Trips — Postcard' }

const tripSelect = {
  id: true, title: true, isPlan: true, publishedAt: true, createdAt: true, coverPhoto: true, coverFocus: true, startDate: true, endDate: true, datesFlexible: true, importingSince: true,
  // Group trips: who started it and who's invited or joined.
  userId: true, user: { select: { name: true, image: true } },
  members: { where: { userId: { not: null }, status: { in: ['invited', 'joined'] } }, orderBy: { createdAt: 'asc' as const }, select: { status: true, user: { select: { name: true, image: true } } } },
  photos: { orderBy: { isStock: 'asc' as const }, select: { url: true, isStock: true } },
  destinations: { orderBy: { order: 'asc' as const }, select: { name: true, country: true, items: { orderBy: { order: 'asc' as const }, select: { id: true, type: true, photoUrl: true, photoUrls: true, rating: true } } } },
}

// My Trips, in three tabs (components/TripsTabs): Upcoming (trips still ahead, or plans with no dates yet), Past (trips
// whose dates have gone by, and trips you've posted without dates) and Saved (/saved). Upcoming and Past go by month,
// the first trip (the next one, or the most recent) shown large. A trip that isn't posted yet has a Post button; a past
// one with ratings and photos is ready to post, and its button pulses.
export default async function MyTripsPage({ searchParams }: { searchParams: Promise<{ tab?: string }> }) {
  const past = (await searchParams).tab === 'past'
  const userId = (await auth())?.user?.id
  if (!userId) redirect('/login?callbackUrl=%2Ftrips')

  const [plans, postcards, invites, unreadChat] = await Promise.all([
    prisma.itinerary.findMany({ where: { visibility: 'draft', ...canEdit(userId) }, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], select: tripSelect }),
    prisma.itinerary.findMany({ where: { userId, visibility: { not: 'draft' } }, orderBy: [{ publishedAt: 'desc' }, { createdAt: 'desc' }], select: tripSelect }),
    // Group trips you've been invited to, and trips you've been tagged on (#212), that you haven't answered yet.
    prisma.tripMember.findMany({ where: { userId, status: { in: ['invited', 'tagged'] } }, orderBy: { createdAt: 'desc' }, select: { status: true, itinerary: { select: { id: true, title: true } }, invitedBy: { select: { name: true, image: true } } } }),
    // Group trips with chat messages you haven't read.
    prisma.notification.findMany({ where: { recipientId: userId, kind: 'trip_chat', readAt: null }, select: { itineraryId: true } }),
  ])
  const unread = new Set(unreadChat.map(row => row.itineraryId))
  type Trip = typeof plans[number]
  const placeCount = (trip: Trip) => trip.destinations.reduce((sum, destination) => sum + destination.items.length, 0)
  const savedCover = (trip: Trip) => trip.coverPhoto ?? trip.photos.find(photo => !photo.isStock)?.url
    ?? trip.destinations.flatMap(destination => destination.items).flatMap(item => item.photoUrls.length ? item.photoUrls : item.photoUrl ? [item.photoUrl] : [])[0]
    ?? trip.photos[0]?.url ?? null
  // Trips with no photos of their own get the first place's Google photo (client side, as in the planner),
  // then a destination stock photo.
  const stock = new Map(await Promise.all([...plans, ...postcards].map(async trip => {
    const destination = trip.destinations.find(d => d.name !== 'Destination to decide')
    if (savedCover(trip) || !destination) return [trip.id, null] as const
    return [trip.id, await fetchStockPhoto(`${trip.title} ${destination.name} ${destination.country ?? ''} travel`).catch(() => null)] as const
  })))
  const today = new Date().toISOString().slice(0, 10)
  const isPast = (trip: Trip) => trip.datesFlexible ? trip.publishedAt !== null : trip.endDate.toISOString().slice(0, 10) < today
  const items = (trip: Trip) => trip.destinations.flatMap(d => d.items)
  const readyToPost = (trip: Trip) => items(trip).some(item => item.rating) && (trip.photos.some(photo => !photo.isStock) || items(trip).some(item => item.photoUrl || item.photoUrls.length))
  // In trip date order, trips without dates last (newest added first): Upcoming soonest first, Past most recent first.
  const inOrder = <T extends Trip>(trips: T[]) => [...trips].sort((a, b) => Number(a.datesFlexible) - Number(b.datesFlexible)
    || (a.datesFlexible ? b.createdAt.getTime() - a.createdAt.getTime() : past ? b.startDate.getTime() - a.startDate.getTime() : a.startDate.getTime() - b.startDate.getTime()))
  // Private and posted together, then by month (trips without dates last).
  const trips = inOrder([...plans.map(trip => ({ ...trip, posted: false })), ...postcards.map(trip => ({ ...trip, posted: true }))].filter(trip => isPast(trip) === past))
  // Trips before 2025 go by year only (Jen, 12/14): years back, a heading per month is too many.
  const monthOf = (trip: Trip) => trip.datesFlexible ? 'No dates yet' : trip.startDate.getUTCFullYear() < 2025 ? String(trip.startDate.getUTCFullYear())
    : trip.startDate.toLocaleDateString('en-US', { month: 'long', year: 'numeric', timeZone: 'UTC' })
  // One heading per month (Map keeps the order trips first appear in).
  const byMonth = new Map<string, typeof trips>()
  for (const trip of trips) byMonth.set(monthOf(trip), [...(byMonth.get(monthOf(trip)) ?? []), trip])
  const months = [...byMonth].map(([month, trips]) => ({ month, trips }))
  const day = (date: Date, year: boolean) => date.toLocaleDateString('en-US', { month: 'short', day: 'numeric', ...(year ? { year: 'numeric' } : {}), timeZone: 'UTC' })
  const dates = (trip: Trip) => trip.datesFlexible ? null : `${day(trip.startDate, false)} – ${day(trip.endDate, true)}`
  const cover = (trip: Trip) => ({ saved: savedCover(trip), focus: trip.coverPhoto ? trip.coverFocus : null, itemId: trip.destinations.flatMap(d => d.items).find(item => item.type !== 'transport')?.id ?? null, stock: stock.get(trip.id) ?? null })

  return <div className="page-wrap">
    {/* An emailed trip still importing: reload until its places are in. */}
    {plans.some(trip => stillImporting(trip.importingSince)) && <ImportingNotice message={false} />}
    <TripsTabs current={past ? 'past' : 'upcoming'} />
    {invites.length > 0 && <section aria-label="Invitations" className="mb-7 space-y-2">
      {invites.map(invite => <Link key={invite.itinerary.id} href={`/join/${invite.itinerary.id}`} className="panel-hint flex items-center gap-3 p-3 text-sm text-ink">
        <UserAvatar name={invite.invitedBy.name} image={invite.invitedBy.image} size={32} />
        {invite.status === 'tagged'
          ? <span className="min-w-0 flex-1"><span className="font-semibold">{invite.invitedBy.name}</span> tagged you on <span className="font-semibold">“{invite.itinerary.title}”</span></span>
          : <span className="min-w-0 flex-1"><span className="font-semibold">{invite.invitedBy.name}</span> invited you to plan <span className="font-semibold">“{invite.itinerary.title}”</span> together</span>}
        <span className="shrink-0 text-xs font-semibold text-link">{invite.status === 'tagged' ? 'Add or skip →' : 'Join or decline →'}</span>
      </Link>)}
    </section>}
    {months.length ? months.map(({ month, trips }, group) => <section key={month} aria-label={month} className="mt-7 first-of-type:mt-0">
      <h2 className="mb-4 flex items-center gap-3 type-title text-brown">{month}<span aria-hidden="true" className="h-px flex-1 bg-line" /></h2>
      <div className="space-y-3">{trips.map((trip, index) => {
        const places = `${placeCount(trip)} ${placeCount(trip) === 1 ? 'place' : 'places'}`
        const detail = !trip.posted && stillImporting(trip.importingSince) ? 'Importing your trip…' : [dates(trip), places, trip.posted ? 'Posted' : null].filter(Boolean).join(' · ')
        // Plans go straight to /plan: the trip editor's redirect there fails during in-app navigation.
        return trip.posted
          ? <TripRow key={trip.id} id={trip.id} big={group === 0 && index === 0} href={`/itinerary/${trip.id}`} title={trip.title || 'Untitled trip'} photo={cover(trip)} detail={detail} cta="View postcard →" />
          : <TripRow key={trip.id} id={trip.id} big={group === 0 && index === 0} href={`/plan/${trip.id}`} postHref={trip.userId === userId ? `/plan/${trip.id}?post=1` : undefined} title={trip.title || 'Untitled trip'} photo={cover(trip)} detail={detail} cta="Keep planning →" ready={past && trip.userId === userId && readyToPost(trip)} own={trip.userId === userId} newMessages={unread.has(trip.id)}
            people={trip.members.length ? { joined: [trip.user, ...trip.members.filter(member => member.status === 'joined').map(member => member.user!)], invited: trip.members.filter(member => member.status === 'invited').length } : undefined} />
      })}</div>
    </section>)
    : <div className="panel-dashed p-6 text-center text-sm text-muted">{past ? 'No past trips yet. Tap + to add one you’ve taken.' : <>No upcoming trips yet. <Link href="/plan" className="text-link">Start one →</Link></>}</div>}
  </div>
}

// big: the first trip in the tab, with its cover across the card.
function TripRow({ id, href, postHref, title, photo, detail, cta, own = true, people, newMessages = false, ready = false, big = false }: { postHref?: string; ready?: boolean; big?: boolean; newMessages?: boolean; id: string; href: string; title: string; photo: { saved: string | null; itemId: string | null; stock: string | null; focus?: string | null }; detail: string; cta: string; own?: boolean
  // Group trips: everyone planning it (the creator first) and how many are invited.
  people?: { joined: { name: string; image: string | null }[]; invited: number } }) {
  // Smaller cards (Jen, #284): a photo with soft corners on the left as tall as the card, then the title, dates · places, who's
  // planning, and Keep planning → at the bottom, level with the Post button.
  const row = <Link href={href} draggable={false} className={`panel flex gap-3 p-3 shadow-card transition-colors hover:bg-chip ${big ? 'flex-col' : 'items-stretch'}`}>
    {big ? <span className="relative block aspect-[16/10] overflow-hidden rounded-xl bg-mist"><TripCover {...photo} width={1080} /></span>
      : <span className="relative block min-h-32 w-[34%] max-w-40 shrink-0 overflow-hidden rounded-xl bg-mist"><TripCover {...photo} width={640} /></span>}
    <span className={`flex min-w-0 flex-1 flex-col ${big ? 'px-1 pb-1' : ''}`}><span className={`block break-words font-[family-name:var(--font-playfair)] leading-tight text-ink ${big ? 'text-title' : 'text-lg'}`}>{title}</span><span className="mt-1.5 block text-sm text-muted">{detail}</span>{people && <span className="mt-1.5 flex items-center gap-1.5"><span className="flex -space-x-1.5">{people.joined.slice(0, 4).map((person, index) => <UserAvatar key={index} name={person.name} image={person.image} size={20} className="ring-2 ring-card" />)}</span><span className="text-xs text-muted">{people.joined.length} planning{people.invited ? ` · ${people.invited} invited` : ''}</span></span>}{newMessages && <span className="mt-1 flex items-center gap-1.5 text-xs font-semibold text-link"><span aria-hidden="true" className="size-2 rounded-full bg-danger" />New messages</span>}
      {/* Room on the right of the bottom line for the Post button, which sits over the card (a link can't hold another link). */}
      <span className={`mt-auto flex items-center whitespace-nowrap pt-2 text-sm text-link ${postHref ? 'min-h-9 pr-16' : ''}`}>{cta}</span></span>
  </Link>
  // Not posted yet: a Post button on the card (opens the post step). A past trip with ratings and photos is ready to
  // post, so its button pulses.
  const card = postHref ? <div className="relative">{row}<Link href={postHref} className={`btn btn-primary btn-sm absolute right-3 ${big ? 'bottom-4' : 'bottom-3'} ${ready ? 'motion-safe:animate-pulse' : ''}`}>Post</Link></div> : row
  // Only the creator can delete a trip; someone who joined leaves it from inside the plan.
  return own ? <SwipeToDeleteTrip id={id} title={title}>{card}</SwipeToDeleteTrip> : card
}
