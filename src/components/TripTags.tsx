'use client'

import { useEffect, useState } from 'react'
import { UserPlus, X } from 'lucide-react'
import UserAvatar from './UserAvatar'
import SearchField from './ui/SearchField'
import { friendsToTag, removeMember, tagFriend, taggedPeople } from '@/actions/tripMembers'

type Person = { id: string; name: string; image: string | null }

// A trip you've been on (#212), in the row of pills under its title (beside Share): who went with you. Tag opens your friends; each one tagged gets a
// notification to add the trip to their own trips (same places, days and times, for their own stars, notes and
// photos). They never change yours. Shown to the trip's creator.
export default function TripTags({ tripId }: { tripId: string }) {
  const [tagged, setTagged] = useState<(Person & { status: string })[]>([])
  const [open, setOpen] = useState(false)
  const [friends, setFriends] = useState<Person[] | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [message, setMessage] = useState('')
  // Type a name to find a friend in a long list; after tagging someone the panel closes and says so.
  const [query, setQuery] = useState('')
  const [note, setNote] = useState('')
  const shown = friends?.filter(friend => friend.name.toLowerCase().includes(query.trim().toLowerCase())) ?? null
  useEffect(() => { void taggedPeople(tripId).then(setTagged, () => {}) }, [tripId])

  async function show() {
    setOpen(value => !value); setMessage(''); setNote(''); setQuery('')
    if (!friends) setFriends(await friendsToTag(tripId).catch(() => []))
  }
  async function tag(friend: Person) {
    setBusy(friend.id); setMessage('')
    try {
      const result = await tagFriend(tripId, friend.id)
      if (result.error) { setMessage(result.error); return }
      setTagged(current => [...current, { ...friend, status: 'tagged' }])
      setFriends(current => current?.filter(person => person.id !== friend.id) ?? null)
      setOpen(false); setQuery(''); setNote(`Tagged ${friend.name.split(' ')[0]}. They’ll get a notification to add it to their trips.`)
    } catch { setMessage('Could not tag them. Please try again.') } finally { setBusy(null) }
  }
  async function untag(person: Person) {
    setBusy(person.id); setMessage('')
    try {
      const result = await removeMember(tripId, person.id)
      if (result.error) { setMessage(result.error); return }
      setTagged(current => current.filter(item => item.id !== person.id))
      setFriends(current => current ? [...current, person].sort((a, b) => a.name.localeCompare(b.name)) : null)
    } catch { setMessage('Could not do that. Please try again.') } finally { setBusy(null) }
  }

  // Its parts sit in the row of pills (display: contents); the panel and notes take a line of their own below.
  return <div className="contents">
    <button type="button" onClick={() => void show()} aria-expanded={open} aria-label={tagged.length ? `With ${tagged.map(person => person.name).join(', ')}: tag more` : 'Tag who went with you'} className="chip">
      {tagged.length > 0 ? <span className="flex -space-x-1.5" aria-hidden="true">
        {tagged.slice(0, 3).map(person => <UserAvatar key={person.id} name={person.name} image={person.image} size={20} className="ring-2 ring-chip" />)}
      </span> : <UserPlus size={14} />}Tag
    </button>
    {open && <section aria-label="Who went with you" className="panel basis-full space-y-3 p-4">
      <div>
        <h3 className="type-label text-ink">Who went with you?</h3>
        <p className="mt-1 text-xs text-muted">They can add this trip to their own trips with one tap, then add their own stars, notes and photos. They can’t change yours.</p>
      </div>
      {tagged.length > 0 && <div className="space-y-1.5">
        <p className="field-label">Tagged</p>
        {tagged.map(person => <div key={person.id} className="flex items-center gap-2 text-sm">
          <UserAvatar name={person.name} image={person.image} size={28} />
          <span className="min-w-0 flex-1 truncate">{person.name}{person.status === 'added' ? ' · added it' : ''}</span>
          <button type="button" disabled={busy === person.id} onClick={() => void untag(person)} aria-label={`Untag ${person.name}`} className="btn-icon"><X size={16} /></button>
        </div>)}
      </div>}
      <div className="space-y-1.5">
        <p className="field-label">Your friends</p>
        {friends && friends.length > 6 && <SearchField value={query} onChange={event => setQuery(event.target.value)} placeholder="Type a name…" aria-label="Find a friend to tag" />}
        {friends === null || shown === null ? <p className="text-xs text-muted">Loading…</p> : !friends.length ? <p className="text-xs text-muted">Follow friends on Postcard to tag them here.</p>
          : !shown.length ? <p className="text-xs text-muted">No friends called “{query.trim()}”.</p>
          : shown.map(friend => <div key={friend.id} className="flex items-center gap-2 text-sm">
            <UserAvatar name={friend.name} image={friend.image} size={28} />
            <span className="min-w-0 flex-1 truncate">{friend.name}</span>
            <button type="button" disabled={busy === friend.id} onClick={() => void tag(friend)} className="chip">{busy === friend.id ? 'Tagging…' : 'Tag'}</button>
          </div>)}
      </div>
      {message && <p role="status" className="text-sm text-danger">{message}</p>}
    </section>}
    {!open && message && <p role="status" className="basis-full text-sm text-danger">{message}</p>}
    {!open && note && !message && <p role="status" className="basis-full text-sm text-link">{note}</p>}
  </div>
}
