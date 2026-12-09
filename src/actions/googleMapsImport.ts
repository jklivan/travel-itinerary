'use server'

import { randomUUID } from 'node:crypto'
import { auth } from '@/auth'
import { actingUserId } from '@/lib/actingUser'
import { prisma } from '@/lib/prisma'
import { canEdit } from '@/lib/tripAccess'
import { startPlan } from '@/actions/planning'
import { importIntoPlan } from '@/actions/planImport'
import type { ImportedPlace } from '@/lib/planImport'
import type { LocatedPlace, TakeoutPlace } from '@/lib/googleTakeout'

// A Google Maps saved list (app/plan/google-maps, from lib/googleTakeout) into Postcard, in two steps: each place
// found on Google (by its name, near where it was saved or the place the list is named after), then each trip the list
// makes (one, or one per city for a list across several: lib/googleTakeout splitTakeoutList) saved as a private trip,
// its places under their towns, with the notes and stars they gave them.
const key = () => process.env.GOOGLE_PLACES_API_KEY ?? process.env.GOOGLE_PLACES_API ?? ''
const BATCH = 100
type Found = { name: string; types: string[]; town: string; country: string }
type Component = { longText?: string; types?: string[] }

async function find(query: string, near?: { lat: number; lng: number }, radius = 30_000): Promise<(Found & { location?: { lat: number; lng: number } }) | null> {
  const response = await fetch('https://places.googleapis.com/v1/places:searchText', {
    method: 'POST', signal: AbortSignal.timeout(10_000),
    headers: { 'Content-Type': 'application/json', 'X-Goog-Api-Key': key(), 'X-Goog-FieldMask': 'places.displayName,places.types,places.addressComponents,places.location' },
    body: JSON.stringify({ textQuery: query, pageSize: 1, languageCode: 'en', ...(near ? { locationBias: { circle: { center: { latitude: near.lat, longitude: near.lng }, radius } } } : {}) }),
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

// Step 1: a list's places found on Google (100 at a time), with their towns, and whether the list is named after a
// place ("Paris", "Italy 2023"), which keeps it as one trip (lib/googleTakeout splitTakeoutList).
export async function findGoogleMapsPlaces(input: { list: string; places: TakeoutPlace[] }): Promise<{ located?: LocatedPlace[]; missed?: string[]; listIsPlace?: boolean; error?: string }> {
  const userId = actingUserId() ?? (await auth())?.user?.id
  if (!userId) return { error: 'Please sign in.' }
  if (!key()) return { error: 'Finding places on Google isn’t set up.' }
  const list = typeof input?.list === 'string' ? input.list.trim().slice(0, 160) : ''
  const places = Array.isArray(input?.places) ? input.places.filter(place => place && typeof place.name === 'string' && place.name.trim()).slice(0, BATCH) : []
  if (!list || !places.length) return { error: 'Choose a list with places in it.' }
  // The list's name as a place: years and words like "trip" taken off ("Italy trip 2023" → Italy).
  const listPlace = await find(list.replace(/\b(19|20)\d{2}\b|\b(trip|vacation|holiday|honeymoon|weekend|favou?rites?|places|spots|eats|food|restaurants|to go|want to go)\b/gi, ' ').replace(/\s+/g, ' ').trim() || list)
  const listIsPlace = !!listPlace && listPlace.types.some(type => /^(locality|country|administrative_area_level_\d|colloquial_area|sublocality.*|neighborhood|natural_feature|archipelago|island)$/.test(type))
  const near = listIsPlace ? listPlace!.location : undefined
  const results: { place: TakeoutPlace; found: Found | null }[] = []
  for (let start = 0; start < places.length; start += 6) {
    results.push(...await Promise.all(places.slice(start, start + 6).map(async place => {
      const own = typeof place.lat === 'number' && typeof place.lng === 'number' ? { lat: place.lat, lng: place.lng } : undefined
      const query = [place.name.trim().slice(0, 200), typeof place.address === 'string' ? place.address.trim().slice(0, 200) : ''].filter(Boolean).join(', ')
      return { place, found: await find(query, own ?? near, own ? 500 : 30_000) }
    })))
  }
  // Each town's English name, looked up once on its own: addresses keep the local one (Italian addresses say Roma).
  const english = new Map<string, string>()
  for (const found of new Map(results.flatMap(({ found }) => found?.town ? [[`${found.town}|${found.country}`, found] as const] : [])).values()) {
    const town = await find(`${found.town}, ${found.country}`)
    english.set(`${found.town}|${found.country}`, town?.name && town.types.some(type => /^(locality|postal_town|administrative_area_level_\d|sublocality.*)$/.test(type)) ? town.name : found.town)
  }
  for (const result of results) if (result.found?.town) result.found.town = english.get(`${result.found.town}|${result.found.country}`) ?? result.found.town
  const stars = (value: unknown) => Number.isInteger(value) && (value as number) >= 1 && (value as number) <= 5 ? { rating: value as number } : {}
  return {
    located: results.flatMap(({ place, found }) => found?.town ? [{ name: (found.name || place.name).trim().slice(0, 240), note: typeof place.note === 'string' ? place.note.trim().slice(0, 2000) : '', ...stars(place.rating), town: found.town.slice(0, 160), country: found.country.slice(0, 160), type: typeOf(found.types) }] : []),
    missed: results.filter(result => !result.found?.town).map(result => result.place.name),
    listIsPlace,
  }
}

// Step 2: one trip's places (100 at a time): the first batch makes the private trip, named `title`, starting in the
// town most of its places are in; later batches add to it (tripId).
export async function saveGoogleMapsTrip(input: { requestId: string; tripId?: string; title: string; places: LocatedPlace[] }): Promise<{ tripId?: string; added?: number; error?: string }> {
  const userId = actingUserId() ?? (await auth())?.user?.id
  if (!userId) return { error: 'Please sign in.' }
  const title = typeof input?.title === 'string' ? input.title.trim().slice(0, 160) : ''
  const field = (value: unknown, max: number) => typeof value === 'string' ? value.trim().slice(0, max) : ''
  const places = (Array.isArray(input?.places) ? input.places : []).slice(0, BATCH).flatMap(place => {
    const name = field(place?.name, 240), town = field(place?.town, 160)
    return name && town ? [{ name, town, country: field(place.country, 160), note: field(place.note, 2000), type: ['hotel', 'food_drink', 'activity', 'transport'].includes(place.type) ? place.type : 'activity',
      rating: Number.isInteger(place.rating) && place.rating! >= 1 && place.rating! <= 5 ? place.rating! : null }] : []
  })
  if (!title || !places.length || typeof input.requestId !== 'string' || !/^[a-f0-9-]{36}$/.test(input.requestId)) return { error: 'Nothing to add.' }
  if (input.tripId && !await prisma.itinerary.findFirst({ where: { id: input.tripId, ...canEdit(userId) }, select: { id: true } })) return { error: 'That trip is unavailable.' }
  let tripId = input.tripId
  if (!tripId) {
    const towns = new Map<string, number>()
    for (const place of places) towns.set(place.town, (towns.get(place.town) ?? 0) + 1)
    const start = [...towns.entries()].sort((a, b) => b[1] - a[1])[0][0]
    const form = new FormData()
    // Every field the new-trip form sends, even empty ones (no dates, who it's for left to them).
    for (const name of ['audience', 'startDate', 'endDate']) form.set(name, '')
    form.set('title', title); form.set('destination', start); form.set('clientId', randomUUID()); form.set('format', 'guide')
    const made = await startPlan(form)
    if (made.error || !made.id) return { error: made.error ?? 'Couldn’t make the trip.' }
    tripId = made.id
    // Its first stop gets its country now, so the places there go under it rather than a second "Paris".
    const country = places.find(place => place.town === start)?.country
    if (country) await prisma.destination.updateMany({ where: { itineraryId: tripId, name: start, country: null }, data: { country } })
  }
  const imported: ImportedPlace[] = places.map(place => ({ name: place.name, destination: place.town, country: place.country, type: place.type, notes: place.note,
    day: null, rating: place.rating, mealType: '', date: null, time: null, endDate: null, endTime: null, nights: null }))
  const result = await importIntoPlan(tripId, input.requestId, imported)
  if (result.error) return { tripId, error: result.error }
  return { tripId, added: imported.length }
}
