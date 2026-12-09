'use client'

import Link from 'next/link'
import { useState } from 'react'
import { Upload } from 'lucide-react'
import { readTakeoutFiles, type TakeoutList } from '@/lib/googleTakeout'
import { importGoogleMapsList } from '@/actions/googleMapsImport'

// The Takeout download is read here, in the browser; only the lists they tick are sent, 100 places at a time.
const BATCH = 100
type Done = { list: string; tripId?: string; added: number; missed: string[]; error?: string }

export default function GoogleMapsImport() {
  const [lists, setLists] = useState<TakeoutList[] | null>(null)
  const [chosen, setChosen] = useState(new Set<string>())
  const [reading, setReading] = useState(false)
  const [stage, setStage] = useState('')
  const [done, setDone] = useState<Done[]>([])
  const [error, setError] = useState('')

  async function choose(files: File[]) {
    if (!files.length) return
    setReading(true); setError(''); setDone([]); setLists(null)
    try {
      const found = readTakeoutFiles(await Promise.all(files.map(async file => ({ name: file.name, bytes: new Uint8Array(await file.arrayBuffer()) }))))
      if (!found.length) setError('No Google Maps lists in that. Choose the .zip from Google Takeout, or the .csv files in its Saved folder.')
      setLists(found); setChosen(new Set(found.map(list => list.name)))
    } catch { setError('Couldn’t read that file. Try the .zip again, or the .csv files inside it.') }
    finally { setReading(false) }
  }

  async function run() {
    const picked = (lists ?? []).filter(list => chosen.has(list.name))
    const results: Done[] = []
    for (const [index, list] of picked.entries()) {
      setStage(`Importing ${list.name} (${index + 1} of ${picked.length})…`)
      const result: Done = { list: list.name, added: 0, missed: [] }
      for (let start = 0; start < list.places.length && !result.error; start += BATCH) {
        try {
          const batch = await importGoogleMapsList({ requestId: crypto.randomUUID(), tripId: result.tripId, list: list.name, places: list.places.slice(start, start + BATCH) })
          result.tripId ??= batch.tripId
          result.added += batch.added ?? 0
          result.missed.push(...(batch.missed ?? []))
          if (batch.error && !batch.added) result.error = batch.error
        } catch { result.error = 'The connection dropped. Try this list again.' }
      }
      results.push(result); setDone([...results])
    }
    setStage('')
  }

  const total = (lists ?? []).filter(list => chosen.has(list.name)).reduce((sum, list) => sum + list.places.length, 0)
  return <div className="space-y-5">
    <section className="panel space-y-3 p-4">
      <h2 className="type-title">1. Download your places from Google</h2>
      <ol className="list-decimal space-y-1.5 pl-5 text-sm text-ink">
        <li>On a computer, go to <a href="https://takeout.google.com" target="_blank" rel="noreferrer" className="font-semibold text-link underline">takeout.google.com</a>.</li>
        <li>Click <b>Deselect all</b>, then tick <b>Saved</b> (your lists) and <b>Maps (your places)</b> (starred places and reviews).</li>
        <li>Click <b>Next step</b>, then <b>Create export</b>. Google emails you a link in a few minutes.</li>
        <li>Download the .zip, and choose it below.</li>
      </ol>
    </section>
    <section className="panel space-y-3 p-4">
      <h2 className="type-title">2. Choose the download</h2>
      <label className={`panel-dashed flex min-h-14 cursor-pointer items-center gap-3 px-4 py-3 text-left hover:bg-cream ${lists?.length ? 'border-link' : ''}`}>
        <Upload size={18} className="shrink-0 text-link" />
        <span className="min-w-0"><span className="block break-words text-sm font-semibold text-link">{reading ? 'Reading…' : lists?.length ? `${lists.length} ${lists.length === 1 ? 'list' : 'lists'} found` : 'Choose the .zip'}</span>
        <span className="block text-xs text-muted">Or the .csv and .json files inside it</span></span>
        <input type="file" multiple accept=".zip,.csv,.json,application/zip" disabled={reading || !!stage} onChange={event => void choose(Array.from(event.target.files ?? []))} className="sr-only" />
      </label>
      {error && <p role="alert" className="text-sm text-danger">{error}</p>}
    </section>
    {!!lists?.length && <section className="panel space-y-3 p-4">
      <h2 className="type-title">3. Pick the lists to bring in</h2>
      <p className="text-sm text-muted">Each list becomes a private trip named after it. Only you see it until you post it.</p>
      <ul className="space-y-2">{lists.map(list => <li key={list.name}>
        <label className="flex cursor-pointer items-center gap-3 text-sm text-ink">
          <input type="checkbox" checked={chosen.has(list.name)} disabled={!!stage} onChange={event => setChosen(current => { const next = new Set(current); if (event.target.checked) next.add(list.name); else next.delete(list.name); return next })} className="size-4 accent-ink" />
          <span className="min-w-0 flex-1 truncate font-semibold">{list.name}</span>
          <span className="shrink-0 text-muted">{list.places.length} {list.places.length === 1 ? 'place' : 'places'}</span>
        </label>
      </li>)}</ul>
      <button type="button" disabled={!chosen.size || !!stage} onClick={() => void run()} className="btn btn-primary w-full">{stage || `Import ${chosen.size} ${chosen.size === 1 ? 'list' : 'lists'} (${total} places)`}</button>
      {stage && <p role="status" className="text-xs text-muted">Each place is found on Google, so a long list takes a minute.</p>}
    </section>}
    {!!done.length && <section className="panel space-y-3 p-4" aria-live="polite">
      <h2 className="type-title">Imported</h2>
      <ul className="space-y-3">{done.map(result => <li key={result.list} className="text-sm">
        {result.tripId ? <Link href={`/plan/${result.tripId}`} className="font-semibold text-link">{result.list} · {result.added} {result.added === 1 ? 'place' : 'places'} →</Link> : <span className="font-semibold text-ink">{result.list}</span>}
        {result.error && <p className="text-danger">{result.error}</p>}
        {!!result.missed.length && <p className="text-muted">Couldn’t find on Google: {result.missed.slice(0, 8).join(', ')}{result.missed.length > 8 ? ` and ${result.missed.length - 8} more` : ''}</p>}
      </li>)}</ul>
      {!stage && <Link href="/trips" className="btn btn-outline w-full">See My Trips</Link>}
    </section>}
  </div>
}
