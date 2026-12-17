import { prisma } from '@/lib/prisma'
import { canEdit } from '@/lib/tripAccess'
import { insertIntoDay } from '@/lib/dayOrder'
import { actAs } from '@/lib/actingUser'
import { importIntoPlan } from '@/actions/planImport'
import { revalidatePath } from 'next/cache'
import { randomUUID } from 'node:crypto'
import { Prisma } from '@/generated/prisma/client'
import { fail, hhmm, int, ok, text, type PlannerTool } from '../types'

// Changing a trip by text (Text Postcard's thread; the chat route offers these only there): read a trip with its
// places' ids, move a place to another day or time, add a second booking at a place already in the trip, and add a
// new place on a day at a time. Each says exactly what changed, so the reply never claims more than happened.
// Works on any trip the person can edit (theirs, or one they plan with), the way the trip page does.

const DAY = 86_400_000
export const iso = (value: Date | null) => value ? value.toISOString().slice(0, 10) : null
const TYPES = ['hotel', 'food_drink', 'activity', 'transport']

export type Trip = { id: string; title: string; visibility: string; datesFlexible: boolean; startDate: Date; durationDays: number | null; userId: string; user: { name: string } }
export const tripSelect = { id: true, title: true, visibility: true, datesFlexible: true, startDate: true, durationDays: true, userId: true, user: { select: { name: true } } } as const

// A trip by its id, or by words from its title or a place in it ("Snowmass"): theirs, or one they plan with someone.
// Several match (their own Snowmass plan and the one they plan with Jen, or last year's): asks which, never guesses. Only invited to
// it, not joined yet: says to accept first (until then it isn't theirs to change).
export async function findTrip(userId: string, value: unknown): Promise<{ trip: Trip } | { error: string }> {
  const wanted = text(value, 160)
  if (!wanted) return { error: 'Say which trip.' }
  const byId = await prisma.itinerary.findFirst({ where: { id: wanted, ...canEdit(userId) }, select: tripSelect })
  if (byId) return { trip: byId }
  const named = { OR: [{ id: wanted }, { title: { contains: wanted, mode: 'insensitive' as const } }, { destinations: { some: { name: { contains: wanted, mode: 'insensitive' as const } } } }] }
  const matches = await prisma.itinerary.findMany({ where: { AND: [canEdit(userId), named] }, orderBy: { startDate: 'asc' }, take: 10, select: tripSelect })
  // Nothing with the whole phrase: every word of it in the trip's name or places ("Snowmass trip" for "Trip to Snowmass";
  // the planner's own wording missed Jen's trip, 12/17).
  if (!matches.length) {
    const words = wanted.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(word => word.length > 2 && !['trip', 'trips', 'the', 'our', 'and', 'for', 'with', 'family', 'plan'].includes(word))
    if (words.length) {
      const some = await prisma.itinerary.findMany({ where: { AND: [canEdit(userId), { OR: words.flatMap(word => [{ title: { contains: word, mode: 'insensitive' as const } }, { destinations: { some: { name: { contains: word, mode: 'insensitive' as const } } } }]) }] }, orderBy: { startDate: 'asc' }, take: 20, select: { ...tripSelect, destinations: { select: { name: true } } } })
      matches.push(...some.filter(trip => { const text = [trip.title, ...trip.destinations.map(stop => stop.name)].join(' ').toLowerCase(); return words.every(word => text.includes(word)) }))
    }
  }
  if (matches.length === 1) return { trip: matches[0] }
  // Several matches, upcoming or past, always mean asking which.
  if (matches.length > 1) return { error: `More than one trip matches "${wanted}": ${matches.map(trip => `${describeTrip(trip, userId)} (trip id ${trip.id})`).join('; ')}. Ask them which one, then use its trip id.` }
  const invited = await prisma.itinerary.findFirst({ where: { AND: [named, { members: { some: { userId, status: 'invited' } } }] }, select: { title: true, user: { select: { name: true } } } })
  if (invited) return { error: `They're invited to ${invited.user.name}'s trip "${invited.title}" but haven't joined it yet, so they can't change it. Tell them to accept the invite in the Postcard app (My Trips), then text again.` }
  return { error: 'No trip of theirs (or one they plan with someone) matches that. Ask which trip they mean.' }
}
export const describeTrip = (trip: Trip, userId: string) => `"${trip.title}"${trip.userId === userId ? '' : ` (${trip.user.name}'s trip, planned together)`}${trip.datesFlexible ? '' : `, from ${iso(trip.startDate)}`}`

const dayDate = (trip: Trip, day: number) => trip.datesFlexible ? null : new Date(trip.startDate.getTime() + (day - 1) * DAY)
export const tripUrl = (trip: Trip, origin: string) => `${origin}/${trip.visibility === 'draft' ? 'plan' : 'itinerary'}/${trip.id}`
export const dayLabel = (trip: Trip, day: number | null) => day === null ? 'Unscheduled' : `day ${day}${dayDate(trip, day) ? ` (${dayDate(trip, day)!.toUTCString().slice(0, 11)})` : ''}`

export function refresh(tripId: string, userId: string) {
  for (const path of ['/', '/plan', `/plan/${tripId}`, `/itinerary/${tripId}`, `/user/${userId}`, '/trips']) { try { revalidatePath(path) } catch { /* outside a request */ } }
}

// The day's places in a sensible order (flights, the hotel, then meals by time), with the moved or added one slotted in.
async function slotIntoDay(tx: Prisma.TransactionClient, trip: Trip, day: number, placedId: string) {
  const items = await tx.destItem.findMany({ where: { destination: { itineraryId: trip.id }, dayIndex: day }, orderBy: { order: 'asc' }, select: { id: true, name: true, type: true, time: true, mealType: true } })
  const ordered = insertIntoDay(items.filter(item => item.id !== placedId), items.filter(item => item.id === placedId), { day, lastDay: Math.max(trip.durationDays ?? day, day) })
  await Promise.all(ordered.map((item, order) => tx.destItem.update({ where: { id: item.id }, data: { order } })))
}

const placeOf = (trip: Trip, item: { id: string; name: string; type: string; dayIndex: number | null; time: string | null }) =>
  ({ place_id: item.id, name: item.name, type: item.type, day: item.dayIndex, when: dayLabel(trip, item.dayIndex), time: item.time })

export const tripPlaces: PlannerTool = {
  name: 'trip_places',
  description: 'One of the traveler\'s trips (or one they plan with) with every place in it: its place_id, day, date and time, and any booking waiting for them to confirm a different day or time. Find the trip by its id or by words from its name or a place in it ("Snowmass"). Read this before changing a trip.',
  inputSchema: { type: 'object', additionalProperties: false, required: ['trip'], properties: { trip: { type: 'string', description: 'The trip\'s id, or words from its name or destination.' } } },
  async run(input, { userId, origin }) {
    const found = await findTrip(userId, input.trip)
    if ('error' in found) return fail(found.error)
    const trip = found.trip
    const destinations = await prisma.destination.findMany({ where: { itineraryId: trip.id }, orderBy: { order: 'asc' }, select: { name: true,
      items: { where: { NOT: { tags: { has: '__option' } } }, orderBy: [{ dayIndex: 'asc' }, { order: 'asc' }], select: { id: true, name: true, type: true, dayIndex: true, time: true, notes: true, dateCheck: true } } } })
    return ok({
      trip_id: trip.id, title: trip.title, ...(trip.userId === userId ? {} : { planned_with: trip.user.name }), url: tripUrl(trip, origin), days: trip.durationDays,
      dates: trip.datesFlexible ? null : { start: iso(trip.startDate), end: iso(dayDate(trip, trip.durationDays ?? 1)) },
      places: destinations.flatMap(destination => destination.items.map(item => ({ ...placeOf(trip, item), town: destination.name,
        ...(item.notes ? { notes: item.notes.slice(0, 300) } : {}), ...(item.dateCheck ? { booking_waiting_to_confirm: item.dateCheck } : {}) }))),
    })
  },
}

export const movePlace: PlannerTool = {
  name: 'move_place',
  description: 'Moves a place already in their trip to another day, and/or sets its time (place_id from trip_places). Use it when they say a reservation or plan is on a different day or at a time. This MOVES the place: for a second booking at the same place, use add_visit instead.',
  writes: true,
  inputSchema: { type: 'object', additionalProperties: false, required: ['place_id'], properties: {
    place_id: { type: 'string' },
    day: { type: 'integer', minimum: 1, maximum: 365, description: 'Day of the trip (1 = the first day). Leave out to keep its day.' },
    time: { type: 'string', description: 'HH:MM, 24-hour, local time. Leave out to keep its time.' },
  } },
  async run(input, { userId, origin, dryRun }) {
    const day = input.day === undefined ? undefined : int(input.day, 1, 365), time = input.time === undefined ? undefined : hhmm(input.time)
    if (day === null) return fail('day must be a whole number from 1.')
    if (time === null) return fail('time must be HH:MM, 24-hour.')
    if (day === undefined && time === undefined) return fail('Give a day, a time, or both.')
    const item = await prisma.destItem.findFirst({ where: { id: text(input.place_id, 60), destination: { itinerary: canEdit(userId) } }, select: { id: true, name: true, type: true, dayIndex: true, time: true, date: true, endDate: true, destination: { select: { itinerary: { select: tripSelect } } } } })
    if (!item) return fail('No place with that place_id in a trip of theirs. Read the trip with trip_places.')
    const trip = item.destination.itinerary
    if (day !== undefined && trip.durationDays && day > trip.durationDays) return fail(`The trip has ${trip.durationDays} days; day ${day} is past the end.`)
    const after = { ...item, dayIndex: day ?? item.dayIndex, time: time ?? item.time }
    const change = `move ${item.name} from ${dayLabel(trip, item.dayIndex)}${item.time ? ` at ${item.time}` : ''} to ${dayLabel(trip, after.dayIndex)}${after.time ? ` at ${after.time}` : ''}`
    if (dryRun) return ok({ proposed: `In ${describeTrip(trip, userId)}: ${change}.` })
    const newDate = day !== undefined ? dayDate(trip, day) : null
    const shift = newDate && item.date ? Math.round((newDate.getTime() - item.date.getTime()) / DAY) : 0
    await prisma.$transaction(async tx => {
      await tx.destItem.update({ where: { id: item.id }, data: {
        ...(day !== undefined ? { dayIndex: day, ...(newDate ? { date: newDate } : {}), ...(shift && item.endDate ? { endDate: new Date(item.endDate.getTime() + shift * DAY) } : {}) } : {}),
        ...(time !== undefined ? { time } : {}),
        // Told the day and time outright: any booking waiting to be confirmed for it is settled.
        dateCheck: Prisma.DbNull,
      } })
      const placedDay = day ?? item.dayIndex
      if (placedDay !== null) await slotIntoDay(tx, trip, placedDay, item.id)
    })
    refresh(trip.id, userId)
    return ok({ done: `In ${describeTrip(trip, userId)}: moved ${item.name}, was ${dayLabel(trip, item.dayIndex)}${item.time ? ` at ${item.time}` : ''}, now ${dayLabel(trip, after.dayIndex)}${after.time ? ` at ${after.time}` : ''}.`, place: placeOf(trip, after), url: tripUrl(trip, origin) })
  },
}

export const addVisit: PlannerTool = {
  name: 'add_visit',
  description: 'Adds a second booking or visit at a place already in their trip (place_id from trip_places) on another day, keeping the first one where it is: e.g. two dinners at the same restaurant on Monday and Tuesday.',
  writes: true,
  inputSchema: { type: 'object', additionalProperties: false, required: ['place_id', 'day'], properties: {
    place_id: { type: 'string' },
    day: { type: 'integer', minimum: 1, maximum: 365, description: 'Day of the trip for this visit (1 = the first day).' },
    time: { type: 'string', description: 'HH:MM, 24-hour, local time.' },
    notes: { type: 'string', description: 'Optional, e.g. "Reservation for 4".' },
  } },
  async run(input, { userId, origin, dryRun }) {
    const day = int(input.day, 1, 365), time = input.time === undefined ? null : hhmm(input.time)
    if (day === null) return fail('day must be a whole number from 1.')
    if (input.time !== undefined && time === null) return fail('time must be HH:MM, 24-hour.')
    const item = await prisma.destItem.findFirst({ where: { id: text(input.place_id, 60), destination: { itinerary: canEdit(userId) } },
      include: { destination: { select: { itinerary: { select: tripSelect } } } } })
    if (!item) return fail('No place with that place_id in a trip of theirs. Read the trip with trip_places.')
    const trip = item.destination.itinerary
    if (trip.durationDays && day > trip.durationDays) return fail(`The trip has ${trip.durationDays} days; day ${day} is past the end.`)
    const notes = text(input.notes, 1000)
    if (dryRun) return ok({ proposed: `In ${describeTrip(trip, userId)}: add another visit to ${item.name} on ${dayLabel(trip, day)}${time ? ` at ${time}` : ''}, keeping the one on ${dayLabel(trip, item.dayIndex)}${item.time ? ` at ${item.time}` : ''}.` })
    // A copy of the place (its details and photos; not its booking details, rating or stories) on the new day.
    const copy = await prisma.$transaction(async tx => {
      const created = await tx.destItem.create({ data: {
        destinationId: item.destinationId, addedById: userId, name: item.name, type: item.type, mealType: item.mealType, description: item.description, address: item.address,
        priceLevel: item.priceLevel, familyFriendly: item.familyFriendly, link: item.link, tags: item.tags, photoUrl: item.photoUrl, photoUrls: item.photoUrls,
        placeId: item.placeId, lat: item.lat, lng: item.lng, dayIndex: day, date: dayDate(trip, day), time, notes: notes || null,
      }, select: { id: true, name: true, type: true, dayIndex: true, time: true } })
      await slotIntoDay(tx, trip, day, created.id)
      return created
    })
    refresh(trip.id, userId)
    return ok({ done: `In ${describeTrip(trip, userId)}: added another visit to ${item.name} on ${dayLabel(trip, day)}${time ? ` at ${time}` : ''}. The one on ${dayLabel(trip, item.dayIndex)}${item.time ? ` at ${item.time}` : ''} is unchanged.`, place: placeOf(trip, copy), url: tripUrl(trip, origin) })
  },
}

export const addPlace: PlannerTool = {
  name: 'add_place',
  description: 'Adds a new place to their trip on a day at a time (a restaurant reservation, an activity, a hotel). Not for a place already in the trip: move_place moves that one and add_visit adds a second booking there.',
  writes: true,
  inputSchema: { type: 'object', additionalProperties: false, required: ['trip', 'name', 'type', 'city'], properties: {
    trip: { type: 'string', description: 'The trip\'s id (from trip_places), or words from its name.' },
    name: { type: 'string' },
    type: { type: 'string', enum: TYPES },
    city: { type: 'string', description: 'The town or city it\'s in.' },
    country: { type: 'string' },
    day: { type: 'integer', minimum: 1, maximum: 365, description: 'Day of the trip (1 = the first day). Leave out if they didn\'t say.' },
    time: { type: 'string', description: 'HH:MM, 24-hour, local time.' },
    notes: { type: 'string' },
  } },
  async run(input, { userId, origin, dryRun }) {
    const found = await findTrip(userId, input.trip)
    if ('error' in found) return fail(found.error)
    const trip = found.trip
    const name = text(input.name, 240), type = text(input.type, 20), city = text(input.city, 160)
    const day = input.day === undefined ? null : int(input.day, 1, 365), time = input.time === undefined ? null : hhmm(input.time)
    if (!name || !TYPES.includes(type) || !city) return fail('Give the place\'s name, type and city.')
    if ((input.day !== undefined && day === null) || (input.time !== undefined && time === null)) return fail('day must be a whole number from 1 and time HH:MM, 24-hour.')
    if (day && trip.durationDays && day > trip.durationDays) return fail(`The trip has ${trip.durationDays} days; day ${day} is past the end.`)
    const already = await prisma.destItem.findMany({ where: { destination: { itineraryId: trip.id }, name: { equals: name, mode: 'insensitive' } }, select: { id: true, name: true, type: true, dayIndex: true, time: true } })
    if (already.length) return fail(`${name} is already in this trip: ${already.map(item => `${dayLabel(trip, item.dayIndex)}${item.time ? ` at ${item.time}` : ''} (place_id ${item.id})`).join('; ')}. Use move_place to change that one, or add_visit for another booking there.`)
    if (dryRun) return ok({ proposed: `In ${describeTrip(trip, userId)}: add ${name} (${city}) on ${day ? dayLabel(trip, day) : 'no particular day'}${time ? ` at ${time}` : ''}.` })
    // The trip's places before, to tell which one it was matched to if nothing new is made.
    const placeState = { id: true, name: true, type: true, dayIndex: true, time: true, notes: true, dateCheck: true } as const
    const before = new Map((await prisma.destItem.findMany({ where: { destination: { itineraryId: trip.id } }, select: placeState })).map(item => [item.id, JSON.stringify(item)]))
    const requestId = randomUUID()
    const date = day ? iso(dayDate(trip, day)) : null
    const result = await actAs(userId, () => importIntoPlan(trip.id, requestId, [{ name, type, destination: city, country: text(input.country, 160), notes: text(input.notes, 2000),
      day, rating: null, mealType: '', date, time, endDate: null, endTime: null, nights: null }]))
    if (result.error) return fail(result.error)
    // Matched to a place already there under another name ("Toro" for "TORO Snowmass"): say so, rather than "added".
    const created = await prisma.destItem.findUnique({ where: { id: `${requestId}:0` }, select: { id: true, name: true, type: true, dayIndex: true, time: true } })
    if (!created) {
      const merged = (await prisma.destItem.findMany({ where: { destination: { itineraryId: trip.id } }, select: placeState })).find(item => before.get(item.id) !== JSON.stringify(item))
      return ok({ not_added: `${name} matched ${merged ? `${merged.name}, already in the trip on ${dayLabel(trip, merged.dayIndex)}${merged.time ? ` at ${merged.time}` : ''} (place_id ${merged.id})` : 'a place already in the trip'}, so nothing new was added${merged?.dateCheck ? ' (the trip page will ask them which day is right)' : ''}. Use move_place or add_visit with that place_id if they want it on another day.` })
    }
    refresh(trip.id, userId)
    return ok({ done: `In ${describeTrip(trip, userId)}: added ${created.name} on ${dayLabel(trip, created.dayIndex)}${created.time ? ` at ${created.time}` : ''}.`, place: placeOf(trip, created), url: tripUrl(trip, origin) })
  },
}
