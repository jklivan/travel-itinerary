import { unzipSync, strFromU8 } from 'fflate'

// Google Maps saved places from a Google Takeout download (takeout.google.com): each saved list is a CSV in "Saved"
// (Title, Note, URL, Tags, Comment); starred places and reviews are GeoJSON in "Maps (your places)" (Saved Places.json,
// Reviews.json), with addresses, map positions and, for reviews, the stars and what they wrote. Read in the browser
// (app/plan/google-maps), so only the lists someone picks are sent on.
export type TakeoutPlace = { name: string; note: string; address?: string; lat?: number; lng?: number; rating?: number }
export type TakeoutList = { name: string; places: TakeoutPlace[] }
// A place found on Google, with its town (actions/googleMapsImport).
export type LocatedPlace = { name: string; note: string; rating?: number; town: string; country: string; type: string }

// The trips a list becomes. A list named after a place ("Paris", "Italy 2023"), or whose places are all in one town,
// stays one trip. A list across places ("Favorites", "Want to go") splits: each town with a few places (MIN) is its
// own trip ("Favorites · Paris"); the towns left over go together by country ("Favorites · Italy") when there are a
// few, and the rest into "Favorites · Other places". Biggest first.
const MIN = 3
export function splitTakeoutList(list: string, places: LocatedPlace[], listIsPlace: boolean): { title: string; places: LocatedPlace[] }[] {
  if (!places.length) return []
  const byTown = group(places, place => `${place.town}|${place.country}`)
  if (listIsPlace || byTown.size === 1) return [{ title: list, places }]
  const trips: { title: string; places: LocatedPlace[] }[] = []
  const leftover: LocatedPlace[] = []
  for (const town of byTown.values()) {
    if (town.length >= MIN) trips.push({ title: `${list} · ${town[0].town}`, places: town })
    else leftover.push(...town)
  }
  const rest: LocatedPlace[] = []
  for (const country of group(leftover, place => place.country).values()) {
    if (country.length >= MIN && country[0].country) trips.push({ title: `${list} · ${country[0].country}`, places: country })
    else rest.push(...country)
  }
  if (rest.length) trips.push({ title: trips.length ? `${list} · Other places` : list, places: rest })
  // Only one trip after all: just the list's name.
  if (trips.length === 1) trips[0].title = list
  return trips.sort((a, b) => b.places.length - a.places.length)
}

function group<T>(items: T[], key: (item: T) => string) {
  const groups = new Map<string, T[]>()
  for (const item of items) groups.set(key(item), [...(groups.get(key(item)) ?? []), item])
  return groups
}

export function readTakeoutFiles(files: { name: string; bytes: Uint8Array }[]): TakeoutList[] {
  const lists: TakeoutList[] = []
  for (const file of files) {
    if (/\.zip$/i.test(file.name)) {
      let entries: Record<string, Uint8Array> = {}
      try { entries = unzipSync(file.bytes, { filter: entry => /\.(csv|json)$/i.test(entry.name) && !/__MACOSX/.test(entry.name) }) } catch { continue }
      lists.push(...readTakeoutFiles(Object.entries(entries).map(([name, bytes]) => ({ name, bytes }))))
      continue
    }
    const text = strFromU8(file.bytes).replace(/^﻿/, '')
    const base = file.name.split('/').pop()!.replace(/\.(csv|json)$/i, '')
    const list = /\.csv$/i.test(file.name) ? csvList(base, text) : /\.json$/i.test(file.name) ? jsonList(base, text) : null
    if (list?.places.length) lists.push(list)
  }
  // The same list in two files (a zip and its CSV): once.
  return [...new Map(lists.map(list => [`${list.name}:${list.places.length}`, list])).values()]
}

function csvList(name: string, text: string): TakeoutList | null {
  const rows = parseCsv(text).filter(row => row.some(cell => cell.trim()))
  const header = rows[0]?.map(cell => cell.trim().toLowerCase()) ?? []
  const at = (label: string) => header.indexOf(label)
  if (at('title') < 0 || at('url') < 0) return null
  const places = rows.slice(1).flatMap(row => {
    const title = row[at('title')]?.trim()
    if (!title) return []
    const note = [row[at('note')], at('comment') >= 0 ? row[at('comment')] : ''].map(part => part?.trim()).filter(Boolean).join(' · ')
    return [{ name: title, note }]
  })
  return { name, places }
}

// GeoJSON features, new style (properties.location.name/address) or old (properties.Title, properties.Location).
type Feature = { geometry?: { coordinates?: number[] }; properties?: Record<string, unknown> }
function jsonList(base: string, text: string): TakeoutList | null {
  let data: { features?: Feature[] }
  try { data = JSON.parse(text) } catch { return null }
  if (!Array.isArray(data?.features)) return null
  const reviews = /review/i.test(base)
  const places = data.features.flatMap(feature => {
    const props = feature.properties ?? {}
    const location = (props.location ?? props.Location ?? {}) as Record<string, unknown>
    const name = String(location.name ?? location['Business Name'] ?? props.Title ?? '').trim()
    if (!name) return []
    const [lng, lat] = Array.isArray(feature.geometry?.coordinates) ? feature.geometry!.coordinates : []
    const located = typeof lat === 'number' && typeof lng === 'number' && (lat !== 0 || lng !== 0)
    const stars = Number(props.five_star_rating_published ?? props['Star Rating'])
    const note = String(props.review_text_published ?? props.Comment ?? props['Review Comment'] ?? '').trim()
    const address = String(location.address ?? location.Address ?? '').trim()
    return [{ name, note, ...(address ? { address } : {}), ...(located ? { lat, lng } : {}), ...(Number.isInteger(stars) && stars >= 1 && stars <= 5 ? { rating: stars } : {}) }]
  })
  return { name: reviews ? 'Places you reviewed' : base === 'Saved Places' ? 'Starred places' : base, places }
}

// CSV with quoted fields (commas, quotes and line breaks inside quotes).
function parseCsv(text: string) {
  const rows: string[][] = []
  let row: string[] = [], cell = '', quoted = false
  for (let i = 0; i < text.length; i++) {
    const char = text[i]
    if (quoted) {
      if (char === '"' && text[i + 1] === '"') { cell += '"'; i++ }
      else if (char === '"') quoted = false
      else cell += char
    } else if (char === '"') quoted = true
    else if (char === ',') { row.push(cell); cell = '' }
    else if (char === '\n' || char === '\r') {
      if (char === '\r' && text[i + 1] === '\n') i++
      row.push(cell); rows.push(row); row = []; cell = ''
    } else cell += char
  }
  if (cell || row.length) { row.push(cell); rows.push(row) }
  return rows
}
