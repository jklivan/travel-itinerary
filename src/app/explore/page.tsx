
import ExploreLanding from '@/components/ExploreLanding'
import { notBlocked } from '@/lib/blocks'
import { prisma } from '@/lib/prisma'
import { Prisma } from '@/generated/prisma/client'
import type { ItineraryWhereInput } from '@/generated/prisma/models/Itinerary'
import { auth } from '@/auth'
import Link from 'next/link'
import ItineraryCard from '@/components/ItineraryCard'
import { tripPhotoGallery } from '@/lib/eventPhotos'
import ExploreSearchBar from '@/components/ExploreSearchBar'
import { parseSearchQuery, type ParsedQuery } from '@/lib/parseSearchQuery'
import { tagMeta, storedTags } from '@/lib/tags'
import { locationConditions } from '@/lib/locationMatch'
import { DAY_TRIP_TAG, isDayTrip } from '@/lib/dayTrips'
import { after } from 'next/server'
import { locateDestinations } from '@/lib/locateDestinations'
import { ChevronRight, MapPin } from 'lucide-react'
import UserAvatar from '@/components/UserAvatar'
import ExploreMap from '@/components/ExploreMap'
import ExploreTripFilters from '@/components/ExploreTripFilters'
import NearbyDayTrips from '@/components/NearbyDayTrips'
import { parseExploreFilters, exploreFilterWhere } from '@/lib/exploreFilters'
import { Suspense } from 'react'
import ExplorePlaces from '@/components/ExplorePlaces'
import { explorePlaces, EXPLORE_PLACE_TYPES, type ExploreSort } from '@/lib/explorePlaces'

// ── Trip type meta (kept for ?type= URLs) ─────────────────────────────────────
const TRIP_TYPE_META: Record<string, { label: string; emoji: string; desc: string }> = {
  family: { label: 'Family', emoji: '👨‍👩‍👧', desc: 'Great for all ages' },
  adult:  { label: 'Adults', emoji: '🍷',   desc: 'Curated for adults' },
  friends:{ label: 'Friends', emoji: '🥳',  desc: 'Trips with friends' },
  romantic:{ label: 'Romantic', emoji: '💋', desc: 'Romantic getaways' },
}

// ── Region classifier ──────────────────────────────────────────────────────────
const REGION_ORDER = ['United States', 'Europe', 'Asia', 'Latin America', 'Caribbean & Bahamas', 'Middle East & Africa', 'Pacific & Oceania']

const COUNTRY_ALIASES: Record<string, string> = {
  'us': 'United States', 'usa': 'United States', 'u.s.': 'United States', 'u.s.a.': 'United States',
  'america': 'United States', 'united states of america': 'United States',
  'uk': 'UK', 'great britain': 'UK', 'england': 'UK',
  'scotland': 'UK', 'wales': 'UK', 'united kingdom': 'UK',
  'uae': 'UAE', 'united arab emirates': 'UAE',
  'south korea': 'South Korea', 'republic of korea': 'South Korea',
  'north korea': 'North Korea',
  'russia': 'Russia', 'russian federation': 'Russia',
  'czechia': 'Czech Republic',
  'türkiye': 'Turkey',
}

function normalizeCountry(raw: string): string {
  return COUNTRY_ALIASES[raw.trim().toLowerCase()] ?? raw.trim()
}

function getRegionLabel(country: string): string {
  const c = country.toLowerCase()
  if (['united states', 'usa', ' us,', 'america'].some(x => c.includes(x)) || c === 'us') return 'United States'
  if (['france', 'italy', 'spain', 'portugal', 'germany', 'netherlands', 'belgium', 'austria', 'switzerland', 'czech', 'hungary', 'poland', 'croatia', 'greece', 'turkey', 'kingdom', 'england', 'scotland', 'ireland', 'wales', 'norway', 'sweden', 'denmark', 'finland', 'iceland', 'romania', 'bulgaria', 'serbia', 'montenegro', 'slovenia', 'slovakia', 'estonia', 'latvia', 'lithuania', 'malta', 'luxembourg', 'monaco', 'albania', 'macedonia', 'bosnia', 'moldova', 'ukraine', 'cyprus', 'andorra', 'san marino', 'liechtenstein', 'uk'].some(x => c === x || c.includes(x))) return 'Europe'
  if (['japan', 'china', 'thailand', 'vietnam', 'indonesia', 'bali', 'philippines', 'south korea', 'korea', 'india', 'sri lanka', 'nepal', 'bhutan', 'singapore', 'malaysia', 'myanmar', 'cambodia', 'laos', 'taiwan', 'hong kong', 'maldives', 'bangladesh', 'pakistan', 'mongolia'].some(x => c.includes(x))) return 'Asia'
  if (['bahamas', 'jamaica', 'cuba', 'dominican', 'puerto rico', 'barbados', 'trinidad', 'saint lucia', 'st. lucia', 'antigua', 'grenada', 'martinique', 'guadeloupe', 'haiti', 'bermuda', 'cayman', 'turks and caicos', 'virgin islands', 'aruba', 'curacao', 'sint maarten', 'saint martin', 'anguilla', 'saint kitts'].some(x => c.includes(x))) return 'Caribbean & Bahamas'
  if (['mexico', 'colombia', 'peru', 'brazil', 'argentina', 'chile', 'ecuador', 'bolivia', 'paraguay', 'uruguay', 'venezuela', 'panama', 'costa rica', 'guatemala', 'belize', 'honduras', 'nicaragua', 'el salvador'].some(x => c.includes(x))) return 'Latin America'
  if (['uae', 'united arab emirates', 'dubai', 'saudi', 'qatar', 'bahrain', 'kuwait', 'oman', 'jordan', 'israel', 'egypt', 'morocco', 'tunisia', 'south africa', 'kenya', 'tanzania', 'ghana', 'nigeria', 'ethiopia', 'senegal', 'rwanda', 'uganda', 'mozambique', 'madagascar', 'mauritius', 'seychelles', 'zimbabwe', 'botswana', 'namibia', 'zambia'].some(x => c.includes(x))) return 'Middle East & Africa'
  if (['australia', 'new zealand', 'fiji', 'hawaii', 'french polynesia', 'tahiti', 'papua', 'samoa', 'tonga', 'vanuatu', 'new caledonia', 'cook islands'].some(x => c.includes(x))) return 'Pacific & Oceania'
  return 'Other'
}

// ── Shared helpers ─────────────────────────────────────────────────────────────
async function fetchItineraries(where: ItineraryWhereInput, userId: string | null) {
  const tagFilter = where.tags
  const selectedTags = tagFilter && 'hasSome' in tagFilter && Array.isArray(tagFilter.hasSome) ? tagFilter.hasSome : tagFilter && 'has' in tagFilter && typeof tagFilter.has === 'string' ? [tagFilter.has] : []
  const includeDayTrips = selectedTags.includes(DAY_TRIP_TAG)
  const queryWhere = includeDayTrips ? { ...where, tags: undefined } : where
  const [rows, bucketIds] = await Promise.all([
    prisma.itinerary.findMany({
      where: { visibility: { not: 'draft' }, destinations: { some: { items: { some: {} } } }, ...queryWhere, AND: [{ user: notBlocked(userId) }] },
      orderBy: { createdAt: 'desc' },
      include: {
        user: { select: { name: true, id: true, image: true } },
        destinations: { orderBy: { order: 'asc' }, include: { items: true } },
        photos: { orderBy: { isStock: 'asc' } },
        likes: { where: { userId: userId ?? '' }, select: { id: true }, take: 1 }, _count: { select: { likes: true, bucketedBy: true } },
      },
    }),
    userId
      ? prisma.bucketListItem.findMany({ where: { userId }, select: { itineraryId: true } })
      : Promise.resolve([]),
  ])
  const itineraries = includeDayTrips ? rows.filter(trip => isDayTrip(trip) || selectedTags.some(tag => tag !== DAY_TRIP_TAG && trip.tags.includes(tag))) : rows
  return { itineraries, bucketSet: new Set(bucketIds.map((b) => b.itineraryId)) }
}

function ItineraryList({
  itineraries, bucketSet, userId, nearbyDayTrips = false, local = false,
}: {
  itineraries: Awaited<ReturnType<typeof fetchItineraries>>['itineraries']
  bucketSet: Set<string>
  userId: string | null
  nearbyDayTrips?: boolean
  // Local trips: every trip, shown once a place is chosen (near you or a typed town), within 50 miles.
  local?: boolean
}) {
  if (itineraries.length === 0) {
    return (
      <div className="panel text-center py-20">
        <p className="text-display-lg mb-4">🌍</p>
        <p className="text-base font-medium text-ink">No trips here yet.</p>
      </div>
    )
  }
  const cards = itineraries.map((it) => {
    const card = <ItineraryCard
                  fullWidth
          key={it.id}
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
        />
    return { id: it.id, locations: it.destinations.flatMap(destination => {
      if (destination.lat !== null && destination.lng !== null) return [{ lat: destination.lat, lng: destination.lng }]
      const locatedItems = destination.items.filter(item => item.lat !== null && item.lng !== null)
      if (!locatedItems.length) return []
      return [{ lat: locatedItems.reduce((sum, item) => sum + item.lat!, 0) / locatedItems.length, lng: locatedItems.reduce((sum, item) => sum + item.lng!, 0) / locatedItems.length }]
    }), card }
  })
  return nearbyDayTrips || local
    ? <NearbyDayTrips entries={cards} local={local} />
    : <div className="mx-auto flex w-full max-w-xl flex-col gap-3 sm:gap-5">{cards.map(entry => <div key={entry.id}>{entry.card}</div>)}</div>
}

function SearchFiltersDisplay({ parsed }: { parsed: ParsedQuery }) {
  const chips: string[] = []
  if (parsed.audience === 'family') chips.push('👨‍👩‍👧 Family')
  if (parsed.audience === 'adult') chips.push('🍷 Adults')
  if (parsed.audience === 'solo') chips.push('🎒 Solo')
  if (parsed.audience === 'friends') chips.push('🥳 Friends')
  if (parsed.audience === 'romantic') chips.push('💋 Romantic')
  if (parsed.maxBudget) chips.push('$'.repeat(parsed.maxBudget) + ' or less')
  for (const tag of parsed.tags) {
    const m = tagMeta(tag)
    if (m) chips.push(`${m.emoji} ${m.label}`)
  }
  // No chip for the place itself: it only repeated what's in the search box.
  if (chips.length === 0) return null
  return (
    <div className="flex flex-wrap gap-2 mb-4">
      {chips.map((c) => (
        <span key={c} className="text-xs px-2.5 py-1 rounded-full bg-sand text-ink-soft font-medium">{c}</span>
      ))}
    </div>
  )
}

// ── Shared SQL for destinations browser ────────────────────────────────────────
type DestRow = { display_name: string; canonical_country: string; trip_count: bigint; photo_url: string | null }
type DestCard = { displayName: string; tripCount: number; photoUrl: string | null }

const DEST_SQL = Prisma.sql`
  WITH display_data AS (
    SELECT
      CASE
        WHEN LOWER(TRIM(d.country)) = ANY(ARRAY['united states','us','usa','america','u.s.','u.s.a.','united states of america'])
             OR d.country ILIKE '%United States%'
             OR d.country ILIKE '%, USA'
             OR d.country ILIKE '%, US'
        THEN TRIM(d.name)
        ELSE INITCAP(LOWER(TRIM(d.country)))
      END AS display_name,
      CASE
        WHEN LOWER(TRIM(d.country)) = ANY(ARRAY['united states','us','usa','america','u.s.','u.s.a.','united states of america'])
             OR d.country ILIKE '%United States%'
             OR d.country ILIKE '%, USA'
             OR d.country ILIKE '%, US'
        THEN 'United States'
        ELSE INITCAP(LOWER(TRIM(d.country)))
      END AS canonical_country,
      d."itineraryId"
    FROM "Destination" d
    JOIN "Itinerary" i ON i.id = d."itineraryId"
    WHERE i.visibility != 'draft'
      AND d.country IS NOT NULL AND d.country != ''
      AND d.name   IS NOT NULL AND d.name   != ''
      AND EXISTS (SELECT 1 FROM "DestItem" di WHERE di."destinationId" = d.id)
  ),
  trip_counts AS (
    SELECT display_name, canonical_country, COUNT(DISTINCT "itineraryId") AS trip_count
    FROM display_data
    GROUP BY display_name, canonical_country
  ),
  photo_source AS (
    SELECT DISTINCT ON (dd.display_name) dd.display_name, p.url AS photo_url
    FROM display_data dd
    JOIN "Photo" p ON p."itineraryId" = dd."itineraryId"
    ORDER BY dd.display_name, p."isStock" ASC, p.id ASC
  )
  SELECT tc.display_name, tc.canonical_country, tc.trip_count, ps.photo_url
  FROM trip_counts tc
  LEFT JOIN photo_source ps ON ps.display_name = tc.display_name
  ORDER BY tc.canonical_country, tc.trip_count DESC
`

function buildRegionMap(rows: DestRow[]): Map<string, DestCard[]> {
  const map = new Map<string, DestCard[]>()
  for (const row of rows) {
    const canonical = row.canonical_country === 'United States'
      ? 'United States'
      : normalizeCountry(row.canonical_country)
    const region = getRegionLabel(canonical)
    if (!map.has(region)) map.set(region, [])
    const isUS = row.canonical_country === 'United States'
    const normalizedName = isUS ? row.display_name.trim() : normalizeCountry(row.display_name.trim())
    const existing = map.get(region)!.find(x => x.displayName.toLowerCase() === normalizedName.toLowerCase())
    if (existing) {
      existing.tripCount += Number(row.trip_count)
      existing.photoUrl ??= row.photo_url
    } else {
      map.get(region)!.push({ displayName: normalizedName, tripCount: Number(row.trip_count), photoUrl: row.photo_url })
    }
  }
  return map
}

const REGION_GRADIENT: Record<string, string> = {
  'United States':        'from-muted to-ink-soft',
  'Europe':               'from-gold-faint to-link',
  'Asia':                 'from-gold-faint to-brown',
  'Latin America':        'from-line-strong to-brown',
  'Caribbean & Bahamas':  'from-mist-edge to-link',
  'Middle East & Africa': 'from-line-strong to-brown',
  'Pacific & Oceania':    'from-gold-faint to-slate',
  'Other':                'from-gold-faint to-brown',
}

// ── Main page ──────────────────────────────────────────────────────────────────
// Search: people whose name has the words searched for (anyone with a posted trip, or someone you follow), people
// you follow first, then whoever has posted most. Not you, and not anyone blocked either way.
async function peopleNamed(q: string, userId: string | null) {
  const words = q.trim().split(/\s+/).filter(word => word.length >= 2).slice(0, 4)
  if (!words.length) return []
  const rows = await prisma.user.findMany({
    where: {
      AND: [...words.map(word => ({ name: { contains: word, mode: 'insensitive' as const } })), notBlocked(userId), ...(userId ? [{ id: { not: userId } }] : [])],
      OR: [{ itineraries: { some: { visibility: 'public' } } }, ...(userId ? [{ followers: { some: { followerId: userId } } }] : [])],
    },
    select: { id: true, name: true, image: true, _count: { select: { itineraries: { where: { visibility: 'public' } } } }, followers: { where: { followerId: userId ?? '' }, select: { id: true }, take: 1 } },
    take: 20,
  })
  return rows.map(row => ({ id: row.id, name: row.name, image: row.image, trips: row._count.itineraries, following: row.followers.length > 0 }))
    .sort((a, b) => Number(b.following) - Number(a.following) || b.trips - a.trips).slice(0, 6)
}

type ExploreParams = { country?: string; city?: string; type?: string; q?: string; view?: string; tag?: string; tags?: string; types?: string; region?: string; location?: string; tab?: string; kind?: string; sort?: string }

export default async function ExplorePage({
  searchParams,
}: {
  searchParams: Promise<ExploreParams>

}) {
  const params = await searchParams
  if (!Object.values(params).some(Boolean)) {
    return <ExploreLanding />
  }
  return <Suspense key={JSON.stringify(params)} fallback={<div role="status" className="max-w-5xl mx-auto px-4 py-6">{params.q ? `Searching for “${params.q}”…` : 'Loading destinations…'}</div>}>
    <ExploreResults params={params} />
  </Suspense>
}

async function ExploreResults({ params }: { params: ExploreParams }) {
  const { country, city, type, q, view, tag, tags: tagsParam, region, location: locationParam } = params
  const session = await auth()
  const userId = session?.user?.id ?? null

  // ── Natural language search ────────────────────────────────────────────────
  if (q) {
    const [parsed, people] = await Promise.all([parseSearchQuery(q), peopleNamed(q, userId)])
    // A place they searched tells the For You feed what they're interested in (lib/feedRanking).
    if (userId && parsed.locationTerms.length) after(() => prisma.feedEvent.create({ data: { userId, kind: 'search', term: parsed.locationTerms.join(', ').toLowerCase().slice(0, 120) } }).then(() => {}, () => {}))
    const where: ItineraryWhereInput = {}
    if (parsed.postType) where.postType = parsed.postType
    if (parsed.audience) where.audience = parsed.audience
    if (parsed.tags.length > 0) where.tags = { hasSome: storedTags(parsed.tags) }
    if (parsed.maxBudget) where.budget = { lte: parsed.maxBudget }
    if (parsed.locationTerms.length > 0) {
      where.destinations = {
        some: {
          OR: parsed.locationTerms.flatMap(locationConditions),
        },
      }
    }

    // Places: what travelers stayed at, ate at and did in the place searched (see lib/explorePlaces). A search that's
    // more than a place (Skiing Europe, Europe with kids) or no place at all takes them from the trips found below.
    const narrowed = !!(where.tags || where.audience || where.budget || where.postType)
    const placesPromise = parsed.locationTerms.length && !narrowed ? explorePlaces(parsed.locationTerms, userId) : null
    let { itineraries, bucketSet } = await fetchItineraries(where, userId)
    // A place search that finds nothing with the extra filters the AI read into it (vibes, who it's for, budget)
    // falls back to just the place, so "california" still finds every California trip.
    let fellBack = false
    if (!itineraries.length && where.destinations && narrowed) {
      ({ itineraries, bucketSet } = await fetchItineraries({ destinations: where.destinations }, userId))
      fellBack = true
    }

    // A narrowed search that found no trips fell back to just the place, so its Places do too.
    const places = placesPromise ? await placesPromise
      : fellBack ? await explorePlaces(parsed.locationTerms, userId)
      : await explorePlaces(parsed.locationTerms, userId, itineraries.map(itinerary => itinerary.id))
    const tab = places.length && params.tab !== 'itineraries' ? 'places' : 'itineraries'
    const kind = EXPLORE_PLACE_TYPES.find(type => type === params.kind) ?? null
    const sort: ExploreSort = params.sort === 'travelers' || params.sort === 'rating' ? params.sort : 'recommended'
    // This search's address with some settings changed (null removes one).
    const href = (change: Record<string, string | null>) => {
      const next = new URLSearchParams(Object.entries({ q, tab: params.tab, kind: params.kind, sort: params.sort }).filter((entry): entry is [string, string] => !!entry[1]))
      for (const [key, value] of Object.entries(change)) { if (value) next.set(key, value); else next.delete(key) }
      return `/explore?${next}`
    }
    return (
      <div className="max-w-xl mx-auto px-5 py-6 sm:px-8">
        <ExploreSearchBar />
        {/* People whose name matches (friends first): tap to open their profile. */}
        {people.length > 0 && <section aria-labelledby="people-results" className="mb-5">
          <h2 id="people-results" className="type-label mb-2 text-ink">People</h2>
          <ul className="panel divide-y divide-line-soft">{people.map(person => <li key={person.id}>
            <Link href={`/user/${person.id}`} className="flex min-h-14 items-center gap-3 px-4 py-2.5 hover:bg-paper">
              <UserAvatar name={person.name} image={person.image} size={36} />
              <span className="min-w-0 flex-1"><span className="block truncate text-sm font-semibold text-ink">{person.name}</span>
                <span className="block text-xs text-muted">{[person.following && 'Following', `${person.trips} ${person.trips === 1 ? 'trip' : 'trips'} posted`].filter(Boolean).join(' · ')}</span></span>
              <ChevronRight size={16} className="shrink-0 text-muted" />
            </Link>
          </li>)}</ul>
        </section>}
        {/* Places (hotels, restaurants, activities travelers went to) and Itineraries (trips), for every search that finds
            any: the place searched, or the trips a style or person search found. The tab, kind and sort live in the address. */}
        {places.length > 0 && <nav aria-label="Search results" className="tabs mb-4">
          <Link href={href({ tab: null, kind: null, sort: null })} aria-current={tab === 'places' ? 'page' : undefined} className="tab">Places</Link>
          <Link href={href({ tab: 'itineraries', kind: null, sort: null })} aria-current={tab === 'itineraries' ? 'page' : undefined} className="tab">Itineraries</Link>
        </nav>}
        {tab === 'places' ? <ExplorePlaces places={places} searched={parsed.locationTerms} kind={kind} sort={sort} href={href} signedIn={!!userId} /> : <>
          <SearchFiltersDisplay parsed={parsed} />
          <p className="text-sm text-brown mb-4">
            {itineraries.length} result{itineraries.length !== 1 ? 's' : ''} for &ldquo;{q}&rdquo;
          </p>
          <ItineraryList itineraries={itineraries} bucketSet={bucketSet} userId={userId} />
        </>}
      </div>
    )
  }

  // ── Local trips: any trip within 50 miles of you or a town ─────────────────
  if (view === 'local') {
    const { itineraries, bucketSet } = await fetchItineraries({}, userId)
    // Trips with no map position anywhere can't be placed: give their towns one in the background, so they show
    // up next time (the same lookup a trip's own page does).
    const unplaced = itineraries.filter(trip => trip.destinations.every(destination => destination.lat == null && destination.items.every(item => item.lat == null))).map(trip => trip.id)
    if (unplaced.length) after(() => Promise.all(unplaced.slice(0, 25).map(id => locateDestinations(id).catch(() => {}))).then(() => undefined))
    return (
      <div className="max-w-xl mx-auto px-5 py-6 sm:px-8">
        <div className="mb-5">
          <h1 className="type-display">Local trips</h1>
          <p className="text-sm text-brown">Trips of any length, within 50 miles</p>
        </div>
        <ItineraryList itineraries={itineraries} bucketSet={bucketSet} userId={userId} local />
      </div>
    )
  }

  // ── Tag-filtered results ───────────────────────────────────────────────────
  if (tag) {
    const meta = tagMeta(tag)
    const { itineraries, bucketSet } = await fetchItineraries({ tags: { has: tag } }, userId)
    return (
      <div className="max-w-xl mx-auto px-5 py-6 sm:px-8">
        <div className="mb-5">
          <h1 className="type-display">
            {meta?.label ?? tag}
          </h1>
          <p className="text-sm text-brown">{itineraries.length} trip{itineraries.length !== 1 ? 's' : ''}</p>
        </div>
        <ItineraryList itineraries={itineraries} bucketSet={bucketSet} userId={userId} nearbyDayTrips={tag === DAY_TRIP_TAG} />
      </div>
    )
  }

  // ── City view ──────────────────────────────────────────────────────────────
  if (country && city) {
    const cityAliases = Object.entries(COUNTRY_ALIASES)
      .filter(([, canonical]) => canonical === country)
      .map(([alias]) => alias)
    const cityCountryFilter = [country, ...cityAliases]
    const cityCountryWhere = country === 'United States'
      ? { OR: [
          { country: { in: cityCountryFilter, mode: 'insensitive' as const } },
          { country: { contains: 'United States', mode: 'insensitive' as const } },
          { country: { endsWith: ', USA', mode: 'insensitive' as const } },
          { country: { endsWith: ', US', mode: 'insensitive' as const } },
        ] }
      : { country: { in: cityCountryFilter, mode: 'insensitive' as const } }
    const { itineraries, bucketSet } = await fetchItineraries(
      { destinations: { some: { name: city, ...cityCountryWhere } } },
      userId
    )
    return (
      <div className="max-w-xl mx-auto px-5 py-6 sm:px-8">
        <div className="mb-5">
          <h2 className="type-title flex items-center gap-2">
            <MapPin size={18} className="text-ink-soft" />
            {city}, {country}
          </h2>
          <p className="text-sm text-brown">{itineraries.length} trip{itineraries.length !== 1 ? 's' : ''}</p>
        </div>
        <ItineraryList itineraries={itineraries} bucketSet={bucketSet} userId={userId} />
      </div>
    )
  }

  // ── Country view ───────────────────────────────────────────────────────────
  if (country) {
    const isUS = country === 'United States'
    const countryAliases = Object.entries(COUNTRY_ALIASES)
      .filter(([, canonical]) => canonical === country)
      .map(([alias]) => alias)
    const countryFilter = [country, ...countryAliases]

    type CityRow = { name: string; count: bigint; photo_url: string | null }
    const destinations = await prisma.$queryRaw<CityRow[]>(
      isUS
        ? Prisma.sql`
            WITH counts AS (
              SELECT d.name, COUNT(DISTINCT d."itineraryId") AS count
              FROM "Destination" d
              JOIN "Itinerary" i ON i.id = d."itineraryId"
              WHERE i.visibility != 'draft'
                AND d.name IS NOT NULL AND d.name != ''
                AND EXISTS (SELECT 1 FROM "DestItem" di WHERE di."destinationId" = d.id)
                AND (
                  LOWER(d.country) = ANY(ARRAY['united states','us','usa','america','u.s.','u.s.a.','united states of america'])
                  OR d.country ILIKE '%United States%'
                  OR d.country ILIKE '%, USA'
                  OR d.country ILIKE '%, US'
                )
              GROUP BY d.name
            ),
            photos AS (
              SELECT DISTINCT ON (d.name) d.name, p.url AS photo_url
              FROM "Destination" d
              JOIN "Itinerary" i ON i.id = d."itineraryId"
              JOIN "Photo" p ON p."itineraryId" = i.id
              WHERE i.visibility != 'draft'
                AND (
                  LOWER(d.country) = ANY(ARRAY['united states','us','usa','america','u.s.','u.s.a.','united states of america'])
                  OR d.country ILIKE '%United States%'
                  OR d.country ILIKE '%, USA'
                  OR d.country ILIKE '%, US'
                )
              ORDER BY d.name, p."isStock" ASC, p.id ASC
            )
            SELECT c.name, c.count, ph.photo_url
            FROM counts c
            LEFT JOIN photos ph ON ph.name = c.name
            ORDER BY c.count DESC
          `
        : Prisma.sql`
            WITH counts AS (
              SELECT d.name, COUNT(DISTINCT d."itineraryId") AS count
              FROM "Destination" d
              JOIN "Itinerary" i ON i.id = d."itineraryId"
              WHERE i.visibility != 'draft'
                AND d.name IS NOT NULL AND d.name != ''
                AND EXISTS (SELECT 1 FROM "DestItem" di WHERE di."destinationId" = d.id)
                AND LOWER(d.country) = ANY(${countryFilter.map(s => s.toLowerCase())})
              GROUP BY d.name
            ),
            photos AS (
              SELECT DISTINCT ON (d.name) d.name, p.url AS photo_url
              FROM "Destination" d
              JOIN "Itinerary" i ON i.id = d."itineraryId"
              JOIN "Photo" p ON p."itineraryId" = i.id
              WHERE i.visibility != 'draft'
                AND LOWER(d.country) = ANY(${countryFilter.map(s => s.toLowerCase())})
              ORDER BY d.name, p."isStock" ASC, p.id ASC
            )
            SELECT c.name, c.count, ph.photo_url
            FROM counts c
            LEFT JOIN photos ph ON ph.name = c.name
            ORDER BY c.count DESC
          `
    )
    const cities = destinations.map(d => ({ name: d.name, count: Number(d.count), photoUrl: d.photo_url }))
    const gradient = REGION_GRADIENT[getRegionLabel(country)] ?? 'from-gold-faint to-brown'
    const cityHref = (name: string) =>
      `/explore?country=${encodeURIComponent(country)}&city=${encodeURIComponent(name)}`

    return (
      <div className="max-w-xl mx-auto px-5 py-6 sm:px-8 pb-10">
        <div className="mb-5">
          <h2 className="type-title">{country}</h2>
          <p className="text-sm text-brown">{cities.length} destination{cities.length !== 1 ? 's' : ''}</p>
        </div>
        {cities.length === 0 ? (
          <p className="text-sm text-brown italic">No destinations yet.</p>
        ) : (
          <div className="space-y-3">
            {/* Hero — most popular city */}
            <Link href={cityHref(cities[0].name)} className="relative block h-48 rounded-2xl overflow-hidden">
              {cities[0].photoUrl ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={cities[0].photoUrl} alt={cities[0].name} className="w-full h-full object-cover" />
              ) : (
                <div className={`w-full h-full bg-gradient-to-br ${gradient}`} />
              )}
              <div className="absolute inset-0 bg-gradient-to-t from-black/70 via-black/20 to-transparent" />
              <div className="absolute bottom-0 left-0 right-0 p-4">
                <p className="font-[family-name:var(--font-playfair)] text-white text-title leading-tight">{cities[0].name}</p>
                <p className="text-white/70 text-sm mt-0.5">{cities[0].count} trip{cities[0].count !== 1 ? 's' : ''}</p>
              </div>
            </Link>

            {/* Rest — 2-column photo grid */}
            {cities.length > 1 && (
              <div className="grid grid-cols-2 gap-3">
                {cities.slice(1).map(c => (
                  <Link key={c.name} href={cityHref(c.name)} className="relative h-32 rounded-2xl overflow-hidden block">
                    {c.photoUrl ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img src={c.photoUrl} alt={c.name} className="w-full h-full object-cover" />
                    ) : (
                      <div className={`w-full h-full bg-gradient-to-br ${gradient}`} />
                    )}
                    <div className="absolute inset-0 bg-gradient-to-t from-black/65 via-black/15 to-transparent" />
                    <div className="absolute bottom-0 left-0 right-0 p-2.5">
                      <p className="font-[family-name:var(--font-playfair)] text-white text-base leading-tight">{c.name}</p>
                      <p className="text-white/70 text-xs mt-0.5">{c.count} trip{c.count !== 1 ? 's' : ''}</p>
                    </div>
                  </Link>
                ))}
              </div>
            )}
          </div>
        )}
      </div>
    )
  }

  // ── Trip type view (legacy ?type= URLs) ────────────────────────────────────
  if (type && TRIP_TYPE_META[type]) {
    const where =
      type === 'family' ? { audience: 'family' } :
      type === 'adult'  ? { audience: 'adult' }  :
      type === 'friends' ? { audience: 'friends' } :
      type === 'romantic' ? { audience: 'romantic' } : {}
    const { itineraries, bucketSet } = await fetchItineraries(where, userId)
    const meta = TRIP_TYPE_META[type]
    return (
      <div className="max-w-xl mx-auto px-5 py-6 sm:px-8">
        <div className="mb-5">
          <h2 className="type-title">{meta.emoji} {meta.label}</h2>
          <p className="text-sm text-brown">{itineraries.length} trip{itineraries.length !== 1 ? 's' : ''}</p>
        </div>
        <ItineraryList itineraries={itineraries} bucketSet={bucketSet} userId={userId} />
      </div>
    )
  }

  // ── view=tags ──────────────────────────────────────────────────────────────
  if (view === 'tags') {
    const filters = parseExploreFilters(params.types, tagsParam, locationParam)
    const { itineraries, bucketSet } = await fetchItineraries(exploreFilterWhere(filters), userId)

    return (
      <div className="max-w-xl mx-auto px-4 py-6 sm:px-8">
        <h1 className="type-display mb-5">SEARCH BY TRIP TYPE</h1>
        <ExploreTripFilters key={`${filters.types.join(',')}|${filters.tags.join(',')}|${filters.location}`} types={filters.types} tags={filters.tags} location={filters.location} />
        <div className="mt-7">
          <p role="status" className="text-sm text-brown mb-4">{itineraries.length} trip{itineraries.length !== 1 ? 's' : ''}</p>
          <ItineraryList itineraries={itineraries} bucketSet={bucketSet} userId={userId} />
        </div>
      </div>
    )
  }

  // ── view=hotspots ──────────────────────────────────────────────────────────
  if (view === 'hotspots') {
    return (
      <div className="max-w-xl mx-auto px-5 py-6 sm:px-8">
        <div className="text-center py-24">
          <p className="text-display-lg mb-4">🔥</p>
          <h2 className="type-title mb-2">Hot Spots</h2>
          <p className="text-sm text-brown">Coming soon</p>
        </div>
      </div>
    )
  }

  // ── view=recs ──────────────────────────────────────────────────────────────
  if (view === 'recs') {
    return (
      <div className="max-w-xl mx-auto px-5 py-6 sm:px-8">
        <div className="text-center py-24">
          <p className="text-display-lg mb-4">👥</p>
          <h2 className="type-title mb-2">Friends&apos; Trips</h2>
          <Link href="/friends" className="text-sm text-ink-soft hover:underline">See your friends</Link>
        </div>
      </div>
    )
  }

  // ── view=map ───────────────────────────────────────────────────────────────
  if (view === 'map') {
    const mapDests = await prisma.destination.findMany({
      where: {
        lat: { not: null },
        lng: { not: null },
        itinerary: { visibility: { not: 'draft' } },
        items: { some: {} },
      },
      select: {
        lat: true, lng: true, name: true, country: true,
        itinerary: { select: { id: true, title: true } },
      },
    })
    const pins = mapDests.map((d) => ({
      lat: d.lat!,
      lng: d.lng!,
      destName: d.name,
      country: d.country,
      itineraryId: d.itinerary.id,
      itineraryTitle: d.itinerary.title,
    }))

    return (
      <div className="flex flex-col" style={{ height: 'calc(100dvh - 3.5rem)' }}>
        <div className="px-4 py-3 flex items-center justify-between border-b border-sand bg-cream shrink-0">
          <span className="text-sm text-brown">{pins.length} place{pins.length !== 1 ? 's' : ''} mapped</span>
        </div>
        <div className="flex-1 min-h-0">
          <ExploreMap pins={pins} />
        </div>
      </div>
    )
  }

  // ── Region view ────────────────────────────────────────────────────────────────
  if (region) {
    const rows = await prisma.$queryRaw<DestRow[]>(DEST_SQL)
    const regionMap = buildRegionMap(rows)
    const cards = regionMap.get(region) ?? []

    return (
      <div className="max-w-xl mx-auto px-5 py-6 sm:px-8 pb-10">
        <h1 className="type-display mb-5">{region}</h1>
        {cards.length === 0 ? (
          <p className="text-sm text-brown italic">No destinations yet.</p>
        ) : (
          <div className="grid grid-cols-2 gap-3">
            {cards.map(c => {
              const href = region === 'United States'
                ? `/explore?country=United+States&city=${encodeURIComponent(c.displayName)}`
                : `/explore?country=${encodeURIComponent(c.displayName)}`
              return (
                <Link key={c.displayName} href={href} className="relative h-32 rounded-2xl overflow-hidden block">
                  {c.photoUrl ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={c.photoUrl} alt={c.displayName} className="w-full h-full object-cover" />
                  ) : (
                    <div className={`w-full h-full bg-gradient-to-br ${REGION_GRADIENT[region] ?? 'from-gold-faint to-brown'}`} />
                  )}
                  <div className="absolute inset-0 bg-gradient-to-t from-black/65 via-black/15 to-transparent" />
                  <div className="absolute bottom-0 left-0 right-0 p-2.5">
                    <p className="font-[family-name:var(--font-playfair)] text-white text-base leading-tight">{c.displayName}</p>
                    <p className="text-white/70 text-xs mt-0.5">{c.tripCount} trip{c.tripCount !== 1 ? 's' : ''}</p>
                  </div>
                </Link>
              )
            })}
          </div>
        )}
      </div>
    )
  }

  // ── Top-level explore: destinations browser ───────────────────────────────────
  const destRows = await prisma.$queryRaw<DestRow[]>(DEST_SQL)
  const destRegionMap = buildRegionMap(destRows)
  const destRegions = REGION_ORDER
    .map(label => ({ label, cards: destRegionMap.get(label) ?? [] }))
    .filter(r => r.cards.length > 0)
  const otherCards = destRegionMap.get('Other') ?? []
  if (otherCards.length > 0) destRegions.push({ label: 'Other', cards: otherCards })

  return (
    <div className="max-w-xl mx-auto px-5 py-6 sm:px-8 pb-10">
      <div className="mb-5">
        <h1 className="type-display">Destinations</h1>
      </div>

      <ExploreSearchBar />

      {destRegions.length === 0 ? (
        <div className="text-center py-20 text-brown mt-6">
          <p className="text-display-lg mb-3">🌍</p>
          <p className="text-sm">No destinations yet. <Link href="/plan" className="text-ink-soft hover:underline">Plan a trip!</Link></p>
        </div>
      ) : (
        <div className="space-y-8 mt-6">
          {destRegions.map(region => (
            <div key={region.label}>
              <div className="flex items-center justify-between mb-3">
                <Link href={`/explore?region=${encodeURIComponent(region.label)}`} className="font-[family-name:var(--font-playfair)] text-title text-ink hover:text-ink-soft transition-colors">
                  {region.label}
                </Link>
                <Link href={`/explore?region=${encodeURIComponent(region.label)}`} className="text-sm text-ink-soft hover:underline">
                  View all
                </Link>
              </div>
              <div className="flex gap-3 overflow-x-auto pb-1 -mx-4 px-4 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
                {region.cards.map(c => {
                  const href = region.label === 'United States'
                    ? `/explore?country=United+States&city=${encodeURIComponent(c.displayName)}`
                    : `/explore?country=${encodeURIComponent(c.displayName)}`
                  return (
                    <Link
                      key={c.displayName}
                      href={href}
                      className="relative flex-shrink-0 w-44 h-28 rounded-2xl overflow-hidden block"
                    >
                      {c.photoUrl ? (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img src={c.photoUrl} alt={c.displayName} className="w-full h-full object-cover" />
                      ) : (
                        <div className={`w-full h-full bg-gradient-to-br ${REGION_GRADIENT[region.label] ?? 'from-gold-faint to-brown'}`} />
                      )}
                      <div className="absolute inset-0 bg-gradient-to-t from-black/65 via-black/15 to-transparent" />
                      <div className="absolute bottom-0 left-0 right-0 p-2.5">
                        <p className="font-[family-name:var(--font-playfair)] text-white text-base leading-tight">{c.displayName}</p>
                        <p className="text-white/70 text-xs mt-0.5">{c.tripCount} trip{c.tripCount !== 1 ? 's' : ''}</p>
                      </div>
                    </Link>
                  )
                })}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  )
}
