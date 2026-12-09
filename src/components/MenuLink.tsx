'use client'

import { useEffect, useState } from 'react'
import { ArrowUpRight, Leaf } from 'lucide-react'

// Menu, for a restaurant (Robyn, 12/9: vegetarians want the menu straight away): a search for its menu at once, then
// its own menu page when its website has one (api/menu), and "Vegetarian options" when Google says it has them.
export default function MenuLink({ name, town, placeId, className }: { name: string; town: string; placeId?: string | null; className: string }) {
  const search = `https://www.google.com/search?q=${encodeURIComponent(`${name} ${town} menu`)}`
  const [found, setFound] = useState<{ menu: string | null; vegetarian: boolean | null } | null>(null)
  useEffect(() => {
    if (!placeId) return
    let live = true
    fetch(`/api/menu?place=${encodeURIComponent(placeId)}`).then(response => response.ok ? response.json() : null).then(data => { if (live && data) setFound(data) }).catch(() => {})
    return () => { live = false }
  }, [placeId])
  return <>
    <a href={found?.menu ?? search} target="_blank" rel="noopener noreferrer" className={className}>Menu<ArrowUpRight size={16} /><span className="sr-only"> (opens in a new tab)</span></a>
    {found?.vegetarian && <span className="inline-flex items-center gap-1.5 text-sm text-ink"><Leaf size={16} className="text-link" />Vegetarian options</span>}
  </>
}
