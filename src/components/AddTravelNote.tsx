'use client'

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { Plus } from 'lucide-react'
import { addTravelNote } from '@/actions/travelerMemory'

const WHEN = ['Always', 'With kids', 'With my partner', 'With friends', 'Solo'] as const

// Settings → What Postcard knows about you: add your own preferences, optionally for one kind of trip ("With kids: a
// pool and dinner by 6"). The planner uses them in every chat, like the things it learned there.
export default function AddTravelNote() {
  const router = useRouter()
  const [when, setWhen] = useState<string>('Always')
  const [text, setText] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  return <form className="mt-4 space-y-2 border-t border-line-soft pt-4" onSubmit={async event => {
    event.preventDefault(); setBusy(true); setError('')
    try { const result = await addTravelNote(text, when === 'Always' ? '' : when); if (result.error) setError(result.error); else { setText(''); router.refresh() } }
    catch { setError('Could not save. Please try again.') } finally { setBusy(false) }
  }}>
    <p className="field-label">Add how you like to travel</p>
    <div className="flex flex-wrap gap-2">{WHEN.map(option => <button key={option} type="button" aria-pressed={when === option} onClick={() => setWhen(option)} className="chip">{option}</button>)}</div>
    <label className="block"><span className="sr-only">How you like to travel{when !== 'Always' ? ` ${when.toLowerCase()}` : ''}</span>
      <textarea value={text} onChange={event => setText(event.target.value)} maxLength={100} rows={2} placeholder={when === 'With kids' ? 'A pool, dinner by 6, no long drives' : when === 'With my partner' ? 'Boutique hotels, a great dinner every night' : 'Walkable neighborhoods, one big activity a day'} className="field" /></label>
    <button type="submit" disabled={busy || !text.trim()} className="btn btn-outline btn-sm"><Plus size={16} />{busy ? 'Adding…' : 'Add'}</button>
    {error && <p role="alert" className="text-sm text-danger">{error}</p>}
  </form>
}
