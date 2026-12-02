'use client'

import { useRouter, useSearchParams } from 'next/navigation'
import { ArrowUpDown } from 'lucide-react'
import type { ExploreSort } from '@/lib/explorePlaces'

// Explore search, one kind of place: how they're ordered (kept in the address, so Back and sharing keep it).
export default function ExploreSortSelect({ value }: { value: ExploreSort }) {
  const router = useRouter()
  const params = useSearchParams()
  return <label className="relative mb-4 block">
    <span className="sr-only">Sort places</span>
    <ArrowUpDown size={16} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-link" />
    <select value={value} onChange={event => { const next = new URLSearchParams(params.toString()); if (event.target.value === 'recommended') next.delete('sort'); else next.set('sort', event.target.value); router.push(`/explore?${next}`) }} className="field pl-9">
      <option value="recommended">Most recommended</option>
      <option value="travelers">Most travelers</option>
      <option value="rating">Highest rated</option>
    </select>
  </label>
}
