import { isPrivateTransport } from '@/lib/privateTransport'
import { notFound } from 'next/navigation'
import Image from 'next/image'
import Link from 'next/link'
import { UserRound } from 'lucide-react'
import { auth } from '@/auth'
import { prisma } from '@/lib/prisma'
import { notBlocked } from '@/lib/blockFilter'
import ItineraryCard from '@/components/ItineraryCard'
import RatingStars from '@/components/RatingStars'
import UserAvatar from '@/components/UserAvatar'
import Stamp from '@/components/ui/Stamp'
import GooglePlaceThumb from '@/components/GooglePlaceThumb'
import AddToTripButton from '@/components/AddToTripButton'
import { STAMP_COLORS } from '@/lib/tripStamps'
import { getRecommendation } from '@/lib/placeRecommendation'
import { tripPhotoGallery } from '@/lib/eventPhotos'

const CATEGORY: Record<string, string> = { hotel: 'Accommodation', food_drink: 'Food & drink', activity: 'Activity', transport: 'Transportation' }

// One place, from every shared trip that includes it (same category, and the same Google place or the same name):
// its photo, how many travelers went and said Must go, their stars, what they wrote, Add to trip, and the trips.
// Reached from Explore's places and from "Community rating" in a place's details.
export default async function PlacePage({ params }: { params: Promise<{ itemId: string }> }) {
  // Imported places' ids can have a colon ("…:0"), which reaches the page still percent-encoded ("%3A").
  const itemId = decodeURIComponent((await params).itemId)
  const userId = (await auth())?.user?.id ?? null
  const item = await prisma.destItem.findUnique({ where: { id: itemId }, select: { name: true, type: true, tags: true, placeId: true, destination: { select: { name: true, country: true, itinerary: { select: { visibility: true, userId: true } } } } } })
  // A draft's places, and transport its owner keeps private, are only for the owner.
  if (!item || ((item.destination.itinerary.visibility === 'draft' || isPrivateTransport(item)) && item.destination.itinerary.userId !== userId)) notFound()

  // The same Google place in any category, or the same name in the same category (as on trip pages).
  const samePlace = { OR: [...(item.placeId ? [{ placeId: item.placeId }] : []), { type: item.type, name: { equals: item.name, mode: 'insensitive' as const } }] }
  const [trips, bucketIds, follows] = await Promise.all([
    prisma.itinerary.findMany({
      where: { visibility: { not: 'draft' }, user: notBlocked(userId), destinations: { some: { items: { some: samePlace } } } },
      orderBy: { createdAt: 'desc' },
      include: {
        user: { select: { name: true, id: true, image: true } },
        destinations: { orderBy: { order: 'asc' }, include: { items: true } },
        photos: { orderBy: { isStock: 'asc' } },
        likes: { where: { userId: userId ?? '' }, select: { id: true }, take: 1 }, _count: { select: { likes: true, bucketedBy: true } },
      },
    }),
    userId ? prisma.bucketListItem.findMany({ where: { userId }, select: { itineraryId: true } }) : Promise.resolve([]),
    userId ? prisma.follow.findMany({ where: { followerId: userId, status: 'accepted' }, select: { followingId: true } }) : Promise.resolve([]),
  ])
  const bucketSet = new Set(bucketIds.map(bucket => bucket.itineraryId))
  const friends = new Set(follows.map(follow => follow.followingId))
  const lowerName = item.name.toLowerCase()
  // This place in each trip (a trip may list it twice).
  const copies = (trip: typeof trips[number]) => trip.destinations.flatMap(destination => destination.items)
    .filter(other => (item.placeId && other.placeId === item.placeId) || (other.type === item.type && other.name.toLowerCase() === lowerName))
  // Each traveler once: their best rating, whether they said Must go, and what they wrote.
  const travelers = new Map<string, { id: string; name: string; image: string | null; rating: number; must: boolean; note: string; tripId: string }>()
  for (const trip of trips) for (const copy of copies(trip)) {
    const seen = travelers.get(trip.user.id)
    const note = copy.notes?.trim() ?? ''
    travelers.set(trip.user.id, { id: trip.user.id, name: trip.user.name, image: trip.user.image, tripId: seen?.tripId ?? trip.id,
      rating: Math.max(seen?.rating ?? 0, copy.rating ?? 0), must: !!seen?.must || getRecommendation(copy.tags) === 'must', note: seen?.note && seen.note.length >= note.length ? seen.note : note })
  }
  const people = [...travelers.values()]
  const ratings = people.map(person => person.rating).filter(Boolean)
  const average = ratings.length ? ratings.reduce((sum, rating) => sum + rating, 0) / ratings.length : null
  const mustGo = people.filter(person => person.must).length
  // What travelers said: friends first, then whoever rated it highest.
  const quotes = people.filter(person => person.note).sort((a, b) => Number(friends.has(b.id)) - Number(friends.has(a.id)) || b.rating - a.rating).slice(0, 12)
  const photo = trips.flatMap(copies).map(copy => copy.photoUrl ?? copy.photoUrls[0] ?? null).find(Boolean) ?? null
  const tripRating = (trip: typeof trips[number]) => Math.max(0, ...copies(trip).map(other => other.rating ?? 0)) || null

  return <div className="mx-auto max-w-xl px-5 py-6 text-ink sm:px-8">
    <h1 className="trip-title font-[family-name:var(--font-playfair)] text-display text-ink">{item.name}</h1>
    <p className="mt-2 text-xs font-semibold uppercase tracking-label text-brown">{CATEGORY[item.type] ?? 'Place'} · {[item.destination.name, item.destination.country].filter(Boolean).join(', ')}</p>
    {item.type !== 'transport' && <div className="photo-polaroid mt-5">
      <span className="photo-polaroid-image relative block aspect-[4/3]">
        {photo ? <Image src={photo} alt="" fill sizes="(max-width: 640px) 100vw, 576px" className="object-cover" /> : <GooglePlaceThumb itemId={itemId} size={1080} />}
      </span>
    </div>}
    <div className="mt-4 flex flex-wrap items-center gap-x-4 gap-y-2 text-sm">
      {mustGo > 0 && <Stamp small label={mustGo > 1 ? `${mustGo} say Must go!` : 'Must go!'} color={STAMP_COLORS[5]} />}
      <span className="flex items-center gap-1.5 font-semibold text-link"><UserRound size={16} />{people.length} {people.length === 1 ? 'traveler' : 'travelers'}</span>
      {average !== null && <span className="flex items-center gap-1.5 text-muted"><RatingStars value={average} label={`Rated ${average.toFixed(1)} out of 5 by Postcard travelers`} />{average.toFixed(1)}</span>}
    </div>
    {item.type !== 'transport' && item.destination.itinerary.visibility === 'public' && <div className="mt-4"><AddToTripButton itemId={itemId} placeName={item.name} signedIn={!!userId} back={`/place/${itemId}`} /></div>}

    {quotes.length > 0 && <section aria-labelledby="place-quotes" className="mt-8">
      <h2 id="place-quotes" className="border-b border-line pb-2 type-card uppercase tracking-wide">From Postcard travelers</h2>
      <ul className="divide-y divide-line-soft">{quotes.map(person => <li key={person.id} className="flex gap-3 py-4">
        <UserAvatar name={person.name} image={person.image} size={40} />
        <div className="min-w-0 flex-1">
          <p className="flex flex-wrap items-center gap-2 text-sm"><Link href={`/user/${person.id}`} className="font-semibold text-link">{person.id === userId ? 'You' : person.name}</Link>{person.rating > 0 && <RatingStars value={person.rating} label={`${person.name} rated it ${person.rating} out of 5`} />}{person.must && <span className="text-xs font-semibold uppercase tracking-caps text-muted">Must go</span>}</p>
          <p className="mt-1 whitespace-pre-line break-words font-[family-name:var(--font-playfair)] text-base text-ink">“{person.note}”</p>
          <Link href={`/itinerary/${person.tripId}`} className="mt-1 inline-block text-xs text-link">From their trip</Link>
        </div>
      </li>)}</ul>
    </section>}

    <section aria-labelledby="place-trips" className="mt-8">
      <h2 id="place-trips" className="border-b border-line pb-2 type-card uppercase tracking-wide">{trips.length === 1 ? 'Itinerary' : 'Itineraries'} with {item.name}</h2>
      <div className="mt-4 space-y-6">
        {trips.map(trip => {
          const rating = tripRating(trip)
          return <section key={trip.id} aria-label={`${trip.user.name}: ${trip.title}`}>
            <p className="mb-2 flex flex-wrap items-center gap-2 text-sm"><span className="font-semibold text-link">{trip.user.id === userId ? 'You' : trip.user.name}</span>{rating ? <RatingStars value={rating} label={`${trip.user.name} rated it ${rating} out of 5`} /> : <span className="text-muted">went, no rating</span>}</p>
            <ItineraryCard fullWidth id={trip.id} postType={trip.postType} tags={trip.tags} durationDays={trip.durationDays} title={trip.title} bestMonths={trip.bestMonths}
              datesFlexible={trip.datesFlexible} startDate={trip.startDate} endDate={trip.endDate} audience={trip.audience} budget={trip.budget} tripRating={trip.tripRating}
              authorName={trip.user.name} authorImage={trip.user.image} authorId={trip.user.id} destinations={trip.destinations} coverFocus={trip.coverFocus} coverPhoto={trip.coverPhoto ?? trip.photos[0]?.url ?? null}
              photos={tripPhotoGallery(trip.photos, trip.destinations.flatMap(destination => destination.items), trip.coverPhoto)} currentUserId={userId}
              isOwn={trip.user.id === userId} isBucketed={bucketSet.has(trip.id)} likeCount={trip._count.likes} isLiked={trip.likes.length > 0} />
          </section>
        })}
      </div>
    </section>
  </div>
}
