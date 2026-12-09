'use server'

import { randomUUID } from 'node:crypto'
import { auth } from '@/auth'
import { actingUserId } from '@/lib/actingUser'
import { prisma } from '@/lib/prisma'
import { canEdit } from '@/lib/tripAccess'
import { startPlan } from '@/actions/planning'
import { importIntoPlan } from '@/actions/planImport'
import type { ImportedPlace } from '@/lib/planImport'
import type { TakeoutPlace } from '@/lib/googleTakeout'

// A Google Maps saved list (app/plan/google-maps, from lib/googleTakeout) into Postcard: each place found on Google
// (by its name, near where it was saved or the place the list is named after), then the list becomes a private trip
// named after it, its places under their towns, with the notes and stars they gave them. Big lists come in batches:
// the first makes the trip, the rest add to it (tripId).
const key = () => process.env.GOOGLE_PLACES_API_KEY ?? process.env.GOOGLE_PLACES_API ?? ''
const BATCH = 100
type Found = { name: string; types: string[]; town: string; country: string }
type Component = { longText?: string; types?: string[] }

async function find(query: string, near?: { lat: number; lng: number }, radius = 30_000): Promise<(Found & { location?: { lat: number; lng: number } }) | null> {
  const response = await fetch('https://places.googleapis.com/v1/places:searchText', {
    method: 'POST', signal: AbortSignal.timeout(10_000),
    headers: { 'Content-Type': 'application/json', 'X-Goog-Api-Key': key(), 'X-Goog-FieldMask': 'places.displayName,places.types,places.addressComponents,places.location' },
    body: JSON.stringify({ textQuery: query, pageSize: 1, ...(near ? { locationBias: { circle: { center: { latitude: near.lat, longitude: near.lng }, radius } } } : {}) }),
  }).catch(() => null)
  if (!response?.ok) return null
  const place = ((await response.json()) as { places?: { displayName?: { text?: string }; types?: string[]; addressComponents?: Component[]; location?: { latitude: number; longitude: number } }[] }).places?.[0]
  if (!place) return null
  const part = (...kinds: string[]) => kinds.map(kind => place.addressComponents?.find(component => component.types?.includes(kind))?.longText).find(Boolean) ?? ''
  return { name: place.displayName?.text ?? '', types: place.types ?? [], town: part('locality', 'postal_town', 'administrative_area_level_3', 'administrative_area_level_2', 'administrative_area_level_1'),
    country: part('country'), location: place.location ? { lat: place.location.latitude, lng: place.location.longitude } : undefined }
}

const typeOf = (types: string[]) => types.includes('lodging') ? 'hotel'
  : types.some(type => /restaurant|cafe|bar|bakery|food|meal_|coffee|pub|wine|ice_cream|dessert|deli/.test(type)) ? 'food_drink'
  : types.some(type => /airport|train_station|transit|bus_station|ferry|car_rental/.test(type)) ? 'transport' : 'activity'

export async function importGoogleMapsList(input: { requestId: string; tripId?: string; list: string; places: TakeoutPlace[] }): Promise<{ tripId?: string; added?: number; missed?: string[]; error?: string }> {
  const userId = actingUserId() ?? (await auth())?.user?.id
  if (!userId) return { error: 'Please sign in.' }
  if (!key()) return { error: 'Finding places on Google isn’t set up.' }
  const list = typeof input?.list === 'string' ? input.list.trim().slice(0, 160) : ''
  const places = Array.isArray(input?.places) ? input.places.filter(place => place && typeof place.name === 'string' && place.name.trim()).slice(0, BATCH) : []
  if (!list || !places.length || typeof input.requestId !== 'string' || !/^[a-f0-9-]{36}$/.test(input.requestId)) return { error: 'Choose a list with places in it.' }
  if (input.tripId && !await prisma.itinerary.findFirst({ where: { id: input.tripId, ...canEdit(userId) }, select: { id: true } })) return { error: 'That trip is unavailable.' }

  // Lists are often named after a place ("Paris", "Italy 2023"): there, a place saved without a position is looked for.
  const listPlace = places.some(place => place.lat === undefined) ? await find(list.replace(/\b(19|20)\d{2}\b/g, '').trim() || list) : null
  const near = listPlace && listPlace.types.some(type => /locality|country|administrative_area|political|natural_feature|colloquial_area/.test(type)) ? listPlace.location : undefined
  const results: ({ place: TakeoutPlace; found: Found } | { place: TakeoutPlace; found: null })[] = []
  for (let start = 0; start < places.length; start += 6) {
    results.push(...await Promise.all(places.slice(start, start + 6).map(async place => {
      const own = typeof place.lat === 'number' && typeof place.lng === 'number' ? { lat: place.lat, lng: place.lng } : undefined
      const query = [place.name.trim().slice(0, 200), typeof place.address === 'string' ? place.address.trim().slice(0, 200) : ''].filter(Boolean).join(', ')
      return { place, found: await find(query, own ?? near, own ? 500 : 30_000) }
    })))
  }
  const located = results.filter((result): result is { place: TakeoutPlace; found: Found } => !!result.found && !!result.found.town)
  const missed = results.filter(result => !result.found?.town).map(result => result.place.name)
  if (!located.length) return { error: 'None of these places could be found on Google.', missed }

  let tripId = input.tripId
  if (!tripId) {
    // Named after the list, starting in the town most of its places are in.
    const towns = new Map<string, number>()
    for (const { found } of located) towns.set(found.town, (towns.get(found.town) ?? 0) + 1)
    const form = new FormData()
    // Every field the new-trip form sends, even empty ones (no dates, who it's for left to them).
    for (const field of ['audience', 'startDate', 'endDate']) form.set(field, '')
    form.set('title', list); form.set('destination', [...towns.entries()].sort((a, b) => b[1] - a[1])[0][0]); form.set('clientId', randomUUID()); form.set('format', 'guide')
    const made = await startPlan(form)
    if (made.error || !made.id) return { error: made.error ?? 'Couldn’t make the trip.' }
    tripId = made.id
    // Its first stop gets its country now, so the places there go under it rather than a second "Paris".
    const first = located.find(({ found }) => found.town === form.get('destination'))?.found
    if (first?.country) await prisma.destination.updateMany({ where: { itineraryId: tripId, name: first.town, country: null }, data: { country: first.country } })
  }
  const rating = (value: unknown) => Number.isInteger(value) && (value as number) >= 1 && (value as number) <= 5 ? value as number : null
  const imported: ImportedPlace[] = located.map(({ place, found }) => ({
    name: (found.name || place.name).trim().slice(0, 240), destination: found.town.slice(0, 160), country: found.country.slice(0, 160), type: typeOf(found.types),
    notes: typeof place.note === 'string' ? place.note.trim().slice(0, 2000) : '', day: null, rating: rating(place.rating), mealType: '',
    date: null, time: null, endDate: null, endTime: null, nights: null,
  }))
  const result = await importIntoPlan(tripId, input.requestId, imported)
  if (result.error) return { tripId, error: result.error, missed }
  return { tripId, added: imported.length, missed }
}
