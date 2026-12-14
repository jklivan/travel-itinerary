import Link from 'next/link'
import { Plus } from 'lucide-react'

// The top of My Trips and of Saved (one place, three tabs): the title, + to start a trip, and Upcoming · Past · Saved.
export default function TripsTabs({ current, upcoming, past }: { current: 'upcoming' | 'past' | 'saved'; upcoming?: number; past?: number }) {
  const count = (n?: number) => n === undefined ? '' : ` (${n})`
  return <>
    <header className="page-header flex items-center justify-between gap-3">
      <h1 className="page-title">My trips</h1>
      <Link href="/plan" aria-label="Start a trip" className="btn-icon shrink-0"><Plus size={22} /></Link>
    </header>
    <nav className="tabs mb-6" aria-label="Trips">
      <Link href="/trips" aria-current={current === 'upcoming' ? 'page' : undefined} className="tab">Upcoming{count(upcoming)}</Link>
      <Link href="/trips?tab=past" aria-current={current === 'past' ? 'page' : undefined} className="tab">Past{count(past)}</Link>
      <Link href="/saved" aria-current={current === 'saved' ? 'page' : undefined} className="tab">Saved</Link>
    </nav>
  </>
}
