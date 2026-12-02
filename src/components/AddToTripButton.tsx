'use client'

import { useState } from 'react'
import Link from 'next/link'
import { Check, Plus } from 'lucide-react'
import SavePlaceToPlan from './SavePlaceToPlan'

// Explore's places: put one into one of your trips (or a new one) with the "Which trip?" sheet. round: the "+" on a
// place card; otherwise the place page's full-width "Add to trip". Signed out, it goes to sign in and comes back.
export default function AddToTripButton({ itemId, placeName, signedIn, back, round = false }: { itemId: string; placeName: string; signedIn: boolean; back: string; round?: boolean }) {
  const [open, setOpen] = useState(false)
  const [added, setAdded] = useState(false)
  const label = `Add ${placeName} to a trip`
  const icon = added ? <Check size={18} /> : <Plus size={18} />
  if (!signedIn) return round
    ? <Link href={`/login?callbackUrl=${encodeURIComponent(back)}`} aria-label={label} title="Add to trip" className="btn-icon relative z-10">{icon}</Link>
    : <Link href={`/login?callbackUrl=${encodeURIComponent(back)}`} className="btn btn-primary w-full">{icon}Add to trip</Link>
  return <>
    {round
      ? <button type="button" aria-label={label} title="Add to trip" aria-haspopup="dialog" onClick={() => setOpen(true)} className={`btn-icon relative z-10 ${added ? 'btn-icon-done' : ''}`}>{icon}</button>
      : <button type="button" aria-haspopup="dialog" onClick={() => setOpen(true)} className="btn btn-primary w-full">{icon}{added ? 'Added to a trip' : 'Add to trip'}</button>}
    <SavePlaceToPlan itemId={itemId} placeName={placeName} open={open} onClose={() => setOpen(false)} onSaved={() => setAdded(true)} />
  </>
}
