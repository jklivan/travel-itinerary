import { Bus, CarFront, Plane, Ship, TrainFront } from 'lucide-react'
import { formatTime } from '@/lib/placeDates'
import type { TransportInfo, TransportKind } from '@/lib/transportCard'

// The compact card's parts for a flight, train or transfer without a photo (Jen's #285): a small icon tile in place of
// the photo, and for a flight or train, its route like a boarding pass (HND - - ✈ - - JFK, with its local times).
// Used by the trip page (app/itinerary) and the planner, which read the place with lib/transportCard.
const ICONS: Record<TransportKind, typeof Plane> = { plane: Plane, train: TrainFront, boat: Ship, bus: Bus, car: CarFront }

export function TransportTile({ kind }: { kind: TransportKind }) {
  const Icon = ICONS[kind]
  return <span aria-hidden="true" className="flex size-14 shrink-0 items-center justify-center self-start rounded-lg bg-mist text-link"><Icon size={22} strokeWidth={1.5} /></span>
}

export function TransportRoute({ info, time, endTime }: { info: TransportInfo; time?: string | null; endTime?: string | null }) {
  if (!info.from || !info.to) return null
  const Icon = ICONS[info.kind]
  const end = (place: string, at?: string | null, right = false) => <span className={`min-w-0 ${right ? 'text-right' : ''}`}>
    <span className={`block truncate font-[family-name:var(--font-playfair)] text-ink ${/^[A-Z]{3}$/.test(place) ? 'text-title' : 'text-base'}`}>{place}</span>
    {at && <span className="block text-xs font-semibold text-link">{formatTime(at)}</span>}
  </span>
  return <div className="mt-2 grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-2 rounded-lg bg-mist px-3 py-2">
    {end(info.from, time)}
    <span aria-label="to" className="flex items-center gap-1 text-link"><span aria-hidden="true" className="w-4 border-t border-dashed border-current" /><Icon size={16} /><span aria-hidden="true" className="w-4 border-t border-dashed border-current" /></span>
    {end(info.to, endTime, true)}
    {(time || endTime) && <span className="col-span-3 text-micro text-muted">Local times</span>}
  </div>
}
