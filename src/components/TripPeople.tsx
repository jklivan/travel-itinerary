'use client'

import { shareUrl } from '@/lib/publicUrl'
import { useState, type ReactNode } from 'react'
import { useRouter } from 'next/navigation'
import { Check, Link2, UserPlus, X } from 'lucide-react'
import UserAvatar from './UserAvatar'
import SearchField from './ui/SearchField'
import { friendsToInvite, inviteFriend, inviteLink, removeMember } from '@/actions/tripMembers'

type Person = { id: string; name: string; image: string | null; status: string }

// Who's planning a trip together (#116), under its title, in one row with dividers: before (the planner's Private), the
// faces and how many are planning, then beside at the end (the planner's Send). The creator taps the faces (or Plan
// together, on their own) for friends to invite, a link to share, and the people already on it, to remove; everyone
// else opens who's on it, with Leave trip.
export default function TripPeople({ tripId, people, isOwner, viewerId, before, beside }: { tripId: string; people: Person[]; isOwner: boolean; viewerId: string; before?: ReactNode; beside?: ReactNode }) {
  const router = useRouter()
  const [open, setOpen] = useState(false)
  const [friends, setFriends] = useState<{ id: string; name: string; image: string | null }[] | null>(null)
  const [invited, setInvited] = useState<string[]>([])
  const [busy, setBusy] = useState<string | null>(null)
  const [message, setMessage] = useState('')
  const [leaving, setLeaving] = useState(false)
  // The person whose X was tapped: removing someone asks first (Jen, 12/12: one tap took them off the trip).
  const [removing, setRemoving] = useState<string | null>(null)
  // Type a name to find a friend in a long list; after inviting someone the panel closes and says so.
  const [query, setQuery] = useState('')
  const [note, setNote] = useState('')
  const shown = friends?.filter(friend => friend.name.toLowerCase().includes(query.trim().toLowerCase())) ?? null
  const joined = people.filter(person => person.status !== 'invited')
  const waiting = people.filter(person => person.status === 'invited')

  async function show() {
    setOpen(value => !value); setMessage(''); setNote(''); setQuery('')
    if (!friends) setFriends(await friendsToInvite(tripId).catch(() => []))
  }
  async function invite(friendId: string) {
    setBusy(friendId); setMessage('')
    try { const result = await inviteFriend(tripId, friendId); if (result.error) setMessage(result.error); else { setInvited(current => [...current, friendId]); setOpen(false); setQuery(''); setNote(`Invited ${friends?.find(friend => friend.id === friendId)?.name.split(' ')[0] ?? 'them'}. They’ll get a notification.`); router.refresh() } }
    catch { setMessage('Could not send the invite. Please try again.') } finally { setBusy(null) }
  }
  async function copyLink() {
    setBusy('link'); setMessage('')
    try {
      const result = await inviteLink(tripId)
      if (result.error || !result.link) { setMessage(result.error ?? 'Could not make a link.'); return }
      const url = shareUrl(result.link)
      try { await navigator.clipboard.writeText(url); setMessage('Invite link copied. Send it to anyone you’d like to plan with.') }
      catch { setMessage(`Copy this link: ${url}`) }
    } finally { setBusy(null) }
  }
  async function remove(personId: string) {
    setBusy(personId); setMessage('')
    try {
      const result = await removeMember(tripId, personId)
      if (result.error) { setMessage(result.error); return }
      if (personId === viewerId) router.push('/plan'); else router.refresh()
    } catch { setMessage('Could not do that. Please try again.') } finally { setBusy(null) }
  }

  const faces = people.length > 1 && <>
    <span className="flex -space-x-2" aria-hidden="true">{joined.slice(0, 6).map(person => <UserAvatar key={person.id} name={person.name} image={person.image} size={28} className="ring-2 ring-paper" />)}</span>
    {/* Two short lines, so Send still fits on the row (Jen, 12/15). */}
    <span className="text-left text-sm leading-tight text-muted"><span className="block">{joined.length === 1 ? 'Just you so far' : `${joined.length} planning`}</span>{waiting.length > 0 && <span className="block">{waiting.length} invited</span>}</span>
  </>
  const divider = <span aria-hidden="true" className="h-6 w-px bg-line" />
  // Anyone on the trip can invite (Jen's family, 12/24); only its creator removes people.
  const copyButton = <button type="button" disabled={busy === 'link'} onClick={() => void copyLink()} className="btn btn-outline btn-sm"><Link2 size={16} />{busy === 'link' ? 'Making link…' : 'Copy invite link'}</button>
  const inviting = <>
      <div className="space-y-1.5">
      <p className="field-label">Invite friends</p>
      {friends && friends.length > 6 && <SearchField value={query} onChange={event => setQuery(event.target.value)} placeholder="Type a name…" aria-label="Find a friend to invite" />}
      {friends === null || shown === null ? <p className="text-xs text-muted">Loading…</p> : !friends.length ? <p className="text-xs text-muted">Follow friends on Postcard to invite them here, or send the link.</p>
        : !shown.length ? <p className="text-xs text-muted">No friends called “{query.trim()}”.</p>
        : shown.map(friend => <div key={friend.id} className="flex items-center gap-2 text-sm">
          <UserAvatar name={friend.name} image={friend.image} size={28} />
          <span className="min-w-0 flex-1 truncate">{friend.name}</span>
          {invited.includes(friend.id) ? <span className="inline-flex items-center gap-1 text-xs font-semibold text-link"><Check size={14} />Invited</span>
            : <button type="button" disabled={busy === friend.id} onClick={() => void invite(friend.id)} className="chip">{busy === friend.id ? 'Inviting…' : 'Invite'}</button>}
        </div>)}
    </div>
  </>
  return <div className="mt-3">
    <div className="flex flex-wrap items-center gap-x-3 gap-y-2 border-b border-line-soft pb-3">
      {before}{before && divider}
      {isOwner
        ? people.length > 1
          ? <button type="button" onClick={() => void show()} aria-expanded={open} aria-label={`People: ${joined.map(person => person.name).join(', ')}${waiting.length ? `, ${waiting.length} invited` : ''}`} className="inline-flex min-h-11 items-center gap-2">{faces}</button>
          : <button type="button" onClick={() => void show()} aria-expanded={open} className="chip"><UserPlus size={14} />Plan together</button>
        // Someone who joined: the faces open who's on it, with Leave trip there (it pushed Send onto its own line: Josh, 12/15).
        : <button type="button" onClick={() => void show()} aria-expanded={open} aria-label={`Planning together: ${joined.map(person => person.name).join(', ')}`} className="inline-flex min-h-11 items-center gap-2">{faces || <span className="text-sm text-link">People</span>}</button>}
      {beside && <span className="ml-auto flex items-center gap-3">{divider}{beside}</span>}
    </div>
    {leaving && <div className="panel-inset mt-2 space-y-2 p-3 text-sm">
      <p>Leave this trip? It comes off your plans; the others keep planning it.</p>
      <div className="flex gap-2"><button type="button" disabled={!!busy} onClick={() => void remove(viewerId)} className="btn btn-danger btn-sm">Leave trip</button><button type="button" onClick={() => setLeaving(false)} className="btn btn-outline btn-sm">Stay</button></div>
    </div>}
    {open && !isOwner && <section aria-label="On this trip" className="panel mt-2 space-y-3 p-4">
      <p className="field-label">On this trip</p>
      {people.map(person => <div key={person.id} className="flex items-center gap-2 text-sm">
        <UserAvatar name={person.name} image={person.image} size={28} />
        <span className="min-w-0 flex-1 truncate">{person.name}{person.status === 'creator' ? ' · started it' : person.status === 'invited' ? ' · invited' : person.id === viewerId ? ' · you' : ''}</span>
      </div>)}
      {copyButton}
      {inviting}
      {message && <p role="status" className="text-sm text-link [overflow-wrap:anywhere]">{message}</p>}
      {!leaving && <button type="button" onClick={() => setLeaving(true)} className="btn btn-outline btn-sm">Leave trip</button>}
    </section>}
    {open && isOwner && <section aria-label="Plan together" className="panel mt-2 space-y-3 p-4">
      <div>
        <h3 className="type-label text-ink">Plan this trip together</h3>
        <p className="mt-1 text-xs text-muted">Friends you invite can add and change places. Everyone’s stars, notes and photos stay their own.</p>
      </div>
      {copyButton}
      {people.length > 1 && <div className="space-y-1.5">
        <p className="field-label">On this trip</p>
        {people.map(person => <div key={person.id} className="space-y-1.5">
          <div className="flex items-center gap-2 text-sm">
            <UserAvatar name={person.name} image={person.image} size={28} />
            <span className="min-w-0 flex-1 truncate">{person.name}{person.status === 'creator' ? ' · started it' : person.status === 'invited' ? ' · invited' : ''}</span>
            {person.status !== 'creator' && <button type="button" disabled={busy === person.id} onClick={() => setRemoving(current => current === person.id ? null : person.id)} aria-expanded={removing === person.id} aria-label={`Remove ${person.name}`} className="btn-icon"><X size={16} /></button>}
          </div>
          {removing === person.id && <div className="panel-inset space-y-2 p-3 text-sm">
            <p>{person.status === 'invited' ? `Cancel ${person.name.split(/\s+/)[0]}’s invite to this trip?` : `Remove ${person.name.split(/\s+/)[0]} from this trip? They won’t be able to see or change it any more.`}</p>
            <div className="flex gap-2">
              <button type="button" disabled={busy === person.id} onClick={() => { setRemoving(null); void remove(person.id) }} className="btn btn-danger btn-sm">{person.status === 'invited' ? 'Cancel invite' : 'Remove'}</button>
              <button type="button" onClick={() => setRemoving(null)} className="btn btn-outline btn-sm">{person.status === 'invited' ? 'Keep it' : 'Cancel'}</button>
            </div>
          </div>}
        </div>)}
      </div>}
      {inviting}
      {message && <p role="status" className="text-sm text-link [overflow-wrap:anywhere]">{message}</p>}
    </section>}
    {!open && message && <p role="status" className="mt-1 text-sm text-danger">{message}</p>}
    {!open && note && !message && <p role="status" className="mt-1 text-sm text-link">{note}</p>}
  </div>
}
