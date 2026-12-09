'use client'

import Link from 'next/link'
import { useState } from 'react'
import { ArrowUpRight, Upload } from 'lucide-react'
import { readTakeoutFiles, splitTakeoutList, type LocatedPlace, type TakeoutList } from '@/lib/googleTakeout'
import { findGoogleMapsPlaces, saveGoogleMapsTrip } from '@/actions/googleMapsImport'

// The Takeout download is read here, in the browser; only the lists they tick are sent, 100 places at a time. Each
// list's places are found on Google first; a list across several cities then asks whether it's one trip or one per
// city (lib/googleTakeout splitTakeoutList), and only then are the trips saved.
const BATCH = 100
// Takeout with only Saved (lists) and Maps (your places) chosen, when Google honours the products in the address; the
// steps say what to tick either way.
const TAKEOUT = 'https://takeout.google.com/settings/takeout/custom/saved,local_actions'
type Found = { list: string; located: LocatedPlace[]; missed: string[]; split: boolean; error?: string }
type Done = { list: string; trips: { title: string; tripId?: string; added: number; error?: string }[]; missed: string[]; error?: string }
// Split by city, or not: the trips a list becomes.
const tripsOf = (found: Found) => found.split ? splitTakeoutList(found.list, found.located, false) : [{ title: found.list, places: found.located }]

export default function GoogleMapsImport() {
  const [lists, setLists] = useState<TakeoutList[] | null>(null)
  const [chosen, setChosen] = useState(new Set<string>())
  const [reading, setReading] = useState(false)
  const [stage, setStage] = useState('')
  const [found, setFound] = useState<Found[] | null>(null)
  const [done, setDone] = useState<Done[]>([])
  const [error, setError] = useState('')

  async function choose(files: File[]) {
    if (!files.length) return
    setReading(true); setError(''); setDone([]); setLists(null); setFound(null)
    try {
      const read = readTakeoutFiles(await Promise.all(files.map(async file => ({ name: file.name, bytes: new Uint8Array(await file.arrayBuffer()) }))))
      if (!read.length) setError('No Google Maps lists in that. Choose the .zip from Google Takeout, or the .csv files in its Saved folder.')
      setLists(read); setChosen(new Set(read.map(list => list.name)))
    } catch { setError('Couldn’t read that file. Try the .zip again, or the .csv files inside it.') }
    finally { setReading(false) }
  }

  // Step 1: every place in the chosen lists, found on Google.
  async function find() {
    const picked = (lists ?? []).filter(list => chosen.has(list.name))
    const results: Found[] = []
    setDone([]); setFound(null)
    for (const [index, list] of picked.entries()) {
      setStage(`Finding ${list.name} on Google (${index + 1} of ${picked.length})…`)
      const result: Found = { list: list.name, located: [], missed: [], split: false }
      let listIsPlace = false
      try {
        for (let start = 0; start < list.places.length && !result.error; start += BATCH) {
          const batch = await findGoogleMapsPlaces({ list: list.name, places: list.places.slice(start, start + BATCH) })
          if (batch.error && !batch.located) result.error = batch.error
          result.located.push(...batch.located ?? []); result.missed.push(...batch.missed ?? [])
          listIsPlace ||= !!batch.listIsPlace
        }
      } catch { result.error = 'The connection dropped. Try again.' }
      if (!result.error && !result.located.length) result.error = 'None of these places could be found on Google.'
      // Split by city unless the list is named after a place ("Paris", "Italy 2023"); they can change it.
      result.split = !listIsPlace
      results.push(result)
    }
    setFound(results); setStage('')
  }

  // Step 2: the trips, as they chose.
  async function save() {
    const results: Done[] = []
    for (const list of (found ?? []).filter(each => !each.error)) {
      setStage(`Saving ${list.list}…`)
      const result: Done = { list: list.list, trips: [], missed: list.missed }
      for (const trip of tripsOf(list)) {
        const saved: Done['trips'][number] = { title: trip.title, added: 0 }
        try {
          for (let start = 0; start < trip.places.length && !saved.error; start += BATCH) {
            const batch = await saveGoogleMapsTrip({ requestId: crypto.randomUUID(), tripId: saved.tripId, title: trip.title, places: trip.places.slice(start, start + BATCH) })
            saved.tripId ??= batch.tripId; saved.added += batch.added ?? 0
            if (batch.error) saved.error = batch.error
          }
        } catch { saved.error = 'The connection dropped. Try this one again.' }
        result.trips.push(saved)
      }
      results.push(result); setDone([...results])
    }
    setFound(null); setStage('')
  }

  const total = (lists ?? []).filter(list => chosen.has(list.name)).reduce((sum, list) => sum + list.places.length, 0)
  return <div className="space-y-5">
    <section className="panel space-y-3 p-4">
      <h2 className="type-title">1. Get your places from Google</h2>
      <p className="text-sm text-muted">Works on your phone or a computer, signed in to the Google account with your lists.</p>
      <a href={TAKEOUT} target="_blank" rel="noreferrer" className="btn btn-primary w-full">Open Google Takeout<ArrowUpRight size={18} /></a>
      <ol className="list-decimal space-y-1.5 pl-5 text-sm text-ink">
        <li>Make sure only <b>Saved</b> (your lists) and <b>Maps (your places)</b> (starred places and reviews) are ticked. If more are, tap <b>Deselect all</b> and tick those two.</li>
        <li>Tap <b>Next step</b>, then <b>Create export</b>. Google emails you within a few minutes.</li>
        <li>Open that email on this phone (or computer) and tap <b>Download</b>. On an iPhone it goes to the Files app, in Downloads.</li>
        <li>Come back here and choose it below.</li>
      </ol>
    </section>
    <section className="panel space-y-3 p-4">
      <h2 className="type-title">2. Choose the download</h2>
      <label className={`panel-dashed flex min-h-14 cursor-pointer items-center gap-3 px-4 py-3 text-left hover:bg-cream ${lists?.length ? 'border-link' : ''}`}>
        <Upload size={18} className="shrink-0 text-link" />
        <span className="min-w-0"><span className="block break-words text-sm font-semibold text-link">{reading ? 'Reading…' : lists?.length ? `${lists.length} ${lists.length === 1 ? 'list' : 'lists'} found` : 'Choose the .zip'}</span>
        <span className="block text-xs text-muted">On an iPhone: Browse, then Downloads. Or the .csv and .json files inside it</span></span>
        <input type="file" multiple accept=".zip,.csv,.json,application/zip" disabled={reading || !!stage} onChange={event => void choose(Array.from(event.target.files ?? []))} className="sr-only" />
      </label>
      {error && <p role="alert" className="text-sm text-danger">{error}</p>}
    </section>
    {!!lists?.length && <section className="panel space-y-3 p-4">
      <h2 className="type-title">3. Pick the lists to bring in</h2>
      <p className="text-sm text-muted">Each list becomes a private trip, or one per city if you like (next step). Only you see them until you post them.</p>
      <ul className="space-y-2">{lists.map(list => <li key={list.name}>
        <label className="flex cursor-pointer items-center gap-3 text-sm text-ink">
          <input type="checkbox" checked={chosen.has(list.name)} disabled={!!stage || !!found} onChange={event => setChosen(current => { const next = new Set(current); if (event.target.checked) next.add(list.name); else next.delete(list.name); return next })} className="size-4 accent-ink" />
          <span className="min-w-0 flex-1 truncate font-semibold">{list.name}</span>
          <span className="shrink-0 text-muted">{list.places.length} {list.places.length === 1 ? 'place' : 'places'}</span>
        </label>
      </li>)}</ul>
      {!found && <button type="button" disabled={!chosen.size || !!stage} onClick={() => void find()} className="btn btn-primary w-full">{stage || `Find ${total} places on Google`}</button>}
      {stage && !found && <p role="status" className="text-xs text-muted">Each place is found on Google, so a long list takes a minute.</p>}
    </section>}
    {found && <section className="panel space-y-4 p-4">
      <h2 className="type-title">4. One trip or several?</h2>
      <ul className="space-y-4">{found.map((list, index) => {
        const perCity = splitTakeoutList(list.list, list.located, false)
        const pick = (split: boolean) => setFound(current => current?.map((each, at) => at === index ? { ...each, split } : each) ?? null)
        return <li key={list.list} className="space-y-2 text-sm">
          <p><span className="font-semibold text-ink">{list.list}</span> <span className="text-muted">· {list.located.length} {list.located.length === 1 ? 'place' : 'places'} found</span></p>
          {list.error ? <p className="text-danger">{list.error}</p>
          : perCity.length > 1 ? <>
            <div className="flex flex-wrap gap-2">
              <button type="button" aria-pressed={!list.split} disabled={!!stage} onClick={() => pick(false)} className="chip">One trip</button>
              <button type="button" aria-pressed={list.split} disabled={!!stage} onClick={() => pick(true)} className="chip">{perCity.length} trips, by city</button>
            </div>
            <p className="text-muted">{tripsOf(list).map(trip => `${trip.title} (${trip.places.length})`).join(' · ')}</p>
          </> : <p className="text-muted">One trip: {list.list}</p>}
          {!!list.missed.length && <p className="text-muted">Couldn’t find on Google: {list.missed.slice(0, 8).join(', ')}{list.missed.length > 8 ? ` and ${list.missed.length - 8} more` : ''}</p>}
        </li>
      })}</ul>
      {(() => { const count = found.filter(list => !list.error).reduce((sum, list) => sum + tripsOf(list).length, 0)
        return <button type="button" disabled={!count || !!stage} onClick={() => void save()} className="btn btn-primary w-full">{stage || `Save ${count} ${count === 1 ? 'trip' : 'trips'}`}</button> })()}
      {!stage && <button type="button" onClick={() => setFound(null)} className="btn btn-outline w-full">Back</button>}
    </section>}
    {!!done.length && <section className="panel space-y-3 p-4" aria-live="polite">
      <h2 className="type-title">Imported</h2>
      <ul className="space-y-3">{done.map(result => <li key={result.list} className="text-sm">
        <p className="font-semibold text-ink">{result.list}</p>
        <ul className="mt-1 space-y-1">{result.trips.map(trip => <li key={trip.title}>
          {trip.tripId ? <Link href={`/plan/${trip.tripId}`} className="text-link">{trip.title} · {trip.added} {trip.added === 1 ? 'place' : 'places'} →</Link> : <span className="text-ink">{trip.title}</span>}
          {trip.error && <span className="block text-danger">{trip.error}</span>}
        </li>)}</ul>
        {result.error && <p className="text-danger">{result.error}</p>}
        {!!result.missed.length && <p className="text-muted">Couldn’t find on Google: {result.missed.slice(0, 8).join(', ')}{result.missed.length > 8 ? ` and ${result.missed.length - 8} more` : ''}</p>}
      </li>)}</ul>
      {!stage && <Link href="/trips" className="btn btn-outline w-full">See My Trips</Link>}
    </section>}
  </div>
}
