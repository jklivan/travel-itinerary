'use server'

import { after } from 'next/server'
import { enrichPlaceIds } from '@/lib/enrichPlaceIds'
import { auth } from '@/auth'
import { actingUserId } from '@/lib/actingUser'
import { prisma } from '@/lib/prisma'
import { revalidatePath } from 'next/cache'
import { locateTripPlaces } from '@/lib/locatePlaces'
import type { ImportedPlace } from '@/lib/planImport'
import { isDate, isTime, tripDay, daysBetween, dayOnTrip } from '@/lib/placeDates'
import { importMatch, type ImportMatch } from '@/lib/importMatch'
import { insertIntoDay } from '@/lib/dayOrder'
import { canEdit } from '@/lib/tripAccess'

// tripDates: the trip's dates, when the trip had none and the import suggested them (earliest to latest date in the documents).
// splitFrom: the destination picked for the import when the document's own stops were used instead (France → Loire Valley,
// Bordeaux, Paris); it's removed if nothing is left in it.
// matches: the person's answers from the review, by index in places: an existing place's id ("same place") or 'new'.
// Places without an answer merge only when the match is sure (see lib/importMatch); unsure ones are added as new.
export async function importIntoPlan(planId: string, requestId: string, places: ImportedPlace[], tripDates?: { start: string; end: string } | null, splitFrom?: string, matches: Record<number, string> = {}) {
  const userId = actingUserId() ?? (await auth())?.user?.id
  if (!userId) return { error: 'Please sign in.' }
  if (typeof requestId !== 'string' || !/^[a-f0-9-]{36}$/.test(requestId) || !Array.isArray(places) || !places.length || places.length > 200) return { error: 'Choose between 1 and 200 places to import.' }
  if (places.some(p => !p || typeof p.name !== 'string' || !p.name.trim() || p.name.length > 240 || typeof p.destination !== 'string' || !p.destination.trim() || p.destination.length > 160 || typeof p.country !== 'string' || p.country.length > 160 || typeof p.notes !== 'string' || p.notes.length > 8000 || typeof p.mealType !== 'string' || p.mealType.length > 100 || !['hotel', 'food_drink', 'activity', 'transport'].includes(p.type) || (p.day !== null && (!Number.isInteger(p.day) || p.day < 1 || p.day > 365)) || (p.rating !== null && (!Number.isInteger(p.rating) || p.rating < 1 || p.rating > 5))
    || [p.date, p.endDate].some(value => value !== null && value !== undefined && !isDate(value)) || [p.time, p.endTime].some(value => value !== null && value !== undefined && !isTime(value))
    || (p.booking !== undefined && (typeof p.booking !== 'string' || p.booking.length > 2000)) || (p.near !== undefined && (!p.near || typeof p.near.name !== 'string' || p.near.name.length > 160 || typeof p.near.country !== 'string' || p.near.country.length > 160)))) return { error: 'Some imported details are invalid. Please shorten the notes or import fewer places.' }
  if (!matches || typeof matches !== 'object' || Object.entries(matches).some(([key, value]) => !/^\d+$/.test(key) || typeof value !== 'string' || value.length > 100)) return { error: 'Please try again.' }
  try {
    // Places whose booking disagrees with their day or time (asked about on the trip page; the reply email says so).
    const checks: string[] = []
    await prisma.$transaction(async tx => {
      const plan = await tx.itinerary.findFirst({ where: { id: planId, ...canEdit(userId) }, select: { id: true, datesFlexible: true, startDate: true, endDate: true, durationDays: true } })
      if (!plan) throw Error('Unavailable')
      // The trip's first day, for turning each booking's date into its day of the trip.
      let start = plan.datesFlexible ? null : plan.startDate.toISOString().slice(0, 10)
      // A dated trip with no length yet gets one from its dates, so the planner shows every day.
      if (start && !plan.durationDays) {
        const length = daysBetween(start, plan.endDate.toISOString().slice(0, 10)) + 1
        if (length >= 1 && length <= 365) await tx.itinerary.update({ where: { id: planId }, data: { durationDays: length } })
      }
      // A dated trip stretched to take in bookings just outside it: places already on a day keep their date.
      const end = plan.endDate.toISOString().slice(0, 10)
      if (start && tripDates && isDate(tripDates.start) && isDate(tripDates.end) && tripDates.start <= start && tripDates.end >= end && (tripDates.start < start || tripDates.end > end) && daysBetween(tripDates.start, tripDates.end) < 365) {
        const shift = daysBetween(tripDates.start, start)
        if (shift) await tx.destItem.updateMany({ where: { destination: { itineraryId: planId }, dayIndex: { not: null } }, data: { dayIndex: { increment: shift } } })
        await tx.itinerary.update({ where: { id: planId }, data: { startDate: new Date(`${tripDates.start}T00:00:00Z`), endDate: new Date(`${tripDates.end}T00:00:00Z`), durationDays: Math.max((plan.durationDays ?? 0) + shift, daysBetween(tripDates.start, tripDates.end) + 1) } })
        start = tripDates.start
      }
      if (!start && tripDates && isDate(tripDates.start) && isDate(tripDates.end) && tripDates.end >= tripDates.start && daysBetween(tripDates.start, tripDates.end) < 365) {
        start = tripDates.start
        const length = daysBetween(tripDates.start, tripDates.end) + 1
        await tx.itinerary.update({ where: { id: planId }, data: { startDate: new Date(`${tripDates.start}T00:00:00Z`), endDate: new Date(`${tripDates.end}T00:00:00Z`), datesFlexible: false, durationDays: Math.max(plan.durationDays ?? 0, length) } })
      }
      // The trip's last day as it ends up (stretched, set from the bookings, or as it was).
      const finish = tripDates && start === tripDates.start && isDate(tripDates.end) ? tripDates.end : end
      // Flights just before or after the trip go on its first or last day (see dayOnTrip).
      const dayOf = (place: ImportedPlace) => {
        const day = start && place.date ? dayOnTrip(place, { start, end: finish > start ? finish : start }) : place.day
        return day && day >= 1 && day <= 365 ? day : null
      }
      // A transaction commits the complete batch; its first item also identifies a retry.
      const previous = await tx.destItem.findUnique({ where: { id: `${requestId}:0` }, select: { destination: { select: { itineraryId: true } } } })
      if (previous) {
        if (previous.destination.itineraryId !== planId) throw Error('Unavailable')
        return
      }
      // Places already in the trip (or earlier in this file) aren't added twice: the import fills in what it knows
      // that the existing place doesn't have yet (dates, times, nights, its day, notes) instead.
      const existing: { id: string; name: string; type: string; notes: string | null; bookingDetails: string | null; guide?: string | null; date: Date | null; time: string | null; endDate: Date | null; endTime: string | null; nights: number | null; dayIndex: number | null; rating?: number | null }[] =
        await tx.destItem.findMany({ where: { destination: { itineraryId: planId } }, select: { id: true, name: true, type: true, notes: true, bookingDetails: true, guide: true, date: true, time: true, endDate: true, endTime: true, nights: true, dayIndex: true, rating: true } })
      // Places the trip had before this import. Only these can be taken for a booking on another day: the same thing
      // twice in one file (two massages on different days) is two places.
      const before = new Set(existing.map(item => item.id))
      for (const [index, place] of places.entries()) {
        const answer = matches?.[index]
        const auto = answer ? null : importMatch(existing.map(item => ({ id: item.id, name: item.name, type: item.type, date: item.date?.toISOString().slice(0, 10) ?? null, day: item.dayIndex })), { name: place.name, type: place.type, date: place.date, day: dayOf(place) })
        // Unanswered (email, an assistant): a booking for a place already in the trip on another day is that place,
        // and the app then asks which day is right, rather than adding it twice.
        const same = answer && answer !== 'new' ? existing.find(item => item.id === answer) : auto?.sure || (auto?.otherDayOnly && before.has(auto.id)) ? existing.find(item => item.id === auto.id) : undefined
        if (same) {
          const notes = place.notes?.trim()
          // The booking says another day or time than the place has: it stays where it is, and the trip page asks
          // which is right (the booking's version is kept on it until then; see lib/dateCheck).
          const day = dayOf(place), sameDate = same.date?.toISOString().slice(0, 10) ?? null
          const otherDay = day !== null && same.dayIndex !== null ? day !== same.dayIndex : !!place.date && !!sameDate && place.date !== sameDate
          const otherTime = !!place.time && !!same.time && place.time !== same.time
          if (otherDay || otherTime) checks.push(same.name)
          const fill = {
            ...(otherDay || otherTime ? { dateCheck: { date: place.date ?? null, time: place.time ?? null, day } } : {}),
            ...(!same.date && place.date && !otherDay ? { date: new Date(`${place.date}T00:00:00Z`) } : {}), ...(!same.time && place.time ? { time: place.time } : {}),
            ...(!same.endDate && place.endDate ? { endDate: new Date(`${place.endDate}T00:00:00Z`) } : {}), ...(!same.endTime && place.endTime ? { endTime: place.endTime } : {}),
            ...(!same.nights && place.type === 'hotel' && place.nights && place.nights >= 1 && place.nights <= 60 ? { nights: place.nights } : {}),
            ...(same.dayIndex === null && dayOf(place) !== null ? { dayIndex: dayOf(place) } : {}),
            // A rating only comes from the traveller (the assistant connector); documents never set one.
            ...(!same.rating && place.rating ? { rating: place.rating } : {}),
            ...(notes && !(same.notes ?? '').includes(notes) ? { notes: same.notes ? `${same.notes}\n\n${notes}` : notes } : {}),
            ...(place.guide?.trim() && !same.guide ? { guide: place.guide.trim() } : {}),
            ...(place.booking?.trim() && !(same.bookingDetails ?? '').includes(place.booking.trim()) ? { bookingDetails: same.bookingDetails ? `${same.bookingDetails}\n${place.booking.trim()}` : place.booking.trim() } : {}),
          }
          if (Object.keys(fill).length) { await tx.destItem.update({ where: { id: same.id }, data: fill }); Object.assign(same, fill) }
          continue
        }
        let destination = await tx.destination.findFirst({ where: { itineraryId: planId, name: { equals: place.destination.trim(), mode: 'insensitive' }, ...(place.country ? { country: { equals: place.country, mode: 'insensitive' } } : {}) } })
        if (!destination) destination = await tx.destination.create({ data: { itineraryId: planId, name: place.destination.trim(), country: place.country || null, order: await tx.destination.count({ where: { itineraryId: planId } }) } })
        const last = await tx.destItem.aggregate({ where: { destinationId: destination.id }, _max: { order: true, groupIndex: true } })
        existing.push({ id: `${requestId}:${index}`, name: place.name.trim(), type: place.type, notes: place.notes || null, bookingDetails: place.booking?.trim() || null, date: place.date ? new Date(`${place.date}T00:00:00Z`) : null, time: place.time || null, endDate: place.endDate ? new Date(`${place.endDate}T00:00:00Z`) : null, endTime: place.endTime || null, nights: place.nights ?? null, dayIndex: dayOf(place) })
        await tx.destItem.create({ data: { id: `${requestId}:${index}`, addedById: userId, destinationId: destination.id, name: place.name.trim(), type: place.type, notes: place.notes || null, bookingDetails: place.booking?.trim() || null, guide: place.guide?.trim() || null, rating: place.rating, mealType: place.type === 'food_drink' ? place.mealType || null : null, dayIndex: dayOf(place),
          date: place.date ? new Date(`${place.date}T00:00:00Z`) : null, time: place.time || null, endDate: place.endDate ? new Date(`${place.endDate}T00:00:00Z`) : null, endTime: place.endTime || null,
          nights: place.type === 'hotel' && place.nights && place.nights >= 1 && place.nights <= 60 ? place.nights : null, order: (last._max.order ?? -1) + 1, groupIndex: place.type === 'hotel' ? (last._max.groupIndex ?? -1) + 1 : 0 } })
      }
      // Days in the document but no dates: the trip's length is its last day, so the planner shows the days rather
      // than asking how many. (A dated trip got its length from its dates above.)
      const trip = await tx.itinerary.findUnique({ where: { id: planId }, select: { durationDays: true, tags: true } })
      const lastDay = (await tx.destItem.aggregate({ where: { destination: { itineraryId: planId } }, _max: { dayIndex: true } }))._max.dayIndex ?? 0
      if (trip && !trip.durationDays && lastDay >= 1 && lastDay <= 365) await tx.itinerary.update({ where: { id: planId }, data: {
        durationDays: lastDay, postType: lastDay === 1 ? 'day-trip' : 'itinerary',
        tags: lastDay === 1 ? [...new Set([...trip.tags, 'day-trip'])] : trip.tags.filter(tag => tag !== 'day-trip'),
      } })
      // Each day the import added to, in a sensible order (flights, the car, the hotel, then meals).
      const touched = new Map<number, string[]>()
      for (const [index, place] of places.entries()) { const day = dayOf(place); if (day !== null && !matches?.[index]) touched.set(day, [...(touched.get(day) ?? []), `${requestId}:${index}`]) }
      if (touched.size) {
        const trip = await tx.itinerary.findUnique({ where: { id: planId }, select: { durationDays: true } })
        for (const [day, ids] of touched) {
          const items = await tx.destItem.findMany({ where: { destination: { itineraryId: planId }, dayIndex: day }, orderBy: { order: 'asc' }, select: { id: true, name: true, type: true, time: true, mealType: true } })
          const added = new Set(ids)
          const ordered = insertIntoDay(items.filter(item => !added.has(item.id)), items.filter(item => added.has(item.id)), { day, lastDay: Math.max(trip?.durationDays ?? day, day) })
          await Promise.all(ordered.map((item, order) => tx.destItem.update({ where: { id: item.id }, data: { order } })))
        }
      }
      if (typeof splitFrom === 'string' && splitFrom.trim()) await tx.destination.deleteMany({ where: { itineraryId: planId, name: { equals: splitFrom.trim(), mode: 'insensitive' }, notes: null, items: { none: {} } } })
    }, { timeout: 60000 })
    after(() => enrichPlaceIds(places.map((_, index) => `${requestId}:${index}`), new Map(places.flatMap((place, index) => place.near?.name.trim() ? [[`${requestId}:${index}`, place.near] as const] : []))).catch(() => undefined))
    after(() => locateTripPlaces(planId).catch(() => {}))
    for (const path of ['/', '/plan', `/plan/${planId}`, `/itinerary/${planId}`]) revalidatePath(path)
    return { success: true, checks }
  } catch { return { error: 'Could not add these places. Your review is still here; please try again.' } }
}

// For the review step: which imported places the trip may already have. Sure matches are merged without asking;
// the rest are shown as a question. Keyed by index in places.
export async function importMatches(planId: string, places: { name: string; type: string; date?: string | null; day?: number | null }[], tripStart?: string | null): Promise<{ matches: Record<number, ImportMatch> } | { error: string }> {
  const userId = (await auth())?.user?.id
  if (!userId) return { error: 'Please sign in.' }
  if (typeof planId !== 'string' || !Array.isArray(places) || places.length > 200 || places.some(p => !p || typeof p.name !== 'string' || p.name.length > 240 || typeof p.type !== 'string')) return { error: 'Please try again.' }
  const plan = await prisma.itinerary.findFirst({ where: { id: planId, ...canEdit(userId) }, select: { id: true } })
  if (!plan) return { error: 'This trip is unavailable.' }
  const items = await prisma.destItem.findMany({ where: { destination: { itineraryId: planId } }, select: { id: true, name: true, type: true, date: true, dayIndex: true } })
  const existing = items.map(item => ({ id: item.id, name: item.name, type: item.type, date: item.date?.toISOString().slice(0, 10) ?? null, day: item.dayIndex }))
  const matches: Record<number, ImportMatch> = {}
  for (const [index, place] of places.entries()) {
    const day = tripStart && place.date && isDate(place.date) ? tripDay(place.date, tripStart) : place.day ?? null
    const match = importMatch(existing, { name: place.name, type: place.type, date: place.date ?? null, day })
    if (match) matches[index] = match
  }
  return { matches }
}
