import Link from 'next/link'
import Image from 'next/image'
import { Camera, ChevronRight, Hotel, MapPin, UserRound, Utensils } from 'lucide-react'
import RatingStars from '@/components/RatingStars'
import Stamp from '@/components/ui/Stamp'
import GooglePlaceThumb from '@/components/GooglePlaceThumb'
import AddToTripButton from '@/components/AddToTripButton'
import ExploreSortSelect from '@/components/ExploreSortSelect'
import { STAMP_COLORS } from '@/lib/tripStamps'
import { sortPlaces, type ExplorePlace, type ExplorePlaceType, type ExploreSort } from '@/lib/explorePlaces'
import styles from '@/app/itinerary/[id]/places.module.css'

// Explore search's Places tab: All shows each kind under its own heading (its top places, See all), a kind shows all
// of its places with a sort. Cards are the trip page's polaroid place cards.
export const KINDS: Record<ExplorePlaceType, { label: string; chip: string; eyebrow: string; Icon: typeof Hotel }> = {
  hotel: { label: 'Hotels', chip: 'Hotels', eyebrow: 'Stay', Icon: Hotel },
  food_drink: { label: 'Restaurants', chip: 'Restaurants', eyebrow: 'Eat', Icon: Utensils },
  activity: { label: 'Activities', chip: 'Activities', eyebrow: 'Explore', Icon: Camera },
}
const TOP = 3
const MAX_LIST = 60

export default function ExplorePlaces({ places, searched, kind, sort, href, signedIn }: { places: ExplorePlace[]; searched: string[]; kind: ExplorePlaceType | null; sort: ExploreSort; href: (change: Record<string, string | null>) => string; signedIn: boolean }) {
  // Where each place is (#236): nothing on a search for one town (Paris: they're all there); the town on a search for a
  // country or state (Italy, USA, California); the town and country when the search names no place (Skiing, Adventure)
  // or its places span several countries.
  const terms = searched.map(term => term.trim().toLowerCase()).filter(Boolean)
  const inSearchedTown = (place: ExplorePlace) => terms.some(term => place.area.toLowerCase().includes(term))
  const showArea: AreaShown = terms.length && places.every(inSearchedTown) ? 'none'
    : terms.length && new Set(places.map(place => place.country).filter(Boolean)).size <= 1 ? 'town' : 'town-country'
  const card = (place: ExplorePlace) => <PlaceCard key={place.key} place={place} showArea={showArea} signedIn={signedIn} back={href({})} />
  return <>
    <div className="mb-5 flex flex-wrap gap-2">
      <Link href={href({ kind: null, sort: null })} aria-current={!kind ? 'true' : undefined} className="chip">All</Link>
      {(Object.keys(KINDS) as ExplorePlaceType[]).map(type => <Link key={type} href={href({ kind: type, sort: null })} aria-current={kind === type ? 'true' : undefined} className="chip">{KINDS[type].chip}</Link>)}
    </div>
    {kind ? <>
      <ExploreSortSelect value={sort} />
      {places.length ? <div className="space-y-3">{sortPlaces(places.filter(place => place.type === kind), sort).slice(0, MAX_LIST).map(card)}</div>
        : <p className="panel-dashed p-6 text-center text-sm text-muted">No {KINDS[kind].label.toLowerCase()} from Postcard travelers here yet.</p>}
    </> : <div className={styles.categoryStack}>
      {(Object.keys(KINDS) as ExplorePlaceType[]).map(type => {
        const ofType = sortPlaces(places.filter(place => place.type === type))
        if (!ofType.length) return null
        const { label, Icon } = KINDS[type]
        return <section key={type} aria-label={label}>
          <div className={`${styles.categoryHeading} ${styles[type]}`}>
            <h2 className="flex items-center gap-2 type-card uppercase tracking-wide"><span className={styles.categoryIcon}><Icon size={16} strokeWidth={1.5} /></span>{label}</h2>
            {ofType.length > TOP ? <Link href={href({ kind: type, sort: null })} className="flex min-h-9 items-center gap-1 text-sm text-link">See all {ofType.length}<ChevronRight size={16} /></Link> : <span className={styles.count}>{ofType.length} {ofType.length === 1 ? 'place' : 'places'}</span>}
          </div>
          <div className="space-y-3">{ofType.slice(0, TOP).map(card)}</div>
        </section>
      })}
    </div>}
  </>
}

type AreaShown = 'none' | 'town' | 'town-country'

function PlaceCard({ place, showArea, signedIn, back }: { place: ExplorePlace; showArea: AreaShown; signedIn: boolean; back: string }) {
  const where = showArea === 'none' ? '' : [place.area, showArea === 'town-country' ? place.country : ''].filter(Boolean).join(', ')
  const { eyebrow, Icon } = KINDS[place.type]
  return <article className={`${styles.card} ${styles[place.type]}`}>
    <div className={`${styles.thumbnail} photo-polaroid`}>
      <span className="photo-polaroid-image">
        {place.photo ? <Image src={place.photo} alt="" fill sizes="132px" className="object-cover" /> : <>
          <span className={styles.keepsake} aria-hidden="true"><span>{eyebrow}</span><Icon size={28} strokeWidth={1} /><span>{place.name.split(/\s+/).map(word => word[0]).slice(0, 3).join('')}</span></span>
          <GooglePlaceThumb itemId={place.itemId} />
        </>}
      </span>
    </div>
    <div className={styles.cardBody}>
      <div className="flex items-start gap-2">
        <div className="min-w-0 flex-1">
          <p className={styles.eyebrow}>{eyebrow}</p>
          {/* The name opens the place; the whole card is its tap area, under the + button. */}
          <h3 className={styles.placeName}><Link href={`/place/${place.itemId}`} className="after:absolute after:inset-0 after:content-['']">{place.name}</Link></h3>
          {where && <p className="mt-0.5 truncate text-xs text-muted"><MapPin size={12} className="mr-1 inline align-[-1px]" />{where}</p>}
        </div>
        <AddToTripButton round itemId={place.itemId} placeName={place.name} signedIn={signedIn} back={back} />
      </div>
      <p className="mt-1 flex items-center gap-1 text-xs font-semibold text-link"><UserRound size={14} />{place.travelers} {place.travelers === 1 ? 'traveler' : 'travelers'}</p>
      {place.rating !== null && <p className="mt-1"><RatingStars value={place.rating} label={`Rated ${place.rating.toFixed(1)} out of 5 by Postcard travelers`} /></p>}
      {place.mustGo > 0 && <p className="mt-1.5"><Stamp small label={place.mustGo > 1 ? `${place.mustGo} say Must go!` : 'Must go!'} color={STAMP_COLORS[5]} /></p>}
      {place.note && <p className={styles.note}>{place.note}</p>}
    </div>
  </article>
}
