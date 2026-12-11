import { ArrowUpRight } from 'lucide-react'
import { rentalLabel, rentalLinks, type RentalSearch } from '@/lib/rentalLinks'

// Under an AI planner reply about rentals: Airbnb and Vrbo searches for the place, dates and guests (lib/rentalLinks).
// They open in a new tab (in the app, the phone's browser or the Airbnb or Vrbo app).
export default function RentalLinks({ search }: { search: RentalSearch }) {
  const links = rentalLinks(search)
  return <div className="panel-inset max-w-[92%] space-y-2 p-3">
    <p className="text-xs text-muted">Rentals for {rentalLabel(search)}</p>
    <div className="flex flex-wrap gap-2">
      <a href={links.airbnb} target="_blank" rel="noopener noreferrer" className="btn btn-outline btn-sm">See Airbnbs<ArrowUpRight size={16} /></a>
      <a href={links.vrbo} target="_blank" rel="noopener noreferrer" className="btn btn-outline btn-sm">See Vrbo<ArrowUpRight size={16} /></a>
    </div>
  </div>
}
