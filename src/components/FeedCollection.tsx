import Image from 'next/image'
import Link from 'next/link'
import GooglePlaceThumb from '@/components/GooglePlaceThumb'
import type { Collection } from '@/lib/feedCollections'

// A row that breaks up the For You feed (lib/feedCollections): a heading, then tall photo tiles you swipe sideways, each
// a destination, a hotel or a trip. A hotel with no photo of its own shows Google's.
export default function FeedCollection({ collection }: { collection: Collection }) {
  return <section aria-labelledby={`collection-${collection.key}`} className="-mx-4 py-1 sm:mx-0">
    <h2 id={`collection-${collection.key}`} className="type-title px-4 sm:px-0">{collection.title}</h2>
    <ul className="mt-3 flex snap-x gap-3 overflow-x-auto px-4 pb-2 sm:px-0">
      {collection.tiles.map(tile => <li key={tile.key} className="w-[40%] max-w-48 shrink-0 snap-start">
        <Link href={tile.href} className="block">
          <span className="photo-polaroid block"><span className="photo-polaroid-image relative block aspect-[4/5] bg-chip">
            {tile.photo ? <Image src={tile.photo} alt="" fill sizes="(min-width: 640px) 192px, 40vw" className="object-cover" />
              : tile.itemId ? <GooglePlaceThumb itemId={tile.itemId} size={640} /> : null}
          </span></span>
          <span className="mt-2 block truncate text-sm font-semibold text-ink">{tile.label}</span>
          {tile.sub && <span className="block truncate text-xs text-muted">{tile.sub}</span>}
        </Link>
      </li>)}
    </ul>
  </section>
}
