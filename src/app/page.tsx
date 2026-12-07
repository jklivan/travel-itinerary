import AskForRating from '@/components/AskForRating'
import { prisma } from '@/lib/prisma'
import { notBlocked } from '@/lib/blocks'
import { auth } from '@/auth'
import { tripPhotoGallery } from '@/lib/eventPhotos'
import StoryFeed from '@/components/StoryFeed'
import ItineraryCard from '@/components/ItineraryCard'
import Link from 'next/link'
import { Suspense } from 'react'
import WelcomeScreen from '@/components/WelcomeScreen'
import TextPostcardTip from '@/components/TextPostcardTip'
import { textingAllowed } from '@/lib/sendblue'
import { after } from 'next/server'
import { Fragment } from 'react'
import FeedCollection from '@/components/FeedCollection'
import FeedSeen from '@/components/FeedSeen'
import { feedSignals, rankForYou } from '@/lib/feedRanking'
import { hotelsCollection, planningCollection, seasonCollection, type Collection } from '@/lib/feedCollections'
import { hiddenAccountsFor } from '@/lib/hiddenAccounts'

export default async function FeedPage({
  searchParams,
}: {
  searchParams: Promise<{ search?: string; feed?: string; posted?: string; tip?: string }>
}) {
  const { search, feed: requestedFeed, posted, tip } = await searchParams
  const searchQuery = search?.trim() || ''
  // For You (ranked for this person, lib/feedRanking) or Following (people they follow, newest first). Old links' ?feed=friends
  // opens Following, anything else For You.
  const feed = requestedFeed === 'following' || requestedFeed === 'friends' ? 'following' : 'for-you'
  return <Suspense key={searchQuery} fallback={<div role="status" className="max-w-5xl mx-auto px-4 py-6">{searchQuery ? `Searching for “${searchQuery}”…` : 'Loading trips…'}</div>}>
    <FeedResults searchQuery={searchQuery} feed={feed} posted={posted} previewTip={tip === 'text'} />
  </Suspense>
}

async function FeedResults({ searchQuery, feed, posted, previewTip = false }: { searchQuery: string; feed: string; posted?: string; previewTip?: boolean }) {
  const session = await auth()
  const userId = session?.user?.id ?? null
  // Signed out: the welcome screen instead of the feed.
  if (!userId) return <WelcomeScreen />

  const [itineraries, bucketIds] = await Promise.all([
    prisma.itinerary.findMany({
      where: {
        visibility: { not: 'draft' },
        // Not from anyone you've blocked (or who blocked you).
        AND: [{ user: notBlocked(userId) }],
        destinations: { some: { items: { some: {} } } },
        ...(searchQuery ? {
          destinations: {
            some: {
              items: { some: {} },
              OR: [
                { name: { contains: searchQuery, mode: 'insensitive' } },
                { country: { contains: searchQuery, mode: 'insensitive' } },
              ],
            },
          },
        } : {}),
      },
      orderBy: [
        { publishedAt: { sort: 'desc', nulls: 'last' } },
        { createdAt: 'desc' },
        { id: 'desc' },
      ],
      include: {
        user: { select: { name: true, id: true, image: true } },
        destinations: { orderBy: { order: 'asc' }, include: { items: true } },
        photos: { orderBy: { isStock: 'asc' } },
        likes: { where: { userId: userId ?? '' }, select: { id: true }, take: 1 }, _count: { select: { likes: true, bucketedBy: true, comments: true } },
      },
    }),
    userId
      ? prisma.bucketListItem.findMany({ where: { userId }, select: { itineraryId: true } })
      : Promise.resolve([]),
  ])

  // Texting Postcard is new: a one-time tip for anyone it's open to who hasn't linked a phone yet.
  const me = await prisma.user.findUnique({ where: { id: userId }, select: { email: true, phone: true } })
  const textTip = !!me && !me.phone && textingAllowed(me.email)
  // /?tip=text shows it to the admin anyway, to see how it looks.
  const previewTextTip = previewTip && !!me && me.email.toLowerCase() === (process.env.ADMIN_EMAIL ?? '').toLowerCase()

  // A search keeps newest first (and counts as interest in that place); otherwise For You's order or Following's.
  let ordered = itineraries
  const collections: Collection[] = []
  if (searchQuery) after(() => prisma.feedEvent.create({ data: { userId, kind: 'search', term: searchQuery.toLowerCase().slice(0, 120) } }).catch(() => {}))
  else {
    const signals = await feedSignals(userId)
    if (feed === 'following') ordered = itineraries.filter(trip => signals.followed.has(trip.userId) && trip.userId !== userId)
    else {
      ordered = rankForYou(itineraries, signals, userId)
      // Rows that break up the feed: because you're planning…, where to go this season, the most saved hotels.
      const rows = [planningCollection(itineraries, signals.planning, userId), seasonCollection(itineraries, userId), await hotelsCollection(userId).catch(() => null)]
      collections.push(...rows.filter((row): row is Collection => !!row))
    }
  }
  const justPosted = posted && userId ? itineraries.find(trip => trip.id === posted && trip.userId === userId) : undefined
  const feedTrips = justPosted ? [justPosted, ...ordered.filter(trip => trip.id !== justPosted.id)] : ordered
  // Where each row goes: after the 3rd, 7th and 12th trip.
  const rowAfter = new Map(collections.map((row, index) => [[2, 6, 11][index], row]))

  const bucketSet = new Set(bucketIds.map((b) => b.itineraryId))

  // Instagram-style lines under each card: who liked it (friends first) and one comment preview
  // (a friend's, else the most-replied, else the newest).
  const tripIds = feedTrips.map(trip => trip.id)
  const friendIds = userId ? (await prisma.follow.findMany({ where: { followerId: userId, status: 'accepted', followingId: { notIn: hiddenAccountsFor(userId) } }, select: { followingId: true } })).map(row => row.followingId) : []
  const [friendLikes, topComments] = tripIds.length ? await Promise.all([
    friendIds.length ? prisma.tripLike.findMany({ where: { itineraryId: { in: tripIds }, userId: { in: friendIds } }, orderBy: { createdAt: 'desc' }, select: { itineraryId: true, user: { select: { id: true, name: true } } } }) : Promise.resolve([]),
    prisma.comment.findMany({ where: { itineraryId: { in: tripIds }, parentId: null, user: notBlocked(userId) }, orderBy: { createdAt: 'desc' }, select: { itineraryId: true, content: true, userId: true, user: { select: { name: true } }, _count: { select: { replies: true } } } }),
  ]) : [[], []]
  const social = new Map(tripIds.map(id => {
    const liker = friendLikes.find(like => like.itineraryId === id)?.user ?? null
    const comments = topComments.filter(comment => comment.itineraryId === id)
    const pick = comments.find(comment => friendIds.includes(comment.userId))
      ?? [...comments].sort((a, b) => b._count.replies - a._count.replies)[0]
    return [id, { likedBy: liker, comment: pick ? { userId: pick.userId, name: pick.user.name, text: pick.content.split('\n')[0].slice(0, 200) } : null }]
  }))

  return (
    <div className="max-w-xl mx-auto px-4 py-3 sm:px-8 sm:py-5">
      {(textTip || previewTextTip) && <TextPostcardTip always={previewTextTip} />}
      <Suspense fallback={null}><StoryFeed userId={userId} following={false} /></Suspense>
      <h1 className="sr-only">{feed === 'following' ? 'Trips from people you follow' : 'Trips for you'}</h1>
      {!searchQuery && <nav aria-label="Feed" className="tabs mb-4">
        <Link href="/" aria-current={feed === 'for-you' ? 'page' : undefined} className="tab">For You</Link>
        <Link href="/?feed=following" aria-current={feed === 'following' ? 'page' : undefined} className="tab">Following</Link>
      </nav>}
      {searchQuery && <div className="mb-5">
        <h1 className="type-display">&quot;{searchQuery}&quot;</h1>
        <Link href="/" className="text-sm text-ink-soft hover:underline">Clear search</Link>
      </div>}

      {justPosted && feed === 'for-you' && <p role="status" className="mb-3 rounded-xl bg-mist px-4 py-3 text-sm text-ink">Your postcard is posted.</p>}
      {justPosted && <AskForRating />}
      {feed === 'following' && !searchQuery && feedTrips.length === 0 ? (
        <div className="panel-dashed px-5 py-10 text-center">
          <p className="font-[family-name:var(--font-playfair)] text-title text-ink">No trips from people you follow yet.</p>
          <p className="mt-2 text-sm text-muted">Follow friends and travelers to see their trips here.</p>
          <Link href="/friends" className="btn btn-primary btn-sm mt-4">Find people</Link>
        </div>
      ) : itineraries.length === 0 ? (
        <div className="panel text-center py-20">
          <p className="text-display-lg mb-4">🌍</p>
          <p className="text-base font-medium text-ink">
            {searchQuery ? 'No trips match your search.' : 'No itineraries yet.'}
          </p>
          <p className="text-sm mt-1 text-brown">
            {searchQuery ? 'Try another destination in Explore.' : 'Be the first to share a trip!'}
          </p>
        </div>
      ) : (
        <div className="flex flex-col gap-3 sm:gap-5" aria-label={feed === 'following' ? 'Following' : 'For You trips'}>
          <FeedSeen />
          {feedTrips.map((it, index) => (<Fragment key={it.id}>
            <div data-feed-trip={it.id}><ItineraryCard
              key={it.id}
              fullWidth
              lazyPhoto={index > 1}
              id={it.id}
              postType={it.postType}
              tags={it.tags}
              durationDays={it.durationDays}
              title={it.title}
              bestMonths={it.bestMonths}
              datesFlexible={it.datesFlexible}
              startDate={it.startDate}
              endDate={it.endDate}
              audience={it.audience}
              budget={it.budget}
              tripRating={it.tripRating}
              authorName={it.user.name}
              authorImage={it.user.image}
              authorId={it.user.id}
              destinations={it.destinations}
              coverFocus={it.coverFocus} coverPhoto={it.coverPhoto ?? it.photos[0]?.url ?? null}
              photos={tripPhotoGallery(it.photos, it.destinations.flatMap(destination => destination.items), it.coverPhoto)}
              currentUserId={userId}
              isOwn={it.user.id === userId}
              isBucketed={bucketSet.has(it.id)}
              likeCount={it._count.likes} isLiked={it.likes.length > 0}
              commentCount={it._count.comments}
              social={social.get(it.id)}
            /></div>
            {rowAfter.has(index) && <FeedCollection collection={rowAfter.get(index)!} />}
          </Fragment>))}
        </div>
      )}


    </div>
  )
}
