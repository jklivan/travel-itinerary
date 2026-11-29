'use client'

import { useRef, useState, useEffect, useCallback } from 'react'
import Image from 'next/image'
import Link from 'next/link'
import { ChevronLeft, ChevronRight } from 'lucide-react'
import { coverStyle } from '@/lib/coverFocus'

type Photo = { id: string; url: string; caption: string | null }

// coverFocus: how the first photo (a trip's cover) is framed by its owner (see lib/coverFocus).
// lazy: the first photo waits until it's near the screen too (cards further down a feed), so a long feed doesn't
// load every card's photo at once (that ran the iPhone app out of memory and it kept reloading).
export default function PhotoStrip({ photos, title, contain = false, fillContainer = false, counterPosition = 'right', href, gallery = false, coverFocus, lazy = false }: { lazy?: boolean; coverFocus?: string | null; gallery?: boolean; href?: string; photos: Photo[]; title: string; contain?: boolean; fillContainer?: boolean; counterPosition?: 'left' | 'right' }) {
  const ref = useRef<HTMLDivElement>(null)
  const pointerStart = useRef<{ x: number; y: number } | null>(null)
  const dragged = useRef(false)
  const [current, setCurrent] = useState(0)
  // Highest slide index whose image is rendered. Later slides stay empty until the viewer swipes
  // toward them, so a feed of carousels doesn't put every photo into the page up front.
  const [revealed, setRevealed] = useState(1)
  const [failed, setFailed] = useState<Set<string>>(new Set())

  // The photo an arrow tap is heading to, until the strip gets there. Quick taps step on from it rather than from the
  // photo showing, which only changes once the slide is halfway across (taps in between used to go nowhere).
  const heading = useRef<number | null>(null)
  const scrollTo = useCallback((index: number) => {
    const el = ref.current
    if (!el) return
    heading.current = index
    setRevealed(previous => Math.max(previous, index + 1))
    el.scrollTo({ left: index * el.clientWidth, behavior: 'smooth' })
  }, [])
  const step = (by: number) => scrollTo(Math.max(0, Math.min(photos.length - 1, (heading.current ?? current) + by)))

  useEffect(() => {
    const el = ref.current
    if (!el) return
    const onScroll = () => {
      const index = Math.round(el.scrollLeft / el.clientWidth)
      if (Math.abs(el.scrollLeft - (heading.current ?? index) * el.clientWidth) < 2) heading.current = null
      setCurrent(index)
      setRevealed(previous => Math.max(previous, index + 1))
    }
    el.addEventListener('scroll', onScroll, { passive: true })
    return () => el.removeEventListener('scroll', onScroll)
  }, [])

  const heightClass = gallery ? 'h-[min(65svh,640px)]' : fillContainer ? 'h-full' : 'h-64'

  return (
    <>
    <div role="region" aria-label={`${title} photos`} aria-roledescription="carousel" className={`relative ${gallery ? 'bg-transparent' : 'bg-chip'} ${heightClass}`}>
      {/* Scrollable strip */}
      <div ref={ref} tabIndex={photos.length > 1 ? 0 : undefined} aria-label="Scroll through photos" onKeyDown={event => {
        if (event.key === 'ArrowRight' || event.key === 'ArrowLeft') {
          event.preventDefault()
          step(event.key === 'ArrowRight' ? 1 : -1)
        }
      }} className={`flex overflow-x-auto snap-x snap-mandatory scrollbar-hide ${heightClass}`} style={{ overscrollBehaviorX: 'contain' }}>
        {photos.map((photo, index) => (
          <div key={photo.id} className={`relative flex-none w-full snap-center overflow-hidden ${heightClass}`}>
            {index > revealed ? null : failed.has(photo.id) ? <p className="flex h-full items-center justify-center p-4 text-sm text-muted">This photo could not be loaded.</p> :
              <Image src={photo.url} alt={photo.caption ?? title} fill sizes="(max-width: 768px) 100vw, 900px" className={contain || gallery ? 'object-contain' : 'object-cover'} style={index === 0 && !contain && !gallery ? coverStyle(coverFocus) : undefined} loading={index === 0 && !lazy ? 'eager' : 'lazy'} onError={() => setFailed(previous => new Set([...previous, photo.id]))} />}
            {href && <Link href={href} aria-label={`Open ${title}`} className="absolute inset-0 focus-visible:outline-2 focus-visible:outline-offset-[-4px] focus-visible:outline-white" draggable={false}
              onPointerDown={event => { pointerStart.current = { x: event.clientX, y: event.clientY }; dragged.current = false; heading.current = null }}
              onPointerMove={event => {
                const start = pointerStart.current
                if (start && Math.hypot(event.clientX - start.x, event.clientY - start.y) > 10) dragged.current = true
              }}
              onPointerCancel={() => { dragged.current = true; pointerStart.current = null }}
              onClick={event => { if (event.detail !== 0 && dragged.current) event.preventDefault(); pointerStart.current = null }}
            />}
            {photo.caption && !gallery && (
              <div className="absolute bottom-0 left-0 right-0 bg-gradient-to-t from-black/60 to-transparent px-4 py-3">
                <p className="text-white text-xs font-medium drop-shadow">{photo.caption}</p>
              </div>
            )}
          </div>
        ))}
      </div>

      {/* Left arrow */}
      {current > 0 && (
        <button
          type="button"
          onClick={() => step(-1)}
          className="absolute left-2 top-1/2 -translate-y-1/2 bg-black/40 hover:bg-black/60 text-white rounded-full min-h-11 min-w-11 flex items-center justify-center p-1.5 transition-colors"
          aria-label="Previous photo"
        >
          <ChevronLeft size={18} />
        </button>
      )}

      {/* Right arrow */}
      {current < photos.length - 1 && (
        <button
          type="button"
          onClick={() => step(1)}
          className="absolute right-2 top-1/2 -translate-y-1/2 bg-black/40 hover:bg-black/60 text-white rounded-full min-h-11 min-w-11 flex items-center justify-center p-1.5 transition-colors"
          aria-label="Next photo"
        >
          <ChevronRight size={18} />
        </button>
      )}

      {/* Counter */}
      {photos.length > 1 && (
        <div aria-live="polite" className={`absolute bottom-2 ${counterPosition === 'left' ? 'left-3' : 'right-3'} bg-black/60 text-white text-xs px-2 py-0.5 rounded-full pointer-events-none`}>
          {current + 1} / {photos.length}
        </div>
      )}
    </div>
    {gallery && photos[current]?.caption && <p className="px-1 pb-1 pt-3 text-sm text-muted">{photos[current].caption}</p>}
    </>
  )
}
