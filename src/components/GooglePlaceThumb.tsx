'use client'

import { useEffect, useRef, useState } from 'react'
import { sizedPhoto } from '@/lib/photoSizing'

// For a posted place with no saved photo: the same Google photo the planner shows, laid over the card's
// placeholder once it loads (the placeholder stays if Google has nothing). Fetched when scrolled into view.
// size: the photo's width (a card's thumbnail by default; the place page's big photo asks for more).
export default function GooglePlaceThumb({ itemId, size = 256 }: { itemId: string; size?: 256 | 640 | 1080 }) {
  const element = useRef<HTMLSpanElement>(null)
  const [url, setUrl] = useState<string | null>(null)
  // A photo of the place's town (Google had none of the place): labelled with the town so it isn't taken for the place.
  const [town, setTown] = useState('')
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    const controller = new AbortController()
    const observer = new IntersectionObserver(entries => {
      if (!entries.some(entry => entry.isIntersecting)) return
      observer.disconnect()
      fetch(`/api/place-photo?item=${encodeURIComponent(itemId)}`, { signal: controller.signal })
        .then(response => response.ok ? response.json() : null)
        .then(photo => { if (photo?.url) { setUrl(photo.url); setTown(typeof photo.town === 'string' ? photo.town : '') } })
        .catch(() => {})
    })
    if (element.current) observer.observe(element.current)
    return () => { observer.disconnect(); controller.abort() }
  }, [itemId])
  return <span ref={element} className="absolute inset-0 z-[1]" style={{ pointerEvents: 'none' }}>
    {url && !failed && <>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img data-place-photo src={sizedPhoto(url, size)} alt="" className="h-full w-full object-cover" onError={() => setFailed(true)} />
      {town && <span className="absolute bottom-1 left-1 max-w-[90%] truncate rounded-full bg-card/90 px-2 py-0.5 type-micro text-ink">{town}</span>}
    </>}
  </span>
}
