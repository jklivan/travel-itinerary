'use client'

import { useEffect, useId, useRef, useState } from 'react'
import Link from 'next/link'
import { Users, X } from 'lucide-react'

export type DestinationFriend = { name: string; itineraryId: string }

// Under a destination's name on a trip: which friends have been there (about the destination, not one place).
// Tapping it lists them with their trips. (It also counted travelers who saved a trip there; taken off as noise.)
export default function DestinationSocial({ destination, friends }: { destination: string; friends: DestinationFriend[] }) {
  const [open, setOpen] = useState(false)
  const dialog = useRef<HTMLDialogElement>(null)
  const titleId = useId()
  useEffect(() => {
    if (!open) return
    dialog.current?.showModal()
    const previous = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => { document.body.style.overflow = previous }
  }, [open])
  if (!friends.length) return null
  const first = friends.map(friend => friend.name.split(' ')[0])
  return <>
    <button type="button" onClick={() => setOpen(true)} aria-haspopup="dialog" className="mb-3 flex flex-wrap items-center gap-x-3 gap-y-1 text-left text-xs text-brown">
      <span className="inline-flex items-center gap-1"><Users size={12} aria-hidden="true" /><span><span className="font-medium text-ink-soft">{first.slice(0, 2).join(', ')}{first.length > 2 ? ` +${first.length - 2}` : ''}</span> {friends.length === 1 ? 'has' : 'have'} been to {destination}</span></span>
      <span className="text-link underline underline-offset-2">See who</span>
    </button>
    <dialog ref={dialog} aria-labelledby={titleId} onClose={() => setOpen(false)}
      onClick={event => { if (event.target === event.currentTarget) dialog.current?.close() }}
      className="panel m-auto w-[min(92vw,420px)] p-0 text-ink shadow-pop backdrop:bg-ink/50">
      {open && <div className="flex max-h-[75dvh] flex-col">
        <header className="flex items-start justify-between gap-3 border-b border-line-soft p-5 pb-3">
          <div>
            <h2 id={titleId} className="type-title normal-case">{destination}</h2>
            <p className="mt-1 text-sm text-muted">About this destination, not one place.</p>
          </div>
          <button type="button" autoFocus aria-label="Close" onClick={() => dialog.current?.close()} className="flex size-10 shrink-0 items-center justify-center rounded-full"><X size={18} /></button>
        </header>
        <div className="space-y-4 overflow-y-auto px-5 py-3">
          {friends.length > 0 && <section><h3 className="type-label">Friends who’ve been</h3>
            <ul>{friends.map(friend => <li key={friend.itineraryId} className="flex items-center gap-2 border-b border-line-soft py-3 last:border-0">
              <span className="font-semibold text-link">{friend.name}</span>
              <Link href={`/itinerary/${friend.itineraryId}`} onClick={() => dialog.current?.close()} className="ml-auto text-sm text-link underline underline-offset-2">See trip →</Link>
            </li>)}</ul></section>}
        </div>
      </div>}
    </dialog>
  </>
}
