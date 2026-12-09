'use server'

import { TAGS } from '@/lib/tags'

import { auth } from '@/auth'
import { actingUserId } from '@/lib/actingUser'
import { prisma } from '@/lib/prisma'
import { isDate, isTime } from '@/lib/placeDates'
import { fetchStockPhoto } from '@/lib/stockPhoto'
import { revalidatePath } from 'next/cache'
import { after } from 'next/server'
import { pickPlanDestination, samePlanDestination } from '@/lib/planPlaceIdentity'
import { planDestinationFor } from '@/lib/planDestinationMatch'
import { findPlaceLocation } from '@/lib/placePhoto'
import { PRIVATE_TAG } from '@/lib/privateTransport'
import { insertIntoDay } from '@/lib/dayOrder'
import { AUDIENCE_IDS } from '@/lib/audience'
import { estimateBudget } from '@/lib/estimateBudget'
import { nextAiFold } from '@/lib/aiTidy'
import { moveDestinationInto } from '@/lib/moveDestination'
import { formatCoverFocus, parseCoverFocus } from '@/lib/coverFocus'
import { eventPhotos } from '@/lib/eventPhotos'
import { canEdit } from '@/lib/tripAccess'
import type { Prisma } from '@/generated/prisma/client'
import { fileUnderDestination, type DestinationQuestion } from '@/lib/fileUnderDestination'
import { fillDestinationCountries, locateDestinations } from '@/lib/locateDestinations'
import { locateTripPlaces } from '@/lib/locatePlaces'
import { scheduleTripPublishedNotifications } from '@/lib/tripPublishedNotifications'
import { releaseLater } from '@/lib/photoCleanup'

type Result = { error?: string; success?: boolean; id?: string; chooseDestination?: DestinationQuestion }
class InputError extends Error {}

const unavailable = 'This trip is unavailable or belongs to another account.'
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
// "When to go": known month names only, in calendar order.
function bestMonths(value: unknown) {
  return Array.isArray(value) ? MONTHS.filter(month => value.includes(month)) : []
}
function text(form: FormData, key: string, max: number) {
  const value = form.get(key)
  if (typeof value !== 'string' || value.length > max) throw new InputError(`Please check ${key}.`)
  return value.trim()
}
function dates(form: FormData) {
  const start = text(form, 'startDate', 10)
  const end = text(form, 'endDate', 10)
  if (!start && !end) return { datesFlexible: true, startDate: new Date('2000-01-01T00:00:00Z'), endDate: new Date('2000-01-01T00:00:00Z') }
  const valid = (value: string) => /^\d{4}-\d{2}-\d{2}$/.test(value) && Number.isFinite(Date.parse(value)) && new Date(value).toISOString().slice(0, 10) === value
  if (!valid(start) || !valid(end) || end < start) throw new InputError('Choose a start and end date, with the end after the start, or leave both blank.')
  return { datesFlexible: false, startDate: new Date(start), endDate: new Date(end) }
}
// Hotels: nights booked (1–60), or nothing.
function nightsFrom(form: FormData) {
  const nights = Number(form.get('nights'))
  return form.has('nights') && Number.isInteger(nights) && nights >= 1 && nights <= 60 ? nights : null
}

function duration(form: FormData) {
  if (!form.has('durationDays')) return null
  const raw = text(form, 'durationDays', 8)
  if (!raw) return null
  const value = Number(raw)
  if (!Number.isInteger(value) || value < 1 || value > 10000) throw new InputError('Enter a positive whole number of days.')
  return value
}
function refresh(id: string, userId: string) {
  // Map spots for any places that don't have one yet (new, renamed or copied places), after the response is sent.
  after(() => locateTripPlaces(id).catch(() => {}))
  for (const path of ['/', '/plan', `/plan/${id}`, `/itinerary/${id}`, `/user/${userId}`, '/trips', '/explore']) revalidatePath(path)
}
function stringList(form: FormData, key: string, limit: number, maxLength: number) {
  if (!form.has(key)) return [] as string[]
  let values: unknown
  try { values = JSON.parse(text(form, key, 100000)) } catch { throw new InputError(`Please check ${key}.`) }
  if (!Array.isArray(values) || values.length > limit || values.some(value => typeof value !== 'string' || value.length > maxLength)) throw new InputError(`Please check ${key}.`)
  return values as string[]
}
// New places on a day go where they make sense (flights, then the car or transfer, the hotel, then meals; see
// lib/dayOrder) without moving the day's other places, which may have been put in order by hand.
async function slotIntoDay(tx: Prisma.TransactionClient, tripId: string, day: number, addedIds: string[]) {
  if (!addedIds.length) return
  const trip = await tx.itinerary.findUnique({ where: { id: tripId }, select: { durationDays: true } })
  const items = await tx.destItem.findMany({ where: { destination: { itineraryId: tripId }, dayIndex: day }, orderBy: { order: 'asc' }, select: { id: true, name: true, type: true, time: true, mealType: true } })
  const added = new Set(addedIds)
  const ordered = insertIntoDay(items.filter(item => !added.has(item.id)), items.filter(item => added.has(item.id)), { day, lastDay: Math.max(trip?.durationDays ?? day, day) })
  await Promise.all(ordered.map((item, order) => tx.destItem.update({ where: { id: item.id }, data: { order } })))
}
const MEAL_TYPES = ['breakfast', 'lunch', 'dinner', 'drinks', 'coffee', 'dessert', 'bakery']
function message(error: unknown) {
  // Logged so a "it won't save" report can be traced (the reason, never the person's content).
  console.warn('[planning] refused:', error instanceof InputError ? error.message : error instanceof Error ? error.message : 'unknown error')
  return { error: error instanceof InputError ? error.message : 'Could not save. Your changes are still here; please try again.' }
}

export async function startPlan(form: FormData): Promise<Result> {
  const userId = actingUserId() ?? (await auth())?.user?.id
  if (!userId) return { error: 'Please sign in to start planning.' }
  try {
    const title = text(form, 'title', 160)
    const destination = text(form, 'destination', 160)
    const audience = text(form, 'audience', 20) || 'family'
    if (!AUDIENCE_IDS.includes(audience)) throw new InputError('Choose who the trip is for.')
    const id = text(form, 'clientId', 50)
    if (!/^[a-f0-9-]{36}$/.test(id)) return { error: 'Please reload and try again.' }
    if (!title && !destination) return { error: 'Enter a trip name or destination to get started.' }
    const requested = String(form.get('format') ?? 'itinerary')
    if (!['guide', 'day-trip', 'itinerary', 'auto'].includes(requested)) throw new InputError('Choose a trip format.')
    const dateFields = dates(form)
    // More stops on the trip, besides the first destination.
    let extra: string[] = []
    try { const parsed = JSON.parse(String(form.get('moreDestinations') ?? '[]')); if (Array.isArray(parsed)) extra = [...new Set(parsed.filter((name): name is string => typeof name === 'string').map(name => name.trim().slice(0, 160)).filter(name => name && name !== destination))].slice(0, 9) } catch { extra = [] }
    if (!destination) extra = []
    // Days in each stop (day-by-day plans): the trip length becomes their total when it isn't given.
    let stopDays: (number | null)[] = []
    try { const parsed = JSON.parse(String(form.get('destinationDays') ?? '[]')); if (Array.isArray(parsed)) stopDays = parsed.slice(0, 10).map(value => { const days = Number(value); return Number.isInteger(days) && days >= 1 && days <= 365 ? days : null }) } catch { stopDays = [] }
    const stopTotal = stopDays.reduce<number>((sum, days) => sum + (days ?? 0), 0)
    // "auto" (the new-plan form): a number of days or dates make it day by day (one day: a day trip); neither, a list of ideas.
    const length = Math.max(duration(form) ?? 0, stopTotal, dateFields.datesFlexible ? 0 : Math.round((dateFields.endDate.getTime() - dateFields.startDate.getTime()) / 864e5) + 1)
    const format = requested !== 'auto' ? requested : !length ? 'guide' : length === 1 ? 'day-trip' : 'itinerary'
    // Reusing this ID makes a retry safe even if the first response was lost.
    const existing = await prisma.itinerary.findUnique({ where: { id }, select: { userId: true } })
    if (existing) return existing.userId === userId ? { id } : { error: unavailable }
    await prisma.itinerary.create({ data: {
      id, userId, title: title || `Trip to ${destination}`, audience, visibility: 'draft', isPlan: true, ...dateFields,
      postType: String(format),
      durationDays: format === 'guide' ? null : format === 'day-trip' ? 1 : length || null,
      tags: format === 'day-trip' ? ['day-trip'] : [],
      destinations: { create: [destination || 'Destination to decide', ...extra].map((name, order) => ({ name, order, days: format === 'itinerary' ? stopDays[order] ?? null : null })) },
    } })
    // Map positions for the destinations, so places added later go under the nearest one.
    after(() => Promise.all([locateDestinations(id), fillDestinationCountries(id)]).catch(() => {}))
    refresh(id, userId)
    return { id }
  } catch (error) { return message(error) }
}

// The planner's "Dates" switch: set just the start date; the end date follows from the trip's length.
export async function setPlanStartDate(id: string, start: string): Promise<Result> {
  const userId = actingUserId() ?? (await auth())?.user?.id
  if (!userId) return { error: 'Please sign in.' }
  if (typeof start !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(start) || !Number.isFinite(Date.parse(start)) || new Date(start).toISOString().slice(0, 10) !== start) return { error: 'Choose a start date.' }
  try {
    const trip = await prisma.itinerary.findFirst({ where: { id, ...canEdit(userId) }, select: { durationDays: true } })
    if (!trip) return { error: unavailable }
    const startDate = new Date(start), endDate = new Date(start)
    endDate.setUTCDate(endDate.getUTCDate() + Math.max(1, trip.durationDays ?? 1) - 1)
    await prisma.itinerary.updateMany({ where: { id, ...canEdit(userId) }, data: { datesFlexible: false, startDate, endDate } })
    refresh(id, userId)
    return { success: true }
  } catch (error) { return message(error) }
}

// The trip's dates moved (same days, new start): places whose date is their day's date move with it, by the same number
// of days, end dates too. A booking on some other date (one waiting for a date check) stays where it is.
async function moveDatesWithTrip(tx: Prisma.TransactionClient, tripId: string, before: { datesFlexible: boolean; startDate: Date }, after: { datesFlexible: boolean; startDate: Date }) {
  const shift = Math.round((after.startDate.getTime() - before.startDate.getTime()) / 86_400_000)
  if (before.datesFlexible || after.datesFlexible || !shift) return
  const items = await tx.destItem.findMany({ where: { destination: { itineraryId: tripId }, date: { not: null }, dayIndex: { not: null } }, select: { id: true, date: true, endDate: true, dayIndex: true } })
  const onDay = (date: Date, day: number) => [day - 1, day].some(offset => date.getTime() === before.startDate.getTime() + offset * 86_400_000)
  for (const item of items) if (onDay(item.date!, item.dayIndex!)) await tx.destItem.update({ where: { id: item.id }, data: {
    date: new Date(item.date!.getTime() + shift * 86_400_000), ...(item.endDate ? { endDate: new Date(item.endDate.getTime() + shift * 86_400_000) } : {}),
  } })
}

export async function savePlanDetails(id: string, form: FormData): Promise<Result> {
  const userId = actingUserId() ?? (await auth())?.user?.id
  if (!userId) return { error: 'Please sign in.' }
  try {
    const title = text(form, 'title', 160)
    if (!title) return { error: 'Give your trip a name.' }
    const audience = text(form, 'audience', 20)
    if (!AUDIENCE_IDS.includes(audience)) return { error: 'Choose a trip type.' }
    // Whole-trip notes & tips and When to go are only changed when the form sends them.
    const extra: { notes?: string | null; bestMonths?: string[]; budget?: number | null; tripRating?: number | null; tags?: string[] } = {}
    if (form.has('notes')) extra.notes = text(form, 'notes', 8000) || null
    // Budget, overall rating and tags (also chosen when posting) are changed only when the form sends them.
    const oneToFive = (key: string) => { const value = Number(form.get(key)); return Number.isInteger(value) && value >= 1 && value <= 5 ? value : null }
    if (form.has('budget')) extra.budget = oneToFive('budget')
    if (form.has('tripRating')) extra.tripRating = oneToFive('tripRating')
    // Days in each destination, as { destinationId: days }; a trip that needs more days than it has grows to fit.
    if (form.has('destinationDays')) {
      let wanted: Record<string, unknown> = {}
      try { const parsed = JSON.parse(String(form.get('destinationDays'))); if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) wanted = parsed } catch { wanted = {} }
      const destinations = await prisma.destination.findMany({ where: { itineraryId: id, itinerary: canEdit(userId) }, select: { id: true } })
      for (const destination of destinations) if (destination.id in wanted) {
        const value = Number(wanted[destination.id])
        await prisma.destination.update({ where: { id: destination.id }, data: { days: Number.isInteger(value) && value >= 1 && value <= 365 ? value : null } })
      }
    }
    if (form.has('tags')) {
      let chosen: string[] = []
      try { const parsed = JSON.parse(String(form.get('tags'))); if (Array.isArray(parsed)) chosen = parsed.filter((tag): tag is string => typeof tag === 'string' && TAGS.some(known => known.id === tag && tag !== 'day-trip')) } catch { chosen = [] }
      // Day trip follows the trip type, so it stays if the trip had it.
      const current = await prisma.itinerary.findFirst({ where: { id, ...canEdit(userId) }, select: { tags: true } })
      extra.tags = [...new Set([...(current?.tags.includes('day-trip') ? ['day-trip'] : []), ...chosen])].slice(0, 20)
    }
    if (form.has('bestMonths')) { try { extra.bestMonths = bestMonths(JSON.parse(String(form.get('bestMonths')))) } catch { extra.bestMonths = [] } }
    // Trip type, as when posting: a day trip has the Day trip tag.
    let kind: { postType?: string; durationDays?: number | null } = form.has('durationDays') ? { durationDays: duration(form) } : {}
    if (form.has('postType')) {
      const postType = text(form, 'postType', 20)
      if (!['guide', 'day-trip', 'itinerary'].includes(postType)) throw new InputError('Choose a trip type.')
      const length = form.has('durationDays') ? duration(form) : null
      // A day trip is one day (two if they say so); otherwise the number of days entered stands.
      kind = { postType, durationDays: postType === 'day-trip' ? (length === 2 ? 2 : 1) : length }
      const current = extra.tags ?? (await prisma.itinerary.findFirst({ where: { id, ...canEdit(userId) }, select: { tags: true } }))?.tags ?? []
      extra.tags = postType === 'day-trip' ? [...new Set(['day-trip', ...current])].slice(0, 20) : current.filter(tag => tag !== 'day-trip')
    }
    const when = dates(form)
    const result = await prisma.$transaction(async tx => {
      const before = await tx.itinerary.findFirst({ where: { id, ...canEdit(userId) }, select: { datesFlexible: true, startDate: true } })
      const updated = await tx.itinerary.updateMany({ where: { id, ...canEdit(userId) }, data: { title, audience, ...when, ...kind, ...extra } })
      if (updated.count && before) await moveDatesWithTrip(tx, id, before, when)
      return updated
    })
    if (!result.count) return { error: unavailable }
    refresh(id, userId)
    return { success: true }
  } catch (error) { return message(error) }
}

// The planner's "How many days is your trip?" prompt: sets the length (one day makes it a day trip).
export async function setPlanDays(id: string, days: number): Promise<Result> {
  const userId = actingUserId() ?? (await auth())?.user?.id
  if (!userId) return { error: 'Please sign in.' }
  if (!Number.isInteger(days) || days < 1 || days > 365) return { error: 'Enter a number of days from 1 to 365.' }
  try {
    const trip = await prisma.itinerary.findFirst({ where: { id, ...canEdit(userId) }, select: { tags: true } })
    if (!trip) return { error: unavailable }
    const tags = days === 1 ? [...new Set([...trip.tags, 'day-trip'])] : trip.tags.filter(tag => tag !== 'day-trip')
    await prisma.itinerary.updateMany({ where: { id, ...canEdit(userId) }, data: { durationDays: days, postType: days === 1 ? 'day-trip' : 'itinerary', tags } })
    refresh(id, userId)
    return { success: true }
  } catch { return { error: 'Could not save. Please try again.' } }
}

// Plan with AI: the length the chat settled (without dates), for a trip that doesn't have one yet.
export async function setPlanDaysIfMissing(id: string, days: number): Promise<Result> {
  const userId = actingUserId() ?? (await auth())?.user?.id
  if (!userId) return { error: 'Please sign in.' }
  if (!Number.isInteger(days) || days < 1 || days > 365) return { error: 'Enter a number of days from 1 to 365.' }
  const trip = await prisma.itinerary.findFirst({ where: { id, ...canEdit(userId) }, select: { durationDays: true, destinations: { select: { items: { where: { dayIndex: { not: null } }, select: { id: true }, take: 1 } } } } })
  if (!trip) return { error: unavailable }
  if (trip.durationDays || trip.destinations.some(d => d.items.length)) return { success: true }
  return setPlanDays(id, days)
}

// Removes one day from a day-by-day trip: its places become unscheduled and later days move up one.
export async function deletePlanDay(id: string, day: number): Promise<Result> {
  const userId = actingUserId() ?? (await auth())?.user?.id
  if (!userId) return { error: 'Please sign in.' }
  if (!Number.isInteger(day) || day < 1 || day > 365) return { error: 'Choose a day to delete.' }
  try {
    const trip = await prisma.itinerary.findFirst({ where: { id, ...canEdit(userId) }, select: { durationDays: true, tags: true, destinations: { select: { items: { select: { id: true, type: true, dayIndex: true } } } } } })
    if (!trip) return { error: unavailable }
    if (!trip.durationDays || trip.durationDays <= 1 || day > trip.durationDays) return { error: 'A trip needs at least one day.' }
    const updates: { id: string; dayIndex: number | null }[] = []
    for (const destination of trip.destinations) {
      // Older trips count days from 0; the planner shows them from 1. Save the new days from 1.
      const offset = destination.items.some(item => item.type !== 'hotel' && item.dayIndex === 0) ? 1 : 0
      for (const item of destination.items) {
        if (item.dayIndex === null) continue
        const shown = item.dayIndex + offset
        const next = shown === day ? null : shown > day ? shown - 1 : shown
        if (next !== item.dayIndex) updates.push({ id: item.id, dayIndex: next })
      }
    }
    const days = trip.durationDays - 1
    const tags = days === 1 ? [...new Set([...trip.tags, 'day-trip'])] : trip.tags.filter(tag => tag !== 'day-trip')
    await prisma.$transaction([
      ...updates.map(update => prisma.destItem.update({ where: { id: update.id }, data: { dayIndex: update.dayIndex } })),
      prisma.itinerary.updateMany({ where: { id, ...canEdit(userId) }, data: { durationDays: days, postType: days === 1 ? 'day-trip' : 'itinerary', tags } }),
    ])
    refresh(id, userId)
    return { success: true }
  } catch { return { error: 'Could not delete this day. Please try again.' } }
}

// Day chips: put one place on a day. A day past the trip's length makes the trip longer to fit it.
export async function setPlaceDay(itemId: string, day: number | null): Promise<Result> {
  const userId = actingUserId() ?? (await auth())?.user?.id
  if (!userId) return { error: 'Please sign in.' }
  if (day !== null && (!Number.isInteger(day) || day < 1 || day > 365)) return { error: 'Choose a day.' }
  try {
    const owned = { id: itemId, destination: { itinerary: canEdit(userId) } }
    const item = await prisma.destItem.findFirst({ where: owned, select: { destinationId: true, destination: { select: { itinerary: { select: { id: true, durationDays: true, tags: true } } } } } })
    if (!item) return { error: unavailable }
    const trip = item.destination.itinerary
    await prisma.$transaction(async tx => {
      // Older trips count days from 0; move them to count from 1 first, as the planner shows them.
      const zeroBased = await tx.destItem.count({ where: { destinationId: item.destinationId, dayIndex: 0, type: { not: 'hotel' } } })
      if (zeroBased) await tx.destItem.updateMany({ where: { destinationId: item.destinationId, dayIndex: { not: null } }, data: { dayIndex: { increment: 1 } } })
      await tx.destItem.updateMany({ where: owned, data: { dayIndex: day } })
      if (day !== null) await slotIntoDay(tx, trip.id, day, [itemId])
      if (day !== null && trip.durationDays && day > trip.durationDays) await tx.itinerary.updateMany({ where: { id: trip.id, ...canEdit(userId) }, data: { durationDays: day, postType: 'itinerary', tags: trip.tags.filter(tag => tag !== 'day-trip') } })
    })
    refresh(trip.id, userId)
    return { success: true }
  } catch { return { error: 'Could not move this place. Please try again.' } }
}

// Dragging a place onto another day (components/SortableDay): it goes on that day in the order it was dropped, and on a
// trip with dates its date moves with it (a hotel's check-out too, keeping its nights), so the card doesn't show one
// day under another. `order`: the day's places in their new order. Returns where it was, for Undo.
export type PlaceDayBefore = { day: number | null; date: string | null; endDate: string | null }
export async function movePlaceToDay(tripId: string, itemId: string, day: number, order: string[]): Promise<Result & { before?: PlaceDayBefore; date?: string | null }> {
  const userId = actingUserId() ?? (await auth())?.user?.id
  if (!userId) return { error: 'Please sign in.' }
  if (!Number.isInteger(day) || day < 1 || day > 365 || !Array.isArray(order) || !order.includes(itemId) || order.length > 200 || order.some(id => typeof id !== 'string') || new Set(order).size !== order.length) return { error: 'Could not move this place.' }
  try {
    const trip = await prisma.itinerary.findFirst({ where: { id: tripId, ...canEdit(userId) }, select: { durationDays: true, datesFlexible: true, startDate: true } })
    if (!trip || (trip.durationDays && day > trip.durationDays)) return { error: unavailable }
    const item = await prisma.destItem.findFirst({ where: { id: itemId, destination: { itineraryId: tripId } }, select: { destinationId: true, dayIndex: true, date: true, endDate: true } })
    if (!item || await prisma.destItem.count({ where: { id: { in: order }, destination: { itineraryId: tripId } } }) !== order.length) return { error: unavailable }
    const iso = (value: Date | null) => value ? value.toISOString().slice(0, 10) : null
    const zeroBased = await prisma.destItem.count({ where: { destinationId: item.destinationId, dayIndex: 0, type: { not: 'hotel' } } })
    const before: PlaceDayBefore = { day: item.dayIndex === null ? null : item.dayIndex + (zeroBased ? 1 : 0), date: iso(item.date), endDate: iso(item.endDate) }
    // The day's date on a dated trip; a place with a date takes it (its end date moves by as many days).
    const dayDate = trip.datesFlexible ? null : new Date(trip.startDate.getTime() + (day - 1) * 86_400_000)
    const shift = dayDate && item.date ? Math.round((dayDate.getTime() - item.date.getTime()) / 86_400_000) : 0
    const dates = shift ? { date: dayDate!, ...(item.endDate ? { endDate: new Date(item.endDate.getTime() + shift * 86_400_000) } : {}) } : {}
    await prisma.$transaction(async tx => {
      if (zeroBased) await tx.destItem.updateMany({ where: { destinationId: item.destinationId, dayIndex: { not: null } }, data: { dayIndex: { increment: 1 } } })
      await tx.destItem.update({ where: { id: itemId }, data: { dayIndex: day, ...dates } })
      await Promise.all(order.map((id, index) => tx.destItem.update({ where: { id }, data: { order: index } })))
    })
    refresh(tripId, userId)
    return { success: true, before, date: shift ? iso(dayDate) : before.date }
  } catch { return { error: 'Could not move this place. Please try again.' } }
}

// Undo for a drag onto another day: the place goes back to its day and dates, slotted into that day.
export async function undoPlaceMove(tripId: string, itemId: string, before: PlaceDayBefore): Promise<Result> {
  const userId = actingUserId() ?? (await auth())?.user?.id
  if (!userId) return { error: 'Please sign in.' }
  if (!before || (before.day !== null && (!Number.isInteger(before.day) || before.day < 1 || before.day > 365)) || [before.date, before.endDate].some(value => value !== null && !isDate(value))) return { error: 'Could not undo.' }
  try {
    const owned = { id: itemId, destination: { itinerary: { id: tripId, ...canEdit(userId) } } }
    if (!await prisma.destItem.count({ where: owned })) return { error: unavailable }
    const toDate = (value: string | null) => value ? new Date(`${value}T00:00:00Z`) : null
    await prisma.$transaction(async tx => {
      await tx.destItem.updateMany({ where: owned, data: { dayIndex: before.day, date: toDate(before.date), endDate: toDate(before.endDate) } })
      if (before.day !== null) await slotIntoDay(tx, tripId, before.day, [itemId])
    })
    refresh(tripId, userId)
    return { success: true }
  } catch { return { error: 'Could not undo. Please try again.' } }
}

// Day by day: a place's time ("19:30", or null to clear). The day's timed places then sit in time order, in the
// slots timed places already had, so untimed places keep their spots.
export async function setPlaceTime(itemId: string, time: string | null): Promise<Result> {
  const userId = actingUserId() ?? (await auth())?.user?.id
  if (!userId) return { error: 'Please sign in.' }
  if (time !== null && !isTime(time)) return { error: 'Choose a valid time.' }
  try {
    const item = await prisma.destItem.findFirst({ where: { id: itemId, destination: { itinerary: canEdit(userId) } }, select: { dayIndex: true, destination: { select: { itineraryId: true } } } })
    if (!item) return { error: unavailable }
    const tripId = item.destination.itineraryId
    await prisma.$transaction(async tx => {
      await tx.destItem.update({ where: { id: itemId }, data: { time } })
      if (item.dayIndex === null) return
      const day = await tx.destItem.findMany({ where: { destination: { itineraryId: tripId }, dayIndex: item.dayIndex }, orderBy: { order: 'asc' }, select: { id: true, time: true, order: true } })
      const timed = day.filter(place => place.time).sort((a, b) => a.time!.localeCompare(b.time!))
      let next = 0
      const ordered = day.map(place => place.time ? timed[next++] : place)
      await Promise.all(ordered.map((place, order) => tx.destItem.update({ where: { id: place.id }, data: { order } })))
    })
    refresh(tripId, userId)
    return { success: true }
  } catch { return { error: 'Could not save the time. Please try again.' } }
}

// Day by day: drag places into a new order within a day. The ids are that day's places, top to bottom.
export async function setDayOrder(tripId: string, itemIds: string[]): Promise<Result> {
  const userId = actingUserId() ?? (await auth())?.user?.id
  if (!userId) return { error: 'Please sign in.' }
  if (!Array.isArray(itemIds) || !itemIds.length || itemIds.length > 200 || itemIds.some(id => typeof id !== 'string') || new Set(itemIds).size !== itemIds.length) return { error: 'Could not reorder.' }
  try {
    const owned = await prisma.destItem.count({ where: { id: { in: itemIds }, destination: { itinerary: { id: tripId, ...canEdit(userId) } } } })
    if (owned !== itemIds.length) return { error: unavailable }
    await prisma.$transaction(itemIds.map((id, order) => prisma.destItem.update({ where: { id }, data: { order } })))
    refresh(tripId, userId)
    return { success: true }
  } catch { return { error: 'Could not reorder. Please try again.' } }
}

// "Organize with AI" → Apply: puts each listed place on its day. Only places still unscheduled move.
// `replan`: the plan covers every place (Re-plan my days), so places already on a day move too.
export async function applyDayPlan(tripId: string, assignments: { id: string; day: number }[], replan = false): Promise<Result> {
  const userId = actingUserId() ?? (await auth())?.user?.id
  if (!userId) return { error: 'Please sign in.' }
  if (!Array.isArray(assignments) || assignments.length > 500 || assignments.some(a => !a || typeof a.id !== 'string' || a.id.length > 100 || !Number.isInteger(a.day) || a.day < 1 || a.day > 365)) return { error: 'Please try organizing again.' }
  try {
    const trip = await prisma.itinerary.findFirst({ where: { id: tripId, ...canEdit(userId) }, select: { durationDays: true, destinations: { select: { id: true, items: { select: { id: true, type: true, dayIndex: true } } } } } })
    if (!trip) return { error: unavailable }
    const days = trip.durationDays ?? 0
    await prisma.$transaction(async tx => {
      for (const destination of trip.destinations) {
        const moving = assignments.filter(a => a.day <= days && destination.items.some(item => item.id === a.id && (replan || item.dayIndex === null)))
        if (!moving.length) continue
        // Older trips count days from 0; move them to count from 1 first, as the planner shows them.
        if (destination.items.some(item => item.type !== 'hotel' && item.dayIndex === 0)) await tx.destItem.updateMany({ where: { destinationId: destination.id, dayIndex: { not: null } }, data: { dayIndex: { increment: 1 } } })
        for (const a of moving) await tx.destItem.updateMany({ where: { id: a.id, destinationId: destination.id, ...(replan ? {} : { dayIndex: null }) }, data: { dayIndex: a.day } })
      }
      // Each day the plan filled, in a sensible order (a re-plan sorts the whole day).
      for (const day of new Set(assignments.map(a => a.day))) await slotIntoDay(tx, tripId, day, assignments.filter(a => a.day === day).map(a => a.id))
    })
    refresh(tripId, userId)
    return { success: true }
  } catch { return { error: 'Could not apply the plan. Please try again.' } }
}

// Choose a trip's cover photo: one of its own trip or place photos (null goes back to the first photo).
// focus: how the cover is framed (lib/coverFocus). Choosing a different photo without one starts it centred again.
export async function setTripCover(id: string, url: string | null, focus?: string | null): Promise<Result> {
  const userId = actingUserId() ?? (await auth())?.user?.id
  if (!userId) return { error: 'Please sign in.' }
  try {
    const trip = await prisma.itinerary.findFirst({ where: { id, ...canEdit(userId) }, select: { photos: { select: { url: true } }, destinations: { select: { items: { select: { photoUrl: true, photoUrls: true } } } } } })
    if (!trip) return { error: unavailable }
    const own = new Set([...trip.photos.map(photo => photo.url), ...trip.destinations.flatMap(d => d.items.flatMap(item => [...item.photoUrls, ...(item.photoUrl ? [item.photoUrl] : [])]))])
    if (url !== null && (typeof url !== 'string' || !own.has(url))) return { error: 'Choose one of this trip’s photos.' }
    const framing = typeof focus === 'string' ? formatCoverFocus(parseCoverFocus(focus)) : null
    if (focus !== undefined && focus !== null && typeof focus !== 'string') return { error: 'Please try again.' }
    await prisma.itinerary.updateMany({ where: { id, ...canEdit(userId) }, data: { coverPhoto: url, coverFocus: url ? framing : null } })
    refresh(id, userId)
    return { success: true }
  } catch { return { error: 'Could not save the cover photo. Please try again.' } }
}

// Takes a photo off the whole trip: its trip photos, every place it's on, and the cover if it was the cover (the trip
// then shows its next photo). The file is deleted once nothing else (a postcard, another trip) uses it.
export async function removeTripPhoto(id: string, url: string): Promise<Result> {
  const userId = actingUserId() ?? (await auth())?.user?.id
  if (!userId) return { error: 'Please sign in.' }
  if (typeof url !== 'string' || !url) return { error: 'Choose a photo to remove.' }
  try {
    const trip = await prisma.itinerary.findFirst({ where: { id, ...canEdit(userId) }, select: { coverPhoto: true, destinations: { select: { items: { where: { OR: [{ photoUrl: url }, { photoUrls: { has: url } }] }, select: { id: true, photoUrl: true, photoUrls: true } } } } } })
    if (!trip) return { error: unavailable }
    const items = trip.destinations.flatMap(d => d.items)
    await prisma.$transaction([
      prisma.photo.deleteMany({ where: { itineraryId: id, url } }),
      ...items.map(item => {
        const photos = eventPhotos(item.photoUrls, item.photoUrl).filter(photo => photo !== url)
        return prisma.destItem.update({ where: { id: item.id }, data: { photoUrls: photos, photoUrl: photos[0] ?? null } })
      }),
      ...(trip.coverPhoto === url ? [prisma.itinerary.updateMany({ where: { id, ...canEdit(userId) }, data: { coverPhoto: null, coverFocus: null } })] : []),
    ])
    releaseLater([url])
    refresh(id, userId)
    return { success: true }
  } catch { return { error: 'Could not remove that photo. Please try again.' } }
}

export async function addPlanPlace(id: string, form: FormData): Promise<Result> {
  const userId = actingUserId() ?? (await auth())?.user?.id
  if (!userId) return { error: 'Please sign in.' }
  try {
    const name = text(form, 'name', 240)
    const placeId = form.has('placeId') ? text(form, 'placeId', 512) || null : undefined
    const type = text(form, 'type', 20)
    const destinationName = text(form, 'destination', 160)
    const destinationId = form.has('destinationId') ? text(form, 'destinationId', 60) : ''
    const notes = text(form, 'notes', 8000)
    const clientId = text(form, 'clientId', 50)
    const status = form.has('status') ? text(form, 'status', 20) : 'considering'
    if (!['considering', 'booked', 'visited'].includes(status)) throw new InputError('Choose a valid place status.')
    const rating = Number(form.get('rating') ?? 0)
    if (!Number.isInteger(rating) || rating < 0 || rating > 5) throw new InputError('Choose a rating from 1 to 5, or leave it blank.')
    const mealType = form.has('mealType') ? text(form, 'mealType', 100) : ''
    if (mealType && mealType.split(',').some(value => !MEAL_TYPES.includes(value))) throw new InputError('Choose a meal type from the available tags.')
    const tags = stringList(form, 'tags', 40, 100)
    const photoUrls = stringList(form, 'photos', 20, 4096)
    if (photoUrls.some(url => !/^(https:\/\/|\/(?!\/))/.test(url))) throw new InputError('Please choose valid photos.')

    if (!name || !destinationName || !['hotel', 'food_drink', 'activity', 'transport'].includes(type) || !/^[a-f0-9-]{36}$/.test(clientId)) return { error: 'Enter a place name and destination.' }
    const day = text(form, 'day', 4)
    if (day && (!/^\d+$/.test(day) || Number(day) < 1 || Number(day) > 365)) return { error: 'Choose a day from 1 to 365, or leave it unscheduled.' }
    // Where it is, when it wasn't added under a particular destination: so a place near your hotel joins that stay
    // instead of starting a new destination for its own neighbourhood (Google's town for it).
    const key = process.env.GOOGLE_PLACES_API_KEY ?? process.env.GOOGLE_PLACES_API
    const location = placeId && !destinationId && key ? await findPlaceLocation(placeId, key) : null
    await prisma.$transaction(async tx => {
      const trip = await tx.itinerary.findFirst({ where: { id, ...canEdit(userId) }, select: { id: true } })
      if (!trip) throw new InputError(unavailable)
      const existing = await tx.destItem.findUnique({ where: { id: clientId }, select: { destination: { select: { itineraryId: true } } } })
      if (existing) {
        if (existing.destination.itineraryId !== id) throw new InputError(unavailable)
        return
      }
      const destinations = await tx.destination.findMany({ where: { itineraryId: id }, orderBy: { order: 'asc' }, include: { items: { where: { lat: { not: null } }, select: { lat: true, lng: true, type: true }, take: 50 } } })
      let dest: { id: string } | null | undefined = pickPlanDestination(destinations, { id: destinationId, name: destinationName })
      if (!dest && location) dest = planDestinationFor(destinations, { type, lat: location.lat, lng: location.lng, address: location.address, destination: { name: destinationName } })
      if (!dest) dest = await tx.destination.create({ data: { itineraryId: id, name: destinationName, order: await tx.destination.count({ where: { itineraryId: id } }) } })
      // Transport can be kept private on its own (the form's "Keep private" box); other places are always shown.
      const privateTransport = type === 'transport' && form.get('privateTransport') === '1'
      const last = await tx.destItem.aggregate({ where: { destinationId: dest.id }, _max: { order: true, groupIndex: true } })
      const zeroBased = await tx.destItem.count({ where: { destinationId: dest.id, dayIndex: 0, type: { not: 'hotel' } } })
      if (zeroBased) await tx.destItem.updateMany({ where: { destinationId: dest.id, dayIndex: { not: null } }, data: { dayIndex: { increment: 1 } } })
      await tx.destItem.create({ data: { id: clientId, addedById: userId, destinationId: dest.id, name, type, placeId: placeId ?? null, ...(location ? { lat: location.lat, lng: location.lng, address: location.address } : {}), ...(form.get('source') === 'ai' ? { sourceKind: 'ai' } : {}), notes: notes || null,
        rating: rating || null, planningStatus: status, mealType: type === 'food_drink' ? mealType || null : null, tags: privateTransport ? [...tags, PRIVATE_TAG] : tags, photoUrls, photoUrl: photoUrls[0] ?? null,
        dayIndex: day ? Number(day) : null, nights: type === 'hotel' ? nightsFrom(form) : null,
        order: (last._max.order ?? -1) + 1, groupIndex: type === 'hotel' ? (last._max.groupIndex ?? -1) + 1 : 0,
      } })
      if (day) await slotIntoDay(tx, id, Number(day), [clientId])
    })
    refresh(id, userId)
    return { success: true }
  } catch (error) { return message(error) }
}

export async function editPlanPlace(itemId: string, form: FormData): Promise<Result> {
  const userId = actingUserId() ?? (await auth())?.user?.id
  if (!userId) return { error: 'Please sign in.' }
  try {
    const name = text(form, 'name', 240)
    const placeId = form.has('placeId') ? text(form, 'placeId', 512) || null : undefined
    const notes = text(form, 'notes', 8000)
    const status = text(form, 'status', 20)
    const rating = form.has('rating') ? Number(form.get('rating')) : undefined
    if (rating !== undefined && (!Number.isInteger(rating) || rating < 0 || rating > 5)) throw new InputError('Choose a rating from 1 to 5, or leave it blank.')
    const day = text(form, 'day', 4)
    // The rest match the trip editor's fields; each is only changed when the form sends it.
    const extra: { guide?: string | null; bookingDetails?: string | null; date?: Date | null; endDate?: Date | null; time?: string | null; endTime?: string | null; nights?: number | null; type?: string; groupIndex?: number; mealType?: string | null; tags?: string[]; alternative?: string | null; description?: string | null; link?: string | null; address?: string | null; photoUrls?: string[]; photoUrl?: string | null } = {}
    // Hotels: nights booked from the hotel's day. Only changed when the form sends it.
    if (form.has('nights')) { const nights = Number(form.get('nights')); extra.nights = Number.isInteger(nights) && nights >= 1 && nights <= 60 ? nights : null }
    // Category can be corrected (e.g. a restaurant posted as an activity from a snapshot).
    const nextType = form.has('category') ? text(form, 'category', 20) : ''
    const nextDestination = form.has('destination') ? text(form, 'destination', 160) : ''
    const nextDestinationId = form.has('destinationId') ? text(form, 'destinationId', 60) : ''
    if (nextType && !['hotel', 'food_drink', 'activity', 'transport'].includes(nextType)) throw new InputError('Choose a category.')
    if (form.has('mealType')) {
      const mealType = text(form, 'mealType', 100)
      if (mealType && mealType.split(',').some(value => !MEAL_TYPES.includes(value))) throw new InputError('Choose a meal type from the available tags.')
      extra.mealType = mealType || null
    }
    if (form.has('tags')) extra.tags = stringList(form, 'tags', 200, 100).slice(0, 40)
    if (form.has('alternative')) extra.alternative = text(form, 'alternative', 240) || null
    if (form.has('description')) extra.description = text(form, 'description', 8000) || null
    if (form.has('address')) extra.address = text(form, 'address', 500) || null
    if (form.has('bookingDetails')) extra.bookingDetails = text(form, 'bookingDetails', 2000) || null
    if (form.has('guide')) extra.guide = text(form, 'guide', 200) || null
    if (form.has('link')) {
      // A link saved without its https:// (www.example.com) gets one rather than blocking the save.
      const raw = text(form, 'link', 2048)
      const link = raw && !/^[a-z][a-z0-9+.-]*:/i.test(raw) ? `https://${raw}` : raw
      if (link && !/^https?:\/\//i.test(link)) throw new InputError('Enter a website link starting with http:// or https://.')
      extra.link = link || null
    }
    // The booking's date and time ("" clears them). Only changed when the form sends them.
    for (const key of ['date', 'endDate'] as const) if (form.has(key)) {
      const value = text(form, key, 10)
      if (value && !isDate(value)) throw new InputError('Choose a valid date.')
      extra[key] = value ? new Date(`${value}T00:00:00Z`) : null
    }
    for (const key of ['time', 'endTime'] as const) if (form.has(key)) {
      const value = text(form, key, 5)
      if (value && !isTime(value)) throw new InputError('Choose a valid time.')
      extra[key] = value || null
    }
    if (form.has('photos')) {
      const photoUrls = stringList(form, 'photos', 200, 4096).slice(0, 40)
      if (photoUrls.some(url => !/^(https:\/\/|\/(?!\/))/.test(url))) throw new InputError('Please choose valid photos.')
      extra.photoUrls = photoUrls; extra.photoUrl = photoUrls[0] ?? null
    }
    if (!name || !['considering', 'booked', 'visited'].includes(status)) return { error: 'Enter a place name and choose a status.' }
    if (day && (!/^\d+$/.test(day) || Number(day) < 1 || Number(day) > 365)) return { error: 'Choose a day from 1 to 365, or leave it unscheduled.' }
    const owned = { id: itemId, destination: { itinerary: canEdit(userId) } }
    const item = await prisma.destItem.findFirst({ where: owned, select: { name: true, type: true, placeId: true, destinationId: true, photoUrl: true, photoUrls: true, takes: { where: { userId }, select: { photoUrls: true } }, destination: { select: { itineraryId: true, name: true, country: true, itinerary: { select: { userId: true } } } } } })
    if (!item) return { error: unavailable }
    // Someone who joined a group trip: their stars and photos go to their own take on the place, and the creator's
    // booking details (which they don't see) are left alone.
    const creator = item.destination.itinerary?.userId
    const member = !!creator && creator !== userId
    const take = member ? { ...(rating === undefined ? {} : { rating: rating || null }), ...(extra.photoUrls ? { photoUrls: extra.photoUrls } : {}) } : null
    if (member) { delete extra.photoUrls; delete extra.photoUrl; delete extra.bookingDetails }
    if (nextType && nextType !== item.type) {
      extra.type = nextType
      // Hotels each get their own stay group; meal types only apply to restaurants.
      if (nextType === 'hotel') { const last = await prisma.destItem.aggregate({ where: { destinationId: item.destinationId }, _max: { groupIndex: true } }); extra.groupIndex = (last._max.groupIndex ?? -1) + 1 } else extra.groupIndex = 0
      if (nextType !== 'food_drink') extra.mealType = null
    }
    const nextPlaceId = placeId === undefined ? (name === item.name ? item.placeId : null) : placeId
    const identityChanged = nextPlaceId !== item.placeId || name !== item.name
    await prisma.$transaction(async tx => {
      // Moving to another destination: the one picked, an existing one with that name, or a new one at the end of the trip.
      let moveTo: { destinationId: string; order: number; groupIndex?: number } | null = null
      const tripId = item.destination.itineraryId
      const destinations = nextDestination || nextDestinationId ? await tx.destination.findMany({ where: { itineraryId: tripId }, orderBy: { order: 'asc' } }) : []
      const picked = destinations.length ? pickPlanDestination(destinations, { id: nextDestinationId, name: nextDestination }) : null
      if ((picked && picked.id !== item.destinationId) || (!picked && nextDestination)) {
        const target = picked ?? await tx.destination.create({ data: { itineraryId: tripId, name: nextDestination, order: Math.max(-1, ...destinations.map(d => d.order)) + 1 } })
        const last = await tx.destItem.aggregate({ where: { destinationId: target.id }, _max: { order: true, groupIndex: true } })
        moveTo = { destinationId: target.id, order: (last._max.order ?? -1) + 1, ...((extra.type ?? item.type) === 'hotel' ? { groupIndex: (last._max.groupIndex ?? -1) + 1 } : {}) }
      }
      for (const destinationId of new Set([item.destinationId, moveTo?.destinationId].filter((id): id is string => !!id))) {
        const zeroBased = await tx.destItem.count({ where: { destinationId, dayIndex: 0, type: { not: 'hotel' } } })
        if (zeroBased) await tx.destItem.updateMany({ where: { destinationId, dayIndex: { not: null } }, data: { dayIndex: { increment: 1 } } })
      }
      const result = await tx.destItem.updateMany({ where: owned, data: { name, placeId: nextPlaceId, ...(identityChanged ? { lat: null, lng: null, address: null, link: null, description: null } : {}), ...extra, ...(moveTo ?? {}), notes: notes || null, ...(rating === undefined || member ? {} : { rating: rating || null }), planningStatus: status, dayIndex: day ? Number(day) : null } })
      if (!result.count) throw new InputError(unavailable)
      if (take && Object.keys(take).length) await tx.placeTake.upsert({ where: { itemId_userId: { itemId, userId } }, create: { itemId, userId, ...take }, update: take })
      // Snapshots of this place show its corrected category too.
      if (extra.type) await tx.story.updateMany({ where: { sourceItemId: itemId, userId }, data: { type: extra.type } })
      // The destination it left goes away once it's empty, unless it has its own notes.
      if (moveTo) await tx.destination.deleteMany({ where: { id: item.destinationId, notes: null, items: { none: {} } } })
    })
    // Photos taken off the place (or off their own take on it) go once nothing else uses them.
    if (form.has('photos')) releaseLater([item.photoUrl, ...item.photoUrls, ...item.takes.flatMap(take => take.photoUrls)])
    refresh(item.destination.itineraryId, userId)
    return { success: true }
  } catch (error) { return message(error) }
}

type PublishFormat = 'guide' | 'day-trip' | 'itinerary'
type PublishDetails = { budget?: number; tripRating?: number; tags?: string[]; bestMonths?: string[]; audience?: string }
// The post type, duration, budget, rating and tags a plan gets when posted; also saved ahead of time
// so the preview shows the trip exactly as it will be posted.
function publishFields(format: PublishFormat, details: PublishDetails, durationDays: number | null) {
  const budget = details.budget && details.budget >= 1 && details.budget <= 5 ? Math.floor(details.budget) : null
  const tripRating = details.tripRating && details.tripRating >= 1 && details.tripRating <= 5 ? Math.floor(details.tripRating) : null
  const tags = Array.isArray(details.tags) ? [...new Set(details.tags.filter(tag => typeof tag === 'string').slice(0, 20))] : []
  return { postType: format, durationDays: format === 'day-trip' ? 1 : format === 'guide' ? null : durationDays, budget, tripRating, tags: format === 'day-trip' ? [...new Set(['day-trip', ...tags])] : tags,
    ...(details.bestMonths === undefined ? {} : { bestMonths: bestMonths(details.bestMonths) }),
    ...(typeof details.audience === 'string' && AUDIENCE_IDS.includes(details.audience) ? { audience: details.audience } : {}) }
}

// "A few more details" → Continue: save the details on the still-private plan, before previewing it.
export async function savePublishDetails(id: string, format: PublishFormat = 'itinerary', details: PublishDetails = {}): Promise<Result> {
  const userId = actingUserId() ?? (await auth())?.user?.id
  if (!userId) return { error: 'Please sign in.' }
  if (!['guide', 'day-trip', 'itinerary'].includes(format)) return { error: 'Choose a trip type.' }
  try {
    const trip = await prisma.itinerary.findFirst({ where: { id, userId, visibility: 'draft', destinations: { some: { items: { some: {} } } } }, select: { durationDays: true } })
    if (!trip) return { error: 'Add at least one place before posting your trip.' }
    await prisma.itinerary.updateMany({ where: { id, userId, visibility: 'draft' }, data: publishFields(format, details, trip.durationDays) })
    refresh(id, userId)
    return { success: true }
  } catch { return { error: 'Could not save these details. Please try again.' } }
}

export async function sharePlan(id: string, format: PublishFormat = 'itinerary', details: PublishDetails = {}): Promise<Result> {
  const userId = actingUserId() ?? (await auth())?.user?.id
  if (!userId) return { error: 'Please sign in.' }
  try {
    const trip = await prisma.itinerary.findFirst({ where: { id, userId, destinations: { some: { items: { some: {} } } } }, select: { id: true, durationDays: true } })
    if (!trip) return { error: 'Add at least one place before sharing your trip.' }
    const result = await prisma.itinerary.updateMany({ where: { id, userId, visibility: 'draft' }, data: { visibility: 'public', publishedAt: new Date(), ...publishFields(format, details, trip.durationDays) } })
    if (result.count) {
      scheduleTripPublishedNotifications(id)
      // Every destination gets its country, so Explore's Destinations lists the trip (#213).
      after(() => fillDestinationCountries(id).catch(() => {}))
      // No budget chosen: the AI estimates one from the hotels and restaurants, so the card shows its $ guide.
      if (!publishFields(format, details, trip.durationDays).budget) after(async () => {
        try {
          const posted = await prisma.itinerary.findUnique({ where: { id }, select: { title: true, budget: true, destinations: { select: { name: true, country: true, items: { select: { type: true, name: true } } } } } })
          if (!posted || posted.budget) return
          const budget = await estimateBudget(posted.title, posted.destinations)
          if (budget) await prisma.itinerary.updateMany({ where: { id, budget: null }, data: { budget } })
        } catch { /* the card just has no $ guide */ }
      })
      // No photos at all: a stock photo of the destination, so the trip's card isn't a blank colour.
      after(async () => {
        try {
          const posted = await prisma.itinerary.findUnique({ where: { id }, select: { photos: { take: 1, select: { id: true } }, destinations: { orderBy: { order: 'asc' }, select: { name: true, country: true } } } })
          const destination = posted?.destinations.find(d => d.name !== 'Destination to decide')
          if (!posted || posted.photos.length || !destination) return
          const url = await fetchStockPhoto(`${destination.name}${destination.country ? ` ${destination.country}` : ''} travel`)
          if (url) await prisma.photo.create({ data: { url, isStock: true, itineraryId: id } })
        } catch { /* the card's own fallback covers it */ }
      })
    }
    refresh(id, userId)
    return { success: true }
  } catch { return { error: 'Could not share your trip. Please try again.' } }
}

// Editing a destination heading in the planner: change it, move its places into another destination (which
// removes it), or remove it (with its places, if any). A trip always keeps at least one destination.
async function ownedDestination(tx: Prisma.TransactionClient, userId: string, tripId: string, destinationId: string) {
  const destination = await tx.destination.findFirst({ where: { id: destinationId, itineraryId: tripId, itinerary: canEdit(userId) }, select: { id: true, days: true } })
  if (!destination) throw new InputError(unavailable)
  return destination
}

export async function renamePlanDestination(tripId: string, destinationId: string, name: string): Promise<Result> {
  const userId = actingUserId() ?? (await auth())?.user?.id
  if (!userId) return { error: 'Please sign in.' }
  const next = typeof name === 'string' ? name.trim() : ''
  if (!next || next.length > 160) return { error: 'Enter a destination.' }
  try {
    await prisma.$transaction(async tx => {
      const from = await ownedDestination(tx, userId, tripId, destinationId)
      // A trip still called by its first destination ("Trip to University of Michigan main hospital, …") follows the new name.
      const current = await tx.destination.findUnique({ where: { id: destinationId }, select: { name: true } })
      if (current) await tx.itinerary.updateMany({ where: { id: tripId, ...canEdit(userId), title: `Trip to ${current.name}` }, data: { title: `Trip to ${next}` } })
      // The trip already has this destination ("Ann Arbor" and "Ann Arbor, MI, USA"): its places join that one.
      const others = await tx.destination.findMany({ where: { itineraryId: tripId, id: { not: destinationId } }, select: { id: true, name: true, country: true, days: true } })
      const same = others.find(other => other.name.trim().toLowerCase() === next.toLowerCase()) ?? others.find(other => other.name !== 'Destination to decide' && samePlanDestination(other, { name: next }))
      if (same) { await moveDestinationInto(tx, from, same); return }
      // The new name carries its own region and country, so the old country goes.
      await tx.destination.update({ where: { id: destinationId }, data: { name: next, country: null, lat: null, lng: null } })
    }, { timeout: 30000 })
    refresh(tripId, userId)
    return { success: true }
  } catch (error) { return message(error) }
}


// After Plan with AI adds its picks: fold the stops it made on its own into the trip, so the planner doesn't ask.
export async function tidyAiPlaces(tripId: string): Promise<Result> {
  const userId = actingUserId() ?? (await auth())?.user?.id
  if (!userId) return { error: 'Please sign in.' }
  try {
    await prisma.$transaction(async tx => {
      const trip = await tx.itinerary.findFirst({ where: { id: tripId, ...canEdit(userId) }, select: { id: true } })
      if (!trip) throw new InputError(unavailable)
      for (let step = 0; step < 20; step++) {
        const destinations = await tx.destination.findMany({ where: { itineraryId: tripId }, select: { id: true, name: true, country: true, lat: true, lng: true, order: true, days: true,
          items: { select: { lat: true, lng: true, type: true, sourceKind: true } } } })
        const fold = nextAiFold(destinations)
        if (!fold) break
        await moveDestinationInto(tx, fold.from, fold.into)
      }
    }, { timeout: 30000 })
    refresh(tripId, userId)
    return { success: true }
  } catch (error) { return message(error) }
}

export async function mergePlanDestination(tripId: string, fromId: string, intoId: string): Promise<Result> {
  const userId = actingUserId() ?? (await auth())?.user?.id
  if (!userId) return { error: 'Please sign in.' }
  if (fromId === intoId) return { error: 'Choose a different destination.' }
  try {
    await prisma.$transaction(async tx => {
      const from = await ownedDestination(tx, userId, tripId, fromId)
      const into = await ownedDestination(tx, userId, tripId, intoId)
      await moveDestinationInto(tx, from, into)
    }, { timeout: 30000 })
    refresh(tripId, userId)
    return { success: true }
  } catch (error) { return message(error) }
}

// withPlaces: also delete its places (the planner asks first). Without it, only an empty destination is removed.
export async function removePlanDestination(tripId: string, destinationId: string, withPlaces = false): Promise<Result> {
  const userId = actingUserId() ?? (await auth())?.user?.id
  if (!userId) return { error: 'Please sign in.' }
  let photos: (string | null)[] = []
  try {
    await prisma.$transaction(async tx => {
      await ownedDestination(tx, userId, tripId, destinationId)
      if (await tx.destination.count({ where: { itineraryId: tripId } }) <= 1) throw new InputError('A trip needs at least one destination. Change it instead.')
      if (!withPlaces && await tx.destItem.count({ where: { destinationId } })) throw new InputError('Move or remove its places first.')
      const items = await tx.destItem.findMany({ where: { destinationId }, select: { photoUrl: true, photoUrls: true, takes: { select: { photoUrls: true } } } })
      photos = items.flatMap(item => [item.photoUrl, ...item.photoUrls, ...item.takes.flatMap(take => take.photoUrls)])
      await tx.destination.delete({ where: { id: destinationId } })
    })
    releaseLater(photos)
    refresh(tripId, userId)
    return { success: true }
  } catch (error) { return message(error) }
}

export async function removePlanPlace(itemId: string): Promise<Result> {
  const userId = actingUserId() ?? (await auth())?.user?.id
  if (!userId) return { error: 'Please sign in.' }
  try {
    const owned = { id: itemId, destination: { itinerary: canEdit(userId) } }
    const item = await prisma.destItem.findFirst({ where: owned, omit: { bookingDetails: false }, include: { takes: { omit: { id: true, itemId: true, updatedAt: true } }, destination: { select: { itineraryId: true } } } })
    if (!item) return { error: unavailable }
    const { destination, takes, ...place } = item
    await prisma.$transaction(async tx => {
      // Every trip keeps what's deleted (with everyone's own stars and photos on it), so it can be brought back
      // (Deleted on the trip page, or "undo" by text).
      await tx.deletedPlace.create({ data: { itineraryId: destination.itineraryId, destinationId: place.destinationId, deletedById: userId, data: JSON.parse(JSON.stringify({ place, takes })) } })
      await tx.destItem.deleteMany({ where: owned })
    })
    // The photos are kept with the deleted place (for undo), so they stay until that goes too.
    releaseLater([place.photoUrl, ...place.photoUrls, ...takes.flatMap(take => take.photoUrls)])
    refresh(destination.itineraryId, userId)
    return { success: true }
  } catch { return { error: 'Could not remove this place. Please try again.' } }
}

// A trip's Deleted folder: places deleted from it, newest first.
export async function deletedPlaces(tripId: string) {
  const userId = actingUserId() ?? (await auth())?.user?.id
  if (!userId) return []
  const rows = await prisma.deletedPlace.findMany({ where: { itinerary: { id: tripId, ...canEdit(userId) } }, orderBy: { deletedAt: 'desc' }, take: 100, select: { id: true, data: true, deletedAt: true, deletedBy: { select: { id: true, name: true } } } })
  return rows.map(row => { const place = (row.data as { place?: { name?: string; type?: string } }).place ?? {}; return { id: row.id, name: place.name ?? 'A place', type: place.type ?? 'activity', deletedAt: row.deletedAt.toISOString(), by: row.deletedBy.id === userId ? 'You' : row.deletedBy.name } })
}

// Bring a deleted place back where it was (or into the trip's first destination if that's gone), with everyone's
// own stars and photos on it.
export async function restoreDeletedPlace(deletedId: string): Promise<Result> {
  const userId = actingUserId() ?? (await auth())?.user?.id
  if (!userId) return { error: 'Please sign in.' }
  try {
    const row = await prisma.deletedPlace.findFirst({ where: { id: deletedId, itinerary: canEdit(userId) }, select: { id: true, itineraryId: true, destinationId: true, data: true } })
    if (!row) return { error: 'That place can’t be restored any more.' }
    const { place, takes = [] } = row.data as { place: Prisma.DestItemUncheckedCreateInput & { id: string }; takes?: { userId: string; rating: number | null; notes: string | null; photoUrls: string[] }[] }
    await prisma.$transaction(async tx => {
      const home = (row.destinationId && await tx.destination.findFirst({ where: { id: row.destinationId, itineraryId: row.itineraryId }, select: { id: true } }))
        || await tx.destination.findFirst({ where: { itineraryId: row.itineraryId }, orderBy: { order: 'asc' }, select: { id: true } })
      if (!home) throw new InputError('Add a destination to this trip first.')
      const taken = await tx.destItem.findUnique({ where: { id: place.id }, select: { id: true } })
      // Links to a trip or person that's gone since are dropped.
      if (place.sourceItineraryId && !await tx.itinerary.count({ where: { id: place.sourceItineraryId } })) place.sourceItineraryId = null
      for (const key of ['sourceUserId', 'addedById'] as const) if (place[key] && !await tx.user.count({ where: { id: place[key] as string } })) place[key] = null
      const created = await tx.destItem.create({ data: { ...place, id: taken ? undefined : place.id, destinationId: home.id, date: place.date ? new Date(place.date as string) : null, endDate: place.endDate ? new Date(place.endDate as string) : null } })
      if (takes.length) await tx.placeTake.createMany({ data: takes.map(take => ({ ...take, itemId: created.id })), skipDuplicates: true })
      await tx.deletedPlace.delete({ where: { id: row.id } })
    })
    refresh(row.itineraryId, userId)
    return { success: true }
  } catch (error) { return message(error) }
}

// Private plans offered by the Post button, newest first, with how many places each has.
export async function plansForPosting() {
  const userId = actingUserId() ?? (await auth())?.user?.id
  if (!userId) return { error: 'Please sign in to post a trip.', plans: [] }
  const trips = await prisma.itinerary.findMany({ where: { userId, visibility: 'draft' }, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    select: { id: true, title: true, isPlan: true, destinations: { select: { _count: { select: { items: true } } } } } })
  return { plans: trips.map(trip => ({ id: trip.id, title: trip.title || 'Untitled trip', isPlan: trip.isPlan, places: trip.destinations.reduce((sum, destination) => sum + destination._count.items, 0) })) }
}

export async function plansForSaving() {
  const userId = actingUserId() ?? (await auth())?.user?.id
  if (!userId) return { error: 'Please sign in to save a place.', trips: [] }
  const trips = await prisma.itinerary.findMany({ where: { isPlan: true, ...canEdit(userId) }, select: { id: true, title: true }, orderBy: { createdAt: 'desc' } })
  return { trips }
}

// destination: the answer to "Which destination?" when the place doesn't clearly belong to one of the plan's.
export async function copyPlaceToPlan(sourceId: string, planId: string, clientId: string, destination?: string): Promise<Result> {
  const userId = actingUserId() ?? (await auth())?.user?.id
  if (!userId) return { error: 'Please sign in.' }
  if (!/^[a-f0-9-]{36}$/.test(clientId) || (destination !== undefined && (typeof destination !== 'string' || destination.length > 100))) return { error: 'Please reload and try again.' }
  try {
    if (await prisma.itinerary.count({ where: { id: planId, ...canEdit(userId) } })) await locateDestinations(planId)
    const question = await prisma.$transaction(async tx => {
      const plan = await tx.itinerary.findFirst({ where: { id: planId, ...canEdit(userId), isPlan: true }, select: { id: true } })
      if (!plan) throw new InputError(unavailable)
      const source = await tx.destItem.findFirst({ where: { id: sourceId, destination: { itinerary: { visibility: 'public' } } }, include: { destination: { include: { itinerary: { select: { userId: true } } } } } })
      if (!source) throw new InputError('This place is no longer available.')
      const existing = await tx.destItem.findUnique({ where: { id: clientId }, select: { destination: { select: { itineraryId: true } } } })
      if (existing) {
        if (existing.destination.itineraryId !== planId) throw new InputError(unavailable)
        return
      }
      const filed = await fileUnderDestination(tx, planId, source, destination)
      if ('ask' in filed) return filed.ask
      const last = await tx.destItem.aggregate({ where: { destinationId: filed.id }, _max: { order: true, groupIndex: true } })
      await tx.destItem.create({ data: { id: clientId, addedById: userId, destinationId: filed.id, name: source.name, type: source.type,
        address: source.address, link: source.link, placeId: source.placeId, lat: source.lat, lng: source.lng,
        order: (last._max.order ?? -1) + 1, groupIndex: source.type === 'hotel' ? (last._max.groupIndex ?? -1) + 1 : 0,
        sourceKind: 'trip', sourceItineraryId: source.destination.itineraryId, sourceUserId: source.destination.itinerary.userId,
        // Personal notes, photos, ratings and day assignments stay with their author.
      } })
    })
    if (question) return { chooseDestination: question }
    refresh(planId, userId)
    return { success: true }
  } catch (error) { return message(error) }
}

// "Keep private" on one transport place (a flight, a transfer): only its owner sees it; it isn't shown when the trip
// is posted. Each one is set on its own, so some can be shown while others stay private.
export async function setPlacePrivate(itemId: string, on: boolean): Promise<Result> {
  const userId = actingUserId() ?? (await auth())?.user?.id
  if (!userId) return { error: 'Please sign in.' }
  if (typeof itemId !== 'string' || typeof on !== 'boolean') return { error: 'Please try again.' }
  try {
    const item = await prisma.destItem.findFirst({ where: { id: itemId, type: 'transport', destination: { itinerary: canEdit(userId) } }, select: { tags: true, destination: { select: { itineraryId: true } } } })
    if (!item) return { error: unavailable }
    await prisma.destItem.update({ where: { id: itemId }, data: { tags: on ? [...new Set([...item.tags, PRIVATE_TAG])] : item.tags.filter(tag => tag !== PRIVATE_TAG) } })
    refresh(item.destination.itineraryId, userId)
    return { success: true }
  } catch { return { error: 'Could not save. Please try again.' } }
}

// A trip from Plan with AI picks up the dates settled in the chat, but only when it has none yet (dates the person
// set on the trip are never replaced). Its length follows the dates when it had no length either.
export async function setPlanDatesIfMissing(id: string, start: string, end: string): Promise<Result> {
  const userId = actingUserId() ?? (await auth())?.user?.id
  if (!userId) return { error: 'Please sign in.' }
  const form = new FormData(); form.set('startDate', typeof start === 'string' ? start : ''); form.set('endDate', typeof end === 'string' ? end : '')
  try {
    const parsed = dates(form)
    if (parsed.datesFlexible) return { error: 'Choose dates.' }
    const length = Math.round((parsed.endDate.getTime() - parsed.startDate.getTime()) / 864e5) + 1
    const trip = await prisma.itinerary.findFirst({ where: { id, ...canEdit(userId) }, select: { datesFlexible: true, durationDays: true } })
    if (!trip) return { error: unavailable }
    if (!trip.datesFlexible) return { success: true }
    await prisma.itinerary.updateMany({ where: { id, ...canEdit(userId), datesFlexible: true }, data: { ...parsed, ...(trip.durationDays ? {} : { durationDays: length }) } })
    refresh(id, userId)
    return { success: true }
  } catch (error) { return message(error) }
}
