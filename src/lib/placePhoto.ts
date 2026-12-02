export type PhotoAttribution = { displayName: string; uri?: string }
// town: set when it's a photo of the place's town, not the place (Google had none of the place itself).
export type PlacePhoto = { url: string; authors: PhotoAttribution[]; mapsUrl: string; placeId: string; address?: string; town?: string }
type Candidate = { id?: string; displayName?: { text?: string }; formattedAddress?: string; photos?: { name?: string; authorAttributions?: PhotoAttribution[] }[] }
const words = (value: string) => value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim()

export function matchesPlace(name: string, city: string, candidate: Candidate) {
  const wanted = words(name).split(' ').filter(word => !['the', 'hotel', 'restaurant'].includes(word))
  const found = words(candidate.displayName?.text ?? '').split(' ').filter(word => !['the', 'hotel', 'restaurant'].includes(word))
  if (!wanted.length || !found.length || !words(city)) return false
  const cityNames = words(city) === 'ibiza' || words(city) === 'eivissa' ? ['ibiza', 'eivissa'] : [words(city)]
  // Conservative: every requested name word must match, with few added words.
  return wanted.every(word => found.includes(word)) && wanted.length / found.length >= 0.75
    && cityNames.some(cityName => words(candidate.formattedAddress ?? '').includes(cityName))
}

// Looser check for places in the viewer's own trip that have no Google ID yet: every word of the name must
// be in Google's name (so "Hotel Romazzino" finds "Romazzino, A Belmond Hotel"), and the address must be in
// the destination's city or country. Only the top result is considered.
export function loosePlaceMatch(name: string, city: string, country: string | null | undefined, candidate: Candidate) {
  const wanted = words(name).split(' ').filter(word => word && !['the', 'hotel', 'restaurant'].includes(word))
  const found = words(candidate.displayName?.text ?? '').split(' ')
  const address = words(candidate.formattedAddress ?? '')
  // Destinations are sometimes one string ("Costa Smeralda, Italy"), so every part counts. Google writes the
  // US and UK as "USA" and "UK", so those count as the same country.
  const aliases: Record<string, string[]> = { 'united states': ['usa'], 'united states of america': ['usa'], us: ['usa'], 'united kingdom': ['uk'], 'great britain': ['uk'] }
  const places = [...city.split(','), country ?? ''].map(words).filter(Boolean).flatMap(place => [place, ...(aliases[place] ?? [])])
  return wanted.length > 0 && wanted.every(word => found.includes(word)) && places.some(place => address.includes(place))
}

export async function findPlacePhoto(place: { name: string; city: string; country?: string | null; placeId?: string | null; loose?: boolean }, apiKey: string): Promise<PlacePhoto | null> {
  const headers = { 'Content-Type': 'application/json', 'X-Goog-Api-Key': apiKey }
  const signal = AbortSignal.timeout(8000)
  try {
    let candidate: Candidate | undefined
    if (place.placeId) {
      const response = await fetch(`https://places.googleapis.com/v1/places/${encodeURIComponent(place.placeId)}`, {
        headers: { ...headers, 'X-Goog-FieldMask': 'id,photos,formattedAddress' }, cache: 'no-store', signal,
      })
      if (!response.ok) return null
      candidate = await response.json()
    } else {
      const response = await fetch('https://places.googleapis.com/v1/places:searchText', {
        method: 'POST', headers: { ...headers, 'X-Goog-FieldMask': 'places.id,places.displayName,places.formattedAddress,places.photos' },
        body: JSON.stringify({ textQuery: [place.name, place.city, place.country].filter(Boolean).join(', '), pageSize: 3 }), cache: 'no-store', signal,
      })
      if (!response.ok) return null
      const data = await response.json() as { places?: Candidate[] }
      const matches = (data.places ?? []).filter(candidate => matchesPlace(place.name, place.city, candidate))
      const top = data.places?.[0]
      if (matches.length === 1) candidate = matches[0]
      else if (place.loose && !matches.length && top && loosePlaceMatch(place.name, place.city, place.country, top)) candidate = top
      else return null
    }
    return await photoOf(candidate, headers, signal, place.name)
  } catch { return null }
}

// The first Google photo of a place or town Google found, as a link the browser can load, with its credits.
async function photoOf(candidate: Candidate | undefined, headers: Record<string, string>, signal: AbortSignal, name: string): Promise<PlacePhoto | null> {
  const photo = candidate?.photos?.[0]
  if (!photo?.name || !/^places\/[^/]+\/photos\/[^/]+$/.test(photo.name) || !candidate?.id) return null
  const response = await fetch(`https://places.googleapis.com/v1/${photo.name}/media?maxWidthPx=400&skipHttpRedirect=true`, { headers, cache: 'no-store', signal })
  if (!response.ok) return null
  const data = await response.json() as { photoUri?: string }
  if (!data.photoUri || !data.photoUri.startsWith('https://')) return null
  return { url: data.photoUri, authors: (photo.authorAttributions ?? []).map(author => ({ displayName: author.displayName, uri: author.uri?.startsWith('https://') ? author.uri : undefined })), mapsUrl: `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(name)}&query_place_id=${encodeURIComponent(candidate.id)}`, placeId: candidate.id, address: candidate.formattedAddress }
}

// A Google photo of the town a place is in, for a place Google has no photo of (#234): Google has photos of even small
// towns (Gladstone, NJ), taken by people there, unlike a stock photo site. Only a town, area or landmark result counts,
// never a business that happens to match.
const AREA_TYPES = ['locality', 'sublocality', 'neighborhood', 'postal_town', 'administrative_area_level_1', 'administrative_area_level_2', 'administrative_area_level_3', 'colloquial_area', 'natural_feature', 'island', 'archipelago']
export async function findTownPhoto(town: string, country: string | null | undefined, apiKey: string): Promise<PlacePhoto | null> {
  const headers = { 'Content-Type': 'application/json', 'X-Goog-Api-Key': apiKey }
  const signal = AbortSignal.timeout(8000)
  try {
    const response = await fetch('https://places.googleapis.com/v1/places:searchText', {
      method: 'POST', headers: { ...headers, 'X-Goog-FieldMask': 'places.id,places.displayName,places.formattedAddress,places.photos,places.types' },
      body: JSON.stringify({ textQuery: [town, country].filter(Boolean).join(', '), pageSize: 3 }), cache: 'no-store', signal,
    })
    if (!response.ok) return null
    const data = await response.json() as { places?: (Candidate & { types?: string[] })[] }
    const area = (data.places ?? []).find(candidate => candidate.photos?.length && candidate.types?.some(type => AREA_TYPES.includes(type)))
    return await photoOf(area, headers, signal, [town, country].filter(Boolean).join(', '))
  } catch { return null }
}

// Google's address for a place, for places that already have their own photos (so skip the photo lookup).
export async function findPlaceAddress(placeId: string, apiKey: string) {
  try {
    const response = await fetch(`https://places.googleapis.com/v1/places/${encodeURIComponent(placeId)}`, {
      headers: { 'X-Goog-Api-Key': apiKey, 'X-Goog-FieldMask': 'formattedAddress' }, cache: 'no-store', signal: AbortSignal.timeout(8000),
    })
    if (!response.ok) return null
    return ((await response.json()) as { formattedAddress?: string }).formattedAddress?.slice(0, 500) || null
  } catch { return null }
}

// Where a Google place is (and its address), for filing a newly added place under the right destination.
export async function findPlaceLocation(placeId: string, apiKey: string) {
  try {
    const response = await fetch(`https://places.googleapis.com/v1/places/${encodeURIComponent(placeId)}`, {
      headers: { 'X-Goog-Api-Key': apiKey, 'X-Goog-FieldMask': 'location,formattedAddress' }, cache: 'no-store', signal: AbortSignal.timeout(6000),
    })
    if (!response.ok) return null
    const data = (await response.json()) as { location?: { latitude?: number; longitude?: number }; formattedAddress?: string }
    if (typeof data.location?.latitude !== 'number' || typeof data.location?.longitude !== 'number') return null
    return { lat: data.location.latitude, lng: data.location.longitude, address: data.formattedAddress?.slice(0, 500) || null }
  } catch { return null }
}
